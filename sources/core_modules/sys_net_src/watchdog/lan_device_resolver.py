"""
sys_net/watchdog/lan_device_resolver.py
Local-only, zero-dependency LAN device name resolver for Hecos Sys Net.
Combines (in priority order):
  1. User-assigned friendly alias (e.g. "TV Lab")
  2. UPnP / SSDP `<friendlyName>` & `<manufacturer>` (smart TVs, cast/media devices)
  3. Reverse DNS (`socket.gethostbyaddr` with hard thread timeout)
  4. NetBIOS (`nbtstat -A` on Windows / skipped on POSIX)
Also flags locally-administered (private/randomized) MAC addresses so users
understand why smartphones/laptops may appear unfamiliar.
100% local LAN — never sends MAC addresses to external cloud APIs.
"""
from __future__ import annotations

import concurrent.futures
import html
import re
import socket
import subprocess
import sys
import threading
import time
import urllib.request
from typing import Any, Dict, List, Optional

from hecos.core.logging import logger

_SSDP_TAG_RE = {
    "name": re.compile(r"<friendlyName>(.*?)</friendlyName>", re.I | re.S),
    "manufacturer": re.compile(r"<manufacturer>(.*?)</manufacturer>", re.I | re.S),
    "model": re.compile(r"<modelName>(.*?)</modelName>", re.I | re.S),
}
_LOCATION_RE = re.compile(r"^LOCATION:\s*(\S+)", re.I | re.M)
_NBTSTAT_UNIQUE_RE = re.compile(r"^\s*([^\s<]+)\s+<00>\s+UNIQUE", re.M)


def normalize_mac(mac: str) -> str:
    """Normalize a MAC address to lowercase colon-separated format."""
    return str(mac or "").strip().lower().replace("-", ":")


def is_randomized_mac(mac: str) -> bool:
    """Return True if the MAC is a locally-administered (private/randomized) unicast MAC."""
    norm = normalize_mac(mac)
    if not norm:
        return False
    try:
        first_octet = int(norm.split(":")[0], 16)
        return bool((first_octet & 0x02) and not (first_octet & 0x01))
    except Exception:
        return False


def _local_ip_for(target_ip: str = "192.168.1.1") -> str:
    """Determine the local LAN interface IPv4 used to reach `target_ip` (no packets sent)."""
    sock = None
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.connect((target_ip or "192.168.1.1", 80))
        return sock.getsockname()[0]
    except Exception:
        return ""
    finally:
        if sock is not None:
            try:
                sock.close()
            except Exception:
                pass


def _clean_label(raw: str) -> str:
    txt = html.unescape(str(raw or "")).strip()
    txt = re.sub(r"\s+", " ", txt)
    return txt[:80]


def _fetch_ssdp_xml(url: str, timeout: float = 1.2) -> Dict[str, str]:
    try:
        if not url.lower().startswith(("http://", "https://")):
            return {}
        req = urllib.request.Request(url, headers={"User-Agent": "Hecos-SysNet/2.2"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            xml = resp.read(24576).decode("utf-8", errors="ignore")
        out: Dict[str, str] = {}
        for key, pat in _SSDP_TAG_RE.items():
            m = pat.search(xml)
            if m:
                val = _clean_label(m.group(1))
                if val:
                    out[key] = val
        return out
    except Exception:
        return {}


def discover_ssdp_devices(local_ip: str = "", timeout: float = 1.5) -> Dict[str, Dict[str, str]]:
    """Send a fast local UPnP/SSDP M-SEARCH and fetch `<friendlyName>` XML metadata."""
    msg = "\r\n".join([
        "M-SEARCH * HTTP/1.1",
        "HOST: 239.255.255.250:1900",
        'MAN: "ssdp:discover"',
        "MX: 1",
        "ST: upnp:rootdevice",
        "",
        "",
    ]).encode("utf-8")

    locs: Dict[str, str] = {}
    sock = None
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
        if local_ip:
            try:
                sock.bind((local_ip, 0))
                sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(local_ip))
            except OSError:
                pass
        sock.settimeout(0.4)
        sock.sendto(msg, ("239.255.255.250", 1900))
        deadline = time.monotonic() + max(0.5, float(timeout))
        while time.monotonic() < deadline:
            try:
                data, addr = sock.recvfrom(4096)
            except socket.timeout:
                continue
            except OSError:
                break
            ip = addr[0]
            if ip in locs:
                continue
            txt = data.decode("utf-8", errors="ignore")
            m = _LOCATION_RE.search(txt)
            if m:
                locs[ip] = m.group(1).strip()
    except Exception as exc:
        logger.debug(f"[SysNet:NameResolver] SSDP probe skipped: {exc}")
    finally:
        if sock is not None:
            try:
                sock.close()
            except Exception:
                pass

    if not locs:
        return {}

    results: Dict[str, Dict[str, str]] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=min(6, len(locs))) as pool:
        futs = {ip: pool.submit(_fetch_ssdp_xml, url) for ip, url in locs.items()}
        for ip, fut in futs.items():
            try:
                info = fut.result(timeout=1.6)
                if info:
                    results[ip] = info
            except Exception:
                pass
    return results


def resolve_reverse_dns(ip: str, timeout: float = 1.2) -> str:
    """Bounded-timeout reverse DNS lookup (safe on Windows where getaddrinfo ignores global timeout)."""
    if not ip:
        return ""
    box: Dict[str, str] = {}

    def _run() -> None:
        try:
            host = str(socket.gethostbyaddr(ip)[0] or "").strip().rstrip(".")
            if host and host != ip:
                box["host"] = _clean_label(host)
        except Exception:
            pass

    t = threading.Thread(target=_run, daemon=True, name="SysNetRDNS")
    t.start()
    t.join(timeout=max(0.2, float(timeout)))
    return box.get("host", "")


