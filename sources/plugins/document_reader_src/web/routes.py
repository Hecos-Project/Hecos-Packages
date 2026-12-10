"""
web/routes.py
Autonomous Flask routes for the Hecos Document Reader package.
Provides configuration persistence, Hecos neural TTS synthesis, universal file inspection
(PDF, Markdown, DOCX, HTML, source code, and any text file), quick folders, OS clipboard/hotkey
integration, HPM backup/restore endpoints, and chat script auto-injection.
"""

from flask import request, jsonify, send_from_directory
import os
import re
import sys
import threading
import html as html_lib
import json
import importlib.util
from urllib.parse import unquote


# Extensions accepted by Drive's Monaco Editor (/drive/editor)
MONACO_EDITABLE_EXTS = {
    ".py", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".json", ".yaml", ".yml", ".toml",
    ".html", ".htm", ".css", ".scss", ".sh", ".bat", ".cmd", ".ps1",
    ".md", ".mmd", ".mermaid", ".txt", ".ini", ".cfg", ".conf", ".log", ".sql",
    ".xml", ".csv", ".env",
}

CODE_LANG_MAP = {
    ".py": "python", ".pyw": "python", ".pyi": "python",
    ".js": "javascript", ".mjs": "javascript", ".cjs": "javascript", ".jsx": "javascript",
    ".ts": "typescript", ".tsx": "typescript",
    ".json": "json", ".jsonc": "json", ".jsonl": "json",
    ".yaml": "yaml", ".yml": "yaml",
    ".toml": "ini", ".ini": "ini", ".cfg": "ini", ".conf": "ini", ".env": "ini",
    ".css": "css", ".scss": "scss", ".less": "less",
    ".sh": "bash", ".bash": "bash", ".zsh": "bash",
    ".ps1": "powershell", ".bat": "dos", ".cmd": "dos",
    ".sql": "sql", ".xml": "xml",
    ".c": "c", ".h": "c", ".cpp": "cpp", ".hpp": "cpp", ".cc": "cpp",
    ".cs": "csharp", ".go": "go", ".rs": "rust", ".java": "java", ".kt": "kotlin",
    ".rb": "ruby", ".php": "php", ".lua": "lua", ".r": "r", ".swift": "swift",
    ".vue": "xml", ".svelte": "xml", ".graphql": "graphql", ".proto": "protobuf",
}

CODE_BASENAMES = {
    "dockerfile": "dockerfile",
    "makefile": "makefile",
    "cmakelists.txt": "cmake",
    ".gitignore": "ini",
    ".gitattributes": "ini",
    ".editorconfig": "ini",
}

BINARY_SKIP_EXTS = {
    ".exe", ".dll", ".so", ".dylib", ".bin", ".dat", ".db", ".sqlite", ".sqlite3",
    ".pyc", ".pyo", ".pyd", ".class", ".o", ".obj", ".lib", ".a",
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".tiff", ".svg",
    ".mp3", ".wav", ".ogg", ".flac", ".m4a", ".aac",
    ".mp4", ".mkv", ".avi", ".mov", ".webm", ".wmv",
    ".zip", ".rar", ".7z", ".tar", ".gz", ".bz2", ".xz", ".hpkg", ".whl", ".iso",
    ".ttf", ".otf", ".woff", ".woff2", ".eot",
    ".onnx", ".pt", ".pth", ".safetensors", ".gguf", ".ckpt",
    ".doc", ".xls", ".xlsx", ".ppt", ".pptx",
}

MAX_TEXT_BYTES = 15 * 1024 * 1024  # 15 MB safety ceiling for text decoding


def _natural_sort_key(name: str):
    return [int(tok) if tok.isdigit() else tok.lower() for tok in re.split(r"(\d+)", name)]


