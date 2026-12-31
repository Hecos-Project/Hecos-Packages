# Maps Plugin (`maps`)

Local-first interactive **Maps** plugin and widget for Hecos, powered by bundled **MapLibre GL** + **Leaflet** fallback, offline world vector GeoJSON/gazetteer (`273` cities & countries), persistent disk tile cache, external local map sources (**XYZ/TMS** folders & **`.mbtiles`**), saved pins, geodesic/OSRM routing, and full real-time autonomous AI control over SSE.

---

## Key Features
- **Local-First by Default:** Zero external network calls unless `enable_online_services` is explicitly enabled in the widget settings (⚙️).
- **Persistent User Data (`hecos/data/map/`):** Offline tile cache, settings, pins, geocode cache, navigation state, and external local source links live outside `hecos/hpm/map/`, so updates and reinstalls preserve your downloaded maps automatically.
  - On uninstall in HPM, an optional checkbox (*"Also delete saved data & offline caches"*) lets you choose whether to keep or purge `hecos/data/map/`.
- **Downloadable Offline Regions:**
  - Curated regions (`home_area`, `home_wide`, `sardegna`, `italy_*`, `france`, `spain`, `germany`, `uk`, `europe`, `north_america`, `south_america`, `asia`, `africa`, `oceania`, `antarctica`, `world_base`).
  - Dynamic bounding-box downloads for **any** arbitrary place requested by the AI.
  - Providers: `esri_streets`, `osm`, `esri_sat`.
- **External Local Map Files (zero extra deps):**
  - **XYZ / TMS tile folders** (`<folder>/{z}/{x}/{y}.png|jpg|jpeg|webp`).
  - **`.mbtiles` SQLite archives** (raster PNG/JPG/WEBP, read-only, automatic TMS Y-flip).
  - Unlinking a local source only removes the reference — your original files on disk are never deleted.
- **Opt-In Online Layers:** OpenFreeMap 3D (`vector_dark`, `vector_liberty`), OpenStreetMap (`osm`), ESRI Satellite HD (`satellite`), OpenTopoMap (`topo`), Nominatim/Photon/Open-Meteo geocoding, IP geolocation, and OSRM road routing.
- **Live SSE Control:** Every AI tool and slash command updates open Maps widgets immediately (`focus_location`, `pins_updated`, `route_updated`, `route_cleared`, `settings_updated`, `offline_updated`, `recenter`).

---

## LLM Tools (`MAP__*`) — 16 Total
- `MAP__get_home_location` — Read the user's home location from profile.
- `MAP__geocode` — Resolve a city, address, pin, or `lat, lon` (and optionally center the map).
- `MAP__focus_location` — Move and zoom the live Maps widget to any place.
- `MAP__recenter_map` — Recenter the live Maps widget on active/home position.
- `MAP__add_pin` / `MAP__list_pins` / `MAP__remove_pin` — Persistent pin CRUD synced live.
- `MAP__set_destination` / `MAP__swap_route` / `MAP__clear_destination` — Distance, bearing, ETA & live route line.
- `MAP__get_map_state` — Inspect active position, route, pins, settings, and cache stats.
- `MAP__list_offline_regions` — List curated downloadable regions & disk cache usage.
- `MAP__download_offline_region` — Check cache, download a curated region or any arbitrary place bbox, and focus the map there.
- `MAP__cancel_offline_download` — Cancel an active offline tile download.
- `MAP__set_map_style` — Switch map theme or active offline layer (`esri_streets`, `osm`, `esri_sat`, or `local:<id>`).
- `MAP__list_local_sources` — List linked external XYZ/TMS folders and `.mbtiles` files.

---

## Slash Commands
- `/map <place | pin | lat, lon>` (`/mappa`) — Focus the Maps widget.
- `/pin <name> [| <place>]` — Save a pin.
- `/pins` — List saved pins.
- `/route [origin ->] <destination>` (`/rotta`, `/dist`, `/distanza`) — Draw route & ETA.
- `/swap` (`/inverti`) — Swap active route origin and destination.
- `/map_clear` — Clear active route.
- `/recenter` — Recenter on active/home position.
- `/map_download <region or place>` — Check & download an offline map region or place.

---

## Logging & Diagnostics
All module events emit under module tag **`MAP`** in the centralized **Log Command Center** (and `hecos_main.log` / `hecos_debug.log`):
- **`INFO`:** data migration, offline download start/progress/completion/cancel, cache clear, local XYZ/MBTiles source registration, autonomous AI actions (`[AI] ...`).
- **`DEBUG`:** per-tile errors, download progress milestones (25%/50%/75%), pin add/remove, SSE broadcasts (`focus_location`, `route_updated`, `settings_updated`, `recenter`), geocoder fallbacks.
- **`WARNING`:** persistence write failures or migration errors.

---

## Installation
Packaged as a signed `.hpkg` archive and managed via the Hecos Package Manager (`map-1.7.1.hpkg`).
