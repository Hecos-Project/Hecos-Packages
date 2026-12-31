"""
map_geocoder.py
Local-first coordinate, offline gazetteer, profile, and opt-in online geocoding & IP resolution.
"""
import json
import os
import re
import sqlite3
import time
from typing import Dict, List, Optional, Tuple
import requests

try:
    from hecos.core.logging import logger
except ImportError:
    class _FallbackLogger:
        def debug(self, *a, **kw): pass
        def info(self, *a, **kw): pass
        def warning(self, *a, **kw): pass
    logger = _FallbackLogger()


_GEO_CACHE_TTL = 3600
_IP_CACHE_TTL = 600
_USER_AGENT = "Hecos-AI-Assistant/1.3 (+https://github.com/Hecos-Project)"
_STREET_HINT_RE = re.compile(
    r"\b(?:via|viale|piazza|corso|strada|vicolo|largo|st|street|ave|avenue|rd|road|blvd|lane)\b|\d+",
    re.IGNORECASE,
)
_COORD_PAIR_RE = re.compile(
    r"^\s*([-+]?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*([-+]?\d{1,3}(?:\.\d+)?)\s*$"
)


def parse_lat_lon(query: str) -> Optional[dict]:
    m = _COORD_PAIR_RE.match(query or "")
    if not m:
        return None
    lat = float(m.group(1))
    lon = float(m.group(2))
    if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
        return None
    return {
        "lat": lat,
        "lon": lon,
        "display_name": f"{lat:.5f}, {lon:.5f}",
        "provider": "local_coords",
    }


def clean_query_text(raw: str) -> str:
    txt = re.sub(r"\s*\([A-Za-z]{2,3}\)\s*", " ", raw or "")
    txt = re.sub(r"\s+,", ",", txt)
    txt = re.sub(r"\s{2,}", " ", txt)
    return txt.strip(" ,;")


def build_query_candidates(raw_query: str) -> List[str]:
    seen = set()
    out: List[str] = []

    def _add(val: str):
        cleaned = (val or "").strip(" ,;")
        if cleaned and cleaned.lower() not in seen:
            seen.add(cleaned.lower())
            out.append(cleaned)

    raw = (raw_query or "").strip()
    _add(raw)
    cleaned = clean_query_text(raw)
    _add(cleaned)

    parts = [p.strip() for p in cleaned.split(",") if p.strip()]
    if len(parts) >= 3:
        no_zip = [re.sub(r"\b\d{4,6}\b", "", p).strip() for p in parts]
        no_zip = [p for p in no_zip if p]
        if no_zip:
            _add(", ".join(no_zip))
        for p in no_zip:
            if not p.isdigit() and len(p) >= 2:
                _add(p)
        for p in reversed(no_zip):
            if not p.isdigit() and len(p) >= 2:
                _add(p)
    elif len(parts) == 2:
        _add(parts[0])
        _add(parts[1])
    return out


_HOME_GEOCODE_HINT = None


def _format_structured_address(road: str, house_no: str, city: str, fallback: str = "") -> str:
    r = str(road or "").strip()
    h = str(house_no or "").strip()
    c = str(city or "").strip()
    street_part = f"{r}, {h}" if (r and h) else (r or "")
    if street_part and c and c.lower() not in street_part.lower():
        return f"{street_part}, {c}"
    return street_part or c or fallback


def _nearest_disk_address(lat: float, lon: float, disk_cache: dict) -> Optional[dict]:
    best = None
    best_d2 = 0.0005 ** 2  # ~50m radius
    for k, item in (disk_cache or {}).items():
        if str(k).startswith("rev:") or not isinstance(item, dict):
            continue
        if "lat" not in item or "lon" not in item:
            continue
        disp = str(item.get("address") or item.get("display_name") or "").strip()
        if not disp:
            continue
        d2 = (float(item["lat"]) - lat) ** 2 + (float(item["lon"]) - lon) ** 2
        if d2 <= best_d2:
            best_d2 = d2
            best = item
    return best