def _load_hotkey_module(plugin_path: str):
    mod_name = "_hecos_docreader_hotkey_mod"
    if mod_name in sys.modules:
        return sys.modules[mod_name]
    hk_file = os.path.join(plugin_path, "hotkey_listener.py")
    if not os.path.isfile(hk_file):
        return None
    spec = importlib.util.spec_from_file_location(mod_name, hk_file)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[mod_name] = mod
    spec.loader.exec_module(mod)
    return mod


def _unwrap_local_path(raw: str) -> str:
    p = (raw or "").strip().strip("\"'")
    while "?path=" in p or "&path=" in p:
        m = re.search(r"[?&]path=([^&#]+)", p)
        if not m:
            break
        p = unquote(m.group(1))
    if p.lower().startswith("file:///"):
        p = unquote(p[8:])
    elif p.lower().startswith("file://"):
        p = unquote(p[7:])
    p = p.split("#", 1)[0].split("?", 1)[0]
    return os.path.normpath(p) if p else ""


def _classify_extension(file_path: str):
    base = os.path.basename(file_path)
    base_low = base.lower()
    ext = os.path.splitext(base_low)[1]

    if ext == ".pdf":
        return "pdf", "pdf", False
    if ext == ".docx":
        return "docx", "docx", False
    if ext in (".mmd", ".mermaid"):
        return "md", "mermaid", ext in MONACO_EDITABLE_EXTS
    if ext in (".md", ".markdown", ".mdx") or base_low == "readme":
        return "md", "markdown", ext in MONACO_EDITABLE_EXTS
    if ext in (".html", ".htm"):
        return "html", "html", ext in MONACO_EDITABLE_EXTS
    if base_low in CODE_BASENAMES:
        return "code", CODE_BASENAMES[base_low], ext in MONACO_EDITABLE_EXTS
    if ext in CODE_LANG_MAP:
        return "code", CODE_LANG_MAP[ext], ext in MONACO_EDITABLE_EXTS
    if ext in BINARY_SKIP_EXTS:
        return "binary", "", False
    return "txt", "plaintext", ext in MONACO_EDITABLE_EXTS


def _read_text_file_safe(file_path: str):
    """
    Reads an arbitrary text or source file safely.
    Returns (text_content, is_binary, error_msg).
    """
    size = os.path.getsize(file_path)
    if size > MAX_TEXT_BYTES:
        return None, False, f"File is too large ({size // (1024 * 1024)} MB). Maximum text size is 15 MB."

    with open(file_path, "rb") as f:
        raw = f.read()

    if not raw:
        return "", False, None

    # Check BOMs before null-byte binary check (UTF-16 files legitimately contain null bytes)
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        try:
            return raw.decode("utf-16"), False, None
        except Exception:
            pass
    if raw.startswith(b"\xef\xbb\xbf"):
        return raw.decode("utf-8-sig", errors="replace"), False, None

    sample = raw[:8192]
    if b"\x00" in sample:
        return None, True, "Binary file cannot be opened as readable text."

    for enc in ("utf-8", "cp1252", "latin-1"):
        try:
            return raw.decode(enc), False, None
        except UnicodeDecodeError:
            continue

    return raw.decode("utf-8", errors="replace"), False, None


