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
import sys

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
    hk_mod = _load_hotkey_module(plugin_path)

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

    # ── Quick Folders Discovery API ───────────────────────────────────────────
    @app.route("/hecos/api/plugins/document_reader/quick_folders", methods=["GET"])
    @app.route("/api/document_reader/quick_folders", methods=["GET"])
    def get_docreader_quick_folders_api():
        try:
            cfg = get_config()
            folders = _inspect_mod.build_quick_folders(plugin_path, cfg.get("last_folder", ""))
            return jsonify({"ok": True, "folders": folders})
        except Exception as exc:
            logger.error(f"[DocReader] Quick folders error: {exc}")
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
