"""
map_settings.py
Persistent settings and disk geocode-cache management for Maps.
"""
import json
import os
import re
from typing import Dict

try:
    from hecos.core.logging import logger
except ImportError:
    class _FallbackLogger:
        def debug(self, *a, **kw): pass
        def info(self, *a, **kw): pass
        def warning(self, *a, **kw): pass
    logger = _FallbackLogger()


DEFAULT_WIDGET_SETTINGS: Dict[str, object] = {
    "default_source": "profile",
    "tile_style": "local",
    "local_theme": "cyber_dark",
    "offline_tile_provider": "esri_streets",
    "zoom": 13,
    "auto_fallback": True,
    "show_coords": True,
    "show_tech_hud": True,
    "custom_address": "",
    "enable_online_services": False,
}

_VALID_SOURCES = {"profile", "gps", "ip", "manual"}
_VALID_TILES = {"local", "vector_dark", "vector_liberty", "osm", "satellite", "topo"}
_VALID_LOCAL_THEMES = {"cyber_dark", "cyber_slate"}
_VALID_OFFLINE_PROVIDERS = {"esri_streets", "osm", "esri_sat"}
_LOCAL_PROVIDER_RE = re.compile(r"^local:[a-z0-9_-]{1,32}$")


class MapSettingsStore:
    """Manages normalized widget settings and persistent disk geocode cache."""

    def __init__(self, base_dir: str):
        self.base_dir = base_dir
        self.settings_path = os.path.join(base_dir, "map_widget_settings.json")
        self.disk_cache_path = os.path.join(base_dir, "map_geocode_cache.json")

    @staticmethod
    def normalize(raw: dict) -> dict:
        src = str(raw.get("default_source", "profile")).strip().lower()
        tile = str(raw.get("tile_style", "local")).strip().lower()
        if tile in ("dark", "voyager"):
            tile = "vector_dark" if tile == "dark" else "vector_liberty"
        if tile not in _VALID_TILES:
            tile = "local"

        online_enabled = bool(raw.get("enable_online_services", False))
        if tile != "local" and "tile_style" in raw and "enable_online_services" not in raw:
            online_enabled = True

        ltheme = str(raw.get("local_theme", "cyber_dark")).strip().lower()
        off_prov = str(raw.get("offline_tile_provider", "esri_streets")).strip().lower()
        if off_prov not in _VALID_OFFLINE_PROVIDERS and not _LOCAL_PROVIDER_RE.match(off_prov):
            off_prov = "esri_streets"
        try:
            zoom = int(raw.get("zoom", 13))
        except (TypeError, ValueError):
            zoom = 13
        zoom = max(2, min(18, zoom))

        return {
            "default_source": src if src in _VALID_SOURCES else "profile",
            "tile_style": tile,
            "local_theme": ltheme if ltheme in _VALID_LOCAL_THEMES else "cyber_dark",
            "offline_tile_provider": off_prov,
            "zoom": zoom,
            "auto_fallback": bool(raw.get("auto_fallback", True)),
            "show_coords": bool(raw.get("show_coords", True)),
            "show_tech_hud": bool(raw.get("show_tech_hud", True)),
            "custom_address": str(raw.get("custom_address") or "").strip()[:200],
            "enable_online_services": online_enabled,
        }

    def get(self) -> dict:
        merged = dict(DEFAULT_WIDGET_SETTINGS)
        try:
            if os.path.exists(self.settings_path):
                with open(self.settings_path, "r", encoding="utf-8") as fh:
                    saved = json.load(fh)
                if isinstance(saved, dict):
                    merged = self.normalize({**merged, **saved})
        except Exception as exc:
            logger.debug("MAP", f"Settings read fallback: {exc}")
        return merged

    def save(self, payload: dict) -> dict:
        updated = self.normalize({**self.get(), **(payload or {})})
        try:
            tmp_path = f"{self.settings_path}.tmp"
            with open(tmp_path, "w", encoding="utf-8") as fh:
                json.dump(updated, fh, indent=2, ensure_ascii=False)
            os.replace(tmp_path, self.settings_path)
        except Exception as exc:
            logger.warning("MAP", f"Could not save widget settings: {exc}")
        return updated

    def load_disk_geocode_cache(self) -> dict:
        try:
            if os.path.exists(self.disk_cache_path):
                with open(self.disk_cache_path, "r", encoding="utf-8") as fh:
                    data = json.load(fh)
                if isinstance(data, dict):
                    return data
        except Exception:
            pass
        return {}

    def save_disk_geocode_entry(self, key: str, value: dict) -> None:
        cache = self.load_disk_geocode_cache()
        cache[key.lower()] = {
            "lat": float(value["lat"]),
            "lon": float(value["lon"]),
            "display_name": str(value.get("display_name") or key),
            "provider": str(value.get("provider") or "cache"),
        }
        try:
            tmp_path = f"{self.disk_cache_path}.tmp"
            with open(tmp_path, "w", encoding="utf-8") as fh:
                json.dump(cache, fh, indent=2, ensure_ascii=False)
            os.replace(tmp_path, self.disk_cache_path)
        except Exception:
            pass
