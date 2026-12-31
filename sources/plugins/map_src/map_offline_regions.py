"""
map_offline_regions.py
Offline regional & world map tile cache, downloader, and catalog manager.
Supports local disk caching & offline street rendering across curated world regions
plus a dynamic "Current Zone / Home Area" street-level radius pack.
"""
import math
import os
import shutil
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Dict, List, Optional, Tuple
import requests

try:
    from hecos.core.logging import logger
except ImportError:
    class _FallbackLogger:
        def debug(self, *a, **kw): pass
        def info(self, *a, **kw): pass
        def warning(self, *a, **kw): pass
    logger = _FallbackLogger()


_USER_AGENT = "Hecos-MapOffline/1.3 (+https://github.com/Hecos-Project)"
_MAX_TILES_PER_JOB = 1200

OFFLINE_PROVIDERS: Dict[str, dict] = {
    "esri_streets": {
        "label": "Streets (ESRI)",
        "url": "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
        "ext": "jpg",
        "mime": "image/jpeg",
    },
    "osm": {
        "label": "OpenStreetMap",
        "url": "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
        "ext": "png",
        "mime": "image/png",
    },
    "esri_sat": {
        "label": "Satellite HD (ESRI)",
        "url": "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        "ext": "jpg",
        "mime": "image/jpeg",
    },
}

# Curated catalog grouped by scope; each entry defines bbox [south, west, north, east] and zoom range
OFFLINE_REGION_CATALOG: List[dict] = [
    {"id": "home_area", "group": "local", "name": "My Area (Home / Position ±12 km · Streets)", "dynamic": True, "radius_km": 12.0, "min_zoom": 10, "max_zoom": 15},
    {"id": "home_wide", "group": "local", "name": "Metro / Wide Area (±35 km · Roads)", "dynamic": True, "radius_km": 35.0, "min_zoom": 8, "max_zoom": 13},
    {"id": "sardegna", "group": "italy", "name": "Sardinia", "bbox": [38.85, 8.10, 41.32, 9.85], "min_zoom": 7, "max_zoom": 11},
    {"id": "italy_north", "group": "italy", "name": "Northern Italy", "bbox": [43.80, 6.60, 47.10, 13.95], "min_zoom": 6, "max_zoom": 10},
    {"id": "italy_center", "group": "italy", "name": "Central Italy", "bbox": [41.20, 9.60, 44.50, 14.20], "min_zoom": 6, "max_zoom": 10},
    {"id": "italy_south", "group": "italy", "name": "Southern Italy & Sicily", "bbox": [36.60, 12.30, 41.90, 18.60], "min_zoom": 6, "max_zoom": 10},
    {"id": "italy", "group": "europe", "name": "Italy (Full)", "bbox": [36.60, 6.60, 47.10, 18.60], "min_zoom": 5, "max_zoom": 9},
    {"id": "france", "group": "europe", "name": "France", "bbox": [41.30, -5.20, 51.10, 9.60], "min_zoom": 5, "max_zoom": 9},
    {"id": "spain", "group": "europe", "name": "Spain & Portugal", "bbox": [35.90, -9.60, 43.80, 4.40], "min_zoom": 5, "max_zoom": 9},
    {"id": "germany", "group": "europe", "name": "Germany", "bbox": [47.20, 5.80, 55.10, 15.10], "min_zoom": 5, "max_zoom": 9},
    {"id": "uk", "group": "europe", "name": "United Kingdom & Ireland", "bbox": [49.90, -10.60, 59.00, 1.80], "min_zoom": 5, "max_zoom": 9},
    {"id": "europe", "group": "europe", "name": "Europe (Full)", "bbox": [35.00, -11.00, 62.00, 32.00], "min_zoom": 3, "max_zoom": 7},
    {"id": "north_america", "group": "world", "name": "North America", "bbox": [14.00, -135.00, 62.00, -52.00], "min_zoom": 2, "max_zoom": 6},
    {"id": "south_america", "group": "world", "name": "South America", "bbox": [-56.00, -82.00, 13.00, -34.00], "min_zoom": 2, "max_zoom": 6},
    {"id": "asia", "group": "world", "name": "Asia", "bbox": [-10.00, 35.00, 55.00, 148.00], "min_zoom": 2, "max_zoom": 5},
    {"id": "japan", "group": "world", "name": "Japan", "bbox": [30.50, 129.00, 45.70, 146.00], "min_zoom": 4, "max_zoom": 8},
    {"id": "africa", "group": "world", "name": "Africa", "bbox": [-35.00, -18.00, 37.50, 52.00], "min_zoom": 2, "max_zoom": 6},
    {"id": "oceania", "group": "world", "name": "Oceania", "bbox": [-47.00, 110.00, -8.00, 179.00], "min_zoom": 2, "max_zoom": 6},
    {"id": "antarctica", "group": "world", "name": "Antarctica", "bbox": [-84.00, -180.00, -60.00, 180.00], "min_zoom": 1, "max_zoom": 4},
    {"id": "world_base", "group": "world", "name": "World Base (z0–z5)", "bbox": [-80.00, -180.00, 80.00, 180.00], "min_zoom": 0, "max_zoom": 5},
]


