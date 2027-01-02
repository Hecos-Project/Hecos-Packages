from hecos.modules.flows.core_logic.registry import _REGISTRY, log, register_action
from typing import Any
import time

def _bootstrap_builtin_actions():
    """Register the core logic nodes that the engine handles natively."""

    builtin = [
        {
            "name": "LOGIC__merge",
            "description": "Explicit convergence node after IF/ELSE/SWITCH branches. join_mode='any' runs when at least one branch runs; 'all' requires every incoming branch.",
            "params": {
                "join_mode": "select:any|all (default: any)",
            },
            "category": "LOGIC",
            "icon": "🔗",
        },
        {
            "name": "LOGIC__if_else",
            "description": "Evaluates a list of Jinja2 logical expressions (branches). Executes the first branch that evaluates to True.",
            "params": {
                "branches": "list of strings (each a Jinja2 logical expression — use the visual Logic Builder)",
            },
            "category": "LOGIC",
            "icon": "🔀",
        },
        {
            "name": "LOGIC__switch",
            "description": "Routes execution to the branch whose key matches the evaluated expression value.",
            "params": {
                "expression": "string (Jinja2 expression that evaluates to a string key)",
                "branches":   "dict (key → action definition)",
                "default":    "dict (optional fallback action)",
            },
            "category": "LOGIC",
            "icon": "🔀",
        },
        {
            "name": "LOGIC__loop",
            "description": "Iterates over a list variable and executes the body action for each item.",
            "params": {
                "over":   "string (Jinja2 reference to a list variable, e.g. '{{ items }}')",
                "as_var": "string (loop variable name, e.g. 'item')",
                "body":   "dict (action + params executed on each iteration)",
            },
            "category": "LOGIC",
            "icon": "🔁",
        },
        {
            "name": "CONTROL__start",
            "description": "Explicit entry point for the flow. Flows containing this node will only execute nodes connected to it.",
            "params": {"priority": "integer"},
            "category": "LOGIC",
            "icon": "▶️",
        },
        {
            "name": "LOGIC__delay",
            "description": "Waits for the specified number of seconds before proceeding.",
            "params": {"seconds": "number"},
            "category": "LOGIC",
            "icon": "⏱️",
        },
        {
            "name": "LOGIC__timer",
            "description": "Countdown timer. 'wait' (default) pauses the flow until the countdown ends. Non-blocking modes ('restart'/'start') arm a background timer that fires target_flow_id and/or event_topic without blocking; 'cancel' stops an active named timer.",
            "params": {
                "timer_id":       "string (unique timer name, e.g. auto_off_office)",
                "seconds":        "number (countdown duration in seconds)",
                "mode":           "select:wait|restart|start|cancel (wait blocks flow; restart resets background timer; start ignores if active; cancel stops it)",
                "target_flow_id": "string (optional flow ID to trigger on expiry — background modes)",
                "event_topic":    "string (optional Event Bus topic to emit on expiry — background modes)",
            },
            "category": "LOGIC",
            "icon": "⏳",
        },
        {
            "name": "LOGIC__wait_until",
            "description": "Waits until an Event Bus topic arrives (with optional filter) or a clock time (HH:MM) is reached, bounded by timeout_seconds. Routes True on match, False on timeout.",
            "params": {
                "wait_type":       "select:event|time",
                "topic":           "string (Event Bus topic when wait_type=event)",
                "match_field":     "string (optional payload field filter, e.g. text or label)",
                "match_operator":  "select:contains|equals|not_contains|gte|lte",
                "match_value":     "string (optional CSV keywords or threshold)",
                "until_time":      "string (HH:MM when wait_type=time)",
                "timeout_seconds": "number (max seconds to wait, default 60)",
            },
            "category": "LOGIC",
            "icon": "🎯",
        },
        {
            "name": "LOGIC__time_window",
            "description": "Schedule gate checking if current time/weekday is inside a window (supports overnight windows like 22:00 to 07:00). Routes True if inside, False if outside.",
            "params": {
                "start_time": "string (HH:MM, e.g. 08:00)",
                "end_time":   "string (HH:MM, e.g. 22:00)",
                "days":       "string (optional CSV weekdays: mon,tue,wed,thu,fri,sat,sun)",
            },
            "category": "LOGIC",
            "icon": "🗓️",
        },
        {
            "name": "LOGIC__debounce",
            "description": "Anti-bounce / rate-limit gate. 'leading' allows first hit and suppresses bursts during window; 'trailing' waits for quiet period. Routes True when allowed, False when suppressed.",
            "params": {
                "key":            "string (optional dedup key; defaults to flow_id:step_id)",
                "window_seconds": "number (debounce or cooldown window in seconds)",
                "mode":           "select:leading|trailing",
            },
            "category": "LOGIC",
            "icon": "🛡️",
        },
        {
            "name": "LOGIC__set_variable",
            "description": "Sets or updates a flow-scoped variable. ⚠️ The 'name' field acts as the variable output name.",
            "params": {
                "name":  "string (Variable Name - REQUIRED, e.g. score)",
                "value": "any (Static value or Jinja2 expression, e.g. '{{ input_data }}')",
            },
            "category": "LOGIC",
            "icon": "📌",
        },
        {
            "name": "LOGIC__template",
            "description": "Renders a Jinja2 template string using flow variables and stores the result.",
            "params": {
                "template":  "string (Jinja2 template)",
                "output_as": "string (variable name to store result in)",
            },
            "category": "LOGIC",
            "icon": "📝",
        },

        {
            "name": "LOGIC__and_gate",
            "description": "Proceeds only if ALL listed conditions (Jinja2 boolean expressions) are True.",
            "params": {
                "conditions": "list[string] (Jinja2 boolean expressions)",
                "on_success": "dict (action to run if all conditions pass)",
                "on_fail":    "dict (optional action to run if any condition fails)",
            },
            "category": "LOGIC",
            "icon": "🔒",
        },
        {
            "name": "LOGIC__or_gate",
            "description": "Proceeds if AT LEAST ONE condition (Jinja2 boolean expression) is True.",
            "params": {
                "conditions": "list[string] (Jinja2 boolean expressions)",
                "on_success": "dict (action to run if any condition passes)",
                "on_fail":    "dict (optional action to run if all conditions fail)",
            },
            "category": "LOGIC",
            "icon": "🔓",
        },
        {
            "name": "LOGIC__http_request",
            "description": "Makes an HTTP request and stores the JSON response as a flow variable. Supports {{ secret.KEY }} for tokens.",
            "params": {
                "method":    "select:GET|POST|PUT|PATCH|DELETE",
                "url":       "string (target URL, supports Jinja2 & {{ secret.KEY }})",
                "headers":   "dict (optional headers)",
                "body":      "dict|string (optional request body for POST/PUT/PATCH)",
                "timeout":   "number (default 15 — request timeout in seconds)",
                "retries":   "integer (default 0 — retry count on network/5xx errors, max 5)",
                "output_as": "string (variable name to store parsed JSON response)",
            },
            "category": "LOGIC",
            "icon": "🌐",
        },
        {
            "name": "LOGIC__abort",
            "description": "Immediately aborts the current flow execution.",
            "params": {
                "reason": "string (optional reason to log)"
            },
            "category": "LOGIC",
            "icon": "🛑",
        },
        {
            "name": "TRIGGER__cron",
            "description": "Schedules the flow using a cron expression (e.g. '0 7 * * *' = daily at 07:00).",
            "params": {"expression": "string (cron expression)"},
            "category": "TRIGGER",
            "icon": "🕐",
        },
        {
            "name": "TRIGGER__interval",
            "description": "Runs the flow every N seconds/minutes/hours.",
            "params": {
                "every":  "integer",
                "unit":   "string (seconds | minutes | hours)",
            },
            "category": "TRIGGER",
            "icon": "🔄",
        },
        {
            "name": "TRIGGER__manual",
            "description": "Flow runs only when explicitly triggered by the user or the FLOWS__run_flow command.",
            "params": {},
            "category": "TRIGGER",
            "icon": "▶️",
        },
    ]

    for action in builtin:
        _REGISTRY[action["name"]] = {
            "name":        action["name"],
            "description": action["description"],
            "params":      action["params"],
            "category":    action["category"],
            "icon":        action["icon"],
            "fn":          None,   # handled natively by the engine
        }



