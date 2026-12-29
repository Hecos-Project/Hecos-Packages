"""
Plugin: Hecos Drive — Routes
REST API for the HTTP File Manager.
All routes require authentication.
"""

import os
import shutil
from flask import request, jsonify, send_file, render_template, abort, Blueprint
from flask_login import login_required, current_user
from hecos.core.logging import logger
from hecos.core.system.version import get_version_string

# Declare the Drive Blueprint
# We use a unique name 'hecos_drive' to avoid internal Flask collisions
import sys
import importlib.util
_base_dir = os.path.dirname(os.path.abspath(__file__))

_main_path = os.path.join(_base_dir, "main.py")
_spec = importlib.util.spec_from_file_location("hecos_drive_main", _main_path)
hecos_drive_main = importlib.util.module_from_spec(_spec)
sys.modules["hecos_drive_main"] = hecos_drive_main
_spec.loader.exec_module(hecos_drive_main)

drive_bp = Blueprint(
    "hecos_drive", 
    __name__, 
    template_folder=os.path.join(_base_dir, "templates"),
    static_folder=os.path.join(_base_dir, "static"),
    static_url_path="/drive_static"
)


def _get_quick_links(root_dir: str) -> list:
    """
    Scans well-known Hecos directories and returns a list of groups,
    each with a title, icon, and a list of {name, path} items.
    """
    SCAN_GROUPS = [
        {
            "id":    "system",
            "title": "⚙️ System Config",
            "dirs":  ["hecos/config/data"],
            "exts":  {".yaml", ".yml", ".json"},
            "exclude": {".example"}, 
        },
        {
            "id":    "souls",
            "title": "🧠 Personality Souls",
            "dirs":  ["hecos/personality"],
            "exts":  {".yaml", ".yml"},
        },
        {
            "id":    "routing",
            "title": "🔀 Routing & Overrides",
            "dirs":  ["hecos/config"],
            "exts":  {".yaml", ".yml"},
            "recursive": False, 
        },
        {
            "id":    "gallery",
            "title": "🖼️ Media Gallery",
            "dirs":  ["hecos/media"],
            "exts":  {".jpg", ".jpeg", ".png", ".gif", ".webp", ".mp4"},
            "recursive": False,
        },
        {
            "id":    "env",
            "title": "🔒 Environment & Keys",
            "dirs":  ["hecos"],
            "exts":  {".env"},
            "recursive": False,
        },
    ]

    groups = []
    
    # Manual group for Folder Shortcuts
    groups.append({
        "id": "shortcuts",
        "title": "🚀 Shortcuts",
        "items": [
            {"name": "📁 Media Folder", "path": os.path.normpath(os.path.join(root_dir, "hecos/media")).replace("\\", "/")}
        ]
    })

    for grp in SCAN_GROUPS:
        items = []
        exclude_suffixes = grp.get("exclude", set())
        recursive = grp.get("recursive", True)

        for rel_dir in grp["dirs"]:
            abs_dir = os.path.normpath(os.path.join(root_dir, rel_dir))
            if not os.path.isdir(abs_dir):
                continue

            walk_iter = os.walk(abs_dir) if recursive else [(abs_dir, [], os.listdir(abs_dir))]
            for dirpath, _, filenames in walk_iter:
                for fname in sorted(filenames):
                    ext = os.path.splitext(fname)[1].lower()
                    if ext not in grp["exts"]:
                        continue
                    if any(fname.endswith(s) for s in exclude_suffixes):
                        continue
                    abs_file = os.path.join(dirpath, fname).replace("\\", "/")
                    items.append({"name": fname, "path": abs_file})

        if items:
            groups.append({"id": grp["id"], "title": grp["title"], "items": items})

    return groups


def _safe_path(root: str, rel_path: str) -> str | None:
    """
    Resolves a relative path against the drive root, OR accepts an absolute path 
    directly to allow navigating across different disks (e.g., D:\)
    Returns None if malicious path traversal is detected.
    """
    import sys

    # If the provided path is already absolute (e.g., "D:\folder" or "/mnt")
    if os.path.isabs(rel_path) or (sys.platform == "win32" and ":" in rel_path):
        candidate = os.path.abspath(os.path.normpath(rel_path))
        drive_root = os.path.splitdrive(candidate)[0] + os.sep
        # Prevent traversal above the physical drive root
        if not candidate.startswith(drive_root):
            return None
        return candidate

    # Otherwise, resolve against the configured default root
    candidate = os.path.normpath(os.path.join(root, rel_path.lstrip("/\\")))
    candidate = os.path.abspath(candidate)
    root_abs = os.path.abspath(root)
    
    # Security: path must start with root
    if not candidate.startswith(root_abs):
        return None
    return candidate


