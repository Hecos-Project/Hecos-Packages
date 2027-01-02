"""
hecos/modules/flows/core_logic/engine/temporal_handlers.py
Native temporal & flow-control nodes for Hecos Flows:
  - LOGIC__timer       (non-blocking re-armable/cancellable timer OR abort-aware blocking wait)
  - LOGIC__wait_until  (Event Bus listener OR HH:MM clock waiter with timeout + True/False routing)
  - LOGIC__time_window (day/time window gate supporting overnight ranges + True/False routing)
  - LOGIC__debounce    (leading rate-limit OR trailing anti-bounce gate + True/False routing)

All timers are tracked in-memory and cleanly cancelled by `cancel_all_flow_timers()`
when Panic Stop All (`abort_all_runs`) is triggered.
"""
from __future__ import annotations

import datetime
import os
import sqlite3
import threading
import time
from typing import Any, Callable, Dict, Optional

from hecos.core.logging import logger
from .evaluator import render
from .event_bus import FlowAbortException, is_run_aborted, wait_if_paused

_TIMERS_LOCK = threading.RLock()
_ACTIVE_TIMERS: Dict[str, threading.Timer] = {}

_DEBOUNCE_LOCK = threading.RLock()
_DEBOUNCE_LAST_TS: Dict[str, float] = {}
_DEBOUNCE_SEQ: Dict[str, int] = {}


from .temporal_store import (
    _db_clear_all_timers,
    _db_delete_timer,
    _db_get_debounce,
    _db_load_active_timers,
    _db_save_debounce,
    _db_save_timer,
    _get_temporal_db_path,
    _init_temporal_db,
)


def _arm_timer_callback(timer_id: str, delay_sec: float, seconds: float, target_flow_id: str, event_topic: str, flow_id: str) -> None:
    def _on_fire():
        with _TIMERS_LOCK:
            _ACTIVE_TIMERS.pop(timer_id, None)
        _db_delete_timer(timer_id)
        logger.info("FLOWS", f"[Flows.Timer] Timer '{timer_id}' expired ({seconds}s).")
        if event_topic:
            try:
                from hecos.core.events import bus as core_bus
                core_bus.emit(
                    event_topic,
                    {"timer_id": timer_id, "seconds": seconds, "source_flow_id": flow_id},
                    source=f"FLOW_TIMER:{timer_id}",
                )
            except Exception as exc:
                logger.debug("FLOWS", f"[Flows.Timer] Event emit error: {exc}")
        if target_flow_id:
            try:
                from ..storage import get_flow
                from .runner import run_flow_async
                tf = get_flow(target_flow_id)
                if tf:
                    run_flow_async(tf, initial_vars={"timer_id": timer_id, "timer_seconds": seconds})
            except Exception as exc:
                logger.debug("FLOWS", f"[Flows.Timer] Target flow error: {exc}")

    t = threading.Timer(max(0.05, delay_sec), _on_fire)
    t.daemon = True
    _ACTIVE_TIMERS[timer_id] = t
    t.start()


def restore_persisted_timers() -> int:
    """Re-arm non-blocking timers persisted before shutdown/restart."""
    rows = _db_load_active_timers()
    if not rows:
        return 0

    now = time.time()
    restored = 0
    for timer_id, fire_at, seconds, target_flow_id, event_topic, source_flow_id in rows:
        rem = float(fire_at) - now
        with _TIMERS_LOCK:
            if timer_id in _ACTIVE_TIMERS:
                continue
            _arm_timer_callback(
                str(timer_id),
                max(0.1, rem),
                float(seconds),
                str(target_flow_id or ""),
                str(event_topic or ""),
                str(source_flow_id or ""),
            )
            restored += 1
    if restored:
        logger.info("FLOWS", f"[Flows.Temporal] Restored {restored} persisted timer(s) from SQLite.")
    return restored

_DAY_ALIASES = {
    "mon": 0, "monday": 0, "lun": 0,
    "tue": 1, "tuesday": 1, "mar": 1,
    "wed": 2, "wednesday": 2, "mer": 2,
    "thu": 3, "thursday": 3, "gio": 3,
    "fri": 4, "friday": 4, "ven": 4,
    "sat": 5, "saturday": 5, "sab": 5,
    "sun": 6, "sunday": 6, "dom": 6,
}


