"""
Hecos Flows — APScheduler & Standalone Metric Watch Integration
================================================================
Manages cron, interval, event, and standalone metric_watch triggers:
  - Supports multi-trigger `triggers: []` (retrocompatible with single `trigger: {}`).
  - Sets `coalesce=True` and `misfire_grace_time=60` on APScheduler jobs.
  - Polls `metric_watch` triggers for pure/stealth Flows (`companion: false`)
    reusing `MetricWatcherSensor._default_probe` and `_evaluate_condition`.
"""

import threading
import time
from typing import Any, Dict, List

from hecos.core.logging import logger


class FlowLogger:
    def info(self, msg): logger.info("FLOWS", msg)
    def error(self, msg): logger.error("FLOWS", msg)
    def warning(self, msg): logger.debug("FLOWS", f"[WARN] {msg}")
    def debug(self, msg): logger.debug("FLOWS", msg)


log = FlowLogger()


# ── Scheduler singleton ───────────────────────────────────────────────────────

_scheduler = None
_scheduler_lock = threading.Lock()

# Standalone metric_watch registry (for pure Flows not owned by Companion)
_mw_lock = threading.RLock()
_mw_flows: Dict[str, List[Dict[str, Any]]] = {}  # flow_id -> list of metric_watch specs
_mw_state: Dict[str, Dict[str, Any]] = {}        # key -> {"alerted": bool, "streak": int, "last_ts": float}
_mw_thread: threading.Thread | None = None
_mw_stop = threading.Event()


def _get_scheduler():
    global _scheduler
    with _scheduler_lock:
        if _scheduler is None:
            try:
                from apscheduler.schedulers.background import BackgroundScheduler

                tz = "local"
                try:
                    from hecos.app.config import ConfigManager
                    cfg_mgr = ConfigManager()
                    tz = cfg_mgr.config.get("plugins", {}).get("FLOWS", {}).get("scheduler_timezone", "local")
                except Exception:
                    pass

                kwargs: Dict[str, Any] = {
                    "job_defaults": {"coalesce": True, "misfire_grace_time": 60},
                }
                if tz and tz != "local":
                    kwargs["timezone"] = tz

                _scheduler = BackgroundScheduler(**kwargs)
                _scheduler.start()
                log.info("[Flows.Scheduler] APScheduler started (coalesce=True, misfire_grace_time=60).")
            except ImportError:
                log.warning("[Flows.Scheduler] APScheduler not installed — cron/interval triggers disabled.")
        return _scheduler


# ── Standalone metric_watch polling (pure Flows) ──────────────────────────────

def _ensure_metric_watcher_running() -> None:
    global _mw_thread
    with _mw_lock:
        if _mw_thread is not None and _mw_thread.is_alive():
            return
        _mw_stop.clear()
        _mw_thread = threading.Thread(
            target=_metric_watch_loop,
            daemon=True,
            name="FlowsStandaloneMetricWatch",
        )
        _mw_thread.start()
        log.info("[Flows.MetricWatch] Standalone pure-flow metric watcher started.")


def _metric_watch_loop() -> None:
    while not _mw_stop.wait(15.0):
        try:
            poll_standalone_metrics_once()
        except Exception as exc:
            log.debug(f"[Flows.MetricWatch] Poll error: {exc}")


