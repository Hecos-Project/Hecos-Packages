"""
map_geo_math.py
Offline geodesic calculations (Haversine distance, bearing, cardinal compass,
DD -> DMS formatting, bounding boxes, travel time estimates) plus opt-in OSRM
road routing when online services are explicitly enabled.
"""
import math
from typing import Dict, List, Optional, Tuple
import requests

_EARTH_RADIUS_KM = 6371.0088
_CARDINALS = ("N", "NE", "E", "SE", "S", "SW", "W", "NW")
_USER_AGENT = "Hecos-MapGeo/1.4 (+https://github.com/Hecos-Project)"


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance between two WGS84 points in kilometers."""
    phi1, phi2 = math.radians(float(lat1)), math.radians(float(lat2))
    dphi = math.radians(float(lat2) - float(lat1))
    dlam = math.radians(float(lon2) - float(lon1))
    a = math.sin(dphi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2.0) ** 2
    return 2.0 * _EARTH_RADIUS_KM * math.asin(min(1.0, math.sqrt(max(0.0, a))))


def bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Initial forward azimuth in degrees [0, 360) from point 1 to point 2."""
    phi1, phi2 = math.radians(float(lat1)), math.radians(float(lat2))
    dlam = math.radians(float(lon2) - float(lon1))
    y = math.sin(dlam) * math.cos(phi2)
    x = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(dlam)
    deg = (math.degrees(math.atan2(y, x)) + 360.0) % 360.0
    return round(deg, 1)


def cardinal_direction(deg: float) -> str:
    idx = int((float(deg) + 22.5) // 45.0) % 8
    return _CARDINALS[idx]


def format_dms(value: float, is_lat: bool = True) -> str:
    """Format decimal degrees into compact DMS string (e.g. 39°22'35\"N)."""
    v = float(value)
    hemi = ("N" if v >= 0 else "S") if is_lat else ("E" if v >= 0 else "W")
    av = abs(v)
    deg = int(av)
    rem_m = (av - deg) * 60.0
    mins = int(rem_m)
    secs = int(round((rem_m - mins) * 60.0))
    if secs >= 60:
        secs -= 60
        mins += 1
    if mins >= 60:
        mins -= 60
        deg += 1
    return f"{deg}°{mins:02d}'{secs:02d}\"{hemi}"


def _format_duration(minutes: float) -> str:
    m = max(1, int(round(minutes)))
    if m < 60:
        return f"{m}m"
    h, rem = divmod(m, 60)
    return f"{h}h {rem:02d}m" if rem else f"{h}h"


def estimate_travel_times(distance_km: float) -> Dict[str, dict]:
    """Heuristic travel duration estimates from distance in km."""
    d = max(0.0, float(distance_km))
    car_speed = 32.0 if d < 8.0 else (50.0 if d < 35.0 else 72.0)
    profiles = {
        "walk": 5.0,
        "bike": 18.0,
        "car": car_speed,
    }
    out: Dict[str, dict] = {}
    for key, spd in profiles.items():
        mins = (d / spd) * 60.0 if d > 0 else 0.0
        out[key] = {"minutes": round(mins, 1), "label": _format_duration(mins) if d > 0.02 else "<1m"}
    return out


def compute_bounds(points: List[Tuple[float, float]]) -> Optional[List[List[float]]]:
    if not points:
        return None
    lats = [float(p[0]) for p in points]
    lons = [float(p[1]) for p in points]
    return [[min(lons), min(lats)], [max(lons), max(lats)]]


def _fetch_osrm_route(lat1: float, lon1: float, lat2: float, lon2: float) -> Optional[dict]:
    """Opt-in zero-key OSRM driving route when online services are enabled."""
    url = f"https://router.project-osrm.org/route/v1/driving/{lon1},{lat1};{lon2},{lat2}"
    try:
        r = requests.get(
            url,
            params={"overview": "simplified", "geometries": "geojson"},
            headers={"User-Agent": _USER_AGENT},
            timeout=5,
        )
        if r.status_code != 200:
            return None
        data = r.json()
        routes = data.get("routes") or []
        if not routes:
            return None
        top = routes[0]
        coords = (top.get("geometry") or {}).get("coordinates") or []
        if len(coords) < 2:
            return None
        return {
            "road_distance_km": round(float(top.get("distance", 0.0)) / 1000.0, 2),
            "road_minutes": round(float(top.get("duration", 0.0)) / 60.0, 1),
            "coordinates": coords,
        }
    except Exception:
        return None


def compute_route_summary(origin: dict, destination: dict, allow_online_osrm: bool = False) -> dict:
    """Compute complete route telemetry (offline geodesic + optional OSRM road route)."""
    olat, olon = float(origin["lat"]), float(origin["lon"])
    dlat, dlon = float(destination["lat"]), float(destination["lon"])

    direct_km = round(haversine_km(olat, olon, dlat, dlon), 2)
    az = bearing_deg(olat, olon, dlat, dlon)
    card = cardinal_direction(az)
    eta = estimate_travel_times(direct_km)
    coords = [[olon, olat], [dlon, dlat]]
    routing_mode = "geodesic_offline"

    osrm = _fetch_osrm_route(olat, olon, dlat, dlon) if allow_online_osrm and direct_km < 3000 else None
    display_km = direct_km
    if osrm:
        coords = osrm["coordinates"]
        display_km = osrm["road_distance_km"]
        eta["car"] = {
            "minutes": osrm["road_minutes"],
            "label": _format_duration(osrm["road_minutes"]),
        }
        routing_mode = "osrm_road"

    return {
        "origin": {"lat": olat, "lon": olon, "name": origin.get("name", "Origin")},
        "destination": {"lat": dlat, "lon": dlon, "name": destination.get("name", "Destination")},
        "distance_km": display_km,
        "direct_distance_km": direct_km,
        "distance_m": int(round(display_km * 1000)),
        "bearing_deg": az,
        "cardinal": card,
        "eta": eta,
        "routing_mode": routing_mode,
        "geometry": {"type": "LineString", "coordinates": coords},
        "bounds": compute_bounds([(c[1], c[0]) for c in coords]),
    }
