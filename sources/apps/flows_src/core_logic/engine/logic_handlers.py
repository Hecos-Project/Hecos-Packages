"""
Hecos Flows — Native Logic Node Handlers
==========================================
Implements all built-in LOGIC__ and CONTROL__ node types that are executed
directly inside the engine without going through the action registry.

Adding a new native node: implement a _handle_xxx function with the signature
    (step: Dict, context: Dict, run_id: str, emit: Callable) -> Any
then add it to LOGIC_HANDLERS at the bottom of this file.
"""

import time
from typing import Any, Callable, Dict, List

from hecos.core.logging import logger
from .evaluator import render, render_params, eval_condition


class FlowLogger:
    def info(self, msg): logger.info("FLOWS", msg)
    def error(self, msg): logger.error("FLOWS", msg)
    def warning(self, msg): logger.debug("FLOWS", f"[WARN] {msg}")
    def debug(self, msg): logger.debug("FLOWS", msg)

log = FlowLogger()


# ── Branch execution helper ───────────────────────────────────────────────────

def _execute_branch(branch: Any, step_id_prefix: str, context: Dict, run_id: str, emit: Callable) -> Any:
    """Execute a branch value — may be a single action dict or a list of action dicts."""
    if not branch:
        return None
    # Import here to avoid circular dependency (runner ↔ logic_handlers)
    from .runner import _execute_step
    if isinstance(branch, list):
        res = None
        for i, b in enumerate(branch):
            if isinstance(b, dict):
                sub_step = {
                    "id":     str(b.get("id") or f"{step_id_prefix}_{i}"),
                    "action": b.get("action", ""),
                    "params": b.get("params", {}),
                }
                if b.get("output_as"):
                    sub_step["output_as"] = b["output_as"]
                res = _execute_step(sub_step, context, run_id, emit)
                if sub_step.get("output_as"):
                    context[sub_step["output_as"]] = res
        return res
    elif isinstance(branch, dict):
        sub_step = {
            "id":     str(branch.get("id") or step_id_prefix),
            "action": branch.get("action", ""),
            "params": branch.get("params", {}),
        }
        if branch.get("output_as"):
            sub_step["output_as"] = branch["output_as"]
        res = _execute_step(sub_step, context, run_id, emit)
        if sub_step.get("output_as"):
            context[sub_step["output_as"]] = res
        return res
    return None


# ── Individual node handlers ──────────────────────────────────────────────────

def _handle_start(step: Dict, context: Dict, **_) -> Any:
    """CONTROL__start — pass-through entry point."""
    return True


def _handle_trigger(step: Dict, context: Dict, **_) -> Any:
    """TRIGGER__* — pass-through trigger node so CONTROL__start -> TRIGGER__* runs cleanly."""
    params = step.get("params") or {}
    topic = str(params.get("topic") or "").strip()
    if topic:
        return {"trigger": step.get("action"), "topic": topic}
    return True


def _handle_delay(step: Dict, context: Dict, run_id: str, emit: Callable) -> Any:
    from .temporal_handlers import _sleep_abortable
    seconds = max(0.0, float(render(str(step["params"].get("seconds", 1)), context)))
    if context.get("_dry_run"):
        _sleep_abortable(min(seconds, 0.05), run_id, emit, str(context.get("_flow_id") or ""), str(step.get("id") or ""))
        return f"[DRY-RUN] Would wait {seconds}s"
    _sleep_abortable(seconds, run_id, emit, str(context.get("_flow_id") or ""), str(step.get("id") or ""))
    return None


def _handle_merge(step: Dict, context: Dict, **_) -> Any:
    """LOGIC__merge — pass-through convergence node (`join_mode`: any | all)."""
    return context.get("_last_step_output")


def _handle_set_variable(step: Dict, context: Dict, **_) -> None:
    name = step["params"].get("name", "")
    # Strip brackets in case the user used the variable picker for the name field
    clean_name = name.replace("{{", "").replace("}}", "").strip()
    value = step["params"].get("value", "")
    context[clean_name] = render(str(value), context)


def _handle_template(step: Dict, context: Dict, **_) -> str:
    template  = step["params"].get("template", "")
    output_as = step["params"].get("output_as", "template_result")
    result    = render(template, context)
    context[output_as] = result
    return result


