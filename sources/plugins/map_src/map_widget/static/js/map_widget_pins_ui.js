/**
 * map_widget_pins_ui.js
 * Saved map pins manager: quick Pin button, inline naming popover,
 * Pin <-> Route conversion (Set as Origin / Destination), full-address tooltips, & copy helper.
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

    const mapWidgetPins = {
        pins: [],
        _markers: [],
        _pendingCoords: null,
        _pendingAddress: '',

        _el(id) {
            return (global.mapWidget && typeof global.mapWidget._el === 'function')
                ? global.mapWidget._el(id)
                : document.getElementById(id);
        },

        async loadPins() {
            try {
                const res = await fetch('/api/widgets/map/pins', { cache: 'no-store' });
                const data = await res.json();
                if (data && data.ok && Array.isArray(data.pins)) {
                    this.applyPins(data.pins);
                }
            } catch (_) {}
        },

        applyPins(pinsList) {
            this.pins = Array.isArray(pinsList) ? pinsList : [];
            this.renderBar();
            this.renderMapMarkers();
            this._refreshPlacesDatalist();
        },

        _refreshPlacesDatalist() {
            const dl = this._el('mw-places-list');
            if (!dl) return;
            dl.innerHTML = '';
            ['Home', 'Current'].concat(this.pins.map(p => p.name)).forEach((val) => {
                if (!val) return;
                const opt = document.createElement('option');
                opt.value = val;
                dl.appendChild(opt);
            });
        },

        togglePinPopover(customLat = null, customLon = null, defaultLabel = '', customAddress = '', customShortAddress = '') {
            const pop = this._el('mw-pin-popover');
            const inp = this._el('mw-pin-name-input');
            const bar = this._el('mw-pins-bar');
            if (!pop) return;

            if (typeof customLat === 'number' && typeof customLon === 'number') {
                this._pendingCoords = { lat: customLat, lon: customLon };
                this._pendingAddress = customAddress || '';
                this._pendingShortAddress = customShortAddress || '';
                pop.classList.add('open');
            } else {
                this._pendingCoords = null;
                this._pendingAddress = '';
                this._pendingShortAddress = '';
                const isOpen = pop.classList.toggle('open');
                if (isOpen && bar && this.pins.length > 0) bar.classList.add('open');
            }

            if (pop.classList.contains('open') && inp) {
                inp.value = defaultLabel || '';
                inp.focus();
            }
        },

        closePinPopover() {
            const pop = this._el('mw-pin-popover');
            if (pop) pop.classList.remove('open');
            this._pendingCoords = null;
            this._pendingAddress = '';
            this._pendingShortAddress = '';
        },

        async savePinFromPopover() {
            const inp = this._el('mw-pin-name-input');
            const rawName = (inp ? inp.value : '').trim();
            const pos = this._pendingCoords || (global.mapWidget && global.mapWidget.lastPosition);
            if (!pos) return;

            const address = this._pendingAddress || (pos.displayName || '');
            const shortAddress = this._pendingShortAddress || '';
            const name = rawName || (shortAddress || pos.displayName ? String(shortAddress || pos.displayName).split(',')[0].trim() : `${pos.lat.toFixed(3)}, ${pos.lon.toFixed(3)}`);
            try {
                const res = await fetch('/api/widgets/map/pins', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        name,
                        lat: pos.lat,
                        lon: pos.lon,
                        address,
                        short_address: shortAddress,
                        note: address
                    })
                });
                const data = await res.json();
                if (data && data.ok && Array.isArray(data.pins)) {
                    this.closePinPopover();
                    this.applyPins(data.pins);
                }
            } catch (_) {}
        },

        async deletePin(pinId, event) {
            if (event) event.stopPropagation();
            try {
                const res = await fetch(`/api/widgets/map/pins/${encodeURIComponent(pinId)}`, { method: 'DELETE' });
                const data = await res.json();
                if (data && data.ok && Array.isArray(data.pins)) {
                    this.applyPins(data.pins);
                }
            } catch (_) {}
        },

        focusPin(pin) {
            if (!pin || !global.mapWidget) return;
            const addr = pin.address || pin.note || pin.name;
            global.mapWidget.renderHome(pin.lat, pin.lon, addr, 'manual', {
                provider: 'saved_pin',
                fallbackNote: `${pin.name}: ${addr}`
            });
        },

        setPinAsOrigin(pin, event) {
            if (event) event.stopPropagation();
            if (!pin || !global.mapWidgetRoute) return;
            global.mapWidgetRoute.setCustomOrigin(pin.lat, pin.lon, pin.name, pin.address || pin.note || pin.name);
        },

        routeToPin(pin, event) {
            if (event) event.stopPropagation();
            if (!pin || !global.mapWidgetRoute) return;
            global.mapWidgetRoute.setDestinationCoords(pin.lat, pin.lon, pin.name, pin.address || pin.note || pin.name);
        },

        copyPinInfo(pin, btnEl, event) {
            if (event) event.stopPropagation();
            if (!pin || !global.mapWidgetCopyText) return;
            const addr = pin.address || pin.note || '';
            const txt = addr && addr !== pin.name
                ? `${pin.name} | ${addr} | ${pin.lat.toFixed(5)}, ${pin.lon.toFixed(5)}`
                : `${pin.name} | ${pin.lat.toFixed(5)}, ${pin.lon.toFixed(5)}`;
            global.mapWidgetCopyText(txt, btnEl);
        },

        _formatPinTooltip(pin) {
            const addr = pin.address || pin.note || '';
            const lines = [pin.name];
            if (addr && addr !== pin.name) lines.push(addr);
            lines.push(`${pin.lat.toFixed(5)}, ${pin.lon.toFixed(5)}`);
            return lines.join('\n');
        },

        renderBar() {
            const bar = this._el('mw-pins-bar');
            const scroll = this._el('mw-pins-scroll');
            const btn = this._el('mw-pin-btn');
            if (btn) btn.classList.toggle('has-items', this.pins.length > 0);
            if (!bar || !scroll) return;

            if (!this.pins.length) {
                bar.classList.remove('open');
                scroll.innerHTML = '';
                return;
            }

            bar.classList.add('open');
            scroll.innerHTML = '';
            this.pins.forEach((pin) => {
                const streetLabel = pin.short_address || pin.address || pin.note || '';
                const chip = document.createElement('div');
                chip.className = 'mw-pin-chip';
                chip.title = this._formatPinTooltip(pin);
                const subHtml = (streetLabel && streetLabel !== pin.name)
                    ? `<span class="mw-pin-chip-addr">${escHtml(streetLabel)}</span>`
                    : '';
                chip.innerHTML = `<span class="mw-pin-chip-main">📍 ${escHtml(pin.name)}${subHtml}</span>`;
                chip.onclick = () => this.focusPin(pin);

                const orgBtn = document.createElement('button');
                orgBtn.type = 'button';
                orgBtn.className = 'mw-pin-chip-act';
                orgBtn.title = tr('ext_map_set_origin', 'Set as Start / Origin');
                orgBtn.innerHTML = '<i class="fas fa-flag"></i>';
                orgBtn.onclick = (e) => this.setPinAsOrigin(pin, e);

                const goBtn = document.createElement('button');
                goBtn.type = 'button';
                goBtn.className = 'mw-pin-chip-act';
                goBtn.title = tr('ext_map_route_here', 'Set as Destination');
                goBtn.innerHTML = '<i class="fas fa-bullseye"></i>';
                goBtn.onclick = (e) => this.routeToPin(pin, e);

                const cpBtn = document.createElement('button');
                cpBtn.type = 'button';
                cpBtn.className = 'mw-pin-chip-act';
                cpBtn.title = tr('ext_map_copy_info', 'Copy address & coordinates');
                cpBtn.innerHTML = '<i class="fas fa-copy"></i>';
                cpBtn.onclick = (e) => this.copyPinInfo(pin, cpBtn, e);

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'mw-pin-chip-act';
                delBtn.title = tr('ext_map_pin_delete', 'Delete pin');
                delBtn.innerHTML = '<i class="fas fa-times"></i>';
                delBtn.onclick = (e) => this.deletePin(pin.id, e);

                chip.appendChild(orgBtn);
                chip.appendChild(goBtn);
                chip.appendChild(cpBtn);
                chip.appendChild(delBtn);
                scroll.appendChild(chip);
            });
        },

        clearMarkers() {
            this._markers.forEach((m) => { try { m.remove(); } catch (_) {} });
            this._markers = [];
        },

        _buildPinPopupNode(pin) {
            const shortAddr = pin.short_address || '';
            const fullAddr = pin.address || pin.note || '';
            const showFull = fullAddr && fullAddr !== shortAddr && fullAddr !== pin.name;
            const wrap = document.createElement('div');
            wrap.className = 'mw-click-menu';
            wrap.innerHTML =
                `<b>📍 ${escHtml(pin.name)}</b>` +
                (shortAddr && shortAddr !== pin.name ? `<div class="mw-popup-street">${escHtml(shortAddr)}</div>` : '') +
                (showFull ? `<div class="mw-popup-addr">${escHtml(fullAddr)}</div>` : '') +
                `<div class="mw-click-coords">${pin.lat.toFixed(5)}, ${pin.lon.toFixed(5)}</div>`;

            const acts = document.createElement('div');
            acts.className = 'mw-click-actions';

            const bOrg = document.createElement('button');
            bOrg.type = 'button';
            bOrg.className = 'mw-fallback-btn';
            bOrg.textContent = `🚩 ${tr('ext_map_origin_short', 'Start')}`;
            bOrg.onclick = (e) => this.setPinAsOrigin(pin, e);

            const bDst = document.createElement('button');
            bDst.type = 'button';
            bDst.className = 'mw-fallback-btn';
            bDst.textContent = `🎯 ${tr('ext_map_dest_short', 'Dest')}`;
            bDst.onclick = (e) => this.routeToPin(pin, e);

            const bCp = document.createElement('button');
            bCp.type = 'button';
            bCp.className = 'mw-fallback-btn';
            bCp.innerHTML = '<i class="fas fa-copy"></i>';
            bCp.title = tr('ext_map_copy_info', 'Copy address & coordinates');
            bCp.onclick = (e) => this.copyPinInfo(pin, bCp, e);

            acts.appendChild(bOrg);
            acts.appendChild(bDst);
            acts.appendChild(bCp);
            wrap.appendChild(acts);
            return wrap;
        },

        renderMapMarkers() {
            this.clearMarkers();
            const renderer = global.mapWidget && global.mapWidget.renderer;
            if (!renderer || !renderer.map) return;

            this.pins.forEach((pin) => {
                const node = this._buildPinPopupNode(pin);
                if (renderer.engine === 'maplibre' && typeof global.maplibregl !== 'undefined') {
                    const el = document.createElement('div');
                    el.className = 'mw-marker-pin';
                    el.textContent = '📌';
                    el.title = this._formatPinTooltip(pin);
                    const popup = new global.maplibregl.Popup({ offset: 18 }).setDOMContent(node);
                    const m = new global.maplibregl.Marker({ element: el })
                        .setLngLat([pin.lon, pin.lat])
                        .setPopup(popup)
                        .addTo(renderer.map);
                    this._markers.push(m);
                } else if (renderer.engine === 'leaflet' && typeof global.L !== 'undefined') {
                    const icon = global.L.divIcon({
                        className: 'mw-marker-pin',
                        html: '<span>📌</span>',
                        iconSize: [26, 26],
                        iconAnchor: [13, 13]
                    });
                    const m = global.L.marker([pin.lat, pin.lon], { icon }).addTo(renderer.map).bindPopup(node);
                    this._markers.push(m);
                }
            });
        }
    };

    global.mapWidgetPins = mapWidgetPins;
})(window);
