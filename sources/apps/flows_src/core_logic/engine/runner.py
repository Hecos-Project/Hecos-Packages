"""
Hecos Flows — Flow Runner Orchestrator
=======================================
Coordinates end-to-end execution of a flow pipeline using:
  - `runner_graph.py` : topological sort, partial subgraph & loop helpers
  - `runner_step.py`  : single-step executor (disabled, muted, dry-run, timeout)

Public API:
  run_flow(flow_data, run_id=None, ...) → synchronous blocking execution
  run_flow_async(flow_data, ...)        → daemon thread execution, returns run_id
"""

import datetime
import threading
import time
import uuid
from typing import Any, Callable, Dict, List, Optional

from hecos.core.logging import logger
from .event_bus import (
    FlowAbortException,
    _bus,
    _register_active_run,
    _unregister_active_run,
    get_event_bus,
    is_run_aborted,
    register_worker_thread,
    unregister_worker_thread,
    wait_if_paused,
)
from .runner_graph import (
    _filter_subgraph_from,
    _topological_sort,
    collect_loop_each_subgraph,
    get_dep_ids,
    normalize_branch,
    resolve_loop_iterable,
)
from .runner_step import _execute_step


class FlowLogger:
    def info(self, msg): logger.info("FLOWS", msg)
    def error(self, msg): logger.error("FLOWS", msg)
    def warning(self, msg): logger.debug("FLOWS", f"[WARN] {msg}")


log = FlowLogger()


def _should_skip_step(
    step: Dict[str, Any],
    context: Dict[str, Any],
    skipped_nodes: set,
    partial_root: Optional[str],
) -> bool:
    """Evaluate OR-join (`join_mode: any`, default) or AND-join (`all`) skipping."""
    deps = step.get("depends_on") or []
    if not deps:
        return step.get("action") != "CONTROL__start" and step["id"] != partial_root

    join_mode = str(
        (step.get("params") or {}).get("join_mode")
        or step.get("join_mode")
        or "any"
    ).strip().lower()

    dep_states: List[bool] = []
    for dep in deps:
        if isinstance(dep, str):
            dep_states.append(dep not in skipped_nodes)
        elif isinstance(dep, dict):
            parent_id = dep.get("node")
            req_branch = dep.get("branch")
            if parent_id in skipped_nodes:
                dep_states.append(False)
                continue
            actual_branch = context["_branch_results"].get(parent_id)
            if actual_branch and req_branch:
                dep_states.append(normalize_branch(actual_branch) == normalize_branch(req_branch))
            else:
                dep_states.append(True)
    return (not all(dep_states)) if join_mode == "all" else (not any(dep_states))


def _run_parallel_batch(
    batch_to_run: List[Dict[str, Any]],
    context: Dict[str, Any],
    run_id: str,
    emit: Callable,
    completed: set,
    skipped_nodes: set,
) -> None:
    """Run independent steps in parallel using isolated shallow context snapshots."""
    log.info(f"[Flows.Engine] ⚡ Running {len(batch_to_run)} steps in parallel: {[s['id'] for s in batch_to_run]}")
    results_map: Dict[str, Any] = {}
    exceptions_map: Dict[str, BaseException] = {}
    ctx_snapshots: Dict[str, Dict[str, Any]] = {}
    base_keys_snapshot = {k: context[k] for k in context if k != "_branch_results"}
    base_branches_snapshot = dict(context.get("_branch_results") or {})

    def _run_parallel_step(s: Dict[str, Any], ctx_snapshot: Dict[str, Any]) -> None:
        register_worker_thread(run_id)
        try:
            results_map[s["id"]] = _execute_step(s, ctx_snapshot, run_id, emit)
        except FlowAbortException as ab:
            exceptions_map[s["id"]] = ab
        except Exception as ex:
            exceptions_map[s["id"]] = ex
        finally:
            unregister_worker_thread(run_id)

    threads = []
    for s in batch_to_run:
        snap = dict(base_keys_snapshot)
        snap["_branch_results"] = dict(base_branches_snapshot)
        ctx_snapshots[s["id"]] = snap
        t = threading.Thread(
            target=_run_parallel_step,
            args=(s, snap),
            daemon=True,
            name=f"HecosFlow-{run_id}-{s['id']}",
        )
        threads.append(t)
        t.start()

    for t in threads:
        while t.is_alive():
            if is_run_aborted(run_id):
                raise FlowAbortException()
            t.join(timeout=0.05)

    if is_run_aborted(run_id):
        raise FlowAbortException()

    for step in batch_to_run:
        sid = step["id"]
        snap = ctx_snapshots.get(sid) or {}
        for k, v in snap.items():
            if k == "_branch_results":
                continue
            if k not in base_keys_snapshot or v != base_keys_snapshot[k]:
                context[k] = v
        for bk, bv in (snap.get("_branch_results") or {}).items():
            if bk not in base_branches_snapshot or bv != base_branches_snapshot[bk]:
                context.setdefault("_branch_results", {})[bk] = bv

        if sid in exceptions_map:
            raise exceptions_map[sid]
        if results_map.get(sid) == "_BRANCH_STOPPED":
            skipped_nodes.add(sid)
        completed.add(sid)


