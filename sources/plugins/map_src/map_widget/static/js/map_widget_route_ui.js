/**
 * map_widget_route_ui.js
 * Origin/Destination route planner, Swap (Origin <-> Destination), Pin <-> Route conversion,
 * clipboard export helper, DMS/zoom/cache HUD, map click popup, and real-time SSE listener.
 */
(function (global) {
    'use strict';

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

    function formatDms(val, isLat) {
        const v = Number(val);
        if (!Number.isFinite(v)) return '--';
        const hemi = isLat ? (v >= 0 ? 'N' : 'S') : (v >= 0 ? 'E' : 'W');
        const av = Math.abs(v);
        let deg = Math.floor(av);
        const remM = (av - deg) * 60;
        let mins = Math.floor(remM);
        let secs = Math.round((remM - mins) * 60);
        if (secs >= 60) { secs -= 60; mins += 1; }
        if (mins >= 60) { mins -= 60; deg += 1; }
        return `${deg}°${String(mins).padStart(2, '0')}'${String(secs).padStart(2, '0')}"${hemi}`;
    }

    async function copyTextWithFeedback(text, btnEl) {
        if (!text) return false;
        let ok = false;
        try {
            if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                await navigator.clipboard.writeText(text);
                ok = true;
            }
        } catch (_) {}
        if (!ok) {
            try {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                ok = document.execCommand('copy');
                document.body.removeChild(ta);
            } catch (_) {}
        }
        if (btnEl) {
            const origHtml = btnEl.dataset.origHtml || btnEl.innerHTML;
            btnEl.dataset.origHtml = origHtml;
            btnEl.innerHTML = '<i class="fas fa-check" style="color:#34d399;"></i>';
            setTimeout(() => { btnEl.innerHTML = origHtml; }, 1400);
        }
        return ok;
    }

    const mapWidgetRoute = {
        activeRoute: null,
        customOrigin: null,
        _sse: null,
        _clickPopup: null,

        _el(id) {
            return (global.mapWidget && typeof global.mapWidget._el === 'function')
                ? global.mapWidget._el(id)
                : document.getElementById(id);
        },

        toggleRouteBar(forceOpen = null) {
            const bar = this._el('mw-route-bar');
            const inp = this._el('mw-route-input');
            const orgInp = this._el('mw-route-origin');
            if (!bar) return;
            const show = (typeof forceOpen === 'boolean') ? forceOpen : !bar.classList.contains('open');
            bar.classList.toggle('open', show);
            if (show) {
                if (orgInp && !orgInp.value.trim()) {
                    const pos = global.mapWidget && global.mapWidget.lastPosition;
                    orgInp.placeholder = pos ? `${tr('ext_map_origin_ph', 'Start')} (${pos.displayName?.split(',')[0] || 'Current'})` : tr('ext_map_origin_ph', "Start (or 'home', pin...)");
                }
                if (inp) inp.focus();
            }
        },

        setCustomOrigin(lat, lon, name = '', address = '') {
            this.customOrigin = { lat: Number(lat), lon: Number(lon), name: name || `${Number(lat).toFixed(4)}, ${Number(lon).toFixed(4)}`, address: address || name };
            const orgInp = this._el('mw-route-origin');
            if (orgInp) orgInp.value = this.customOrigin.name;
            this.toggleRouteBar(true);
            this.closeClickMenu();
            if (this.activeRoute && this.activeRoute.destination) {
                this._postDestination({
                    origin_lat: this.customOrigin.lat,
                    origin_lon: this.customOrigin.lon,
                    origin_name: this.customOrigin.name,
                    origin_address: this.customOrigin.address,
                    lat: this.activeRoute.destination.lat,
                    lon: this.activeRoute.destination.lon,
                    name: this.activeRoute.destination.name,
                    address: this.activeRoute.destination.address || this.activeRoute.destination.name
                });
            }
        },

        async setDestinationFromInput() {
            const dstInp = this._el('mw-route-input');
            const orgInp = this._el('mw-route-origin');
            const q = (dstInp ? dstInp.value : '').trim();
            if (!q) return;

            const payload = { query: q };
            const orgText = (orgInp ? orgInp.value : '').trim();
            if (orgText) {
                if (this.customOrigin && orgText === this.customOrigin.name) {
                    payload.origin_lat = this.customOrigin.lat;
                    payload.origin_lon = this.customOrigin.lon;
                    payload.origin_name = this.customOrigin.name;
                    payload.origin_address = this.customOrigin.address;
                } else {
                    payload.origin = orgText;
                }
            } else {
                const pos = global.mapWidget && global.mapWidget.lastPosition;
                if (pos) {
                    payload.origin_lat = pos.lat;
                    payload.origin_lon = pos.lon;
                    payload.origin_name = pos.displayName || 'Current Position';
                    payload.origin_address = pos.displayName || '';
                }
            }
            await this._postDestination(payload);
        },

        async setDestinationCoords(lat, lon, name = '', address = '') {
            const payload = {
                lat: Number(lat),
                lon: Number(lon),
                name: name || `${Number(lat).toFixed(4)}, ${Number(lon).toFixed(4)}`,
                address: address || ''
            };
            const orgInp = this._el('mw-route-origin');
            const orgText = (orgInp ? orgInp.value : '').trim();
            if (orgText) {
                if (this.customOrigin && orgText === this.customOrigin.name) {
                    payload.origin_lat = this.customOrigin.lat;
                    payload.origin_lon = this.customOrigin.lon;
                    payload.origin_name = this.customOrigin.name;
                    payload.origin_address = this.customOrigin.address;
                } else {
                    payload.origin = orgText;
                }
            } else {
                const pos = global.mapWidget && global.mapWidget.lastPosition;
                if (pos) {
                    payload.origin_lat = pos.lat;
                    payload.origin_lon = pos.lon;
                    payload.origin_name = pos.displayName || 'Current Position';
                    payload.origin_address = pos.displayName || '';
                }
            }
            this.closeClickMenu();
            await this._postDestination(payload);
        },

        async _postDestination(payload) {
            try {
                const res = await fetch('/api/widgets/map/destination', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                const data = await res.json();
                if (data && data.ok && data.route) {
                    this.applyRoute(data.route);
                } else if (global.mapWidget && data && data.error) {
                    global.mapWidget._setNote(data.error);
                }
            } catch (_) {}
        },

        async swapRoute() {
            const orgInp = this._el('mw-route-origin');
            const dstInp = this._el('mw-route-input');
            if (orgInp && dstInp) {
                const oldOrg = orgInp.value;
                orgInp.value = dstInp.value;
                dstInp.value = oldOrg;
            }
            if (!this.activeRoute) return;

            try {
                const res = await fetch('/api/widgets/map/destination/swap', { method: 'POST' });
                const data = await res.json();
                if (data && data.ok && data.route) {
                    this.applyRoute(data.route);
                    return;
                }
            } catch (_) {}

            // Fallback client swap if needed
            const r = this.activeRoute;
            if (r && r.origin && r.destination) {
                await this._postDestination({
                    origin_lat: r.destination.lat,
                    origin_lon: r.destination.lon,
                    origin_name: r.destination.name,
                    origin_address: r.destination.address || r.destination.name,
                    lat: r.origin.lat,
                    lon: r.origin.lon,
                    name: r.origin.name,
                    address: r.origin.address || r.origin.name
                });
            }
        },

        saveDestinationAsPin() {
            const r = this.activeRoute;
            if (!r || !r.destination || !global.mapWidgetPins) return;
            const d = r.destination;
            const shortName = String(d.name || '').split(',')[0].trim();
            global.mapWidgetPins.togglePinPopover(Number(d.lat), Number(d.lon), shortName, d.address || d.name || '');
        },

        copyRouteInfo(btnEl) {
            const r = this.activeRoute;
            if (!r) return;
            const o = r.origin || {};
            const d = r.destination || {};
            const txt =
                `Origin: ${o.address || o.name || ''} (${Number(o.lat).toFixed(5)}, ${Number(o.lon).toFixed(5)})\n` +
                `Destination: ${d.address || d.name || ''} (${Number(d.lat).toFixed(5)}, ${Number(d.lon).toFixed(5)})\n` +
                `Distance: ${r.distance_km} km · ${r.cardinal || ''} (${r.bearing_deg}°) · Car ~${r.eta?.car?.label || '--'}`;
            copyTextWithFeedback(txt, btnEl);
        },

        async clearDestination() {
            this.customOrigin = null;
            try {
                await fetch('/api/widgets/map/destination', { method: 'DELETE' });
            } catch (_) {}
            this.applyRoute(null);
        },

        compactPlaceLabel(point) {
            if (!point) return '';
            const raw = String(point.address || point.name || '').trim();
            if (!raw) return '';
            const parts = raw.split(',').map(s => s.trim()).filter(Boolean);
            if (parts.length >= 4 && /^\d+[a-zA-Z]?$/.test(parts[0])) {
                // Convert Nominatim "7, Via Bachelet, Serdiana, Cagliari, ..." -> "Via Bachelet, 7, Serdiana"
                return `${parts[1]}, ${parts[0]}, ${parts[2]}`;
            }
            if (parts.length > 3) {
                return parts.slice(0, 3).join(', ');
            }
            return raw;
        },

        applyRoute(route) {
            this.activeRoute = route || null;
            const hud = this._el('mw-route-hud');
            const txt = this._el('mw-route-hud-text');
            const btn = this._el('mw-route-btn');
            if (btn) btn.classList.toggle('has-items', Boolean(this.activeRoute));

            if (!this.activeRoute) {
                if (hud) hud.classList.remove('open');
                if (txt) txt.innerHTML = '';
                if (global.mapWidget && global.mapWidget.renderer) {
                    global.mapWidget.renderer.clearRouteOverlay();
                }
                return;
            }

            const o = this.activeRoute.origin || {};
            const d = this.activeRoute.destination || {};
            const eta = this.activeRoute.eta || {};
            const carLbl = eta.car ? eta.car.label : '--';
            const bikeLbl = eta.bike ? eta.bike.label : '--';
            const walkLbl = eta.walk ? eta.walk.label : '--';
            const isOsrm = this.activeRoute.routing_mode === 'osrm_road';

            const orgShort = this.compactPlaceLabel(o) || 'A';
            const dstShort = this.compactPlaceLabel(d) || 'B';
            const orgTitle = o.address || o.name || orgShort;
            const dstTitle = d.address || d.name || dstShort;

            const lblOrigin = tr('ext_map_origin_short', 'Origin');
            const lblDest = tr('ext_map_dest_short', 'Destination');
            const lblDist = tr('ext_map_route_dist', 'Distance');
            const lblHead = tr('ext_map_route_heading', 'Heading');
            const lblCar = tr('ext_map_route_car', 'Car');
            const lblBike = tr('ext_map_route_bike', 'Bike');
            const lblWalk = tr('ext_map_route_walk', 'Walk');
            const lblMode = isOsrm ? tr('ext_map_route_mode_osrm', 'OSRM Road') : tr('ext_map_route_mode_geo', 'Direct Air');

            if (hud) {
                hud.title =
                    `${lblOrigin}: ${orgTitle} (${Number(o.lat).toFixed(5)}, ${Number(o.lon).toFixed(5)})\n` +
                    `${lblDest}: ${dstTitle} (${Number(d.lat).toFixed(5)}, ${Number(d.lon).toFixed(5)})`;
            }
            if (txt) {
                txt.innerHTML =
                    `<div class="mw-route-endpoints">` +
                        `<span class="mw-route-point" title="${escHtml(orgTitle)}">` +
                            `<span class="mw-route-tag is-origin"><i class="fas fa-flag"></i> ${escHtml(lblOrigin)}</span>` +
                            `<span class="mw-route-place">${escHtml(orgShort)}</span>` +
                        `</span>` +
                        `<span class="mw-route-arrow" aria-hidden="true"><i class="fas fa-long-arrow-alt-right"></i></span>` +
                        `<span class="mw-route-point" title="${escHtml(dstTitle)}">` +
                            `<span class="mw-route-tag is-dest"><i class="fas fa-bullseye"></i> ${escHtml(lblDest)}</span>` +
                            `<span class="mw-route-place">${escHtml(dstShort)}</span>` +
                        `</span>` +
                    `</div>` +
                    `<div class="mw-route-metrics">` +
                        `<span class="mw-metric-pill is-dist"><i class="fas fa-ruler-horizontal"></i> <span class="mw-metric-lbl">${escHtml(lblDist)}:</span> <strong>${this.activeRoute.distance_km} km</strong></span>` +
                        `<span class="mw-metric-pill"><i class="fas fa-compass"></i> <span class="mw-metric-lbl">${escHtml(lblHead)}:</span> <strong>${escHtml(this.activeRoute.cardinal || '')} (${this.activeRoute.bearing_deg}°)</strong></span>` +
                        `<span class="mw-metric-pill"><i class="fas fa-car"></i> <span class="mw-metric-lbl">${escHtml(lblCar)}:</span> <strong>${escHtml(carLbl)}</strong></span>` +
                        `<span class="mw-metric-pill"><i class="fas fa-bicycle"></i> <span class="mw-metric-lbl">${escHtml(lblBike)}:</span> <strong>${escHtml(bikeLbl)}</strong></span>` +
                        `<span class="mw-metric-pill"><i class="fas fa-walking"></i> <span class="mw-metric-lbl">${escHtml(lblWalk)}:</span> <strong>${escHtml(walkLbl)}</strong></span>` +
                        `<span class="mw-metric-pill is-mode"><i class="fas ${isOsrm ? 'fa-road' : 'fa-paper-plane'}"></i> ${escHtml(lblMode)}</span>` +
                    `</div>`;
            }
            if (hud) hud.classList.add('open');

            const orgInp = this._el('mw-route-origin');
            const dstInp = this._el('mw-route-input');
            if (orgInp && o.name) orgInp.value = o.name;
            if (dstInp && d.name) dstInp.value = d.name;

            if (global.mapWidget && global.mapWidget.renderer) {
                global.mapWidget.renderer.renderRouteOverlay(this.activeRoute);
            }
        },

        updateTechHud() {
            const hud = this._el('mw-tech-hud');
            if (!hud) return;
            const host = global.mapWidget;
            const show = host && host.settings && host.settings.show_tech_hud !== false;
            hud.style.display = show ? 'flex' : 'none';
            if (!show) return;

            const pos = host.lastPosition;
            const ren = host.renderer;
            const dmsEl = this._el('mw-hud-dms');
            const zoomEl = this._el('mw-hud-zoom');
            const covEl = this._el('mw-hud-cov');

            if (dmsEl) {
                dmsEl.textContent = pos ? `${formatDms(pos.lat, true)} ${formatDms(pos.lon, false)}` : '--';
            }
            if (zoomEl) {
                const z = ren ? ren.getCurrentZoom() : (host.settings.zoom || 13);
                zoomEl.textContent = `z${Math.round(z)}`;
            }
            if (covEl) {
                if (!host.settings.enable_online_services || host._effectiveStyleKey() === 'local') {
                    covEl.textContent = (ren && ren.hasOfflineTiles)
                        ? `Cache z${ren.offlineMinZoom}–z${ren.offlineMaxZoom}`
                        : tr('ext_map_hud_vector', 'Local Vector');
                } else {
                    covEl.textContent = tr('ext_map_hud_online', 'Live Tiles');
                }
            }
        },

        showMapClickMenu(lat, lon) {
            const ren = global.mapWidget && global.mapWidget.renderer;
            if (!ren || !ren.map) return;
            this.closeClickMenu();

            const wrap = document.createElement('div');
            wrap.className = 'mw-click-menu';
            const addrEl = document.createElement('div');
            addrEl.className = 'mw-popup-street';
            addrEl.textContent = '…';
            const coordsEl = document.createElement('div');
            coordsEl.className = 'mw-click-coords';
            coordsEl.textContent = `${lat.toFixed(5)}, ${lon.toFixed(5)} · ${formatDms(lat, true)} ${formatDms(lon, false)}`;
            wrap.appendChild(addrEl);
            wrap.appendChild(coordsEl);

            let resolvedAddr = '';
            let resolvedShort = '';

            const acts = document.createElement('div');
            acts.className = 'mw-click-actions';

            const pinB = document.createElement('button');
            pinB.type = 'button';
            pinB.className = 'mw-fallback-btn';
            pinB.textContent = `📍 ${tr('ext_map_click_pin', 'Pin')}`;
            pinB.onclick = () => {
                this.closeClickMenu();
                if (global.mapWidgetPins) {
                    global.mapWidgetPins.togglePinPopover(lat, lon, '', resolvedAddr, resolvedShort);
                }
            };

            const orgB = document.createElement('button');
            orgB.type = 'button';
            orgB.className = 'mw-fallback-btn';
            orgB.textContent = `🚩 ${tr('ext_map_origin_short', 'Start')}`;
            orgB.onclick = () => this.setCustomOrigin(lat, lon, resolvedShort || '', resolvedAddr || '');

            const dstB = document.createElement('button');
            dstB.type = 'button';
            dstB.className = 'mw-fallback-btn';
            dstB.textContent = `🎯 ${tr('ext_map_click_dest', 'Route')}`;
            dstB.onclick = () => this.setDestinationCoords(lat, lon, resolvedShort || '', resolvedAddr || '');

            const cpB = document.createElement('button');
            cpB.type = 'button';
            cpB.className = 'mw-fallback-btn';
            cpB.innerHTML = '<i class="fas fa-copy"></i>';
            cpB.title = tr('ext_map_copy_info', 'Copy address & coordinates');
            cpB.onclick = () => {
                const label = resolvedAddr || resolvedShort;
                const coordStr = `${lat.toFixed(5)}, ${lon.toFixed(5)} (${formatDms(lat, true)} ${formatDms(lon, false)})`;
                copyTextWithFeedback(label ? `${label} | ${coordStr}` : coordStr, cpB);
            };

            acts.appendChild(pinB);
            acts.appendChild(orgB);
            acts.appendChild(dstB);
            acts.appendChild(cpB);
            wrap.appendChild(acts);

            // Offline region download / remove row inside the click menu
            const offlineRow = document.createElement('div');
            offlineRow.className = 'mw-click-map-row';
            wrap.appendChild(offlineRow);

            const curZoom = Math.round(ren.getCurrentZoom ? ren.getCurrentZoom() : 6);
            const curProv = (global.mapWidget && global.mapWidget.settings && global.mapWidget.settings.offline_tile_provider) || 'esri_streets';
            fetch(`/api/widgets/map/offline/area_info?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&zoom=${curZoom}&provider=${encodeURIComponent(curProv)}`, { cache: 'no-store' })
                .then(r => r.json())
                .then((info) => {
                    if (!info || !info.ok || info.is_external_local) {
                        offlineRow.remove();
                        return;
                    }
                    const reg = info.region || null;
                    const regLabel = reg ? (tr(`ext_map_reg_${reg.id}`, reg.name)) : '';
                    const isCached = Boolean(info.cached);
                    const startDl = async (regionId, label) => {
                        this.closeClickMenu();
                        const res = await fetch('/api/widgets/map/offline/download', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ region_id: regionId, provider: info.provider || curProv, lat, lon, name: label || resolvedShort || '' })
                        });
                        const data = await res.json();
                        if (data && data.status && global.mapWidgetOffline) {
                            global.mapWidgetOffline._wasDownloading = Boolean(data.status.running);
                            global.mapWidgetOffline._renderStatus(data.status);
                        }
                    };
                    const doRemove = async (regionId) => {
                        const res = await fetch('/api/widgets/map/offline/area_remove', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ lat, lon, region_id: regionId, provider: info.provider || curProv })
                        });
                        const data = await res.json();
                        if (data && data.ok) {
                            this.closeClickMenu();
                            if (global.mapWidgetOffline) await global.mapWidgetOffline.pollStatus();
                            if (global.mapWidget) await global.mapWidget.reloadLocalStyleWithCache();
                        }
                    };

                    if (isCached) {
                        const chip = document.createElement('span');
                        chip.className = 'mw-click-cached-pill';
                        chip.textContent = `✓ ${tr('ext_map_cached_short', 'Cached')}`;
                        offlineRow.appendChild(chip);

                        const rmBtn = document.createElement('button');
                        rmBtn.type = 'button';
                        rmBtn.className = 'mw-fallback-btn mw-click-btn-danger';
                        rmBtn.innerHTML = `<i class="fas fa-trash-alt"></i> ${tr('ext_map_remove_map', 'Remove')}${regLabel ? ` ${regLabel}` : ''}`;
                        let armed = false;
                        rmBtn.onclick = () => {
                            if (!armed) {
                                armed = true;
                                rmBtn.innerHTML = `<i class="fas fa-check"></i> ${tr('ext_map_confirm_remove', 'Confirm remove?')}`;
                                rmBtn.classList.add('is-armed');
                                return;
                            }
                            rmBtn.disabled = true;
                            doRemove(reg ? reg.id : 'point_area');
                        };
                        offlineRow.appendChild(rmBtn);
                    } else if (reg) {
                        const dlBtn = document.createElement('button');
                        dlBtn.type = 'button';
                        dlBtn.className = 'mw-fallback-btn mw-click-btn-dl';
                        dlBtn.innerHTML = `<i class="fas fa-download"></i> ${tr('ext_map_dl_region', 'Download')} ${regLabel} (~${reg.estimated_mb} MB)`;
                        dlBtn.onclick = () => startDl(reg.id, regLabel);
                        offlineRow.appendChild(dlBtn);

                        if (curZoom >= 8) {
                            const areaBtn = document.createElement('button');
                            areaBtn.type = 'button';
                            areaBtn.className = 'mw-fallback-btn';
                            areaBtn.title = `Download ±25 km (~${info.area_estimated_mb} MB)`;
                            areaBtn.textContent = '±25km';
                            areaBtn.onclick = () => startDl('point_area', resolvedShort || `${lat.toFixed(2)}, ${lon.toFixed(2)}`);
                            offlineRow.appendChild(areaBtn);
                        }
                    } else {
                        const dlBtn = document.createElement('button');
                        dlBtn.type = 'button';
                        dlBtn.className = 'mw-fallback-btn mw-click-btn-dl';
                        dlBtn.innerHTML = `<i class="fas fa-download"></i> ${tr('ext_map_dl_area', 'Download area')} (~${info.area_estimated_mb} MB)`;
                        dlBtn.onclick = () => startDl('point_area', resolvedShort || `${lat.toFixed(2)}, ${lon.toFixed(2)}`);
                        offlineRow.appendChild(dlBtn);
                    }
                })
                .catch(() => { offlineRow.remove(); });

            fetch(`/api/widgets/map/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`, { cache: 'no-store' })
                .then(r => r.json())
                .then((data) => {
                    if (data && data.ok) {
                        resolvedShort = String(data.short_address || data.display_name || '').trim();
                        resolvedAddr = String(data.address || resolvedShort).trim();
                        addrEl.textContent = resolvedShort || resolvedAddr || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
                        if (resolvedAddr && resolvedAddr !== resolvedShort) {
                            addrEl.title = resolvedAddr;
                        }
                    } else {
                        addrEl.textContent = '';
                    }
                })
                .catch(() => { addrEl.textContent = ''; });

            if (ren.engine === 'maplibre' && typeof global.maplibregl !== 'undefined') {
                this._clickPopup = new global.maplibregl.Popup({ closeOnClick: true, offset: 8 })
                    .setLngLat([lon, lat])
                    .setDOMContent(wrap)
                    .addTo(ren.map);
            } else if (ren.engine === 'leaflet' && typeof global.L !== 'undefined') {
                this._clickPopup = global.L.popup()
                    .setLatLng([lat, lon])
                    .setContent(wrap)
                    .openOn(ren.map);
            }
        },

        closeClickMenu() {
            if (this._clickPopup) {
                try { this._clickPopup.remove(); } catch (_) {}
                this._clickPopup = null;
            }
        },

        async reportOrigin(lat, lon, displayName, sourceType) {
            try {
                await fetch('/api/widgets/map/origin', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ lat, lon, name: displayName, source: sourceType })
                });
            } catch (_) {}
        },

        connectEvents() {
            if (this._sse || typeof global.EventSource === 'undefined') return;
            try {
                const es = new global.EventSource('/api/widgets/map/events');
                this._sse = es;

                es.addEventListener('snapshot', (ev) => {
                    const data = JSON.parse(ev.data || '{}');
                    if (global.mapWidgetPins && Array.isArray(data.pins)) global.mapWidgetPins.applyPins(data.pins);
                    if (data.active_route) this.applyRoute(data.active_route);
                });

                es.addEventListener('focus_location', (ev) => {
                    const msg = JSON.parse(ev.data || '{}');
                    const p = msg.payload || {};
                    if (typeof p.lat === 'number' && typeof p.lon === 'number' && global.mapWidget) {
                        global.mapWidget.renderHome(p.lat, p.lon, p.name || 'Focus', 'manual', {
                            provider: 'agent_focus',
                            zoomOverride: p.zoom
                        });
                    }
                });

                es.addEventListener('pins_updated', (ev) => {
                    const msg = JSON.parse(ev.data || '{}');
                    if (global.mapWidgetPins && msg.payload && Array.isArray(msg.payload.pins)) {
                        global.mapWidgetPins.applyPins(msg.payload.pins);
                    }
                });

                es.addEventListener('route_updated', (ev) => {
                    const msg = JSON.parse(ev.data || '{}');
                    if (msg.payload) this.applyRoute(msg.payload.route || null);
                });

                es.addEventListener('route_cleared', () => this.applyRoute(null));

                es.addEventListener('recenter', () => {
                    if (global.mapWidget && typeof global.mapWidget.recenter === 'function') global.mapWidget.recenter();
                });

                es.addEventListener('settings_updated', (ev) => {
                    const msg = JSON.parse(ev.data || '{}');
                    if (global.mapWidget && typeof global.mapWidget.applyLiveSettingsUpdate === 'function' && msg.payload) {
                        global.mapWidget.applyLiveSettingsUpdate(msg.payload.settings || {});
                    }
                });

                es.addEventListener('offline_updated', (ev) => {
                    const msg = JSON.parse(ev.data || '{}');
                    if (global.mapWidgetOffline && typeof global.mapWidgetOffline.onSseOfflineUpdate === 'function' && msg.payload) {
                        global.mapWidgetOffline.onSseOfflineUpdate(msg.payload.status || {});
                    }
                });
            } catch (_) {}
        }
    };

    global.mapWidgetCopyText = copyTextWithFeedback;
    global.mapWidgetDms = formatDms;
    global.mapWidgetRoute = mapWidgetRoute;
})(window);