def cancel_flow_timer(timer_id: str) -> bool:
    """Cancel a named active non-blocking timer. Returns True if one was running."""
    tid = str(timer_id or "").strip()
    if not tid:
        return False
    with _TIMERS_LOCK:
        t = _ACTIVE_TIMERS.pop(tid, None)
    _db_delete_timer(tid)
    if t is not None:
        try:
            t.cancel()
        except Exception:
            pass
        return True
    return False


def cancel_all_flow_timers() -> int:
    """Cancel every pending non-blocking timer (called on Panic Stop All)."""
    with _TIMERS_LOCK:
        items = list(_ACTIVE_TIMERS.items())
        _ACTIVE_TIMERS.clear()
    _db_clear_all_timers()
    for _, t in items:
        try:
            t.cancel()
        except Exception:
            pass
    if items:
        logger.info("FLOWS", f"[Flows.Temporal] Cancelled {len(items)} active timer(s).")
    return len(items)


def list_active_flow_timers() -> list[str]:
    with _TIMERS_LOCK:
        return sorted(_ACTIVE_TIMERS.keys())


def _sleep_abortable(seconds: float, run_id: str, emit: Callable, flow_id: str, step_id: str) -> None:
    """Sleep in 50ms slices so Stop/Kill and Pause react instantaneously."""
    deadline = time.monotonic() + max(0.0, float(seconds))
    while True:
        if is_run_aborted(run_id):
            raise FlowAbortException()
        if not wait_if_paused(run_id, emit=emit, flow_id=flow_id, next_step_id=step_id):
            raise FlowAbortException()
        rem = deadline - time.monotonic()
        if rem <= 0:
            return
        time.sleep(min(0.05, rem))


def _set_branch(context: Dict, step_id: str, branch_key: str) -> None:
    context.setdefault("_branch_results", {})[step_id] = branch_key


def _parse_hhmm(raw: str) -> Optional[tuple[int, int]]:
    s = str(raw or "").strip()
    if ":" not in s:
        return None
    parts = s.split(":", 1)
    try:
        hh, mm = int(parts[0]), int(parts[1])
        if 0 <= hh <= 23 and 0 <= mm <= 59:
            return hh, mm
    except ValueError:
        return None
    return None


def is_now_in_time_window(start_str: str, end_str: str, days_raw: Any = None, now: Optional[datetime.datetime] = None) -> bool:
    """Pure time-window check supporting overnight spans (e.g. 22:00 -> 07:00) & weekdays."""
    now_dt = now or datetime.datetime.now()
    if days_raw:
        if isinstance(days_raw, str):
            tokens = [x.strip().lower() for x in days_raw.split(",") if x.strip()]
        elif isinstance(days_raw, (list, tuple, set)):
            tokens = [str(x).strip().lower() for x in days_raw if str(x).strip()]
        else:
            tokens = []
        allowed_idx = {_DAY_ALIASES[t] for t in tokens if t in _DAY_ALIASES}
        if allowed_idx and now_dt.weekday() not in allowed_idx:
            return False

    st = _parse_hhmm(start_str)
    en = _parse_hhmm(end_str)
    if st is None or en is None:
        return True

    cur_m = now_dt.hour * 60 + now_dt.minute
    st_m = st[0] * 60 + st[1]
    en_m = en[0] * 60 + en[1]
    if st_m == en_m:
        return True
    if st_m < en_m:
        return st_m <= cur_m < en_m
    # Overnight wrap (e.g. 22:00 -> 07:00)
    return cur_m >= st_m or cur_m < en_m


# ── Node Handlers ─────────────────────────────────────────────────────────────

