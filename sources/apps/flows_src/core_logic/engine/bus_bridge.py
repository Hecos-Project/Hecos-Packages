"""
hecos/modules/flows/core_logic/engine/bus_bridge.py
Subscribes Hecos Flows to `hecos.core.events.bus` for standalone Flows with
`trigger.type == "event"` (or multi-trigger `triggers: []`).

Key guarantees:
  1. Single owner per trigger: yields to Proactive Companion whenever ANY enabled
     Companion rule is already bound to `(source_topic == ev_type, flow_id)` —
     including simple linear rules synced as `run_module_tool` (fixes double execution!).
  2. Multi-trigger + `priority`: registers EVERY enabled event trigger from
     `triggers: []` and dispatches matching triggers in ascending `priority` order
     targeting each trigger's specific `start_id`.
  3. Concurrency modes: honors `execution_mode: single | restart | queued | parallel`
     (with priority-based queueing and preemption on `restart`).
  4. Namespaced payload: injects `trigger: {topic, payload, start_id, priority}`
     alongside backward-compatible top-level payload keys.
"""
from __future__ import annotations

import heapq
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

from hecos.core.logging import logger

_lock = threading.RLock()
_subscribed = False
# flow_id -> list of trigger specs
_event_flows: Dict[str, List[Dict[str, Any]]] = {}
# trigger_key (flow_id:start_id:topic) -> last monotonic ts
_last_fired: Dict[str, float] = {}

# Per-flow concurrency state
_active_prio: Dict[str, int] = {}          # flow_id -> lowest active priority number
_active_count: Dict[str, int] = {}         # flow_id -> concurrent runs count
_pending_queue: Dict[str, List[Tuple[int, int, Dict[str, Any], Optional[Dict[str, Any]], Optional[str]]]] = {}
_queue_seq = 0


def _is_owned_by_enabled_companion_rule(flow_id: str, ev_type: str, flow_data: Dict[str, Any]) -> bool:
    """
    Prevent double-firing when ANY enabled Companion custom rule is already bound
    to `(ev_type, flow_id)` — regardless of whether Companion runs `trigger_flow`,
    `run_module_tool`, `run_slash_command`, or `run_shell_command`.
    """
    try:
        comp = flow_data.get("companion")
        if comp is False or (isinstance(comp, dict) and comp.get("enabled") is False):
            return False
        comp_topic = (
            str(comp.get("topic") or "").strip() if isinstance(comp, dict) else ""
        ) or f"custom.{flow_id}"

        from hecos.core.proactive.config.store import load_companion_config
        cfg = load_companion_config()
        custom_events = getattr(cfg, "custom_events", None) or {}
        rules = getattr(cfg, "rules", None) or {}

        for cid, cdef in custom_events.items():
            tc = getattr(cdef, "trigger_config", None) or {}
            src_topic = str(tc.get("source_topic") or "").strip()
            if src_topic != ev_type:
                continue
            linked_fid = str(tc.get("linked_flow_id") or "").strip()
            exec_fid = str((getattr(cdef, "execution_params", None) or {}).get("flow_id") or "").strip()
            if linked_fid != flow_id and exec_fid != flow_id and cid != comp_topic:
                continue
            rule_cfg = rules.get(cid)
            is_enabled = bool(getattr(rule_cfg, "enabled", True)) if rule_cfg is not None else bool(getattr(cdef, "default_enabled", True))
            if is_enabled:
                return True
        return False
    except Exception:
        return False


