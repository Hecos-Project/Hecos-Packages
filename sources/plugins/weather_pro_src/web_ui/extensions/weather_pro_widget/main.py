"""
weather_pro_widget — WEB_UI Extension
Registers the /api/weather_pro/data route used by the widget.
Delegates all data fetching to the WEATHER_PRO plugin instance (or fallback class).
"""
from flask import jsonify, request
from flask_login import current_user, login_required


def _get_weather_pro_instance():
    from hecos.core.system.module_state import get_plugin_module, _loaded_plugins

    plugin_module = get_plugin_module("WEATHER_PRO") or _loaded_plugins.get("WEATHER_PRO")
    if plugin_module is not None:
        inst = getattr(plugin_module, "tools", None)
        if inst is not None:
            return inst

    from hecos.hpm.weather_pro.main import tools as direct_tools
    return direct_tools


def init_routes(app):
    if "api_weather_pro_data" in app.view_functions:
        return

    @app.route("/api/weather_pro/data", methods=["GET"])
    @login_required
    def api_weather_pro_data():
        """
        Returns current weather + hourly + multi-day forecast as JSON.
        Query params:
          ?city=Serdiana   (optional, overrides profile/default)
          ?refresh=1       (optional, bypasses geocoding/weather/IP caches)
        """
        city = request.args.get("city", "").strip()
        force_refresh = request.args.get("refresh", "0").strip().lower() in ("1", "true", "yes")
        days_arg = request.args.get("days", "").strip()
        days = int(days_arg) if days_arg.isdigit() else None

        try:
            instance = _get_weather_pro_instance()
            if instance is None:
                return jsonify({"error": "WEATHER_PRO plugin is not active."}), 503

            uname = getattr(current_user, "username", None) if getattr(current_user, "is_authenticated", False) else "admin"
            data = instance._get_weather_data(
                city,
                username=uname or "admin",
                force_refresh=force_refresh,
                days=days,
            )
            return jsonify(data)
        except Exception as e:
            return jsonify({"error": str(e)}), 500
