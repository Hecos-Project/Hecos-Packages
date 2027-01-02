"""
web/routes.py
Autonomous Flask routes for the Hecos Document Reader package.
Provides configuration persistence, Hecos neural TTS synthesis, universal file inspection
(PDF, Markdown, DOCX, HTML, source code, and any text file), quick folders, OS clipboard/hotkey
integration, HPM backup/restore endpoints, and chat script auto-injection.

Delegates helper logic cleanly to sibling modules (`inspect_helpers.py`,
`tts_helpers.py`, `routes_inject.py`) via standalone importlib loading so
dynamic loading from `main.py` works without requiring package context.
"""

from __future__ import annotations

import importlib.util
import json
import os
import shutil
import sys
import tempfile
import time

from flask import Response, jsonify, request, send_file, send_from_directory

_WEB_DIR = os.path.dirname(os.path.abspath(__file__))


def _load_sibling_mod(mod_key: str, filename: str):
    mod_path = os.path.join(_WEB_DIR, filename)
    existing = sys.modules.get(mod_key)
    if existing is not None and os.path.abspath(getattr(existing, "__file__", "") or "") == os.path.abspath(mod_path):
        return existing
    spec = importlib.util.spec_from_file_location(mod_key, mod_path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[mod_key] = mod
    spec.loader.exec_module(mod)
    return mod


_inspect_mod = _load_sibling_mod("_hecos_docreader_inspect_helpers", "inspect_helpers.py")
_tts_mod = _load_sibling_mod("_hecos_docreader_tts_helpers", "tts_helpers.py")
_inject_mod = _load_sibling_mod("_hecos_docreader_routes_inject", "routes_inject.py")
_pdf_mod = _load_sibling_mod("_hecos_docreader_pdf_export_helpers", "pdf_export_helpers.py")

# Backward-compatible re-exports
MONACO_EDITABLE_EXTS = _inspect_mod.MONACO_EDITABLE_EXTS
CODE_LANG_MAP = _inspect_mod.CODE_LANG_MAP
CODE_BASENAMES = _inspect_mod.CODE_BASENAMES
BINARY_SKIP_EXTS = _inspect_mod.BINARY_SKIP_EXTS
MAX_TEXT_BYTES = _inspect_mod.MAX_TEXT_BYTES
_natural_sort_key = _inspect_mod.natural_sort_key
_unwrap_local_path = _inspect_mod.unwrap_local_path
_classify_extension = _inspect_mod.classify_extension
_read_text_file_safe = _inspect_mod.read_text_file_safe
_extract_docx_content = _inspect_mod.extract_docx_content
_list_sibling_files = _inspect_mod.list_sibling_files
_load_hotkey_module = _tts_mod.load_hotkey_module


def init_plugin_routes(app, cfg_mgr, root_dir, logger, get_sm=None):
    plugin_path = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    config_file = os.path.join(plugin_path, "docreader_config.json")
    temp_root = os.path.abspath(os.path.join(tempfile.gettempdir(), "hecos_docreader_temp"))
    imported_root = os.path.abspath(os.path.join(
        os.path.normpath(os.path.join(plugin_path, "..", "..", "..")),
        "hecos", "media", "documents", "imported"
    ))
    hk_mod = _load_hotkey_module(plugin_path)

    def _is_within(parent_dir: str, target_path: str) -> bool:
        try:
            parent_abs = os.path.abspath(parent_dir)
            target_abs = os.path.abspath(target_path)
            return os.path.commonpath([parent_abs, target_abs]) == parent_abs and target_abs != parent_abs
        except Exception:
            return False

    def _cleanup_temp_dir(session_id: str | None = None, max_age_sec: int | None = None) -> int:
        if not os.path.isdir(temp_root):
            return 0
        removed = 0
        if session_id:
            import re as _re
            safe_sid = _re.sub(r"[^A-Za-z0-9_-]+", "", str(session_id))[:64]
            if not safe_sid:
                return 0
            cand = os.path.abspath(os.path.join(temp_root, safe_sid))
            if _is_within(temp_root, cand) and os.path.isdir(cand):
                shutil.rmtree(cand, ignore_errors=True)
                removed += 1
            return removed
        now = time.time()
        for entry in list(os.listdir(temp_root)):
            cand = os.path.abspath(os.path.join(temp_root, entry))
            if not _is_within(temp_root, cand):
                continue
            try:
                if max_age_sec is not None and (now - os.path.getmtime(cand)) < max_age_sec:
                    continue
                if os.path.isdir(cand):
                    shutil.rmtree(cand, ignore_errors=True)
                else:
                    os.remove(cand)
                removed += 1
            except Exception:
                pass
        return removed

    # Privacy hygiene: wipe any leftover ephemeral drops from previous server session
    _cleanup_temp_dir()

    def _resolve_sm():
        if callable(get_sm):
            try:
                sm = get_sm()
                if sm is not None:
                    return sm
            except Exception:
                pass
        elif get_sm is not None:
            return get_sm
        try:
            from hecos.modules.web_ui.server import get_state_manager
            return get_state_manager()
        except Exception:
            return None

    def get_config():
        default_cfg = {
            "enabled": True,
            "voice_source": "hecos",
            "hecos_preset": "current",
            "audio_engine": "auto",
            "audio_preset": "",
            "audio_voice": "default",
            "default_voice": "",
            "default_rate": 1.0,
            "default_pitch": 1.0,
            "default_volume": 1.0,
            "highlight_color": "#a78bfa",
            "word_highlight": True,
            "auto_open": False,
            "font_size": 1.1,
            "code_block_mode": "announce",
            "code_file_mode": "all",
            "last_folder": "",
            "recents": [],
            "custom_quick_folders": [],
            "hidden_quick_folders": [],
            "global_hotkey_enabled": True,
            "hotkey_read_selection": "ctrl+alt+space",
            "hotkey_stop": "ctrl+alt+s",
            "clipboard_watch": False,
        }
        if os.path.exists(config_file):
            try:
                with open(config_file, "r", encoding="utf-8") as f:
                    raw = f.read().strip()
                if raw:
                    data = json.loads(raw)
                    if isinstance(data, dict):
                        default_cfg.update(data)
                return default_cfg
            except Exception as e:
                logger.error(f"[DocReader] Error reading config: {e}")
        return default_cfg

    def save_config(data):
        try:
            tmp_file = f"{config_file}.tmp"
            with open(tmp_file, "w", encoding="utf-8") as f:
                json.dump(data, f, indent=4, ensure_ascii=False)
            os.replace(tmp_file, config_file)
            return True
        except Exception as e:
            logger.error(f"[DocReader] Error writing config: {e}")
            return False

    bg_ctrl = _tts_mod.DocReaderBackgroundController(hk_mod, cfg_mgr, get_config, _resolve_sm, logger)
    bg_ctrl.sync_hotkey_service(get_config())

    # Guard against duplicate Flask route registration during hot-reload
    if getattr(app, "_docreader_routes_registered", False):
        return
    setattr(app, "_docreader_routes_registered", True)

    # ── Config API ────────────────────────────────────────────────────────────
    @app.route("/hecos/api/plugins/document_reader/config", methods=["GET"])
    @app.route("/api/document_reader/config", methods=["GET"])
    def get_docreader_config_api():
        cfg = get_config()
        if hk_mod:
            cfg["hotkey_status"] = hk_mod.get_hotkey_service(logger).get_status()
        return jsonify(cfg)

    @app.route("/hecos/api/plugins/document_reader/config", methods=["POST"])
    @app.route("/api/document_reader/config", methods=["POST"])
    def post_docreader_config_api():
        try:
            incoming = request.get_json(force=True)
            if not isinstance(incoming, dict):
                return jsonify({"ok": False, "error": "Invalid payload"}), 400

            incoming.pop("hotkey_status", None)
            current_config = get_config()
            current_config.update(incoming)

            if save_config(current_config):
                bg_ctrl.sync_hotkey_service(current_config)
                resp_cfg = dict(current_config)
                if hk_mod:
                    resp_cfg["hotkey_status"] = hk_mod.get_hotkey_service(logger).get_status()
                return jsonify({"ok": True, "config": resp_cfg})
            return jsonify({"ok": False, "error": "Save failed"}), 500
        except Exception as exc:
            logger.error(f"[DocReader] POST config error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    # ── Universal File Inspect & DOCX/Text Extractor API ──────────────────────
    @app.route("/hecos/api/plugins/document_reader/inspect", methods=["GET"])
    @app.route("/api/document_reader/inspect", methods=["GET"])
    def get_docreader_inspect_api():
        try:
            raw_path = request.args.get("path", "")
            clean_path = _unwrap_local_path(raw_path)
            if not clean_path:
                return jsonify({"ok": False, "error": "Missing file path"}), 400

            resolved = _inspect_mod.resolve_inspect_target(clean_path, plugin_path)
            resolved_from_folder = os.path.isdir(clean_path) and os.path.isfile(resolved)
            if not os.path.isfile(resolved):
                return jsonify({"ok": False, "error": f"File not found: {clean_path}"}), 404

            resolved_abs = os.path.abspath(resolved)
            norm_path = resolved_abs.replace("\\", "/")
            folder = os.path.dirname(resolved_abs).replace("\\", "/")
            filename = os.path.basename(resolved_abs)
            ext = os.path.splitext(filename)[1].lower().lstrip(".")
            size_bytes = os.path.getsize(resolved_abs)

            doc_type, language, monaco_supported = _classify_extension(resolved_abs)
            if doc_type == "binary":
                return jsonify({
                    "ok": False,
                    "is_binary": True,
                    "error": f"Unsupported binary file format (.{ext or 'bin'}).",
                }), 415

            content = None
            html_content = None
            if doc_type == "pdf":
                pass
            elif doc_type == "docx":
                try:
                    html_content, content = _extract_docx_content(resolved_abs)
                except Exception as docx_exc:
                    logger.error(f"[DocReader] DOCX parse error: {docx_exc}")
                    return jsonify({"ok": False, "error": f"Failed to parse DOCX: {docx_exc}"}), 500
            else:
                text_val, is_bin, err_msg = _read_text_file_safe(resolved_abs)
                if is_bin:
                    return jsonify({"ok": False, "is_binary": True, "error": err_msg}), 415
                if err_msg:
                    return jsonify({"ok": False, "error": err_msg}), 413
                content = text_val

            siblings, sibling_index = _list_sibling_files(resolved_abs)

            cfg = get_config()
            if cfg.get("last_folder") != folder:
                cfg["last_folder"] = folder
                save_config(cfg)

            return jsonify({
                "ok": True,
                "path": norm_path,
                "filename": filename,
                "folder": folder,
                "ext": ext,
                "size_bytes": size_bytes,
                "doc_type": doc_type,
                "language": language,
                "monaco_supported": monaco_supported,
                "content": content,
                "html_content": html_content,
                "siblings": siblings,
                "sibling_index": sibling_index,
                "resolved_from_folder": resolved_from_folder,
            })
        except Exception as exc:
            logger.error(f"[DocReader] Inspect error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    # ── Quick Folders Discovery & Management API ──────────────────────────────
    def _quick_folders_payload(cfg: dict) -> dict:
        custom_list = cfg.get("custom_quick_folders") if isinstance(cfg.get("custom_quick_folders"), list) else []
        hidden_list = cfg.get("hidden_quick_folders") if isinstance(cfg.get("hidden_quick_folders"), list) else []
        folders = _inspect_mod.build_quick_folders(
            plugin_path,
            cfg.get("last_folder", ""),
            custom_folders=custom_list,
            hidden_folders=hidden_list,
        )
        return {
            "ok": True,
            "folders": folders,
            "hidden_count": len(hidden_list),
            "hidden_ids": [str(x).lower() for x in hidden_list if str(x or "").strip()],
        }

    @app.route("/hecos/api/plugins/document_reader/quick_folders", methods=["GET"])
    @app.route("/api/document_reader/quick_folders", methods=["GET"])
    def get_docreader_quick_folders_api():
        try:
            return jsonify(_quick_folders_payload(get_config()))
        except Exception as exc:
            logger.error(f"[DocReader] Quick folders error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    @app.route("/hecos/api/plugins/document_reader/quick_folders", methods=["POST"])
    @app.route("/api/document_reader/quick_folders", methods=["POST"])
    def add_docreader_quick_folder_api():
        try:
            body = request.get_json(force=True) or {}
            raw_path = _unwrap_local_path(str(body.get("path") or "").strip())
            if not raw_path:
                return jsonify({"ok": False, "error": "Folder path is required."}), 400
            abs_path = os.path.abspath(os.path.expanduser(raw_path))
            if not os.path.isdir(abs_path):
                return jsonify({"ok": False, "error": f"Folder not found: {abs_path}"}), 400

            label = str(body.get("label") or "").strip() or os.path.basename(os.path.normpath(abs_path)) or abs_path
            icon = str(body.get("icon") or "fa-folder").strip() or "fa-folder"
            norm_key = os.path.normcase(abs_path)

            cfg = get_config()
            custom_list = list(cfg.get("custom_quick_folders") or []) if isinstance(cfg.get("custom_quick_folders"), list) else []
            hidden_list = list(cfg.get("hidden_quick_folders") or []) if isinstance(cfg.get("hidden_quick_folders"), list) else []

            # Unhide if it had been hidden before
            hidden_list = [
                h for h in hidden_list
                if str(h or "").strip() and (
                    not (os.path.isabs(str(h)) or "\\" in str(h) or "/" in str(h))
                    or os.path.normcase(os.path.abspath(str(h))) != norm_key
                )
            ]

            updated = False
            for item in custom_list:
                if isinstance(item, dict) and item.get("path") and os.path.normcase(os.path.abspath(str(item["path"]))) == norm_key:
                    item["label"] = label
                    item["icon"] = icon
                    item["path"] = abs_path
                    updated = True
                    break
                if isinstance(item, str) and os.path.normcase(os.path.abspath(item)) == norm_key:
                    updated = True
                    break
            if not updated:
                custom_list.append({"label": label, "icon": icon, "path": abs_path})

            cfg["custom_quick_folders"] = custom_list
            cfg["hidden_quick_folders"] = hidden_list
            save_config(cfg)
            return jsonify(_quick_folders_payload(cfg))
        except Exception as exc:
            logger.error(f"[DocReader] Add quick folder error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    @app.route("/hecos/api/plugins/document_reader/quick_folders", methods=["DELETE"])
    @app.route("/api/document_reader/quick_folders", methods=["DELETE"])
    def remove_docreader_quick_folder_api():
        try:
            body = request.get_json(force=True) or {}
            raw_path = str(body.get("path") or "").strip()
            item_id = str(body.get("id") or "").strip().lower()
            source = str(body.get("source") or "").strip().lower()
            norm_key = os.path.normcase(os.path.abspath(raw_path)) if raw_path else ""

            cfg = get_config()
            custom_list = list(cfg.get("custom_quick_folders") or []) if isinstance(cfg.get("custom_quick_folders"), list) else []
            hidden_list = list(cfg.get("hidden_quick_folders") or []) if isinstance(cfg.get("hidden_quick_folders"), list) else []

            if norm_key:
                new_custom = []
                for item in custom_list:
                    p = item.get("path") if isinstance(item, dict) else item
                    if p and os.path.normcase(os.path.abspath(str(p))) == norm_key:
                        continue
                    new_custom.append(item)
                removed_custom = len(new_custom) != len(custom_list)
                custom_list = new_custom
            else:
                removed_custom = False

            if source == "default" or (not removed_custom and item_id and not item_id.startswith("custom_")):
                token = item_id if item_id and not item_id.startswith("custom_") else raw_path
                if token and token.lower() not in {str(h).lower() for h in hidden_list}:
                    hidden_list.append(token)
            elif not removed_custom and raw_path:
                if norm_key not in {os.path.normcase(os.path.abspath(str(h))) for h in hidden_list if os.path.isabs(str(h)) or "\\" in str(h) or "/" in str(h)}:
                    hidden_list.append(raw_path)

            cfg["custom_quick_folders"] = custom_list
            cfg["hidden_quick_folders"] = hidden_list
            save_config(cfg)

            # Privacy & disk hygiene: if removing a custom imported folder copy, delete its copy on disk
            # (NEVER touches real user folders linked by path outside imported_root!)
            deleted_copy = False
            if removed_custom and raw_path and _is_within(imported_root, raw_path) and os.path.isdir(raw_path):
                try:
                    shutil.rmtree(os.path.abspath(raw_path), ignore_errors=True)
                    deleted_copy = True
                except Exception as del_exc:
                    logger.debug(f"[DocReader] Could not remove imported copy '{raw_path}': {del_exc}")

            payload = _quick_folders_payload(cfg)
            payload["deleted_copy"] = deleted_copy
            return jsonify(payload)
        except Exception as exc:
            logger.error(f"[DocReader] Remove quick folder error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    @app.route("/hecos/api/plugins/document_reader/quick_folders/reset", methods=["POST"])
    @app.route("/api/document_reader/quick_folders/reset", methods=["POST"])
    def reset_docreader_quick_folders_api():
        try:
            cfg = get_config()
            cfg["hidden_quick_folders"] = []
            save_config(cfg)
            return jsonify(_quick_folders_payload(cfg))
        except Exception as exc:
            logger.error(f"[DocReader] Reset quick folders error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    # ── Folder / File Drop Import (Ephemeral Privacy Mode or Quick Folder Pin) ─
    @app.route("/hecos/api/plugins/document_reader/upload_folder", methods=["POST"])
    @app.route("/api/document_reader/upload_folder", methods=["POST"])
    def upload_docreader_folder_api():
        import re as _re
        import uuid as _uuid
        try:
            files = request.files.getlist("files")
            rel_paths = request.form.getlist("rel_paths")
            raw_folder_name = str(request.form.get("folder_name") or "").strip()
            pin_qf = str(request.form.get("pin_quick_folder") or "").strip().lower() in ("1", "true", "yes")
            ephemeral = (not pin_qf) and str(request.form.get("ephemeral") or "true").strip().lower() in ("1", "true", "yes")
            if not files:
                return jsonify({"ok": False, "error": "No files found in dropped item."}), 400

            def _safe_seg(name: str, fallback: str = "item") -> str:
                cleaned = _re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", str(name or "").strip()).strip(". ")
                return cleaned[:100] if cleaned else fallback

            safe_folder = _safe_seg(raw_folder_name, "dropped_folder")
            session_id = None
            if ephemeral:
                _cleanup_temp_dir(max_age_sec=6 * 3600)
                session_id = f"dr_{_uuid.uuid4().hex[:12]}"
                base_dest = os.path.abspath(os.path.join(temp_root, session_id))
                dest_root = os.path.abspath(os.path.join(base_dest, safe_folder))
                if not _is_within(temp_root, dest_root):
                    return jsonify({"ok": False, "error": "Invalid temp folder name."}), 400
            else:
                dest_root = os.path.abspath(os.path.join(imported_root, safe_folder))
                if not _is_within(imported_root, dest_root):
                    return jsonify({"ok": False, "error": "Invalid folder name."}), 400
            os.makedirs(dest_root, exist_ok=True)

            saved_paths = []
            max_files = 200
            for idx, f in enumerate(files[:max_files]):
                raw_rel = rel_paths[idx] if idx < len(rel_paths) else (f.filename or f"file_{idx}")
                parts = [p for p in str(raw_rel).replace("\\", "/").split("/") if p and p not in (".", "..")]
                if not parts:
                    continue
                if len(parts) > 1 and _safe_seg(parts[0], "") == safe_folder:
                    parts = parts[1:]
                safe_parts = [_safe_seg(p, f"item_{idx}") for p in parts]
                target = os.path.abspath(os.path.join(dest_root, *safe_parts))
                if not _is_within(dest_root, target):
                    continue
                os.makedirs(os.path.dirname(target), exist_ok=True)
                f.save(target)
                saved_paths.append(target)

            if not saved_paths:
                if session_id:
                    _cleanup_temp_dir(session_id=session_id)
                return jsonify({"ok": False, "error": "No valid files could be saved."}), 400

            saved_paths.sort(key=lambda p: (p.count(os.sep), _natural_sort_key(os.path.basename(p))))
            first_file = next(
                (p for p in saved_paths if os.path.splitext(p)[1].lower() not in BINARY_SKIP_EXTS),
                saved_paths[0],
            )

            qf_payload = None
            if not ephemeral:
                cfg = get_config()
                cfg["last_folder"] = os.path.dirname(first_file)
                if pin_qf:
                    norm_key = os.path.normcase(dest_root)
                    custom_list = list(cfg.get("custom_quick_folders") or []) if isinstance(cfg.get("custom_quick_folders"), list) else []
                    hidden_list = list(cfg.get("hidden_quick_folders") or []) if isinstance(cfg.get("hidden_quick_folders"), list) else []
                    hidden_list = [
                        h for h in hidden_list
                        if str(h or "").strip() and (
                            not (os.path.isabs(str(h)) or "\\" in str(h) or "/" in str(h))
                            or os.path.normcase(os.path.abspath(str(h))) != norm_key
                        )
                    ]
                    exists = any(
                        os.path.normcase(os.path.abspath(str(it.get("path") if isinstance(it, dict) else it))) == norm_key
                        for it in custom_list
                        if (it.get("path") if isinstance(it, dict) else it)
                    )
                    if not exists:
                        custom_list.append({"label": raw_folder_name or safe_folder, "icon": "fa-folder", "path": dest_root})
                    cfg["custom_quick_folders"] = custom_list
                    cfg["hidden_quick_folders"] = hidden_list
                save_config(cfg)
                if pin_qf:
                    qf_payload = _quick_folders_payload(cfg)

            return jsonify({
                "ok": True,
                "ephemeral": ephemeral,
                "temp_session_id": session_id,
                "folder_name": raw_folder_name or safe_folder,
                "folder_path": dest_root,
                "first_file": first_file,
                "saved_count": len(saved_paths),
                "quick_folders": qf_payload,
            })
        except Exception as exc:
            logger.error(f"[DocReader] Folder upload error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    @app.route("/hecos/api/plugins/document_reader/temp_cleanup", methods=["POST"])
    @app.route("/api/document_reader/temp_cleanup", methods=["POST"])
    def cleanup_docreader_temp_api():
        try:
            body = request.get_json(silent=True) or {}
            if not body and request.data:
                try:
                    body = json.loads(request.data.decode("utf-8"))
                except Exception:
                    body = {}
            sid = str(body.get("session_id") or "").strip()
            if not sid:
                return jsonify({"ok": True, "removed": 0})
            removed = _cleanup_temp_dir(session_id=sid)
            return jsonify({"ok": True, "removed": removed})
        except Exception as exc:
            logger.debug(f"[DocReader] Temp cleanup error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    # ── OS Clipboard & External Speak API ─────────────────────────────────────
    @app.route("/hecos/api/plugins/document_reader/clipboard", methods=["GET"])
    @app.route("/api/document_reader/clipboard", methods=["GET"])
    def get_docreader_clipboard_api():
        try:
            text = hk_mod.get_clipboard_text() if hk_mod else ""
            status = hk_mod.get_hotkey_service(logger).get_status() if hk_mod else {}
            return jsonify({"ok": True, "text": text, "hotkey_status": status})
        except Exception as exc:
            logger.error(f"[DocReader] Clipboard read error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    @app.route("/hecos/api/plugins/document_reader/clipboard_watch", methods=["POST"])
    @app.route("/api/document_reader/clipboard_watch", methods=["POST"])
    def post_docreader_clipboard_watch_api():
        try:
            body = request.get_json(force=True) or {}
            enabled = bool(body.get("enabled", False))
            cfg = get_config()
            cfg["clipboard_watch"] = enabled
            save_config(cfg)
            if hk_mod:
                svc = hk_mod.get_hotkey_service(logger)
                svc.set_clipboard_watch(enabled)
                return jsonify({"ok": True, "clipboard_watch": enabled, "hotkey_status": svc.get_status()})
            return jsonify({"ok": True, "clipboard_watch": enabled})
        except Exception as exc:
            logger.error(f"[DocReader] Clipboard watch toggle error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    @app.route("/hecos/api/plugins/document_reader/speak_text", methods=["POST"])
    @app.route("/api/document_reader/speak_text", methods=["POST"])
    def post_docreader_speak_text_api():
        try:
            body = request.get_json(force=True) or {}
            text = (body.get("text") or "").strip()
            if not text:
                return jsonify({"ok": False, "error": "Empty text"}), 400
            bg_ctrl.speak(text, source=body.get("source") or "api")
            return jsonify({"ok": True})
        except Exception as exc:
            logger.error(f"[DocReader] Speak text API error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    @app.route("/hecos/api/plugins/document_reader/stop", methods=["POST"])
    @app.route("/api/document_reader/stop", methods=["POST"])
    def post_docreader_stop_api():
        try:
            bg_ctrl.stop("ui_stop")
            return jsonify({"ok": True})
        except Exception as exc:
            logger.error(f"[DocReader] Stop API error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    # ── HPM Global Backup Contract ────────────────────────────────────────────
    @app.route("/hecos/api/plugins/document_reader/backup", methods=["POST"])
    @app.route("/api/document_reader/backup", methods=["POST"])
    def post_docreader_backup_api():
        try:
            return jsonify({"ok": True, "data": get_config()})
        except Exception as exc:
            logger.error(f"[DocReader] Backup error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    @app.route("/hecos/api/plugins/document_reader/restore", methods=["POST"])
    @app.route("/api/document_reader/restore", methods=["POST"])
    def post_docreader_restore_api():
        try:
            payload = request.get_json(force=True) or {}
            data = payload.get("data")
            if not isinstance(data, dict):
                return jsonify({"ok": False, "error": "Invalid backup data"}), 400
            cfg = get_config()
            cfg.update(data)
            if save_config(cfg):
                bg_ctrl.sync_hotkey_service(cfg)
                return jsonify({"ok": True})
            return jsonify({"ok": False, "error": "Restore save failed"}), 500
        except Exception as exc:
            logger.error(f"[DocReader] Restore error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    # ── Hecos Presets List & Neural TTS Synthesis API ─────────────────────────
    @app.route("/hecos/api/plugins/document_reader/presets", methods=["GET"])
    @app.route("/api/document_reader/presets", methods=["GET"])
    def get_docreader_presets_api():
        try:
            return jsonify(_tts_mod.build_presets_payload())
        except Exception as exc:
            logger.error(f"[DocReader] GET presets error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    @app.route("/hecos/api/plugins/document_reader/tts", methods=["POST"])
    @app.route("/api/document_reader/tts", methods=["POST"])
    def post_docreader_tts_api():
        try:
            data = request.get_json(force=True) or {}
            text = (data.get("text") or "").strip()
            if not text:
                return jsonify({"ok": False, "error": "Empty text"}), 400

            _, audio_id = _tts_mod.synthesize_tts_audio(cfg_mgr, get_config(), text, data)
            if not audio_id:
                return jsonify({"ok": False, "error": "TTS synthesis returned no audio"}), 500

            return jsonify({
                "ok": True,
                "audio_id": audio_id,
                "audio_url": f"/api/audio?id={audio_id}",
            })
        except Exception as exc:
            logger.error(f"[DocReader] TTS error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    # ── Book / Markdown PDF Export API & Standalone Reader Route ─────────────
    @app.route("/hecos/api/plugins/document_reader/export-pdf", methods=["POST"])
    @app.route("/api/document_reader/export-pdf", methods=["POST"])
    def post_docreader_export_pdf_api():
        try:
            body = request.get_json(force=True) or {}
            raw_path = body.get("path", "")
            clean_path = _unwrap_local_path(raw_path)
            if not clean_path:
                return jsonify({"ok": False, "error": "Missing source path"}), 400
            mode = str(body.get("mode") or "file").strip().lower()
            if mode not in ("file", "folder"):
                mode = "file"
            status_code, payload = _pdf_mod.export_source_to_pdf(
                clean_path,
                mode=mode,
                title=body.get("title"),
                subtitle=body.get("subtitle"),
                output_path=body.get("output_path"),
            )
            return jsonify(payload), status_code
        except Exception as exc:
            logger.error(f"[DocReader] Export PDF error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    @app.route("/hecos/api/plugins/document_reader/download-pdf", methods=["GET"])
    @app.route("/api/document_reader/download-pdf", methods=["GET"])
    def get_docreader_download_pdf_api():
        raw_path = _unwrap_local_path(request.args.get("path", ""))
        pdf_path, err = _pdf_mod.resolve_downloadable_pdf(raw_path)
        if err:
            return jsonify({"ok": False, "error": err}), 404 if "not found" in err.lower() else 400
        return send_file(pdf_path, mimetype="application/pdf", as_attachment=True, download_name=os.path.basename(pdf_path))

    @app.route("/document_reader", methods=["GET"])
    @app.route("/reader", methods=["GET"])
    def get_docreader_standalone_page():
        raw_path = request.args.get("path", "").strip()
        html_doc = _pdf_mod.build_standalone_reader_html(plugin_path, _inject_mod, initial_path=raw_path)
        return Response(html_doc, mimetype="text/html")

    # ── Static File Server & Chat Auto-Injection ──────────────────────────────
    @app.route("/hecos/api/plugins/document_reader/static/<path:filename>")
    def get_docreader_static(filename):
        static_folder = os.path.join(plugin_path, "web", "static")
        return send_from_directory(static_folder, filename)

    _inject_mod.register_injection_hook(app, plugin_path, get_config, logger)
    logger.info("[DocReader] Autonomous routes, universal inspector, and global hotkeys registered.")


register_routes = init_plugin_routes
