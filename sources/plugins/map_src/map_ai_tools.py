"""
map_ai_tools.py
Autonomous AI piloting helpers for Maps (extracted to keep main.py focused and lean).
Exposes live region discovery, area/region offline download, cancel, recenter,
map theme/provider switching, and external local source selection over SSE.
"""
from __future__ import annotations

from typing import Optional

from hecos.hpm.map.map_offline_regions import OFFLINE_PROVIDERS, OFFLINE_REGION_CATALOG, bbox_from_center

try:
    from hecos.core.logging import logger
except ImportError:
    class _FallbackLogger:
        def debug(self, *a, **kw): pass
        def info(self, *a, **kw): pass
        def warning(self, *a, **kw): pass
    logger = _FallbackLogger()

_VALID_STYLES = {"local", "vector_dark", "vector_liberty", "osm", "satellite", "topo"}
_REGION_ALIASES = {
    "giappone": "japan",
    "italia": "italy",
    "italia_nord": "italy_north",
    "italia_centro": "italy_center",
    "italia_sud": "italy_south",
    "sardinia": "sardegna",
    "francia": "france",
    "spagna": "spain",
    "portogallo": "spain",
    "germania": "germany",
    "regno_unito": "uk",
    "europa": "europe",
    "nord_america": "north_america",
    "sud_america": "south_america",
    "antartide": "antarctica",
    "mondo": "world_base",
    "la_mia_zona": "home_area",
}


def list_offline_regions_text(plugin, query: str = "") -> str:
    """List curated downloadable offline regions + current disk cache stats."""
    q = str(query or "").strip().lower()
    snap = plugin.state_hub.get_snapshot()
    ref = snap.get("active_focus") or snap.get("active_origin") or {}
    catalog = plugin.offline_mgr.get_catalog(lat=ref.get("lat"), lon=ref.get("lon"))
    status = plugin.offline_mgr.get_status()
    cache = status.get("cache") or {}

    if q:
        catalog = [r for r in catalog if q in r["id"].lower() or q in r["name"].lower() or q in r.get("group", "").lower()]

    lines = [
        f"🗺️ **Offline Map Cache:** {cache.get('tiles', 0)} tiles ({cache.get('mb', 0)} MB)",
    ]
    if status.get("running"):
        lines.append(f"⏳ Active download: **{status.get('region_name')}** ({status.get('percent', 0)}%)")

    if not catalog:
        lines.append(f"No curated region matched '{query}'. You can still download any place dynamically with `MAP__download_offline_region(region_or_place='{query}')`.")
        return "\n".join(lines)

    lines.append("**Available regions:**")
    for r in catalog:
        lines.append(f"- `{r['id']}` — {r['name']} (~{r['estimated_mb']} MB, z{r['min_zoom']}-{r['max_zoom']})")
    return "\n".join(lines)