def _nearest_gazetteer_city(lat: float, lon: float, gaz: dict) -> Optional[str]:
    best_name = None
    best_d2 = 999999.0
    for item in (gaz or {}).values():
        if not isinstance(item, dict) or "lat" not in item or "lon" not in item:
            continue
        disp = str(item.get("display_name") or "")
        if "," not in disp:
            continue
        d2 = (float(item["lat"]) - lat) ** 2 + (float(item["lon"]) - lon) ** 2
        if d2 < best_d2:
            best_d2 = d2
            best_name = disp
    return best_name


_COUNTRY_NAME_TO_CC = {
    "italia": "IT", "italy": "IT",
    "giappone": "JP", "japan": "JP",
    "francia": "FR", "france": "FR",
    "spagna": "ES", "spain": "ES",
    "portogallo": "PT", "portugal": "PT",
    "germania": "DE", "germany": "DE",
    "regno unito": "GB", "uk": "GB", "united kingdom": "GB", "gran bretagna": "GB", "england": "GB",
    "stati uniti": "US", "usa": "US", "united states": "US", "us": "US",
    "canada": "CA",
    "brasile": "BR", "brazil": "BR",
    "argentina": "AR",
    "messico": "MX", "mexico": "MX",
    "cina": "CN", "china": "CN",
    "india": "IN",
    "russia": "RU",
    "australia": "AU",
    "svizzera": "CH", "switzerland": "CH",
    "austria": "AT",
    "olanda": "NL", "paesi bassi": "NL", "netherlands": "NL",
    "belgio": "BE", "belgium": "BE",
    "grecia": "GR", "greece": "GR",
    "svezia": "SE", "sweden": "SE",
    "norvegia": "NO", "norway": "NO",
    "danimarca": "DK", "denmark": "DK",
    "polonia": "PL", "poland": "PL",
    "turchia": "TR", "turkey": "TR",
    "egitto": "EG", "egypt": "EG",
    "corea del sud": "KR", "south korea": "KR", "korea": "KR",
    "thailandia": "TH", "thailand": "TH",
    "indonesia": "ID",
    "sudafrica": "ZA", "south africa": "ZA",
}