def _extract_docx_content(file_path: str):
    """Extracts semantic HTML and plain text from a .docx file in document order."""
    import docx
    from docx.oxml.ns import qn

    doc = docx.Document(file_path)
    para_map = {p._element: p for p in doc.paragraphs}
    table_map = {t._element: t for t in doc.tables}

    html_parts = []
    text_parts = []
    in_list = None  # 'ul' | 'ol' | None

    def _close_list():
        nonlocal in_list
        if in_list:
            html_parts.append(f"</{in_list}>")
            in_list = None

    def _format_runs(para) -> str:
        chunks = []
        for run in para.runs:
            t = html_lib.escape(run.text or "")
            if not t:
                continue
            if run.bold:
                t = f"<strong>{t}</strong>"
            if run.italic:
                t = f"<em>{t}</em>"
            chunks.append(t)
        return "".join(chunks) or html_lib.escape(para.text or "")

    for child in doc.element.body.iterchildren():
        tag = child.tag
        if tag == qn("w:p"):
            para = para_map.get(child)
            if not para:
                continue
            raw_txt = (para.text or "").strip()
            if not raw_txt:
                _close_list()
                continue

            style_name = (para.style.name if para.style and para.style.name else "").lower()
            inline_html = _format_runs(para)
            text_parts.append(raw_txt)

            heading_match = re.search(r"(?:heading|titolo)\s*([1-6])", style_name)
            if heading_match:
                _close_list()
                lvl = int(heading_match.group(1))
                html_parts.append(f"<h{lvl}>{inline_html}</h{lvl}>")
            elif "title" in style_name:
                _close_list()
                html_parts.append(f"<h1>{inline_html}</h1>")
            elif "list bullet" in style_name or "bullet" in style_name:
                if in_list != "ul":
                    _close_list()
                    html_parts.append("<ul>")
                    in_list = "ul"
                html_parts.append(f"<li>{inline_html}</li>")
            elif "list number" in style_name or "number" in style_name:
                if in_list != "ol":
                    _close_list()
                    html_parts.append("<ol>")
                    in_list = "ol"
                html_parts.append(f"<li>{inline_html}</li>")
            elif "quote" in style_name:
                _close_list()
                html_parts.append(f"<blockquote><p>{inline_html}</p></blockquote>")
            else:
                _close_list()
                html_parts.append(f"<p>{inline_html}</p>")

        elif tag == qn("w:tbl"):
            _close_list()
            tbl = table_map.get(child)
            if not tbl or not tbl.rows:
                continue
            rows_html = []
            for r_idx, row in enumerate(tbl.rows):
                cells_txt = []
                cell_tag = "th" if r_idx == 0 else "td"
                cells_html = []
                for cell in row.cells:
                    c_txt = " ".join(p.text.strip() for p in cell.paragraphs if p.text.strip())
                    if c_txt:
                        cells_txt.append(c_txt)
                    cells_html.append(f"<{cell_tag}>{html_lib.escape(c_txt)}</{cell_tag}>")
                if cells_txt:
                    text_parts.append(" — ".join(cells_txt) + ".")
                rows_html.append("<tr>" + "".join(cells_html) + "</tr>")
            if rows_html:
                head = f"<thead>{rows_html[0]}</thead>"
                body = f"<tbody>{''.join(rows_html[1:])}</tbody>" if len(rows_html) > 1 else ""
                html_parts.append(f"<table>{head}{body}</table>")

    _close_list()
    return "\n".join(html_parts), "\n\n".join(text_parts)


