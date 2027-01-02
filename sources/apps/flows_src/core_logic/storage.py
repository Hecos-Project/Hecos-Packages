"""
Hecos Flows — Storage
=====================
CRUD operations for flow YAML files stored in workspace/flows/.
Each flow is a single .yaml file named after its flow ID (slug).
"""

import os
import re
import yaml
import datetime
import sqlite3
import json
from typing import Optional, Dict, List, Any

from hecos.core.logging import logger
class FlowLogger:
    def info(self, msg): logger.info("FLOWS", msg)
    def error(self, msg): logger.error("FLOWS", msg)
    def warning(self, msg): logger.debug("FLOWS", f"[WARN] {msg}")
    def debug(self, msg): logger.debug("FLOWS", msg)

log = FlowLogger()

# ── Locate workspace/flows directory ──────────────────────────────────────────

def _get_flows_dir() -> str:
    """Returns the absolute path to the configured Flows directory (default: workspace/flows/)."""
    try:
        from hecos.core.constants import HECOS_DIR
        root_dir = os.path.normpath(os.path.join(HECOS_DIR, ".."))
    except Exception:
        root_dir = os.getcwd()

    custom_dir = ""
    try:
        from hecos.app.config import ConfigManager
        custom_dir = str(ConfigManager().config.get("plugins", {}).get("FLOWS", {}).get("flows_dir") or "").strip()
    except Exception:
        pass

    if custom_dir:
        flows_dir = custom_dir if os.path.isabs(custom_dir) else os.path.normpath(os.path.join(root_dir, custom_dir))
    else:
        flows_dir = os.path.join(root_dir, "workspace", "flows")
    os.makedirs(flows_dir, exist_ok=True)
    return flows_dir


# ── SQLite Global Variables & Log Archive (extracted to storage_db.py) ────────
from .storage_db import make_db_helpers as _make_db_helpers

_db = _make_db_helpers(_get_flows_dir)
_get_globals_db_path = _db["_get_globals_db_path"]
_init_globals_db     = _db["_init_globals_db"]
set_global_variable  = _db["set_global_variable"]
get_global_variable  = _db["get_global_variable"]
_get_archive_db_path = _db["_get_archive_db_path"]
_init_archive_db     = _db["_init_archive_db"]
save_run_to_archive  = _db["save_run_to_archive"]
record_flow_open     = _db["record_flow_open"]
get_flow_stats_map   = _db["get_flow_stats_map"]
get_last_runs_map    = _db["get_last_runs_map"]
list_archived_runs   = _db["list_archived_runs"]
get_archived_run     = _db["get_archived_run"]


# ── Slug utilities ─────────────────────────────────────────────────────────────

def slugify(text: str) -> str:
    """Convert a display name to a safe file/ID slug."""
    text = text.lower().strip()
    text = re.sub(r"[^\w\s-]", "", text)
    text = re.sub(r"[\s_-]+", "_", text)
    return text[:64]


def _path_for(flow_id: str) -> str:
    return os.path.join(_get_flows_dir(), f"{flow_id}.yaml")


# ── CRUD ───────────────────────────────────────────────────────────────────────

def _get_pack_flows_map() -> Dict[str, Any]:
    merged: Dict[str, Any] = {}
    # Tier 1: Core built-in Proactive Companion events (virtual, zero disk clutter)
    try:
        from hecos.core.flows_packs.builtin_companion import load_core_companion_flows_map
        merged.update(load_core_companion_flows_map())
    except Exception:
        pass
    # Tier 2: Installed HPM Flow Packs (override Tier 1 on ID collision)
    try:
        from hecos.core.flows_packs.loader import load_flow_pack_flows_map
        merged.update(load_flow_pack_flows_map())
    except Exception:
        pass
    return merged