def init_drive_routes(app, logger_instance=None):
    """Registers the /drive blueprint on the Flask app."""
    _log = logger_instance or logger
    _log.info("[Drive] Initializing Drive routes...")

    # ─── Load Extensions ────────────────────────────────────────────────────────
    try:
        from hecos.core.system.extension_loader import load_extension_routes, discover_extensions
        plugin_dir = os.path.dirname(os.path.abspath(__file__))
        discover_extensions("DRIVE", plugin_dir)
        load_extension_routes(app, "DRIVE", "editor")
        # Note: media_viewer is no longer a Drive extension.
        # It is now the standalone 'hecos_media_player' plugin loaded in server.py.
    except Exception as _ext_err:
        import traceback
        tb_str = traceback.format_exc()
        try:
            with open("C:\\Hecos-Core\\drive_editor_crash.txt", "w") as f:
                f.write(f"ERROR: {_ext_err}\n{tb_str}")
        except: pass
        _log.error(f"[Drive] Failed to load extension: {_ext_err}\n{tb_str}")

    # ─── Register Drive Blueprint ──────────────────────────────────────────────
    # ─── Register Drive Blueprint ──────────────────────────────────────────────
    if "hecos_drive" not in app.blueprints:
        app.register_blueprint(drive_bp)
        _log.info(f"[Drive] Blueprint 'hecos_drive' registered (Prefix: {drive_bp.url_prefix or '/'})")
    else:
        _log.debug("[Drive] Blueprint 'hecos_drive' already registered.")

    # ─── Inject template folder into app Jinja2 loader ────────────────────────
    try:
        from jinja2 import FileSystemLoader, ChoiceLoader
        _drive_tpl_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "templates")
        if os.path.isdir(_drive_tpl_dir):
            current_loader = app.jinja_loader
            if current_loader is None:
                app.jinja_loader = FileSystemLoader(_drive_tpl_dir)
            else:
                existing_dirs = []
                if hasattr(current_loader, 'searchpath'):
                    existing_dirs = list(current_loader.searchpath)
                elif hasattr(current_loader, 'loaders'):
                    for ldr in current_loader.loaders:
                        if hasattr(ldr, 'searchpath'):
                            existing_dirs.extend(ldr.searchpath)
                if _drive_tpl_dir not in existing_dirs:
                    app.jinja_loader = ChoiceLoader([current_loader, FileSystemLoader(_drive_tpl_dir)])
            _log.info(f"[Drive] Template folder added to Jinja2 loader: {_drive_tpl_dir}")
    except Exception as _tpl_e:
        _log.warning(f"[Drive] Could not inject template folder into Jinja2: {_tpl_e}")

def init_plugin_routes(app, cfg_mgr, hecos_root, log):
    """Standard HPM entrypoint for dynamic API routes registration."""
    init_drive_routes(app, log)





# ─── PAGE ──────────────────────────────────────────────────────────────────

@drive_bp.route("/drive")
@drive_bp.route("/drive/")
@login_required
def drive_page():
    """Renders the Hecos Drive HTML page."""
    from hecos.app.config import ConfigManager
    from hecos.core.i18n.translator import get_translator
    
    cfg = ConfigManager()
    translations = get_translator().get_translations()
    
    return render_template("drive.html", config=cfg.config, translations=translations, version=get_version_string())


# ─── QUICK LINKS ───────────────────────────────────────────────────────────

@drive_bp.route("/drive/api/quick_links")
@login_required
def drive_quick_links():
    """Returns JSON list of system quick links."""
    # We use the Hecos project root for scanning system files.
    # routes.py is in hecos/plugins/drive/ - we need to go up 3 levels.
    _dir = os.path.dirname(os.path.abspath(__file__))
    project_root = os.path.dirname(os.path.dirname(os.path.dirname(_dir)))
    links = _get_quick_links(project_root)
    return jsonify({"ok": True, "groups": links})


# ─── LIST ──────────────────────────────────────────────────────────────────

