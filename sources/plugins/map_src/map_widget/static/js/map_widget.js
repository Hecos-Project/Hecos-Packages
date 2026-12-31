/**
 * map_widget.js
 * Lightweight coordinator for settings, data sources (Profile, GPS, IP, Manual),
 * error/fallback handling, and MapWidgetEngine lifecycle.
 */
(function (global) {
    'use strict';

    const SETTINGS_KEY = 'hecos_map_settings_v3';
    const LEGACY_SOURCE_KEY = 'hecos_map_source';
    const MANUAL_ADDR_KEY = 'hecos_map_manual_address';
    const NAV_HISTORY_KEY = 'hecos_map_nav_history_v1';
    const NAV_HISTORY_MAX = 25;

    const _escHtml = (s) => String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const _defaultSettings = () => ({
        default_source: localStorage.getItem(LEGACY_SOURCE_KEY) || 'profile',
        tile_style: 'local',
        local_theme: 'cyber_dark',
        offline_tile_provider: 'esri_streets',
        zoom: 13,
        auto_fallback: true,
        show_coords: true,
        show_tech_hud: true,
        custom_address: '',
        enable_online_services: false
    });

    const mapWidget = {
        renderer: null,
        lastPosition: null,
        settings: _defaultSettings(),
        activeSource: 'profile',
        _reqSeq: 0,
        _dlTimer: null,
        _navHistory: [],
        _navIndex: -1,

        get map() { return this.renderer ? this.renderer.map : null; },
        get engine() { return this.renderer ? this.renderer.engine : null; },

        _root() { return document.getElementById('map-widget'); },
        _el(id) {
            const root = this._root();
            return (root && root.querySelector(`#${id}`)) || document.getElementById(id);
        },

        _loadLocalSettings() {
            try {
                const raw = localStorage.getItem(SETTINGS_KEY);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (parsed && typeof parsed === 'object') return { ..._defaultSettings(), ...parsed };
                }
            } catch (_) {}
            return _defaultSettings();
        },

        _saveLocalSettings(cfg) {
            try {
                localStorage.setItem(SETTINGS_KEY, JSON.stringify(cfg));
                if (cfg.default_source) localStorage.setItem(LEGACY_SOURCE_KEY, cfg.default_source);
            } catch (_) {}
        },

        async _syncSettingsFromServer() {
            try {
                const res = await fetch('/api/widgets/map/settings', { cache: 'no-store' });
                if (!res.ok) return;
                const data = await res.json();
                if (data && data.ok && data.settings) {
                    this.settings = { ...this.settings, ...data.settings };
                    this._saveLocalSettings(this.settings);
                }
            } catch (_) {}
        },

        async _syncOfflineMeta() {
            try {
                const prov = this.settings.offline_tile_provider || this._el('mw-offline-provider')?.value || 'esri_streets';
                if (typeof prov === 'string' && prov.startsWith('local:') && this.renderer) {
                    const lr = await fetch('/api/widgets/map/local_sources', { cache: 'no-store' });
                    const ld = await lr.json();
                    const list = (ld && ld.ok && Array.isArray(ld.sources)) ? ld.sources : [];
                    if (global.mapWidgetOffline) {
                        global.mapWidgetOffline._localSources = list;
                        global.mapWidgetOffline._renderLocalSourcesList();
                    }
                    const src = list.find(s => `local:${s.id}` === prov && s.exists !== false);
                    if (src) {
                        this.renderer.setOfflineCacheMeta(true, prov, src.min_zoom ?? 0, src.max_zoom ?? 15);
                        return;
                    }
                }
                const res = await fetch('/api/widgets/map/offline/status', { cache: 'no-store' });
                const data = await res.json();
                if (data && data.ok && data.status && this.renderer) {
                    const cache = data.status.cache || {};
                    const effProv = (typeof prov === 'string' && !prov.startsWith('local:')) ? prov : (data.status.provider || 'esri_streets');
                    const provMeta = (cache.providers && cache.providers[effProv]) || null;
                    const hasTiles = Boolean(provMeta && provMeta.tiles > 0) || Boolean(this.settings.enable_online_services && effProv);
                    this.renderer.setOfflineCacheMeta(
                        Boolean(provMeta && provMeta.tiles > 0),
                        effProv,
                        provMeta ? provMeta.min_zoom : 0,
                        provMeta ? provMeta.max_zoom : 15
                    );
                    const offProvSel = this._el('mw-offline-provider');
                    if (offProvSel && effProv) offProvSel.value = effProv;
                    if (hasTiles && !provMeta && this.settings.enable_online_services) {
                        this.renderer.setOfflineCacheMeta(true, effProv, 0, 18);
                    }
                }
            } catch (_) {}
        },

        init: async function () {
            if (!this.renderer && global.MapWidgetEngine) {
                this.renderer = new global.MapWidgetEngine(this);
            }
            this.settings = this._loadLocalSettings();
            await this._syncSettingsFromServer();
            await this._syncOfflineMeta();

            const chosenSource = localStorage.getItem(LEGACY_SOURCE_KEY) || this.settings.default_source || 'profile';
            this.activeSource = chosenSource;

            const selectEl = this._el('mw-source-selector');
            if (selectEl) selectEl.value = chosenSource;

            this._hydrateSettingsForm();
            this._updateModeChip();
            this._applyCoordsVisibility();
            this._loadNavHistory();
            this._syncNavButtons();
            if (global.mapWidgetPins) global.mapWidgetPins.loadPins();
            if (global.mapWidgetRoute) global.mapWidgetRoute.connectEvents();
            this.loadSource(chosenSource, false);
        },

        _effectiveStyleKey: function () {
            if (!this.settings.enable_online_services || this.settings.tile_style === 'local') {
                return 'local';
            }
            return this.settings.tile_style || 'vector_dark';
        },

        _updateModeChip: function () {
            const chip = this._el('mw-mode-chip');
            const styleSel = this._el('mw-style-selector');
            const st = this._effectiveStyleKey();
            if (styleSel && styleSel.value !== st) styleSel.value = st;
            if (!chip) return;
            const labels = global.MAP_STYLE_LABELS || {};
            if (st === 'local') {
                const tr = (k, fb) => (global.MW_I18N && global.MW_I18N[k]) || (global.I18N && global.I18N[k]) || fb;
                chip.textContent = (this.renderer && this.renderer.hasOfflineTiles)
                    ? tr('ext_map_mode_local_streets', 'Local + Streets')
                    : tr('ext_map_mode_local', 'Local');
                chip.className = 'mw-mode-chip is-local';
                chip.title = 'Local-first engine (zero external requests)';
            } else {
                chip.textContent = labels[st] || 'Online';
                chip.className = 'mw-mode-chip is-online';
                chip.title = 'Online map service active';
            }
        },

        _setDownloadBanner: function (visible, text = '') {
            const banner = this._el('mw-download-banner');
            const txtEl = this._el('mw-download-text');
            const mapBox = this._el('mw-map-container');
            if (!banner || !txtEl) return;
            if (this._dlTimer) { clearTimeout(this._dlTimer); this._dlTimer = null; }
            if (visible) {
                const tr = (k, fb) => (global.MW_I18N && global.MW_I18N[k]) || (global.I18N && global.I18N[k]) || fb;
                txtEl.textContent = text || tr('ext_map_downloading_map', 'Downloading map tiles…');
                banner.style.display = 'inline-flex';
                if (mapBox) mapBox.classList.add('is-downloading');
                this._dlTimer = setTimeout(() => {
                    banner.style.display = 'none';
                    if (mapBox && !(global.mapWidgetOffline && global.mapWidgetOffline._lastStatus && global.mapWidgetOffline._lastStatus.running)) {
                        mapBox.classList.remove('is-downloading');
                    }
                }, 14000);
            } else {
                banner.style.display = 'none';
                if (mapBox && !(global.mapWidgetOffline && global.mapWidgetOffline._lastStatus && global.mapWidgetOffline._lastStatus.running)) {
                    mapBox.classList.remove('is-downloading');
                }
            }
        },

        _onOnlineToggleInput: function (checked) {
            const tileSel = this._el('mw-set-tile');
            if (!tileSel) return;
            if (!checked) tileSel.value = 'local';
            else if (tileSel.value === 'local') tileSel.value = 'vector_dark';
        },

        _onStyleSelectInput: function (styleVal) {
            const onlineChk = this._el('mw-set-online');
            if (onlineChk && styleVal && styleVal !== 'local') onlineChk.checked = true;
        },

        toggleBody: function () {
            const body = this._el('mw-body');
            if (!body) return;
            const collapsed = body.classList.toggle('collapsed');
            if (!collapsed && this.renderer) setTimeout(() => this.renderer.resize(), 350);
        },

        toggleSettings: function (forceState) {
            const panel = this._el('mw-settings-panel');
            const btn = this._el('mw-settings-btn');
            if (!panel) return;
            const show = (typeof forceState === 'boolean') ? forceState : (panel.style.display === 'none');
            panel.style.display = show ? 'block' : 'none';
            if (btn) {
                btn.classList.toggle('active', show);
                btn.setAttribute('aria-expanded', show ? 'true' : 'false');
            }
            if (show) {
                this._hydrateSettingsForm();
                if (global.mapWidgetOffline) {
                    const pos = this.lastPosition;
                    global.mapWidgetOffline.loadCatalogAndStatus(pos ? pos.lat : null, pos ? pos.lon : null);
                }
            }
        },

        _hydrateSettingsForm: function () {
            const s = this.settings || _defaultSettings();
            const setVal = (id, v) => { const el = this._el(id); if (el) el.value = v; };
            const setChk = (id, v) => { const el = this._el(id); if (el) el.checked = Boolean(v); };

            setChk('mw-set-online', Boolean(s.enable_online_services));
            setVal('mw-set-source', s.default_source || 'profile');
            setVal('mw-set-tile', this._effectiveStyleKey());
            setVal('mw-set-zoom', String(s.zoom || 13));
            const zoomVal = this._el('mw-set-zoom-val');
            if (zoomVal) zoomVal.textContent = String(s.zoom || 13);
            setVal('mw-set-custom-address', s.custom_address || '');
            setChk('mw-set-autofallback', s.auto_fallback !== false);
            setChk('mw-set-show-coords', s.show_coords !== false);
            setChk('mw-set-tech-hud', s.show_tech_hud !== false);
            if (s.offline_tile_provider) setVal('mw-offline-provider', s.offline_tile_provider);
        },

        async _persistSettings(nextCfg) {
            this.settings = nextCfg;
            this._saveLocalSettings(nextCfg);
            try {
                const res = await fetch('/api/widgets/map/settings', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(nextCfg)
                });
                const data = await res.json();
                if (data && data.ok && data.settings) {
                    this.settings = data.settings;
                    this._saveLocalSettings(data.settings);
                }
            } catch (_) {}
        },

        async persistOfflineProvider(provider) {
            if (!provider) return;
            await this._persistSettings({ ...this.settings, offline_tile_provider: provider });
        },

        async applyLiveSettingsUpdate(patch) {
            if (!patch || typeof patch !== 'object') return;
            this.settings = { ...this.settings, ...patch };
            this._saveLocalSettings(this.settings);
            this._hydrateSettingsForm();
            this._updateModeChip();
            this._applyCoordsVisibility();
            await this._syncOfflineMeta();
            if (this.renderer) {
                const effStyle = this._effectiveStyleKey();
                await this.renderer.applyEffectiveStyle(this.lastPosition, this.settings, effStyle, effStyle === 'local');
            }
        },

        async reloadLocalStyleWithCache() {
            await this._syncOfflineMeta();
            this._updateModeChip();
            if (this.renderer && this._effectiveStyleKey() === 'local') {
                // Force cache-buster bump so newly downloaded tiles replace any cached 404s,
                // and preserve current center/zoom (e.g. z5 over Japan) instead of snapping to default zoom.
                this.renderer.cacheRev += 1;
                await this.renderer.applyEffectiveStyle(this.lastPosition, this.settings, 'local', true, true);
            }
        },

        changeStyle: async function (styleVal) {
            const isOnlineStyle = Boolean(styleVal && styleVal !== 'local');
            const nextCfg = {
                ...this.settings,
                tile_style: styleVal || 'local',
                enable_online_services: isOnlineStyle ? true : this.settings.enable_online_services
            };
            await this._persistSettings(nextCfg);
            this._hydrateSettingsForm();
            this._updateModeChip();
            if (this.renderer) {
                await this.renderer.applyEffectiveStyle(this.lastPosition, this.settings, this._effectiveStyleKey(), false);
            }
        },

        enableOnlineAndRetry: async function () {
            const targetStyle = (this.settings.tile_style && this.settings.tile_style !== 'local') ? this.settings.tile_style : 'vector_dark';
            await this._persistSettings({ ...this.settings, enable_online_services: true, tile_style: targetStyle });
            this._updateModeChip();
            this._hydrateSettingsForm();
            if (this.renderer) {
                await this.renderer.applyEffectiveStyle(this.lastPosition, this.settings, this._effectiveStyleKey(), false);
            }
            this.loadSource(this.activeSource || 'profile', true);
        },

        saveSettingsFromUI: async function () {
            const getVal = (id, fb) => { const el = this._el(id); return el ? el.value : fb; };
            const getChk = (id, fb) => { const el = this._el(id); return el ? el.checked : fb; };
            const pickedTile = getVal('mw-set-tile', 'local');
            const onlineChk = getChk('mw-set-online', false) || (pickedTile !== 'local');

            const nextCfg = {
                enable_online_services: onlineChk,
                default_source: getVal('mw-set-source', 'profile'),
                tile_style: onlineChk ? (pickedTile === 'local' ? 'vector_dark' : pickedTile) : 'local',
                offline_tile_provider: getVal('mw-offline-provider', this.settings.offline_tile_provider || 'esri_streets'),
                zoom: parseInt(getVal('mw-set-zoom', '13'), 10) || 13,
                custom_address: (getVal('mw-set-custom-address', '') || '').trim(),
                auto_fallback: getChk('mw-set-autofallback', true),
                show_coords: getChk('mw-set-show-coords', true),
                show_tech_hud: getChk('mw-set-tech-hud', true)
            };

            await this._persistSettings(nextCfg);
            this.toggleSettings(false);
            this._updateModeChip();
            this._applyCoordsVisibility();
            if (global.mapWidgetRoute) global.mapWidgetRoute.updateTechHud();
            if (this.renderer) {
                await this.renderer.applyEffectiveStyle(this.lastPosition, this.settings, this._effectiveStyleKey(), false);
            }

            const selectEl = this._el('mw-source-selector');
            if (selectEl) selectEl.value = this.settings.default_source;
            this.activeSource = this.settings.default_source;
            localStorage.setItem(LEGACY_SOURCE_KEY, this.activeSource);
            this.loadSource(this.activeSource, true);
        },

        _applyCoordsVisibility: function () {
            const coordsRow = this._el('mw-coords-row');
            if (!coordsRow) return;
            coordsRow.style.display = (Boolean(this.lastPosition) && (this.settings.show_coords !== false)) ? 'flex' : 'none';
        },

        changeSource: function (source) {
            this.activeSource = source;
            localStorage.setItem(LEGACY_SOURCE_KEY, source);
            this.loadSource(source, false);
        },

        refresh: function () { this.loadSource(this.activeSource || 'profile', true); },
        recenter: function () {
            if (this.renderer && this.renderer.map && this.lastPosition) {
                this.renderer.recenter(this.lastPosition, this.settings, this._effectiveStyleKey());
            } else {
                this.refresh();
            }
        },

        _loadNavHistory: function () {
            try {
                const raw = localStorage.getItem(NAV_HISTORY_KEY);
                if (!raw) return;
                const parsed = JSON.parse(raw);
                if (parsed && Array.isArray(parsed.items)) {
                    this._navHistory = parsed.items.slice(-NAV_HISTORY_MAX);
                    this._navIndex = Math.max(-1, Math.min(this._navHistory.length - 1, Number(parsed.index ?? (this._navHistory.length - 1))));
                }
            } catch (_) {}
        },

        _saveNavHistory: function () {
            try {
                localStorage.setItem(NAV_HISTORY_KEY, JSON.stringify({
                    items: this._navHistory.slice(-NAV_HISTORY_MAX),
                    index: this._navIndex
                }));
            } catch (_) {}
        },

        _syncNavButtons: function () {
            const backBtn = this._el('mw-nav-back-btn');
            const fwdBtn = this._el('mw-nav-fwd-btn');
            if (backBtn) backBtn.disabled = !(this._navIndex > 0);
            if (fwdBtn) fwdBtn.disabled = !(this._navIndex >= 0 && this._navIndex < this._navHistory.length - 1);
        },

        _pushNavHistory: function (entry) {
            const cur = this._navHistory[this._navIndex];
            if (cur && Math.abs(cur.lat - entry.lat) < 0.002 && Math.abs(cur.lon - entry.lon) < 0.002) {
                // Update zoom/name in place without spamming duplicates
                this._navHistory[this._navIndex] = { ...cur, ...entry };
                this._saveNavHistory();
                this._syncNavButtons();
                return;
            }
            if (this._navIndex < this._navHistory.length - 1) {
                this._navHistory = this._navHistory.slice(0, this._navIndex + 1);
            }
            this._navHistory.push(entry);
            if (this._navHistory.length > NAV_HISTORY_MAX) {
                this._navHistory = this._navHistory.slice(-NAV_HISTORY_MAX);
            }
            this._navIndex = this._navHistory.length - 1;
            this._saveNavHistory();
            this._syncNavButtons();
        },

        goBack: function () {
            if (this._navIndex <= 0) return;
            this._navIndex -= 1;
            const entry = this._navHistory[this._navIndex];
            this._saveNavHistory();
            this._syncNavButtons();
            if (entry) {
                this.renderHome(entry.lat, entry.lon, entry.displayName, entry.sourceType || 'manual', {
                    provider: entry.provider || 'history',
                    zoomOverride: entry.zoomOverride || null,
                    isHistoryNav: true
                });
            }
        },

        goForward: function () {
            if (this._navIndex < 0 || this._navIndex >= this._navHistory.length - 1) return;
            this._navIndex += 1;
            const entry = this._navHistory[this._navIndex];
            this._saveNavHistory();
            this._syncNavButtons();
            if (entry) {
                this.renderHome(entry.lat, entry.lon, entry.displayName, entry.sourceType || 'manual', {
                    provider: entry.provider || 'history',
                    zoomOverride: entry.zoomOverride || null,
                    isHistoryNav: true
                });
            }
        },

        loadSource: function (source, forceRefresh = false) {
            const seq = ++this._reqSeq;
            this.activeSource = source;
            const manualContainer = this._el('mw-manual-input-container');
            if (manualContainer) manualContainer.style.display = (source === 'manual') ? 'flex' : 'none';
            this._setNote(null);

            if (source === 'manual') {
                const input = this._el('mw-manual-address');
                const savedManual = localStorage.getItem(MANUAL_ADDR_KEY);
                if (savedManual && input && !input.value) input.value = savedManual;
                if (input && input.value.trim().length > 0) this.fetchManualLocation(forceRefresh);
                else {
                    this._showPlaceholder('<i class="fas fa-keyboard"></i><span>Enter city, address or lat, lon above…</span>');
                    this._showBadge(null);
                }
                return;
            }

            this._setSpinning(true);
            this._showPlaceholder('<i class="fas fa-spinner fa-spin"></i><span>Loading location…</span>');
            this._showBadge(null);

            if (source === 'profile') this.fetchHomeLocation(forceRefresh, seq);
            else if (source === 'gps') this.startSingleGPS(seq);
            else if (source === 'ip') this.fetchIPLocation(forceRefresh, seq);
        },

        fetchHomeLocation: async function (forceRefresh = false, seq = this._reqSeq) {
            try {
                const res = await fetch(`/api/widgets/map/home${forceRefresh ? '?refresh=1' : ''}`, { cache: 'no-store' });
                const data = await res.json();
                if (seq !== this._reqSeq) return;
                if (data && data.ok) {
                    await this.renderHome(data.lat, data.lon, data.display_name, data.source || 'profile', { provider: data.provider || 'local' });
                } else {
                    this.showError((data && data.error) || 'Home position unavailable.', Boolean(data && data.online_disabled));
                }
            } catch (_) {
                if (seq === this._reqSeq) this.showError('Connection error to backend map service.');
            } finally {
                if (seq === this._reqSeq) this._setSpinning(false);
            }
        },

        fetchIPLocation: async function (forceRefresh = false, seq = this._reqSeq, fallbackNote = null) {
            try {
                const res = await fetch(`/api/widgets/map/ip${forceRefresh ? '?refresh=1' : ''}`, { cache: 'no-store' });
                const data = await res.json();
                if (seq !== this._reqSeq) return false;
                if (data && data.ok) {
                    await this.renderHome(data.lat, data.lon, data.display_name, 'ip', { provider: data.provider || 'ip', fallbackNote });
                    return true;
                }
                if (!fallbackNote) this.showError((data && data.error) || 'Unable to resolve Network IP location.', Boolean(data && data.online_disabled));
                return false;
            } catch (_) {
                if (seq === this._reqSeq && !fallbackNote) this.showError('Backend IP geolocation endpoint unreachable.');
                return false;
            } finally {
                if (seq === this._reqSeq && !fallbackNote) this._setSpinning(false);
            }
        },

        fetchManualLocation: async function (forceRefresh = false) {
            const input = this._el('mw-manual-address');
            if (!input) return;
            const query = input.value.trim();
            if (!query) return;

            const seq = ++this._reqSeq;
            localStorage.setItem(MANUAL_ADDR_KEY, query);
            this._setSpinning(true);
            this._setNote(null);
            this._showPlaceholder('<i class="fas fa-spinner fa-spin"></i><span>Resolving location…</span>');
            this._showBadge(null);

            try {
                const params = new URLSearchParams({ q: query });
                if (forceRefresh) params.set('refresh', '1');
                const res = await fetch(`/api/widgets/map/geocode?${params.toString()}`, { cache: 'no-store' });
                const data = await res.json();
                if (seq !== this._reqSeq) return;
                if (data && data.ok) {
                    await this.renderHome(data.lat, data.lon, data.display_name, 'manual', { provider: data.provider || 'local' });
                } else {
                    this.showError((data && data.error) || `Location not found: ${query}`, Boolean(data && data.online_disabled));
                }
            } catch (_) {
                if (seq === this._reqSeq) this.showError('Geocoding service connection error.');
            } finally {
                if (seq === this._reqSeq) this._setSpinning(false);
            }
        },

        startSingleGPS: function (seq = this._reqSeq) {
            const handleGpsFailure = async (reason) => {
                if (seq !== this._reqSeq) return;
                if (this.settings.auto_fallback !== false) {
                    if (this.settings.enable_online_services) {
                        const okIp = await this.fetchIPLocation(false, seq, `${reason} → Network IP fallback`);
                        if (okIp) { if (seq === this._reqSeq) this._setSpinning(false); return; }
                    }
                    try {
                        const res = await fetch('/api/widgets/map/home', { cache: 'no-store' });
                        const data = await res.json();
                        if (seq === this._reqSeq && data && data.ok) {
                            await this.renderHome(data.lat, data.lon, data.display_name, 'profile', {
                                provider: data.provider || 'local_gazetteer',
                                fallbackNote: `${reason} → Local Profile fallback`
                            });
                            this._setSpinning(false);
                            return;
                        }
                    } catch (_) {}
                }
                if (seq === this._reqSeq) {
                    this._setSpinning(false);
                    this.showError(reason, !this.settings.enable_online_services);
                }
            };

            if (!('geolocation' in navigator)) return handleGpsFailure('Browser Geolocation unavailable');
            if (!global.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
                return handleGpsFailure('Browser GPS requires HTTPS on LAN URLs');
            }

            navigator.geolocation.getCurrentPosition(
                async (pos) => {
                    if (seq !== this._reqSeq) return;
                    this._setSpinning(false);
                    const acc = Math.round(pos.coords.accuracy || 0);
                    await this.renderHome(pos.coords.latitude, pos.coords.longitude, `GPS Sensor (±${acc}m)`, 'gps', { provider: 'browser_gps' });
                },
                (err) => {
                    const rawMsg = String(err && err.message || '');
                    let reason = 'GPS sensor unavailable';
                    if (/api\s*key/i.test(rawMsg) || /network location provider/i.test(rawMsg)) reason = 'Browser GPS needs API key';
                    else if (err && err.code === 1) reason = 'GPS permission denied by browser';
                    else if (err && err.code === 2) reason = 'OS / Browser GPS unavailable';
                    else if (err && err.code === 3) reason = 'GPS request timeout';
                    handleGpsFailure(reason);
                },
                { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
            );
        },

        copyCurrentLocation: function (btnEl) {
            const pos = this.lastPosition;
            if (!pos || !global.mapWidgetCopyText) return;
            const dms = typeof global.mapWidgetDms === 'function'
                ? `${global.mapWidgetDms(pos.lat, true)} ${global.mapWidgetDms(pos.lon, false)}`
                : '';
            const txt = `${pos.displayName || 'Location'} | ${pos.lat.toFixed(5)}, ${pos.lon.toFixed(5)}${dms ? ` | ${dms}` : ''}`;
            global.mapWidgetCopyText(txt, btnEl);
        },

        renderHome: async function (lat, lon, displayName, sourceType, meta = {}) {
            const numLat = Number(lat);
            const numLon = Number(lon);
            this.lastPosition = { lat: numLat, lon: numLon, displayName, sourceType };
            if (!meta.isHistoryNav && Number.isFinite(numLat) && Number.isFinite(numLon)) {
                this._pushNavHistory({
                    lat: numLat,
                    lon: numLon,
                    displayName: displayName || '',
                    sourceType: sourceType || 'manual',
                    provider: meta.provider || 'local',
                    zoomOverride: meta.zoomOverride || null
                });
            }

            const shortName = this._shortenName(displayName);
            const locEl = this._el('mw-location');
            const locTxtEl = this._el('mw-location-text');
            const dmsStr = typeof global.mapWidgetDms === 'function'
                ? `${global.mapWidgetDms(numLat, true)} ${global.mapWidgetDms(numLon, false)}`
                : '';
            if (locTxtEl) {
                locTxtEl.textContent = shortName || 'Location';
            } else if (locEl) {
                locEl.textContent = shortName || 'Location';
            }
            if (locEl) {
                locEl.title = `${displayName || shortName}\n${numLat.toFixed(5)}, ${numLon.toFixed(5)}${dmsStr ? ` (${dmsStr})` : ''}`;
            }

            const latEl = this._el('mw-lat');
            const lonEl = this._el('mw-lon');
            if (latEl) latEl.textContent = numLat.toFixed(5);
            if (lonEl) lonEl.textContent = numLon.toFixed(5);
            this._applyCoordsVisibility();
            this._updateModeChip();

            const providerEl = this._el('mw-provider-chip');
            if (providerEl) {
                providerEl.textContent = meta.provider || '';
                providerEl.style.display = meta.provider ? 'inline-flex' : 'none';
            }

            if (meta.fallbackNote) {
                this._showBadge('fallback', 'Fallback');
                this._setNote(meta.fallbackNote);
            } else if (sourceType === 'profile' || sourceType === 'custom') {
                this._showBadge('home', sourceType === 'custom' ? 'Custom Home' : 'Home');
                this._setNote(null);
            } else {
                const lbl = sourceType === 'ip' ? 'IP Live' : (sourceType === 'manual' ? 'Manual' : 'GPS Live');
                this._showBadge('live', lbl);
                this._setNote(null);
            }

            const styleKey = this._effectiveStyleKey();
            this._hidePlaceholder();
            await this.renderer.initMap(numLat, numLon, this.settings, styleKey);
            await this.renderer.applyEffectiveStyle(this.lastPosition, this.settings, styleKey, false);

            let emoji = '📍';
            if (sourceType === 'profile' || sourceType === 'custom') emoji = '🏠';
            else if (sourceType === 'ip') emoji = '🌐';
            else if (sourceType === 'manual') emoji = '🔍';

            this.renderer.renderMarkerAndView(numLat, numLon, emoji, shortName, displayName, this.settings, styleKey, meta.zoomOverride || null);
            if (global.mapWidgetPins) global.mapWidgetPins.renderMapMarkers();
            if (global.mapWidgetRoute) {
                if (meta.provider !== 'agent_focus') {
                    global.mapWidgetRoute.reportOrigin(numLat, numLon, displayName, sourceType);
                }
                if (global.mapWidgetRoute.activeRoute) {
                    this.renderer.renderRouteOverlay(global.mapWidgetRoute.activeRoute);
                }
                global.mapWidgetRoute.updateTechHud();
            }
        },

        showError: function (msg, onlineDisabled = false) {
            const errText = this._el('mw-error-text');
            if (errText) errText.textContent = onlineDisabled ? 'Offline Mode' : 'Location Error';
            this._showBadge('error');
            this._setNote(null);
            this._setDownloadBanner(false);

            const providerEl = this._el('mw-provider-chip');
            if (providerEl) providerEl.style.display = 'none';

            const enableOnlineBtn = onlineDisabled
                ? `<button type="button" class="mw-fallback-btn" onclick="window.mapWidget && window.mapWidget.enableOnlineAndRetry()"><i class="fas fa-globe"></i> Enable Online</button>`
                : '';

            this._showPlaceholder(`
                <i class="fas fa-exclamation-triangle" style="color:${onlineDisabled ? '#fbbf24' : '#ef4444'};"></i>
                <span style="font-size:11px; color:var(--text); max-width:260px;">${_escHtml(msg)}</span>
                <div class="mw-error-actions">
                    ${enableOnlineBtn}
                    <button type="button" class="mw-fallback-btn" onclick="window.mapWidget && window.mapWidget.changeSource('profile')">Use Profile</button>
                    <button type="button" class="mw-fallback-btn" onclick="window.mapWidget && window.mapWidget.toggleSettings(true)"><i class="fas fa-cog"></i> Settings</button>
                </div>
            `);
        },

        _showBadge: function (which, customLabel = null) {
            const badges = { home: 'mw-badge-home', live: 'mw-badge-live', fallback: 'mw-badge-fallback', error: 'mw-badge-error' };
            Object.entries(badges).forEach(([key, id]) => {
                const el = this._el(id);
                if (el) el.style.display = (key === which) ? 'inline-flex' : 'none';
            });
            if (customLabel) {
                const idMap = { home: 'mw-home-label', live: 'mw-live-label', fallback: 'mw-fallback-label' };
                const lblEl = idMap[which] ? this._el(idMap[which]) : null;
                if (lblEl) lblEl.textContent = customLabel;
            }
        },

        _setNote: function (text) {
            const noteRow = this._el('mw-gps-note');
            const noteTxt = this._el('mw-gps-note-text');
            if (!noteRow || !noteTxt) return;
            noteTxt.textContent = text || '';
            noteRow.style.display = text ? 'flex' : 'none';
        },

        _setSpinning: function (spinning) {
            const btn = this._el('mw-refresh-btn');
            if (btn) btn.classList.toggle('spinning', Boolean(spinning));
        },

        _showPlaceholder: function (innerHtml) {
            const ph = this._el('mw-map-placeholder');
            if (!ph) return;
            ph.innerHTML = innerHtml;
            ph.classList.remove('hidden');
        },

        _hidePlaceholder: function () {
            const ph = this._el('mw-map-placeholder');
            if (ph) ph.classList.add('hidden');
            setTimeout(() => this.renderer && this.renderer.resize(), 100);
        },

        _shortenName: function (name) {
            if (!name) return '';
            const parts = String(name).split(',');
            if (parts.length >= 2) return `${parts[0].trim()}, ${parts[1].trim()}`;
            return name.length > 30 ? name.substring(0, 28) + '…' : name;
        }
    };

    global.mapWidget = mapWidget;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => mapWidget.init());
    } else {
        mapWidget.init();
    }
})(window);