def dispatch_flow_trigger(
    flow_data: Dict[str, Any],
    *,
    initial_vars: Optional[Dict[str, Any]] = None,
    start_from_step_id: Optional[str] = None,
    priority: int = 0,
) -> bool:
    """
    Unified trigger dispatcher shared by Event Bus, APScheduler, and MetricWatcher.
    Honors `execution_mode`:
      - single   : skip if already running (default for legacy flows)
      - restart  : abort active run ONLY if incoming priority <= active priority (equal or higher urgency)
      - queued   : enqueue by ascending priority; drain automatically when current run completes
      - parallel : allow concurrent runs up to `max_parallel` (default 4)
    """
    global _queue_seq
    from .event_bus import abort_run, get_active_run
    from . import runner as _runner

    flow_id = str(flow_data.get("id") or "").strip()
    if not flow_id:
        return False
    mode = str(flow_data.get("execution_mode") or "single").strip().lower()
    if mode not in ("single", "restart", "queued", "parallel"):
        mode = "single"
    try:
        max_par = max(1, min(16, int(flow_data.get("max_parallel") or 4)))
    except Exception:
        max_par = 4

    prio = int(priority)
    active_rid = get_active_run(flow_id)

    def _spawn(fd: Dict[str, Any], ivars: Optional[Dict[str, Any]], start_id: Optional[str], p_val: int) -> None:
        with _lock:
            _active_count[flow_id] = _active_count.get(flow_id, 0) + 1
            _active_prio[flow_id] = min(_active_prio.get(flow_id, p_val), p_val) if _active_count[flow_id] > 1 else p_val

        def _worker() -> None:
            try:
                import uuid
                rid = str(uuid.uuid4())[:8]
                _runner.run_flow(fd, run_id=rid, initial_vars=ivars, start_from_step_id=start_id)
            finally:
                nxt = None
                with _lock:
                    rem = max(0, _active_count.get(flow_id, 1) - 1)
                    if rem == 0:
                        _active_count.pop(flow_id, None)
                        _active_prio.pop(flow_id, None)
                        q = _pending_queue.get(flow_id)
                        if q:
                            nxt = heapq.heappop(q)
                            if not q:
                                _pending_queue.pop(flow_id, None)
                    else:
                        _active_count[flow_id] = rem
                if nxt is not None:
                    np, _, nfd, niv, nsid = nxt
                    _spawn(nfd, niv, nsid, np)

        threading.Thread(target=_worker, daemon=True, name=f"HecosFlow-{flow_id}").start()

    if mode == "parallel":
        with _lock:
            cur_cnt = _active_count.get(flow_id, 0)
            if cur_cnt >= max_par:
                logger.debug("FLOWS", f"[Flows.Dispatch] '{flow_id}' at max_parallel={max_par}, skipping.")
                return False
        _spawn(flow_data, initial_vars, start_from_step_id, prio)
        return True

    if active_rid is not None:
        if mode == "single":
            return False
        if mode == "restart":
            with _lock:
                cur_prio = _active_prio.get(flow_id, 0)
            if prio > cur_prio:
                logger.info("FLOWS", f"[Flows.Dispatch] '{flow_id}' ignored lower-priority restart (incoming={prio} > active={cur_prio}).")
                return False
            logger.info("FLOWS", f"[Flows.Dispatch] '{flow_id}' preempting active run '{active_rid}' (prio={prio}).")
            abort_run(active_rid)
            _spawn(flow_data, initial_vars, start_from_step_id, prio)
            return True
        if mode == "queued":
            with _lock:
                _queue_seq += 1
                q = _pending_queue.setdefault(flow_id, [])
                if len(q) < 32:
                    heapq.heappush(q, (prio, _queue_seq, flow_data, initial_vars, start_from_step_id))
                    logger.info("FLOWS", f"[Flows.Dispatch] Queued '{flow_id}' (prio={prio}, queue_len={len(q)}).")
                    return True
                return False

    # Fast path for idle single-mode flow with no targeted start_id (compat with run_flow_async hooks)
    if mode == "single" and not start_from_step_id:
        _runner.run_flow_async(flow_data, initial_vars=initial_vars)
        return True

    _spawn(flow_data, initial_vars, start_from_step_id, prio)
    return True