def latlon_to_tile(lat: float, lon: float, zoom: int) -> Tuple[int, int]:
    lat_c = max(-85.0511, min(85.0511, float(lat)))
    lon_c = max(-180.0, min(180.0, float(lon)))
    n = 1 << zoom
    x = int((lon_c + 180.0) / 360.0 * n)
    lat_r = math.radians(lat_c)
    y = int((1.0 - math.asinh(math.tan(lat_r)) / math.pi) / 2.0 * n)
    return max(0, min(n - 1, x)), max(0, min(n - 1, y))


def bbox_from_center(lat: float, lon: float, radius_km: float) -> List[float]:
    dlat = radius_km / 111.32
    cos_lat = max(0.2, abs(math.cos(math.radians(lat))))
    dlon = radius_km / (111.32 * cos_lat)
    return [
        max(-85.0, lat - dlat),
        max(-180.0, lon - dlon),
        min(85.0, lat + dlat),
        min(180.0, lon + dlon),
    ]


def enumerate_region_tiles(bbox: List[float], min_zoom: int, max_zoom: int, cap: int = _MAX_TILES_PER_JOB) -> List[Tuple[int, int, int]]:
    south, west, north, east = bbox
    tiles: List[Tuple[int, int, int]] = []
    for z in range(max(0, min_zoom), min(18, max_zoom) + 1):
        x0, y0 = latlon_to_tile(north, west, z)
        x1, y1 = latlon_to_tile(south, east, z)
        xa, xb = min(x0, x1), max(x0, x1)
        ya, yb = min(y0, y1), max(y0, y1)
        for x in range(xa, xb + 1):
            for y in range(ya, yb + 1):
                tiles.append((z, x, y))
                if len(tiles) >= cap:
                    return tiles
    return tiles


