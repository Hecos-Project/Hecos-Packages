"""
Git, Live Disk Watch, Diff Baseline & Checkpoint/Commit routes for Hecos Editor.
"""

from __future__ import annotations

import os
import re
import zlib
from typing import Any, Dict

from flask import jsonify, request
from flask_login import login_required


def register_git_routes(bp, ctx: Dict[str, Any]) -> None:
    """Register live watch, Git baseline, checkpoint/restore, and commit endpoints."""
    _get_drive_root = ctx["get_drive_root"]
    _safe_path = ctx["safe_path"]
    _get_config = ctx["get_config"]
    _actor_name = ctx["actor_name"]
    logger = ctx["logger"]

    @bp.route("/drive/api/editor/watch", methods=["POST"])
    @login_required
    def drive_editor_watch():
        """
        POST /drive/api/editor/watch
        JSON: {"paths": [...], "tree_root": "<dir>"}
        Returns lightweight mtime_ns map for open tabs and a directory tree signature.
        """
        data = request.get_json(silent=True) or {}
        paths = data.get("paths") or []
        tree_root_raw = str(data.get("tree_root", "") or "").strip()
        root = _get_drive_root()

        files_info = {}
        for raw in paths[:30]:
            target = _safe_path(root, str(raw or ""))
            if not target:
                continue
            key = target.replace("\\", "/")
            if os.path.isfile(target):
                try:
                    st = os.stat(target)
                    files_info[key] = {"exists": True, "mtime_ns": st.st_mtime_ns, "size": st.st_size}
                except OSError:
                    files_info[key] = {"exists": False, "mtime_ns": 0, "size": 0}
            else:
                files_info[key] = {"exists": False, "mtime_ns": 0, "size": 0}

        tree_sig = ""
        tree_dir = _safe_path(root, tree_root_raw) if tree_root_raw else None
        if tree_dir and os.path.isdir(tree_dir):
            ignore_dirs = {
                ".git", "__pycache__", "node_modules", ".venv", "venv",
                "python_env", ".pytest_cache", "dist", "build",
            }
            expanded_raw = data.get("expanded_dirs") or []
            seen_dirs = set()
            sig_acc = 1
            cnt = 0
            max_mt = 0

            def _scan_dir(scan_path: str, *, recurse: bool) -> None:
                nonlocal cnt, max_mt, sig_acc
                for r_dir, dirs, fnames in os.walk(scan_path):
                    dirs[:] = sorted(
                        d for d in dirs
                        if d not in ignore_dirs and not d.startswith(".") and not d.startswith(".aider.tags")
                    )
                    fnames_sorted = sorted(fnames)
                    norm_r = os.path.normcase(os.path.abspath(r_dir))
                    seen_dirs.add(norm_r)
                    cnt += len(dirs) + len(fnames_sorted)
                    try:
                        st_d = os.stat(r_dir)
                        if st_d.st_mtime_ns > max_mt:
                            max_mt = st_d.st_mtime_ns
                        sig_acc = zlib.crc32(f"{norm_r}|{st_d.st_mtime_ns}".encode("utf-8", "ignore"), sig_acc)
                    except OSError:
                        pass
                    for fn in fnames_sorted:
                        fp = os.path.join(r_dir, fn)
                        try:
                            st = os.stat(fp)
                            if st.st_mtime_ns > max_mt:
                                max_mt = st.st_mtime_ns
                            sig_acc = zlib.crc32(f"{fn}|{st.st_mtime_ns}".encode("utf-8", "ignore"), sig_acc)
                        except OSError:
                            pass
                    if not recurse or cnt >= 8000:
                        break

            try:
                _scan_dir(tree_dir, recurse=True)
                for raw_exp in expanded_raw[:40]:
                    exp_abs = _safe_path(root, str(raw_exp or ""))
                    if exp_abs and os.path.isdir(exp_abs):
                        if os.path.normcase(os.path.abspath(exp_abs)) not in seen_dirs:
                            _scan_dir(exp_abs, recurse=False)
            except OSError:
                pass
            tree_sig = f"{cnt}:{max_mt}:{sig_acc:x}"

        git_statuses = {}
        if tree_dir and os.path.isdir(tree_dir):
            try:
                from hecos.modules.executor.git_tools import collect_git_file_statuses
                git_statuses = collect_git_file_statuses(tree_dir)
            except Exception:
                git_statuses = {}

        return jsonify({
            "ok": True,
            "files": files_info,
            "tree_sig": tree_sig,
            "git_statuses": git_statuses,
        })

    @bp.route("/drive/api/editor/diff_base", methods=["GET"])
    @login_required
    def drive_editor_diff_base():
        """GET /drive/api/editor/diff_base?path=<file_path> — Returns Git baseline content."""
        raw = request.args.get("path", "").strip()
        root = _get_drive_root()
        target = _safe_path(root, raw)
        if target is None:
            return jsonify({"ok": False, "error": "Path not allowed."}), 403
        if not os.path.isfile(target):
            return jsonify({"ok": False, "error": "File not found."}), 404

        cfg = _get_config()
        max_bytes = cfg["max_file_size_kb"] * 1024
        try:
            from hecos.modules.executor.git_tools import get_git_file_baseline
            info = get_git_file_baseline(target, max_bytes=max_bytes)
            return jsonify({"ok": True, **info})
        except Exception as exc:
            logger.error(f"[EDITOR] diff_base error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    @bp.route("/drive/api/editor/history", methods=["GET"])
    @login_required
    def drive_editor_history():
        """
        GET /drive/api/editor/history?path=<file_or_dir>
        Returns recent Hecos Git checkpoints and commits for quick rollback inside Monaco.
        """
        raw = request.args.get("path", "").strip()
        root = _get_drive_root()
        target = _safe_path(root, raw)
        if target is None:
            return jsonify({"ok": False, "error": "Path not allowed."}), 403

        try:
            from hecos.modules.executor.git_tools import _resolve_repo_root, _run_git

            repo_root, err = _resolve_repo_root(target, auto_init=False)
            if err or not repo_root:
                return jsonify({"ok": True, "has_git": False, "entries": [], "message": err or "No Git repo."})

            entries = []
            rc_cp, out_cp, _ = _run_git(
                repo_root,
                [
                    "for-each-ref",
                    "--sort=-committerdate",
                    "--count=10",
                    "--format=%(refname)|%(committerdate:relative)|%(subject)",
                    "refs/hecos-checkpoints",
                ],
            )
            if rc_cp == 0 and out_cp.strip():
                for line in out_cp.strip().splitlines():
                    parts = line.split("|", 2)
                    if len(parts) == 3:
                        entries.append({
                            "ref": parts[0].strip(),
                            "label": parts[0].rsplit("/", 1)[-1],
                            "when": parts[1].strip(),
                            "subject": parts[2].strip() or "Hecos checkpoint",
                            "kind": "checkpoint",
                        })

            rc_log, out_log, _ = _run_git(
                repo_root,
                ["log", "-n", "12", "--format=%H|%cr|%s"],
            )
            if rc_log == 0 and out_log.strip():
                for line in out_log.strip().splitlines():
                    parts = line.split("|", 2)
                    if len(parts) == 3:
                        sha = parts[0].strip()
                        entries.append({
                            "ref": sha,
                            "label": sha[:8],
                            "when": parts[1].strip(),
                            "subject": parts[2].strip() or "Commit",
                            "kind": "commit",
                        })

            rel_file = ""
            if os.path.isfile(target):
                try:
                    rel_file = os.path.relpath(target, repo_root).replace("\\", "/")
                except ValueError:
                    rel_file = os.path.basename(target)

            return jsonify({
                "ok": True,
                "has_git": True,
                "repo_root": repo_root.replace("\\", "/"),
                "file_rel": rel_file,
                "entries": entries,
            })
        except Exception as exc:
            logger.error(f"[EDITOR] history error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    @bp.route("/drive/api/editor/checkpoint", methods=["POST"])
    @login_required
    def drive_editor_checkpoint():
        """POST /drive/api/editor/checkpoint — Save a manual Hecos Git checkpoint."""
        data = request.get_json(silent=True) or {}
        raw = str(data.get("path", "") or "").strip()
        msg = str(data.get("message", "manual snapshot from Monaco") or "").strip()[:120]
        root = _get_drive_root()
        target = _safe_path(root, raw)
        if target is None:
            return jsonify({"ok": False, "error": "Path not allowed."}), 403
        from hecos.modules.executor.git_tools import git_checkpoint_tool

        res = git_checkpoint_tool(target, msg)
        ok = "Git checkpoint created" in res
        return jsonify({"ok": ok, "message": res}), (200 if ok else 500)

    @bp.route("/drive/api/editor/restore", methods=["POST"])
    @login_required
    def drive_editor_restore():
        """
        POST /drive/api/editor/restore
        JSON: {"path": "<file_path>", "ref": "<ref_or_sha>", "scope": "file"|"project"}
        """
        data = request.get_json(silent=True) or {}
        raw = str(data.get("path", "") or "").strip()
        ref = str(data.get("ref", "HEAD") or "HEAD").strip()
        scope = str(data.get("scope", "file") or "file").strip().lower()

        if not re.match(r"^[A-Za-z0-9_./:-]{2,120}$", ref):
            return jsonify({"ok": False, "error": "Invalid Git reference."}), 400
        root = _get_drive_root()
        target = _safe_path(root, raw)
        if target is None:
            return jsonify({"ok": False, "error": "Path not allowed."}), 403

        from hecos.modules.executor.git_tools import (
            _resolve_checkpoint_ref,
            _resolve_repo_root,
            git_checkpoint_tool,
            git_restore_tool,
        )

        repo_root, err = _resolve_repo_root(target, auto_init=False)
        if err or not repo_root:
            return jsonify({"ok": False, "message": err or "Git repository not found."}), 400

        resolved_ref = _resolve_checkpoint_ref(repo_root, ref)
        git_checkpoint_tool(repo_root, f"auto pre-restore ({resolved_ref.rsplit('/', 1)[-1][:18]})")
        if scope == "project":
            res = git_restore_tool(repo_root, file_path="", target_ref=resolved_ref, confirm_all=True)
        else:
            res = git_restore_tool(repo_root, file_path=target, target_ref=resolved_ref, confirm_all=False)

        ok = "Restored" in res
        if ok:
            logger.info(f"[EDITOR] Restored scope={scope} ref={ref} target={target} by {_actor_name()}")
        return jsonify({"ok": ok, "message": res}), (200 if ok else 400)

    @bp.route("/drive/api/editor/commit", methods=["POST"])
    @login_required
    def drive_editor_commit():
        """POST /drive/api/editor/commit — Stages and commits repository changes cleanly."""
        data = request.get_json(silent=True) or {}
        raw = str(data.get("path", "") or "").strip()
        msg = str(data.get("message", "") or "").strip()[:200]
        root = _get_drive_root()
        target = _safe_path(root, raw)
        if target is None:
            return jsonify({"ok": False, "error": "Path not allowed."}), 403
        from hecos.modules.executor.git_tools import git_commit_tool

        res = git_commit_tool(target, msg or "chore: commit from Hecos IDE")
        return jsonify(res), (200 if res.get("ok") else 400)
