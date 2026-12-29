"""
MODULE: MAP Plugin — Hecos GPS & Geolocation (Facade)
DESCRIPTION: Composes settings, local/online geocoder, offline tile regions,
saved pins, geodesic route calculation, and real-time widget SSE control.
"""
import os
from typing import Optional

from hecos.hpm.map.map_settings import MapSettingsStore
from hecos.hpm.map.map_geocoder import MapGeocoder, parse_lat_lon
from hecos.hpm.map.map_offline_regions import OfflineRegionManager
from hecos.hpm.map.map_pins import MapPinsStore
from hecos.hpm.map.map_geo_math import compute_route_summary, format_dms
from hecos.hpm.map.map_state import MapStateHub

try:
    from hecos.core.logging import logger
except ImportError:
    class _FallbackLogger:
        def debug(self, *a, **kw): pass
        def info(self, *a, **kw): pass
        def warning(self, *a, **kw): pass
    logger = _FallbackLogger()


_HOME_ALIASES = {"home", "my home", "home_profile", "profile", "casa", "mia casa", "profilo", "mi casa"}
_CURRENT_ALIASES = {"here", "current", "current position", "qui", "posizione", "attuale", "aqui"}


class MapPlugin:
    """Facade exposing MAP configuration, geocoding, offline regions, pins, routes, and LLM/slash controls."""

    def __init__(self, base_dir: Optional[str] = None):
        self.tag = "MAP"
        self.icon = "🗺️"
        self.desc = "Local-first GPS Map with downloadable offline regions, pins, distance routing, and 3D online maps"
        self.status = "ONLINE"
        self.config_manager = None

        root_dir = base_dir or os.path.dirname(os.path.abspath(__file__))
        self.settings_store = MapSettingsStore(root_dir)
        self.geocoder = MapGeocoder(root_dir, self.settings_store)
        self.offline_mgr = OfflineRegionManager(root_dir, self.settings_store)
        self.pins = MapPinsStore(root_dir)
        self.state_hub = MapStateHub(root_dir)

        self.config_schema = {
            "default_zoom": {
                "type": "int",
                "default": 13,
                "description": "Default zoom level for the map widget (2-18).",
            },
            "enable_online_services": {
                "type": "bool",
                "default": False,
                "description": "Enable optional external map tiles, geocoding, OSRM routing, and IP services.",
            },
        }
        self.slash_commands = [
            {"id": "map", "aliases": ["/map", "/mappa"], "method": "slash_map", "description": "Focus the GPS map widget on a place, pin, or coordinates", "usage": "/map <place | pin | lat, lon>", "example": "/map Cagliari", "icon": "🗺️", "requires_args": True, "args_schema": {"raw": "str"}},
            {"id": "pin", "aliases": ["/pin"], "method": "slash_pin", "description": "Save a map pin at current view or given place", "usage": "/pin <name> [| <place>]", "example": "/pin Airport | Elmas", "icon": "📍", "requires_args": True, "args_schema": {"raw": "str"}},
            {"id": "pins", "aliases": ["/pins"], "method": "slash_pins", "description": "List all saved map pins", "usage": "/pins", "example": "/pins", "icon": "📌", "requires_args": False},
            {"id": "route", "aliases": ["/route", "/rotta", "/dist", "/distanza"], "method": "slash_route", "description": "Set destination & measure distance on the map", "usage": "/route [origin ->] <destination>", "example": "/route home -> Oristano", "icon": "🎯", "requires_args": True, "args_schema": {"raw": "str"}},
            {"id": "swap_route", "aliases": ["/swap", "/inverti"], "method": "slash_swap_route", "description": "Swap active origin and destination on the map", "usage": "/swap", "example": "/swap", "icon": "⇄", "requires_args": False},
            {"id": "map_clear", "aliases": ["/map_clear"], "method": "slash_map_clear", "description": "Clear active destination/route from the map", "usage": "/map_clear", "example": "/map_clear", "icon": "🧹", "requires_args": False},
        ]

    def on_load(self, config_manager=None, **kwargs):
        self.config_manager = config_manager

    # ── Widget Settings ──
    def get_widget_settings(self) -> dict:
        return self.settings_store.get()

    def save_widget_settings(self, payload: dict) -> dict:
        saved = self.settings_store.save(payload)
        self.geocoder.clear_ram_cache()
        return saved

    # ── Geocoding & Location ──
    def geocode(self, query: str, force_refresh: bool = False, allow_online: Optional[bool] = None) -> dict:
        return self.geocoder.geocode(query, force_refresh=force_refresh, allow_online=allow_online)

    def get_home_location(self, username: Optional[str] = None, force_refresh: bool = False) -> dict:
        return self.geocoder.get_home_location(username=username, force_refresh=force_refresh)

    def get_ip_location(self, force_refresh: bool = False) -> dict:
        return self.geocoder.get_ip_location(force_refresh=force_refresh)

    def resolve_place(self, query: str, username: str = "admin") -> dict:
        """Resolve current position, saved pin name, Home profile aliases, lat/lon, or geocoded city/address."""
        raw = str(query or "").strip()
        low = raw.lower()
        if not raw or low in _CURRENT_ALIASES:
            snap = self.state_hub.get_snapshot()
            origin = snap.get("active_origin") or snap.get("active_focus")
            if origin and "lat" in origin and "lon" in origin:
                return {
                    "lat": origin["lat"],
                    "lon": origin["lon"],
                    "display_name": origin.get("name", "Current Position"),
                    "address": origin.get("address") or origin.get("name", "Current Position"),
                    "provider": "active_map",
                }
            home = self.get_home_location(username=username)
            if "error" not in home:
                home["address"] = home.get("display_name", "")
                return home
            return {"error": "No active map position or home location available."}

        coords = parse_lat_lon(raw)
        if coords:
            rev = self.geocoder.reverse_geocode(coords["lat"], coords["lon"])
            coords["address"] = rev.get("address", coords["display_name"])
            return coords

        if low in _HOME_ALIASES:
            home = self.get_home_location(username=username)
            if "error" not in home:
                home["address"] = home.get("display_name", "")
                return home
            pin = self.pins.get_pin(raw)
            if pin:
                return {
                    "lat": pin["lat"],
                    "lon": pin["lon"],
                    "display_name": pin["name"],
                    "address": pin.get("address") or pin.get("note") or pin["name"],
                    "provider": "saved_pin",
                    "pin": pin,
                }
            return home

        pin = self.pins.get_pin(raw)
        if pin:
            return {
                "lat": pin["lat"],
                "lon": pin["lon"],
                "display_name": pin["name"],
                "address": pin.get("address") or pin.get("note") or pin["name"],
                "provider": "saved_pin",
                "pin": pin,
            }

        res = self.geocode(raw)
        if "error" not in res:
            res.setdefault("address", res.get("display_name", ""))
        return res

    # ── Offline Region Cache & Tile Server ──
    def get_offline_catalog(self, lat: Optional[float] = None, lon: Optional[float] = None):
        return self.offline_mgr.get_catalog(lat=lat, lon=lon)

    def start_offline_download(self, region_id: str, provider: str = "esri_streets", lat: Optional[float] = None, lon: Optional[float] = None) -> dict:
        res = self.offline_mgr.start_download(region_id=region_id, provider=provider, lat=lat, lon=lon)
        if isinstance(res, dict) and res.get("ok"):
            try:
                from hecos.core.events import bus as event_bus
                st = res.get("status") or {}
                event_bus.emit(
                    "map.offline_download.started",
                    payload={
                        "region": str(st.get("region_name") or region_id),
                        "region_id": str(region_id),
                        "provider": str(provider),
                    },
                    source="HPM_MAP",
                    severity="info",
                    offline_safe=False,
                )
            except Exception:
                pass
        return res

    def get_offline_status(self) -> dict:
        return self.offline_mgr.get_status()

    def cancel_offline_download(self) -> dict:
        return self.offline_mgr.cancel_download()

    def clear_offline_cache(self, provider: Optional[str] = None) -> dict:
        return self.offline_mgr.clear_cache(provider=provider)

    def get_cached_tile(self, provider: str, z: int, x: int, y: int):
        return self.offline_mgr.get_cached_or_fetch_tile(provider, z, x, y)

    # ── Pins & Routing State ──
    def reverse_geocode(self, lat: float, lon: float) -> dict:
        return self.geocoder.reverse_geocode(lat, lon)

    def _enrich_pin_address_if_needed(self, pin: dict) -> dict:
        online = bool(self.get_widget_settings().get("enable_online_services", False))
        cur_short = str(pin.get("short_address") or "").strip()
        cur_addr = str(pin.get("address") or "").strip()
        needs_rev = (not cur_short) or cur_short.startswith("Near ") or bool(parse_lat_lon(cur_short))
        if online and needs_rev:
            rev = self.geocoder.reverse_geocode(pin["lat"], pin["lon"])
            new_addr = str(rev.get("address") or cur_addr or "")
            new_short = str(rev.get("short_address") or new_addr)
            if new_short and not new_short.startswith("Near "):
                updated = self.pins.update_pin_address(pin["id"], new_addr, new_short)
                if updated:
                    return updated
        return pin

    def list_pins(self):
        pins = self.pins.list_pins()
        if not pins:
            return pins
        out = []
        enriched_budget = 4
        for p in pins:
            if enriched_budget > 0 and (not p.get("short_address") or str(p.get("short_address", "")).startswith("Near ")):
                np = self._enrich_pin_address_if_needed(p)
                if np is not p:
                    enriched_budget -= 1
                out.append(np)
            else:
                out.append(p)
        return out

    def save_pin(
        self,
        name: str,
        lat: float,
        lon: float,
        note: str = "",
        address: str = "",
        short_address: str = "",
        category: str = "pin",
    ) -> dict:
        resolved_addr = str(address or "").strip()
        resolved_short = str(short_address or "").strip()
        if (not resolved_addr) or (not resolved_short) or resolved_addr.startswith("Near ") or bool(parse_lat_lon(resolved_addr)):
            rev = self.geocoder.reverse_geocode(lat, lon)
            rev_addr = str(rev.get("address") or "").strip()
            rev_short = str(rev.get("short_address") or rev_addr).strip()
            if rev_addr and (not resolved_addr or resolved_addr.startswith("Near ") or bool(parse_lat_lon(resolved_addr))):
                resolved_addr = rev_addr
            if rev_short and (not resolved_short or resolved_short.startswith("Near ") or bool(parse_lat_lon(resolved_short))):
                resolved_short = rev_short
        if not resolved_short:
            resolved_short = resolved_addr
        pin = self.pins.add_pin(
            name=name,
            lat=lat,
            lon=lon,
            note=note,
            address=resolved_addr,
            short_address=resolved_short,
            category=category,
        )
        self.state_hub.notify_pins_changed(self.pins.list_pins())
        return pin

    def delete_pin(self, name_or_id: str) -> Optional[dict]:
        removed = self.pins.remove_pin(name_or_id)
        if removed:
            self.state_hub.notify_pins_changed(self.pins.list_pins())
        return removed

    def focus_map(self, lat: float, lon: float, name: str, zoom: Optional[int] = None) -> dict:
        return self.state_hub.set_focus(lat=lat, lon=lon, name=name, zoom=zoom, emit=True)

    def set_destination(self, destination_place: dict, origin_place: Optional[dict] = None) -> dict:
        org = origin_place or self.resolve_place("")
        if "error" in org:
            return {"error": org["error"]}
        allow_online = bool(self.get_widget_settings().get("enable_online_services", False))
        org_addr = org.get("address") or org.get("display_name") or ""
        dst_addr = destination_place.get("address") or destination_place.get("display_name") or ""
        route = compute_route_summary(
            {"lat": org["lat"], "lon": org["lon"], "name": org.get("display_name") or org.get("name") or "Origin", "address": org_addr},
            {"lat": destination_place["lat"], "lon": destination_place["lon"], "name": destination_place.get("display_name") or destination_place.get("name") or "Destination", "address": dst_addr},
            allow_online_osrm=allow_online,
        )
        route["origin"]["address"] = org_addr
        route["destination"]["address"] = dst_addr
        self.state_hub.set_route(route, emit=True)
        return route

    def swap_route(self) -> dict:
        snap = self.state_hub.get_snapshot()
        cur = snap.get("active_route")
        if not cur or not cur.get("origin") or not cur.get("destination"):
            return {"error": "No active route to swap."}
        return self.set_destination(cur["origin"], cur["destination"])

    def clear_destination(self) -> None:
        self.state_hub.set_route(None, emit=True)

    def get_map_snapshot(self) -> dict:
        snap = self.state_hub.get_snapshot(pins=self.pins.list_pins())
        snap["settings"] = self.get_widget_settings()
        snap["offline_cache"] = self.offline_mgr.get_cache_stats()
        return snap

    # ── LLM Tools (MAP__*) ──
    def MAP__get_home_location(self, username: str = "admin") -> str:
        """Get the lat/lon of the user's home location."""
        result = self.get_home_location(username)
        if "error" in result:
            return f"❌ {result['error']}"
        return (
            f"📍 Home location for '{username}':\n"
            f"  Address: {result.get('display_name')}\n"
            f"  Latitude: {result.get('lat')} ({format_dms(result['lat'], True)})\n"
            f"  Longitude: {result.get('lon')} ({format_dms(result['lon'], False)})"
        )

    def MAP__geocode(self, query: str, focus_map: bool = True) -> str:
        """Geocode a city, address, or saved pin and optionally center the map widget."""
        result = self.resolve_place(query)
        if "error" in result:
            return f"❌ Geocoding failed: {result['error']}"
        if focus_map:
            self.focus_map(result["lat"], result["lon"], result.get("display_name", query))
        return (
            f"📍 Location: {result.get('display_name')}\n"
            f"  Latitude: {result.get('lat')} ({format_dms(result['lat'], True)})\n"
            f"  Longitude: {result.get('lon')} ({format_dms(result['lon'], False)})\n"
            f"  Provider: {result.get('provider', 'local')}"
        )

    def MAP__focus_location(self, query: str, zoom: int = 13) -> str:
        """Find a city, address, saved pin, or coordinates and move the map widget there."""
        result = self.resolve_place(query)
        if "error" in result:
            return f"❌ Cannot locate '{query}': {result['error']}"
        z = max(2, min(18, int(zoom or 13)))
        focus = self.focus_map(result["lat"], result["lon"], result.get("display_name", query), zoom=z)
        return (
            f"🗺️ Map focused on **{focus['name']}** (z{z})\n"
            f"  Coords: `{focus['lat']:.5f}, {focus['lon']:.5f}` "
            f"({format_dms(focus['lat'], True)}, {format_dms(focus['lon'], False)})"
        )

    def MAP__add_pin(self, name: str, query: str = "", note: str = "") -> str:
        """Save a named map pin at a place/coordinates or at the current map position."""
        place = self.resolve_place(query)
        if "error" in place:
            return f"❌ Cannot create pin '{name}': {place['error']}"
        addr = place.get("address") or place.get("display_name", "")
        pin = self.save_pin(name=name, lat=place["lat"], lon=place["lon"], note=note, address=addr)
        return (
            f"📍 Saved pin **{pin['name']}** at `{pin['lat']:.5f}, {pin['lon']:.5f}`"
            + (f" — {pin['address']}" if pin.get("address") else "")
        )

    def MAP__list_pins(self) -> str:
        """List all saved map pins."""
        pins = self.list_pins()
        if not pins:
            return "📌 No saved pins yet."
        lines = [f"📌 **Saved Map Pins ({len(pins)}):**"]
        for p in pins:
            note_txt = f" — {p['note']}" if p.get("note") else ""
            lines.append(f"- **{p['name']}** (`{p['lat']:.5f}, {p['lon']:.5f}`){note_txt}")
        return "\n".join(lines)

    def MAP__remove_pin(self, name_or_id: str) -> str:
        """Remove a saved map pin by name or id."""
        removed = self.delete_pin(name_or_id)
        if not removed:
            return f"❌ Pin not found: '{name_or_id}'."
        return f"🗑️ Removed pin **{removed['name']}**."

    def MAP__set_destination(self, destination: str, origin: str = "") -> str:
        """Measure distance/bearing between origin (default: current map/home) and destination, and draw the route on the map."""
        dest_res = self.resolve_place(destination)
        if "error" in dest_res:
            return f"❌ Destination not found '{destination}': {dest_res['error']}"
        org_res = self.resolve_place(origin) if str(origin or "").strip() else self.resolve_place("")
        if "error" in org_res:
            return f"❌ Origin unavailable: {org_res['error']}"

        route = self.set_destination(dest_res, org_res)
        if "error" in route:
            return f"❌ {route['error']}"
        eta = route["eta"]
        mode_tag = "OSRM road" if route["routing_mode"] == "osrm_road" else "Offline geodesic"
        return (
            f"🎯 **Route: {route['origin']['name']} → {route['destination']['name']}** ({mode_tag})\n"
            f"  Distance: **{route['distance_km']} km** · Bearing: **{route['cardinal']} ({route['bearing_deg']}°)**\n"
            f"  Estimated time: Car ~{eta['car']['label']} · Bike ~{eta['bike']['label']} · Walk ~{eta['walk']['label']}"
        )

    def MAP__swap_route(self) -> str:
        """Swap active origin and destination on the map widget."""
        route = self.swap_route()
        if "error" in route:
            return f"❌ {route['error']}"
        return f"⇄ Swapped route: **{route['origin']['name']} → {route['destination']['name']}** ({route['distance_km']} km, {route['cardinal']})"

    def MAP__clear_destination(self) -> str:
        """Clear any active destination or route line from the map widget."""
        self.clear_destination()
        return "🧹 Active destination/route cleared from the map."

    def MAP__get_map_state(self) -> str:
        """Inspect current map widget position, active route/destination, saved pins, and offline cache."""
        snap = self.get_map_snapshot()
        origin = snap.get("active_origin") or snap.get("active_focus")
        route = snap.get("active_route")
        pins = snap.get("pins") or []
        cache = snap.get("offline_cache") or {}
        parts = ["🗺️ **Simple Maps Current State:**"]
        if origin:
            parts.append(f"- Active position: **{origin.get('name', 'Map')}** (`{origin['lat']:.5f}, {origin['lon']:.5f}`)")
        else:
            parts.append("- Active position: not reported yet")
        if route:
            parts.append(f"- Active route: **{route['origin']['name']} → {route['destination']['name']}** ({route['distance_km']} km, {route['cardinal']})")
        parts.append(f"- Saved pins: {len(pins)}")
        parts.append(f"- Offline tiles cached: {cache.get('tiles', 0)} ({cache.get('mb', 0)} MB)")
        parts.append(f"- Online services enabled: {bool(snap['settings'].get('enable_online_services', False))}")
        return "\n".join(parts)

    # ── Slash Command Handlers ──
    def slash_map(self, raw: str = "") -> str:
        q = str(raw or "").strip()
        if not q:
            return self.MAP__get_map_state()
        return self.MAP__focus_location(q)

    def slash_pin(self, raw: str = "") -> str:
        text = str(raw or "").strip()
        if not text:
            return "❌ Usage: `/pin <name> [| <place>]`"
        if "|" in text:
            name, place = [x.strip() for x in text.split("|", 1)]
        else:
            name, place = text, ""
        return self.MAP__add_pin(name=name, query=place)

    def slash_pins(self) -> str:
        return self.MAP__list_pins()

    def slash_route(self, raw: str = "") -> str:
        text = str(raw or "").strip()
        if not text:
            return "❌ Usage: `/route [origin ->] <destination>`"
        if "->" in text:
            origin, dest = [x.strip() for x in text.split("->", 1)]
            return self.MAP__set_destination(destination=dest, origin=origin)
        return self.MAP__set_destination(destination=text)

    def slash_swap_route(self) -> str:
        return self.MAP__swap_route()

    def slash_map_clear(self) -> str:
        return self.MAP__clear_destination()


tools = MapPlugin()


def info() -> dict:
    return {"tag": tools.tag, "icon": tools.icon, "desc": tools.desc}


def execute(comando: str) -> str:
    return tools.MAP__get_home_location()
