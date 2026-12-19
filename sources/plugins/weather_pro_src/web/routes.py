"""
Autonomous Flask routes for weather_pro package.
Handles config CRUD, routing_override sync, live geocoding test, and weather data proxy.
Mapped via 'api_routes_file' in hpkg_manifest.toml and manifest.json.
"""
from __future__ import annotations

from flask import Blueprint, jsonify, request

try:
    from flask_login import current_user, login_required
except Exception:
    current_user = None
    def login_required(fn): return fn  # type: ignore

try:
    from hecos.core.logging import logger as _default_logger
except Exception:
    class _L:
        def debug(self, *a): pass
        def info(self, *a): pass
        def warning(self, *a): pass
        def error(self, *a): pass
    _default_logger = _L()


weather_pro_cfg_bp = Blueprint(
    "weather_pro_plugin_config",
    __name__,
    url_prefix="/hecos/api/plugins/weather_pro",
)


def _get_wp_tools():
    try:
        from hecos.core.system.module_state import get_plugin_module, _loaded_plugins
        mod = get_plugin_module("WEATHER_PRO") or _loaded_plugins.get("WEATHER_PRO")
        if mod is not None and getattr(mod, "tools", None) is not None:
            return mod.tools
    except Exception:
        pass
    from hecos.hpm.weather_pro.main import tools
    return tools


def _active_username() -> str:
    try:
        if current_user is not None and getattr(current_user, "is_authenticated", False):
            uname = getattr(current_user, "username", None)
            if uname:
                return str(uname).strip()
    except Exception:
        pass
    return "admin"


@weather_pro_cfg_bp.route("/config", methods=["GET"])
def get_weather_pro_config_api():
    try:
        from hecos.hpm.weather_pro.weather_pro_config.config_manager import get_weather_pro_config
        from hecos.hpm.weather_pro.defaults import get_weather_pro_ui_defaults
        cfg = get_weather_pro_config()
        return jsonify({
            "ok": True,
            "weather_pro": cfg,
            "config": cfg,
            "defaults": get_weather_pro_ui_defaults(),
        })
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 500


@weather_pro_cfg_bp.route("/config", methods=["POST"])
def post_weather_pro_config_api():
    try:
        from hecos.hpm.weather_pro.weather_pro_config.config_manager import (
            get_weather_pro_config,
            save_weather_pro_section,
        )
        from hecos.hpm.weather_pro.defaults import get_weather_pro_ui_defaults

        incoming = request.get_json(force=True) or {}
        if not isinstance(incoming, dict):
            return jsonify({"ok": False, "error": "Invalid payload"}), 400
        if isinstance(incoming.get("weather_pro"), dict):
            incoming = incoming["weather_pro"]

        allowed = {
            "location_mode",
            "default_city",
            "units",
            "forecast_days",
            "widget_language",
            "routing_override_enabled",
            "routing_override_prompt",
            "anti_hallucination_guard_enabled",
            "anti_hallucination_prompt",
        }
        updates = {k: v for k, v in incoming.items() if k in allowed}
        if updates:
            if not save_weather_pro_section(updates):
                return jsonify({"ok": False, "error": "Configuration validation or save failed."}), 400
            # Invalidate weather caches so next fetch uses updated location/units/days
            try:
                wp = _get_wp_tools()
                wp._weather_cache.clear()
                wp._geo_cache.clear()
                wp._ip_cache = None
            except Exception:
                pass
            try:
                from hecos.modules.web_ui.server import get_state_manager
                sm = get_state_manager()
                if sm is not None:
                    sm.add_event("widgets_refresh", {"ext_id": "weather_pro_widget"})
            except Exception:
                pass

        cfg = get_weather_pro_config()
        return jsonify({
            "ok": True,
            "weather_pro": cfg,
            "config": cfg,
            "defaults": get_weather_pro_ui_defaults(),
        })
    except Exception as exc:
        _default_logger.error("WEATHER_PRO", f"POST config error: {exc}")
        return jsonify({"ok": False, "error": str(exc)}), 500


def init_plugin_routes(app, cfg_mgr=None, root_dir=None, log_arg=None, get_sm=None):
    """Registers config, geocode-test, and data routes on the Flask app (idempotent)."""
    log = log_arg or _default_logger

    try:
        from hecos.hpm.weather_pro import register_weather_pro_locales
        register_weather_pro_locales()
    except Exception:
        pass

    if "weather_pro_plugin_config" not in app.blueprints:
        app.register_blueprint(weather_pro_cfg_bp)
        log.debug("WEATHER_PRO", "Config blueprint registered at /hecos/api/plugins/weather_pro")

    if "api_weather_pro_geocode_test" not in app.view_functions:
        @app.route("/api/weather_pro/geocode-test", methods=["GET"])
        @login_required
        def api_weather_pro_geocode_test():
            try:
                q = request.args.get("query", "").strip()
                wp = _get_wp_tools()
                return jsonify(wp._test_location_resolution(q, username=_active_username()))
            except Exception as exc:
                return jsonify({"ok": False, "error": str(exc)}), 500

    if "api_weather_pro_data" not in app.view_functions:
        @app.route("/api/weather_pro/data", methods=["GET"])
        @login_required
        def api_weather_pro_data():
            try:
                wp = _get_wp_tools()
                city = request.args.get("city", "").strip()
                force_refresh = request.args.get("refresh", "0").strip().lower() in ("1", "true", "yes")
                days_arg = request.args.get("days", "").strip()
                days = int(days_arg) if days_arg.isdigit() else None
                data = wp._get_weather_data(
                    city,
                    username=_active_username(),
                    force_refresh=force_refresh,
                    days=days,
                )
                return jsonify(data)
            except Exception as exc:
                return jsonify({"error": str(exc)}), 500


def register_routes(app):
    """Backwards-compatible route registration helper."""
    init_plugin_routes(app)
