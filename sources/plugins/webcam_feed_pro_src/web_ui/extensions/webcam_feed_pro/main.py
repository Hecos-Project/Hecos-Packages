"""
webcam_feed_pro/main.py
─────────────────────────────────────────────────────────────────
Hecos Widget — Webcam Feed Pro
Exposes a static file route and registers multi-instance camera
slots from Vision Core into the generic extension slot provider.
─────────────────────────────────────────────────────────────────
"""
import json
import os
import re
import threading
from flask import jsonify, request, send_from_directory
from flask_login import login_required

_PREFS_LOCK = threading.Lock()
_SAFE_INST_RE = re.compile(r"[^a-zA-Z0-9_-]+")


def _get_prefs_path() -> str:
    try:
        from hecos.core.constants import CONFIG_DATA_DIR
        base_dir = CONFIG_DATA_DIR
    except Exception:
        base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "..", "config", "data"))
    os.makedirs(base_dir, exist_ok=True)
    return os.path.join(base_dir, "webcam_feed_pro_prefs.json")


def _normalize_instance_key(raw: str) -> str:
    clean = _SAFE_INST_RE.sub("_", str(raw or "").strip()).strip("_")
    if not clean or clean == "webcam_feed":
        return "webcam_feed_pro"
    return clean[:80]


def _load_all_prefs() -> dict:
    path = _get_prefs_path()
    if not os.path.exists(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _save_all_prefs(data: dict) -> None:
    path = _get_prefs_path()
    tmp_path = path + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as fh:
        json.dump(data, fh, indent=2, ensure_ascii=False)
    os.replace(tmp_path, path)


def _sanitize_prefs_patch(raw: dict) -> dict:
    out = {}
    if isinstance(raw.get("autostart"), bool):
        out["autostart"] = raw["autostart"]
    if isinstance(raw.get("mirror"), bool):
        out["mirror"] = raw["mirror"]
    if isinstance(raw.get("share_vision"), bool):
        out["share_vision"] = raw["share_vision"]
    if raw.get("fit_mode") in ("contain", "cover"):
        out["fit_mode"] = raw["fit_mode"]
    if isinstance(raw.get("device_id"), str):
        out["device_id"] = raw["device_id"].strip()[:256]
    return out


def _get_webcam_slots() -> dict:
    try:
        from hecos.core.vision_core import get_vision_core, list_all_cameras

        vcfg = get_vision_core().get_config()
        cams = list_all_cameras(vcfg.camera_hub, probe_hardware=False)
        out = {}
        for c in cams:
            cid = str(c.get("id") or "").strip()
            if not cid or cid == "browser" or c.get("kind") == "browser":
                continue
            out[cid] = {
                "id": cid,
                "name": str(c.get("name") or cid).strip(),
                "preselect": f"vcam:{cid}",
            }
        return out
    except Exception:
        return {}


try:
    from hecos.core.system.extension_loader import register_widget_slot_provider
    register_widget_slot_provider("webcam_feed_pro", _get_webcam_slots)
except Exception:
    pass


def init_routes(app):
    try:
        from hecos.core.system.extension_loader import register_widget_slot_provider
        register_widget_slot_provider("webcam_feed_pro", _get_webcam_slots)
    except Exception:
        pass

    _static_dir = os.path.join(os.path.dirname(__file__), "static")

    @app.route("/ext/webcam_feed_pro/<path:filename>")
    def webcam_feed_pro_static(filename):
        return send_from_directory(_static_dir, filename)

    @app.route("/api/ext/webcam_feed_pro/prefs", methods=["GET"])
    @login_required
    def api_webcam_feed_pro_get_prefs():
        inst = _normalize_instance_key(request.args.get("instance") or "webcam_feed_pro")
        with _PREFS_LOCK:
            all_prefs = _load_all_prefs()
            inst_prefs = all_prefs.get(inst)
            if not isinstance(inst_prefs, dict):
                inst_prefs = {}
        resp = jsonify({"ok": True, "instance": inst, "prefs": inst_prefs})
        resp.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
        return resp

    @app.route("/api/ext/webcam_feed_pro/prefs", methods=["POST"])
    @login_required
    def api_webcam_feed_pro_save_prefs():
        body = request.get_json(silent=True) or {}
        inst = _normalize_instance_key(body.get("instance") or "webcam_feed_pro")
        patch = _sanitize_prefs_patch(body.get("prefs") if isinstance(body.get("prefs"), dict) else body)
        if not patch:
            return jsonify({"ok": False, "error": "No valid preference fields provided."}), 400
        with _PREFS_LOCK:
            all_prefs = _load_all_prefs()
            curr = all_prefs.get(inst)
            merged = dict(curr) if isinstance(curr, dict) else {}
            merged.update(patch)
            all_prefs[inst] = merged
            _save_all_prefs(all_prefs)
        return jsonify({"ok": True, "instance": inst, "prefs": merged})
