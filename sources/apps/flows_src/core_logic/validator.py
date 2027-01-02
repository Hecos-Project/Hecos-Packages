"""
Hecos Flows — Schema Validator
================================
Validates a flow dict against the expected YAML schema:
  - Top-level required fields & ID slug check
  - Single `trigger:` and multi-trigger `triggers: []` validation
  - Pipeline step uniqueness & required fields
  - Dependency cycle detection (DFS 3-color check)
  - Orphan `TRIGGER__*` check (Opzione A: triggers must descend from CONTROL__start)
  - Dangling dependency reporting (never mutates caller dict)
"""

from typing import Any, Dict, List, Optional, Tuple

from hecos.core.logging import logger


class FlowLogger:
    def info(self, msg): logger.info("FLOWS", msg)
    def error(self, msg): logger.error("FLOWS", msg)
    def warning(self, msg): logger.debug("FLOWS", f"[WARN] {msg}")
    def debug(self, msg): logger.debug("FLOWS", msg)


log = FlowLogger()


# ── Schema definition ──────────────────────────────────────────────────────────

VALID_TRIGGER_TYPES = {"cron", "interval", "manual", "event", "metric_watch"}
VALID_EXECUTION_MODES = {"single", "restart", "queued", "parallel"}
VALID_LOGIC_NODES = {
    "LOGIC__if_else", "LOGIC__switch", "LOGIC__loop",
    "LOGIC__delay", "LOGIC__timer", "LOGIC__wait_until",
    "LOGIC__time_window", "LOGIC__debounce", "LOGIC__merge",
    "LOGIC__set_variable", "LOGIC__template",
    "LOGIC__and_gate", "LOGIC__or_gate", "LOGIC__http_request",
    "LOGIC__abort", "LOGIC__set_global", "LOGIC__get_global",
}

REQUIRED_TOP_LEVEL = {"id", "name", "pipeline"}
REQUIRED_STEP_FIELDS = {"id", "action"}


def _validate_single_trigger(trigger: Any, errors: List[str], prefix: str = "Trigger") -> None:
    if not isinstance(trigger, dict):
        errors.append(f"{prefix} must be a mapping (dict).")
        return
    t_type = trigger.get("type", "manual")
    if t_type not in VALID_TRIGGER_TYPES:
        errors.append(f"{prefix}: Invalid trigger type '{t_type}'. Valid: {sorted(VALID_TRIGGER_TYPES)}")
        return

    if t_type == "cron":
        expr = trigger.get("expression", "")
        if not expr:
            errors.append(f"{prefix}: Trigger type 'cron' requires an 'expression' field.")
        else:
            _validate_cron_expr(str(expr), errors, prefix=prefix)

    if t_type == "interval":
        if "every" not in trigger:
            errors.append(f"{prefix}: Trigger type 'interval' requires an 'every' field.")
        unit = trigger.get("unit", "seconds")
        if unit not in {"seconds", "minutes", "hours"}:
            errors.append(f"{prefix}: Trigger 'unit' must be seconds|minutes|hours. Got: '{unit}'")

    if t_type == "event" and not str(trigger.get("topic") or trigger.get("source_topic") or "").strip():
        errors.append(f"{prefix}: Trigger type 'event' requires a 'topic' field.")

    if t_type == "metric_watch" and not str(trigger.get("metric") or "").strip():
        errors.append(f"{prefix}: Trigger type 'metric_watch' requires a 'metric' field.")


def _dep_node_id(dep: Any) -> Optional[str]:
    if isinstance(dep, str):
        return dep
    if isinstance(dep, dict):
        return dep.get("node")
    return None


def _detect_cycles(pipeline: List[Dict[str, Any]], errors: List[str]) -> None:
    """Detect circular `depends_on` references using 3-color DFS."""
    deps_map: Dict[str, List[str]] = {}
    for step in pipeline:
        if not isinstance(step, dict):
            continue
        sid = step.get("id")
        if not sid:
            continue
        d_list = []
        for dep in (step.get("depends_on") or []):
            pid = _dep_node_id(dep)
            if pid:
                d_list.append(pid)
        deps_map[sid] = d_list

    # 0 = unvisited, 1 = visiting (on stack), 2 = done
    state: Dict[str, int] = {}
    reported = set()

    def dfs(node: str, path: List[str]) -> None:
        state[node] = 1
        for parent in deps_map.get(node, []):
            if parent not in deps_map:
                continue
            p_state = state.get(parent, 0)
            if p_state == 1:
                cycle_slice = path[path.index(parent):] + [parent] if parent in path else [parent, node, parent]
                sig = tuple(sorted(set(cycle_slice)))
                if sig not in reported:
                    reported.add(sig)
                    errors.append(f"Circular dependency detected: {' -> '.join(cycle_slice)}")
            elif p_state == 0:
                dfs(parent, path + [parent])
        state[node] = 2

    for sid in deps_map:
        if state.get(sid, 0) == 0:
            dfs(sid, [sid])


def _has_upstream_start(step_id: str, step_map: Dict[str, Dict[str, Any]]) -> bool:
    """Return True if `step_id` reaches any CONTROL__start node following `depends_on` upward."""
    visited = set()
    stack = [step_id]
    while stack:
        cur = stack.pop()
        if cur in visited:
            continue
        visited.add(cur)
        st = step_map.get(cur)
        if not st:
            continue
        if st.get("action") == "CONTROL__start":
            return True
        for dep in (st.get("depends_on") or []):
            pid = _dep_node_id(dep)
            if pid and pid not in visited:
                stack.append(pid)
    return False


