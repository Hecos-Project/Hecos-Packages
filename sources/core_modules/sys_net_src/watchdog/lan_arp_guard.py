"""
sys_net/watchdog/lan_arp_guard.py
Isolated LAN ARP monitoring and unknown device detector for Hecos Sys Net.
Parses OS ARP tables, maintains a known/trusted MAC registry, and emits
`net.lan.unknown_device` on the Hecos Core Event Bus when an unfamiliar
device appears on the local network.
"""
from __future__ import annotations

import re
import subprocess
import sys
import threading
import time
from typing import Any, Dict, List, Optional, Set

from hecos.core.logging import logger

# Match IPv4 + MAC pairs on Windows (xx-xx-xx-xx-xx-xx) and POSIX (xx:xx:xx:xx:xx:xx)
_ARP_ENTRY_RE = re.compile(
    r"(\d{1,3}(?:\.\d{1,3}){3})\s+(?:at\s+)?([0-9a-fA-F]{2}(?:[:-][0-9a-fA-F]{2}){5})"
)


def normalize_mac(mac: str) -> str:
    """Normalize a MAC address to lowercase colon-separated format."""
    return str(mac or "").strip().lower().replace("-", ":")


def _is_ignorable_mac(mac: str) -> bool:
    """Filter out broadcast and multicast MAC addresses to avoid false alarms."""
    norm = normalize_mac(mac)
    if not norm or norm in ("ff:ff:ff:ff:ff:ff", "00:00:00:00:00:00"):
        return True
    # IPv4 multicast (01:00:5e:*) and IPv6 multicast (33:33:*)
    if norm.startswith("01:00:5e:") or norm.startswith("33:33:"):
        return True
    try:
        first_octet = int(norm.split(":")[0], 16)
        if first_octet & 1:  # Multicast bit
            return True
    except Exception:
        return True
    return False


def parse_arp_output(raw_text: str) -> List[Dict[str, str]]:
    """Extract unique unicast (ip, mac) entries from raw `arp -a` output."""
    seen: Dict[str, str] = {}
    for line in (raw_text or "").splitlines():
        m = _ARP_ENTRY_RE.search(line)
        if not m:
            continue
        ip = m.group(1).strip()
        mac = normalize_mac(m.group(2))
        if _is_ignorable_mac(mac):
            continue
        # Ignore link-local/multicast/loopback/APIPA IPs (224.0.0.0 - 255.255.255.255, 169.254.*, 127.*)
        try:
            first_ip = int(ip.split(".")[0])
            if first_ip >= 224 or first_ip == 127 or ip.startswith("169.254.") or ip.endswith(".255"):
                continue
        except Exception:
            continue
        seen[mac] = ip
    return [{"ip": ip, "mac": mac} for mac, ip in sorted(seen.items())]


class LanArpGuard:
    """Tracks LAN devices via ARP and emits alerts on unknown MAC addresses."""

    def __init__(
        self,
        trusted_macs: Optional[List[str]] = None,
        auto_trust_initial_lan: bool = True,
        re_alert_cooldown_sec: float = 600.0,
    ) -> None:
        self._lock = threading.RLock()
        self._trusted_macs: Set[str] = {normalize_mac(m) for m in (trusted_macs or []) if m}
        self._auto_trust_initial = bool(auto_trust_initial_lan)
        self._re_alert_cooldown_sec = max(0.0, float(re_alert_cooldown_sec))
        self._initialized = False
        self._alerted_macs: Set[str] = set()
        self._last_alert_ts_by_mac: Dict[str, float] = {}
        self._devices: Dict[str, Dict[str, Any]] = {}

    def configure(
        self,
        trusted_macs: Optional[List[str]] = None,
        auto_trust_initial_lan: Optional[bool] = None,
    ) -> None:
        with self._lock:
            if trusted_macs is not None:
                self._trusted_macs = {normalize_mac(m) for m in trusted_macs if m}
                # Clear alerts for newly trusted MACs
                self._alerted_macs -= self._trusted_macs
            if auto_trust_initial_lan is not None:
                self._auto_trust_initial = bool(auto_trust_initial_lan)

    def trust_mac(self, mac: str) -> str:
        norm = normalize_mac(mac)
        with self._lock:
            if norm:
                self._trusted_macs.add(norm)
                self._alerted_macs.discard(norm)
                if norm in self._devices:
                    self._devices[norm]["trusted"] = True
        return norm

    def get_known_devices(self) -> List[Dict[str, Any]]:
        with self._lock:
            return [dict(v) for v in self._devices.values()]

    @staticmethod
    def _run_arp_command() -> str:
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0
        out = subprocess.check_output(
            ["arp", "-a"],
            text=True,
            errors="replace",
            stderr=subprocess.STDOUT,
            timeout=8,
            creationflags=creationflags,
        )
        return out

    def scan_once(
        self,
        *,
        arp_output_override: Optional[str] = None,
        emit_events: bool = True,
    ) -> List[Dict[str, Any]]:
        """
        Scan ARP table once and return a list of newly discovered unknown devices.
        If `emit_events=True`, emits `net.lan.unknown_device` on the Core Event Bus.
        """
        try:
            raw = arp_output_override if arp_output_override is not None else self._run_arp_command()
        except Exception as exc:
            logger.debug(f"[SysNet:ArpGuard] ARP scan failed: {exc}")
            return []

        entries = parse_arp_output(raw)
        now = time.time()
        new_unknowns: List[Dict[str, Any]] = []

        with self._lock:
            is_first_pass = not self._initialized
            for item in entries:
                mac = item["mac"]
                ip = item["ip"]
                if is_first_pass and self._auto_trust_initial:
                    self._trusted_macs.add(mac)

                is_trusted = mac in self._trusted_macs
                self._devices[mac] = {
                    "ip": ip,
                    "mac": mac,
                    "trusted": is_trusted,
                    "last_seen": now,
                }

                if not is_trusted and mac not in self._alerted_macs:
                    last_alert = self._last_alert_ts_by_mac.get(mac, 0.0)
                    if last_alert > 0.0 and (now - last_alert) < self._re_alert_cooldown_sec:
                        continue
                    self._alerted_macs.add(mac)
                    self._last_alert_ts_by_mac[mac] = now
                    new_unknowns.append({"ip": ip, "mac": mac})

            self._initialized = True

        if emit_events and new_unknowns:
            try:
                from hecos.core.events import bus as event_bus
                for dev in new_unknowns:
                    event_bus.emit(
                        "net.lan.unknown_device",
                        payload={
                            "ip": dev["ip"],
                            "mac": dev["mac"],
                            "known_count": len(self._devices),
                        },
                        source="HPM_SYS_NET",
                        severity="critical",
                        offline_safe=True,
                    )
            except Exception as exc:
                logger.error(f"[SysNet:ArpGuard] Failed emitting ARP alert: {exc}")

        return new_unknowns
