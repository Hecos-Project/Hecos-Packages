"""
Extension: Hecos Code Editor
Parent: DRIVE
Description: Serves a Monaco (VS Code) editor UI for reading and saving files in the Drive.
Routes registered: /drive/editor, /drive/api/editor/read, /drive/api/editor/save, /drive/api/editor/create,
plus modular sub-routes in routes_git.py and routes_ide.py.
"""

import os
import importlib
import importlib.util
from flask import request, jsonify, render_template, abort, Blueprint
from flask_login import login_required, current_user

try:
    from hecos.core.logging import logger
except ImportError:
    class _L:
        def info(self, *a): print("[EDITOR]", *a)
        def error(self, *a): print("[EDITOR ERR]", *a)
        def debug(self, *a, **kw): pass
    logger = _L()


def _actor_name() -> str:
    """Returns authenticated username safely even when Flask LOGIN_DISABLED is active."""
    return str(getattr(current_user, "username", None) or "anonymous")


# Declare the Editor Blueprint
# We use a unique name 'hecos_editor' to avoid internal Flask collisions
editor_bp = Blueprint(
    "hecos_editor",
    __name__,
    template_folder="templates",
    static_folder="static",
    static_url_path="/editor_static",
)


@editor_bp.after_request
def add_no_cache(response):
    """Prevent the browser from caching editor statics (CSS/JS) between versions."""
    if "/editor_static/" in response.headers.get("Content-Location", ""):
        pass  # headers already set by Flask for these
    response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
    response.headers["Pragma"] = "no-cache"
    response.headers["Expires"] = "0"
    return response


# === Constants ===
# File extensions that Monaco can provide syntax highlighting for
EDITABLE_EXTENSIONS = {
    ".py", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".json", ".yaml", ".yml", ".toml",
    ".html", ".htm", ".css", ".scss", ".sh", ".bat", ".cmd", ".ps1",
    ".md", ".mmd", ".mermaid", ".txt", ".ini", ".cfg", ".conf", ".log", ".sql",
    ".xml", ".csv", ".env",
}

# Map extension → Monaco language ID
LANG_MAP = {
    ".py": "python",   ".js": "javascript",  ".mjs": "javascript", ".cjs": "javascript",
    ".jsx": "javascript", ".ts": "typescript", ".tsx": "typescript",
    ".json": "json",   ".yaml": "yaml",       ".yml": "yaml",
    ".toml": "ini",    ".html": "html",       ".htm": "html",
    ".css": "css",     ".scss": "scss",       ".sh": "shell",
    ".bat": "bat",     ".cmd": "bat",         ".ps1": "powershell",  ".md": "markdown",
    ".mmd": "mermaid", ".mermaid": "mermaid",
    ".sql": "sql",     ".txt": "plaintext",   ".ini": "ini",       ".cfg": "ini",
    ".conf": "ini",    ".log": "plaintext",   ".xml": "xml",
    ".csv": "plaintext", ".env": "plaintext",
}

_FORBIDDEN_PREFIXES = (
    os.environ.get("SystemRoot", "C:\\Windows"),
    "C:\\Windows",
    "/etc", "/bin", "/sbin", "/usr/bin",
)


def _is_safe_editor_path(abs_path: str) -> bool:
    norm = os.path.abspath(abs_path).lower()
    for forbidden in _FORBIDDEN_PREFIXES:
        if forbidden and norm.startswith(os.path.abspath(forbidden).lower()):
            return False
    return True


def _get_config() -> dict:
    """Reads editor config from ConfigManager, falling back to manifest defaults."""
    defaults = {
        "enabled": True,
        "max_file_size_kb": 1024,
        "theme": "vs-dark",
        "word_wrap": True,
        "spell_check": False,
    }
    try:
        try:
            from hecos.app.config import ConfigManager
        except ImportError:
            from app.config import ConfigManager
        cfg = ConfigManager()
        conf = cfg.config.get("plugins", {}).get("DRIVE", {}).get("editor", {})
        for k, v in conf.items():
            if k in defaults:
                defaults[k] = v
    except Exception:
        pass
    return defaults


def _safe_path(root: str, rel_path: str) -> str | None:
    """
    Resolves a relative path against the drive root, OR accepts an absolute path
    directly to allow navigating across different disks.
    Returns None if malicious path traversal is detected.
    """
    import sys

    if os.path.isabs(rel_path) or (sys.platform == "win32" and ":" in rel_path):
        candidate = os.path.abspath(os.path.normpath(rel_path))
        drive_root = os.path.splitdrive(candidate)[0] + os.sep
        if not candidate.startswith(drive_root) or not _is_safe_editor_path(candidate):
            return None
        return candidate

    candidate = os.path.normpath(os.path.join(root, rel_path.lstrip("/\\")))
    candidate = os.path.abspath(candidate)
    root_abs = os.path.abspath(root)
    if not candidate.startswith(root_abs) or not _is_safe_editor_path(candidate):
        return None
    return candidate