def _finalize_run(
    run_id: str,
    flow_id: str,
    flow_data: Dict[str, Any],
    fl_label: str,
    fl_group: str,
    fl_topic: str,
    fl_sev: str,
    fl_t0: float,
    run_mode: str,
    dry_run: bool,
    emit: Callable,
) -> None:
    """Record live activity, persist log archive, emit core lifecycle events & stream_end."""
    was_aborted = is_run_aborted(run_id)
    _unregister_active_run(flow_id, run_id)
    events = get_event_bus().subscribe(run_id)

    outcome = "done"
    error_msg = ""
    if was_aborted or any(ev.get("type") == "flow_aborted" for ev in events):
        outcome = "aborted"
    for ev in events:
        if ev.get("type") == "flow_error":
            outcome = "error"
            error_msg = str(ev.get("error") or "")

    dur_ms = int((time.perf_counter() - fl_t0) * 1000)

    if not dry_run:
        try:
            from hecos.core.proactive.live_activity import get_live_activity_tracker
            get_live_activity_tracker().record_end(
                kind="flow", topic=fl_topic, flow_id=flow_id, label=fl_label,
                group=fl_group, severity=fl_sev, outcome=outcome,
                reason=error_msg, duration_ms=dur_ms, run_id=run_id,
            )
        except Exception:
            pass

    try:
        from ..storage import save_run_to_archive
        started_at = events[0].get("ts", "") if events else datetime.datetime.now().isoformat()
        ended_at = datetime.datetime.now().isoformat()
        step_count = sum(1 for ev in events if ev.get("type") == "step_ok")
        save_run_to_archive(
            run_id, flow_id, flow_data.get("name", flow_id),
            started_at, ended_at, outcome, events, step_count, error_msg,
            run_mode=run_mode,
        )
        if not dry_run:
            try:
                from hecos.core.events import bus as core_event_bus
                if outcome == "done":
                    core_event_bus.emit_async(
                        "flows.run.completed",
                        {"flow_id": flow_id, "flow_name": fl_label, "run_id": run_id,
                         "group": fl_group, "duration_ms": dur_ms, "step_count": step_count},
                        source=f"FLOW:{flow_id}", severity="info", offline_safe=True,
                    )
                elif outcome == "error":
                    core_event_bus.emit_async(
                        "flows.run.failed",
                        {"flow_id": flow_id, "flow_name": fl_label, "run_id": run_id,
                         "group": fl_group, "duration_ms": dur_ms, "error": error_msg or "Unknown error"},
                        source=f"FLOW:{flow_id}", severity="important", offline_safe=True,
                    )
            except Exception:
                pass
    except Exception as e:
        log.error(f"[Flows.Engine] Failed to save run to archive: {e}")

    emit(run_id, {"type": "stream_end", "run_id": run_id, "run_mode": run_mode})


