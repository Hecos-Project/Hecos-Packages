"""
map_local_sources.py
External local map source registry & tile server for Maps.
Supports zero-dependency offline raster sources stored anywhere on the user's PC:
  1) XYZ / TMS tile directories: <root>/<z>/<x>/<y>.(png|jpg|jpeg|webp)
  2) MBTiles SQLite archives: *.mbtiles (raster PNG/JPG/WEBP tiles)
"""
from __future__ import annotations

import json
import os
import re
import sqlite3
import threading
import time
import uuid
from typing import Dict, List, Optional, Tuple

try:
    from hecos.core.logging import logger
except ImportError:
    class _FallbackLogger:
        def debug(self, *a, **kw): pass
        def info(self, *a, **kw): pass
        def warning(self, *a, **kw): pass
    logger = _FallbackLogger()


_MIME_BY_EXT = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "webp": "image/webp",
}

_SAFE_ID_RE = re.compile(r"^[a-z0-9_-]{1,32}$")


def _detect_image_mime(raw: bytes, fallback: str = "image/png") -> str:
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if raw.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "image/webp"
    return fallback


def _probe_xyz_dir(folder_path: str) -> dict:
    """Inspect a local XYZ/TMS tile directory to detect zoom range, ext, and tile count."""
    min_z: Optional[int] = None
    max_z: Optional[int] = None
    ext_counts: Dict[str, int] = {}
    tiles = 0
    total_bytes = 0

    for name in os.listdir(folder_path):
        z_dir = os.path.join(folder_path, name)
        if not name.isdigit() or not os.path.isdir(z_dir):
            continue
        z_val = int(name)
        if z_val < 0 or z_val > 22:
            continue
        z_has_tile = False
        for x_name in os.listdir(z_dir):
            x_dir = os.path.join(z_dir, x_name)
            if not x_name.isdigit() or not os.path.isdir(x_dir):
                continue
            for fn in os.listdir(x_dir):
                base, ext = os.path.splitext(fn)
                ext_clean = ext.lstrip(".").lower()
                if not base.isdigit() or ext_clean not in _MIME_BY_EXT:
                    continue
                fp = os.path.join(x_dir, fn)
                if not os.path.isfile(fp):
                    continue
                z_has_tile = True
                tiles += 1
                ext_counts[ext_clean] = ext_counts.get(ext_clean, 0) + 1
                try:
                    total_bytes += os.path.getsize(fp)
                except OSError:
                    pass
        if z_has_tile:
            min_z = z_val if min_z is None else min(min_z, z_val)
            max_z = z_val if max_z is None else max(max_z, z_val)

    if tiles == 0:
        raise ValueError("No XYZ/TMS tiles found (expected <folder>/<z>/<x>/<y>.png|jpg|webp).")

    main_ext = max(ext_counts.items(), key=lambda kv: kv[1])[0]
    return {
        "kind": "xyz",
        "format": main_ext,
        "mime": _MIME_BY_EXT[main_ext],
        "min_zoom": min_z if min_z is not None else 0,
        "max_zoom": max_z if max_z is not None else 15,
        "tiles": tiles,
        "mb": round(total_bytes / (1024 * 1024), 2),
        "bounds": None,
        "center": None,
    }


