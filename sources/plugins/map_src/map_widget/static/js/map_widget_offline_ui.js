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
        _lastCompletedSig: '',
        _localSources: [],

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
                await this.loadLocalSources();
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
            const currentVal = provSel.value;

            // Rebuild built-in options + dynamic local external sources
            const builtin = ['esri_streets', 'osm', 'esri_sat'];
            provSel.innerHTML = '';
            builtin.forEach((key) => {
                const opt = document.createElement('option');
                opt.value = key;
                const base = PROVIDER_LABELS[key] || key;
                const meta = providers[key];
                opt.textContent = (meta && meta.tiles > 0) ? `${base} (${meta.tiles})` : base;
                provSel.appendChild(opt);
            });
            if (Array.isArray(this._localSources) && this._localSources.length > 0) {
                const og = document.createElement('optgroup');
                og.label = tr('ext_map_local_sources_grp', 'Local Files (XYZ / MBTiles)');
                this._localSources.forEach((src) => {
                    const opt = document.createElement('option');
                    opt.value = `local:${src.id}`;
                    const tag = src.kind === 'mbtiles' ? 'MBT' : src.scheme.toUpperCase();
                    opt.textContent = `${src.name} [${tag}${src.exists === false ? ' · missing' : ''}]`;
                    og.appendChild(opt);
                });
                provSel.appendChild(og);
            }
            const targetVal = currentVal || global.mapWidget?.settings?.offline_tile_provider || 'esri_streets';
            if (Array.from(provSel.options).some(o => o.value === targetVal)) {
                provSel.value = targetVal;
            }
        },

        _activeProviderMeta(cache, provider) {
            if (typeof provider === 'string' && provider.startsWith('local:')) {
                const sid = provider.slice(6);
                const src = (this._localSources || []).find(s => s.id === sid);
                if (!src || src.exists === false) return null;
                return {
                    tiles: src.tiles || 0,
                    mb: src.mb || 0,
                    min_zoom: src.min_zoom ?? 0,
                    max_zoom: src.max_zoom ?? 15,
                    label: src.name,
                    is_local: true,
                    kind: src.kind,
                };
            }
            const providers = (cache && cache.providers) || {};
            return providers[provider] || null;
        },

        async loadLocalSources() {
            try {
                const res = await fetch('/api/widgets/map/local_sources', { cache: 'no-store' });
                const data = await res.json();
                if (data && data.ok) {
                    this._localSources = Array.isArray(data.sources) ? data.sources : [];
                    this._renderLocalSourcesList();
                    this._refreshProviderOptionLabels(this._lastStatus && this._lastStatus.cache);
                }
            } catch (_) {}
        },

        _renderLocalSourcesList() {
            const list = this._el('mw-local-sources-list');
            if (!list) return;
            if (!this._localSources.length) {
                list.innerHTML = `<div class="mw-hint" style="opacity:0.7;">${tr('ext_map_local_none', 'No external map files linked yet.')}</div>`;
                return;
            }
            list.innerHTML = this._localSources.map((src) => {
                const safeName = String(src.name || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                const safePath = String(src.path || '').replace(/"/g, '&quot;').replace(/</g, '&lt;');
                const badge = src.kind === 'mbtiles' ? 'MBTiles' : src.scheme.toUpperCase();
                const statusColor = src.exists === false ? '#ef4444' : 'var(--accent)';
                const active = global.mapWidget?.settings?.offline_tile_provider === `local:${src.id}`;
                return `
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 6px;border-radius:6px;background:rgba(255,255,255,0.03);border:1px solid ${active ? 'var(--accent)' : 'rgba(255,255,255,0.07)'};font-size:10.5px;">
                        <button type="button" onclick="window.mapWidgetOffline && window.mapWidgetOffline.selectLocalSource('${src.id}')" title="${safePath}"
                                style="flex:1;min-width:0;text-align:left;background:none;border:none;color:var(--text);cursor:pointer;padding:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                            <span style="color:${statusColor};font-weight:700;">[${badge}]</span> ${safeName}
                            <span style="color:var(--muted);">· z${src.min_zoom}-${src.max_zoom} · ${src.mb} MB</span>
                        </button>
                        <button type="button" class="mw-fallback-btn" onclick="window.mapWidgetOffline && window.mapWidgetOffline.removeLocalSource('${src.id}')" title="Unlink (keeps your file on disk)" style="padding:2px 5px;font-size:10px;">
                            <i class="fas fa-times"></i>
                        </button>
                    </div>`;
            }).join('');
        },

        async selectLocalSource(sourceId) {
            const prov = `local:${sourceId}`;
            const sel = this._el('mw-offline-provider');
            if (sel) sel.value = prov;
            await this.onProviderChange(prov);
            this._renderLocalSourcesList();
        },

        async addLocalSource(path, name = '', scheme = 'auto') {
            const errEl = this._el('mw-local-source-status');
            if (!path) return;
            if (errEl) { errEl.textContent = 'Scanning local map…'; errEl.style.color = 'var(--muted)'; errEl.style.display = 'block'; }
            try {
                const res = await fetch('/api/widgets/map/local_sources', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ path, name, scheme })
                });
                const data = await res.json();
                if (!data || !data.ok) {
                    if (errEl) { errEl.textContent = (data && data.error) || 'Invalid local map source.'; errEl.style.color = '#ef4444'; }
                    return;
                }
                this._localSources = Array.isArray(data.sources) ? data.sources : [];
                this._renderLocalSourcesList();
                this._refreshProviderOptionLabels(this._lastStatus && this._lastStatus.cache);
                const inp = this._el('mw-local-source-path');
                if (inp) inp.value = '';
                if (errEl) {
                    errEl.textContent = `Added: ${data.source.name} (${data.source.tiles} tiles, ${data.source.mb} MB)`;
                    errEl.style.color = 'var(--green, #22c55e)';
                }
                await this.selectLocalSource(data.source.id);
            } catch (e) {
                if (errEl) { errEl.textContent = String(e.message || e); errEl.style.color = '#ef4444'; }
            }
        },

        browseLocalSource(mode) {
            if (!global.HecosFilePicker) {
                const inp = this._el('mw-local-source-path');
                if (inp) inp.focus();
                return;
            }
            global.HecosFilePicker.open({
                title: mode === 'dir' ? 'Select XYZ/TMS Tile Folder' : 'Select MBTiles Map File',
                mode: mode === 'dir' ? 'dir' : 'file',
                onSelect: (p) => {
                    const inp = this._el('mw-local-source-path');
                    if (inp) inp.value = p;
                    this.addLocalSource(p);
                }
            });
        },

        async removeLocalSource(sourceId) {
            try {
                const res = await fetch(`/api/widgets/map/local_sources/${encodeURIComponent(sourceId)}`, { method: 'DELETE' });
                const data = await res.json();
                if (data && data.ok) {
                    this._localSources = Array.isArray(data.sources) ? data.sources : [];
                    if (global.mapWidget?.settings?.offline_tile_provider === `local:${sourceId}`) {
                        await global.mapWidget.persistOfflineProvider('esri_streets');
                    }
                    this._renderLocalSourcesList();
                    this._refreshProviderOptionLabels(this._lastStatus && this._lastStatus.cache);
                    if (global.mapWidget) await global.mapWidget.reloadLocalStyleWithCache();
                }
            } catch (_) {}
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

            const mapBox = this._el('mw-map-container');
            const dlBanner = this._el('mw-download-banner');
            const dlBannerTxt = this._el('mw-download-text');
            const dlBannerFill = this._el('mw-download-bar-fill');

            if (status.running) {
                this._wasDownloading = true;
                if (wrap) wrap.style.display = 'flex';
                const pct = status.percent || 0;
                if (bar) bar.style.width = `${pct}%`;
                const regName = status.region_id ? tr(`ext_map_reg_${status.region_id}`, status.region_name || status.region_id) : (status.region_name || '');
                const label = `${regName}: ${status.done || 0}/${status.total || 0} (${pct}%)`;
                if (txt) txt.textContent = label;
                if (mapBox) mapBox.classList.add('is-downloading');
                if (dlBanner) dlBanner.style.display = 'inline-flex';
                if (dlBannerTxt) dlBannerTxt.textContent = `${tr('ext_map_downloading_map', 'Downloading')} ${label}`;
                if (dlBannerFill) dlBannerFill.style.width = `${pct}%`;
                if (dlBtn) dlBtn.disabled = true;
                if (cancelBtn) cancelBtn.style.display = 'inline-flex';
                this._ensurePolling();
            } else {
                if (mapBox) mapBox.classList.remove('is-downloading');
                if (dlBanner && this._wasDownloading) dlBanner.style.display = 'none';
                if (dlBannerFill) dlBannerFill.style.width = '0%';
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
                const label = meta.label || PROVIDER_LABELS[provider] || provider;
                if (wrap) wrap.style.display = 'flex';
                if (bar) bar.style.width = '100%';
                if (txt) txt.textContent = `${tr('ext_map_offline_ready', 'Ready on disk')}: ${label} (${meta.tiles} ${tilesUnit})`;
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

        async _handleDownloadCompletion(status) {
            if (!status || status.running || !global.mapWidget) return;
            const total = Number(status.total || 0);
            const done = Number(status.done || 0);
            const cacheTiles = Number((status.cache && status.cache.tiles) || 0);
            const isCompleted = status.state === 'completed' || (total > 0 && done >= total && !status.error);
            const sig = `${status.region_id || ''}:${done}/${total}:${cacheTiles}`;
            const finishedNow = this._wasDownloading || (isCompleted && sig !== this._lastCompletedSig);
            if (!finishedNow) return;
            this._wasDownloading = false;
            if (isCompleted) this._lastCompletedSig = sig;
            // Reload map tiles immediately without waiting for settings POST round-trip
            await global.mapWidget.reloadLocalStyleWithCache();
            if (status.provider) {
                global.mapWidget.persistOfflineProvider(status.provider).catch(() => {});
            }
        },

        async onSseOfflineUpdate(status) {
            if (!status || typeof status !== 'object') return;
            if (status.running) this._wasDownloading = true;
            this._renderStatus(status);
            await this._handleDownloadCompletion(status);
        },

        async pollStatus() {
            try {
                const res = await fetch('/api/widgets/map/offline/status', { cache: 'no-store' });
                const data = await res.json();
                if (data && data.ok && data.status) {
                    if (data.status.running) this._wasDownloading = true;
                    this._renderStatus(data.status);
                    await this._handleDownloadCompletion(data.status);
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