def _get_drive_root() -> str:
    """Gets the Drive root folder, defaulting to C:\\ on Windows if not set."""
    try:
        try:
            from hecos.app.config import ConfigManager
        except ImportError:
            from app.config import ConfigManager
        cfg = ConfigManager()
        root = cfg.get_plugin_config("DRIVE", "root_dir", "")
    except Exception:
        root = ""

    if not isinstance(root, str) or not root.strip():
        import sys
        root = "C:\\" if sys.platform == "win32" else "/"

    return os.path.abspath(root)


def _load_sibling_module(mod_name: str):
    """Imports sibling editor modules safely across package or dynamic extension loads."""
    try:
        if __package__:
            return importlib.import_module(f".{mod_name}", package=__package__)
        return importlib.import_module(f"hecos.modules.drive.extensions.editor.{mod_name}")
    except Exception:
        mod_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), f"{mod_name}.py")
        spec = importlib.util.spec_from_file_location(f"hecos_editor_{mod_name}", mod_path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod


def _load_ide_services():
    return _load_sibling_module("ide_services")


def _register_editor_submodules() -> None:
    """Attaches Git/Watch and Explorer/Search/Diagnostics/Shell routes to editor_bp once."""
    if getattr(editor_bp, "_hecos_subroutes_loaded", False):
        return
    ctx = {
        "get_drive_root": _get_drive_root,
        "safe_path": _safe_path,
        "get_config": _get_config,
        "actor_name": _actor_name,
        "load_ide_services": _load_ide_services,
        "editable_extensions": EDITABLE_EXTENSIONS,
        "logger": logger,
    }
    _load_sibling_module("routes_git").register_git_routes(editor_bp, ctx)
    _load_sibling_module("routes_ide").register_ide_routes(editor_bp, ctx)
    editor_bp._hecos_subroutes_loaded = True


def init_routes(app):
    """Register editor routes on the Flask app."""
    cfg = _get_config()
    if not cfg.get("enabled", True):
        logger.info("[Editor] Extension disabled in config. Skipping route registration.")
        return

    _register_editor_submodules()
    lm = getattr(app, "login_manager", None)
    if lm is not None and getattr(lm, "_user_callback", None) is None and getattr(lm, "_request_callback", None) is None:
        lm.user_loader(lambda _uid: None)
    if "hecos_editor" not in app.blueprints:
        app.register_blueprint(editor_bp)
        logger.info("[Editor] Blueprint 'hecos_editor' registered.")


# ─── CORE EDITOR ROUTES ──────────────────────────────────────────────────────

def _resolve_workspace_root(drive_root: str, target_file: str, explicit_ws: str = "") -> str:
    """Resolve the project/folder root shown in Monaco Explorer & Drive back navigation."""
    if explicit_ws:
        cand = _safe_path(drive_root, explicit_ws)
        if cand and os.path.isdir(cand):
            return os.path.abspath(cand).replace("\\", "/")

    norm_file = os.path.abspath(target_file).replace("\\", "/")
    marker = "/hecos/media/workspace/"
    idx = norm_file.lower().find(marker)
    if idx != -1:
        rest = norm_file[idx + len(marker):].strip("/")
        proj_name = rest.split("/", 1)[0] if rest else ""
        if proj_name:
            proj_dir = os.path.abspath(norm_file[:idx + len(marker)] + proj_name)
            if os.path.isdir(proj_dir):
                return proj_dir.replace("\\", "/")

    return os.path.dirname(os.path.abspath(target_file)).replace("\\", "/")


@editor_bp.route("/drive/editor")
@login_required
def drive_editor_page():
    """Renders the Monaco Code Editor page for a given file or workspace directory."""
    rel = request.args.get("path", "").strip()
    explicit_ws = request.args.get("workspace", "").strip()
    if not rel and explicit_ws:
        rel = explicit_ws
    if not rel:
        abort(400)

    root = _get_drive_root()
    target = _safe_path(root, rel)

    if target is None:
        abort(403)
    if not os.path.exists(target) and explicit_ws:
        try:
            from hecos.modules.executor.main import tools as _exec_tools
            ws_default = os.path.abspath(_exec_tools._resolve_workspace_dir())
            if os.path.normcase(os.path.abspath(target)) == os.path.normcase(ws_default):
                os.makedirs(target, exist_ok=True)
        except Exception:
            pass
    if not os.path.exists(target):
        abort(404)

    cfg = _get_config()
    embed = str(request.args.get("embed", "")).strip().lower() in {"1", "true", "yes"}
    nosidebar = str(request.args.get("nosidebar", "")).strip().lower() in {"1", "true", "yes"}
    from urllib.parse import quote

    if os.path.isdir(target):
        workspace_root = os.path.abspath(target).replace("\\", "/")
        if explicit_ws:
            ws_cand = _safe_path(root, explicit_ws)
            if ws_cand and os.path.isdir(ws_cand):
                workspace_root = os.path.abspath(ws_cand).replace("\\", "/")
        norm_target = ""
        lang = "plaintext"
        filename = os.path.basename(workspace_root.rstrip("/")) or workspace_root
        open_tab_url = f"/drive/editor?workspace={quote(workspace_root, safe='')}"
        drive_back_url = f"/drive?root={quote(workspace_root, safe='')}"
    else:
        ext = os.path.splitext(target)[1].lower()
        if ext not in EDITABLE_EXTENSIONS:
            abort(415)

        lang = LANG_MAP.get(ext, "plaintext")
        filename = os.path.basename(target)
        workspace_root = _resolve_workspace_root(root, target, explicit_ws=explicit_ws)
        norm_target = os.path.abspath(target).replace("\\", "/")
        open_tab_url = f"/drive/editor?path={quote(norm_target, safe='')}&workspace={quote(workspace_root, safe='')}"
        drive_back_url = f"/drive?root={quote(workspace_root, safe='')}"

    mermaid_enabled = False
    try:
        from hecos.core.package_manager import is_mermaid_enabled
        mermaid_enabled = is_mermaid_enabled()
    except Exception:
        pass

    docreader_enabled = False
    try:
        hecos_root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", ".."))
        docreader_dir = os.path.join(hecos_root, "hpm", "document_reader")
        docreader_enabled = os.path.isdir(docreader_dir)
    except Exception:
        pass

    return render_template(
        "editor.html",
        file_path=norm_target,
        filename=filename,
        language=lang,
        theme=cfg["theme"],
        word_wrap="on" if cfg["word_wrap"] else "off",
        spell_check=cfg["spell_check"],
        embed=embed,
        nosidebar=nosidebar,
        workspace_root=workspace_root,
        open_tab_url=open_tab_url,
        drive_back_url=drive_back_url,
        editable_exts=sorted(e.lstrip(".") for e in EDITABLE_EXTENSIONS),
        mermaid_enabled=mermaid_enabled,
        docreader_enabled=docreader_enabled,
    )


@editor_bp.route("/drive/api/editor/read")
@login_required
def drive_editor_read():
    """
    GET /drive/api/editor/read?path=<rel>
    Returns file content as JSON for the Monaco editor to load.
    """
    rel = request.args.get("path", "")
    root = _get_drive_root()
    target = _safe_path(root, rel)

    if target is None:
        return jsonify({"ok": False, "error": "Path not allowed."}), 403
    if not os.path.isfile(target):
        return jsonify({"ok": False, "error": "File not found."}), 404

    cfg = _get_config()
    max_bytes = cfg["max_file_size_kb"] * 1024
    size = os.path.getsize(target)

    if size > max_bytes:
        return jsonify({
            "ok": False,
            "error": f"File too large ({size // 1024} KB). Limit is {cfg['max_file_size_kb']} KB.",
        }), 413

    try:
        with open(target, "r", encoding="utf-8", errors="replace") as f:
            content = f.read()

        ext = os.path.splitext(target)[1].lower()
        lang = LANG_MAP.get(ext, "plaintext")
        st = os.stat(target)
        git_info = {"has_git": False, "status": "", "base_content": None, "base_label": ""}
        try:
            from hecos.modules.executor.git_tools import get_git_file_baseline
            git_info = get_git_file_baseline(target, max_bytes=max_bytes)
        except Exception:
            pass
        diagnostics = []
        try:
            diagnostics = _load_ide_services().collect_file_diagnostics(target, content)
        except Exception:
            diagnostics = []
        logger.debug(f"[EDITOR] Read: {target} ({size} bytes, lang={lang})")

        return jsonify({
            "ok": True,
            "content": content,
            "language": lang,
            "size_kb": round(size / 1024, 1),
            "mtime_ns": st.st_mtime_ns,
            "git_status": git_info.get("status", ""),
            "base_content": git_info.get("base_content"),
            "base_label": git_info.get("base_label", ""),
            "diagnostics": diagnostics,
        })
    except Exception as e:
        logger.error(f"[EDITOR] read error: {e}")
        return jsonify({"ok": False, "error": str(e)}), 500


@editor_bp.route("/drive/api/editor/save", methods=["POST"])
@login_required
def drive_editor_save():
    """
    POST /drive/api/editor/save
    JSON body: {"path": "<rel>", "content": "<new content>"}
    Writes the modified content back to disk atomically.
    """
    data = request.get_json(force=True) or {}
    rel = data.get("path", "")
    content = data.get("content", "")

    if not rel:
        return jsonify({"ok": False, "error": "Missing path."}), 400

    root = _get_drive_root()
    target = _safe_path(root, rel)

    if target is None:
        return jsonify({"ok": False, "error": "Path not allowed."}), 403
    if not os.path.isfile(target):
        return jsonify({"ok": False, "error": "Target file does not exist."}), 404

    cfg = _get_config()
    if len(content.encode("utf-8")) > cfg["max_file_size_kb"] * 1024:
        return jsonify({"ok": False, "error": "Content exceeds maximum file size limit."}), 413

    try:
        temp_path = target + ".hecos_editor_tmp"
        with open(temp_path, "w", encoding="utf-8", newline="") as f:
            f.write(content)
        os.replace(temp_path, target)

        logger.info(f"[EDITOR] Saved: {target} ({len(content)} chars) by {_actor_name()}")
        syntax_ok = True
        syntax_message = ""
        try:
            from hecos.modules.executor.dev_tools import check_syntax_tool
            syn_res = check_syntax_tool(target)
            if "SYNTAX ERROR" in syn_res:
                syntax_ok = False
                syntax_message = syn_res
            elif "SYNTAX OK" in syn_res:
                syntax_message = syn_res
        except Exception:
            pass
        diagnostics = []
        try:
            diagnostics = _load_ide_services().collect_file_diagnostics(target, content)
        except Exception:
            diagnostics = []
        return jsonify({
            "ok": True,
            "message": "File saved successfully.",
            "syntax_ok": syntax_ok,
            "syntax_message": syntax_message,
            "diagnostics": diagnostics,
            "mtime_ns": os.stat(target).st_mtime_ns,
        })
    except Exception as e:
        logger.error(f"[EDITOR] save error: {e}")
        if os.path.exists(target + ".hecos_editor_tmp"):
            os.remove(target + ".hecos_editor_tmp")
        return jsonify({"ok": False, "error": str(e)}), 500


@editor_bp.route("/drive/api/editor/create", methods=["POST"])
@login_required
def drive_editor_create():
    """
    POST /drive/api/editor/create
    JSON body: {"dir_path": "<dir>", "name": "<filename>", "content": ""}
    Safely creates a new editable file inside an authorized directory.
    """
    data = request.get_json(silent=True) or {}
    dir_raw = str(data.get("dir_path", "") or "").strip()
    name = str(data.get("name", "") or "").strip()
    content = str(data.get("content", "") or "")

    if not dir_raw or not name or "/" in name or "\\" in name or name in {".", ".."}:
        return jsonify({"ok": False, "error": "Invalid directory or filename."}), 400

    root = _get_drive_root()
    parent = _safe_path(root, dir_raw)
    if parent is None or not os.path.isdir(parent):
        return jsonify({"ok": False, "error": "Target directory not allowed or missing."}), 403

    target = _safe_path(root, os.path.join(parent, name))
    if target is None:
        return jsonify({"ok": False, "error": "File path not allowed."}), 403

    ext = os.path.splitext(target)[1].lower()
    if ext not in EDITABLE_EXTENSIONS:
        return jsonify({"ok": False, "error": f"Extension '{ext or '(none)'}' is not editable in Monaco."}), 415
    if os.path.exists(target):
        return jsonify({"ok": False, "error": f"File already exists: {name}"}), 409

    try:
        with open(target, "w", encoding="utf-8", newline="") as f:
            f.write(content)
        norm_target = os.path.abspath(target).replace("\\", "/")
        logger.info(f"[EDITOR] Created: {norm_target} by {_actor_name()}")
        return jsonify({
            "ok": True,
            "path": norm_target,
            "filename": os.path.basename(target),
            "language": LANG_MAP.get(ext, "plaintext"),
        })
    except Exception as e:
        logger.error(f"[EDITOR] create error: {e}")
        return jsonify({"ok": False, "error": str(e)}), 500


_register_editor_submodules()