def _flows_run_flow(flow_id: str, wait: bool = True, pass_context: bool = True,
                    cascade_stop: bool = True, return_output: bool = False,
                    input_vars: Any = None, **kwargs):
    try:
        from hecos.modules.flows.core_logic.storage import get_flow
        from hecos.modules.flows.core_logic.engine import run_flow, is_run_aborted, register_child_run, get_event_bus
        from hecos.modules.flows.core_logic.builtins.subflow_nodes import _normalize_interface
        import time
        import uuid

        target_flow = get_flow(flow_id)
        if not target_flow:
            msg = f"FLOWS__run_flow: Flow '{flow_id}' not found."
            log.error(msg)
            raise RuntimeError(msg)

        parent_ctx = kwargs.get("_context") if isinstance(kwargs.get("_context"), dict) else {}
        subflow_stack = list(parent_ctx.get("_subflow_stack") or [])
        if flow_id in subflow_stack or len(subflow_stack) >= 5:
            raise RuntimeError(f"Subflow recursion guard triggered for '{flow_id}' (stack={subflow_stack}).")

        iface = _normalize_interface(target_flow)
        merged_vars = dict(target_flow.get("variables") or {})

        # 1. Declared interface defaults
        for inp in iface["inputs"]:
            if inp["name"] not in merged_vars and inp.get("default") not in (None, ""):
                merged_vars[inp["name"]] = inp["default"]

        # 2. Inherit live parent flow variables when pass_context=True (FIXED!)
        if pass_context and parent_ctx:
            for k, v in parent_ctx.items():
                if not k.startswith("_"):
                    merged_vars[k] = v

        # 3. Apply explicit extra kwargs and input_vars overrides
        extra_vars = {k: v for k, v in kwargs.items() if not k.startswith("_")}
        merged_vars.update(extra_vars)
        if isinstance(input_vars, dict):
            merged_vars.update(input_vars)

        merged_vars["_subflow_stack"] = subflow_stack + [flow_id]
        target_flow = dict(target_flow)
        target_flow["variables"] = merged_vars

        sub_run_id = f"sub_{uuid.uuid4().hex[:8]}"
        parent_run_id = kwargs.get("_run_id")

        # Register the child so abort on the parent cascades to it
        if cascade_stop and parent_run_id:
            register_child_run(parent_run_id, sub_run_id)

        # ── Mirror sub-flow events to parent SSE channel ───────────────────────
        # Subscribe to the sub-flow's event queue and re-emit to parent with
        # an indentation prefix so the user sees sub-flow logs inline.
        _last_output = []  # mutable container to capture last step output

        if parent_run_id:
            bus = get_event_bus()
            sub_queue = bus.subscribe(sub_run_id)

            def _mirror_events():
                """Read sub-flow queue via index and forward events to parent channel."""
                import datetime
                idx = 0
                while True:
                    while idx < len(sub_queue):
                        ev = sub_queue[idx]
                        idx += 1
                        ev_type = ev.get("type", "")

                        # Capture last successful step output for return_output
                        if ev_type == "step_ok" and ev.get("output") is not None:
                            _last_output.clear()
                            _last_output.append(ev["output"])

                        # Forward to parent with sub-flow prefix
                        mirrored = dict(ev)
                        mirrored["_subflow"] = True
                        mirrored["_subflow_id"] = flow_id
                        mirrored["_subflow_name"] = target_flow.get("name", flow_id)
                        mirrored["_sub_run_id"] = sub_run_id

                        # Prefix text events so they appear indented in the log panel
                        if ev_type in ("step_start", "step_ok", "step_error", "step_skip", "step_skipped"):
                            sid = ev.get("step_id", "")
                            mirrored["step_id"] = f"  [{flow_id}] {sid}"

                        elif ev_type == "flow_start":
                            mirrored["type"] = "subflow_start"

                        elif ev_type in ("flow_done", "flow_aborted", "flow_error"):
                            # Translate to summary events on parent — keep going
                            pass

                        elif ev_type == "stream_end":
                            bus.emit(parent_run_id, mirrored)
                            return

                        bus.emit(parent_run_id, mirrored)

                    time.sleep(0.05)

        if wait:
            sub_out_ctx = {}
            if parent_run_id:
                import threading
                mirror_t = threading.Thread(target=_mirror_events, daemon=True)
                mirror_t.start()
                run_flow(target_flow, run_id=sub_run_id, out_context=sub_out_ctx)
                mirror_t.join(timeout=5)
            else:
                run_flow(target_flow, run_id=sub_run_id, out_context=sub_out_ctx)

            # Propagate subflow errors / aborts to parent step (respecting continue_on_error)
            sub_events = get_event_bus().subscribe(sub_run_id)
            for _ev in sub_events:
                if _ev.get("type") == "flow_error":
                    raise RuntimeError(f"Subflow '{flow_id}' failed: {_ev.get('error', 'unknown error')}")
                if _ev.get("type") == "flow_aborted" and parent_run_id and is_run_aborted(parent_run_id):
                    from hecos.modules.flows.core_logic.engine import FlowAbortException
                    raise FlowAbortException()

            if return_output:
                if iface["outputs"]:
                    return {out["name"]: sub_out_ctx.get(out["from"]) for out in iface["outputs"]}
                if "_last_step_output" in sub_out_ctx:
                    return sub_out_ctx["_last_step_output"]
                if _last_output:
                    return _last_output[0]
            return True
        else:
            # Run asynchronously in a daemon thread
            import threading
            if parent_run_id:
                def _run_and_mirror():
                    mirror_t = threading.Thread(target=_mirror_events, daemon=True)
                    mirror_t.start()
                    run_flow(target_flow, run_id=sub_run_id)
                    mirror_t.join(timeout=5)
                t = threading.Thread(target=_run_and_mirror, daemon=True)
            else:
                t = threading.Thread(target=run_flow, args=(target_flow, sub_run_id), daemon=True)
            t.start()
            return True

    except Exception as e:
        log.error(f"Cannot run flow {flow_id}: {e}")
        raise