@drive_bp.route("/drive/api/list")
@login_required
def drive_list():
    """Returns JSON list of files and folders using fast single-syscall os.scandir()."""
    from hecos_drive_main import get_plugin
    plugin = get_plugin()
    root = plugin.get_root()
    rel = request.args.get("path", "")
    target = _safe_path(root, rel)

    if target is None:
        return jsonify({"ok": False, "error": "Forbidden path (traversal)."}), 403
    if not os.path.isdir(target):
        return jsonify({"ok": False, "error": "Path not found."}), 404

    try:
        root_norm = os.path.abspath(root)
        target_drive = os.path.splitdrive(os.path.abspath(target))[0].lower()
        root_drive = os.path.splitdrive(root_norm)[0].lower()
        same_drive = (not sys.platform == "win32") or (target_drive == root_drive)

        entries = []
        with os.scandir(target) as it:
            for de in it:
                try:
                    full = de.path
                    is_dir = de.is_dir(follow_symlinks=False)
                    st = de.stat(follow_symlinks=False)
                    if same_drive:
                        try:
                            rel_entry = os.path.relpath(full, root_norm).replace("\\", "/")
                            if rel_entry.startswith(".."):
                                rel_entry = full.replace("\\", "/")
                        except ValueError:
                            rel_entry = full.replace("\\", "/")
                    else:
                        rel_entry = full.replace("\\", "/")
                    entries.append({
                        "name": de.name,
                        "path": rel_entry,
                        "is_dir": is_dir,
                        "size": None if is_dir else st.st_size,
                        "modified": int(st.st_mtime),
                    })
                except OSError:
                    # Skip locked/unreadable Windows system entries (e.g. System Volume Information)
                    continue

        entries.sort(key=lambda e: (not e["is_dir"], e["name"].lower()))

        abs_target = os.path.abspath(target).replace("\\", "/")
        if sys.platform == "win32":
            slash_parts = abs_target.split("/")
            root_display = slash_parts[0] + "/"
            parts = [p for p in slash_parts[1:] if p]
        else:
            parts = [p for p in abs_target.split("/") if p]
            root_display = "/"

        crumbs = []
        cumulative = root_display.rstrip("/") if sys.platform == "win32" else ""
        for part in parts:
            cumulative += "/" + part
            crumbs.append({"name": part, "path": cumulative, "abs": cumulative})

        return jsonify({
            "ok": True, "path": rel, "abs_path": abs_target,
            "root_label": root_display, "entries": entries, "breadcrumb": crumbs
        })
    except PermissionError as e:
        logger.warning(f"[Drive] Permission denied listing '{target}': {e}")
        return jsonify({"ok": False, "error": "Permission denied for this folder."}), 403
    except Exception as e:
        logger.error(f"[Drive] List error: {e}")
        return jsonify({"ok": False, "error": str(e)}), 500


# ─── REAL-TIME SIGNATURE (ULTRA-LIGHTWEIGHT WATCH) ─────────────────────────

@drive_bp.route("/drive/api/sig")
@login_required
def drive_sig():
    """GET /drive/api/sig?path=<p> - Tiny folder fingerprint for near-real-time UI sync."""
    import hashlib
    from hecos_drive_main import get_plugin
    plugin = get_plugin()
    root = plugin.get_root()
    rel = request.args.get("path", "")
    target = _safe_path(root, rel)

    if target is None:
        return jsonify({"ok": False, "error": "Forbidden path."}), 403
    if not os.path.isdir(target):
        return jsonify({"ok": False, "missing": True, "error": "Path not found."}), 404

    try:
        items = []
        with os.scandir(target) as it:
            for de in it:
                try:
                    is_dir = 1 if de.is_dir(follow_symlinks=False) else 0
                    st = de.stat(follow_symlinks=False)
                    items.append(f"{de.name}|{is_dir}|{0 if is_dir else st.st_size}|{st.st_mtime_ns}")
                except OSError:
                    continue
        items.sort()
        sig = hashlib.sha1("\n".join(items).encode("utf-8", "ignore")).hexdigest()
        return jsonify({"ok": True, "sig": sig, "count": len(items)})
    except PermissionError:
        return jsonify({"ok": False, "error": "Permission denied."}), 403
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 500


# ─── UPLOAD ────────────────────────────────────────────────────────────────

