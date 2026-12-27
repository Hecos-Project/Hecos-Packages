"""
hecos/modules/flows/core_logic/builtins/subflow_nodes.py
========================================================
Reusable Subflows ("Flow as a Node"):
Any saved flow with `reusable: true` (or a non-empty `interface` block) is
automatically registered in the Palette under the `SUBFLOWS` category as
`SUBFLOW__<flow_id>` with its declared `inputs` and `outputs`.
"""
from __future__ import annotations

from typing import Any, Callable, Dict, List


def _normalize_interface(flow_dict: Dict[str, Any]) -> Dict[str, List[Dict[str, Any]]]:
    raw = flow_dict.get("interface") if isinstance(flow_dict.get("interface"), dict) else {}
    inputs: List[Dict[str, Any]] = []
    for item in (raw.get("inputs") or []):
        if isinstance(item, str) and item.strip():
            inputs.append({"name": item.strip(), "type": "string", "default": ""})
        elif isinstance(item, dict) and str(item.get("name") or "").strip():
            inputs.append({
                "name": str(item["name"]).strip(),
                "type": str(item.get("type") or "string").strip(),
                "default": item.get("default", ""),
            })
    outputs: List[Dict[str, Any]] = []
    for item in (raw.get("outputs") or []):
        if isinstance(item, str) and item.strip():
            nm = item.strip()
            outputs.append({"name": nm, "from": nm})
        elif isinstance(item, dict) and str(item.get("name") or "").strip():
            nm = str(item["name"]).strip()
            outputs.append({
                "name": nm,
                "from": str(item.get("from") or nm).strip(),
            })
    return {"inputs": inputs, "outputs": outputs}


def is_reusable_flow(flow_dict: Dict[str, Any]) -> bool:
    if not isinstance(flow_dict, dict):
        return False
    if flow_dict.get("reusable") is True:
        return True
    iface = _normalize_interface(flow_dict)
    return bool(iface["inputs"] or iface["outputs"])


def register_subflow_actions() -> int:
    """Refresh all `SUBFLOW__*` entries in the global Flows registry."""
    from hecos.modules.flows.core_logic.registry import _REGISTRY, log
    from hecos.modules.flows.core_logic import storage

    # Drop stale SUBFLOW__ entries so deleted/unmarked flows disappear cleanly
    for k in [key for key in list(_REGISTRY.keys()) if key.startswith("SUBFLOW__")]:
        _REGISTRY.pop(k, None)

    count = 0
    try:
        summaries = storage.list_flows() or []
        for summary in summaries:
            fid = summary.get("id")
            if not fid:
                continue
            flow_data = storage.get_flow(fid)
            if not is_reusable_flow(flow_data):
                continue

            iface = _normalize_interface(flow_data)
            params: Dict[str, str] = {}
            for inp in iface["inputs"]:
                t_hint = inp["type"]
                d_val = inp.get("default", "")
                params[inp["name"]] = f"{t_hint}" + (f" (default: {d_val})" if d_val not in ("", None) else "")

            params["wait"] = "boolean (true=wait for result, false=background)"
            params["pass_context"] = "boolean (inherit parent variables)"

            in_names = ", ".join(i["name"] for i in iface["inputs"]) or "none"
            out_names = ", ".join(o["name"] for o in iface["outputs"]) or "last output"
            base_desc = str(flow_data.get("description") or "").strip()
            meta_desc = f"Subflow '{flow_data.get('name', fid)}' | inputs: {in_names} | outputs: {out_names}"
            full_desc = f"{meta_desc} — {base_desc}" if base_desc else meta_desc

            _REGISTRY[f"SUBFLOW__{fid}"] = {
                "name": f"SUBFLOW__{fid}",
                "description": full_desc,
                "params": params,
                "category": "SUBFLOWS",
                "icon": "🧩",
                "fn": None,  # Dispatched via runner -> execute_subflow_node
            }
            count += 1
        if count:
            log.info(f"[Flows.Subflows] Registered {count} reusable subflow node(s).")
    except Exception as exc:
        log.warning(f"[Flows.Subflows] Could not scan reusable flows: {exc}")
    return count


def execute_subflow_node(step: Dict[str, Any], context: Dict[str, Any], run_id: str, emit: Callable) -> Any:
    """Execute a `SUBFLOW__<flow_id>` node with mapped inputs and untruncated named outputs."""
    from hecos.modules.flows.core_logic.builtins.core_nodes import _flows_run_flow
    from hecos.modules.flows.core_logic.engine.evaluator import render_params

    action = str(step.get("action") or "")
    target_id = action.split("SUBFLOW__", 1)[1] if "SUBFLOW__" in action else ""
    raw_params = render_params(step.get("params") or {}, context)

    wait = str(raw_params.get("wait", True)).lower() not in ("false", "0", "no")
    pass_context = str(raw_params.get("pass_context", True)).lower() not in ("false", "0", "no")

    reserved = {"wait", "pass_context", "cascade_stop", "timeout_seconds", "on_timeout_continue", "continue_on_error"}
    input_vars = {k: v for k, v in raw_params.items() if k not in reserved and not k.startswith("_")}

    return _flows_run_flow(
        flow_id=target_id,
        wait=wait,
        pass_context=pass_context,
        cascade_stop=True,
        return_output=True,
        input_vars=input_vars,
        _run_id=run_id,
        _context=context,
        _is_subflow_node=True,
    )
