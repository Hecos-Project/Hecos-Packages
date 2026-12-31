"""
map_pins.py
Persistent disk store for saved map pins / favorite places (`map_pins.json`).
Thread-safe CRUD + fuzzy name/id lookup for UI, slash commands, and LLM tools.
"""
import json
import os
import threading
import time
import uuid
from typing import List, Optional

try:
    from hecos.core.logging import logger
except ImportError:
    class _FallbackLogger:
        def debug(self, *a, **kw): pass
        def info(self, *a, **kw): pass
        def warning(self, *a, **kw): pass
    logger = _FallbackLogger()


class MapPinsStore:
    """Thread-safe JSON persistence for saved map pins."""

    def __init__(self, base_dir: str):
        self.base_dir = base_dir
        self.pins_path = os.path.join(base_dir, "map_pins.json")
        self._lock = threading.Lock()
        self._pins: List[dict] = self._load_unlocked()

    def _load_unlocked(self) -> List[dict]:
        if not os.path.exists(self.pins_path):
            return []
        try:
            with open(self.pins_path, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            if isinstance(data, list):
                return [item for item in data if isinstance(item, dict) and "lat" in item and "lon" in item]
        except Exception:
            pass
        return []

    def _save_unlocked(self) -> None:
        try:
            os.makedirs(self.base_dir, exist_ok=True)
            tmp = f"{self.pins_path}.tmp"
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump(self._pins, fh, indent=2, ensure_ascii=False)
            os.replace(tmp, self.pins_path)
        except Exception:
            pass

    def list_pins(self) -> List[dict]:
        with self._lock:
            return [dict(p) for p in self._pins]

    def get_pin(self, query: str) -> Optional[dict]:
        q = str(query or "").strip().lower()
        if not q:
            return None
        with self._lock:
            for p in self._pins:
                if str(p.get("id", "")).lower() == q or str(p.get("name", "")).lower() == q:
                    return dict(p)
            matches = [p for p in self._pins if q in str(p.get("name", "")).lower()]
            if len(matches) == 1:
                return dict(matches[0])
        return None

    def add_pin(
        self,
        name: str,
        lat: float,
        lon: float,
        note: str = "",
        address: str = "",
        short_address: str = "",
        category: str = "pin",
    ) -> dict:
        clean_name = str(name or "").strip()[:64] or "Saved Pin"
        clean_note = str(note or "").strip()[:240]
        clean_addr = str(address or clean_note or "").strip()[:280]
        clean_short = str(short_address or clean_addr or "").strip()[:140]
        clean_cat = str(category or "pin").strip()[:24] or "pin"
        nlat = round(float(lat), 6)
        nlon = round(float(lon), 6)

        with self._lock:
            existing = next(
                (p for p in self._pins if str(p.get("name", "")).strip().lower() == clean_name.lower()),
                None,
            )
            now = int(time.time())
            if existing is not None:
                existing["lat"] = nlat
                existing["lon"] = nlon
                existing["note"] = clean_note
                existing["address"] = clean_addr or existing.get("address", "")
                existing["short_address"] = clean_short or existing.get("short_address", "")
                existing["category"] = clean_cat
                existing["updated_at"] = now
                entry = dict(existing)
            else:
                entry = {
                    "id": uuid.uuid4().hex[:10],
                    "name": clean_name,
                    "lat": nlat,
                    "lon": nlon,
                    "note": clean_note,
                    "address": clean_addr,
                    "short_address": clean_short,
                    "category": clean_cat,
                    "created_at": now,
                    "updated_at": now,
                }
                self._pins.append(entry)
            self._save_unlocked()
            logger.debug("MAP", f"Saved pin '{clean_name}' ({nlat}, {nlon})")
            return dict(entry)

    def update_pin_address(self, pin_id: str, address: str, short_address: str = "") -> Optional[dict]:
        with self._lock:
            target = next((p for p in self._pins if p.get("id") == pin_id), None)
            if target is None:
                return None
            target["address"] = str(address or "").strip()[:280]
            target["short_address"] = str(short_address or address or "").strip()[:140]
            target["updated_at"] = int(time.time())
            self._save_unlocked()
            return dict(target)

    def remove_pin(self, name_or_id: str) -> Optional[dict]:
        q = str(name_or_id or "").strip().lower()
        if not q:
            return None
        with self._lock:
            idx = next(
                (
                    i
                    for i, p in enumerate(self._pins)
                    if str(p.get("id", "")).lower() == q or str(p.get("name", "")).lower() == q
                ),
                None,
            )
            if idx is None:
                return None
            removed = self._pins.pop(idx)
            self._save_unlocked()
            logger.debug("MAP", f"Removed pin '{removed.get('name')}' ({removed.get('id')})")
            return dict(removed)

    def clear_pins(self) -> int:
        with self._lock:
            cnt = len(self._pins)
            self._pins = []
            self._save_unlocked()
            return cnt