@drive_bp.route("/drive/api/upload", methods=["POST"])
@login_required
def drive_upload():
    """POST /drive/api/upload"""
    from hecos_drive_main import get_plugin
    plugin = get_plugin()
    root = plugin.get_root()
    rel = request.form.get("path", "")
    target_dir = _safe_path(root, rel)

    if target_dir is None:
        return jsonify({"ok": False, "error": "Forbidden path."}), 403
    if not os.path.isdir(target_dir):
        return jsonify({"ok": False, "error": "Destination not found."}), 404

    allowed = plugin.get_allowed_extensions()
    max_bytes = plugin.get_max_upload_bytes()
    uploaded = []

    files = request.files.getlist("files[]")
    if not files:
        return jsonify({"ok": False, "error": "No files received."}), 400

    for f in files:
        fname = os.path.basename(f.filename or "")
        if not fname: continue
        
        ext = fname.rsplit(".", 1)[-1].lower() if "." in fname else ""
        if allowed and ext not in allowed:
            return jsonify({"ok": False, "error": f"Extension '{ext}' forbidden."}), 415

        dest = os.path.join(target_dir, fname)
        chunk_size = 64 * 1024
        total = 0
        with open(dest, "wb") as out:
            while True:
                chunk = f.stream.read(chunk_size)
                if not chunk: break
                total += len(chunk)
                if total > max_bytes:
                    out.close()
                    os.remove(dest)
                    return jsonify({"ok": False, "error": "File too large."}), 413
                out.write(chunk)

        logger.info(f"[Drive] Upload: {dest} ({total} bytes) by {current_user.username}")
        try:
            from hecos.core.events import bus as event_bus
            event_bus.emit(
                "drive.file.uploaded",
                payload={
                    "filename": str(fname),
                    "path": str(dest),
                    "size_bytes": int(total),
                },
                source="MOD_DRIVE",
                severity="info",
                offline_safe=False,
            )
        except Exception:
            pass
        uploaded.append(fname)

    return jsonify({"ok": True, "uploaded": uploaded})


# ─── DOWNLOAD ──────────────────────────────────────────────────────────────

@drive_bp.route("/drive/api/download")
@login_required
def drive_download():
    """GET /drive/api/download"""
    from hecos_drive_main import get_plugin
    plugin = get_plugin()
    root = plugin.get_root()
    rel = request.args.get("path", "")
    target = _safe_path(root, rel)

    if target is None: abort(403)
    if not os.path.isfile(target): abort(404)

    logger.info(f"[Drive] Download: {target} by {current_user.username}")
    return send_file(target, as_attachment=True)


# ─── VIEW (PREVIEW) ────────────────────────────────────────────────────────
@drive_bp.route("/drive/api/view")
@login_required
def drive_view():
    """GET /drive/api/view - Streams the file for browser-based preview (no attachment)."""
    from hecos_drive_main import get_plugin
    plugin = get_plugin()
    root = plugin.get_root()
    rel = request.args.get("path", "")
    target = _safe_path(root, rel)

    if target is None: abort(403)
    if not os.path.isfile(target): abort(404)

    # We use as_attachment=False to let the browser try to render it (images/videos)
    return send_file(target, as_attachment=False)


# ─── THUMBNAIL (FAST CACHED MOBILE PREVIEWS) ───────────────────────────────
@drive_bp.route("/drive/api/thumb")
@login_required
def drive_thumb():
    """GET /drive/api/thumb?path=<p>&size=240 - Serves cached resized JPEG thumbnails."""
    import hashlib
    import tempfile
    from hecos_drive_main import get_plugin
    plugin = get_plugin()
    root = plugin.get_root()
    rel = request.args.get("path", "")
    try:
        size = max(96, min(512, int(request.args.get("size", 240))))
    except Exception:
        size = 240
    target = _safe_path(root, rel)
    if target is None:
        abort(403)
    if not os.path.isfile(target):
        abort(404)

    ext = os.path.splitext(target)[1].lower()
    if ext == ".svg":
        resp = send_file(target, as_attachment=False)
        resp.headers["Cache-Control"] = "private, max-age=86400"
        return resp

    try:
        st = os.stat(target)
        key = hashlib.sha1(f"{os.path.abspath(target)}|{st.st_mtime_ns}|{size}".encode("utf-8", "ignore")).hexdigest()
        cache_dir = os.path.join(tempfile.gettempdir(), "hecos_drive_thumbs")
        os.makedirs(cache_dir, exist_ok=True)
        cache_path = os.path.join(cache_dir, f"{key}.jpg")
        if not os.path.isfile(cache_path):
            from PIL import Image, ImageOps
            with Image.open(target) as img:
                img = ImageOps.exif_transpose(img)
                if img.mode not in ("RGB", "L"):
                    img = img.convert("RGB")
                elif img.mode == "L":
                    img = img.convert("RGB")
                img.thumbnail((size, size))
                tmp_path = cache_path + ".tmp"
                img.save(tmp_path, format="JPEG", quality=76, optimize=True)
                os.replace(tmp_path, cache_path)
        resp = send_file(cache_path, mimetype="image/jpeg", as_attachment=False)
        resp.headers["Cache-Control"] = "private, max-age=86400"
        return resp
    except Exception as exc:
        logger.debug(f"[Drive] Thumb fallback for '{target}': {exc}")
        return send_file(target, as_attachment=False)