class OfflineRegionManager:
    """Downloads, manages, and serves locally cached map tiles."""

    def __init__(self, base_dir: str, settings_store):
        self.base_dir = base_dir
        self.settings_store = settings_store
        self.cache_dir = os.path.join(base_dir, "tile_cache")
        self._lock = threading.Lock()
        self._cancel_flag = threading.Event()
        self._on_status_change = None
        self._job: dict = {
            "running": False,
            "region_id": None,
            "region_name": "",
            "provider": "esri_streets",
            "total": 0,
            "done": 0,
            "skipped": 0,
            "failed": 0,
            "bytes": 0,
            "percent": 0,
            "error": "",
        }

    def tile_path(self, provider: str, z: int, x: int, y: int) -> Tuple[str, str]:
        prov = OFFLINE_PROVIDERS.get(provider) or OFFLINE_PROVIDERS["esri_streets"]
        ext = prov["ext"]
        path = os.path.join(self.cache_dir, provider, str(z), str(x), f"{y}.{ext}")
        return path, prov["mime"]

    def get_cached_or_fetch_tile(self, provider: str, z: int, x: int, y: int) -> Optional[Tuple[bytes, str]]:
        if provider not in OFFLINE_PROVIDERS:
            return None
        path, mime = self.tile_path(provider, z, x, y)
        if os.path.exists(path):
            try:
                with open(path, "rb") as fh:
                    return fh.read(), mime
            except Exception:
                return None

        settings = self.settings_store.get()
        if not settings.get("enable_online_services", False):
            return None

        return self._download_single_tile(provider, z, x, y)

    def _download_single_tile(self, provider: str, z: int, x: int, y: int) -> Optional[Tuple[bytes, str]]:
        prov = OFFLINE_PROVIDERS.get(provider)
        if not prov:
            return None
        path, mime = self.tile_path(provider, z, x, y)
        if os.path.exists(path):
            try:
                with open(path, "rb") as fh:
                    return fh.read(), mime
            except Exception:
                pass
        url = prov["url"].format(z=z, x=x, y=y)
        try:
            r = requests.get(url, headers={"User-Agent": _USER_AGENT}, timeout=8)
            if r.status_code == 200 and r.content:
                os.makedirs(os.path.dirname(path), exist_ok=True)
                tmp = f"{path}.tmp"
                with open(tmp, "wb") as fh:
                    fh.write(r.content)
                os.replace(tmp, path)
                return r.content, mime
        except Exception as exc:
            logger.debug("MAP", f"Tile fetch error {provider} {z}/{x}/{y}: {exc}")
        return None

    def get_cache_stats(self) -> dict:
        total_files = 0
        total_bytes = 0
        by_provider: Dict[str, dict] = {}
        if os.path.isdir(self.cache_dir):
            for prov in os.listdir(self.cache_dir):
                pdir = os.path.join(self.cache_dir, prov)
                if not os.path.isdir(pdir):
                    continue
                cnt = 0
                b = 0
                min_z: Optional[int] = None
                max_z: Optional[int] = None
                for root, _dirs, files in os.walk(pdir):
                    z_val: Optional[int] = None
                    rel = os.path.relpath(root, pdir)
                    head = rel.split(os.sep)[0] if rel and rel != "." else ""
                    if head.isdigit():
                        z_val = int(head)
                    for f in files:
                        if f.endswith((".png", ".jpg", ".jpeg")):
                            fp = os.path.join(root, f)
                            cnt += 1
                            if z_val is not None:
                                min_z = z_val if min_z is None else min(min_z, z_val)
                                max_z = z_val if max_z is None else max(max_z, z_val)
                            try:
                                b += os.path.getsize(fp)
                            except OSError:
                                pass
                if cnt:
                    by_provider[prov] = {
                        "tiles": cnt,
                        "mb": round(b / (1024 * 1024), 2),
                        "min_zoom": min_z if min_z is not None else 0,
                        "max_zoom": max_z if max_z is not None else 15,
                    }
                    total_files += cnt
                    total_bytes += b
        return {"tiles": total_files, "bytes": total_bytes, "mb": round(total_bytes / (1024 * 1024), 2), "providers": by_provider}

    def get_catalog(self, lat: Optional[float] = None, lon: Optional[float] = None) -> List[dict]:
        c_lat = float(lat) if lat is not None else 39.3765
        c_lon = float(lon) if lon is not None else 9.1563
        out = []
        for entry in OFFLINE_REGION_CATALOG:
            item = dict(entry)
            bbox = bbox_from_center(c_lat, c_lon, entry.get("radius_km", 12.0)) if entry.get("dynamic") else entry["bbox"]
            tiles = enumerate_region_tiles(bbox, entry["min_zoom"], entry["max_zoom"])
            item["estimated_tiles"] = len(tiles)
            item["estimated_mb"] = round(len(tiles) * 0.016, 1)
            item["bbox"] = bbox
            out.append(item)
        return out

    def get_status(self) -> dict:
        with self._lock:
            status = dict(self._job)
        if status.get("running"):
            status["state"] = "running"
        elif status.get("error"):
            status["state"] = "cancelled" if str(status.get("error")).lower() == "cancelled" else "error"
        elif int(status.get("total") or 0) > 0 and int(status.get("done") or 0) >= int(status.get("total") or 0):
            status["state"] = "completed"
        else:
            status["state"] = "idle"
        status["cache"] = self.get_cache_stats()
        return status

    def cancel_download(self) -> dict:
        self._cancel_flag.set()
        return self.get_status()

    def clear_cache(self, provider: Optional[str] = None) -> dict:
        self._cancel_flag.set()
        target = os.path.join(self.cache_dir, provider) if provider else self.cache_dir
        if os.path.exists(target):
            shutil.rmtree(target, ignore_errors=True)
            logger.info("MAP", f"Offline tile cache cleared ({provider or 'all providers'}).")
        return self.get_cache_stats()

    def set_status_listener(self, cb) -> None:
        self._on_status_change = cb

    def _notify_status(self) -> None:
        cb = self._on_status_change
        if callable(cb):
            try:
                cb(self.get_status())
            except Exception:
                pass

    def has_tiles_for_area(self, lat: float, lon: float, provider: str = "esri_streets", zoom: int = 10) -> bool:
        """Quick check whether at least one cached tile exists around (lat, lon) at a given zoom."""
        if provider not in OFFLINE_PROVIDERS:
            return False
        for z in (zoom, max(0, zoom - 1), min(18, zoom + 1), max(0, zoom - 2)):
            x, y = latlon_to_tile(lat, lon, z)
            p, _ = self.tile_path(provider, z, x, y)
            if os.path.exists(p):
                return True
        return False

    def find_region_for_point(self, lat: float, lon: float) -> Optional[dict]:
        """Return the smallest non-dynamic curated region whose bbox contains (lat, lon)."""
        candidates = []
        for entry in OFFLINE_REGION_CATALOG:
            if entry.get("dynamic"):
                continue
            bbox = entry.get("bbox")
            if not bbox or len(bbox) != 4:
                continue
            s, w, n, e = bbox
            if s <= lat <= n and w <= lon <= e and entry["id"] != "world_base":
                area = abs(n - s) * abs(e - w)
                candidates.append((area, entry))
        if not candidates:
            return None
        candidates.sort(key=lambda item: item[0])
        chosen = dict(candidates[0][1])
        tiles = enumerate_region_tiles(chosen["bbox"], chosen["min_zoom"], chosen["max_zoom"])
        chosen["estimated_tiles"] = len(tiles)
        chosen["estimated_mb"] = round(len(tiles) * 0.016, 1)
        return chosen

    def get_area_info(self, lat: float, lon: float, provider: str = "esri_streets", zoom: Optional[int] = None) -> dict:
        """Inspect whether tiles around (lat, lon) are cached and suggest matching region/area bounds."""
        prov = str(provider or "esri_streets").strip().lower()
        if prov.startswith("local:"):
            return {"provider": prov, "is_external_local": True, "cached": True, "region": None}
        if prov not in OFFLINE_PROVIDERS:
            prov = "esri_streets"
        region = self.find_region_for_point(lat, lon)
        probe_z = int(round(zoom)) if zoom is not None else 6
        probe_z = max(0, min(18, probe_z))
        cached = self.has_tiles_for_area(lat, lon, provider=prov, zoom=probe_z)
        if not cached and region:
            reg_z = max(region["min_zoom"], min(region["max_zoom"], region["min_zoom"] + 1))
            cached = self.has_tiles_for_area(lat, lon, provider=prov, zoom=reg_z)
        area_bbox = bbox_from_center(lat, lon, 25.0)
        area_tiles = enumerate_region_tiles(area_bbox, 6, 13)
        return {
            "provider": prov,
            "is_external_local": False,
            "cached": bool(cached),
            "region": region,
            "area_estimated_tiles": len(area_tiles),
            "area_estimated_mb": round(len(area_tiles) * 0.016, 1),
        }

    def remove_bbox_tiles(
        self,
        bbox: List[float],
        min_zoom: int,
        max_zoom: int,
        provider: Optional[str] = None,
    ) -> dict:
        """Delete only cached tiles inside the given bounding box and zoom range."""
        targets = [provider] if (provider and provider in OFFLINE_PROVIDERS) else list(OFFLINE_PROVIDERS.keys())
        tiles = enumerate_region_tiles(bbox, min_zoom, max_zoom, cap=5000)
        removed = 0
        freed_bytes = 0
        touched_dirs = set()
        for prov in targets:
            for z, x, y in tiles:
                p, _ = self.tile_path(prov, z, x, y)
                if os.path.exists(p):
                    try:
                        freed_bytes += os.path.getsize(p)
                        os.remove(p)
                        removed += 1
                        touched_dirs.add(os.path.dirname(p))
                    except OSError:
                        pass
        for d in touched_dirs:
            try:
                if os.path.isdir(d) and not os.listdir(d):
                    os.rmdir(d)
            except OSError:
                pass
        freed_mb = round(freed_bytes / (1024 * 1024), 2)
        logger.info("MAP", f"Removed {removed} cached tile(s) ({freed_mb} MB) for area bbox={bbox} z{min_zoom}-{max_zoom}")
        self._notify_status()
        return {"removed_tiles": removed, "freed_mb": freed_mb, "cache": self.get_cache_stats()}

    def start_download_bbox(
        self,
        bbox: List[float],
        name: str,
        provider: str = "esri_streets",
        min_zoom: int = 8,
        max_zoom: int = 13,
        region_id: str = "custom_area",
    ) -> dict:
        """Start an offline tile download for an arbitrary bounding box (used by AI for any location)."""
        if provider not in OFFLINE_PROVIDERS:
            return {"ok": False, "error": f"Invalid provider: {provider}"}
        with self._lock:
            if self._job.get("running"):
                return {"ok": False, "error": "Download already in progress."}
        tiles = enumerate_region_tiles(bbox, min_zoom, max_zoom)
        return self._run_tile_job(region_id=region_id, region_name=name, provider=provider, tiles=tiles)

    def start_download(
        self,
        region_id: str,
        provider: str = "esri_streets",
        lat: Optional[float] = None,
        lon: Optional[float] = None,
    ) -> dict:
        if provider not in OFFLINE_PROVIDERS:
            return {"ok": False, "error": f"Invalid provider: {provider}"}

        entry = next((r for r in OFFLINE_REGION_CATALOG if r["id"] == region_id), None)
        if not entry:
            return {"ok": False, "error": f"Unknown region: {region_id}"}

        with self._lock:
            if self._job.get("running"):
                return {"ok": False, "error": "Download already in progress."}

        c_lat = float(lat) if lat is not None else 39.3765
        c_lon = float(lon) if lon is not None else 9.1563
        bbox = bbox_from_center(c_lat, c_lon, entry.get("radius_km", 12.0)) if entry.get("dynamic") else entry["bbox"]
        tiles = enumerate_region_tiles(bbox, entry["min_zoom"], entry["max_zoom"])
        return self._run_tile_job(region_id=region_id, region_name=entry["name"], provider=provider, tiles=tiles)

    def _run_tile_job(self, region_id: str, region_name: str, provider: str, tiles: List[Tuple[int, int, int]]) -> dict:
        self._cancel_flag.clear()
        t0 = time.monotonic()
        with self._lock:
            self._job = {
                "running": True,
                "region_id": region_id,
                "region_name": region_name,
                "provider": provider,
                "total": len(tiles),
                "done": 0,
                "skipped": 0,
                "failed": 0,
                "bytes": 0,
                "percent": 0,
                "error": "",
            }
        logger.info("MAP", f"Offline download started: region='{region_id}' ({region_name}), provider='{provider}', tiles={len(tiles)}")
        self._notify_status()

        def _worker():
            last_emit = 0.0
            last_pct_log = 0
            with ThreadPoolExecutor(max_workers=4) as pool:
                futures = {}
                for z, x, y in tiles:
                    if self._cancel_flag.is_set():
                        break
                    path, _mime = self.tile_path(provider, z, x, y)
                    if os.path.exists(path):
                        with self._lock:
                            self._job["done"] += 1
                            self._job["skipped"] += 1
                            self._job["percent"] = int(self._job["done"] * 100 / max(1, self._job["total"]))
                        continue
                    futures[pool.submit(self._download_single_tile, provider, z, x, y)] = (z, x, y)

                for fut in as_completed(futures):
                    if self._cancel_flag.is_set():
                        break
                    res = fut.result()
                    with self._lock:
                        self._job["done"] += 1
                        if res:
                            self._job["bytes"] += len(res[0])
                        else:
                            self._job["failed"] += 1
                        self._job["percent"] = int(self._job["done"] * 100 / max(1, self._job["total"]))
                        pct = self._job["percent"]
                    if pct >= last_pct_log + 25 and pct < 100:
                        last_pct_log = pct
                        logger.debug("MAP", f"Offline download progress '{region_id}': {pct}% ({self._job['done']}/{self._job['total']}, failed={self._job['failed']})")
                    now = time.monotonic()
                    if now - last_emit >= 0.75:
                        last_emit = now
                        self._notify_status()

            elapsed = round(time.monotonic() - t0, 1)
            with self._lock:
                self._job["running"] = False
                cancelled = self._cancel_flag.is_set()
                if cancelled:
                    self._job["error"] = "Cancelled"
                snap = dict(self._job)
            mb = round(snap["bytes"] / (1024 * 1024), 2)
            if cancelled:
                logger.info("MAP", f"Offline download cancelled: '{region_id}' ({snap['done']}/{snap['total']} done, {mb} MB, {elapsed}s)")
            else:
                logger.info("MAP", f"Offline download completed: '{region_id}' ({snap['done']}/{snap['total']}, skipped={snap['skipped']}, failed={snap['failed']}, {mb} MB, {elapsed}s)")
            self._notify_status()

        threading.Thread(target=_worker, daemon=True, name="MapOfflineTileDownloader").start()
        return {"ok": True, "status": self.get_status()}