def _handle_if_else(step: Dict, context: Dict, run_id: str, emit: Callable) -> Any:
    if "_branch_results" not in context:
        context["_branch_results"] = {}

    # Backward compatibility: legacy condition schema
    if "condition" in step["params"]:
        condition = step["params"].get("condition", "false")
        result    = eval_condition(condition, context)
        branch_key = "true_branch" if result else "false_branch"
        context["_branch_results"][step["id"]] = branch_key
        branch = step["params"].get(branch_key)
        return _execute_branch(branch, f"{step['id']}_{branch_key}", context, run_id, emit)
    
    # New schema: branches list (DAG `depends_on` OR inline `branch_steps` / `else_steps`)
    branches = step["params"].get("branches", [])
    branch_steps = step["params"].get("branch_steps") if isinstance(step["params"].get("branch_steps"), list) else None
    else_steps = step["params"].get("else_steps") if "else_steps" in step["params"] else step["params"].get("false_branch")
    
    if isinstance(branches, list):
        for i, condition in enumerate(branches):
            if eval_condition(str(condition), context):
                branch_key = f"branch_{i}"
                context["_branch_results"][step["id"]] = branch_key
                if branch_steps is not None:
                    log.debug(f"[Flows.Engine] Inline if_else '{step['id']}' matched {branch_key}: {condition!r}")
                    sub = branch_steps[i] if i < len(branch_steps) else []
                    return _execute_branch(sub, f"{step['id']}_{branch_key}", context, run_id, emit)
                return None  # Node purely routes execution via depends_on in visual builder
    
    # Fallback to default/false
    context["_branch_results"][step["id"]] = "false_branch"
    if branch_steps is not None or else_steps is not None:
        if branch_steps is not None:
            log.debug(f"[Flows.Engine] Inline if_else '{step['id']}' took false_branch (else).")
            return _execute_branch(else_steps, f"{step['id']}_false_branch", context, run_id, emit)
    return None





def _handle_switch(step: Dict, context: Dict, run_id: str, emit: Callable) -> Any:
    expr = str(render(str(step["params"].get("expression", "")), context)).strip()
    branches = step["params"].get("branches", {})
    context.setdefault("_branch_results", {})

    matched_key = None
    if isinstance(branches, dict):
        if expr in branches:
            matched_key = expr
        else:
            # Loose string/case comparison fallback
            for k in branches.keys():
                if str(k).strip() == expr:
                    matched_key = k
                    break
        branch = branches.get(matched_key) if matched_key is not None else step["params"].get("default")
    elif isinstance(branches, list):
        # Support ordered list of case values (e.g. ["a", "b", "c"])
        for k in branches:
            if str(k).strip() == expr:
                matched_key = str(k).strip()
                break
        branch = None
    else:
        branch = step["params"].get("default")

    if matched_key is not None:
        context["_branch_results"][step["id"]] = f"branch_{matched_key}"
    else:
        context["_branch_results"][step["id"]] = "default"
    return _execute_branch(branch, f"{step['id']}_branch_{expr}", context, run_id, emit)


def _handle_loop(step: Dict, context: Dict, run_id: str, emit: Callable) -> List:
    from .event_bus import FlowAbortException, is_run_aborted, wait_if_paused
    raw_over = step["params"].get("over", "")
    as_var   = step["params"].get("as_var", "item")
    body     = step["params"].get("body", {})
    flow_id  = str(context.get("_flow_id") or "")
    step_id  = str(step.get("id") or "")

    if isinstance(raw_over, (list, tuple)):
        iterable = list(raw_over)
    else:
        raw_str = str(raw_over or "").strip()
        key = raw_str.replace("{{", "").replace("}}", "").strip()
        if key in context and isinstance(context[key], (list, tuple)):
            iterable = list(context[key])
        else:
            over_ref = render(raw_str, context)
            if isinstance(over_ref, (list, tuple)):
                iterable = list(over_ref)
            else:
                val = context.get(str(over_ref).replace("{{", "").replace("}}", "").strip())
                if isinstance(val, (list, tuple)):
                    iterable = list(val)
                else:
                    try:
                        import ast
                        parsed = ast.literal_eval(str(over_ref))
                        iterable = list(parsed) if isinstance(parsed, (list, tuple)) else []
                    except Exception:
                        iterable = []

    results = []
    for i, item in enumerate(iterable):
        if is_run_aborted(run_id):
            raise FlowAbortException()
        if not wait_if_paused(run_id, emit=emit, flow_id=flow_id, next_step_id=step_id):
            raise FlowAbortException()
        sub_ctx = dict(context)
        sub_ctx[as_var] = item
        res = _execute_branch(body, f"{step_id}_iter_{i}", sub_ctx, run_id, emit)
        results.append(res)

    return results


def _handle_and_gate(step: Dict, context: Dict, run_id: str, emit: Callable) -> Any:
    conditions = step["params"].get("conditions", [])
    all_pass   = bool(conditions) and all(eval_condition(str(render(c, context)), context) for c in conditions)
    context.setdefault("_branch_results", {})[step["id"]] = "true_branch" if all_pass else "false_branch"
    branch_key = "on_success" if all_pass else "on_fail"
    branch     = step["params"].get(branch_key)
    if branch:
        return _execute_branch(branch, f"{step['id']}_{branch_key}", context, run_id, emit)
    return all_pass