def handle_timer(step: Dict, context: Dict, run_id: str, emit: Callable) -> Dict[str, Any]:
    """
    LOGIC__timer:
      - mode='wait'    : abort/pause-aware blocking countdown
      - mode='start'   : starts non-blocking countdown (ignores if timer_id already running)
      - mode='restart' : cancels existing timer_id and starts fresh countdown
      - mode='cancel'  : cancels existing timer_id immediately
    When a non-blocking timer expires, optionally triggers `target_flow_id` and/or emits `event_topic`.
    """
    params = step.get("params") or {}
    timer_id = render(str(params.get("timer_id") or f"timer_{step.get('id', 't')}"), context).strip()
    mode = render(str(params.get("mode") or "restart"), context).strip().lower()
    try:
        seconds = max(0.0, float(render(str(params.get("seconds", 10)), context)))
    except Exception:
        seconds = 10.0
    target_flow_id = render(str(params.get("target_flow_id") or ""), context).strip()
    event_topic = render(str(params.get("event_topic") or ""), context).strip()
    flow_id = str(context.get("_flow_id") or "")

    if mode == "cancel":
        cancelled = cancel_flow_timer(timer_id)
        return {"status": "cancelled" if cancelled else "not_running", "timer_id": timer_id}

    if mode == "wait":
        _sleep_abortable(seconds, run_id, emit, flow_id, step.get("id", ""))
        return {"status": "elapsed", "timer_id": timer_id, "seconds": seconds}

    with _TIMERS_LOCK:
        existing = _ACTIVE_TIMERS.get(timer_id)
        if mode == "start" and existing is not None:
            return {"status": "already_running", "timer_id": timer_id}
        if existing is not None:
            try:
                existing.cancel()
            except Exception:
                pass
            _ACTIVE_TIMERS.pop(timer_id, None)

        _db_save_timer(timer_id, time.time() + seconds, seconds, target_flow_id, event_topic, flow_id)
        _arm_timer_callback(timer_id, seconds, seconds, target_flow_id, event_topic, flow_id)

    return {"status": "armed", "timer_id": timer_id, "seconds": seconds, "mode": mode}


def handle_wait_until(step: Dict, context: Dict, run_id: str, emit: Callable) -> Dict[str, Any]:
    """
    LOGIC__wait_until:
      Waits for either an Event Bus topic (optional match filter) OR a clock time (HH:MM),
      bounded by `timeout_seconds`. Routes `true_branch` on match or `false_branch` on timeout.
    """
    params = step.get("params") or {}
    step_id = str(step.get("id") or "")
    flow_id = str(context.get("_flow_id") or "")
    wait_type = render(str(params.get("wait_type") or "event"), context).strip().lower()
    try:
        timeout_sec = max(0.1, float(render(str(params.get("timeout_seconds", 60)), context)))
    except Exception:
        timeout_sec = 60.0

    deadline = time.monotonic() + timeout_sec

    if wait_type == "time":
        target_str = render(str(params.get("until_time") or ""), context).strip()
        hm = _parse_hhmm(target_str)
        if hm is None:
            _set_branch(context, step_id, "false_branch")
            return {"matched": False, "reason": "invalid_time"}
        while time.monotonic() < deadline:
            if is_run_aborted(run_id):
                raise FlowAbortException()
            if not wait_if_paused(run_id, emit=emit, flow_id=flow_id, next_step_id=step_id):
                raise FlowAbortException()
            now = datetime.datetime.now()
            if now.hour == hm[0] and now.minute == hm[1]:
                _set_branch(context, step_id, "true_branch")
                return {"matched": True, "wait_type": "time", "time": target_str}
            time.sleep(0.25)
        _set_branch(context, step_id, "false_branch")
        return {"matched": False, "reason": "timeout", "wait_type": "time"}

    # Event Bus waiter
    topic = render(str(params.get("topic") or ""), context).strip()
    if not topic:
        _set_branch(context, step_id, "false_branch")
        return {"matched": False, "reason": "missing_topic"}

    mf = {}
    m_field = render(str(params.get("match_field") or ""), context).strip()
    m_val = render(str(params.get("match_value") or ""), context).strip()
    if m_field and m_val:
        mf = {
            "field": m_field,
            "operator": render(str(params.get("match_operator") or "contains"), context).strip().lower(),
            "value": m_val,
        }

    done_ev = threading.Event()
    captured: Dict[str, Any] = {}

    from hecos.core.events import bus as core_bus
    from hecos.core.proactive.policy_filters import evaluate_match_filter

    def _listener(event: Dict[str, Any]) -> None:
        if done_ev.is_set() or not isinstance(event, dict):
            return
        if str(event.get("type") or "") != topic:
            return
        pl = dict(event.get("payload") or {})
        if mf and not evaluate_match_filter(mf, pl):
            return
        captured["event"] = event
        captured["payload"] = pl
        done_ev.set()

    core_bus.subscribe(topic, _listener)
    deadline = time.monotonic() + timeout_sec
    try:
        while not done_ev.is_set():
            if is_run_aborted(run_id):
                raise FlowAbortException()
            if not wait_if_paused(run_id, emit=emit, flow_id=flow_id, next_step_id=step_id):
                raise FlowAbortException()
            rem = deadline - time.monotonic()
            if rem <= 0:
                break
            done_ev.wait(timeout=min(0.05, rem))
    finally:
        try:
            core_bus.unsubscribe(topic, _listener)
        except Exception:
            pass

    if done_ev.is_set():
        _set_branch(context, step_id, "true_branch")
        return {"matched": True, "topic": topic, "payload": captured.get("payload") or {}}

    _set_branch(context, step_id, "false_branch")
    return {"matched": False, "reason": "timeout", "topic": topic}


