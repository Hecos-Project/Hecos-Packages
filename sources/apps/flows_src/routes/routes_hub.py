"""
Hecos Flows — Central Hub & Live Radar Sounds Routes
======================================================
Registers Live Radar Sci-Fi sound config, reset, file serving, and preview routes.
"""

from flask import jsonify, request, send_file
from flask_login import login_required

from .helpers import (
    AUDIO_EXTS,
    DEFAULT_RADAR_SOUNDS,
    sound_dirs,
    resolve_sound_file,
    get_saved_radar_sounds,
    build_radar_sounds_payload,
    persist_radar_sounds,
)


def register_hub_routes(app, cfg_mgr, _log):
    """Register Flows Central Hub / Live Radar sound routes."""

    @app.route("/api/flows/radar-sounds", methods=["GET"])
    @login_required
    def api_flows_radar_sounds_get():
        try:
            dirs = sound_dirs()
            return jsonify({
                "ok": True,
                "sounds": build_radar_sounds_payload(cfg_mgr),
                "sounds_dir": dirs[0] if dirs else "",
            })
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/radar-sounds", methods=["POST"])
    @login_required
    def api_flows_radar_sounds_save():
        try:
            payload = request.get_json(force=True) or {}
            updates = payload.get("sounds") if isinstance(payload.get("sounds"), dict) else {}
            saved = dict(get_saved_radar_sounds(cfg_mgr))
            for key, spec in updates.items():
                if key not in DEFAULT_RADAR_SOUNDS or not isinstance(spec, dict):
                    continue
                dflt = DEFAULT_RADAR_SOUNDS[key]
                fval = str(spec.get("file") if spec.get("file") is not None else dflt["file"]).strip() or dflt["file"]
                if not fval.lower().endswith(AUDIO_EXTS):
                    return jsonify({"ok": False, "error": f"Invalid audio format for '{key}': {fval}"}), 400
                try:
                    vval = max(0.0, min(1.0, float(spec.get("vol", dflt["vol"]))))
                except Exception:
                    vval = float(dflt["vol"])
                eval_flag = bool(spec.get("enabled", saved.get(key, {}).get("enabled", True) if isinstance(saved.get(key), dict) else True))
                if fval == dflt["file"] and abs(vval - float(dflt["vol"])) <= 0.001 and eval_flag is True:
                    saved.pop(key, None)
                else:
                    saved[key] = {"file": fval, "vol": round(vval, 2), "enabled": eval_flag}
            persist_radar_sounds(cfg_mgr, saved)
            return jsonify({"ok": True, "sounds": build_radar_sounds_payload(cfg_mgr)})
        except Exception as e:
            _log.error(f"[Flows.API] POST /api/flows/radar-sounds failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/radar-sounds/reset", methods=["POST"])
    @login_required
    def api_flows_radar_sounds_reset():
        try:
            payload = request.get_json(silent=True) or {}
            key = str(payload.get("key") or "").strip()
            saved = dict(get_saved_radar_sounds(cfg_mgr))
            if key:
                saved.pop(key, None)
            else:
                saved = {}
            persist_radar_sounds(cfg_mgr, saved)
            return jsonify({"ok": True, "sounds": build_radar_sounds_payload(cfg_mgr)})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/radar-sounds/file/<key>", methods=["GET"])
    @login_required
    def api_flows_radar_sounds_file(key):
        if key not in DEFAULT_RADAR_SOUNDS:
            return jsonify({"ok": False, "error": "Unknown sound key"}), 404
        saved = get_saved_radar_sounds(cfg_mgr)
        ov = saved.get(key) if isinstance(saved.get(key), dict) else {}
        cur_file = str(ov.get("file") if ov.get("file") not in (None, "") else DEFAULT_RADAR_SOUNDS[key]["file"]).strip()
        full = resolve_sound_file(cur_file)
        if not full:
            return jsonify({"ok": False, "error": f"Sound file not found: {cur_file}"}), 404
        return send_file(full, as_attachment=False)

    @app.route("/api/flows/radar-sounds/preview", methods=["GET"])
    @login_required
    def api_flows_radar_sounds_preview():
        raw = str(request.args.get("path") or "").strip()
        full = resolve_sound_file(raw)
        if not full:
            return jsonify({"ok": False, "error": f"Audio file not found or unsupported format: {raw}"}), 404
        return send_file(full, as_attachment=False)

    @app.route("/api/flows/companion-status", methods=["GET"])
    @login_required
    def api_flows_companion_status():
        """Return active Proactive Companion preset & rule counts (read-only mirror)."""
        try:
            from hecos.core.proactive import load_companion_config
            from hecos.core.proactive.presets import get_companion_preset
            cfg = load_companion_config()
            pid = str(getattr(cfg, "active_companion_preset", "") or "").strip()
            preset_obj = get_companion_preset(pid) if pid else None
            pname = (
                preset_obj.get("name") if isinstance(preset_obj, dict) else getattr(preset_obj, "name", None)
            ) or pid or "Custom"
            rules = getattr(cfg, "rules", {}) or {}
            total = len(rules)
            enabled_cnt = sum(1 for r in rules.values() if getattr(r, "enabled", False))
            return jsonify({
                "ok": True,
                "enabled": bool(getattr(cfg, "enabled", False)),
                "session_paused": bool(getattr(cfg, "session_paused", False)),
                "active_preset_id": pid,
                "active_preset_name": str(pname),
                "enabled_rules": enabled_cnt,
                "total_rules": total,
            })
        except Exception as e:
            _log.warning(f"[Flows.API] companion-status lookup failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500