def _handle_or_gate(step: Dict, context: Dict, run_id: str, emit: Callable) -> Any:
    conditions = step["params"].get("conditions", [])
    any_pass   = any(eval_condition(str(render(c, context)), context) for c in conditions)
    context.setdefault("_branch_results", {})[step["id"]] = "true_branch" if any_pass else "false_branch"
    branch_key = "on_success" if any_pass else "on_fail"
    branch     = step["params"].get(branch_key)
    if branch:
        return _execute_branch(branch, f"{step['id']}_{branch_key}", context, run_id, emit)
    return any_pass


def _handle_http_request(step: Dict, context: Dict, **_) -> Any:
    import urllib.request, urllib.error, json
    from ..secret_store import redact_secrets

    params    = step.get("params") or {}
    method    = str(params.get("method", "GET")).upper()
    url       = str(render(str(params.get("url", "")), context))
    headers   = render_params(params.get("headers", {}) if isinstance(params.get("headers"), dict) else {}, context)
    body      = params.get("body")
    if isinstance(body, dict):
        body = render_params(body, context)
    elif isinstance(body, str):
        body = render(body, context)
    output_as = params.get("output_as", "http_response")
    try:
        timeout = max(1.0, float(render(str(params.get("timeout", 15)), context)))
    except Exception:
        timeout = 15.0
    try:
        retries = max(0, min(5, int(render(str(params.get("retries", 0)), context))))
    except Exception:
        retries = 0

    if context.get("_dry_run"):
        safe_url = redact_secrets(url)
        summary = f"[DRY-RUN] Would send HTTP {method} {safe_url}"
        result = {"dry_run": True, "method": method, "url": safe_url, "summary": summary}
        context[output_as] = result
        return result

    last_err = None
    for attempt in range(retries + 1):
        req = urllib.request.Request(url, method=method)
        for k, v in headers.items():
            req.add_header(str(k), str(v))

        if body and method in ("POST", "PUT", "PATCH"):
            body_str = json.dumps(body) if isinstance(body, dict) else str(body)
            req.data = body_str.encode("utf-8")
            if not any(hk.lower() == "content-type" for hk in headers):
                req.add_header("Content-Type", "application/json")

        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8")
                try:
                    result = json.loads(raw)
                except Exception:
                    result = raw
            context[output_as] = result
            return result
        except urllib.error.HTTPError as e:
            last_err = RuntimeError(f"HTTP {e.code} {e.reason} for {redact_secrets(url)}")
            if e.code < 500 or attempt >= retries:
                raise last_err
        except Exception as e:
            last_err = RuntimeError(f"HTTP request error for {redact_secrets(url)}: {redact_secrets(str(e))}")
            if attempt >= retries:
                raise last_err
        time.sleep(min(2.0 ** attempt, 4.0))
    raise last_err or RuntimeError(f"HTTP request failed for {redact_secrets(url)}")


def _handle_abort(step: Dict, context: Dict, **_) -> None:
    from .event_bus import FlowAbortException
    reason = render(step["params"].get("reason", "Aborted by LOGIC__abort node"), context)
    log.info(f"[Flows.Engine] 🛑 LOGIC__abort executed: {reason}")
    raise FlowAbortException(reason)


# ── Dispatch table ────────────────────────────────────────────────────────────
# Maps action name → handler function.
# Add new built-in nodes here; the runner will pick them up automatically.
from .temporal_handlers import (
    handle_timer as _handle_timer,
    handle_wait_until as _handle_wait_until,
    handle_time_window as _handle_time_window,
    handle_debounce as _handle_debounce,
)
from ..builtins.package_nodes import handle_ensure_package as _handle_ensure_package

LOGIC_HANDLERS: Dict[str, Callable] = {
    "CONTROL__start":        _handle_start,
    "TRIGGER__event_bus":    _handle_trigger,
    "TRIGGER__metric_watch": _handle_trigger,
    "TRIGGER__cron":         _handle_trigger,
    "TRIGGER__interval":     _handle_trigger,
    "TRIGGER__manual":       _handle_trigger,
    "PACKAGE__ensure":       _handle_ensure_package,
    "LOGIC__delay":        _handle_delay,
    "LOGIC__timer":        _handle_timer,
    "LOGIC__wait_until":   _handle_wait_until,
    "LOGIC__time_window":  _handle_time_window,
    "LOGIC__debounce":     _handle_debounce,
    "LOGIC__set_variable": _handle_set_variable,
    "LOGIC__template":     _handle_template,
    "LOGIC__merge":        _handle_merge,
    "LOGIC__if_else":      _handle_if_else,
    "LOGIC__switch":       _handle_switch,
    "LOGIC__loop":         _handle_loop,
    "LOGIC__and_gate":     _handle_and_gate,
    "LOGIC__or_gate":      _handle_or_gate,
    "LOGIC__http_request": _handle_http_request,
    "LOGIC__abort":        _handle_abort,
}
