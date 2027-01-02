"""
Hecos Flows — Graph Helpers (Topo Sort, Subgraph & Loop Resolution)
===================================================================
Pure DAG helper functions extracted from `runner.py`.
"""

import ast
from typing import Any, Dict, List, Set, Tuple

from .evaluator import render


def get_dep_ids(step: Dict[str, Any]) -> List[str]:
    """Extract normalized parent step IDs from a step's `depends_on` list."""
    deps: List[str] = []
    for dep in step.get("depends_on", []):
        if isinstance(dep, str):
            deps.append(dep)
        elif isinstance(dep, dict):
            deps.append(dep.get("node", ""))
    return deps


def normalize_branch(branch: str) -> str:
    """Normalize branch aliases (`else`/`false`/`default` → `false_branch`, `true` → `true_branch`)."""
    b = str(branch or "").strip()
    if b in ("else", "else_branch", "false", "default", "false_branch"):
        return "false_branch"
    if b in ("true", "true_branch"):
        return "true_branch"
    return b


def _topological_sort(steps: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """
    Sort pipeline steps by their depends_on relationships using DFS.
    Steps with no dependencies run first; dependent steps run after all parents.
    Raises ValueError on circular dependencies instead of hitting RecursionError.
    """
    step_map = {s["id"]: s for s in steps}
    visited: Set[str] = set()
    in_stack: Set[str] = set()
    order: List[Dict[str, Any]] = []

    def visit(step_id: str) -> None:
        if step_id in visited:
            return
        if step_id in in_stack:
            raise ValueError(f"Circular dependency detected involving step '{step_id}'.")
        step = step_map.get(step_id)
        if step is None:
            return
        in_stack.add(step_id)
        for dep in step.get("depends_on", []):
            dep_id = dep if isinstance(dep, str) else dep.get("node")
            if dep_id:
                visit(dep_id)
        in_stack.discard(step_id)
        visited.add(step_id)
        order.append(step)

    for step in steps:
        visit(step["id"])

    return order


def _filter_subgraph_from(pipeline: List[Dict[str, Any]], start_step_id: str) -> List[Dict[str, Any]]:
    """Keep only `start_step_id` and its downstream dependents, detaching upstream deps on root."""
    adj: Dict[str, List[str]] = {}
    for s in pipeline:
        sid = s.get("id")
        for dep in s.get("depends_on", []) or []:
            parent = dep if isinstance(dep, str) else dep.get("node")
            if parent and sid:
                adj.setdefault(parent, []).append(sid)
    reachable: Set[str] = set()
    stack = [start_step_id]
    while stack:
        cur = stack.pop()
        if cur in reachable:
            continue
        reachable.add(cur)
        for nxt in adj.get(cur, []):
            if nxt not in reachable:
                stack.append(nxt)
    out: List[Dict[str, Any]] = []
    for s in pipeline:
        sid = s.get("id")
        if sid not in reachable:
            continue
        s_copy = dict(s)
        if sid == start_step_id:
            s_copy["depends_on"] = []
        else:
            s_copy["depends_on"] = [
                d for d in (s.get("depends_on") or [])
                if (d if isinstance(d, str) else d.get("node")) in reachable
            ]
        out.append(s_copy)
    return out


def collect_loop_each_subgraph(
    loop_id: str,
    remaining: List[Dict[str, Any]],
) -> Tuple[Set[str], List[Dict[str, Any]]]:
    """Return `(each_ids, each_steps_sorted)` for a visual `LOGIC__loop` node's `each` branch."""
    each_roots = [
        s for s in remaining
        if any(
            isinstance(d, dict) and d.get("node") == loop_id and str(d.get("branch") or "") == "each"
            for d in (s.get("depends_on") or [])
        )
    ]
    if not each_roots:
        return set(), []

    each_ids: Set[str] = {r["id"] for r in each_roots}
    changed = True
    while changed:
        changed = False
        for s in remaining:
            sid_c = s["id"]
            if sid_c in each_ids:
                continue
            deps_c = s.get("depends_on") or []
            if any(
                isinstance(d, dict) and d.get("node") == loop_id and str(d.get("branch") or "") == "done"
                for d in deps_c
            ):
                continue
            if any((d if isinstance(d, str) else d.get("node")) in each_ids for d in deps_c):
                each_ids.add(sid_c)
                changed = True

    each_steps = [s for s in _topological_sort(remaining) if s["id"] in each_ids]
    return each_ids, each_steps


def resolve_loop_iterable(raw_over: Any, context: Dict[str, Any]) -> List[Any]:
    """Resolve a `LOGIC__loop` `over` expression into a Python list."""
    if isinstance(raw_over, (list, tuple)):
        return list(raw_over)
    rs = str(raw_over or "").strip()
    key = rs.replace("{{", "").replace("}}", "").strip()
    if key in context and isinstance(context[key], (list, tuple)):
        return list(context[key])
    rv = render(rs, context)
    if isinstance(rv, (list, tuple)):
        return list(rv)
    if isinstance(rv, str) and rv.strip().startswith("["):
        try:
            parsed = ast.literal_eval(rv)
            return list(parsed) if isinstance(parsed, (list, tuple)) else []
        except Exception:
            return []
    return [x.strip() for x in str(rv).split(",") if x.strip()] if str(rv).strip() else []
