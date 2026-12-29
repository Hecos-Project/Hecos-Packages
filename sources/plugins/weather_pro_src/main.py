"""
weather_pro — Plugin AI & Core Service
======================================
Hybrid weather module for Hecos:
  - Exposes live weather and multi-day forecast tools to the AI agent (`WEATHER_PRO__*`)
  - Registers HDCS direct commands (`/weather`, `/meteo`, `/forecast`, `/previsioni`)
  - Serves enriched Open-Meteo + Nominatim geocoded payloads to the widget & config UI.

Configuration is autonomous and persisted in `weather_pro_config/weather_pro.toml`.
"""
from __future__ import annotations

from datetime import datetime
import os
import re
import time
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote_plus
import requests

try:
    from hecos.core.logging import logger
except ImportError:
    class _FallbackLogger:
        def info(self, tag, msg): print(f"[{tag}] {msg}")
        def debug(self, tag, msg): print(f"[{tag} DEBUG] {msg}")
        def warning(self, tag, msg): print(f"[{tag} WARN] {msg}")
        def error(self, tag, msg): print(f"[{tag} ERR] {msg}")
    logger = _FallbackLogger()


_STREET_HINT_RE = re.compile(
    r'\b(?:via|viale|piazza|piazzale|corso|largo|vicolo|strada|localit[aà]|frazione|'
    r'contrada|regione|snc|street|st\.|ave|avenue|road|rd\.|blvd)\b|,|\b\d{5}\b',
    re.IGNORECASE,
)

_STREET_PREFIX_RE = re.compile(
    r'^\s*(?:via|viale|piazza|piazzale|corso|largo|vicolo|strada|localit[aà]|frazione|contrada)\b[^,]*,?\s*',
    re.IGNORECASE,
)


def _get_own_config() -> dict:
    """Load weather_pro config from its autonomous TOML config manager."""
    try:
        from hecos.hpm.weather_pro.weather_pro_config.config_manager import (
            get_weather_pro_config,
        )
        return get_weather_pro_config() or {}
    except Exception:
        pass
    try:
        from .weather_pro_config.config_manager import get_weather_pro_config  # type: ignore
        return get_weather_pro_config() or {}
    except Exception as e:
        logger.warning("WEATHER_PRO", f"Could not load autonomous config: {e}")
        return {}


def _extract_city_candidates(raw_query: str) -> List[str]:
    """Derives fallback town/city queries from a full street address string."""
    text = (raw_query or "").strip()
    if not text:
        return []
    candidates: List[str] = []
    # 1. Inspect comma-separated tokens right-to-left (often town or "CAP Town")
    if "," in text:
        parts = [p.strip() for p in text.split(",") if p.strip()]
        for part in reversed(parts):
            # Ignore 2-letter province codes or pure postcodes
            cleaned = re.sub(r'\b\d{5}\b', '', part).strip()
            cleaned = re.sub(r'\(\s*[A-Za-z]{2}\s*\)$', '', cleaned).strip()
            if cleaned and len(cleaned) > 2 and not re.fullmatch(r'[A-Za-z]{2}', cleaned):
                if cleaned not in candidates:
                    candidates.append(cleaned)
    # 2. Strip street prefixes ("Via Roma 12 Serdiana" -> "Serdiana")
    stripped = _STREET_PREFIX_RE.sub('', text)
    stripped = re.sub(r'\b\d{1,5}(?:/[A-Za-z0-9]+)?\b', '', stripped).strip(" ,.-")
    if stripped and len(stripped) > 2 and stripped not in candidates:
        candidates.append(stripped)
    # 3. Last capitalized/alphabetic multi-char word fallback
    words = [w.strip(",.()") for w in text.split() if len(w.strip(",.()")) >= 3 and not any(ch.isdigit() for ch in w)]
    if words:
        tail = words[-1]
        if tail.lower() not in ("italia", "italy") and tail not in candidates:
            candidates.append(tail)
    return candidates


