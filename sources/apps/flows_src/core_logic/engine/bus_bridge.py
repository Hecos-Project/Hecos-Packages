"""
hecos/modules/flows/core_logic/engine/bus_bridge.py
Subscribes Hecos Flows to `hecos.core.events.bus` for standalone Flows with
`trigger.type == "event"`.
Skips Flows marked `companion.managed_by == "companion"` to prevent double execution
with ProactiveEngine.
"""
from __future__ import annotations

import threading
import time
from typing import Any, Dict

from hecos.core.logging import logger

_lock = threading.RLock()
_subscribed = False
_event_flows: Dict[str, Dict[str, Any]] = {}  # flow_id -> {topic, match_filter, cooldown_sec}
_last_fired: Dict[str, float] = {}


def _is_owned_by_enabled_companion_rule(flow_id: str, ev_type: str, flow_data: Dict[str, Any]) -> bool:
    """Avoid double-firing when an enabled Companion custom rule already dispatches this flow via trigger_flow."""
    try:
        comp = flow_data.get("companion") or {}
        comp_topic = str(comp.get("topic") or "").strip() if isinstance(comp, dict) else ""
        if not comp_topic:
            return False
        from hecos.core.proactive.config.store import load_companion_config
        cfg = load_companion_config()
        cdef = (getattr(cfg, "custom_events", None) or {}).get(comp_topic)
        if not cdef:
            return False
        src_topic = str((getattr(cdef, "trigger_config", None) or {}).get("source_topic") or "").strip()
        exec_act = str(getattr(cdef, "execution_action", "") or "").strip().lower()
        exec_fid = str((getattr(cdef, "execution_params", None) or {}).get("flow_id") or "").strip()
        if src_topic != ev_type or exec_act != "trigger_flow" or exec_fid != flow_id:
            return False
        rule_cfg = (getattr(cfg, "rules", None) or {}).get(comp_topic)
        if rule_cfg is not None:
            return bool(getattr(rule_cfg, "enabled", True))
        return bool(getattr(cdef, "default_enabled", True))
    except Exception:
        return False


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
        matches = [
            (fid, dict(spec))
            for fid, spec in _event_flows.items()
            if spec.get("topic") == ev_type
        ]
    if not matches:
        return

    payload = dict(event.get("payload") or {})
    from hecos.core.proactive.policy_filters import evaluate_match_filter
    from ..storage import get_flow
    from .event_bus import get_active_run
    from .runner import run_flow_async

    for fid, spec in matches:
        try:
            # Anti-recursion guard: never let a flow trigger itself from its own lifecycle event
            if ev_type.startswith("flows.run.") and str(payload.get("flow_id") or "").strip() == fid:
                logger.debug(f"[Flows.BusBridge] Blocked self-recursive trigger for '{fid}' on '{ev_type}'.")
                continue
            mf = spec.get("match_filter") or {}
            if mf and not evaluate_match_filter(mf, payload):
                continue
            if get_active_run(fid):
                continue
            cd = max(0.0, float(spec.get("cooldown_sec") or 0.0))
            now_m = time.monotonic()
            with _lock:
                if cd > 0 and (now_m - _last_fired.get(fid, 0.0)) < cd:
                    continue
            flow_data = get_flow(fid)
            if not flow_data or not flow_data.get("enabled", True):
                continue
            if _is_owned_by_enabled_companion_rule(fid, ev_type, flow_data):
                logger.debug(
                    f"[Flows.BusBridge] Yielding '{fid}' on '{ev_type}' to enabled Companion rule (prevents double-run)."
                )
                continue
            with _lock:
                _last_fired[fid] = now_m
            from .one_shot import consume_one_shot_if_needed
            consume_one_shot_if_needed(fid, flow_data)
            run_flow_async(flow_data, initial_vars=payload)
            logger.info(f"[Flows.BusBridge] Triggered flow '{fid}' on bus topic '{ev_type}'.")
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
    """Register a standalone `trigger.type == 'event'` Flow on the Hecos Event Bus."""
    flow_id = str(flow_data.get("id") or "").strip()
    if not flow_id:
        return False
    # Companion-managed linear rules are dispatched by ProactiveEngine (avoid double-fire)
    comp = flow_data.get("companion") or {}
    if isinstance(comp, dict) and comp.get("managed_by") == "companion":
        unregister_event_flow(flow_id)
        return True

    trig = flow_data.get("trigger") or {}
    topic = str(trig.get("topic") or trig.get("source_topic") or "").strip()
    if not topic or not flow_data.get("enabled", True):
        unregister_event_flow(flow_id)
        return False

    mf = dict(trig.get("match_filter") or {})
    if not mf and trig.get("match_field") and trig.get("match_value"):
        mf = {
            "field": str(trig["match_field"]),
            "operator": str(trig.get("match_operator") or "contains"),
            "value": str(trig["match_value"]),
        }

    cooldown_sec = float(trig.get("cooldown_sec") or (comp.get("cooldown_sec") if isinstance(comp, dict) else 0) or 0)
    _ensure_subscribed()
    with _lock:
        _event_flows[flow_id] = {"topic": topic, "match_filter": mf, "cooldown_sec": cooldown_sec}
    return True


def unregister_event_flow(flow_id: str) -> None:
    with _lock:
        _event_flows.pop(str(flow_id or ""), None)


def list_registered_event_flows() -> Dict[str, Dict[str, Any]]:
    with _lock:
        return {k: dict(v) for k, v in _event_flows.items()}