def _list_sibling_files(target_file: str, limit: int = 250):
    folder = os.path.dirname(os.path.abspath(target_file))
    target_norm = os.path.normcase(os.path.abspath(target_file))
    siblings = []
    if not os.path.isdir(folder):
        return [], -1

    try:
        entries = sorted(os.listdir(folder), key=_natural_sort_key)
    except Exception:
        return [], -1

    for name in entries:
        if name.startswith(".") and name.lower() not in CODE_BASENAMES:
            continue
        full = os.path.join(folder, name)
        if not os.path.isfile(full):
            continue
        doc_type, lang, _ = _classify_extension(full)
        if doc_type == "binary":
            continue
        siblings.append({
            "name": name,
            "path": full.replace("\\", "/"),
            "ext": os.path.splitext(name)[1].lower().lstrip("."),
            "doc_type": doc_type,
            "language": lang,
        })
        if len(siblings) >= limit:
            break

    cur_idx = -1
    for i, item in enumerate(siblings):
        if os.path.normcase(os.path.abspath(item["path"])) == target_norm:
            cur_idx = i
            break
    return siblings, cur_idx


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

    def _normalize_text_for_speech_py(raw_text: str, code_block_mode: str = "announce") -> str:
        """Cleans Markdown tokens, URLs, table borders, and code blocks for natural speech."""
        if not raw_text:
            return ""
        s = raw_text.replace("\r\n", "\n")

        def _repl_fence(m):
            lang = (m.group(1) or "").strip()
            code = (m.group(2) or "").strip()
            lines = len(code.split("\n")) if code else 1
            if code_block_mode == "skip":
                return " "
            if code_block_mode == "read" or lines <= 2:
                return f" {code} "
            return f" Code block{(' in ' + lang) if lang else ''}, {lines} lines. "

        s = re.sub(r"```([a-zA-Z0-9_+\-]*)[^\n]*\n([\s\S]*?)```", _repl_fence, s)
        s = re.sub(r"\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]", lambda m: m.group(1).capitalize() + ": ", s, flags=re.IGNORECASE)
        s = re.sub(r"!\[([^\]]*)\]\([^)]+\)", lambda m: f"Image: {m.group(1)}. " if m.group(1) else "", s)
        s = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", s)
        s = re.sub(r"\b(?:https?|file)://[^\s<>)\"']+", "link", s, flags=re.IGNORECASE)
        s = re.sub(r"^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$", " ", s, flags=re.MULTILINE)
        s = re.sub(r"^\s*[-*_]{3,}\s*$", " ", s, flags=re.MULTILINE)
        s = re.sub(r"^\s*#{1,6}\s+", "", s, flags=re.MULTILINE)
        s = re.sub(r"^\s*>\s?", "", s, flags=re.MULTILINE)
        s = re.sub(r"^\s*[-*+]\s+\[[xX ]\]\s+", "", s, flags=re.MULTILINE)
        s = re.sub(r"^\s*[-*+]\s+", "", s, flags=re.MULTILINE)
        s = re.sub(r"\*{1,3}([^*]+)\*{1,3}", r"\1", s)
        s = re.sub(r"__([^_]+)__", r"\1", s)
        s = re.sub(r"~~([^~]+)~~", r"\1", s)
        s = re.sub(r"`([^`]+)`", r"\1", s)
        s = re.sub(r"\s*\|\s*", ", ", s)
        s = re.sub(r"\s*(?:->|=>|→|⟶)\s*", ", ", s)
        s = re.sub(r"[─━│┃┌┐└┘├┤┬┴┼═║╔╦╗╠╬╣╚╩╝]", " ", s)
        s = re.sub(r"\s+", " ", s).strip()
        return s

    def _build_voice_cfg_and_overrides(overrides_req: dict = None):
        """Builds (voice_cfg, session_overrides) honoring docreader_config.json and optional request overrides."""
        req = overrides_req or {}
        cfg = get_config()
        preset_id = (req.get("preset_id") or cfg.get("hecos_preset") or "current").strip()
        engine_req = (req.get("engine") or cfg.get("audio_engine") or "").strip().lower()
        voice_req = (req.get("voice") or cfg.get("audio_voice") or "").strip()
        audio_preset_req = (req.get("audio_preset") or cfg.get("audio_preset") or "").strip()
        speed = float(req.get("speed") or req.get("rate") or cfg.get("default_rate") or 1.0)

        from hecos.core.audio.device_manager import get_audio_config
        from hecos.core.global_presets import get_soul, get_active_soul_id

        voice_cfg = get_audio_config()
        session_overrides = {}

        target_soul = None
        if preset_id and preset_id not in ("none", "custom"):
            if preset_id == "current":
                active_id = get_active_soul_id("global")
                if active_id:
                    target_soul = get_soul(active_id)
            else:
                target_soul = get_soul(preset_id)

        if target_soul and target_soul.voice:
            session_overrides = target_soul.voice.model_dump(exclude_unset=True)
        else:
            ai_cfg = cfg_mgr.config.get("ai", {}) if (cfg_mgr and hasattr(cfg_mgr, "config")) else {}
            session_overrides = {
                "tts_engine": ai_cfg.get("tts_engine"),
                "tts_voice": ai_cfg.get("tts_voice"),
            }
            session_overrides.update(ai_cfg.get("voice_overrides", {}))

        if engine_req and engine_req not in ("auto", "browser"):
            session_overrides["tts_engine"] = engine_req

        active_eng = (session_overrides.get("tts_engine") or voice_cfg.get("active_engine", "kokoro")).lower()

        if audio_preset_req:
            if "kokoro" in active_eng:
                session_overrides["kokoro_preset"] = audio_preset_req
                k_presets = voice_cfg.get("kokoro_presets", {})
                if audio_preset_req in k_presets:
                    p_data = k_presets[audio_preset_req]
                    if p_data.get("voice"):
                        session_overrides["kokoro_voice"] = p_data["voice"]
                    if p_data.get("blend_voice") is not None:
                        session_overrides["kokoro_blend_voice"] = p_data["blend_voice"]
                    if p_data.get("speed"):
                        session_overrides["kokoro_speed"] = p_data["speed"]
                    if p_data.get("alpha") is not None:
                        session_overrides["kokoro_alpha"] = p_data["alpha"]
                    if p_data.get("beta") is not None:
                        session_overrides["kokoro_beta"] = p_data["beta"]
                    if p_data.get("sentence_silence") is not None:
                        session_overrides["kokoro_silence"] = p_data["sentence_silence"]
            elif "xtts" in active_eng:
                session_overrides["xtts_preset"] = audio_preset_req
            elif "fish" in active_eng:
                session_overrides["fish_speech_preset"] = audio_preset_req

        if voice_req and voice_req != "default":
            session_overrides["tts_voice"] = voice_req
            if "kokoro" in active_eng:
                session_overrides["kokoro_voice"] = voice_req
            elif "xtts" in active_eng:
                session_overrides["speaker_wav"] = voice_req
                session_overrides["xtts_speaker_wav"] = voice_req
            elif "fish" in active_eng:
                session_overrides["fish_reference_audio"] = voice_req
            elif "piper" in active_eng:
                model_val = voice_req if voice_req.endswith(".onnx") else f"{voice_req}.onnx"
                session_overrides["onnx_model"] = model_val
                session_overrides["piper_model"] = model_val
                session_overrides["tts_voice"] = model_val

        if speed and speed != 1.0:
            if "kokoro" in active_eng:
                session_overrides["kokoro_speed"] = speed
            elif "xtts" in active_eng:
                session_overrides["xtts_speed"] = speed
            elif "piper" in active_eng:
                session_overrides["piper_speed"] = speed

        voice_cfg["session_overrides"] = session_overrides
        return voice_cfg, session_overrides

    def _synthesize_tts_audio(text: str, overrides_req: dict = None):
        """Synthesizes TTS audio file for WebUI playback and returns (wav_path, audio_id)."""
        from hecos.modules.web_ui.routes_chat_tts import generate_voice_file
        voice_cfg, _ = _build_voice_cfg_and_overrides(overrides_req)
        return generate_voice_file(text, voice_cfg)

    _bg_state = {"speaking": False, "gen": 0}

    def _is_background_speaking() -> bool:
        if _bg_state["speaking"]:
            return True
        try:
            from hecos.core.audio import voice
            return bool(voice.is_speaking)
        except Exception:
            return False

    def _on_external_stop(source: str = "hotkey"):
        _bg_state["speaking"] = False
        _bg_state["gen"] += 1
        try:
            from hecos.core.audio import voice
            voice.stop_voice()
        except Exception:
            pass
        if sys.platform == "win32":
            try:
                import winsound
                winsound.PlaySound(None, winsound.SND_PURGE)
            except Exception:
                pass
        sm = _resolve_sm()
        if sm is not None:
            sm.add_event("docreader_stop", {"source": source})

    def _on_external_speak(text: str, source: str = "hotkey"):
        """
        Speaks captured selection / clipboard directly via Hecos native Python audio in background.
        Zero browser window required, zero Chrome autoplay restrictions, zero focus change.
        """
        cfg = get_config()
        clean_text = _normalize_text_for_speech_py(text, cfg.get("code_block_mode", "announce"))
        if not clean_text:
            return

        # Stop any active background or browser Reader audio before starting new speech
        _on_external_stop("preempt")

        my_gen = _bg_state["gen"]

        def _bg_worker():
            _bg_state["speaking"] = True
            sm = _resolve_sm()
            if sm is not None:
                sm.add_event("docreader_bg_status", {
                    "reading": True,
                    "source": source,
                    "preview": clean_text[:220],
                })
            try:
                _, session_overrides = _build_voice_cfg_and_overrides()
                from hecos.core.audio import voice
                voice.speak(clean_text, session_overrides=session_overrides)
            except Exception as exc:
                logger.error(f"[DocReader] Native background speak error: {exc}")
            finally:
                if _bg_state["gen"] == my_gen:
                    _bg_state["speaking"] = False
                    sm2 = _resolve_sm()
                    if sm2 is not None:
                        sm2.add_event("docreader_bg_status", {"reading": False})

        threading.Thread(target=_bg_worker, name="docreader-bg-speak", daemon=True).start()

    def _sync_hotkey_service(cfg_data: dict):
        if not hk_mod:
            return
        try:
            svc = hk_mod.get_hotkey_service(logger)
            svc.configure(
                enabled=bool(cfg_data.get("enabled", True) and cfg_data.get("global_hotkey_enabled", True)),
                read_combo=cfg_data.get("hotkey_read_selection", "ctrl+alt+space"),
                stop_combo=cfg_data.get("hotkey_stop", "ctrl+alt+s"),
                clipboard_watch=bool(cfg_data.get("clipboard_watch", False)),
                on_speak=_on_external_speak,
                on_stop=_on_external_stop,
                is_speaking_fn=_is_background_speaking,
            )
        except Exception as exc:
            logger.warning(f"[DocReader] Could not configure hotkey service: {exc}")

    # Configure global hotkeys immediately
    _sync_hotkey_service(get_config())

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
                _sync_hotkey_service(current_config)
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

            resolved = clean_path
            if os.path.isdir(resolved):
                for idx_name in ("README.md", "README_INDEX.md", "index.md", "index.html", "readme.md"):
                    cand_idx = os.path.join(resolved, idx_name)
                    if os.path.isfile(cand_idx):
                        resolved = cand_idx
                        break

            if not os.path.isfile(resolved):
                # Fallback lookup across standard Hecos media folders
                base_hecos = os.path.normpath(os.path.join(plugin_path, "..", "..", ".."))
                bname = os.path.basename(clean_path)
                for sub in ("documents", "workspace", "action_plans"):
                    cand = os.path.join(base_hecos, "hecos", "media", sub, bname)
                    if os.path.isfile(cand):
                        resolved = cand
                        break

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
                pass  # Loaded visually via PDF.js and /api/local_file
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

            # Persist last_folder quietly on backend as well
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
            base_hecos = os.path.normpath(os.path.join(plugin_path, "..", "..", ".."))
            folders = []
            seen = set()

            def _add_folder(label: str, icon: str, raw_dir: str):
                if not raw_dir or not os.path.isdir(raw_dir):
                    return
                abs_d = os.path.abspath(raw_dir)
                key = os.path.normcase(abs_d)
                if key in seen:
                    return
                seen.add(key)
                folders.append({
                    "label": label,
                    "icon": icon,
                    "path": abs_d,
                })

            # 1. Media root is ALWAYS the first Quick Folder
            _add_folder("Media", "fa-folder-open", os.path.join(base_hecos, "hecos", "media"))

            if cfg.get("last_folder"):
                _add_folder("Last Folder", "fa-history", cfg["last_folder"])

            # Detect Antigravity brain directory (most recently active conversation + root)
            ag_brain = os.path.expanduser(os.path.join("~", ".gemini", "antigravity", "brain"))
            if os.path.isdir(ag_brain):
                try:
                    conv_dirs = [
                        os.path.join(ag_brain, d)
                        for d in os.listdir(ag_brain)
                        if os.path.isdir(os.path.join(ag_brain, d)) and not d.startswith(".")
                    ]
                    if conv_dirs:
                        latest_conv = max(conv_dirs, key=lambda p: os.path.getmtime(p))
                        _add_folder("Antigravity (Latest)", "fa-wand-magic-sparkles", latest_conv)
                except Exception:
                    pass
                _add_folder("Antigravity Brain", "fa-brain", ag_brain)

            _add_folder("Documents", "fa-file-alt", os.path.join(base_hecos, "hecos", "media", "documents"))
            _add_folder("Action Plans", "fa-list-check", os.path.join(base_hecos, "hecos", "media", "action_plans"))
            _add_folder("Coding Workspace", "fa-code", os.path.join(base_hecos, "hecos", "media", "workspace"))
            _add_folder("Hecos Root", "fa-folder-tree", base_hecos)

            return jsonify({"ok": True, "folders": folders})
        except Exception as exc:
            logger.error(f"[DocReader] Quick folders error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    # ── OS Clipboard & External Speak API (for Mini-Player & Anywhere Reading) ─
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
            _on_external_speak(text, source=body.get("source") or "api")
            return jsonify({"ok": True})
        except Exception as exc:
            logger.error(f"[DocReader] Speak text API error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    @app.route("/hecos/api/plugins/document_reader/stop", methods=["POST"])
    @app.route("/api/document_reader/stop", methods=["POST"])
    def post_docreader_stop_api():
        try:
            _on_external_stop("ui_stop")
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
                _sync_hotkey_service(cfg)
                return jsonify({"ok": True})
            return jsonify({"ok": False, "error": "Restore save failed"}), 500
        except Exception as exc:
            logger.error(f"[DocReader] Restore error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    # ── Hecos Presets List API ────────────────────────────────────────────────
    @app.route("/hecos/api/plugins/document_reader/presets", methods=["GET"])
    @app.route("/api/document_reader/presets", methods=["GET"])
    def get_docreader_presets_api():
        try:
            from hecos.core.global_presets import list_souls, get_active_soul_id, get_soul
            from hecos.core.audio.device_manager import get_audio_config
            from hecos.core.audio.tts_manager import TTSManager

            active_id = get_active_soul_id("global") or "urania_9800_gp"
            active_name = "Current Active Voice"
            if active_id:
                s = get_soul(active_id)
                if s and s.meta and s.meta.name:
                    active_name = s.meta.name

            souls = list_souls()
            items = []
            for s in souls:
                engine = (s.voice.tts_engine if s.voice and s.voice.tts_engine else "local").upper()
                voice = s.voice.tts_voice if s.voice and s.voice.tts_voice else ""
                items.append({
                    "id": s.meta.id,
                    "name": s.meta.name,
                    "engine": engine,
                    "voice": voice,
                })
            items.sort(key=lambda x: x["name"].lower())

            acfg = get_audio_config()
            active_engine = acfg.get("active_engine", "kokoro")

            kokoro_presets = list(acfg.get("kokoro_presets", {}).keys())
            xtts_presets = list(acfg.get("xtts_presets", {}).keys())
            fish_presets = list(acfg.get("fish_speech_presets", {}).keys())

            voices = {}
            for eng in ["kokoro", "piper", "xtts2", "fish_speech"]:
                try:
                    voices[eng] = TTSManager.get_available_voices(eng)
                except Exception:
                    voices[eng] = {}

            return jsonify({
                "ok": True,
                "active_preset_id": active_id,
                "active_preset_name": active_name,
                "active_engine": active_engine,
                "presets": items,
                "audio_presets": {
                    "kokoro": kokoro_presets,
                    "xtts2": xtts_presets,
                    "fish_speech": fish_presets,
                },
                "voices": voices,
            })
        except Exception as exc:
            logger.error(f"[DocReader] GET presets error: {exc}")
            return jsonify({"ok": False, "error": str(exc)}), 500

    # ── Hecos Neural TTS Synthesis API ─────────────────────────────────────────
    @app.route("/hecos/api/plugins/document_reader/tts", methods=["POST"])
    @app.route("/api/document_reader/tts", methods=["POST"])
    def post_docreader_tts_api():
        try:
            data = request.get_json(force=True) or {}
            text = (data.get("text") or "").strip()
            if not text:
                return jsonify({"ok": False, "error": "Empty text"}), 400

            _, audio_id = _synthesize_tts_audio(text, data)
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

    # ── Static File Server for plugin ─────────────────────────────────────────
    @app.route("/hecos/api/plugins/document_reader/static/<path:filename>")
    def get_docreader_static(filename):
        static_folder = os.path.join(plugin_path, "web", "static")
        return send_from_directory(static_folder, filename)

    # ── Chat Auto-Injection ───────────────────────────────────────────────────
    _CHAT_MARKER = b"HECOS_ROOM_CHAT_V2_ACTIVE"

    def _build_inject_scripts() -> bytes:
        try:
            static_root = os.path.join(plugin_path, "web", "static")
            mtimes = []
            for r, _, files in os.walk(static_root):
                for fn in files:
                    mtimes.append(int(os.path.getmtime(os.path.join(r, fn))))
            ver = str(max(mtimes)) if mtimes else "111"
        except Exception:
            ver = "111"
        return (
            "\n<!-- Hecos Document Reader Plugin v1.3.4 -->"
            "\n<link rel=\"stylesheet\" href=\"/static/vendor/github-dark.min.css\">"
            f"\n<link rel=\"stylesheet\" href=\"/hpm_plugin/document_reader/web/static/css/document_reader.css?t={ver}\">"
            "\n<script src=\"https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js\"></script>"
            "\n<script src=\"/static/vendor/highlight.min.js\"></script>"
            f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/docreader_state.js?t={ver}\"></script>"
            f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/docreader_loader.js?t={ver}\"></script>"
            f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/docreader_audio.js?t={ver}\"></script>"
            f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/docreader_ui_overlay.js?t={ver}\"></script>"
            f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/docreader_ui_popovers.js?t={ver}\"></script>"
            f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/docreader_ui_presets.js?t={ver}\"></script>"
            f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/docreader_ui_segmenter.js?t={ver}\"></script>"
            f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/docreader_ui_renderer.js?t={ver}\"></script>"
            f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/docreader_ui.js?t={ver}\"></script>"
            f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/docreader_miniplayer.js?t={ver}\"></script>"
            f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/document_reader.js?t={ver}\"></script>"
            f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/document_reader_chat.js?t={ver}\"></script>"
            "\n<script>"
            "\n  window.openDocReader = function(path) {"
            "\n    if (window.DocReader && typeof window.DocReader.open === \"function\") {"
            "\n      window.DocReader.open(path);"
            "\n    }"
            "\n  };"
            "\n</script>"
            "\n<!-- /Document Reader -->"
        ).encode("utf-8")

    @app.after_request
    def _docreader_inject_hook(response):
        try:
            cfg = get_config()
            if not cfg.get("enabled", True):
                return response
            ct = response.content_type or ""
            if "text/html" not in ct:
                return response
            data = response.get_data()
            if _CHAT_MARKER in data and b"document_reader.js" not in data:
                close_body = b"</body>"
                if close_body in data:
                    injected = _build_inject_scripts()
                    data = data.replace(close_body, injected + b"\n" + close_body, 1)
                    response.set_data(data)
                    if response.content_length:
                        response.content_length = len(data)
        except Exception as e:
            logger.debug(f"[DocReader] Injection skipped: {e}")
        return response

    logger.info("[DocReader] Autonomous routes, universal inspector, and global hotkeys registered.")


register_routes = init_plugin_routes