def poll_standalone_metrics_once(probe_fn=None, now_ts: float | None = None) -> List[str]:
    """Evaluate all registered standalone `metric_watch` flow triggers once."""
    try:
        from hecos.core.system.panic_control import is_automation_frozen
        if is_automation_frozen():
            return []
    except Exception:
        pass

    from hecos.core.proactive.triggers.metric_watcher import (
        MetricWatcherSensor,
        _evaluate_condition,
    )
    from ..storage import get_flow
    from .bus_bridge import dispatch_flow_trigger

    do_probe = probe_fn or MetricWatcherSensor._default_probe
    ts = now_ts if now_ts is not None else time.monotonic()

    with _mw_lock:
        snapshot = {fid: [dict(s) for s in specs] for fid, specs in _mw_flows.items()}

    fired: List[str] = []
    for fid, specs in snapshot.items():
        for spec in specs:
            metric = str(spec.get("metric") or "").strip().lower()
            target = str(spec.get("target") or "").strip()
            operator = str(spec.get("operator") or "gte").strip().lower()
            threshold = float(spec.get("threshold") or 0.0)
            poll_every = max(10.0, float(spec.get("poll_interval_sec") or 30.0))
            need_hits = max(1, min(10, int(spec.get("consecutive_hits") or 1)))
            start_id = str(spec.get("start_id") or "").strip() or None
            prio = int(spec.get("priority", 0))
            key = f"{fid}:{start_id or 'root'}:{metric}:{target}"

            with _mw_lock:
                st = _mw_state.setdefault(key, {"alerted": False, "streak": 0, "last_ts": 0.0})
                if st["last_ts"] > 0 and (ts - st["last_ts"]) < poll_every:
                    continue
                st["last_ts"] = ts

            try:
                sample = do_probe(metric, target)
            except Exception as exc:
                log.debug(f"[Flows.MetricWatch] Probe '{metric}' failed for '{fid}': {exc}")
                continue
            if not sample:
                continue

            matched = _evaluate_condition(metric, operator, threshold, sample)
            should_fire = False
            with _mw_lock:
                st = _mw_state[key]
                if matched:
                    st["streak"] += 1
                    if st["streak"] >= need_hits and not st["alerted"]:
                        st["alerted"] = True
                        should_fire = True
                else:
                    st["streak"] = 0
                    st["alerted"] = False

            if should_fire:
                flow_data = get_flow(fid)
                if not flow_data or not flow_data.get("enabled", True):
                    continue
                init_vars = dict(sample)
                init_vars.update({"metric": metric, "operator": operator, "threshold": threshold})
                init_vars["trigger"] = {
                    "topic": f"metric.{metric}",
                    "payload": dict(sample),
                    "start_id": start_id or "",
                    "priority": prio,
                }
                if dispatch_flow_trigger(flow_data, initial_vars=init_vars, start_from_step_id=start_id, priority=prio):
                    fired.append(fid)
                    log.info(f"[Flows.MetricWatch] Triggered pure flow '{fid}' on {metric} {operator} {threshold}.")
    return fired


def register_metric_watch_flow(flow_data: Dict[str, Any]) -> bool:
    """Register standalone `metric_watch` triggers for a pure Flow (`companion: false`)."""
    flow_id = str(flow_data.get("id") or "").strip()
    if not flow_id or not flow_data.get("enabled", True):
        unregister_metric_watch_flow(flow_id)
        return False
    comp = flow_data.get("companion")
    if isinstance(comp, dict) and comp.get("managed_by") == "companion":
        unregister_metric_watch_flow(flow_id)
        return True

    from ..storage import extract_flow_triggers
    specs = []
    for trig in extract_flow_triggers(flow_data):
        if str(trig.get("type") or "").strip().lower() != "metric_watch":
            continue
        if trig.get("enabled") is False:
            continue
        if not str(trig.get("metric") or "").strip():
            continue
        specs.append(dict(trig))

    if not specs:
        unregister_metric_watch_flow(flow_id)
        return False

    with _mw_lock:
        _mw_flows[flow_id] = specs
    _ensure_metric_watcher_running()
    return True


def unregister_metric_watch_flow(flow_id: str) -> None:
    fid = str(flow_id or "")
    with _mw_lock:
        _mw_flows.pop(fid, None)
        for k in [key for key in _mw_state if key.startswith(f"{fid}:")]:
            _mw_state.pop(k, None)


# ── Public API ────────────────────────────────────────────────────────────────