def _on_hecos_bus_event(event: Dict[str, Any]) -> None:
    if not isinstance(event, dict):
        return
    try:
        from hecos.core.system.panic_control import is_automation_frozen
        if is_automation_frozen():
            return
    except Exception:
        pass
    ev_type = str(event.get("type") or "").strip()
    if not ev_type:
        return

    with _lock:
        matches: List[Tuple[str, Dict[str, Any]]] = []
        for fid, specs in _event_flows.items():
            # Accept both legacy single-dict spec and multi-trigger list of specs
            spec_list = specs if isinstance(specs, list) else ([specs] if isinstance(specs, dict) else [])
            for spec in spec_list:
                if isinstance(spec, dict) and spec.get("topic") == ev_type:
                    matches.append((fid, dict(spec)))
    if not matches:
        return

    # Sort matches by ascending priority (lowest number = highest priority)
    matches.sort(key=lambda item: int(item[1].get("priority", 0)))

    payload = dict(event.get("payload") or {})
    from hecos.core.proactive.policy_filters import evaluate_match_filter
    from ..storage import get_flow

    for fid, spec in matches:
        try:
            # Anti-recursion guard: never let a flow trigger itself from its own lifecycle event
            if ev_type.startswith("flows.run.") and str(payload.get("flow_id") or "").strip() == fid:
                logger.debug(f"[Flows.BusBridge] Blocked self-recursive trigger for '{fid}' on '{ev_type}'.")
                continue
            mf = spec.get("match_filter") or {}
            if mf and not evaluate_match_filter(mf, payload):
                continue

            cd = max(0.0, float(spec.get("cooldown_sec") or 0.0))
            tkey = f"{fid}:{spec.get('start_id', '')}:{ev_type}"
            now_m = time.monotonic()
            with _lock:
                if cd > 0 and (now_m - _last_fired.get(tkey, 0.0)) < cd:
                    continue

            flow_data = get_flow(fid)
            if not flow_data or not flow_data.get("enabled", True):
                continue
            if _is_owned_by_enabled_companion_rule(fid, ev_type, flow_data):
                logger.debug(
                    f"[Flows.BusBridge] Yielding '{fid}' on '{ev_type}' to enabled Companion rule (prevents double-run)."
                )
                continue

            # Namespaced trigger object + backward-compatible top-level payload vars
            init_vars = dict(payload)
            init_vars["trigger"] = {
                "topic": ev_type,
                "payload": payload,
                "start_id": spec.get("start_id") or "",
                "priority": int(spec.get("priority", 0)),
            }

            dispatched = dispatch_flow_trigger(
                flow_data,
                initial_vars=init_vars,
                start_from_step_id=spec.get("start_id") or None,
                priority=int(spec.get("priority", 0)),
            )
            if dispatched:
                with _lock:
                    _last_fired[tkey] = now_m
                from .one_shot import consume_one_shot_if_needed
                consume_one_shot_if_needed(fid, flow_data)
                logger.info(
                    f"[Flows.BusBridge] Triggered flow '{fid}' (start={spec.get('start_id') or 'root'}, "
                    f"prio={spec.get('priority', 0)}) on bus topic '{ev_type}'."
                )
        except Exception as exc:
            logger.debug(f"[Flows.BusBridge] Error dispatching '{fid}': {exc}")


def _ensure_subscribed() -> None:
    global _subscribed
    with _lock:
        if _subscribed:
            return
        try:
            from hecos.core.events import bus as event_bus
            event_bus.subscribe("*", _on_hecos_bus_event)
            _subscribed = True
            logger.info("[Flows.BusBridge] Subscribed to Hecos Event Bus.")
        except Exception as exc:
            logger.debug(f"[Flows.BusBridge] Could not subscribe to Event Bus: {exc}")


def register_event_flow(flow_data: Dict[str, Any]) -> bool:
    """Register all enabled `type == 'event'` triggers of a standalone Flow."""
    flow_id = str(flow_data.get("id") or "").strip()
    if not flow_id:
        return False

    # Companion-managed linear rules are dispatched by ProactiveEngine (avoid double-fire)
    comp = flow_data.get("companion") or {}
    if isinstance(comp, dict) and comp.get("managed_by") == "companion":
        unregister_event_flow(flow_id)
        return True

    if not flow_data.get("enabled", True):
        unregister_event_flow(flow_id)
        return False

    from ..storage import extract_flow_triggers
    triggers = extract_flow_triggers(flow_data)
    specs: List[Dict[str, Any]] = []

    for trig in triggers:
        if str(trig.get("type") or "").strip().lower() != "event":
            continue
        if trig.get("enabled") is False:
            continue
        topic = str(trig.get("topic") or trig.get("source_topic") or "").strip()
        if not topic:
            continue
        mf = dict(trig.get("match_filter") or {})
        if not mf and trig.get("match_field") and trig.get("match_value") not in (None, ""):
            mf = {
                "field": str(trig["match_field"]),
                "operator": str(trig.get("match_operator") or "contains"),
                "value": str(trig["match_value"]),
            }
        cooldown_sec = float(
            trig.get("cooldown_sec")
            or (comp.get("cooldown_sec") if isinstance(comp, dict) else 0)
            or 0
        )
        specs.append({
            "topic": topic,
            "match_filter": mf,
            "cooldown_sec": cooldown_sec,
            "start_id": str(trig.get("start_id") or "").strip(),
            "priority": int(trig.get("priority", 0)),
        })

    if not specs:
        unregister_event_flow(flow_id)
        return False

    _ensure_subscribed()
    with _lock:
        _event_flows[flow_id] = specs
    return True


def unregister_event_flow(flow_id: str) -> None:
    fid = str(flow_id or "")
    with _lock:
        _event_flows.pop(fid, None)
        _pending_queue.pop(fid, None)


def list_registered_event_flows() -> Dict[str, Any]:
    with _lock:
        return {k: [dict(x) for x in v] for k, v in _event_flows.items()}
