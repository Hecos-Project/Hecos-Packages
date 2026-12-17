"""
map_state.py
Shared runtime navigation state (active focus, active origin, active route/destination)
plus lightweight thread-safe SSE subscriber broadcast so LLM tools and slash commands
can control open Map Widgets in real time.
"""
import json
import os
import queue
import threading
import time
from typing import Any, Dict, List, Optional


class MapStateHub:
    """Thread-safe navigation state store & SSE event broadcaster."""

    def __init__(self, base_dir: str):
        self.base_dir = base_dir
        self.state_path = os.path.join(base_dir, "map_nav_state.json")
        self._lock = threading.Lock()
        self._subscribers: List[queue.Queue] = []
        self._revision: int = 1
        self._state: Dict[str, Any] = self._load_unlocked()

    def _load_unlocked(self) -> Dict[str, Any]:
        default = {
            "active_origin": None,
            "active_focus": None,
            "active_route": None,
            "updated_at": 0,
        }
        if not os.path.exists(self.state_path):
            return default
        try:
            with open(self.state_path, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            if isinstance(data, dict):
                return {**default, **data}
        except Exception:
            pass
        return default

    def _save_unlocked(self) -> None:
        try:
            os.makedirs(self.base_dir, exist_ok=True)
            tmp = f"{self.state_path}.tmp"
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump(self._state, fh, indent=2, ensure_ascii=False)
            os.replace(tmp, self.state_path)
        except Exception:
            pass

    def get_snapshot(self, pins: Optional[List[dict]] = None) -> Dict[str, Any]:
        with self._lock:
            snap = {
                "revision": self._revision,
                "active_origin": self._state.get("active_origin"),
                "active_focus": self._state.get("active_focus"),
                "active_route": self._state.get("active_route"),
                "updated_at": self._state.get("updated_at", 0),
            }
        if pins is not None:
            snap["pins"] = pins
        return snap

    def _emit_unlocked(self, event_type: str, payload: dict) -> None:
        self._revision += 1
        msg = {
            "type": event_type,
            "revision": self._revision,
            "ts": time.time(),
            "payload": payload,
        }
        dead: List[queue.Queue] = []
        for q in self._subscribers:
            try:
                q.put_nowait(msg)
            except queue.Full:
                dead.append(q)
            except Exception:
                dead.append(q)
        for q in dead:
            if q in self._subscribers:
                self._subscribers.remove(q)

    def set_origin(self, origin: Optional[dict], emit: bool = False) -> dict:
        with self._lock:
            self._state["active_origin"] = origin
            self._state["updated_at"] = int(time.time())
            self._save_unlocked()
            if emit:
                self._emit_unlocked("origin_updated", {"origin": origin})
            return {"revision": self._revision, "origin": origin}

    def set_focus(self, lat: float, lon: float, name: str, zoom: Optional[int] = None, emit: bool = True) -> dict:
        focus = {"lat": float(lat), "lon": float(lon), "name": str(name or "Focus"), "zoom": int(zoom) if zoom else None}
        with self._lock:
            self._state["active_focus"] = focus
            self._state["updated_at"] = int(time.time())
            self._save_unlocked()
            if emit:
                self._emit_unlocked("focus_location", focus)
            return dict(focus)

    def set_route(self, route: Optional[dict], emit: bool = True) -> Optional[dict]:
        with self._lock:
            self._state["active_route"] = route
            self._state["updated_at"] = int(time.time())
            self._save_unlocked()
            if emit:
                evt = "route_updated" if route else "route_cleared"
                self._emit_unlocked(evt, {"route": route})
            return route

    def notify_pins_changed(self, pins: List[dict]) -> None:
        with self._lock:
            self._emit_unlocked("pins_updated", {"pins": pins})

    def subscribe(self) -> queue.Queue:
        q: queue.Queue = queue.Queue(maxsize=32)
        with self._lock:
            self._subscribers.append(q)
        return q

    def unsubscribe(self, q: queue.Queue) -> None:
        with self._lock:
            if q in self._subscribers:
                self._subscribers.remove(q)
