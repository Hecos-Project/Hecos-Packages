"""
Explorer CRUD (mkdir/rename/delete), Quick Open, Cross-file Search, Diagnostics & Shell routes.
"""

from __future__ import annotations

import os
from typing import Any, Dict

from flask import jsonify, request
from flask_login import login_required


def _is_valid_entry_name(name: str) -> bool:
    clean = (name or "").strip()
    return bool(clean) and "/" not in clean and "\\" not in clean and clean not in {".", ".."}


def _is_protected_delete_root(abs_target: str, drive_root: str) -> bool:
    norm_t = os.path.abspath(abs_target).replace("\\", "/").rstrip("/").lower()
    norm_dr = os.path.abspath(drive_root).replace("\\", "/").rstrip("/").lower()
    if norm_t == norm_dr or len(norm_t) <= 3:
        return True
    try:
        from hecos.modules.executor.main import tools as ex_tools
        ws = os.path.abspath(ex_tools._resolve_workspace_dir()).replace("\\", "/").rstrip("/").lower()
        sb = os.path.abspath(ex_tools._resolve_sandbox_dir()).replace("\\", "/").rstrip("/").lower()
        if norm_t in {ws, sb}:
            return True
    except Exception:
        pass
    return False


def _is_ui_shell_enabled() -> bool:
    try:
        try:
            from hecos.app.config import ConfigManager
        except ImportError:
            from app.config import ConfigManager
        return bool(ConfigManager().get_plugin_config("EXECUTOR", "allow_ui_script_execution", True))
    except Exception:
        return True