# ─── DELETE ────────────────────────────────────────────────────────────────

@drive_bp.route("/drive/api/delete", methods=["DELETE"])
@login_required
def drive_delete():
    """DELETE /drive/api/delete"""
    from hecos_drive_main import get_plugin
    plugin = get_plugin()
    root = plugin.get_root()
    rel = request.args.get("path", "")
    target = _safe_path(root, rel)

    if target is None:
        return jsonify({"ok": False, "error": "Forbidden path."}), 403
    if not os.path.exists(target):
        return jsonify({"ok": False, "error": "Not found."}), 404
    if os.path.abspath(target) == os.path.abspath(root):
        return jsonify({"ok": False, "error": "Cannot delete root."}), 403

    try:
        from hecos.modules.executor.process_runner import get_process_registry, safe_remove_path
        from hecos.modules.executor.main import tools as _exec_tools
        ws_dir = _exec_tools._resolve_workspace_dir()
        res = safe_remove_path(target, registry=get_process_registry(), workspace_dir=ws_dir)
        if not res.get("ok"):
            return jsonify({"ok": False, "error": res.get("error", "Delete failed.")}), 500
        logger.info(f"[Drive] Delete: {target} by {current_user.username} (stopped_pids={res.get('stopped_pids')})")
        try:
            from hecos.core.events import bus as event_bus
            event_bus.emit(
                "drive.file.deleted",
                payload={
                    "path": str(target),
                },
                source="MOD_DRIVE",
                severity="info",
                offline_safe=False,
            )
        except Exception:
            pass
        return jsonify({"ok": True, "stopped_pids": res.get("stopped_pids") or []})
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 500


# ─── MKDIR ─────────────────────────────────────────────────────────────────

@drive_bp.route("/drive/api/mkdir", methods=["POST"])
@login_required
def drive_mkdir():
    """POST /drive/api/mkdir"""
    from hecos_drive_main import get_plugin
    plugin = get_plugin()
    root = plugin.get_root()
    data = request.get_json(force=True) or {}
    parent_rel = data.get("path", "")
    name = os.path.basename(data.get("name", "").strip())

    if not name:
        return jsonify({"ok": False, "error": "Invalid name."}), 400

    parent = _safe_path(root, parent_rel)
    if parent is None:
        return jsonify({"ok": False, "error": "Forbidden path."}), 403

    new_dir = _safe_path(root, os.path.join(parent_rel, name))
    if new_dir is None:
        return jsonify({"ok": False, "error": "Forbidden path."}), 403

    try:
        os.makedirs(new_dir, exist_ok=True)
        logger.info(f"[Drive] Mkdir: {new_dir} by {current_user.username}")
        return jsonify({"ok": True})
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 500


# ─── DRIVES ────────────────────────────────────────────────────────────────

@drive_bp.route("/drive/api/drives")
@login_required
def drive_list_drives():
    """Returns all available drives/volumes on the server."""
    import sys
    drives = []
    try:
        if sys.platform == "win32":
            import ctypes
            bitmask = ctypes.windll.kernel32.GetLogicalDrives()
            for letter in "ABCDEFGHIJKLMNOPQRSTUVWXYZ":
                if bitmask & 1:
                    path = f"{letter}:\\"
                    if os.path.exists(path):
                        try:
                            buf = ctypes.create_unicode_buffer(256)
                            ctypes.windll.kernel32.GetVolumeInformationW(path, buf, 256, None, None, None, None, 0)
                            vol_label = buf.value or ""
                        except Exception: vol_label = ""
                        try:
                            free_bytes = shutil.disk_usage(path).free
                        except Exception: free_bytes = 0
                        drives.append({
                            "letter": letter, "label": vol_label or f"Drive {letter}:",
                            "path": path.replace("\\", "/"), "free_gb": round(free_bytes / (1024 ** 3), 1)
                        })
                bitmask >>= 1
        else:
            drives = [{"letter": "/", "label": "Root (/)", "path": "/", "free_gb": 0}]
    except Exception as e:
        logger.error(f"[Drive] Drives list error: {e}")
    return jsonify({"ok": True, "drives": drives})