def schedule_flow(flow_data: Dict[str, Any]) -> bool:
    """
    Register ALL enabled triggers of a flow with APScheduler, Event Bus bridge,
    and standalone MetricWatch (idempotent re-registration).
    """
    flow_id = str(flow_data.get("id") or "").strip()
    if not flow_id:
        return False

    unschedule_flow(flow_id)

    if not flow_data.get("enabled", True):
        return False

    # Companion-managed linear rules are scheduled by Proactive DynamicTriggerScheduler
    comp = flow_data.get("companion") or {}
    if isinstance(comp, dict) and comp.get("managed_by") == "companion":
        log.debug(f"[Flows.Scheduler] Skipping APScheduler for Companion-managed flow '{flow_id}'.")
        return True

    from ..storage import extract_flow_triggers
    triggers = extract_flow_triggers(flow_data)
    if not triggers:
        return True

    # Register event triggers on BusBridge
    has_event = any(str(t.get("type") or "").lower() == "event" and t.get("enabled", True) is not False for t in triggers)
    if has_event:
        from .bus_bridge import register_event_flow
        register_event_flow(flow_data)

    # Register standalone metric_watch triggers (fixes pure Flows with companion: false!)
    has_mw = any(str(t.get("type") or "").lower() == "metric_watch" and t.get("enabled", True) is not False for t in triggers)
    if has_mw:
        register_metric_watch_flow(flow_data)

    # Schedule cron & interval triggers via APScheduler
    sched_triggers = [
        t for t in triggers
        if str(t.get("type") or "").lower() in ("cron", "interval") and t.get("enabled", True) is not False
    ]
    if not sched_triggers:
        return True

    # Honor Central Hub `plugins.FLOWS.scheduler_enabled` toggle
    try:
        from hecos.app.config import ConfigManager
        if not bool(ConfigManager().config.get("plugins", {}).get("FLOWS", {}).get("scheduler_enabled", True)):
            log.debug(f"[Flows.Scheduler] Skipping schedule for '{flow_id}' (scheduler_enabled=False).")
            return False
    except Exception:
        pass

    scheduler = _get_scheduler()
    if scheduler is None:
        return False

    ok_all = True
    for idx, trigger in enumerate(sched_triggers):
        t_type = str(trigger.get("type") or "").lower()
        start_id = str(trigger.get("start_id") or "").strip() or None
        prio = int(trigger.get("priority", 0))
        job_id = f"flow_{flow_id}__{idx}"

        def _make_job(fid=flow_id, sid=start_id, p=prio, t=t_type):
            def _job():
                try:
                    from hecos.core.system.panic_control import is_automation_frozen
                    if is_automation_frozen():
                        log.debug(f"[Flows.Scheduler] Skipped scheduled run for '{fid}' (Automation Freeze active).")
                        return
                except Exception:
                    pass
                from ..storage import get_flow
                from .bus_bridge import dispatch_flow_trigger
                fresh = get_flow(fid)
                if fresh and fresh.get("enabled", True):
                    from .one_shot import consume_one_shot_if_needed
                    consume_one_shot_if_needed(fid, fresh)
                    dispatch_flow_trigger(
                        fresh,
                        initial_vars={"trigger": {"topic": f"schedule.{t}", "payload": {}, "start_id": sid or "", "priority": p}},
                        start_from_step_id=sid,
                        priority=p,
                    )
            return _job

        try:
            if t_type == "cron":
                expr = str(trigger.get("expression") or "").strip()
                parts = expr.split()
                if len(parts) == 5:
                    minute, hour, day, month, day_of_week = parts
                    scheduler.add_job(
                        _make_job(), "cron",
                        id=job_id,
                        minute=minute, hour=hour, day=day,
                        month=month, day_of_week=day_of_week,
                        replace_existing=True,
                    )
                    log.info(f"[Flows.Scheduler] Scheduled '{flow_id}' [{job_id}] cron={expr} (start={start_id or 'root'}, prio={prio})")
                else:
                    ok_all = False
            elif t_type == "interval":
                every = int(trigger.get("every", 60))
                unit = str(trigger.get("unit") or "seconds").lower()
                scheduler.add_job(
                    _make_job(), "interval",
                    id=job_id,
                    replace_existing=True,
                    **{unit: every},
                )
                log.info(f"[Flows.Scheduler] Scheduled '{flow_id}' [{job_id}] interval={every} {unit} (start={start_id or 'root'}, prio={prio})")
        except Exception as e:
            ok_all = False
            log.error(f"[Flows.Scheduler] Could not schedule '{flow_id}' [{job_id}]: {e}")

    return ok_all


def unschedule_flow(flow_id: str):
    """Remove all scheduled jobs, Event Bus bindings, and metric watchers for `flow_id`."""
    try:
        from .bus_bridge import unregister_event_flow
        unregister_event_flow(flow_id)
    except Exception:
        pass
    unregister_metric_watch_flow(flow_id)
    scheduler = _get_scheduler()
    if scheduler:
        # Remove both legacy single job ID and multi-trigger job IDs
        prefix = f"flow_{flow_id}__"
        try:
            for job in list(scheduler.get_jobs()):
                if job.id == f"flow_{flow_id}" or job.id.startswith(prefix):
                    try:
                        scheduler.remove_job(job.id)
                    except Exception:
                        pass
        except Exception:
            pass


def load_all_schedules():
    """Called at startup to re-register all enabled flows and restore persisted timers."""
    try:
        from .temporal_handlers import restore_persisted_timers
        restore_persisted_timers()
    except Exception as exc:
        log.debug(f"[Flows.Scheduler] Could not restore persisted timers: {exc}")
    try:
        from ..storage import list_flows, get_flow
        for flow_summary in list_flows():
            if flow_summary.get("enabled", True) and (
                flow_summary.get("trigger_type") != "manual"
                or int(flow_summary.get("trigger_count") or 0) > 0
            ):
                flow_data = get_flow(flow_summary["id"])
                if flow_data:
                    schedule_flow(flow_data)
        log.info("[Flows.Scheduler] All persisted schedules loaded.")
    except Exception as e:
        log.warning(f"[Flows.Scheduler] Could not load schedules: {e}")
