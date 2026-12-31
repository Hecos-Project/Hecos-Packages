"""
hecos/modules/flows/core_logic/engine/one_shot.py
Auto-disarm helper for flows configured with `trigger.one_shot: true`.
After a single automatic trigger fires, the flow is switched to `enabled: false`,
unscheduled from APScheduler/EventBus, and synced back to Proactive Companion.
"""
from __future__ import annotations

from typing import Any, Dict

from hecos.core.logging import logger


def is_one_shot_flow(flow_data: Dict[str, Any] | None) -> bool:
    if not isinstance(flow_data, dict):
        return False
    trig = flow_data.get("trigger")
    return bool(isinstance(trig, dict) and trig.get("one_shot"))


def consume_one_shot_if_needed(flow_id: str, flow_data: Dict[str, Any] | None) -> bool:
    """
    If `flow_data.trigger.one_shot` is True, disarm the flow immediately so it
    does not fire a second time until the user manually re-arms it.
    Returns True if the flow was disarmed.
    """
    if not flow_id or not is_one_shot_flow(flow_data):
        return False
    try:
        from ...routes.helpers import set_flows_enabled_batch

        updated, _, _ = set_flows_enabled_batch([flow_id], False, logger)
        if updated:
            logger.info(f"[Flows.OneShot] Flow '{flow_id}' auto-disarmed after single-shot trigger.")
            return True
    except Exception as exc:
        logger.warning(f"[Flows.OneShot] Could not auto-disarm '{flow_id}': {exc}")
    return False