class MapGeocoder:
    """Handles local gazetteer/cache resolution and opt-in online geocoding/IP providers."""

    def __init__(self, base_dir: str, settings_store):
        self.settings_store = settings_store
        data_rel = os.path.join("map_widget", "static", "data")
        pkg_data_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), data_rel)
        primary = os.path.join(base_dir, data_rel, "cities_local.json")
        if os.path.isfile(primary):
            self.gazetteer_path = primary
            data_dir = os.path.dirname(primary)
        else:
            # Fallback to bundled plugin directory if caller passed data_dir
            pkg_fallback = os.path.join(pkg_data_dir, "cities_local.json")
            self.gazetteer_path = pkg_fallback if os.path.isfile(pkg_fallback) else primary
            data_dir = pkg_data_dir
        self.world_db_path = os.path.join(data_dir, "cities_world.sqlite")
        if not os.path.isfile(self.world_db_path):
            self.world_db_path = os.path.join(pkg_data_dir, "cities_world.sqlite")
        self._gazetteer_cache: Optional[dict] = None
        self._geocode_cache: Dict[str, Tuple[float, dict]] = {}
        self._ip_cache: Optional[Tuple[float, dict]] = None

    def _sqlite_city_lookup(self, city_key: str, country_code: Optional[str] = None) -> Optional[dict]:
        key = str(city_key or "").strip().lower()
        if not key or len(key) < 2 or not os.path.isfile(self.world_db_path):
            return None
        try:
            con = sqlite3.connect(f"file:{self.world_db_path}?mode=ro", uri=True, timeout=2.0)
            try:
                if country_code:
                    row = con.execute(
                        "SELECT c.name, c.country_code, c.lat, c.lon FROM aliases a "
                        "JOIN cities c ON c.id = a.city_id "
                        "WHERE a.key = ? AND c.country_code = ? "
                        "ORDER BY c.population DESC LIMIT 1",
                        (key, country_code.upper()),
                    ).fetchone()
                    if row:
                        return {"lat": float(row[2]), "lon": float(row[3]), "display_name": f"{row[0]}, {row[1]}", "provider": "local_world_db"}
                row = con.execute(
                    "SELECT c.name, c.country_code, c.lat, c.lon FROM aliases a "
                    "JOIN cities c ON c.id = a.city_id "
                    "WHERE a.key = ? "
                    "ORDER BY c.population DESC LIMIT 1",
                    (key,),
                ).fetchone()
                if row:
                    return {"lat": float(row[2]), "lon": float(row[3]), "display_name": f"{row[0]}, {row[1]}", "provider": "local_world_db"}
            finally:
                con.close()
        except Exception as exc:
            logger.debug("MAP", f"World SQLite gazetteer lookup failed for '{key}': {exc}")
        return None

    def clear_ram_cache(self):
        self._geocode_cache.clear()

    def _load_gazetteer(self) -> dict:
        if self._gazetteer_cache is not None:
            return self._gazetteer_cache
        try:
            if os.path.exists(self.gazetteer_path):
                with open(self.gazetteer_path, "r", encoding="utf-8") as fh:
                    data = json.load(fh)
                if isinstance(data, dict):
                    self._gazetteer_cache = data
                    return data
        except Exception as exc:
            logger.debug("MAP", f"Local gazetteer unavailable: {exc}")
        self._gazetteer_cache = {}
        return {}

    def _local_lookup(self, query: str) -> Optional[dict]:
        coord_hit = parse_lat_lon(query)
        if coord_hit:
            return coord_hit

        disk_cache = self.settings_store.load_disk_geocode_cache()
        gaz = self._load_gazetteer()

        cleaned = clean_query_text(query).lower()
        tokens = [re.sub(r"\b\d{4,6}\b", "", p).strip() for p in cleaned.split(",") if p.strip()]
        # Detect optional country hint (e.g. "Yokohama, Japan" -> cc='JP') so SQLite disambiguates accurately
        cc_hint = None
        for tok in reversed(tokens):
            if tok in _COUNTRY_NAME_TO_CC:
                cc_hint = _COUNTRY_NAME_TO_CC[tok]
                break
            if len(tok) == 2 and tok.isalpha():
                cc_hint = tok.upper()
                break

        for cand in build_query_candidates(query):
            ck = cand.lower()
            if ck in disk_cache:
                entry = dict(disk_cache[ck])
                entry.setdefault("provider", "local_cache")
                return entry
            if ck in gaz:
                entry = dict(gaz[ck])
                entry["provider"] = "local_gazetteer"
                return entry
            # Check 34k-city offline SQLite database on the specific candidate BEFORE moving to broader fallback tokens
            if ck not in _COUNTRY_NAME_TO_CC:
                hit = self._sqlite_city_lookup(ck, country_code=cc_hint)
                if hit:
                    return hit

        for tok in tokens:
            if tok in _COUNTRY_NAME_TO_CC:
                continue
            hit = self._sqlite_city_lookup(tok, country_code=cc_hint)
            if hit:
                return hit

        for tok in tokens:
            if tok in gaz:
                entry = dict(gaz[tok])
                entry["provider"] = "local_gazetteer"
                return entry
        return None

    def _geocode_nominatim(self, query: str) -> Optional[dict]:
        try:
            r = requests.get(
                "https://nominatim.openstreetmap.org/search",
                params={"q": query, "format": "jsonv2", "limit": 1, "addressdetails": 1},
                headers={"User-Agent": _USER_AGENT, "Accept-Language": "it,en"},
                timeout=7,
            )
            if r.status_code != 200:
                return None
            results = r.json()
            if isinstance(results, list) and results:
                hit = results[0]
                return {
                    "lat": float(hit["lat"]),
                    "lon": float(hit["lon"]),
                    "display_name": str(hit.get("display_name") or query),
                    "provider": "nominatim",
                }
        except Exception as exc:
            logger.debug("MAP", f"Nominatim failed for '{query}': {exc}")
        return None

    def _geocode_photon(self, query: str) -> Optional[dict]:
        try:
            r = requests.get(
                "https://photon.komoot.io/api/",
                params={"q": query, "limit": 1},
                headers={"User-Agent": _USER_AGENT},
                timeout=6,
            )
            if r.status_code != 200:
                return None
            feats = (r.json() or {}).get("features") or []
            if not feats:
                return None
            feat = feats[0]
            coords = (feat.get("geometry") or {}).get("coordinates") or []
            if len(coords) < 2:
                return None
            props = feat.get("properties") or {}
            parts = [
                props.get("name"),
                props.get("street"),
                props.get("city") or props.get("town") or props.get("village"),
                props.get("country"),
            ]
            label = ", ".join(dict.fromkeys(str(p).strip() for p in parts if p)) or query
            return {"lat": float(coords[1]), "lon": float(coords[0]), "display_name": label, "provider": "photon"}
        except Exception as exc:
            logger.debug("MAP", f"Photon failed for '{query}': {exc}")
        return None

    def _geocode_open_meteo(self, query: str) -> Optional[dict]:
        try:
            r = requests.get(
                "https://geocoding-api.open-meteo.com/v1/search",
                params={"name": query, "count": 1, "language": "it", "format": "json"},
                headers={"User-Agent": _USER_AGENT},
                timeout=6,
            )
            if r.status_code != 200:
                return None
            results = (r.json() or {}).get("results") or []
            if not results:
                return None
            hit = results[0]
            parts = [hit.get("name"), hit.get("admin1"), hit.get("country")]
            label = ", ".join(str(p).strip() for p in parts if p) or query
            return {"lat": float(hit["latitude"]), "lon": float(hit["longitude"]), "display_name": label, "provider": "open_meteo"}
        except Exception as exc:
            logger.debug("MAP", f"Open-Meteo failed for '{query}': {exc}")
        return None

    def reverse_geocode(self, lat: float, lon: float) -> dict:
        """Resolve street, house number, and city (Nominatim -> Photon -> nearby disk cache -> nearest city)."""
        nlat, nlon = float(lat), float(lon)
        ck = f"rev:{nlat:.5f},{nlon:.5f}"
        disk_cache = self.settings_store.load_disk_geocode_cache()
        cached = disk_cache.get(ck)
        if isinstance(cached, dict) and cached.get("short_address"):
            return dict(cached)

        online_enabled = bool(self.settings_store.get().get("enable_online_services", False))
        if online_enabled:
            res = self._reverse_nominatim(nlat, nlon) or self._reverse_photon(nlat, nlon)
            if res:
                self.settings_store.save_disk_geocode_entry(ck, res)
                return res

        near_cached = _nearest_disk_address(nlat, nlon, disk_cache)
        if near_cached:
            addr = str(near_cached.get("address") or near_cached.get("display_name") or "")
            short = str(near_cached.get("short_address") or addr)
            return {"lat": nlat, "lon": nlon, "display_name": addr, "address": addr, "short_address": short, "provider": "local_cache"}

        nearest = _nearest_gazetteer_city(nlat, nlon, self._load_gazetteer())
        fallback_addr = f"Near {nearest}" if nearest else f"{nlat:.5f}, {nlon:.5f}"
        return {
            "lat": nlat,
            "lon": nlon,
            "display_name": fallback_addr,
            "address": fallback_addr,
            "short_address": fallback_addr,
            "provider": "local_coords",
        }

    def _reverse_nominatim(self, lat: float, lon: float) -> Optional[dict]:
        try:
            r = requests.get(
                "https://nominatim.openstreetmap.org/reverse",
                params={"lat": lat, "lon": lon, "format": "jsonv2", "zoom": 18, "addressdetails": 1},
                headers={"User-Agent": _USER_AGENT, "Accept-Language": "it,en"},
                timeout=6,
            )
            if r.status_code != 200:
                return None
            data = r.json() or {}
            addr_obj = data.get("address") or {}
            road = (
                addr_obj.get("road")
                or addr_obj.get("pedestrian")
                or addr_obj.get("residential")
                or addr_obj.get("footway")
                or addr_obj.get("path")
                or addr_obj.get("square")
                or addr_obj.get("place")
                or ""
            )
            house_no = addr_obj.get("house_number") or ""
            city = (
                addr_obj.get("city")
                or addr_obj.get("town")
                or addr_obj.get("village")
                or addr_obj.get("municipality")
                or addr_obj.get("hamlet")
                or ""
            )
            full_addr = str(data.get("display_name") or "").strip()
            short_addr = _format_structured_address(road, house_no, city, fallback=full_addr)
            if full_addr or short_addr:
                return {
                    "lat": lat,
                    "lon": lon,
                    "street": road,
                    "house_number": house_no,
                    "city": city,
                    "short_address": short_addr or full_addr,
                    "display_name": short_addr or full_addr,
                    "address": full_addr or short_addr,
                    "provider": "nominatim_reverse",
                }
        except Exception as exc:
            logger.debug("MAP", f"Nominatim reverse failed: {exc}")
        return None

    def _reverse_photon(self, lat: float, lon: float) -> Optional[dict]:
        try:
            r = requests.get(
                "https://photon.komoot.io/reverse",
                params={"lat": lat, "lon": lon},
                headers={"User-Agent": _USER_AGENT},
                timeout=6,
            )
            if r.status_code != 200:
                return None
            feats = (r.json() or {}).get("features") or []
            if not feats:
                return None
            props = feats[0].get("properties") or {}
            road = props.get("street") or props.get("name") or ""
            house_no = props.get("housenumber") or ""
            city = props.get("city") or props.get("town") or props.get("village") or ""
            country = props.get("country") or ""
            short_addr = _format_structured_address(road, house_no, city, fallback=country)
            full_parts = [short_addr, props.get("postcode"), country]
            full_addr = ", ".join(dict.fromkeys(str(p).strip() for p in full_parts if p))
            if short_addr or full_addr:
                return {
                    "lat": lat,
                    "lon": lon,
                    "street": road,
                    "house_number": house_no,
                    "city": city,
                    "short_address": short_addr or full_addr,
                    "display_name": short_addr or full_addr,
                    "address": full_addr or short_addr,
                    "provider": "photon_reverse",
                }
        except Exception as exc:
            logger.debug("MAP", f"Photon reverse failed: {exc}")
        return None

    def geocode(self, query: str, force_refresh: bool = False, allow_online: Optional[bool] = None) -> dict:
        q = (query or "").strip()
        if not q:
            return {"error": "Enter an address, city, or coordinates (lat, lon)."}

        online_enabled = bool(self.settings_store.get().get("enable_online_services", False)) if allow_online is None else bool(allow_online)

        cache_key = q.lower()
        if not force_refresh and cache_key in self._geocode_cache:
            ts, cached = self._geocode_cache[cache_key]
            if (time.monotonic() - ts) < _GEO_CACHE_TTL:
                return dict(cached)

        coord_hit = parse_lat_lon(q)
        if coord_hit:
            coord_hit["query"] = q
            self._geocode_cache[cache_key] = (time.monotonic(), dict(coord_hit))
            return coord_hit

        location: Optional[dict] = None
        if online_enabled:
            candidates = build_query_candidates(q)
            for idx, cand in enumerate(candidates):
                is_street = bool(_STREET_HINT_RE.search(cand))
                if is_street:
                    location = self._geocode_nominatim(cand) or self._geocode_photon(cand)
                else:
                    location = self._geocode_nominatim(cand) or self._geocode_photon(cand) or self._geocode_open_meteo(cand)
                if not location and idx == len(candidates) - 1:
                    location = self._geocode_open_meteo(cand)
                if location:
                    location["query"] = q
                    self.settings_store.save_disk_geocode_entry(q, location)
                    break

        if not location:
            local_hit = self._local_lookup(q)
            if local_hit:
                local_hit["query"] = q
                self._geocode_cache[cache_key] = (time.monotonic(), dict(local_hit))
                return dict(local_hit)

        if location:
            self._geocode_cache[cache_key] = (time.monotonic(), dict(location))
            return dict(location)

        if not online_enabled:
            return {
                "error": f"Location not found in local database: '{q}'. Enable online services or enter coordinates (e.g. 39.3786, 9.1558).",
                "online_disabled": True,
            }
        return {"error": f"No results found for: {q}"}

    @staticmethod
    def _resolve_username(username: Optional[str] = None) -> str:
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

    def get_home_location(self, username: Optional[str] = None, force_refresh: bool = False) -> dict:
        settings = self.settings_store.get()
        custom_addr = str(settings.get("custom_address") or "").strip()
        online_enabled = bool(settings.get("enable_online_services", False))

        target_user = self._resolve_username(username)
        profile: dict = {}
        try:
            from hecos.core.auth.auth_manager import auth_mgr
            profile = auth_mgr.get_profile(target_user) or {}
            if not profile and target_user != "admin":
                profile = auth_mgr.get_profile("admin") or {}
        except Exception as exc:
            logger.debug("MAP", f"AuthManager unavailable: {exc}")

        candidates: List[str] = []
        if custom_addr:
            candidates.append(custom_addr)
        address = str(profile.get("address") or "").strip()
        city = str(profile.get("city") or "").strip()
        if address:
            has_loc = bool("," in address or re.search(r"\b\d{5}\b", address))
            if city and city.lower() not in address.lower():
                candidates.extend([address, f"{address}, {city}"] if has_loc else [f"{address}, {city}", address])
            else:
                candidates.append(address)
        if city:
            candidates.append(city)

        if not candidates:
            return {"error": "Nessun indirizzo configurato nel profilo utente o nelle impostazioni del widget."}

        last_err = {"error": "Profile location could not be resolved."}
        for cand in candidates:
            res = self.geocode(cand, force_refresh=force_refresh, allow_online=online_enabled)
            if "error" not in res:
                res["source"] = "custom" if (custom_addr and cand == custom_addr) else "profile"
                return res
            last_err = res
        return last_err

    def get_ip_location(self, force_refresh: bool = False) -> dict:
        settings = self.settings_store.get()
        if not settings.get("enable_online_services", False):
            return {
                "error": "Online services disabled (Local Mode). Enable 'Online services' in settings to use IP geolocation.",
                "online_disabled": True,
            }
        if not force_refresh and self._ip_cache:
            ts, cached = self._ip_cache
            if (time.monotonic() - ts) < _IP_CACHE_TTL:
                return dict(cached)

        for prov_name, url in (
            ("ipwho.is", "https://ipwho.is/"),
            ("ip-api.com", "http://ip-api.com/json/"),
            ("ipapi.co", "https://ipapi.co/json/"),
            ("geojs.io", "https://get.geojs.io/v1/ip/geo.json"),
        ):
            try:
                r = requests.get(url, headers={"User-Agent": _USER_AGENT}, timeout=5)
                if r.status_code != 200:
                    continue
                d = r.json() or {}
                if prov_name == "ipwho.is" and not d.get("success", False):
                    continue
                if prov_name == "ip-api.com" and d.get("status") != "success":
                    continue
                if prov_name == "ipapi.co" and d.get("error"):
                    continue
                raw_lat = d.get("latitude") if d.get("latitude") is not None else d.get("lat")
                raw_lon = d.get("longitude") if d.get("longitude") is not None else d.get("lon")
                if raw_lat is None or raw_lon is None:
                    continue
                city = str(d.get("city") or "").strip()
                region = str(d.get("region") or d.get("regionName") or "").strip()
                country = str(d.get("country") or d.get("country_name") or "").strip()
                label = ", ".join(p for p in dict.fromkeys([city, region or country]) if p) or "Network Location"
                result = {
                    "lat": float(raw_lat),
                    "lon": float(raw_lon),
                    "display_name": f"{label} (IP)",
                    "city": city,
                    "region": region,
                    "country": country,
                    "provider": prov_name,
                    "source": "ip",
                }
                self._ip_cache = (time.monotonic(), dict(result))
                return dict(result)
            except Exception as exc:
                logger.debug("MAP", f"IP provider {prov_name} failed: {exc}")
        return {"error": "Geolocalizzazione IP non disponibile al momento."}