def resolve_netbios_name(ip: str, timeout: float = 1.5) -> str:
    """Resolve Windows NetBIOS computer name via `nbtstat -A <ip>`."""
    if sys.platform != "win32" or not ip:
        return ""
    try:
        out = subprocess.check_output(
            ["nbtstat", "-A", ip],
            text=True,
            errors="replace",
            stderr=subprocess.DEVNULL,
            timeout=max(0.5, float(timeout)),
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        m = _NBTSTAT_UNIQUE_RE.search(out)
        if m:
            name = _clean_label(m.group(1))
            if name and name != ip:
                return name
    except Exception:
        pass
    return ""


class LanDeviceResolver:
    """Cached, thread-safe local resolver for LAN device hostnames & UPnP friendly names."""

    def __init__(
        self,
        *,
        ssdp_ttl_sec: float = 180.0,
        host_hit_ttl_sec: float = 600.0,
        host_miss_ttl_sec: float = 120.0,
    ) -> None:
        self._lock = threading.RLock()
        self._ssdp_ttl_sec = float(ssdp_ttl_sec)
        self._host_hit_ttl_sec = float(host_hit_ttl_sec)
        self._host_miss_ttl_sec = float(host_miss_ttl_sec)
        self._last_ssdp_at: float = 0.0
        self._ssdp_by_ip: Dict[str, Dict[str, str]] = {}
        self._host_cache: Dict[str, Dict[str, Any]] = {}  # ip -> {"name": str, "source": str, "expires_at": float}

    def refresh_ssdp_if_needed(
        self,
        *,
        sample_ip: str = "192.168.1.1",
        force: bool = False,
        timeout: float = 1.5,
    ) -> Dict[str, Dict[str, str]]:
        now = time.time()
        with self._lock:
            if not force and self._last_ssdp_at > 0.0 and (now - self._last_ssdp_at) < self._ssdp_ttl_sec:
                return dict(self._ssdp_by_ip)
            self._last_ssdp_at = now
        local_ip = _local_ip_for(sample_ip)
        found = discover_ssdp_devices(local_ip=local_ip, timeout=timeout)
        with self._lock:
            # Merge fresh findings (keep recent ones for short gaps when devices briefly sleep)
            for ip, info in found.items():
                self._ssdp_by_ip[ip] = info
            if found:
                logger.debug(f"[SysNet:NameResolver] SSDP discovered {len(found)} named device(s): {list(found.keys())}")
            return dict(self._ssdp_by_ip)

    def _lookup_host_cached(self, ip: str, *, force: bool = False) -> Dict[str, str]:
        now = time.time()
        with self._lock:
            cached = self._host_cache.get(ip)
            if not force and cached and cached.get("expires_at", 0.0) > now:
                return {"name": cached.get("name", ""), "source": cached.get("source", "")}

        name = resolve_reverse_dns(ip, timeout=1.0)
        source = "dns" if name else ""
        if not name:
            name = resolve_netbios_name(ip, timeout=1.5)
            source = "netbios" if name else ""

        ttl = self._host_hit_ttl_sec if name else self._host_miss_ttl_sec
        with self._lock:
            self._host_cache[ip] = {"name": name, "source": source, "expires_at": now + ttl}
        return {"name": name, "source": source}

    def resolve(
        self,
        ip: str,
        mac: str,
        *,
        alias: str = "",
        active_probe: bool = True,
        force_probe: bool = False,
    ) -> Dict[str, Any]:
        """Resolve human-readable metadata for a LAN device without blocking on cached entries."""
        norm_mac = normalize_mac(mac)
        clean_alias = _clean_label(alias)
        rand_mac = is_randomized_mac(norm_mac)

        ssdp_info: Dict[str, str] = {}
        with self._lock:
            ssdp_info = dict(self._ssdp_by_ip.get(ip, {}))

        hostname = ssdp_info.get("name", "")
        name_source = "ssdp" if hostname else ""
        manufacturer = ssdp_info.get("manufacturer", "")
        model = ssdp_info.get("model", "")

        if not hostname and active_probe:
            host_hit = self._lookup_host_cached(ip, force=force_probe)
            if host_hit.get("name"):
                hostname = host_hit["name"]
                name_source = host_hit["source"]
        elif not hostname:
            with self._lock:
                cached = self._host_cache.get(ip)
                if cached and cached.get("name"):
                    hostname = cached["name"]
                    name_source = cached.get("source", "dns")

        if clean_alias:
            device_name = clean_alias
            effective_source = "alias"
        elif hostname:
            device_name = hostname
            effective_source = name_source
        elif manufacturer:
            device_name = f"{manufacturer} {model}".strip()
            effective_source = "ssdp_vendor"
        else:
            device_name = ""
            effective_source = ""

        return {
            "alias": clean_alias,
            "hostname": hostname,
            "manufacturer": manufacturer,
            "model": model,
            "device_name": device_name,
            "name_source": effective_source,
            "is_random_mac": rand_mac,
        }

    def warm_batch(self, entries: List[Dict[str, str]], *, force: bool = False) -> None:
        """Warm SSDP and hostname caches in parallel for a list of ARP entries."""
        if not entries:
            return
        self.refresh_ssdp_if_needed(sample_ip=entries[0].get("ip", "192.168.1.1"), force=force)
        ips = [e["ip"] for e in entries if e.get("ip")]
        if not ips:
            return
        with concurrent.futures.ThreadPoolExecutor(max_workers=min(6, len(ips))) as pool:
            futs = [pool.submit(self._lookup_host_cached, ip, force=force) for ip in ips]
            for fut in futs:
                try:
                    fut.result(timeout=3.0)
                except Exception:
                    pass
