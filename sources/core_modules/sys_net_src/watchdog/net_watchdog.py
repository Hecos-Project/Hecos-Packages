"""
sys_net/watchdog/net_watchdog.py
Isolated proactive network sentinel for Hecos Sys Net.
Monitors:
  - Internet connectivity loss & restoration (with outage duration calculation)
  - Public outbound IP address changes
  - Configured Hecos Proxy / VPN tunnel drop
  - Local LAN unknown devices via LanArpGuard
Emits standardized events to hecos.core.events.bus without blocking the Core.
"""
from __future__ import annotations

import socket
import threading
import time
import urllib.request
from typing import Any, Callable, Dict, List, Optional

from hecos.core.logging import logger
from .lan_arp_guard import LanArpGuard


def default_tcp_probe(hosts: List[str], port: int = 53, timeout: float = 2.5) -> bool:
    """Fast, zero-admin-privilege connectivity probe using TCP sockets."""
    for host in hosts or ["1.1.1.1", "8.8.8.8"]:
        try:
            with socket.create_connection((host, int(port)), timeout=float(timeout)):
                return True
        except OSError:
            continue
    return False


def default_public_ip_probe(timeout: float = 4.0) -> Optional[str]:
    """Fetch current outbound public IPv4 address."""
    try:
        req = urllib.request.Request("https://api.ipify.org", headers={"User-Agent": "Hecos-SysNet/2.1"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if resp.status == 200:
                ip = resp.read().decode("utf-8", errors="ignore").strip()
                return ip or None
    except Exception:
        pass
    return None


def default_proxy_probe(proxy_url: str, timeout: float = 6.0) -> bool:
    """Verify that the configured proxy/VPN endpoint responds."""
    if not proxy_url:
        return True
    try:
        import requests
        proxies = {"http": proxy_url, "https": proxy_url}
        r = requests.get("https://api.ipify.org?format=json", proxies=proxies, timeout=timeout)
        return r.status_code == 200
    except Exception:
        return False


def _read_configured_proxy_url() -> str:
    """Read active SYS_NET proxy configuration if enabled."""
    try:
        from hecos.app.config import ConfigManager
        cfg = ConfigManager()
        if not cfg.get_plugin_config("SYS_NET", "proxy_enabled", False):
            return ""
        return str(cfg.get_plugin_config("SYS_NET", "proxy_url", "") or "").strip()
    except Exception:
        return ""


class NetworkWatchdog:
    """Background network & LAN sentinel emitting structured events onto Event Bus."""

    def __init__(
        self,
        *,
        connectivity_probe_fn: Optional[Callable[[List[str], int, float], bool]] = None,
        public_ip_probe_fn: Optional[Callable[[float], Optional[str]]] = None,
        proxy_probe_fn: Optional[Callable[[str, float], bool]] = None,
        proxy_url_reader_fn: Optional[Callable[[], str]] = None,
    ) -> None:
        self._lock = threading.RLock()
        self._stop_evt = threading.Event()
        self._thread: Optional[threading.Thread] = None

        self._connectivity_probe = connectivity_probe_fn or default_tcp_probe
        self._public_ip_probe = public_ip_probe_fn or default_public_ip_probe
        self._proxy_probe = proxy_probe_fn or default_proxy_probe
        self._proxy_url_reader = proxy_url_reader_fn or _read_configured_proxy_url

        # Configurable parameters (synced with companion.yaml network_watchdog)
        self._poll_interval: int = 10
        self._probe_hosts: List[str] = ["1.1.1.1", "8.8.8.8"]
        self._probe_port: int = 53
        self._probe_timeout: float = 2.5
        self._check_public_ip: bool = True
        self._public_ip_interval: int = 180
        self._check_proxy_vpn: bool = True
        self._arp_enabled: bool = True
        self._arp_interval: int = 60
        self._min_outage_sec: float = 0.0
        self._fail_threshold: int = 2  # Consecutive misses before declaring offline (debounce)

        # Runtime state
        self._is_online: Optional[bool] = None
        self._consecutive_failures: int = 0
        self._outage_started_at: Optional[float] = None
        self._last_public_ip: str = ""
        self._last_ip_check_at: float = 0.0
        self._last_arp_check_at: float = 0.0
        self._proxy_was_healthy: bool = True
        self._last_poll_at: float = 0.0
        self._last_heartbeat_log_at: float = 0.0
        self._last_logged_online: Optional[bool] = None
        self._last_logged_lan_count: int = -1

        self._arp_guard = LanArpGuard()

    def configure(self, cfg_dict: Dict[str, Any]) -> None:
        if not isinstance(cfg_dict, dict):
            return
        with self._lock:
            if "poll_interval_sec" in cfg_dict:
                self._poll_interval = max(3, int(cfg_dict["poll_interval_sec"]))
            if "probe_hosts" in cfg_dict and isinstance(cfg_dict["probe_hosts"], list):
                self._probe_hosts = [str(h) for h in cfg_dict["probe_hosts"] if h] or ["1.1.1.1", "8.8.8.8"]
            if "probe_port" in cfg_dict:
                self._probe_port = int(cfg_dict["probe_port"])
            if "probe_timeout_sec" in cfg_dict:
                self._probe_timeout = float(cfg_dict["probe_timeout_sec"])
            if "check_public_ip" in cfg_dict:
                self._check_public_ip = bool(cfg_dict["check_public_ip"])
            if "public_ip_interval_sec" in cfg_dict:
                self._public_ip_interval = max(15, int(cfg_dict["public_ip_interval_sec"]))
            if "check_proxy_vpn" in cfg_dict:
                self._check_proxy_vpn = bool(cfg_dict["check_proxy_vpn"])
            if "arp_scan_enabled" in cfg_dict:
                self._arp_enabled = bool(cfg_dict["arp_scan_enabled"])
            if "arp_scan_interval_sec" in cfg_dict:
                self._arp_interval = max(15, int(cfg_dict["arp_scan_interval_sec"]))
            if "fail_threshold" in cfg_dict:
                self._fail_threshold = max(1, int(cfg_dict["fail_threshold"]))

            self._arp_guard.configure(
                trusted_macs=cfg_dict.get("trusted_macs"),
                auto_trust_initial_lan=cfg_dict.get("auto_trust_initial_lan"),
                device_names=cfg_dict.get("device_names"),
            )

    @property
    def arp_guard(self) -> LanArpGuard:
        return self._arp_guard

    def get_known_devices(self) -> List[Dict[str, Any]]:
        return self._arp_guard.get_known_devices()

    def refresh_device_names(self, *, force: bool = True) -> List[Dict[str, Any]]:
        return self._arp_guard.refresh_device_names(force=force)

    def set_device_name(self, mac: str, name: str) -> str:
        return self._arp_guard.set_device_name(mac, name)

    def trust_device(self, mac: str) -> str:
        return self._arp_guard.trust_mac(mac)

    def untrust_device(self, mac: str) -> str:
        return self._arp_guard.untrust_mac(mac)

    def is_running(self) -> bool:
        with self._lock:
            return self._thread is not None and self._thread.is_alive()

    def start(self) -> bool:
        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                return True
            self._stop_evt.clear()
            self._thread = threading.Thread(
                target=self._run_loop,
                daemon=True,
                name="SysNetWatchdog",
            )
            self._thread.start()
            logger.info("[SysNet:Watchdog] Background network sentinel thread started.")
            return True

    def stop(self) -> None:
        self._stop_evt.set()
        t = None
        with self._lock:
            t = self._thread
            self._thread = None
        if t and t.is_alive():
            t.join(timeout=2.0)
        logger.info("[SysNet:Watchdog] Background network sentinel stopped.")

    def _run_loop(self) -> None:
        while not self._stop_evt.is_set():
            try:
                self.poll_once()
            except Exception as exc:
                logger.debug(f"[SysNet:Watchdog] Poll iteration error: {exc}")
            self._stop_evt.wait(timeout=self._poll_interval)

    def poll_once(
        self,
        *,
        now: Optional[float] = None,
        emit_events: bool = True,
        arp_output_override: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Execute a single deterministic check cycle (network, IP, proxy, LAN ARP)."""
        ts = now if now is not None else time.time()
        emitted: List[str] = []

        with self._lock:
            hosts = list(self._probe_hosts)
            port = self._probe_port
            timeout = self._probe_timeout
            check_ip = self._check_public_ip
            ip_interval = self._public_ip_interval
            check_proxy = self._check_proxy_vpn
            arp_enabled = self._arp_enabled
            arp_interval = self._arp_interval
            fail_threshold = self._fail_threshold

        reachable = bool(self._connectivity_probe(hosts, port, timeout))

        from hecos.core.events import bus as event_bus

        with self._lock:
            self._last_poll_at = ts

            if reachable:
                self._consecutive_failures = 0
                was_offline = self._is_online is False
                outage_start = self._outage_started_at
                self._is_online = True
                self._outage_started_at = None
            else:
                self._consecutive_failures += 1
                was_offline = False
                outage_start = self._outage_started_at
                if self._is_online is None:
                    # Booted offline: establish state silently unless subsequent drops occur
                    if self._consecutive_failures >= fail_threshold:
                        self._is_online = False
                        self._outage_started_at = ts
                        if emit_events:
                            event_bus.emit(
                                "net.connectivity.lost",
                                payload={"interface": "primary", "consecutive_failures": self._consecutive_failures},
                                source="HPM_SYS_NET",
                                severity="important",
                                offline_safe=True,
                            )
                            emitted.append("net.connectivity.lost")
                elif self._is_online is True and self._consecutive_failures >= fail_threshold:
                    self._is_online = False
                    self._outage_started_at = ts
                    if emit_events:
                        event_bus.emit(
                            "net.connectivity.lost",
                            payload={"interface": "primary", "consecutive_failures": self._consecutive_failures},
                            source="HPM_SYS_NET",
                            severity="important",
                            offline_safe=True,
                        )
                        emitted.append("net.connectivity.lost")

        # Handle Online -> Restored transition & online checks outside the lock
        if reachable and was_offline:
            downtime_sec = max(1, int(round(ts - (outage_start or ts))))
            old_ip = self._last_public_ip
            new_ip = self._public_ip_probe(4.0) if check_ip else None
            if new_ip:
                with self._lock:
                    self._last_public_ip = new_ip
                    self._last_ip_check_at = ts
            ip_changed = bool(old_ip and new_ip and old_ip != new_ip)
            if emit_events and downtime_sec >= self._min_outage_sec:
                event_bus.emit(
                    "net.connectivity.restored",
                    payload={
                        "interface": "primary",
                        "downtime_sec": downtime_sec,
                        "old_public_ip": old_ip or "unknown",
                        "new_public_ip": new_ip or old_ip or "unknown",
                        "ip_changed": ip_changed,
                    },
                    source="HPM_SYS_NET",
                    severity="important",
                    offline_safe=True,
                )
                emitted.append("net.connectivity.restored")

        # Periodic public IP change check while steadily online
        if reachable and not was_offline and check_ip:
            should_check_ip = (ts - self._last_ip_check_at) >= ip_interval or not self._last_public_ip
            if should_check_ip:
                new_ip = self._public_ip_probe(4.0)
                if new_ip:
                    with self._lock:
                        prev_ip = self._last_public_ip
                        self._last_public_ip = new_ip
                        self._last_ip_check_at = ts
                    if prev_ip and prev_ip != new_ip and emit_events:
                        event_bus.emit(
                            "net.ip.changed",
                            payload={"old_public_ip": prev_ip, "new_public_ip": new_ip},
                            source="HPM_SYS_NET",
                            severity="info",
                            offline_safe=True,
                        )
                        emitted.append("net.ip.changed")

        # Configured Proxy / VPN drop check while online
        if reachable and check_proxy:
            proxy_url = self._proxy_url_reader()
            if proxy_url:
                healthy = bool(self._proxy_probe(proxy_url, 5.0))
                with self._lock:
                    prev_healthy = self._proxy_was_healthy
                    self._proxy_was_healthy = healthy
                if prev_healthy and not healthy and emit_events:
                    event_bus.emit(
                        "net.vpn_or_proxy.dropped",
                        payload={"proxy_url": proxy_url},
                        source="HPM_SYS_NET",
                        severity="critical",
                        offline_safe=True,
                    )
                    emitted.append("net.vpn_or_proxy.dropped")

        # Periodic LAN ARP intrusion scan (works even if WAN internet is down!)
        if arp_enabled and ((ts - self._last_arp_check_at) >= arp_interval or arp_output_override is not None):
            with self._lock:
                self._last_arp_check_at = ts
            unknowns = self._arp_guard.scan_once(
                arp_output_override=arp_output_override,
                emit_events=emit_events,
            )
            if unknowns:
                emitted.extend(["net.lan.unknown_device"] * len(unknowns))

        cur_online = bool(self._is_online) if self._is_online is not None else reachable
        lan_count = len(self._arp_guard.get_known_devices())
        state_changed = (
            bool(emitted)
            or cur_online != self._last_logged_online
            or lan_count != self._last_logged_lan_count
        )
        if state_changed:
            self._last_logged_online = cur_online
            self._last_logged_lan_count = lan_count
            self._last_heartbeat_log_at = ts
            logger.info(
                f"[PROACTIVE:WATCHDOG] State update: online={cur_online}, misses={self._consecutive_failures}, "
                f"ip='{self._last_public_ip or 'n/a'}', lan_devices={lan_count}, emitted={emitted}"
            )
        elif (ts - self._last_heartbeat_log_at) >= 300.0:
            self._last_heartbeat_log_at = ts
            logger.debug(
                f"[PROACTIVE:WATCHDOG] Heartbeat: online={cur_online}, ip='{self._last_public_ip or 'n/a'}', "
                f"lan_devices={lan_count}"
            )
        return {
            "online": cur_online,
            "public_ip": self._last_public_ip,
            "emitted": emitted,
        }

    def get_status(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "available": True,
                "running": self.is_running(),
                "online": self._is_online,
                "public_ip": self._last_public_ip,
                "poll_interval_sec": self._poll_interval,
                "arp_enabled": self._arp_enabled,
                "known_lan_devices": len(self._arp_guard.get_known_devices()),
                "last_poll_at": self._last_poll_at,
            }


_watchdog_singleton: Optional[NetworkWatchdog] = None
_wd_lock = threading.Lock()


def get_network_watchdog() -> NetworkWatchdog:
    global _watchdog_singleton
    with _wd_lock:
        if _watchdog_singleton is None:
            _watchdog_singleton = NetworkWatchdog()
        return _watchdog_singleton