def download_offline_region_text(
    plugin,
    region_or_place: str,
    provider: str = "esri_streets",
    radius_km: float = 18.0,
    focus_after: bool = True,
) -> str:
    """
    Autonomously verify, download (curated region OR arbitrary place bbox),
    and optionally focus the live Maps widget onto the requested region/place.
    """
    target = str(region_or_place or "").strip()
    if not target:
        return "❌ Provide a region id (e.g. 'antarctica', 'sardegna', 'italy') or a place name (e.g. 'Tokyo', 'Cagliari')."

    prov = str(provider or "esri_streets").strip().lower()
    if prov not in OFFLINE_PROVIDERS:
        prov = "esri_streets"

    cur_st = plugin.offline_mgr.get_status()
    if cur_st.get("running"):
        return (
            f"⏳ DOWNLOAD ALREADY IN PROGRESS (NOT COMPLETED YET)\n"
            f"Region: **{cur_st.get('region_name')}** (`{cur_st.get('provider')}`, "
            f"{cur_st.get('done', 0)}/{cur_st.get('total', 0)} tiles, {cur_st.get('percent', 0)}%).\n"
            f"IMPORTANT: Tell the user the download is still running in the background — do NOT say it is already finished."
        )

    low = target.lower().replace(" ", "_").replace("-", "_")
    low = _REGION_ALIASES.get(low, low)
    # Match curated region by exact id or name substring
    entry = next(
        (r for r in OFFLINE_REGION_CATALOG if r["id"] == low or target.lower() == r["name"].lower() or low in r["id"]),
        None,
    )

    if entry:
        if entry.get("dynamic"):
            org = plugin.resolve_place("")
            if "error" in org:
                return f"❌ Could not resolve base position for '{entry['id']}': {org['error']}"
            res = plugin.offline_mgr.start_download(entry["id"], provider=prov, lat=org["lat"], lon=org["lon"])
            focus_lat, focus_lon, focus_name, focus_zoom = org["lat"], org["lon"], org.get("display_name", "My Area"), 12
        else:
            bbox = entry["bbox"]
            c_lat = (bbox[0] + bbox[2]) / 2.0
            c_lon = (bbox[1] + bbox[3]) / 2.0
            res = plugin.offline_mgr.start_download(entry["id"], provider=prov)
            focus_lat, focus_lon, focus_name, focus_zoom = c_lat, c_lon, entry["name"], max(2, min(8, entry["min_zoom"] + 1))

        if not res.get("ok"):
            return f"⚠️ Could not start download for **{entry['name']}**: {res.get('error')}"
        # Only emit settings_updated if provider/style actually changed (avoids racing focus_location)
        cur_cfg = plugin.get_widget_settings()
        if cur_cfg.get("offline_tile_provider") != prov or cur_cfg.get("tile_style") != "local":
            saved = plugin.save_widget_settings({"offline_tile_provider": prov, "tile_style": "local"})
            plugin.state_hub.notify_settings_changed(saved)
        if focus_after:
            plugin.focus_map(focus_lat, focus_lon, focus_name, zoom=focus_zoom)
        st = res.get("status") or {}
        logger.info("MAP", f"[AI] Triggered offline download: region='{entry['id']}', provider='{prov}', focus_after={focus_after}")
        return (
            f"⏳ DOWNLOAD STARTED (IN PROGRESS — NOT COMPLETED YET)\n"
            f"Region: **{entry['name']}** (`{prov}`, {st.get('done', 0)}/{st.get('total', 0)} tiles, {st.get('percent', 0)}%).\n"
            + (f"🗺️ Map centered on **{focus_name}** (z{focus_zoom}); tiles will auto-load when finished.\n" if focus_after else "")
            + "IMPORTANT: The download is STILL RUNNING in the background. Tell the user it has STARTED and is downloading right now — do NOT claim it is already finished! You can verify real progress with `MAP__get_map_state`."
        )

    # Arbitrary place fallback: resolve coordinates -> check cache -> download bbox
    place = plugin.resolve_place(target)
    if "error" in place:
        return f"❌ Could not resolve '{target}': {place['error']}"

    lat, lon = float(place["lat"]), float(place["lon"])
    disp = place.get("display_name", target)
    already_cached = plugin.offline_mgr.has_tiles_for_area(lat, lon, provider=prov, zoom=11)

    if focus_after:
        plugin.focus_map(lat, lon, disp, zoom=11)

    if already_cached:
        saved = plugin.save_widget_settings({"offline_tile_provider": prov, "tile_style": "local"})
        plugin.state_hub.notify_settings_changed(saved)
        return f"✅ Area around **{disp}** is already cached locally (`{prov}`). Map centered there!"

    rad = max(5.0, min(80.0, float(radius_km or 18.0)))
    bbox = bbox_from_center(lat, lon, rad)
    res = plugin.offline_mgr.start_download_bbox(
        bbox=bbox,
        name=disp,
        provider=prov,
        min_zoom=6,
        max_zoom=13,
        region_id="custom_area",
    )
    if not res.get("ok"):
        return f"⚠️ Map centered on **{disp}**, but download could not start: {res.get('error')}"
    cur_cfg = plugin.get_widget_settings()
    if cur_cfg.get("offline_tile_provider") != prov or cur_cfg.get("tile_style") != "local":
        saved = plugin.save_widget_settings({"offline_tile_provider": prov, "tile_style": "local"})
        plugin.state_hub.notify_settings_changed(saved)
    st = res.get("status") or {}
    logger.info("MAP", f"[AI] Triggered dynamic offline download: place='{disp}', radius_km={rad:.0f}, provider='{prov}', tiles={st.get('total', 0)}")
    return (
        f"⏳ DOWNLOAD STARTED (IN PROGRESS — NOT COMPLETED YET)\n"
        f"Area: **{disp}** (`{prov}`, ±{rad:.0f} km, {st.get('done', 0)}/{st.get('total', 0)} tiles, {st.get('percent', 0)}%).\n"
        f"IMPORTANT: The download is STILL RUNNING in the background. Tell the user it has STARTED and is downloading right now — do NOT claim it is already finished! You can verify real progress with `MAP__get_map_state`."
    )


def cancel_offline_download_text(plugin) -> str:
    plugin.offline_mgr.cancel_download()
    logger.info("MAP", "[AI] Cancelled offline map download.")
    return "🛑 Offline map download cancelled."


def recenter_map_text(plugin) -> str:
    plugin.state_hub.notify_recenter()
    logger.debug("MAP", "[AI] Recentered Maps widget.")
    return "🎯 Maps widget recentered on your active/home position."


def set_map_style_text(plugin, style: str = "", offline_provider: str = "") -> str:
    patch = {}
    s = str(style or "").strip().lower()
    if s:
        if s not in _VALID_STYLES:
            return f"❌ Invalid style '{style}'. Valid: {', '.join(sorted(_VALID_STYLES))}."
        patch["tile_style"] = s
        if s != "local":
            patch["enable_online_services"] = True
    p = str(offline_provider or "").strip().lower()
    if p:
        if p in OFFLINE_PROVIDERS or p.startswith("local:"):
            patch["offline_tile_provider"] = p
        else:
            return f"❌ Invalid provider '{offline_provider}'. Valid: {', '.join(sorted(OFFLINE_PROVIDERS))} or local:<id>."
    if not patch:
        cur = plugin.get_widget_settings()
        return f"🎨 Current style: `{cur.get('tile_style')}` · Offline layer: `{cur.get('offline_tile_provider')}`"
    saved = plugin.save_widget_settings(patch)
    plugin.state_hub.notify_settings_changed(saved)
    logger.info("MAP", f"[AI] Updated map style/provider: style='{saved.get('tile_style')}', offline_provider='{saved.get('offline_tile_provider')}'")
    return f"🎨 Map updated — style: `{saved.get('tile_style')}`, offline layer: `{saved.get('offline_tile_provider')}`."


def list_local_sources_text(plugin) -> str:
    sources = plugin.local_sources.list_sources()
    if not sources:
        return "📂 No external local map sources (XYZ/MBTiles) linked yet."
    lines = [f"📂 **External Local Map Sources ({len(sources)}):**"]
    for s in sources:
        st = "OK" if s.get("exists", True) else "MISSING"
        lines.append(
            f"- `local:{s['id']}` — **{s['name']}** [{s['kind'].upper()}, {s['tiles']} tiles, z{s['min_zoom']}-{s['max_zoom']}, {s['mb']} MB, {st}]"
        )
    return "\n".join(lines)
