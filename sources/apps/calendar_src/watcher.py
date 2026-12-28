"""
hecos/hpm/calendar/watcher.py
Lightweight background watcher emitting Event Bus signals for upcoming and
starting calendar events (`calendar.event.upcoming` 15m ahead, `calendar.event.started`).
Deduplicates fired `(event_id, kind)` pairs in RAM so events never fire twice.
"""
from __future__ import annotations

import threading
from datetime import datetime
from typing import Optional, Set, Tuple

from hecos.core.logging import logger

_lock = threading.RLock()
_stop_event = threading.Event()
_thread: Optional[threading.Thread] = None
_fired_markers: Set[Tuple[str, str]] = set()
_running = False


def check_upcoming_events(*, now_dt: Optional[datetime] = None, lead_minutes: int = 15) -> int:
    """Inspect upcoming calendar events and emit `upcoming` / `started` signals once each."""
    from hecos.hpm.calendar import store
    try:
        from hecos.core.events import bus as core_event_bus
    except Exception:
        return 0

    now = now_dt or datetime.now()
    emitted = 0
    try:
        events = store.get_upcoming(25) or []
    except Exception as exc:
        logger.debug("CALENDAR", f"Watcher query skipped: {exc}")
        return 0

    for ev in events:
        if ev.get("all_day"):
            continue
        eid = str(ev.get("id") or "").strip()
        start_iso = str(ev.get("start_iso") or "").strip()
        if not eid or not start_iso:
            continue
        try:
            start_dt = datetime.fromisoformat(start_iso)
            if start_dt.tzinfo is not None:
                start_dt = start_dt.replace(tzinfo=None)
        except Exception as exc:
            logger.debug("CALENDAR", f"Watcher skipped event '{eid}' with invalid start_iso='{start_iso}': {exc}")
            continue

        delta_sec = (start_dt - now).total_seconds()
        payload = {
            "event_id": eid,
            "title": str(ev.get("title") or "Event"),
            "start_iso": start_iso,
            "end_iso": str(ev.get("end_iso") or ""),
            "notes": str(ev.get("notes") or ""),
            "all_day": bool(ev.get("all_day")),
        }

        # Event starting window: [-120s, +60s]
        if -120 <= delta_sec <= 60:
            marker = (eid, "started")
            with _lock:
                if marker not in _fired_markers:
                    _fired_markers.add(marker)
                    do_emit = True
                else:
                    do_emit = False
            if do_emit:
                logger.debug(
                    "CALENDAR",
                    f"Emitting calendar.event.started (id={eid}, title='{payload['title']}', delta_sec={delta_sec:.1f})",
                )
                core_event_bus.emit_async(
                    "calendar.event.started",
                    payload,
                    source="CALENDAR",
                    severity="important",
                    offline_safe=True,
                )
                emitted += 1
        # Upcoming window: (60s, lead_minutes * 60s]
        elif 60 < delta_sec <= (lead_minutes * 60):
            marker = (eid, "upcoming")
            with _lock:
                if marker not in _fired_markers:
                    _fired_markers.add(marker)
                    do_emit = True
                else:
                    do_emit = False
            if do_emit:
                mins_until = max(1, int(round(delta_sec / 60.0)))
                logger.debug(
                    "CALENDAR",
                    f"Emitting calendar.event.upcoming (id={eid}, title='{payload['title']}', minutes_until={mins_until})",
                )
                core_event_bus.emit_async(
                    "calendar.event.upcoming",
                    {**payload, "minutes_until": mins_until},
                    source="CALENDAR",
                    severity="important",
                    offline_safe=True,
                )
                emitted += 1

    with _lock:
        if len(_fired_markers) > 2000:
            logger.debug("CALENDAR", f"Clearing fired markers cache (size={len(_fired_markers)}).")
            _fired_markers.clear()
    if emitted:
        logger.debug("CALENDAR", f"Watcher tick emitted {emitted} calendar event(s) (scanned={len(events)}).")
    return emitted


def start(poll_interval_sec: float = 60.0) -> None:
    """Start the calendar Event Bus watcher daemon thread (idempotent)."""
    global _thread, _running
    with _lock:
        if _running and _thread is not None and _thread.is_alive():
            return
        _stop_event.clear()
        _running = True

        def _loop() -> None:
            while not _stop_event.is_set():
                try:
                    check_upcoming_events()
                except Exception as exc:
                    logger.debug("CALENDAR", f"Watcher tick error: {exc}")
                _stop_event.wait(max(15.0, float(poll_interval_sec)))

        _thread = threading.Thread(target=_loop, daemon=True, name="CalendarEventWatcher")
        _thread.start()
        logger.info("CALENDAR", "Event Bus watcher started.")


def stop() -> None:
    """Stop the calendar watcher thread."""
    global _running
    with _lock:
        _running = False
        _stop_event.set()
    logger.debug("CALENDAR", "Event Bus watcher stopped.")