def _summarize_flow_dict(
    flow_id: str,
    data: Dict[str, Any],
    pack_meta: Optional[Dict[str, Any]] = None,
    is_overridden: bool = False,
    last_run_override: Optional[str] = None,
    stats: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    default_group = (pack_meta.get("pack_name") if pack_meta else None) or "General"
    is_core = bool(pack_meta and pack_meta.get("is_core_builtin"))
    comp = data.get("companion") if isinstance(data.get("companion"), dict) else {}
    topic = str((pack_meta.get("topic") if pack_meta else "") or comp.get("topic") or "").strip()
    trig = data.get("trigger") if isinstance(data.get("trigger"), dict) else {}
    trigs_list = data.get("triggers") if isinstance(data.get("triggers"), list) else []
    summary: Dict[str, Any] = {
        "id":           data.get("id", flow_id),
        "name":         data.get("name", flow_id),
        "description":  data.get("description", ""),
        "enabled":      data.get("enabled", True),
        "trigger_type": trig.get("type", "manual"),
        "trigger_expr": trig.get("expression", ""),
        "trigger_topic": str(trig.get("topic") or trig.get("source_topic") or ""),
        "trigger_count": len(trigs_list) if trigs_list else (1 if trig.get("type", "manual") != "manual" else 0),
        "execution_mode": str(data.get("execution_mode") or "single").lower(),
        "step_count":   len(data.get("pipeline", [])),
        "version":      data.get("version", 1),
        "last_run":     last_run_override or (stats.get("last_run") if stats else None) or data.get("_meta", {}).get("last_run", None),
        "last_opened":  stats.get("last_opened") if stats else None,
        "open_count":   int(stats.get("open_count") or 0) if stats else 0,
        "run_count":    int(stats.get("run_count") or 0) if stats else 0,
        "created_at":   data.get("_meta", {}).get("created_at", None),
        "updated_at":   data.get("_meta", {}).get("updated_at", None),
        "tags":         data.get("tags", []),
        "group":        data.get("group") or default_group,
        "topic":        topic,
        "managed_by":   str(comp.get("managed_by") or ""),
        "cooldown_sec": int(trig.get("cooldown_sec") or comp.get("cooldown_sec") or 0),
        "is_pack_flow": bool(pack_meta),
        "is_core_builtin": is_core,
        "is_overridden_pack": bool(pack_meta and is_overridden),
    }
    if pack_meta:
        summary["source_pack_id"] = pack_meta.get("pack_id", "")
        summary["source_pack_name"] = pack_meta.get("pack_name", "")
        summary["source_pack_version"] = pack_meta.get("pack_version", "")
    return summary


def list_flows() -> List[Dict[str, Any]]:
    """
    Returns a summary list of all flows, merging:
      1. Active HPM Flow Packs (`hpm/flow_packs/<id>/flows/*.yaml` & plugins with `flows/`)
      2. Local user flows & overrides (`workspace/flows/*.yaml`, always wins on ID collision)
    `last_run`, `last_opened`, `open_count`, and `run_count` are read from `flows_archive.db` so stats never dirty flow YAML files.
    """
    flows_dir = _get_flows_dir()
    pack_map = _get_pack_flows_map()
    stats_map = get_flow_stats_map()
    by_id: Dict[str, Dict[str, Any]] = {}

    # 1. Start with installed Flow Pack entries (immutable defaults)
    for fid, (pdata, _raw_yaml, pmeta) in pack_map.items():
        st = stats_map.get(fid)
        by_id[fid] = _summarize_flow_dict(fid, pdata, pack_meta=pmeta, is_overridden=False, last_run_override=st.get("last_run") if st else None, stats=st)

    # 2. Overlay local workspace/flows/*.yaml (user flows & overrides)
    for fname in sorted(os.listdir(flows_dir)):
        if not fname.endswith(".yaml"):
            continue
        flow_id = fname[:-5]
        try:
            data = _load_yaml_file(os.path.join(flows_dir, fname))
            real_id = str(data.get("id") or flow_id)
            p_entry = pack_map.get(real_id) or pack_map.get(flow_id)
            pmeta = p_entry[2] if p_entry else None
            st = stats_map.get(real_id)
            by_id[real_id] = _summarize_flow_dict(real_id, data, pack_meta=pmeta, is_overridden=bool(pmeta), last_run_override=st.get("last_run") if st else None, stats=st)
        except Exception as e:
            log.warning(f"[Flows.Storage] Could not read {fname}: {e}")

    return [by_id[k] for k in sorted(by_id.keys())]


def get_flow(flow_id: str) -> Optional[Dict[str, Any]]:
    """Load a single flow by ID (local override first, then installed Flow Packs)."""
    path = _path_for(flow_id)
    if os.path.exists(path):
        return _load_yaml_file(path)
    p_entry = _get_pack_flows_map().get(flow_id)
    if p_entry:
        return dict(p_entry[0])
    return None


def get_flow_yaml(flow_id: str) -> Optional[str]:
    """Return raw YAML string for a flow (local override first, then installed Flow Packs)."""
    path = _path_for(flow_id)
    if os.path.exists(path):
        with open(path, "r", encoding="utf-8") as f:
            return f.read()
    p_entry = _get_pack_flows_map().get(flow_id)
    if p_entry:
        return p_entry[1]
    return None


def save_flow(flow_data: Dict[str, Any], raw_yaml: Optional[str] = None) -> str:
    """
    Save a flow to disk. Accepts either a dict (will be serialized) or a raw YAML string.
    Returns the flow_id.
    """
    if not flow_data.get("id"):
        name = flow_data.get("name", "unnamed_flow")
        flow_data["id"] = slugify(name)

    flow_id = flow_data["id"]
    path = _path_for(flow_id)

    # Update metadata
    now = datetime.datetime.now().isoformat()
    meta = flow_data.get("_meta", {})
    if not meta.get("created_at"):
        meta["created_at"] = now
    meta["updated_at"] = now
    flow_data["_meta"] = meta

    if raw_yaml:
        # Parse the YAML, inject only _meta (never touch pipeline), then re-serialize.
        # IMPORTANT: Do NOT call validate_flow here — it mutates depends_on in-place
        # which would corrupt the pipeline and cause nodes to disappear on disk.
        try:
            parsed = yaml.safe_load(raw_yaml)
            if isinstance(parsed, dict):
                _normalize_branch_aliases(parsed)
                _sync_trigger_node_to_header(parsed)
                parsed["_meta"] = meta
                parsed["id"] = flow_id
                with open(path, "w", encoding="utf-8") as f:
                    yaml.dump(parsed, f, allow_unicode=True, sort_keys=False, default_flow_style=False)
            else:
                with open(path, "w", encoding="utf-8") as f:
                    f.write(raw_yaml)
        except Exception:
            # If YAML parsing fails, write the raw string as-is
            with open(path, "w", encoding="utf-8") as f:
                f.write(raw_yaml)
    else:
        _normalize_branch_aliases(flow_data)
        _sync_trigger_node_to_header(flow_data)
        with open(path, "w", encoding="utf-8") as f:
            yaml.dump(flow_data, f, allow_unicode=True, sort_keys=False, default_flow_style=False)

    log.debug(f"[Flows.Storage] Saved flow: {flow_id}")
    return flow_id


def delete_flow(flow_id: str) -> bool:
    """Delete a flow file and detach its synced Companion rule (if any). Returns True on success."""
    path = _path_for(flow_id)
    if os.path.exists(path):
        old_topic = ""
        try:
            with open(path, "r", encoding="utf-8") as fh:
                raw = yaml.safe_load(fh) or {}
            if isinstance(raw, dict):
                comp = raw.get("companion") or {}
                if isinstance(comp, dict):
                    old_topic = str(comp.get("topic") or "").strip()
        except Exception:
            pass
        os.remove(path)
        log.info(f"[Flows.Storage] Deleted flow: {flow_id}")
        try:
            from hecos.core.proactive.flows_bridge import unsync_flow_from_companion
            unsync_flow_from_companion(flow_id, old_topic)
        except Exception as exc:
            log.warning(f"[Flows.Storage] Could not unsync '{flow_id}' from Companion: {exc}")
        return True
    return False


def has_local_override(flow_id: str) -> bool:
    """Return True if a flow exists as a local YAML file in workspace/flows/."""
    return os.path.exists(_path_for(flow_id))


def update_flow_field(flow_id: str, field: str, value: Any) -> bool:
    """Update a single top-level field (e.g. enabled, _meta.last_run)."""
    data = get_flow(flow_id)
    if data is None:
        return False
    if "." in field:
        parts = field.split(".", 1)
        sub = data.setdefault(parts[0], {})
        sub[parts[1]] = value
    else:
        data[field] = value
    save_flow(data)
    return True


# ── Internal helpers ────────────────────────────────────────────────────────────

def _find_upstream_start_node(step_id: str, step_map: Dict[str, Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Trace `depends_on` upward to locate the governing CONTROL__start node (Opzione A)."""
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
            return st
        for dep in (st.get("depends_on") or []):
            pid = dep if isinstance(dep, str) else (dep.get("node") if isinstance(dep, dict) else None)
            if pid and pid not in visited:
                stack.append(pid)
    return None


def extract_flow_triggers(data: Any) -> List[Dict[str, Any]]:
    """
    Return the normalized list of trigger definitions for a flow (supports both
    multi-trigger `triggers: []` and legacy single `trigger: {}`).
    """
    if not isinstance(data, dict):
        return []
    trigs = data.get("triggers")
    if isinstance(trigs, list) and trigs:
        return [dict(t) for t in trigs if isinstance(t, dict)]
    trig = data.get("trigger")
    if isinstance(trig, dict) and trig:
        return [dict(trig)]
    return []


def _sync_trigger_node_to_header(data: Any) -> Any:
    """
    Keep top-level `triggers:` (multi-trigger) and `trigger:` (legacy primary)
    synchronized with ALL `TRIGGER__*` nodes placed on the canvas.

    Under Opzione A:
      - Each `TRIGGER__*` inherits `start_id`, `priority`, and `disabled` state
        from its upstream `CONTROL__start` node (if present).
      - Disabling either `CONTROL__start` or `TRIGGER__*` sets `enabled: false`
        on that specific trigger entry without affecting other triggers.
    """
    if not isinstance(data, dict):
        return data
    pipeline = data.get("pipeline")
    if not isinstance(pipeline, list):
        return data

    step_map = {
        str(s.get("id")): s
        for s in pipeline
        if isinstance(s, dict) and s.get("id")
    }
    prev_trig = data.get("trigger") if isinstance(data.get("trigger"), dict) else {}
    collected: List[Dict[str, Any]] = []

    for step in pipeline:
        if not isinstance(step, dict):
            continue
        act = str(step.get("action") or "")
        if not act.startswith("TRIGGER__"):
            continue
        sid = str(step.get("id") or "")
        params = step.get("params") if isinstance(step.get("params"), dict) else {}

        start_node = _find_upstream_start_node(sid, step_map)
        start_id = str(start_node.get("id")) if start_node else ""
        try:
            priority = int((start_node.get("params") or {}).get("priority", 0)) if start_node else 0
        except Exception:
            priority = 0

        is_disabled = bool(step.get("disabled", False))
        if start_node and start_node.get("disabled", False):
            is_disabled = True
        if not start_node:
            # Opzione A: floating TRIGGER__* without upstream CONTROL__start is disarmed
            is_disabled = True

        trig: Optional[Dict[str, Any]] = None
        if act == "TRIGGER__cron" and params.get("expression"):
            trig = {"type": "cron", "expression": str(params["expression"]).strip()}
        elif act == "TRIGGER__interval" and params.get("every") not in (None, ""):
            trig = {
                "type": "interval",
                "every": int(float(params["every"])),
                "unit": str(params.get("unit") or "minutes").strip().lower(),
            }
        elif act == "TRIGGER__event_bus" and params.get("topic"):
            trig = {"type": "event", "topic": str(params["topic"]).strip()}
            if params.get("match_field") and params.get("match_value") not in (None, ""):
                trig["match_field"] = str(params["match_field"]).strip()
                trig["match_operator"] = str(params.get("match_operator") or "contains").strip().lower()
                trig["match_value"] = str(params["match_value"]).strip()
            if params.get("cooldown_sec") not in (None, ""):
                trig["cooldown_sec"] = int(float(params["cooldown_sec"]))
        elif act == "TRIGGER__metric_watch" and params.get("metric"):
            trig = {"type": "metric_watch", **{k: v for k, v in params.items() if v not in (None, "")}}
        elif act == "TRIGGER__manual":
            trig = {"type": "manual"}

        if trig is not None:
            for keep_k in ("cooldown_sec", "one_shot"):
                if keep_k not in trig and keep_k in prev_trig and prev_trig[keep_k] is not None:
                    trig[keep_k] = prev_trig[keep_k]
            trig["id"] = sid
            if start_id:
                trig["start_id"] = start_id
            trig["priority"] = priority
            trig["enabled"] = not is_disabled
            collected.append(trig)

    if collected:
        collected.sort(key=lambda t: int(t.get("priority", 0)))
        data["triggers"] = collected
        # Keep legacy `trigger:` synced to first enabled trigger (or first overall)
        primary = next((t for t in collected if t.get("enabled", True)), collected[0])
        legacy = {k: v for k, v in primary.items() if k not in ("id", "start_id", "priority", "enabled")}
        data["trigger"] = legacy
    return data


def _normalize_branch_aliases(data: Any) -> Any:
    """Normalize branch aliases (e.g. 'else'/'else_branch' -> 'false_branch') without altering pipeline structure."""
    if not isinstance(data, dict):
        return data
    pipeline = data.get("pipeline")
    if not isinstance(pipeline, list):
        return data
    for step in pipeline:
        if not isinstance(step, dict):
            continue
        deps = step.get("depends_on")
        if not isinstance(deps, list):
            continue
        for dep in deps:
            if isinstance(dep, dict) and isinstance(dep.get("branch"), str):
                b = dep["branch"].strip()
                if b in ("else", "else_branch", "false"):
                    dep["branch"] = "false_branch"
                elif b == "true":
                    dep["branch"] = "true_branch"
    return data


def _load_yaml_file(path: str) -> Dict[str, Any]:
    with open(path, "r", encoding="utf-8") as f:
        loader = getattr(yaml, 'CSafeLoader', yaml.SafeLoader)
        data = yaml.load(f, Loader=loader) or {}
    return _normalize_branch_aliases(data)
