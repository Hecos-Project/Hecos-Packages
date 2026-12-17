/**
 * map_widget_offline_ui.js
 * World & regional offline map pack catalog, download progress tracker,
 * provider switcher (Streets ESRI / OSM / Satellite HD), and cache controls.
 */
(function (global) {
    'use strict';

    const GROUP_FALLBACKS = {
        local: 'Your Area (Detailed Streets)',
        italy: 'Italy',
        europe: 'Europe',
        world: 'World / Continents'
    };

    const PROVIDER_LABELS = {
        esri_streets: 'Streets (ESRI)',
        osm: 'OpenStreetMap',
        esri_sat: 'Satellite HD'
    };

    function tr(key, fallback) {
        return (global.MW_I18N && global.MW_I18N[key]) || (global.I18N && global.I18N[key]) || fallback;
    }

    const mapWidgetOffline = {
        _pollTimer: null,
        _catalogLoaded: false,
        _wasDownloading: false,
        _lastStatus: null,

        _el(id) {
            return (global.mapWidget && typeof global.mapWidget._el === 'function')
                ? global.mapWidget._el(id)
                : document.getElementById(id);
        },

        async loadCatalogAndStatus(lat = null, lon = null) {
            try {
                const params = new URLSearchParams();
                if (typeof lat === 'number' && typeof lon === 'number') {
                    params.set('lat', String(lat));
                    params.set('lon', String(lon));
                }
                const qs = params.toString() ? `?${params.toString()}` : '';
                const res = await fetch(`/api/widgets/map/offline/catalog${qs}`, { cache: 'no-store' });
                const data = await res.json();
                if (!data || !data.ok) return;

                this._populateRegions(data.regions || []);
                this._renderStatus(data.status || {});
                this._catalogLoaded = true;
            } catch (_) {}
        },

        _populateRegions(regions) {
            const sel = this._el('mw-offline-region');
            if (!sel) return;
            const prev = sel.value;
            sel.innerHTML = '';

            const byGroup = new Map();
            regions.forEach((r) => {
                const g = r.group || 'world';
                if (!byGroup.has(g)) byGroup.set(g, []);
                byGroup.get(g).push(r);
            });

            byGroup.forEach((items, gKey) => {
                const og = document.createElement('optgroup');
                og.label = tr(`ext_map_grp_${gKey}`, GROUP_FALLBACKS[gKey] || gKey);
                items.forEach((r) => {
                    const opt = document.createElement('option');
                    opt.value = r.id;
                    const regLabel = tr(`ext_map_reg_${r.id}`, r.name);
                    opt.textContent = `${regLabel} (~${r.estimated_mb} MB)`;
                    og.appendChild(opt);
                });
                sel.appendChild(og);
            });

            if (prev && Array.from(sel.options).some(o => o.value === prev)) {
                sel.value = prev;
            }
        },

        _refreshProviderOptionLabels(cache) {
            const provSel = this._el('mw-offline-provider');
            if (!provSel) return;
            const providers = (cache && cache.providers) || {};
            Array.from(provSel.options).forEach((opt) => {
                const base = PROVIDER_LABELS[opt.value] || opt.value;
                const meta = providers[opt.value];
                opt.textContent = (meta && meta.tiles > 0) ? `${base} (${meta.tiles})` : base;
            });
        },

        _activeProviderMeta(cache, provider) {
            const providers = (cache && cache.providers) || {};
            return providers[provider] || null;
        },

        _renderStatus(status) {
            this._lastStatus = status || {};
            const cache = status.cache || {};
            const infoEl = this._el('mw-offline-cache-info');
            const tilesUnit = tr('ext_map_tiles_unit', 'tiles');
            if (infoEl) {
                const mb = cache.mb || 0;
                const tiles = cache.tiles || 0;
                infoEl.textContent = tiles ? `${tiles} ${tilesUnit} · ${mb} MB` : '0 MB';
            }

            this._refreshProviderOptionLabels(cache);

            const provSel = this._el('mw-offline-provider');
            const prov = (provSel && provSel.value) || status.provider || global.mapWidget?.settings?.offline_tile_provider || 'esri_streets';
            const provMeta = this._activeProviderMeta(cache, prov);
            const hasProvTiles = Boolean(provMeta && provMeta.tiles > 0);

            if (global.mapWidget && global.mapWidget.renderer) {
                const onlineFallback = Boolean(global.mapWidget.settings?.enable_online_services && prov);
                global.mapWidget.renderer.setOfflineCacheMeta(
                    hasProvTiles || onlineFallback,
                    prov,
                    provMeta ? provMeta.min_zoom : 0,
                    provMeta ? provMeta.max_zoom : (onlineFallback ? 18 : 15)
                );
            }

            const wrap = this._el('mw-offline-progress-wrap');
            const bar = this._el('mw-offline-bar-fill');
            const txt = this._el('mw-offline-progress-text');
            const dlBtn = this._el('mw-offline-dl-btn');
            const cancelBtn = this._el('mw-offline-cancel-btn');

            if (status.running) {
                this._wasDownloading = true;
                if (wrap) wrap.style.display = 'flex';
                if (bar) bar.style.width = `${status.percent || 0}%`;
                const regName = status.region_id ? tr(`ext_map_reg_${status.region_id}`, status.region_name || status.region_id) : (status.region_name || '');
                if (txt) txt.textContent = `${regName}: ${status.done || 0}/${status.total || 0} (${status.percent || 0}%)`;
                if (dlBtn) dlBtn.disabled = true;
                if (cancelBtn) cancelBtn.style.display = 'inline-flex';
                this._ensurePolling();
            } else {
                if (dlBtn) dlBtn.disabled = false;
                if (cancelBtn) cancelBtn.style.display = 'none';
                this._stopPolling();
                if (wrap) {
                    if (status.total > 0 && status.done > 0) {
                        const readyLbl = tr('ext_map_offline_ready', 'Ready on disk');
                        const regName = status.region_id ? tr(`ext_map_reg_${status.region_id}`, status.region_name || status.region_id) : (status.region_name || '');
                        wrap.style.display = 'flex';
                        if (bar) bar.style.width = `${status.percent || 100}%`;
                        if (txt) txt.textContent = status.error ? status.error : `${readyLbl}: ${regName} (${status.done} ${tilesUnit})`;
                    } else if (hasProvTiles) {
                        const readyLbl = tr('ext_map_offline_ready', 'Ready on disk');
                        wrap.style.display = 'flex';
                        if (bar) bar.style.width = '100%';
                        if (txt) txt.textContent = `${readyLbl}: ${PROVIDER_LABELS[prov] || prov} (${provMeta.tiles} ${tilesUnit}, ${provMeta.mb} MB)`;
                    } else {
                        wrap.style.display = 'none';
                    }
                }
            }
        },

        async onProviderChange(provider) {
            if (!provider) return;
            if (global.mapWidget) {
                await global.mapWidget.persistOfflineProvider(provider);
                await global.mapWidget.reloadLocalStyleWithCache();
            }

            let status = this._lastStatus;
            try {
                const res = await fetch('/api/widgets/map/offline/status', { cache: 'no-store' });
                const data = await res.json();
                if (data && data.ok && data.status) status = data.status;
            } catch (_) {}

            const cache = (status && status.cache) || {};
            const meta = this._activeProviderMeta(cache, provider);
            const tilesUnit = tr('ext_map_tiles_unit', 'tiles');
            const wrap = this._el('mw-offline-progress-wrap');
            const bar = this._el('mw-offline-bar-fill');
            const txt = this._el('mw-offline-progress-text');

            this._refreshProviderOptionLabels(cache);

            if (meta && meta.tiles > 0) {
                if (wrap) wrap.style.display = 'flex';
                if (bar) bar.style.width = '100%';
                if (txt) txt.textContent = `${tr('ext_map_offline_ready', 'Ready on disk')}: ${PROVIDER_LABELS[provider] || provider} (${meta.tiles} ${tilesUnit})`;
            } else {
                const onlineOn = Boolean(global.mapWidget && global.mapWidget.settings?.enable_online_services);
                if (wrap) wrap.style.display = 'flex';
                if (bar) bar.style.width = '0%';
                if (txt) {
                    txt.textContent = onlineOn
                        ? `${PROVIDER_LABELS[provider] || provider}: ${tr('ext_map_downloading_map', 'Downloading map tiles…')}`
                        : `${PROVIDER_LABELS[provider] || provider}: ${tr('ext_map_offline_not_cached', 'Not downloaded yet — click Download Region')}`;
                }
            }
        },

        _ensurePolling() {
            if (this._pollTimer) return;
            this._pollTimer = setInterval(() => this.pollStatus(), 800);
        },

        _stopPolling() {
            if (this._pollTimer) {
                clearInterval(this._pollTimer);
                this._pollTimer = null;
            }
        },

        async pollStatus() {
            try {
                const res = await fetch('/api/widgets/map/offline/status', { cache: 'no-store' });
                const data = await res.json();
                if (data && data.ok && data.status) {
                    const finishedNow = this._wasDownloading && !data.status.running;
                    this._renderStatus(data.status);
                    if (finishedNow && global.mapWidget) {
                        this._wasDownloading = false;
                        await global.mapWidget.persistOfflineProvider(data.status.provider);
                        await global.mapWidget.reloadLocalStyleWithCache();
                    }
                }
            } catch (_) {}
        },

        async startDownload() {
            const regionId = this._el('mw-offline-region')?.value || 'home_area';
            const provider = this._el('mw-offline-provider')?.value || 'esri_streets';
            const pos = global.mapWidget && global.mapWidget.lastPosition;

            this._wasDownloading = true;
            const res = await fetch('/api/widgets/map/offline/download', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    region_id: regionId,
                    provider,
                    lat: pos ? pos.lat : null,
                    lon: pos ? pos.lon : null
                })
            });
            const data = await res.json();
            if (data && data.status) {
                this._renderStatus(data.status);
                if (!data.status.running && global.mapWidget) {
                    this._wasDownloading = false;
                    await global.mapWidget.persistOfflineProvider(data.status.provider);
                    await global.mapWidget.reloadLocalStyleWithCache();
                }
            }
        },

        async cancelDownload() {
            try {
                this._wasDownloading = false;
                const res = await fetch('/api/widgets/map/offline/cancel', { method: 'POST' });
                const data = await res.json();
                if (data && data.status) this._renderStatus(data.status);
            } catch (_) {}
        },

        async clearCache() {
            try {
                this._wasDownloading = false;
                const res = await fetch('/api/widgets/map/offline/clear', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: '{}'
                });
                const data = await res.json();
                if (data && data.ok) {
                    this._renderStatus({ running: false, total: 0, done: 0, cache: data.cache || { tiles: 0, mb: 0, providers: {} } });
                    if (global.mapWidget) await global.mapWidget.reloadLocalStyleWithCache();
                }
            } catch (_) {}
        }
    };

    global.mapWidgetOffline = mapWidgetOffline;
})(window);
