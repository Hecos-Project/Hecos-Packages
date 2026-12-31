/**
 * map_widget_engine.js
 * Modular map renderer supporting:
 *   1) Local Vector (50m offline GeoJSON + local city labels + auto-mounted offline cached street tiles)
 *   2) Opt-in Online 3D Vector (OpenFreeMap) & Raster Layers (OSM / ESRI Satellite / OpenTopoMap)
 *   3) Automatic Leaflet fallback when WebGL is unavailable
 */
(function (global) {
    'use strict';

    const LOCAL_GEOJSON_URL = '/ext/map_widget/static/data/countries.geo.json';
    const LOCAL_CITIES_URL = '/ext/map_widget/static/data/cities_local.json';

    const STYLE_LABELS = {
        local: 'Local Vector (Offline)',
        vector_dark: 'OpenFreeMap 3D Dark',
        vector_liberty: 'OpenFreeMap Liberty',
        osm: 'OpenStreetMap',
        satellite: 'Satellite HD (ESRI)',
        topo: 'OpenTopoMap'
    };

    const ONLINE_STYLE_URLS = {
        vector_dark: 'https://tiles.openfreemap.org/styles/dark',
        vector_liberty: 'https://tiles.openfreemap.org/styles/liberty'
    };

    const ONLINE_RASTER_PROVIDERS = {
        osm: {
            url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
            attribution: '&copy; OpenStreetMap contributors',
            maxZoom: 19
        },
        satellite: {
            url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
            attribution: '&copy; Esri World Imagery',
            maxZoom: 18
        },
        topo: {
            url: 'https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
            attribution: '&copy; OpenTopoMap',
            maxZoom: 17
        }
    };

    function tr(key, fallback) {
        return (global.MW_I18N && global.MW_I18N[key]) || (global.I18N && global.I18N[key]) || fallback;
    }

    function escHtml(s) {
        return String(s ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function buildGraticuleGeoJSON() {
        const features = [];
        for (let lon = -180; lon <= 180; lon += 10) {
            features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[lon, -80], [lon, 80]] } });
        }
        for (let lat = -60; lat <= 75; lat += 10) {
            const pts = [];
            for (let lon = -180; lon <= 180; lon += 10) pts.push([lon, lat]);
            features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: pts } });
        }
        return { type: 'FeatureCollection', features };
    }

    function citiesToGeoJSON(citiesDict) {
        const seen = new Set();
        const features = [];
        Object.values(citiesDict || {}).forEach((item) => {
            if (!item || typeof item.lat !== 'number' || typeof item.lon !== 'number') return;
            const raw = String(item.display_name || '');
            if (!raw.includes(',')) return;
            const label = raw.split(',')[0].trim();
            const sig = `${label}|${item.lat.toFixed(2)}|${item.lon.toFixed(2)}`;
            if (!label || seen.has(sig)) return;
            seen.add(sig);
            features.push({
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [item.lon, item.lat] },
                properties: { name: label, lat: item.lat, lon: item.lon }
            });
        });
        return { type: 'FeatureCollection', features };
    }

    function buildRasterStyle(cfg) {
        return {
            version: 8,
            sources: {
                raster_tiles: {
                    type: 'raster',
                    tiles: [cfg.url],
                    tileSize: 256,
                    attribution: cfg.attribution,
                    maxzoom: cfg.maxZoom || 18
                }
            },
            layers: [{ id: 'raster-layer', type: 'raster', source: 'raster_tiles' }]
        };
    }

    class MapWidgetEngine {
        constructor(hostWidget) {
            this.host = hostWidget;
            this.engine = null;
            this.map = null;
            this.tileLayer = null;
            this.localGeoLayer = null;
            this.homeMarker = null;
            this.originMarker = null;
            this.destMarker = null;
            this.leafletRouteLine = null;
            this.activeRouteData = null;
            this.cityMarkers = [];
            this.isInitialized = false;
            this.currentStyleKey = null;
            this.localCountriesCache = null;
            this.localCitiesCache = null;
            this.hasOfflineTiles = false;
            this.offlineProvider = 'esri_streets';
            this.offlineMinZoom = 0;
            this.offlineMaxZoom = 15;
            this.cacheRev = 1;
        }

        setOfflineCacheMeta(hasTiles, provider, minZoom = 0, maxZoom = 15, forceBump = false) {
            const nextHas = Boolean(hasTiles);
            const nextProv = provider || this.offlineProvider || 'esri_streets';
            const nextMin = Number.isFinite(Number(minZoom)) ? Math.max(0, Number(minZoom)) : 0;
            const nextMax = Number.isFinite(Number(maxZoom)) ? Math.min(18, Math.max(0, Number(maxZoom))) : 15;
            if (
                forceBump
                || nextHas !== this.hasOfflineTiles
                || nextProv !== this.offlineProvider
                || nextMin !== this.offlineMinZoom
                || nextMax !== this.offlineMaxZoom
            ) {
                this.cacheRev += 1;
            }
            this.hasOfflineTiles = nextHas;
            this.offlineProvider = nextProv;
            this.offlineMinZoom = nextMin;
            this.offlineMaxZoom = nextMax;
        }

        async ensureLocalData() {
            if (!this.localCountriesCache) {
                try {
                    const r = await fetch(LOCAL_GEOJSON_URL);
                    this.localCountriesCache = await r.json();
                } catch (_) {
                    this.localCountriesCache = { type: 'FeatureCollection', features: [] };
                }
            }
            if (!this.localCitiesCache) {
                try {
                    const r = await fetch(LOCAL_CITIES_URL);
                    this.localCitiesCache = await r.json();
                } catch (_) {
                    this.localCitiesCache = {};
                }
            }
        }

        _offlineTileUrl() {
            if (typeof this.offlineProvider === 'string' && this.offlineProvider.startsWith('local:')) {
                const sid = encodeURIComponent(this.offlineProvider.slice(6));
                return `/api/widgets/map/tiles/local/${sid}/{z}/{x}/{y}?v=${this.cacheRev}`;
            }
            return `/api/widgets/map/tiles/${this.offlineProvider}/{z}/{x}/{y}?v=${this.cacheRev}`;
        }

        async buildLocalVectorStyle() {
            await this.ensureLocalData();
            const graticule = buildGraticuleGeoJSON();
            const cities = citiesToGeoJSON(this.localCitiesCache);
            const sources = {
                graticule: { type: 'geojson', data: graticule },
                countries: { type: 'geojson', data: this.localCountriesCache },
                cities: { type: 'geojson', data: cities }
            };
            const layers = [
                { id: 'bg', type: 'background', paint: { 'background-color': '#0b101d' } },
                { id: 'grat-lines', type: 'line', source: 'graticule', paint: { 'line-color': '#18233d', 'line-width': 0.8 } },
                { id: 'country-fill', type: 'fill', source: 'countries', paint: { 'fill-color': '#18243c', 'fill-opacity': 0.94 } },
                { id: 'country-outline', type: 'line', source: 'countries', paint: { 'line-color': '#4d6ea8', 'line-width': 1.15 } },
                { id: 'city-dots', type: 'circle', source: 'cities', paint: { 'circle-radius': 3, 'circle-color': '#6c8cff', 'circle-stroke-width': 1, 'circle-stroke-color': '#0b101d' } }
            ];
            if (this.hasOfflineTiles) {
                sources.offline_cached_tiles = {
                    type: 'raster',
                    tiles: [this._offlineTileUrl()],
                    tileSize: 256,
                    minzoom: this.offlineMinZoom,
                    maxzoom: this.offlineMaxZoom
                };
                layers.push({ id: 'offline-cached-layer', type: 'raster', source: 'offline_cached_tiles' });
            }
            return { version: 8, sources, layers };
        }

        async resolveMapLibreStyleSpec(styleKey) {
            if (styleKey === 'local') return this.buildLocalVectorStyle();
            if (ONLINE_STYLE_URLS[styleKey]) return ONLINE_STYLE_URLS[styleKey];
            if (ONLINE_RASTER_PROVIDERS[styleKey]) return buildRasterStyle(ONLINE_RASTER_PROVIDERS[styleKey]);
            return this.buildLocalVectorStyle();
        }

        clearCityMarkers() {
            this.cityMarkers.forEach((m) => { try { m.remove(); } catch (_) {} });
            this.cityMarkers = [];
        }

        async renderLocalCityLabels(position, styleKey) {
            this.clearCityMarkers();
            if (styleKey !== 'local' || this.hasOfflineTiles || !this.map || this.engine !== 'maplibre' || typeof global.maplibregl === 'undefined') {
                return;
            }
            await this.ensureLocalData();
            const cities = citiesToGeoJSON(this.localCitiesCache).features;
            const refLat = position ? position.lat : 41.9;
            const refLon = position ? position.lon : 12.5;
            const ranked = cities
                .map((f) => {
                    const [lon, lat] = f.geometry.coordinates;
                    return { name: f.properties.name, lat, lon, dist: Math.hypot(lat - refLat, lon - refLon) };
                })
                .sort((a, b) => a.dist - b.dist)
                .slice(0, 14);

            ranked.forEach((c) => {
                if (position && c.dist < 0.01) return;
                const lbl = document.createElement('div');
                lbl.className = 'mw-local-city-label';
                lbl.textContent = c.name;
                const m = new global.maplibregl.Marker({ element: lbl, anchor: 'bottom' })
                    .setLngLat([c.lon, c.lat])
                    .addTo(this.map);
                this.cityMarkers.push(m);
            });
        }

        resolvedDisplayZoom(settings, styleKey) {
            const rawZoom = settings.zoom || 13;
            if (styleKey === 'local' && !this.hasOfflineTiles) {
                return Math.min(rawZoom, 6);
            }
            return rawZoom;
        }

        getCurrentZoom() {
            if (!this.map) return this.host?.settings?.zoom || 13;
            try {
                if (typeof this.map.getZoom === 'function') return this.map.getZoom();
            } catch (_) {}
            return this.host?.settings?.zoom || 13;
        }

        resize() {
            if (!this.map) return;
            try {
                if (this.engine === 'maplibre' && typeof this.map.resize === 'function') this.map.resize();
                else if (this.engine === 'leaflet' && typeof this.map.invalidateSize === 'function') this.map.invalidateSize();
            } catch (_) {}
        }

        recenter(position, settings, styleKey) {
            if (!this.map || !position) return;
            const zoom = this.resolvedDisplayZoom(settings, styleKey);
            if (this.engine === 'maplibre') {
                this.map.jumpTo({ center: [position.lon, position.lat], zoom });
            } else if (this.engine === 'leaflet') {
                this.map.setView([position.lat, position.lon], zoom);
            }
            this.resize();
        }

        async applyEffectiveStyle(position, settings, styleKey, forceReloadLocal = false, preserveView = false) {
            if (!this.isInitialized || !this.map) return;
            if (this.engine === 'maplibre') {
                if (this.currentStyleKey === styleKey && !(styleKey === 'local' && forceReloadLocal)) {
                    await this.renderLocalCityLabels(position, styleKey);
                    return;
                }
                const keepCenter = preserveView ? this.map.getCenter() : null;
                const keepZoom = preserveView ? this.map.getZoom() : null;
                const keepPitch = preserveView ? this.map.getPitch() : null;
                if (styleKey !== 'local') {
                    const dlTpl = tr('ext_map_downloading_map', 'Downloading map tiles…');
                    this.host._setDownloadBanner(true, `${dlTpl} (${STYLE_LABELS[styleKey] || styleKey})`);
                } else {
                    this.host._setDownloadBanner(false);
                }
                const spec = await this.resolveMapLibreStyleSpec(styleKey);
                this.currentStyleKey = styleKey;
                const targetCenter = keepCenter ? [keepCenter.lng, keepCenter.lat] : (position ? [position.lon, position.lat] : null);
                const targetZoom = Number.isFinite(keepZoom) ? keepZoom : this.resolvedDisplayZoom(settings, styleKey);
                const targetPitch = Number.isFinite(keepPitch) ? keepPitch : ((styleKey === 'vector_dark' || styleKey === 'vector_liberty') ? 32 : 0);
                this.map.once('style.load', async () => {
                    if (targetCenter && !this.activeRouteData) {
                        this.map.jumpTo({
                            center: targetCenter,
                            zoom: targetZoom,
                            pitch: targetPitch
                        });
                    }
                    await this.renderLocalCityLabels(position, styleKey);
                    if (this.activeRouteData) this.renderRouteOverlay(this.activeRouteData);
                    if (global.mapWidgetPins) global.mapWidgetPins.renderMapMarkers();
                    if (global.mapWidgetRoute) global.mapWidgetRoute.updateTechHud();
                });
                this.map.once('idle', () => this.host._setDownloadBanner(false));
                // When forceReloadLocal is true (e.g. fresh offline tiles finished downloading),
                // disable MapLibre's style diffing so the old SourceCache & 404 tiles are fully evicted.
                if (forceReloadLocal) {
                    this.map.setStyle(spec, { diff: false });
                } else {
                    this.map.setStyle(spec);
                }
                if (targetCenter) {
                    this.map.jumpTo({
                        center: targetCenter,
                        zoom: targetZoom,
                        pitch: targetPitch
                    });
                }
            } else if (this.engine === 'leaflet') {
                await this.applyLeafletStyle(styleKey);
            }
        }

        async applyLeafletStyle(styleKey) {
            if (!this.map || typeof global.L === 'undefined') return;
            if (this.tileLayer) { try { this.map.removeLayer(this.tileLayer); } catch (_) {} this.tileLayer = null; }
            if (this.localGeoLayer) { try { this.map.removeLayer(this.localGeoLayer); } catch (_) {} this.localGeoLayer = null; }

            if (styleKey === 'local') {
                this.host._setDownloadBanner(false);
                await this.ensureLocalData();
                this.localGeoLayer = global.L.geoJSON(this.localCountriesCache, {
                    style: { color: '#4d6ea8', weight: 1.15, fillColor: '#18243c', fillOpacity: 0.94 }
                }).addTo(this.map);
                if (this.hasOfflineTiles) {
                    this.tileLayer = global.L.tileLayer(this._offlineTileUrl(), {
                        minZoom: 0,
                        minNativeZoom: this.offlineMinZoom,
                        maxNativeZoom: this.offlineMaxZoom,
                        maxZoom: 18
                    }).addTo(this.map);
                }
            } else {
                const cfg = ONLINE_RASTER_PROVIDERS[styleKey] || ONLINE_RASTER_PROVIDERS.osm;
                const dlTpl = tr('ext_map_downloading_map', 'Downloading map tiles…');
                this.host._setDownloadBanner(true, `${dlTpl} (${STYLE_LABELS[styleKey] || styleKey})`);
                this.tileLayer = global.L.tileLayer(cfg.url, { maxZoom: cfg.maxZoom || 18, attribution: cfg.attribution });
                this.tileLayer.on('load', () => this.host._setDownloadBanner(false));
                this.tileLayer.on('tileerror', () => this.host._setDownloadBanner(false));
                this.tileLayer.addTo(this.map);
            }
            this.currentStyleKey = styleKey;
        }

        async initMap(lat, lon, settings, styleKey) {
            if (this.isInitialized && this.map) return;
            const mapEl = this.host._el('mw-map');
            if (!mapEl) return;

            const zoom = this.resolvedDisplayZoom(settings, styleKey);
            if (typeof global.maplibregl !== 'undefined') {
                try {
                    if (styleKey !== 'local') {
                        const dlTpl = tr('ext_map_downloading_map', 'Downloading map tiles…');
                        this.host._setDownloadBanner(true, `${dlTpl} (${STYLE_LABELS[styleKey] || styleKey})`);
                    }
                    const styleSpec = await this.resolveMapLibreStyleSpec(styleKey);
                    this.currentStyleKey = styleKey;
                    this.map = new global.maplibregl.Map({
                        container: mapEl,
                        style: styleSpec,
                        center: [lon, lat],
                        zoom,
                        pitch: (styleKey === 'vector_dark' || styleKey === 'vector_liberty') ? 32 : 0,
                        attributionControl: true
                    });
                    this.map.addControl(new global.maplibregl.NavigationControl({ showCompass: false }), 'top-left');
                    this.map.on('styleimagemissing', () => {});
                    this.map.on('idle', () => this.host._setDownloadBanner(false));
                    this.map.on('error', (evt) => {
                        const msg = String(evt && evt.error && evt.error.message || '');
                        if (this.currentStyleKey !== 'local' && (/failed to fetch/i.test(msg) || /networkerror/i.test(msg))) {
                            this.host._setDownloadBanner(false);
                            this.host._setNote(tr('ext_map_online_style_fallback', 'Online map connection failed → Local Vector'));
                        }
                    });
                    this.map.on('zoomend', () => global.mapWidgetRoute && global.mapWidgetRoute.updateTechHud());
                    this.map.on('click', (e) => {
                        const tgt = e.originalEvent && e.originalEvent.target;
                        if (tgt && tgt.closest && tgt.closest('.maplibregl-marker,.maplibregl-popup,.maplibregl-ctrl')) return;
                        if (global.mapWidgetRoute && e.lngLat) {
                            global.mapWidgetRoute.showMapClickMenu(e.lngLat.lat, e.lngLat.lng);
                        }
                    });
                    this.engine = 'maplibre';
                    this.isInitialized = true;
                } catch (_) {
                    this.map = null;
                }
            }

            if (!this.isInitialized && typeof global.L !== 'undefined') {
                this.map = global.L.map(mapEl, { center: [lat, lon], zoom, zoomControl: true, attributionControl: true, scrollWheelZoom: false });
                this.map.on('zoomend', () => global.mapWidgetRoute && global.mapWidgetRoute.updateTechHud());
                this.map.on('click', (e) => {
                    if (global.mapWidgetRoute && e.latlng) {
                        global.mapWidgetRoute.showMapClickMenu(e.latlng.lat, e.latlng.lng);
                    }
                });
                this.engine = 'leaflet';
                this.isInitialized = true;
                await this.applyLeafletStyle(styleKey);
            }

            if (this.isInitialized && 'ResizeObserver' in global) {
                const ro = new ResizeObserver(() => this.resize());
                const container = this.host._el('mw-map-container');
                if (container) ro.observe(container);
            }
        }

        _buildPlacePopupNode(emoji, shortName, fullAddress, lat, lon, extraHtml = '') {
            const wrap = document.createElement('div');
            wrap.className = 'mw-click-menu';
            const dms = typeof global.mapWidgetDms === 'function'
                ? `${global.mapWidgetDms(lat, true)} ${global.mapWidgetDms(lon, false)}`
                : '';
            wrap.innerHTML =
                `<b>${emoji} ${escHtml(shortName)}</b>` +
                (fullAddress && fullAddress !== shortName ? `<div class="mw-popup-addr">${escHtml(fullAddress)}</div>` : '') +
                (extraHtml ? `<div class="mw-popup-addr">${extraHtml}</div>` : '') +
                `<div class="mw-click-coords">${Number(lat).toFixed(5)}, ${Number(lon).toFixed(5)}${dms ? ` · ${dms}` : ''}</div>`;

            const acts = document.createElement('div');
            acts.className = 'mw-click-actions';

            const bPin = document.createElement('button');
            bPin.type = 'button';
            bPin.className = 'mw-fallback-btn';
            bPin.textContent = `📌 ${tr('ext_map_click_pin', 'Pin')}`;
            bPin.onclick = () => {
                if (global.mapWidgetPins) global.mapWidgetPins.togglePinPopover(Number(lat), Number(lon), shortName, fullAddress || shortName);
            };

            const bCp = document.createElement('button');
            bCp.type = 'button';
            bCp.className = 'mw-fallback-btn';
            bCp.innerHTML = '<i class="fas fa-copy"></i>';
            bCp.title = tr('ext_map_copy_info', 'Copy address & coordinates');
            bCp.onclick = () => {
                const payload = fullAddress && fullAddress !== shortName
                    ? `${shortName} | ${fullAddress} | ${Number(lat).toFixed(5)}, ${Number(lon).toFixed(5)}`
                    : `${shortName} | ${Number(lat).toFixed(5)}, ${Number(lon).toFixed(5)}`;
                if (global.mapWidgetCopyText) global.mapWidgetCopyText(payload, bCp);
            };

            acts.appendChild(bPin);
            acts.appendChild(bCp);
            wrap.appendChild(acts);
            return wrap;
        }

        renderMarkerAndView(lat, lon, emoji, shortName, displayName, settings, styleKey, zoomOverride = null) {
            const popupNode = this._buildPlacePopupNode(emoji, shortName, displayName, lat, lon);
            const zoom = zoomOverride ? Math.max(2, Math.min(18, Number(zoomOverride))) : this.resolvedDisplayZoom(settings, styleKey);

            if (this.engine === 'maplibre' && this.map) {
                const el = document.createElement('div');
                el.className = 'mw-marker-home';
                el.title = `${displayName || shortName}\n${Number(lat).toFixed(5)}, ${Number(lon).toFixed(5)}`;
                el.innerHTML = `<span style="line-height:32px; font-size:18px;">${emoji}</span>`;
                if (this.homeMarker) { try { this.homeMarker.remove(); } catch (_) {} }
                const popup = new global.maplibregl.Popup({ offset: 22 }).setDOMContent(popupNode);
                this.homeMarker = new global.maplibregl.Marker({ element: el })
                    .setLngLat([lon, lat])
                    .setPopup(popup)
                    .addTo(this.map);
                this.map.jumpTo({ center: [lon, lat], zoom });
            } else if (this.engine === 'leaflet' && this.map && typeof global.L !== 'undefined') {
                const icon = global.L.divIcon({
                    className: 'mw-marker-home',
                    html: `<span style="line-height:32px; font-size:18px;">${emoji}</span>`,
                    iconSize: [32, 32],
                    iconAnchor: [16, 32],
                    popupAnchor: [0, -32]
                });
                if (this.homeMarker) {
                    this.homeMarker.setIcon(icon);
                    this.homeMarker.setLatLng([lat, lon]);
                    const popup = this.homeMarker.getPopup();
                    if (popup) popup.setContent(popupNode);
                } else {
                    this.homeMarker = global.L.marker([lat, lon], { icon }).addTo(this.map).bindPopup(popupNode, { className: 'mw-popup' });
                }
                this.map.setView([lat, lon], zoom);
            }
            setTimeout(() => this.resize(), 120);
        }

        clearRouteOverlay() {
            this.activeRouteData = null;
            if (this.originMarker) { try { this.originMarker.remove(); } catch (_) {} this.originMarker = null; }
            if (this.destMarker) { try { this.destMarker.remove(); } catch (_) {} this.destMarker = null; }
            if (this.leafletRouteLine && this.map) { try { this.map.removeLayer(this.leafletRouteLine); } catch (_) {} this.leafletRouteLine = null; }
            if (this.engine === 'maplibre' && this.map) {
                try {
                    if (this.map.getLayer('mw-route-line')) this.map.removeLayer('mw-route-line');
                    if (this.map.getSource('mw-route-src')) this.map.removeSource('mw-route-src');
                } catch (_) {}
            }
        }

        renderRouteOverlay(route) {
            if (!route || !route.geometry || !this.map) return;
            this.clearRouteOverlay();
            this.activeRouteData = route;
            const org = route.origin || {};
            const dest = route.destination || {};
            const olat = Number(org.lat);
            const olon = Number(org.lon);
            const dlat = Number(dest.lat);
            const dlon = Number(dest.lon);

            const orgNode = this._buildPlacePopupNode('🚩', org.name || 'Origin', org.address || org.name || '', olat, olon);
            const destExtra = `${route.distance_km} km · ${escHtml(route.cardinal || '')} (${route.bearing_deg}°)`;
            const destNode = this._buildPlacePopupNode('🎯', dest.name || 'Destination', dest.address || dest.name || '', dlat, dlon, destExtra);
            const destActs = destNode.querySelector('.mw-click-actions');
            if (destActs) {
                const swB = document.createElement('button');
                swB.type = 'button';
                swB.className = 'mw-fallback-btn';
                swB.textContent = '⇄';
                swB.title = tr('ext_map_swap_route', 'Swap origin & destination');
                swB.onclick = () => global.mapWidgetRoute && global.mapWidgetRoute.swapRoute();
                destActs.prepend(swB);
            }

            if (this.engine === 'maplibre' && typeof global.maplibregl !== 'undefined') {
                const feat = { type: 'Feature', geometry: route.geometry, properties: {} };
                try {
                    this.map.addSource('mw-route-src', { type: 'geojson', data: feat });
                    this.map.addLayer({
                        id: 'mw-route-line',
                        type: 'line',
                        source: 'mw-route-src',
                        paint: { 'line-color': '#10b981', 'line-width': 3.2, 'line-dasharray': [2, 1.4] }
                    });
                } catch (_) {}
                if (Number.isFinite(olat) && Number.isFinite(olon)) {
                    const oel = document.createElement('div');
                    oel.className = 'mw-marker-origin';
                    oel.textContent = '🚩';
                    oel.title = `${org.address || org.name || 'Origin'}\n${olat.toFixed(5)}, ${olon.toFixed(5)}`;
                    const opopup = new global.maplibregl.Popup({ offset: 18 }).setDOMContent(orgNode);
                    this.originMarker = new global.maplibregl.Marker({ element: oel }).setLngLat([olon, olat]).setPopup(opopup).addTo(this.map);
                }
                if (Number.isFinite(dlat) && Number.isFinite(dlon)) {
                    const el = document.createElement('div');
                    el.className = 'mw-marker-dest';
                    el.textContent = '🎯';
                    el.title = `${dest.address || dest.name || 'Destination'}\n${dlat.toFixed(5)}, ${dlon.toFixed(5)}`;
                    const popup = new global.maplibregl.Popup({ offset: 18 }).setDOMContent(destNode);
                    this.destMarker = new global.maplibregl.Marker({ element: el }).setLngLat([dlon, dlat]).setPopup(popup).addTo(this.map);
                }
                if (Array.isArray(route.bounds) && route.bounds.length === 2) {
                    try { this.map.fitBounds(route.bounds, { padding: 36, maxZoom: 13, duration: 450 }); } catch (_) {}
                }
            } else if (this.engine === 'leaflet' && typeof global.L !== 'undefined') {
                const latlngs = (route.geometry.coordinates || []).map(c => [c[1], c[0]]);
                this.leafletRouteLine = global.L.polyline(latlngs, { color: '#10b981', weight: 3.5, dashArray: '6, 5' }).addTo(this.map);
                if (Number.isFinite(olat) && Number.isFinite(olon)) {
                    const oicon = global.L.divIcon({ className: 'mw-marker-origin', html: '<span>🚩</span>', iconSize: [26, 26], iconAnchor: [13, 13] });
                    this.originMarker = global.L.marker([olat, olon], { icon: oicon }).addTo(this.map).bindPopup(orgNode);
                }
                if (Number.isFinite(dlat) && Number.isFinite(dlon)) {
                    const icon = global.L.divIcon({ className: 'mw-marker-dest', html: '<span>🎯</span>', iconSize: [26, 26], iconAnchor: [13, 13] });
                    this.destMarker = global.L.marker([dlat, dlon], { icon }).addTo(this.map).bindPopup(destNode);
                }
                if (latlngs.length >= 2) {
                    try { this.map.fitBounds(this.leafletRouteLine.getBounds(), { padding: [28, 28], maxZoom: 13 }); } catch (_) {}
                }
            }
        }
    }

    global.MapWidgetEngine = MapWidgetEngine;
    global.MAP_STYLE_LABELS = STYLE_LABELS;
})(window);