def run_flow(
    flow_data: Dict[str, Any],
    run_id: Optional[str] = None,
    initial_vars: Optional[Dict[str, Any]] = None,
    start_from_step_id: Optional[str] = None,
    out_context: Optional[Dict[str, Any]] = None,
    dry_run: bool = False,
) -> str:
    """Execute a flow dictionary synchronously (blocking). Returns run_id."""
    if run_id is None:
        run_id = str(uuid.uuid4())[:8]

    run_mode = "dry_run" if dry_run else "live"
    flow_id  = flow_data.get("id", "unknown")
    pipeline = list(flow_data.get("pipeline", []))
    partial_root = str(start_from_step_id or "").strip() or None
    if partial_root and any(s.get("id") == partial_root for s in pipeline):
        pipeline = _filter_subgraph_from(pipeline, partial_root)
    else:
        partial_root = None

    variables = dict(flow_data.get("variables", {}) or {})
    if isinstance(initial_vars, dict):
        variables.update(initial_vars)

    emit = _bus.emit
    _register_active_run(flow_id, run_id)
    fl_label = str(flow_data.get("name") or flow_id)
    fl_group = str(flow_data.get("group") or "General")
    fl_topic = str((flow_data.get("companion") or {}).get("topic") or "")
    fl_sev   = str((flow_data.get("companion") or {}).get("severity") or "info")
    fl_t0    = time.perf_counter()

    if not dry_run:
        try:
            from hecos.core.proactive.live_activity import get_live_activity_tracker
            get_live_activity_tracker().record_start(
                kind="flow", topic=fl_topic, flow_id=flow_id, label=fl_label,
                group=fl_group, severity=fl_sev, run_id=run_id,
            )
        except Exception:
            pass

    emit(run_id, {"type": "flow_start", "run_id": run_id, "flow_id": flow_id,
                  "run_mode": run_mode, "ts": datetime.datetime.now().isoformat()})

    if not dry_run:
        try:
            from hecos.core.events import bus as core_event_bus
            core_event_bus.emit_async(
                "flows.run.started",
                {"flow_id": flow_id, "flow_name": fl_label, "run_id": run_id, "group": fl_group},
                source=f"FLOW:{flow_id}", severity="info", offline_safe=True,
            )
        except Exception:
            pass

    log.info(f"[Flows.Engine] ▶ Starting flow '{flow_id}' (run={run_id}, mode={run_mode})")

    context = dict(variables)
    context["_run_id"]                = run_id
    context["_flow_id"]               = flow_id
    context["_flow_name"]             = fl_label
    context["_dry_run"]               = bool(dry_run)
    context["_branch_results"]        = {}
    context["_default_global_preset"] = str(flow_data.get("default_global_preset") or "").strip()

    try:
        pipeline.sort(
            key=lambda x: int(x.get("params", {}).get("priority", 0))
            if x.get("action") == "CONTROL__start" else 999
        )
        sorted_steps = _topological_sort(pipeline)
        skipped_nodes: set = set()

        start_nodes_ordered = [
            s for s in sorted_steps
            if s.get("action") == "CONTROL__start" and not s.get("disabled", False)
        ]
        context["_has_other_enabled_start"] = len(start_nodes_ordered) > 0
        seq_starts = (
            partial_root is None
            and len(start_nodes_ordered) > 1
            and str(flow_data.get("execution_mode") or "queued").lower() != "parallel"
        )
        step_priority_map: Dict[str, int] = {}
        if seq_starts:
            start_order_ids = [s["id"] for s in start_nodes_ordered]
            for s in sorted_steps:
                sid = s["id"]
                if sid in start_order_ids:
                    step_priority_map[sid] = start_order_ids.index(sid)
                elif s.get("action") == "CONTROL__start" and s.get("disabled", False):
                    step_priority_map[sid] = 99999
                else:
                    parent_prios = [
                        step_priority_map[d if isinstance(d, str) else d.get("node")]
                        for d in (s.get("depends_on") or [])
                        if (d if isinstance(d, str) else d.get("node")) in step_priority_map
                    ]
                    step_priority_map[sid] = min(parent_prios) if parent_prios else 0

        if not any(s.get("action") == "CONTROL__start" for s in sorted_steps) and not partial_root and sorted_steps:
            emit(run_id, {"type": "toast", "level": "warning",
                          "message": "Start node is missing. Floating nodes will be ignored."})

        completed: set = set()
        remaining = list(sorted_steps)

        while remaining:
            if is_run_aborted(run_id):
                emit(run_id, {"type": "flow_aborted", "run_id": run_id, "flow_id": flow_id,
                              "run_mode": run_mode, "ts": datetime.datetime.now().isoformat()})
                return run_id

            done_or_skipped = completed | skipped_nodes
            ready = [s for s in remaining if all(d in done_or_skipped for d in get_dep_ids(s))]
            not_ready = [s for s in remaining if s not in ready]

            if not ready:
                log.warning(f"[Flows.Engine] ⚠ Deadlock guard: {[s['id'] for s in not_ready]} have unresolvable deps")
                break

            if seq_starts and len(ready) > 1:
                min_prio = min(step_priority_map.get(s["id"], 0) for s in ready)
                deferred = [s for s in ready if step_priority_map.get(s["id"], 0) > min_prio]
                ready = [s for s in ready if step_priority_map.get(s["id"], 0) == min_prio]
                remaining = deferred + not_ready
            else:
                remaining = not_ready

            batch_to_run = []
            for step in ready:
                if _should_skip_step(step, context, skipped_nodes, partial_root):
                    skipped_nodes.add(step["id"])
                    emit(run_id, {"type": "step_skipped", "run_id": run_id, "step_id": step["id"],
                                  "action": step.get("action", ""), "run_mode": run_mode,
                                  "ts": datetime.datetime.now().isoformat()})
                    completed.add(step["id"])
                else:
                    batch_to_run.append(step)

            if not batch_to_run:
                continue

            if not wait_if_paused(run_id, emit=emit, flow_id=flow_id, next_step_id=batch_to_run[0]["id"]):
                raise FlowAbortException()

            if len(batch_to_run) == 1:
                step = batch_to_run[0]
                if step.get("action") == "LOGIC__loop":
                    each_ids, each_steps = collect_loop_each_subgraph(step["id"], remaining)
                    if each_ids:
                        raw_over = (step.get("params") or {}).get("over", "")
                        as_var = str((step.get("params") or {}).get("as_var") or "item").strip()
                        iterable = resolve_loop_iterable(raw_over, context)
                        emit(run_id, {"type": "step_start", "run_id": run_id, "step_id": step["id"],
                                      "action": "LOGIC__loop", "run_mode": run_mode,
                                      "ts": datetime.datetime.now().isoformat()})
                        iter_results = []
                        for idx_i, item_val in enumerate(iterable):
                            if is_run_aborted(run_id):
                                raise FlowAbortException()
                            if not wait_if_paused(run_id, emit=emit, flow_id=flow_id, next_step_id=step["id"]):
                                raise FlowAbortException()
                            context[as_var] = item_val
                            context["_loop_index"] = idx_i
                            for es in each_steps:
                                iter_results.append(_execute_step(es, context, run_id, emit))
                        context["_last_step_output"] = iter_results
                        if step.get("output_as"):
                            context[step["output_as"]] = iter_results
                        context.setdefault("_branch_results", {})[step["id"]] = "done"
                        emit(run_id, {"type": "step_ok", "run_id": run_id, "step_id": step["id"],
                                      "action": "LOGIC__loop", "run_mode": run_mode,
                                      "output": f"Looped {len(iterable)} item(s)",
                                      "ts": datetime.datetime.now().isoformat()})
                        completed.add(step["id"])
                        completed.update(each_ids)
                        remaining = [s for s in remaining if s["id"] not in each_ids]
                        continue

                res = _execute_step(step, context, run_id, emit)
                if res == "_BRANCH_STOPPED":
                    skipped_nodes.add(step["id"])
                completed.add(step["id"])
            else:
                _run_parallel_batch(batch_to_run, context, run_id, emit, completed, skipped_nodes)

        emit(run_id, {"type": "flow_done", "run_id": run_id, "flow_id": flow_id,
                      "run_mode": run_mode, "ts": datetime.datetime.now().isoformat()})
        log.info(f"[Flows.Engine] ✅ Flow '{flow_id}' completed (run={run_id}, mode={run_mode})")

    except FlowAbortException:
        log.info(f"[Flows.Engine] ☠️ Flow '{flow_id}' killed immediately (run={run_id})")
        emit(run_id, {"type": "flow_aborted", "run_id": run_id, "flow_id": flow_id,
                      "run_mode": run_mode, "ts": datetime.datetime.now().isoformat()})

    except Exception as e:
        emit(run_id, {"type": "flow_error", "run_id": run_id, "flow_id": flow_id,
                      "run_mode": run_mode, "error": str(e),
                      "ts": datetime.datetime.now().isoformat()})
        log.error(f"[Flows.Engine] ❌ Flow '{flow_id}' failed: {e}")

    finally:
        _finalize_run(run_id, flow_id, flow_data, fl_label, fl_group, fl_topic, fl_sev, fl_t0, run_mode, dry_run, emit)

    if isinstance(out_context, dict):
        try:
            for k, v in context.items():
                if not k.startswith("_") or k == "_last_step_output":
                    out_context[k] = v
        except Exception:
            pass

    return run_id


def run_flow_async(
    flow_data: Dict[str, Any],
    initial_vars: Optional[Dict[str, Any]] = None,
    start_from_step_id: Optional[str] = None,
    dry_run: bool = False,
) -> str:
    """Start a flow in a background daemon thread. Returns the run_id immediately."""
    run_id = str(uuid.uuid4())[:8]
    t = threading.Thread(
        target=run_flow,
        args=(flow_data, run_id, initial_vars, start_from_step_id, None, dry_run),
        daemon=True,
        name=f"HecosFlow-{run_id}",
    )
    t.start()
    return run_id