def _probe_mbtiles(file_path: str) -> dict:
    """Inspect a local .mbtiles SQLite archive (read-only)."""
    uri = f"file:{file_path}?mode=ro"
    con = sqlite3.connect(uri, uri=True, timeout=5)
    try:
        cur = con.cursor()
        tables = {r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type IN ('table','view')").fetchall()}
        if "tiles" not in tables:
            raise ValueError("Invalid MBTiles file: missing 'tiles' table.")

        meta: Dict[str, str] = {}
        if "metadata" in tables:
            for k, v in cur.execute("SELECT name, value FROM metadata").fetchall():
                meta[str(k).lower()] = str(v)

        fmt = meta.get("format", "").strip().lower()
        if fmt == "pbf":
            raise ValueError("Vector PBF MBTiles detected — Phase 1 supports raster PNG/JPG/WEBP MBTiles.")

        row = cur.execute("SELECT COUNT(*), MIN(zoom_level), MAX(zoom_level) FROM tiles").fetchone()
        tile_count = int(row[0] or 0)
        if tile_count == 0:
            raise ValueError("MBTiles archive contains 0 tiles.")

        min_z = int(meta["minzoom"]) if meta.get("minzoom", "").isdigit() else int(row[1] or 0)
        max_z = int(meta["maxzoom"]) if meta.get("maxzoom", "").isdigit() else int(row[2] or 15)

        if fmt not in _MIME_BY_EXT:
            sample = cur.execute("SELECT tile_data FROM tiles LIMIT 1").fetchone()
            mime = _detect_image_mime(bytes(sample[0])) if sample and sample[0] else "image/png"
            fmt = {v: k for k, v in _MIME_BY_EXT.items()}.get(mime, "png")
        else:
            mime = _MIME_BY_EXT[fmt]

        bounds = None
        if meta.get("bounds"):
            try:
                parts = [float(x) for x in meta["bounds"].split(",")]
                if len(parts) == 4:
                    bounds = parts
            except Exception:
                pass

        center = None
        if meta.get("center"):
            try:
                parts = [float(x) for x in meta["center"].split(",")]
                if len(parts) >= 2:
                    center = [parts[1], parts[0]]  # [lat, lon]
            except Exception:
                pass

        mb = round(os.path.getsize(file_path) / (1024 * 1024), 2)
        return {
            "kind": "mbtiles",
            "meta_name": meta.get("name", ""),
            "format": fmt,
            "mime": mime,
            "min_zoom": max(0, min_z),
            "max_zoom": min(22, max_z),
            "tiles": tile_count,
            "mb": mb,
            "bounds": bounds,
            "center": center,
        }
    finally:
        con.close()


class LocalMapSourcesManager:
    """Thread-safe registry and tile reader for external local XYZ/TMS folders and MBTiles archives."""

    def __init__(self, data_dir: str):
        self.data_dir = data_dir
        self.config_path = os.path.join(data_dir, "map_local_sources.json")
        self._lock = threading.RLock()
        self._sources: List[dict] = self._load_unlocked()

    def _load_unlocked(self) -> List[dict]:
        if not os.path.isfile(self.config_path):
            return []
        try:
            with open(self.config_path, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            if isinstance(data, list):
                return [x for x in data if isinstance(x, dict) and x.get("id") and x.get("path")]
        except Exception:
            pass
        return []

    def _save_unlocked(self) -> None:
        try:
            os.makedirs(self.data_dir, exist_ok=True)
            tmp = f"{self.config_path}.tmp"
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump(self._sources, fh, indent=2, ensure_ascii=False)
            os.replace(tmp, self.config_path)
        except Exception as exc:
            logger.warning("MAP", f"Could not save local map sources: {exc}")

    def list_sources(self) -> List[dict]:
        with self._lock:
            out = []
            for src in self._sources:
                item = dict(src)
                p = item.get("path", "")
                if item.get("kind") == "mbtiles":
                    item["exists"] = os.path.isfile(p)
                else:
                    item["exists"] = os.path.isdir(p)
                out.append(item)
            return out

    def get_source(self, source_id: str) -> Optional[dict]:
        sid = str(source_id or "").strip().lower()
        if not _SAFE_ID_RE.match(sid):
            return None
        with self._lock:
            for src in self._sources:
                if src.get("id") == sid:
                    return dict(src)
        return None

    def add_source(self, raw_path: str, name: str = "", scheme: str = "auto") -> dict:
        clean_path = os.path.abspath(os.path.expandvars(os.path.expanduser(str(raw_path or "").strip().strip('"'))))
        if not clean_path or not os.path.exists(clean_path):
            return {"ok": False, "error": f"Path not found: {raw_path}"}

        clean_scheme = str(scheme or "auto").strip().lower()
        if clean_scheme not in ("auto", "xyz", "tms"):
            clean_scheme = "auto"

        try:
            if os.path.isfile(clean_path):
                if not clean_path.lower().endswith(".mbtiles"):
                    return {"ok": False, "error": "Unsupported file type. Select an .mbtiles file or an XYZ/TMS tile folder."}
                probe = _probe_mbtiles(clean_path)
                default_name = probe.pop("meta_name", "") or os.path.splitext(os.path.basename(clean_path))[0]
                src_scheme = "tms"
            else:
                probe = _probe_xyz_dir(clean_path)
                default_name = os.path.basename(clean_path.rstrip("\\/")) or "Local Tiles"
                src_scheme = "tms" if clean_scheme == "tms" else "xyz"
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

        display_name = str(name or "").strip()[:64] or default_name[:64]

        with self._lock:
            # Update existing entry if same path is re-registered
            existing = next((s for s in self._sources if os.path.normcase(s.get("path", "")) == os.path.normcase(clean_path)), None)
            if existing is not None:
                existing.update(probe)
                existing["name"] = display_name
                existing["scheme"] = src_scheme
                existing["updated_at"] = int(time.time())
                entry = dict(existing)
            else:
                entry = {
                    "id": uuid.uuid4().hex[:10],
                    "name": display_name,
                    "path": clean_path,
                    "scheme": src_scheme,
                    "created_at": int(time.time()),
                    "updated_at": int(time.time()),
                    **probe,
                }
                self._sources.append(entry)
            self._save_unlocked()

        entry["exists"] = True
        logger.info("MAP", f"Local map source registered: id='{entry['id']}', kind='{entry['kind']}', name='{entry['name']}', tiles={entry['tiles']}, mb={entry['mb']}")
        return {"ok": True, "source": entry, "sources": self.list_sources()}

    def remove_source(self, source_id: str) -> dict:
        """Unregister a local source reference (NEVER deletes the user's external files)."""
        sid = str(source_id or "").strip().lower()
        with self._lock:
            before = len(self._sources)
            self._sources = [s for s in self._sources if s.get("id") != sid]
            removed = len(self._sources) < before
            if removed:
                self._save_unlocked()
                logger.info("MAP", f"Local map source unlinked (external files preserved): id='{sid}'")
        return {"ok": removed, "removed": removed, "sources": self.list_sources()}

    def get_tile(self, source_id: str, z: int, x: int, y: int) -> Optional[Tuple[bytes, str]]:
        src = self.get_source(source_id)
        if not src:
            return None
        kind = src.get("kind")
        path = src.get("path", "")
        mime = src.get("mime", "image/png")

        if kind == "mbtiles":
            if not os.path.isfile(path):
                return None
            # MBTiles always uses TMS Y-flip
            tms_y = (1 << int(z)) - 1 - int(y)
            try:
                uri = f"file:{path}?mode=ro"
                con = sqlite3.connect(uri, uri=True, timeout=3)
                try:
                    row = con.execute(
                        "SELECT tile_data FROM tiles WHERE zoom_level = ? AND tile_column = ? AND tile_row = ? LIMIT 1",
                        (int(z), int(x), tms_y),
                    ).fetchone()
                finally:
                    con.close()
                if row and row[0]:
                    raw = bytes(row[0])
                    return raw, _detect_image_mime(raw, mime)
            except Exception as exc:
                logger.debug("MAP", f"MBTiles read error {source_id} {z}/{x}/{y}: {exc}")
            return None

        # XYZ / TMS directory
        if not os.path.isdir(path):
            return None
        y_idx = ((1 << int(z)) - 1 - int(y)) if src.get("scheme") == "tms" else int(y)
        ext = src.get("format", "png")
        candidates = [ext] + [e for e in ("png", "jpg", "jpeg", "webp") if e != ext]
        for cand_ext in candidates:
            fp = os.path.join(path, str(int(z)), str(int(x)), f"{y_idx}.{cand_ext}")
            if os.path.isfile(fp):
                try:
                    with open(fp, "rb") as fh:
                        raw = fh.read()
                    return raw, _MIME_BY_EXT.get(cand_ext, mime)
                except Exception:
                    return None
        return None