def handle_time_window(step: Dict, context: Dict, **_) -> Dict[str, Any]:
    """LOGIC__time_window: routes `true_branch` if now is inside window, else `false_branch`."""
    params = step.get("params") or {}
    step_id = str(step.get("id") or "")
    start_str = render(str(params.get("start_time") or "08:00"), context).strip()
    end_str = render(str(params.get("end_time") or "22:00"), context).strip()
    days_raw = params.get("days")
    if isinstance(days_raw, str):
        days_raw = render(days_raw, context)
    allowed = is_now_in_time_window(start_str, end_str, days_raw)
    _set_branch(context, step_id, "true_branch" if allowed else "false_branch")
    return {"in_window": allowed, "start_time": start_str, "end_time": end_str, "days": days_raw or "all"}


def handle_debounce(step: Dict, context: Dict, run_id: str, emit: Callable) -> Dict[str, Any]:
    """
    LOGIC__debounce:
      - mode='leading'  : allow first hit, suppress subsequent hits for `window_seconds` (rate limit).
      - mode='trailing' : wait `window_seconds`; allow only if no newer hit arrived for `key`.
      Routes `true_branch` when allowed, `false_branch` when debounced/suppressed.
    """
    params = step.get("params") or {}
    step_id = str(step.get("id") or "")
    flow_id = str(context.get("_flow_id") or "")
    key = render(str(params.get("key") or f"{flow_id}:{step_id}"), context).strip()
    mode = render(str(params.get("mode") or "leading"), context).strip().lower()
    try:
        win_sec = max(0.05, float(render(str(params.get("window_seconds", 5)), context)))
    except Exception:
        win_sec = 5.0

    if mode == "trailing":
        with _DEBOUNCE_LOCK:
            seq = _DEBOUNCE_SEQ.get(key, 0) + 1
            _DEBOUNCE_SEQ[key] = seq
        _sleep_abortable(win_sec, run_id, emit, flow_id, step_id)
        with _DEBOUNCE_LOCK:
            passed = (_DEBOUNCE_SEQ.get(key) == seq)
        _set_branch(context, step_id, "true_branch" if passed else "false_branch")
        return {"passed": passed, "mode": "trailing", "key": key, "window_seconds": win_sec}

    # Leading (rate-limit / anti-burst — wall-clock persisted in SQLite across restarts)
    now_w = time.time()
    with _DEBOUNCE_LOCK:
        last = _DEBOUNCE_LAST_TS.get(key, 0.0)
        if last == 0.0:
            last = _db_get_debounce(key)
        if last > 0.0 and (now_w - last) < win_sec:
            passed = False
        else:
            _DEBOUNCE_LAST_TS[key] = now_w
            _db_save_debounce(key, now_w)
            passed = True
    _set_branch(context, step_id, "true_branch" if passed else "false_branch")
    return {"passed": passed, "mode": "leading", "key": key, "window_seconds": win_sec}