def validate_flow(flow_data: Dict[str, Any]) -> Tuple[bool, List[str]]:
    """
    Validate a flow data dict without mutating it.

    Returns:
        (is_valid: bool, errors: List[str])
    """
    errors: List[str] = []

    # Top-level required fields
    for field in REQUIRED_TOP_LEVEL:
        if not flow_data.get(field):
            errors.append(f"Missing required field: '{field}'")

    # ID must be a valid slug
    flow_id = str(flow_data.get("id", "") or "")
    if flow_id and not flow_id.replace("_", "").replace("-", "").isalnum():
        errors.append(f"Field 'id' must be alphanumeric with underscores/hyphens only. Got: '{flow_id}'")

    # Execution concurrency mode validation (optional)
    exec_mode = flow_data.get("execution_mode")
    if exec_mode is not None and str(exec_mode).strip() != "":
        if str(exec_mode).strip().lower() not in VALID_EXECUTION_MODES:
            errors.append(
                f"Invalid execution_mode '{exec_mode}'. Valid: {sorted(VALID_EXECUTION_MODES)}"
            )

    # Single trigger validation
    if "trigger" in flow_data and flow_data.get("trigger") is not None:
        _validate_single_trigger(flow_data.get("trigger"), errors, prefix="Trigger")

    # Multi-trigger validation
    if "triggers" in flow_data and flow_data.get("triggers") is not None:
        trigs = flow_data.get("triggers")
        if not isinstance(trigs, list):
            errors.append("Field 'triggers' must be a list of trigger mappings.")
        else:
            for idx, trig in enumerate(trigs):
                _validate_single_trigger(trig, errors, prefix=f"triggers[{idx}]")

    # Pipeline validation
    pipeline = flow_data.get("pipeline", [])
    if not isinstance(pipeline, list):
        errors.append("Field 'pipeline' must be a list of step objects.")
    else:
        if len(pipeline) == 0:
            errors.append("Pipeline must have at least one step.")

        all_ids = {s.get("id") for s in pipeline if isinstance(s, dict) and s.get("id")}
        step_map = {s["id"]: s for s in pipeline if isinstance(s, dict) and s.get("id")}
        seen_ids = set()
        for i, step in enumerate(pipeline):
            if not isinstance(step, dict):
                errors.append(f"Step[{i}] must be a mapping (dict).")
                continue
            prefix = f"Step[{i}] (id={step.get('id', '?')})"

            for field in REQUIRED_STEP_FIELDS:
                if not step.get(field):
                    errors.append(f"{prefix}: Missing required field '{field}'")

            step_id = step.get("id", "")
            if step_id in seen_ids:
                errors.append(f"{prefix}: Duplicate step ID '{step_id}'")
            seen_ids.add(step_id)

            depends = step.get("depends_on", [])
            if isinstance(depends, list):
                for dep in depends:
                    dep_id = _dep_node_id(dep)
                    if dep_id == step_id and step_id:
                        errors.append(f"{prefix}: Self-dependency detected on '{step_id}'.")
                    elif dep_id and dep_id not in all_ids:
                        log.warning(f"{prefix}: 'depends_on' references unknown step ID '{dep_id}'.")

        # Cycle detection
        _detect_cycles(pipeline, errors)

        # Opzione A advisory check: warn when a TRIGGER__* node has no upstream CONTROL__start
        for step in pipeline:
            if not isinstance(step, dict):
                continue
            act = str(step.get("action") or "")
            sid = str(step.get("id") or "")
            if act.startswith("TRIGGER__") and sid and not _has_upstream_start(sid, step_map):
                log.warning(
                    f"[Flows.Validator] Trigger node '{sid}' ({act}) has no upstream CONTROL__start "
                    "— connect a CONTROL__start node before it so it can execute."
                )

    is_valid = len(errors) == 0
    if not is_valid:
        log.warning(f"[Flows.Validator] Flow '{flow_id}' has {len(errors)} validation error(s).")
        for err in errors:
            log.warning(f"  - {err}")
    return is_valid, errors


def _validate_cron_expr(expr: str, errors: List[str], prefix: str = "Trigger") -> None:
    """Basic 5-field cron validation (minute hour dom month dow)."""
    parts = expr.strip().split()
    if len(parts) != 5:
        errors.append(
            f"{prefix}: Cron expression must have 5 fields (min hour dom month dow). Got: '{expr}'"
        )


def validate_yaml_string(yaml_text: str) -> Tuple[bool, List[str], Optional[Dict]]:
    """
    Parse and validate a raw YAML string.

    Returns:
        (is_valid, errors, parsed_dict_or_None)
    """
    errors: List[str] = []
    try:
        import yaml
        data = yaml.safe_load(yaml_text)
    except Exception as e:
        return False, [f"YAML parse error: {e}"], None

    if not isinstance(data, dict):
        return False, ["YAML root must be a mapping (dict)."], None

    is_valid, schema_errors = validate_flow(data)
    errors.extend(schema_errors)
    return is_valid, errors, data
