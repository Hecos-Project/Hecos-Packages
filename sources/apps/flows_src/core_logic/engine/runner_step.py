"""
Hecos Flows — Single-Step Executor
===================================
Executes one pipeline step with disabled/muted guards, Dry-Run/Mock
interception, timeout enforcement, `continue_on_error`, and SSE emission.
"""

import concurrent.futures
import datetime
import time as _time
from typing import Any, Callable, Dict

from hecos.core.logging import logger
from .evaluator import render_params
from .event_bus import FlowAbortException, register_worker_thread, unregister_worker_thread
from .logic_handlers import LOGIC_HANDLERS


class _FlowLogger:
    def info(self, msg): logger.info("FLOWS", msg)
    def error(self, msg): logger.error("FLOWS", msg)
    def warning(self, msg): logger.debug("FLOWS", f"[WARN] {msg}")


log = _FlowLogger()


def _execute_step(
    step: Dict[str, Any],
    context: Dict[str, Any],
    run_id: str,
    emit: Callable,
) -> Any:
    """Execute a single pipeline step and return its output value."""
    action    = step.get("action", "")
    params    = render_params(step.get("params", {}), context)
    output_as = step.get("output_as")

    emit(run_id, {
        "type":    "step_start",
        "run_id":  run_id,
        "step_id": step["id"],
        "action":  action,
        "ts":      datetime.datetime.now().isoformat(),
    })

    # ── Disabled step handling ─────────────────────────────────────────────────
    if step.get("disabled", False):
        disable_mode = step.get("disable_mode", "skip")
        log.info(f"[Flows.Engine] ⏭️ Step '{step['id']}' bypassed (disabled). Mode: {disable_mode}")

        if action == "CONTROL__start" and disable_mode == "stop":
            if context.get("_has_other_enabled_start"):
                emit(run_id, {
                    "type":    "step_skip",
                    "run_id":  run_id,
                    "step_id": step["id"],
                    "action":  action,
                    "ts":      datetime.datetime.now().isoformat(),
                })
            else:
                emit(run_id, {
                    "type":    "step_error",
                    "run_id":  run_id,
                    "step_id": step["id"],
                    "action":  action,
                    "error":   "Start node is disabled! Please enable the start node to run the flow.",
                    "ts":      datetime.datetime.now().isoformat(),
                })
        else:
            emit(run_id, {
                "type":    "step_skip",
                "run_id":  run_id,
                "step_id": step["id"],
                "action":  action,
                "ts":      datetime.datetime.now().isoformat(),
            })
        return "_BRANCH_STOPPED" if disable_mode == "stop" else None

    # ── Muted step handling (Audio nodes only) ─────────────────────────────────
    is_muted = step.get("muted", False) or step.get("params", {}).get("muted", False)
    is_muted = str(is_muted).lower() in ("true", "1", "yes")
    is_audio = action.startswith("AUDIO__") or action.startswith("tts__") or action == "USER__ask_input"

    if is_audio and is_muted:
        log.info(f"[Flows.Engine] 🔇 Step '{step['id']}' is muted, skipping audio playback.")
        emit(run_id, {
            "type":    "step_ok",
            "run_id":  run_id,
            "step_id": step["id"],
            "action":  action,
            "output":  "[Muted]",
            "ts":      datetime.datetime.now().isoformat(),
        })
        return None

    # ── Dry-Run / Test Mode interception ──────────────────────────────────────
    is_dry_run = bool(context.get("_dry_run", False))
    mock_out = step.get("mock_output")
    if mock_out is None and isinstance(step.get("params"), dict) and "mock_output" in step["params"]:
        raw_mock = step["params"]["mock_output"]
        if raw_mock not in (None, ""):
            mock_out = raw_mock

    if is_dry_run and mock_out is not None:
        mock_val = render_params({"v": mock_out}, context)["v"]
        context["_last_step_output"] = mock_val
        if output_as:
            context[output_as] = mock_val
        emit(run_id, {
            "type":     "step_ok",
            "run_id":   run_id,
            "step_id":  step["id"],
            "action":   action,
            "run_mode": "dry_run",
            "output":   f"[DRY-RUN MOCK] {str(mock_val)[:480]}",
            "ts":       datetime.datetime.now().isoformat(),
        })
        return mock_val

    if is_dry_run and action not in LOGIC_HANDLERS and action != "COMPANION__announce":
        from ..secret_store import redact_secrets
        preview = {
            k: redact_secrets(str(v))
            for k, v in params.items()
            if k not in ("timeout_seconds", "on_timeout_continue", "mock_output", "continue_on_error")
        }
        msg = f"[DRY-RUN] Would execute {action}({preview})"
        log.info(f"[Flows.DryRun] {step['id']}: {msg}")
        context["_last_step_output"] = msg
        if output_as:
            context[output_as] = msg
        emit(run_id, {
            "type":     "step_ok",
            "run_id":   run_id,
            "step_id":  step["id"],
            "action":   action,
            "run_mode": "dry_run",
            "output":   msg[:512],
            "ts":       datetime.datetime.now().isoformat(),
        })
        return msg

    # ── Normal execution ───────────────────────────────────────────────────────
    try:
        raw_params = step.get("params", {})
        timeout_val = params.get("timeout_seconds", raw_params.get("timeout_seconds", 0))
        timeout_seconds = int(timeout_val) if str(timeout_val).isdigit() else 0

        on_timeout_cont = params.get("on_timeout_continue", raw_params.get("on_timeout_continue", False))
        on_timeout_continue = str(on_timeout_cont).lower() in ("true", "1", "yes")

        def _run_action():
            if action in LOGIC_HANDLERS:
                handler  = LOGIC_HANDLERS[action]
                sig_args = handler.__code__.co_varnames[:handler.__code__.co_argcount]
                kwargs   = {"step": step, "context": context}
                if "run_id" in sig_args:
                    kwargs["run_id"] = run_id
                if "emit" in sig_args:
                    kwargs["emit"] = emit
                return handler(**kwargs)
            if action.startswith("SUBFLOW__"):
                from ..builtins.subflow_nodes import execute_subflow_node
                return execute_subflow_node(step, context, run_id, emit)
            from ..registry import execute_action
            clean_params = {
                k: v for k, v in params.items()
                if k not in ("timeout_seconds", "on_timeout_continue")
            }
            clean_params["_run_id"]                = run_id
            clean_params["_step_id"]               = step["id"]
            clean_params["_flow_id"]               = context.get("_flow_id", "")
            clean_params["_flow_name"]             = context.get("_flow_name", "")
            clean_params["_timeout_seconds"]       = timeout_seconds
            clean_params["_start_time"]            = _time.time()
            clean_params["_default_global_preset"] = context.get("_default_global_preset", "")
            clean_params["_context"]               = context
            return execute_action(action, clean_params, context)

        if is_audio and not is_muted:
            emit(run_id, {
                "type":    "audio_start",
                "run_id":  run_id,
                "step_id": step["id"],
                "ts":      datetime.datetime.now().isoformat(),
            })

        try:
            if timeout_seconds > 0:
                def _run_tracked():
                    register_worker_thread(run_id)
                    try:
                        return _run_action()
                    finally:
                        unregister_worker_thread(run_id)

                pool = concurrent.futures.ThreadPoolExecutor(max_workers=1)
                future = pool.submit(_run_tracked)
                try:
                    result = future.result(timeout=timeout_seconds)
                except concurrent.futures.TimeoutError:
                    log.warning(f"[Flows.Engine] Step '{step['id']}' timed out after {timeout_seconds}s.")
                    if on_timeout_continue:
                        log.info("[Flows.Engine] on_timeout_continue=True — proceeding gracefully.")
                        result = "[Timeout]"
                    else:
                        raise TimeoutError(f"Step '{step['id']}' timed out after {timeout_seconds} seconds.")
                finally:
                    pool.shutdown(wait=False, cancel_futures=True)
            else:
                result = _run_action()
        finally:
            if is_audio and not is_muted:
                emit(run_id, {
                    "type":    "audio_stop",
                    "run_id":  run_id,
                    "step_id": step["id"],
                    "ts":      datetime.datetime.now().isoformat(),
                })

        if result is not None:
            context["_last_step_output"] = result
        if output_as and result is not None:
            context[output_as] = result

        emit(run_id, {
            "type":     "step_ok",
            "run_id":   run_id,
            "step_id":  step["id"],
            "action":   action,
            "run_mode": "dry_run" if is_dry_run else "live",
            "output":   str(result)[:512] if result is not None else None,
            "ts":       datetime.datetime.now().isoformat(),
        })
        return result

    except FlowAbortException:
        raise

    except Exception as e:
        err_msg = str(e)
        log.error(f"[Flows.Engine] Step '{step['id']}' ({action}) failed: {err_msg}")

        continue_on_error = params.get("continue_on_error", step.get("params", {}).get("continue_on_error", False))
        continue_on_error = str(continue_on_error).lower() in ("true", "1", "yes")

        emit(run_id, {
            "type":    "step_error",
            "run_id":  run_id,
            "step_id": step["id"],
            "action":  action,
            "error":   err_msg,
            "ts":      datetime.datetime.now().isoformat(),
        })

        if continue_on_error:
            log.warning(f"[Flows.Engine] continue_on_error=True — bypassing failure for '{step['id']}'.")
            if output_as:
                context[output_as] = f"[Error] {err_msg}"
            return f"[Error] {err_msg}"
        raise
