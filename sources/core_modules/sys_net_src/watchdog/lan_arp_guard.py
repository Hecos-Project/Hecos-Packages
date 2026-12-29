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
from .lan_device_resolver import LanDeviceResolver, is_randomized_mac, normalize_mac

# Match IPv4 + MAC pairs on Windows (xx-xx-xx-xx-xx-xx) and POSIX (xx:xx:xx:xx:xx:xx)
_ARP_ENTRY_RE = re.compile(
    r"(\d{1,3}(?:\.\d{1,3}){3})\s+(?:at\s+)?([0-9a-fA-F]{2}(?:[:-][0-9a-fA-F]{2}){5})"
)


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
        known_rejoin_absence_sec: float = 120.0,
        device_names: Optional[Dict[str, str]] = None,
    ) -> None:
        self._lock = threading.RLock()
        self._trusted_macs: Set[str] = {normalize_mac(m) for m in (trusted_macs or []) if m}
        self._device_names: Dict[str, str] = {
            normalize_mac(k): str(v).strip()[:80]
            for k, v in (device_names or {}).items()
            if k and str(v or "").strip()
        }
        self._auto_trust_initial = bool(auto_trust_initial_lan)
        self._re_alert_cooldown_sec = max(0.0, float(re_alert_cooldown_sec))
        self._known_rejoin_absence_sec = max(0.0, float(known_rejoin_absence_sec))
        self._initialized = False
        self._alerted_macs: Set[str] = set()
        self._present_macs: Set[str] = set()
        self._last_alert_ts_by_mac: Dict[str, float] = {}
        self._last_seen_by_mac: Dict[str, float] = {}
        self._devices: Dict[str, Dict[str, Any]] = {}
        self._resolver = LanDeviceResolver()

    def configure(
        self,
        trusted_macs: Optional[List[str]] = None,
        auto_trust_initial_lan: Optional[bool] = None,
        device_names: Optional[Dict[str, str]] = None,
    ) -> None:
        with self._lock:
            if trusted_macs is not None:
                self._trusted_macs = {normalize_mac(m) for m in trusted_macs if m}
                # Clear alerts for newly trusted MACs
                self._alerted_macs -= self._trusted_macs
            if auto_trust_initial_lan is not None:
                self._auto_trust_initial = bool(auto_trust_initial_lan)
            if device_names is not None:
                self._device_names = {
                    normalize_mac(k): str(v).strip()[:80]
                    for k, v in device_names.items()
                    if k and str(v or "").strip()
                }
                for mac, dev in self._devices.items():
                    alias = self._device_names.get(mac, "")
                    dev["alias"] = alias
                    if alias:
                        dev["device_name"] = alias
                        dev["name_source"] = "alias"
                    elif dev.get("hostname"):
                        dev["device_name"] = dev["hostname"]
                    else:
                        dev["device_name"] = ""
                        dev["name_source"] = ""

    def set_device_name(self, mac: str, name: str) -> str:
        norm = normalize_mac(mac)
        clean = str(name or "").strip()[:80]
        with self._lock:
            if not norm:
                return ""
            if clean:
                self._device_names[norm] = clean
            else:
                self._device_names.pop(norm, None)
            if norm in self._devices:
                dev = self._devices[norm]
                dev["alias"] = clean
                resolved = self._resolver.resolve(dev["ip"], norm, alias=clean, active_probe=False)
                dev.update(resolved)
        return clean

    def trust_mac(self, mac: str) -> str:
        norm = normalize_mac(mac)
        with self._lock:
            if norm:
                self._trusted_macs.add(norm)
                self._alerted_macs.discard(norm)
                if norm in self._devices:
                    self._devices[norm]["trusted"] = True
        return norm

    def untrust_mac(self, mac: str) -> str:
        norm = normalize_mac(mac)
        with self._lock:
            if norm:
                self._trusted_macs.discard(norm)
                if norm in self._devices:
                    self._devices[norm]["trusted"] = False
        return norm

    def refresh_device_names(self, *, force: bool = True) -> List[Dict[str, Any]]:
        """Actively refresh SSDP/rDNS/NetBIOS names for currently known devices."""
        with self._lock:
            snapshot = [{"ip": d["ip"], "mac": d["mac"]} for d in self._devices.values()]
        if snapshot:
            self._resolver.warm_batch(snapshot, force=force)
            with self._lock:
                for item in snapshot:
                    mac = item["mac"]
                    if mac in self._devices:
                        alias = self._device_names.get(mac, "")
                        self._devices[mac].update(
                            self._resolver.resolve(item["ip"], mac, alias=alias, active_probe=False)
                        )
        return self.get_known_devices()

    def get_known_devices(self) -> List[Dict[str, Any]]:
        with self._lock:
            out: List[Dict[str, Any]] = []
            for mac, v in self._devices.items():
                d = dict(v)
                alias = self._device_names.get(mac, d.get("alias", ""))
                d["alias"] = alias
                if alias:
                    d["device_name"] = alias
                    d["name_source"] = "alias"
                d.setdefault("hostname", "")
                d.setdefault("manufacturer", "")
                d.setdefault("model", "")
                d.setdefault("device_name", d.get("hostname", ""))
                d.setdefault("name_source", "alias" if alias else "")
                d.setdefault("is_random_mac", is_randomized_mac(mac))
                out.append(d)
            return out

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
        resolve_names: Optional[bool] = None,
        now_override: Optional[float] = None,
    ) -> List[Dict[str, Any]]:
        """
        Scan ARP table once and return a list of newly discovered untrusted devices.
        If `emit_events=True`:
          - emits `net.lan.unknown_device` (critical) for untrusted MAC addresses
          - emits `net.lan.known_device_joined` (info) when a trusted MAC returns after absence
        """
        try:
            raw = arp_output_override if arp_output_override is not None else self._run_arp_command()
        except Exception as exc:
            logger.debug(f"[SysNet:ArpGuard] ARP scan failed: {exc}")
            return []

        entries = parse_arp_output(raw)
        do_probe = (arp_output_override is None) if resolve_names is None else bool(resolve_names)
        if do_probe and entries:
            # Refresh SSDP (cached 180s) outside lock so Smart TV friendlyNames are ready immediately
            self._resolver.refresh_ssdp_if_needed(sample_ip=entries[0]["ip"], force=False)

        now = float(now_override) if now_override is not None else time.time()
        new_unknowns: List[Dict[str, Any]] = []
        known_joined: List[Dict[str, Any]] = []
        devices_to_probe: List[Dict[str, str]] = []
        seen_this_pass: Set[str] = set()

        with self._lock:
            is_first_pass = not self._initialized
            prev_present = set(self._present_macs)
            for item in entries:
                mac = item["mac"]
                ip = item["ip"]
                seen_this_pass.add(mac)
                if is_first_pass and self._auto_trust_initial:
                    self._trusted_macs.add(mac)

                is_trusted = mac in self._trusted_macs
                alias = self._device_names.get(mac, "")
                resolved = self._resolver.resolve(ip, mac, alias=alias, active_probe=False)
                prev_seen = self._last_seen_by_mac.get(mac, 0.0)
                self._last_seen_by_mac[mac] = now
                self._devices[mac] = {
                    "ip": ip,
                    "mac": mac,
                    "trusted": is_trusted,
                    "last_seen": now,
                    **resolved,
                }
                if not resolved.get("device_name") and do_probe:
                    devices_to_probe.append({"ip": ip, "mac": mac})

                if is_trusted:
                    if not is_first_pass and mac not in prev_present:
                        absent_for = (now - prev_seen) if prev_seen > 0.0 else self._known_rejoin_absence_sec
                        if absent_for >= self._known_rejoin_absence_sec:
                            known_joined.append({"ip": ip, "mac": mac, **resolved})
                elif mac not in self._alerted_macs:
                    last_alert = self._last_alert_ts_by_mac.get(mac, 0.0)
                    if last_alert > 0.0 and (now - last_alert) < self._re_alert_cooldown_sec:
                        continue
                    self._alerted_macs.add(mac)
                    self._last_alert_ts_by_mac[mac] = now
                    new_unknowns.append({
                        "ip": ip,
                        "mac": mac,
                        **resolved,
                    })

            self._present_macs = seen_this_pass
            self._initialized = True

        # Active rDNS/NetBIOS/SSDP resolution for newly appearing devices BEFORE emitting events
        to_enrich = new_unknowns + known_joined
        if do_probe and to_enrich:
            self._resolver.refresh_ssdp_if_needed(sample_ip=to_enrich[0]["ip"], force=True)
            for dev in to_enrich:
                if not dev.get("alias"):
                    enriched = self._resolver.resolve(
                        dev["ip"], dev["mac"], alias=dev.get("alias", ""), active_probe=True, force_probe=False
                    )
                    dev.update(enriched)
                    with self._lock:
                        if dev["mac"] in self._devices:
                            self._devices[dev["mac"]].update(enriched)

        # Warm names for other unnamed devices gently in background (non-blocking)
        if do_probe and devices_to_probe:
            handled_macs = {u["mac"] for u in to_enrich}
            remaining = [x for x in devices_to_probe if x["mac"] not in handled_macs]
            if remaining:
                threading.Thread(
                    target=self._background_resolve_batch,
                    args=(remaining,),
                    daemon=True,
                    name="SysNetLanNames",
                ).start()

        if emit_events and (new_unknowns or known_joined):
            try:
                from hecos.core.events import bus as event_bus
                for dev in new_unknowns:
                    event_bus.emit(
                        "net.lan.unknown_device",
                        payload={
                            "ip": dev["ip"],
                            "mac": dev["mac"],
                            "device_name": str(dev.get("device_name") or "").strip(),
                            "hostname": str(dev.get("hostname") or ""),
                            "alias": str(dev.get("alias") or ""),
                            "manufacturer": str(dev.get("manufacturer") or ""),
                            "name_source": str(dev.get("name_source") or ""),
                            "is_random_mac": bool(dev.get("is_random_mac")),
                            "known_count": len(self._devices),
                        },
                        source="HPM_SYS_NET",
                        severity="critical",
                        offline_safe=True,
                    )
                for dev in known_joined:
                    event_bus.emit(
                        "net.lan.known_device_joined",
                        payload={
                            "ip": dev["ip"],
                            "mac": dev["mac"],
                            "device_name": str(dev.get("device_name") or "").strip(),
                            "hostname": str(dev.get("hostname") or ""),
                            "alias": str(dev.get("alias") or ""),
                            "manufacturer": str(dev.get("manufacturer") or ""),
                            "name_source": str(dev.get("name_source") or ""),
                            "is_random_mac": bool(dev.get("is_random_mac")),
                            "known_count": len(self._devices),
                        },
                        source="HPM_SYS_NET",
                        severity="info",
                        offline_safe=True,
                    )
            except Exception as exc:
                logger.error(f"[SysNet:ArpGuard] Failed emitting ARP alert: {exc}")

        return new_unknowns

    def _background_resolve_batch(self, items: List[Dict[str, str]]) -> None:
        try:
            self._resolver.warm_batch(items, force=False)
            with self._lock:
                for item in items:
                    mac = item["mac"]
                    if mac in self._devices:
                        alias = self._device_names.get(mac, "")
                        self._devices[mac].update(
                            self._resolver.resolve(item["ip"], mac, alias=alias, active_probe=False)
                        )
        except Exception as exc:
            logger.debug(f"[SysNet:ArpGuard] Background name resolution skipped: {exc}")