# ─── SEARCH ────────────────────────────────────────────────────────────────

_SEARCH_SKIP_DIRS = {
    "$recycle.bin", "system volume information", "windows", "program files",
    "program files (x86)", "node_modules", ".git", "__pycache__",
    "python_env", ".venv", "venv", ".cache", "recovery", "perflogs",
}


@drive_bp.route("/drive/api/search")
@login_required
def drive_search():
    """
    GET /drive/api/search?q=<query>&path=<rel_path>&limit=<n>
    Fast iterative os.scandir() filename search with system/junk dir pruning,
    time budget (6s), max_dirs cap (4000), and full OSError safety for external drives.
    """
    import time as _time
    from hecos_drive_main import get_plugin
    plugin = get_plugin()
    root = plugin.get_root()
    q = (request.args.get("q", "")).strip().lower()
    rel = request.args.get("path", "")
    try:
        limit = max(1, min(int(request.args.get("limit", 100)), 500))
    except Exception:
        limit = 100

    if not q:
        return jsonify({"ok": True, "results": [], "query": q, "count": 0, "truncated": False})

    start = _safe_path(root, rel)
    if start is None:
        return jsonify({"ok": False, "error": "Forbidden path."}), 403
    if not os.path.isdir(start):
        start = root

    root_norm = os.path.abspath(root)
    start_norm = os.path.abspath(start)
    start_drive = os.path.splitdrive(start_norm)[0].lower()
    root_drive = os.path.splitdrive(root_norm)[0].lower()
    same_drive = (not sys.platform == "win32") or (start_drive == root_drive)

    results = []
    truncated = False
    scanned_dirs = 0
    max_dirs = 4000
    t0 = _time.monotonic()
    deadline = t0 + 6.0
    stack = [start_norm]

    try:
        while stack and len(results) < limit:
            if scanned_dirs >= max_dirs or _time.monotonic() >= deadline:
                truncated = True
                break
            cur_dir = stack.pop()
            scanned_dirs += 1
            try:
                it_cm = os.scandir(cur_dir)
            except OSError:
                continue
            with it_cm as it:
                subdirs = []
                for de in it:
                    try:
                        name = de.name
                        is_dir = de.is_dir(follow_symlinks=False)
                        if is_dir and name.lower() in _SEARCH_SKIP_DIRS:
                            continue
                        if q in name.lower():
                            full = de.path
                            if same_drive:
                                try:
                                    rel_entry = os.path.relpath(full, root_norm).replace("\\", "/")
                                    if rel_entry.startswith(".."):
                                        rel_entry = full.replace("\\", "/")
                                except ValueError:
                                    rel_entry = full.replace("\\", "/")
                            else:
                                rel_entry = full.replace("\\", "/")
                            try:
                                st = de.stat(follow_symlinks=False)
                                size = None if is_dir else st.st_size
                                mtime = int(st.st_mtime)
                            except OSError:
                                size, mtime = None, 0
                            results.append({
                                "name": name,
                                "path": rel_entry,
                                "is_dir": is_dir,
                                "size": size,
                                "modified": mtime,
                            })
                            if len(results) >= limit:
                                truncated = True
                                break
                        if is_dir:
                            subdirs.append(de.path)
                    except OSError:
                        continue
                # Breadth/shallow-first feels much snappier on large external drives
                if subdirs and len(results) < limit:
                    stack.extend(reversed(subdirs))
    except Exception as e:
        logger.error(f"[Drive] Search error: {e}")
        return jsonify({"ok": False, "error": str(e)}), 500

    elapsed_ms = int((_time.monotonic() - t0) * 1000)
    return jsonify({
        "ok": True,
        "query": q,
        "count": len(results),
        "results": results,
        "truncated": truncated,
        "scanned_dirs": scanned_dirs,
        "elapsed_ms": elapsed_ms,
    })