def register_ide_routes(bp, ctx: Dict[str, Any]) -> None:
    """Register Explorer CRUD, search, quick open, diagnostics, and integrated shell endpoints."""
    _get_drive_root = ctx["get_drive_root"]
    _safe_path = ctx["safe_path"]
    _actor_name = ctx["actor_name"]
    _load_ide_services = ctx["load_ide_services"]
    EDITABLE_EXTENSIONS = ctx["editable_extensions"]
    logger = ctx["logger"]

    @bp.route("/drive/api/editor/mkdir", methods=["POST"])
    @login_required
    def drive_editor_mkdir():
        """POST /drive/api/editor/mkdir — Creates a new subfolder inside an authorized directory."""
        data = request.get_json(silent=True) or {}
        dir_raw = str(data.get("dir_path", "") or "").strip()
        name = str(data.get("name", "") or "").strip()
        if not dir_raw or not _is_valid_entry_name(name):
            return jsonify({"ok": False, "error": "Invalid directory or folder name."}), 400

        root = _get_drive_root()
        parent_dir = _safe_path(root, dir_raw)
        if parent_dir is None:
            return jsonify({"ok": False, "error": "Parent directory not allowed."}), 403
        if not os.path.isdir(parent_dir):
            return jsonify({"ok": False, "error": "Parent directory not found."}), 404

        target = _safe_path(root, os.path.join(parent_dir, name))
        if target is None:
            return jsonify({"ok": False, "error": "Target folder path not allowed."}), 403
        if os.path.exists(target):
            return jsonify({"ok": False, "error": f"Already exists: {name}"}), 409

        try:
            os.makedirs(target, exist_ok=True)
            norm_target = os.path.abspath(target).replace("\\", "/")
            logger.info(f"[EDITOR] Created dir: {norm_target} by {_actor_name()}")
            return jsonify({"ok": True, "path": norm_target, "name": os.path.basename(target)})
        except Exception as exc:
            return jsonify({"ok": False, "error": str(exc)}), 500

    @bp.route("/drive/api/editor/rename", methods=["POST"])
    @login_required
    def drive_editor_rename():
        """POST /drive/api/editor/rename — Safely renames a file or directory within its parent."""
        data = request.get_json(silent=True) or {}
        raw = str(data.get("path", "") or "").strip()
        new_name = str(data.get("new_name", "") or "").strip()
        if not raw or not _is_valid_entry_name(new_name):
            return jsonify({"ok": False, "error": "Invalid target path or new name."}), 400

        root = _get_drive_root()
        src = _safe_path(root, raw)
        if src is None:
            return jsonify({"ok": False, "error": "Path not allowed."}), 403
        if not os.path.exists(src):
            return jsonify({"ok": False, "error": "Source path not found."}), 404
        if _is_protected_delete_root(src, root):
            return jsonify({"ok": False, "error": "Cannot rename protected root folder."}), 403

        dst = _safe_path(root, os.path.join(os.path.dirname(src), new_name))
        if dst is None:
            return jsonify({"ok": False, "error": "Destination path not allowed."}), 403
        if os.path.exists(dst):
            return jsonify({"ok": False, "error": f"Destination already exists: {new_name}"}), 409

        try:
            os.replace(src, dst)
            norm_old = os.path.abspath(src).replace("\\", "/")
            norm_new = os.path.abspath(dst).replace("\\", "/")
            logger.info(f"[EDITOR] Renamed {norm_old} -> {norm_new} by {_actor_name()}")
            return jsonify({"ok": True, "old_path": norm_old, "new_path": norm_new, "name": new_name})
        except Exception as exc:
            return jsonify({"ok": False, "error": str(exc)}), 500

    @bp.route("/drive/api/editor/delete", methods=["POST"])
    @login_required
    def drive_editor_delete():
        """POST /drive/api/editor/delete — Safely removes a file or directory inside workspace/Drive."""
        data = request.get_json(silent=True) or {}
        raw = str(data.get("path", "") or "").strip()
        if not raw:
            return jsonify({"ok": False, "error": "Missing path parameter."}), 400

        root = _get_drive_root()
        target = _safe_path(root, raw)
        if target is None:
            return jsonify({"ok": False, "error": "Path not allowed."}), 403
        if not os.path.exists(target):
            return jsonify({"ok": False, "error": "Path not found."}), 404
        if _is_protected_delete_root(target, root):
            return jsonify({"ok": False, "error": "Cannot delete protected workspace or Drive root."}), 403

        try:
            from hecos.modules.executor.process_runner import get_process_registry, safe_remove_path
            from hecos.modules.executor.main import tools as _exec_tools
            ws_dir = _exec_tools._resolve_workspace_dir()
            res = safe_remove_path(target, registry=get_process_registry(), workspace_dir=ws_dir)
            if not res.get("ok"):
                return jsonify({"ok": False, "error": res.get("error", "Delete failed.")}), 500
            norm_t = os.path.abspath(target).replace("\\", "/")
            logger.info(f"[EDITOR] Deleted: {norm_t} by {_actor_name()} (stopped_pids={res.get('stopped_pids')})")
            return jsonify({"ok": True, "path": norm_t, "stopped_pids": res.get("stopped_pids") or []})
        except Exception as exc:
            return jsonify({"ok": False, "error": str(exc)}), 500

    @bp.route("/drive/api/editor/files", methods=["GET"])
    @login_required
    def drive_editor_files():
        """GET /drive/api/editor/files?root=<dir>&q=<filter> — Lists editable files for Ctrl+P Quick Open."""
        raw_root = str(request.args.get("root", "") or "").strip()
        q = str(request.args.get("q", "") or "").strip()
        root = _get_drive_root()
        target = _safe_path(root, raw_root) if raw_root else root
        if target is None:
            return jsonify({"ok": False, "error": "Path not allowed."}), 403
        if not os.path.isdir(target):
            return jsonify({"ok": False, "error": "Root directory not found."}), 404

        items = _load_ide_services().list_project_quick_files(
            target, query=q, editable_exts=EDITABLE_EXTENSIONS, max_files=400
        )
        return jsonify({"ok": True, "files": items})

    @bp.route("/drive/api/editor/search", methods=["GET"])
    @login_required
    def drive_editor_search():
        """GET /drive/api/editor/search?root=<dir>&q=<query>&glob=<glob>&case=<0|1>"""
        raw_root = str(request.args.get("root", "") or "").strip()
        q = str(request.args.get("q", "") or "").strip()
        file_glob = str(request.args.get("glob", "") or "").strip()
        case_sensitive = str(request.args.get("case", "")).strip().lower() in {"1", "true", "yes"}
        root = _get_drive_root()
        target = _safe_path(root, raw_root) if raw_root else root
        if target is None:
            return jsonify({"ok": False, "error": "Path not allowed."}), 403

        res = _load_ide_services().search_project_files(
            target, query=q, file_glob=file_glob, case_sensitive=case_sensitive, max_matches=150
        )
        return jsonify(res), (200 if res.get("ok") else 400)

    @bp.route("/drive/api/editor/diagnostics", methods=["POST"])
    @login_required
    def drive_editor_diagnostics():
        """POST /drive/api/editor/diagnostics — Live AST/Ruff/Tree-sitter lint on buffer or disk file."""
        data = request.get_json(silent=True) or {}
        raw = str(data.get("path", "") or "").strip()
        source = data.get("content")
        root = _get_drive_root()
        target = _safe_path(root, raw)
        if target is None:
            return jsonify({"ok": False, "error": "Path not allowed."}), 403
        if source is not None and not isinstance(source, str):
            source = str(source)

        diags = _load_ide_services().collect_file_diagnostics(target, source=source)
        return jsonify({"ok": True, "diagnostics": diags})

    @bp.route("/drive/api/editor/shell", methods=["POST"])
    @login_required
    def drive_editor_shell():
        """POST /drive/api/editor/shell — Executes a bounded command in the active project folder."""
        if not _is_ui_shell_enabled():
            return jsonify({"ok": False, "error": "UI execution is disabled in EXECUTOR plugin settings."}), 403

        data = request.get_json(silent=True) or {}
        cmd = str(data.get("command", "") or "").strip()
        cwd_raw = str(data.get("cwd", "") or "").strip()
        if not cmd:
            return jsonify({"ok": False, "error": "Command cannot be empty."}), 400

        root = _get_drive_root()
        work_dir = _safe_path(root, cwd_raw) if cwd_raw else root
        if work_dir is None:
            return jsonify({"ok": False, "error": "Working directory not allowed."}), 403
        if os.path.isfile(work_dir):
            work_dir = os.path.dirname(work_dir)
        if not os.path.isdir(work_dir):
            return jsonify({"ok": False, "error": "Working directory not found."}), 404

        from hecos.modules.executor.sys_tools import execute_shell_command_tool

        out = execute_shell_command_tool(cmd, "EXECUTOR", cwd=work_dir)
        logger.info(f"[EDITOR] Shell cmd in {work_dir}: {cmd[:120]}")
        return jsonify({"ok": True, "cwd": work_dir.replace("\\", "/"), "output": out})

    from hecos.modules.executor.cli_bridge.routes_cli_bridge import register_ide_cli_routes

    register_ide_cli_routes(bp, ctx)
