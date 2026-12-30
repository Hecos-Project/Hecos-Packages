"""
Hecos Flows — Custom Macro-Folders Store
========================================
Persists user-defined folder groupings in `workspace/flows/_folders.json`
without mutating read-only Flow Pack YAML files.
Supports grouping both whole group categories and individual flow IDs.
"""

from __future__ import annotations

import datetime
import json
import os
import threading
import uuid
from typing import Any, Dict, List, Optional

from hecos.modules.flows.core_logic.storage import _get_flows_dir, log

_LOCK = threading.Lock()
_DEFAULT_ICON = "fa-folder-open"


def _folders_file_path() -> str:
    return os.path.join(_get_flows_dir(), "_folders.json")


def _clean_str_list(values: Optional[List[Any]]) -> List[str]:
    if not values:
        return []
    out: List[str] = []
    seen = set()
    for v in values:
        s = str(v or "").strip()
        if s and s not in seen:
            seen.add(s)
            out.append(s)
    return out


def _normalize_state(raw: Any) -> Dict[str, Any]:
    if not isinstance(raw, dict):
        return {"version": 1, "folders": []}
    folders_out: List[Dict[str, Any]] = []
    seen_ids = set()
    for item in raw.get("folders") or []:
        if not isinstance(item, dict):
            continue
        fid = str(item.get("id") or "").strip()
        name = str(item.get("name") or "").strip()
        if not fid or not name or fid in seen_ids:
            continue
        seen_ids.add(fid)
        folders_out.append({
            "id": fid,
            "name": name[:80],
            "icon": str(item.get("icon") or _DEFAULT_ICON).strip() or _DEFAULT_ICON,
            "groups": _clean_str_list(item.get("groups")),
            "flows": _clean_str_list(item.get("flows")),
            "created_at": str(item.get("created_at") or ""),
        })
    return {"version": 1, "folders": folders_out}


def load_folders() -> Dict[str, Any]:
    """Load the persisted custom folders structure (never fails)."""
    with _LOCK:
        path = _folders_file_path()
        if not os.path.exists(path):
            return {"version": 1, "folders": []}
        try:
            with open(path, "r", encoding="utf-8") as fh:
                return _normalize_state(json.load(fh))
        except Exception as exc:
            log.warning(f"[Flows.Folders] Could not read {path}: {exc}")
            return {"version": 1, "folders": []}


def _save_unlocked(state: Dict[str, Any]) -> Dict[str, Any]:
    norm = _normalize_state(state)
    path = _folders_file_path()
    tmp_path = path + ".tmp"
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(tmp_path, "w", encoding="utf-8") as fh:
        json.dump(norm, fh, indent=2, ensure_ascii=False)
    os.replace(tmp_path, path)
    return norm


def _strip_members_from_all(state: Dict[str, Any], groups: List[str], flows: List[str]) -> None:
    g_set = set(groups)
    f_set = set(flows)
    for folder in state.get("folders", []):
        if g_set:
            folder["groups"] = [g for g in folder.get("groups", []) if g not in g_set]
        if f_set:
            folder["flows"] = [f for f in folder.get("flows", []) if f not in f_set]


def create_folder(
    name: str,
    groups: Optional[List[str]] = None,
    flows: Optional[List[str]] = None,
    icon: str = _DEFAULT_ICON,
) -> Dict[str, Any]:
    clean_name = str(name or "").strip()[:80]
    if not clean_name:
        raise ValueError("Folder name cannot be empty.")
    g_list = _clean_str_list(groups)
    f_list = _clean_str_list(flows)
    clean_icon = str(icon or _DEFAULT_ICON).strip() or _DEFAULT_ICON

    with _LOCK:
        path = _folders_file_path()
        state = {"version": 1, "folders": []}
        if os.path.exists(path):
            try:
                with open(path, "r", encoding="utf-8") as fh:
                    state = _normalize_state(json.load(fh))
            except Exception:
                state = {"version": 1, "folders": []}

        # Avoid duplicate items across custom folders
        _strip_members_from_all(state, g_list, f_list)

        new_folder = {
            "id": "fld_" + uuid.uuid4().hex[:8],
            "name": clean_name,
            "icon": clean_icon,
            "groups": g_list,
            "flows": f_list,
            "created_at": datetime.datetime.now().isoformat(),
        }
        state["folders"].append(new_folder)
        saved = _save_unlocked(state)
        return {"folder": new_folder, "state": saved}


def rename_folder(folder_id: str, name: str, icon: Optional[str] = None) -> Dict[str, Any]:
    clean_name = str(name or "").strip()[:80]
    if not clean_name:
        raise ValueError("Folder name cannot be empty.")
    with _LOCK:
        path = _folders_file_path()
        if not os.path.exists(path):
            raise KeyError(f"Folder '{folder_id}' not found.")
        with open(path, "r", encoding="utf-8") as fh:
            state = _normalize_state(json.load(fh))

        target = next((f for f in state["folders"] if f["id"] == folder_id), None)
        if not target:
            raise KeyError(f"Folder '{folder_id}' not found.")
        target["name"] = clean_name
        if icon is not None and str(icon).strip():
            target["icon"] = str(icon).strip()
        saved = _save_unlocked(state)
        return {"folder": target, "state": saved}


def assign_to_folder(
    folder_id: str,
    groups: Optional[List[str]] = None,
    flows: Optional[List[str]] = None,
) -> Dict[str, Any]:
    g_list = _clean_str_list(groups)
    f_list = _clean_str_list(flows)
    with _LOCK:
        path = _folders_file_path()
        if not os.path.exists(path):
            raise KeyError(f"Folder '{folder_id}' not found.")
        with open(path, "r", encoding="utf-8") as fh:
            state = _normalize_state(json.load(fh))

        target = next((f for f in state["folders"] if f["id"] == folder_id), None)
        if not target:
            raise KeyError(f"Folder '{folder_id}' not found.")

        _strip_members_from_all(state, g_list, f_list)
        target["groups"] = _clean_str_list(target.get("groups", []) + g_list)
        target["flows"] = _clean_str_list(target.get("flows", []) + f_list)
        saved = _save_unlocked(state)
        return {"folder": target, "state": saved}


def remove_from_folders(
    groups: Optional[List[str]] = None,
    flows: Optional[List[str]] = None,
) -> Dict[str, Any]:
    g_list = _clean_str_list(groups)
    f_list = _clean_str_list(flows)
    with _LOCK:
        path = _folders_file_path()
        if not os.path.exists(path):
            return {"state": {"version": 1, "folders": []}}
        with open(path, "r", encoding="utf-8") as fh:
            state = _normalize_state(json.load(fh))
        _strip_members_from_all(state, g_list, f_list)
        saved = _save_unlocked(state)
        return {"state": saved}


def delete_folder(folder_id: str) -> Dict[str, Any]:
    """Dissolve a custom folder container — NEVER deletes any flows."""
    with _LOCK:
        path = _folders_file_path()
        if not os.path.exists(path):
            raise KeyError(f"Folder '{folder_id}' not found.")
        with open(path, "r", encoding="utf-8") as fh:
            state = _normalize_state(json.load(fh))
        before = len(state["folders"])
        state["folders"] = [f for f in state["folders"] if f["id"] != folder_id]
        if len(state["folders"]) == before:
            raise KeyError(f"Folder '{folder_id}' not found.")
        saved = _save_unlocked(state)
        return {"deleted": folder_id, "state": saved}
