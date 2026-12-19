"""
weather_pro_widget — WEB_UI Extension
Registers:
  - /ext/weather_pro_widget/static/<path:filename>
  - /api/weather_pro/locales
  - /api/weather_pro/data
"""
import json
import os
from pathlib import Path
from flask import jsonify, make_response, request, send_from_directory
from flask_login import current_user, login_required

_EXT_DIR = Path(__file__).resolve().parent
_LOCALES_DIR = _EXT_DIR / "locales"
_STATIC_DIR = _EXT_DIR / "static"

SUPPORTED_LANGUAGES = [
    {"code": "auto", "label": "Auto (Hecos System)"},
    {"code": "en", "label": "English"},
    {"code": "it", "label": "Italiano"},
    {"code": "es", "label": "Español"},
    {"code": "fr", "label": "Français"},
    {"code": "de", "label": "Deutsch"},
    {"code": "pt", "label": "Português"},
    {"code": "ru", "label": "Русский"},
    {"code": "ar", "label": "العربية"},
    {"code": "zh", "label": "中文 (简体)"},
    {"code": "ja", "label": "日本語"},
    {"code": "ko", "label": "한국어"},
    {"code": "hi", "label": "हिन्दी"},
    {"code": "th", "label": "ไทย"},
    {"code": "vi", "label": "Tiếng Việt"},
    {"code": "id", "label": "Bahasa Indonesia"},
]
_VALID_LANG_CODES = {item["code"] for item in SUPPORTED_LANGUAGES if item["code"] != "auto"}


def _load_locale_pack(lang_code: str) -> dict:
    en_path = _LOCALES_DIR / "en.json"
    base = {}
    if en_path.is_file():
        try:
            base = json.loads(en_path.read_text(encoding="utf-8-sig"))
        except Exception:
            base = {}

    code = (lang_code or "en").strip().lower()[:5].split("-")[0].split("_")[0]
    if code not in _VALID_LANG_CODES:
        code = "en"
    if code != "en":
        lang_path = _LOCALES_DIR / f"{code}.json"
        if lang_path.is_file():
            try:
                base.update(json.loads(lang_path.read_text(encoding="utf-8-sig")))
            except Exception:
                pass
    return base


def _get_weather_pro_instance():
    from hecos.core.system.module_state import get_plugin_module, _loaded_plugins

    plugin_module = get_plugin_module("WEATHER_PRO") or _loaded_plugins.get("WEATHER_PRO")
    if plugin_module is not None:
        inst = getattr(plugin_module, "tools", None)
        if inst is not None:
            return inst

    from hecos.hpm.weather_pro.main import tools as direct_tools
    return direct_tools


def init_routes(app, root_dir=None):
    if "weather_pro_widget_static" not in app.view_functions:
        @app.route("/ext/weather_pro_widget/static/<path:filename>")
        def weather_pro_widget_static(filename):
            resp = make_response(send_from_directory(str(_STATIC_DIR), filename))
            resp.headers["Cache-Control"] = "no-cache, must-revalidate"
            return resp

    if "api_weather_pro_locales" not in app.view_functions:
        @app.route("/api/weather_pro/locales", methods=["GET"])
        @login_required
        def api_weather_pro_locales():
            req_lang = (request.args.get("lang") or "en").strip().lower()
            if req_lang == "auto" or not req_lang:
                try:
                    from hecos.core.i18n import translator
                    req_lang = getattr(translator, "language", "en") or "en"
                except Exception:
                    req_lang = "en"
            code = req_lang.split("-")[0].split("_")[0]
            if code not in _VALID_LANG_CODES:
                code = "en"
            return jsonify({
                "ok": True,
                "lang": code,
                "languages": SUPPORTED_LANGUAGES,
                "translations": _load_locale_pack(code),
            })

    if "api_weather_pro_data" not in app.view_functions:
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