def _deg_to_compass(deg: Optional[float]) -> str:
    """Converts wind direction in degrees to 8-point compass label."""
    if deg is None:
        return ""
    dirs = ("N", "NE", "E", "SE", "S", "SW", "W", "NW")
    idx = int((float(deg) + 22.5) // 45) % 8
    return dirs[idx]


class WeatherProPlugin:
    """
    Hybrid weather plugin for Hecos.

    Exposed to the AI agent as:
        WEATHER_PRO__get_current_weather(city?)
        WEATHER_PRO__get_weather_forecast(city?, days?)
    """

    tag = "WEATHER_PRO"
    desc = "Real-time weather, rich daily & hourly forecasts (7–14 days), and smart address/profile location resolution."

    def __init__(self) -> None:
        self.config_manager = None
        self._ip_cache: Optional[dict] = None
        self._geo_cache: Dict[str, Tuple[float, dict]] = {}
        self._weather_cache: Dict[str, Tuple[float, dict]] = {}
        self.slash_commands = [
            {
                "id": "weather",
                "aliases": ["/weather", "/meteo", "/che_tempo_fa"],
                "description": "Show current weather conditions (optional: /weather <city or address>)",
                "usage": "/weather [city or address]",
                "example": "/weather",
                "icon": "⛅",
                "method": "get_current_weather",
                "args_schema": {"city": "str?"},
                "requires_args": False,
            },
            {
                "id": "forecast",
                "aliases": ["/forecast", "/previsioni"],
                "description": "Show multi-day weather forecast (optional: /forecast <city or address>)",
                "usage": "/forecast [city or address]",
                "example": "/forecast Rome",
                "icon": "📅",
                "method": "get_weather_forecast",
                "args_schema": {"city": "str?"},
                "requires_args": False,
            },
        ]

    # ── Lifecycle ─────────────────────────────────────────────────────────────

    def _on_load(self, config_manager=None, **kwargs) -> None:
        self.config_manager = config_manager
        try:
            from hecos.hpm.weather_pro import register_weather_pro_locales
            register_weather_pro_locales()
        except Exception:
            pass
        try:
            from hecos.hpm.weather_pro.weather_pro_config.config_manager import (
                get_weather_pro_config,
                sync_weather_pro_routing_override_yaml,
            )
            sync_weather_pro_routing_override_yaml(get_weather_pro_config())
        except Exception as e:
            logger.debug("WEATHER_PRO", f"Config/override init note: {e}")
        logger.info("WEATHER_PRO", "Plugin loaded.")

    # ── Profile & Config Location Resolution ──────────────────────────────────

    def _get_units(self) -> str:
        cfg = _get_own_config()
        return "fahrenheit" if str(cfg.get("units", "celsius")).lower() == "fahrenheit" else "celsius"

    def _get_forecast_days(self, days: Optional[int] = None) -> int:
        cfg = _get_own_config()
        raw = days if days is not None else cfg.get("forecast_days", 10)
        try:
            val = int(raw)
        except Exception:
            val = 10
        return max(1, min(14, val))

    @staticmethod
    def _resolve_active_username(username: Optional[str] = None) -> str:
        if username and str(username).strip():
            return str(username).strip()
        try:
            from flask_login import current_user
            if current_user and getattr(current_user, "is_authenticated", False):
                uname = getattr(current_user, "username", None)
                if uname:
                    return str(uname).strip()
        except Exception:
            pass
        return "admin"

    def _get_profile_location_candidates(self, username: Optional[str] = None) -> List[Tuple[str, str]]:
        """
        Builds ordered (query, source_tag) candidates from User Profile.
        Street `address` takes precedence over broad `city` when populated.
        """
        candidates: List[Tuple[str, str]] = []
        target_user = self._resolve_active_username(username)
        try:
            from hecos.core.auth.auth_manager import auth_mgr
            profile = auth_mgr.get_profile(target_user) or {}
            if not profile and target_user != "admin":
                profile = auth_mgr.get_profile("admin") or {}
        except Exception as e:
            logger.debug("WEATHER_PRO", f"AuthManager lookup failed: {e}")
            return candidates

        addr = str(profile.get("address") or "").strip()
        city = str(profile.get("city") or "").strip()

        if addr:
            has_locality_hint = bool("," in addr or re.search(r'\b\d{5}\b', addr))
            if city and city.lower() not in addr.lower():
                if has_locality_hint:
                    # Address already includes town/CAP (e.g. "Via X, Serdiana") while `city` might be broader ("Cagliari")
                    candidates.append((addr, "user_profile_address"))
                    candidates.append((f"{addr}, {city}", "user_profile_address"))
                else:
                    # Bare street ("Via Roma 10") without town name -> combine with city first
                    candidates.append((f"{addr}, {city}", "user_profile_address"))
                    candidates.append((addr, "user_profile_address"))
            else:
                candidates.append((addr, "user_profile_address"))

        if city:
            candidates.append((city, "user_profile_city"))
        return candidates

    # ── Geocoding (Nominatim + Open-Meteo + IP) ───────────────────────────────

    def _geocode_nominatim(self, query: str) -> Optional[dict]:
        """Resolve full street address or place via OpenStreetMap Nominatim."""
        try:
            resp = requests.get(
                f"https://nominatim.openstreetmap.org/search?q={quote_plus(query)}&format=jsonv2&addressdetails=1&limit=1",
                headers={"User-Agent": "Hecos-WeatherPro/1.0 (+https://github.com/Hecos-Project)"},
                timeout=5,
            )
            if resp.status_code != 200:
                return None
            items = resp.json()
            if not isinstance(items, list) or not items:
                return None
            hit = items[0]
            lat = float(hit["lat"])
            lon = float(hit["lon"])
            addr = hit.get("address") if isinstance(hit.get("address"), dict) else {}
            locality = (
                addr.get("village")
                or addr.get("town")
                or addr.get("city")
                or addr.get("municipality")
                or addr.get("hamlet")
                or addr.get("suburb")
                or hit.get("name")
                or query
            )
            road = addr.get("road") or ""
            country = addr.get("country") or ""
            label = f"{locality}, {country}" if country and country.lower() not in str(locality).lower() else str(locality)
            resolved_detail = str(hit.get("display_name") or (f"{road}, {label}" if road else label))
            return {
                "name": label,
                "resolved_detail": resolved_detail,
                "road": road,
                "locality": locality,
                "lat": lat,
                "lon": lon,
                "provider": "nominatim",
            }
        except Exception as e:
            logger.debug("WEATHER_PRO", f"Nominatim geocode skipped for '{query}': {e}")
            return None

    def _geocode_open_meteo(self, query: str, lang: str = "it") -> Optional[dict]:
        """Resolve city/town via Open-Meteo Geocoding API."""
        try:
            resp = requests.get(
                f"https://geocoding-api.open-meteo.com/v1/search"
                f"?name={quote_plus(query)}&count=3&language={quote_plus(lang)}&format=json",
                timeout=5,
            )
            if resp.status_code != 200:
                return None
            data = resp.json()
            results = data.get("results") or []
            if not results:
                return None
            res = results[0]
            name = res.get("name") or query
            admin1 = res.get("admin1") or ""
            country = res.get("country") or ""
            label = f"{name}, {country}" if country else str(name)
            detail_parts = [p for p in (name, admin1, country) if p]
            return {
                "name": label,
                "resolved_detail": ", ".join(detail_parts),
                "locality": name,
                "lat": float(res["latitude"]),
                "lon": float(res["longitude"]),
                "provider": "open_meteo",
            }
        except Exception as e:
            logger.debug("WEATHER_PRO", f"Open-Meteo geocode skipped for '{query}': {e}")
            return None

    def _geocode(self, query: str, *, force_refresh: bool = False) -> Optional[dict]:
        clean = (query or "").strip()
        if not clean:
            return None

        cache_key = clean.lower()
        if not force_refresh and cache_key in self._geo_cache:
            ts, cached = self._geo_cache[cache_key]
            if (time.monotonic() - ts) < 3600:
                return dict(cached)

        is_street = bool(_STREET_HINT_RE.search(clean))
        loc: Optional[dict] = None

        if is_street:
            loc = self._geocode_nominatim(clean)
            if not loc:
                for cand in _extract_city_candidates(clean):
                    loc = self._geocode_open_meteo(cand) or self._geocode_nominatim(cand)
                    if loc:
                        break
        else:
            loc = self._geocode_open_meteo(clean) or self._geocode_nominatim(clean)
            if not loc and (" " in clean or "," in clean):
                for cand in _extract_city_candidates(clean):
                    loc = self._geocode_open_meteo(cand)
                    if loc:
                        break

        if loc:
            self._geo_cache[cache_key] = (time.monotonic(), dict(loc))
            return loc
        return None

    def _get_location_from_ip(self, *, force_refresh: bool = False) -> Optional[dict]:
        if not force_refresh and self._ip_cache:
            return dict(self._ip_cache)
        try:
            r = requests.get("http://ip-api.com/json/", timeout=5)
            if r.status_code == 200:
                d = r.json()
                if d.get("status") == "success":
                    city = d.get("city") or "Unknown"
                    country = d.get("country") or ""
                    label = f"{city}, {country}" if country else city
                    self._ip_cache = {
                        "name": label,
                        "resolved_detail": f"{label} (IP)",
                        "lat": float(d.get("lat", 0.0)),
                        "lon": float(d.get("lon", 0.0)),
                        "provider": "ip_api",
                    }
                    return dict(self._ip_cache)
        except Exception as e:
            logger.debug("WEATHER_PRO", f"IP geolocation failed: {e}")
        return None

    def _resolve_location(
        self,
        city: str = "",
        *,
        username: Optional[str] = None,
        force_refresh: bool = False,
    ) -> Optional[dict]:
        """
        Resolve location with priority:
          1. Explicit `city` parameter (widget search bar, tool arg, slash command)
          2. If `location_mode == 'custom'` and `default_city`: custom config location
          3. If `location_mode == 'ip_only'`: IP geolocation
          4. Active User Profile (`address` street/town first, then `city`)
          5. Config `default_city` fallback -> IP geolocation
        """
        if force_refresh:
            self._ip_cache = None

        explicit = (city or "").strip()
        if explicit:
            loc = self._geocode(explicit, force_refresh=force_refresh)
            if loc:
                loc["source"] = "explicit_query"
                loc["query"] = explicit
                return loc

        cfg = _get_own_config()
        loc_mode = str(cfg.get("location_mode", "auto_profile") or "auto_profile").strip().lower()
        custom_loc = str(cfg.get("default_city") or "").strip()

        if loc_mode == "ip_only":
            ip_loc = self._get_location_from_ip(force_refresh=force_refresh)
            if ip_loc:
                ip_loc["source"] = "ip_geolocation"
                ip_loc["query"] = ip_loc["name"]
                return ip_loc

        if loc_mode == "custom" and custom_loc:
            loc = self._geocode(custom_loc, force_refresh=force_refresh)
            if loc:
                loc["source"] = "custom_config"
                loc["query"] = custom_loc
                return loc

        # Auto profile lookup (address first, then city)
        for cand_query, src_tag in self._get_profile_location_candidates(username=username):
            loc = self._geocode(cand_query, force_refresh=force_refresh)
            if loc:
                loc["source"] = src_tag
                loc["query"] = cand_query
                return loc

        if custom_loc:
            loc = self._geocode(custom_loc, force_refresh=force_refresh)
            if loc:
                loc["source"] = "custom_config"
                loc["query"] = custom_loc
                return loc

        ip_loc = self._get_location_from_ip(force_refresh=force_refresh)
        if ip_loc:
            ip_loc["source"] = "ip_geolocation"
            ip_loc["query"] = ip_loc["name"]
            return ip_loc
        return None

    def _test_location_resolution(self, query: str = "", username: Optional[str] = None) -> dict:
        """Diagnostic helper for the config panel to verify resolved address & coordinates."""
        loc = self._resolve_location(query, username=username, force_refresh=True)
        if not loc:
            return {"ok": False, "error": "Unable to resolve any location or address."}
        return {"ok": True, "resolved": loc}

    @staticmethod
    def _wmo_description(code: int) -> str:
        mapping = {
            0: "Clear sky",
            1: "Mainly clear",
            2: "Partly cloudy",
            3: "Overcast",
            45: "Fog",
            48: "Depositing rime fog",
            51: "Light drizzle",
            53: "Moderate drizzle",
            55: "Dense drizzle",
            61: "Slight rain",
            63: "Moderate rain",
            65: "Heavy rain",
            71: "Slight snow",
            73: "Moderate snow",
            75: "Heavy snow",
            77: "Snow grains",
            80: "Slight showers",
            81: "Moderate showers",
            82: "Violent showers",
            85: "Slight snow showers",
            86: "Heavy snow showers",
            95: "Thunderstorm",
            96: "Thunderstorm with hail",
            99: "Thunderstorm with heavy hail",
        }
        try:
            return mapping.get(int(code), f"Unknown ({code})")
        except Exception:
            return "Unknown"

    # ── Core Weather Payload ──────────────────────────────────────────────────

    def _get_weather_data(
        self,
        city: str = "",
        *,
        username: Optional[str] = None,
        force_refresh: bool = False,
        days: Optional[int] = None,
    ) -> dict:
        """
        Fetch enriched current + hourly + daily Open-Meteo payload.
        Called by LLM tools, widget HTTP API, and live preview.
        """
        loc = self._resolve_location(city, username=username, force_refresh=force_refresh)
        if not loc:
            return {"error": "Location unknown. Set your address/city in User Profile or Weather Pro settings."}

        units_param = self._get_units()
        forecast_days = self._get_forecast_days(days)
        cache_key = f"{loc['lat']:.4f}:{loc['lon']:.4f}:{units_param}:{forecast_days}"

        if not force_refresh and cache_key in self._weather_cache:
            ts, cached = self._weather_cache[cache_key]
            if (time.monotonic() - ts) < 120:
                out = dict(cached)
                out["cached"] = True
                return out

        url = (
            f"https://api.open-meteo.com/v1/forecast"
            f"?latitude={loc['lat']}&longitude={loc['lon']}"
            f"&current=temperature_2m,relative_humidity_2m,apparent_temperature,"
            f"is_day,precipitation,weather_code,cloud_cover,surface_pressure,"
            f"wind_speed_10m,wind_gusts_10m,wind_direction_10m"
            f"&hourly=temperature_2m,apparent_temperature,precipitation_probability,"
            f"precipitation,weather_code,relative_humidity_2m,wind_speed_10m"
            f"&daily=weather_code,temperature_2m_max,temperature_2m_min,"
            f"apparent_temperature_max,apparent_temperature_min,"
            f"precipitation_sum,precipitation_probability_max,"
            f"wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant,"
            f"uv_index_max,sunrise,sunset"
            f"&temperature_unit={units_param}"
            f"&forecast_days={forecast_days}"
            f"&timezone=auto"
        )
        try:
            r = requests.get(url, timeout=8)
            r.raise_for_status()
            data = r.json()
            data["location"] = loc["name"]
            data["resolved_detail"] = loc.get("resolved_detail") or loc["name"]
            data["location_source"] = loc.get("source", "auto")
            data["location_provider"] = loc.get("provider", "open_meteo")
            data["coords"] = {"lat": loc["lat"], "lon": loc["lon"]}
            data["units"] = units_param
            data["forecast_days"] = forecast_days
            data["fetched_at"] = datetime.now().isoformat(timespec="seconds")
            data["fetched_time"] = datetime.now().strftime("%H:%M")
            data["cached"] = False
            self._weather_cache[cache_key] = (time.monotonic(), dict(data))
            try:
                from hecos.core.events import bus as event_bus
                cur = data.get("current") or {}
                w_desc = self._wmo_description(cur.get("weather_code", 0))
                event_bus.emit(
                    "weather.updated",
                    payload={
                        "location": str(data.get("location") or loc.get("name") or ""),
                        "temperature": cur.get("temperature_2m"),
                        "condition": str(w_desc),
                        "units": str(units_param),
                    },
                    source="HPM_WEATHER_PRO",
                    severity="info",
                    offline_safe=False,
                )
            except Exception:
                pass
            return data
        except Exception as e:
            logger.warning("WEATHER_PRO", f"Open-Meteo fetch failed: {e}")
            return {"error": str(e)}

    # ── LLM Tools & Direct Commands ───────────────────────────────────────────

    def get_current_weather(self, city: str = "") -> str:
        """
        Get current weather conditions for a specific city or address.
        If omitted, automatically resolves from User Profile (address/city) or settings.
        """
        data = self._get_weather_data(city)
        if "error" in data:
            return f"Error: {data['error']}"

        c = data.get("current", {})
        u = data.get("current_units", {})
        daily = data.get("daily", {})
        loc = data.get("location", "Unknown")
        detail = data.get("resolved_detail", loc)

        temp = c.get("temperature_2m")
        temp_u = u.get("temperature_2m", "°C")
        humidity = c.get("relative_humidity_2m")
        wind = c.get("wind_speed_10m")
        gusts = c.get("wind_gusts_10m")
        wdir = _deg_to_compass(c.get("wind_direction_10m"))
        wind_u = u.get("wind_speed_10m", "km/h")
        apparent = c.get("apparent_temperature")
        prec = c.get("precipitation", 0)
        clouds = c.get("cloud_cover")
        pressure = c.get("surface_pressure")
        wcode = c.get("weather_code", 0)
        desc = self._wmo_description(wcode)

        extra_today = ""
        if daily.get("time"):
            tmax = (daily.get("temperature_2m_max") or [None])[0]
            tmin = (daily.get("temperature_2m_min") or [None])[0]
            rain_p = (daily.get("precipitation_probability_max") or [None])[0]
            uv = (daily.get("uv_index_max") or [None])[0]
            sr = str((daily.get("sunrise") or [""])[0])[-5:]
            ss = str((daily.get("sunset") or [""])[0])[-5:]
            extra_today = (
                f"\n  📅 Today: {tmin}–{tmax}{temp_u} · Rain prob {rain_p}% · "
                f"UV max {uv} · Sunrise {sr} / Sunset {ss}"
            )

        return (
            f"Current weather in {loc} ({detail}):\n"
            f"  🌡️ Temperature: {temp}{temp_u} (feels like {apparent}{temp_u})\n"
            f"  ⛅ Condition: {desc} · Clouds {clouds}% · Pressure {pressure} hPa\n"
            f"  💧 Humidity: {humidity}% · Precip: {prec} mm\n"
            f"  💨 Wind: {wind} {wind_u} {wdir} (gusts {gusts} {wind_u})"
            f"{extra_today}"
        )

    def get_weather_forecast(self, city: str = "", days: Optional[int] = None) -> str:
        """
        Get a multi-day weather forecast (up to 14 days) for a city or address.
        """
        data = self._get_weather_data(city, days=days)
        if "error" in data:
            return f"Error: {data['error']}"

        daily = data.get("daily", {})
        loc = data.get("location", "Unknown")
        u_label = "°F" if data.get("units") == "fahrenheit" else "°C"

        dates = daily.get("time", [])
        tmax = daily.get("temperature_2m_max", [])
        tmin = daily.get("temperature_2m_min", [])
        wcs = daily.get("weather_code", [])
        prec_prob = daily.get("precipitation_probability_max", [])
        prec_sum = daily.get("precipitation_sum", [])
        wind_max = daily.get("wind_speed_10m_max", [])
        uv_max = daily.get("uv_index_max", [])

        count = len(dates)
        lines = [f"{count}-day forecast for {loc} ({data.get('resolved_detail', loc)}):"]
        for i in range(count):
            desc = self._wmo_description(wcs[i]) if i < len(wcs) else "?"
            rain_p = prec_prob[i] if i < len(prec_prob) else "?"
            rain_mm = prec_sum[i] if i < len(prec_sum) else 0
            w_spd = wind_max[i] if i < len(wind_max) else "?"
            uv = uv_max[i] if i < len(uv_max) else "?"
            lines.append(
                f"  {dates[i]}: {tmin[i]}–{tmax[i]}{u_label} | {desc} | "
                f"🌧 {rain_p}% ({rain_mm}mm) | 💨 {w_spd} km/h | ☀️ UV {uv}"
            )
        return "\n".join(lines)


# ── Plugin interface ───────────────────────────────────────────────────────────
tools = WeatherProPlugin()


def info() -> dict:
    return {"tag": tools.tag, "desc": tools.desc}


def execute(comando: str) -> str:
    return tools.get_current_weather()


def get_weather_data(city: str = "", *, username: Optional[str] = None, force_refresh: bool = False, days: Optional[int] = None) -> dict:
    return tools._get_weather_data(city, username=username, force_refresh=force_refresh, days=days)


def on_load(config=None):
    tools._on_load(config_manager=config)