_REGISTRY["FLOWS__run_flow"] = {
    "name": "FLOWS__run_flow",
    "description": "Executes another flow as a sub-flow. Sub-flow logs appear inline in the parent log. cascade_stop ensures stopping the parent also stops this sub-flow.",
    "params": {
        "flow_id":       "string (ID of the target flow to run — select from the dropdown)",
        "input_vars":    "dict (optional key/value inputs passed directly to the sub-flow)",
        "wait":          "boolean (true=wait for sub-flow to finish before proceeding, false=fire-and-forget)",
        "pass_context":  "boolean (true=pass current flow variables to the sub-flow)",
        "cascade_stop":  "boolean (true=stopping the parent also stops this sub-flow — default: true)",
        "return_output": "boolean (true=return declared outputs or the full last step output)",
    },
    "category": "FLOWS",
    "icon": "🔄",
    "fn": _flows_run_flow,
}


# ── Global Variables ───────────────────────────────────────────────────────────

@register_action(
    name="LOGIC__set_global",
    description="Sets a persistent global variable that survives flow restarts.",
    params={
        "key": "string (the variable name)",
        "value": "any (the value to store)"
    },
    category="LOGIC",
    icon="💾"
)
def _logic_set_global(key: str, value: Any, **kwargs):
    from hecos.modules.flows.core_logic.storage import set_global_variable
    if not key:
        return False
    return set_global_variable(key, value)


@register_action(
    name="LOGIC__get_global",
    description="Gets a persistent global variable.",
    params={
        "key": "string (the variable name)",
        "default": "any (value if not found)"
    },
    category="LOGIC",
    icon="📂"
)
def _logic_get_global(key: str, default: Any = None, **kwargs):
    from hecos.modules.flows.core_logic.storage import get_global_variable
    if not key:
        return default
    return get_global_variable(key, default)


# ── USER__ask_input (extracted to user_input_nodes.py) ────────────────────────
from .user_input_nodes import (  # noqa: E402, F401
    _ASK_INPUT_CHANNEL_ALIASES,
    _normalize_ask_input_channels,
    _user_ask_input,
    register_user_input_nodes,
)
