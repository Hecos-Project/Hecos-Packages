/**
 * cal_config.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Hecos Calendar — Aesthetic Pickers, Settings Sync, iCal Management
 * ─────────────────────────────────────────────────────────────────────────────
 */

(function () {
    const s = window.hcal_state;

    const _AESTHETIC_SCRIPTS = [
        { src: '/static/js/aesthetic_picker/core.js', check: () => !!window.HecosAestheticPicker },
        { src: '/static/js/aesthetic_picker/palettes.js', check: () => !!window.HECOS_PALETTES },
        { src: '/static/js/aesthetic_picker/color_ui.js', check: () => !!window.HecosAestheticColorPicker },
        { src: '/static/js/aesthetic_picker/image_ui.js', check: () => !!window.HecosAestheticImagePicker },
    ];

    function _loadAestheticScript(src, checkFn) {
        if (checkFn()) return Promise.resolve(true);
        return new Promise((resolve) => {
            const existing = document.querySelector(`script[src^="${src}"]`);
            if (existing) {
                let waited = 0;
                const timer = setInterval(() => {
                    if (checkFn()) { clearInterval(timer); resolve(true); return; }
                    waited += 50;
                    if (waited >= 6000) { clearInterval(timer); resolve(false); }
                }, 50);
                existing.addEventListener('load', () => { clearInterval(timer); resolve(checkFn()); }, { once: true });
                existing.addEventListener('error', () => { clearInterval(timer); resolve(false); }, { once: true });
                return;
            }
            const sc = document.createElement('script');
            const v = window.VERSION || window.HECOS_VERSION || Date.now();
            sc.src = `${src}?v=${encodeURIComponent(v)}-cal1`;
            sc.onload = () => resolve(checkFn());
            sc.onerror = () => resolve(false);
            document.head.appendChild(sc);
        });
    }

    async function _ensureAestheticDeps() {
        for (const dep of _AESTHETIC_SCRIPTS) {
            if (!dep.check()) {
                await _loadAestheticScript(dep.src, dep.check);
            }
        }
        return !!(window.HecosAestheticPicker && window.HecosAestheticColorPicker && window.HecosAestheticImagePicker);
    }

    function _dayAlpha(i) {
        return i === 0 ? 0.35 : (i === 1 ? 0.25 : 0.2);
    }

    function _getOrderedDayIndices(locale) {
        const pack = window.hcal.getLocalePack ? window.hcal.getLocalePack(locale) : null;
        const first = pack ? pack.firstDay : 1;
        if (first === 0) return [0, 1, 2, 3, 4, 5, 6];
        if (first === 6) return [6, 0, 1, 2, 3, 4, 5];
        return [1, 2, 3, 4, 5, 6, 0];
    }

    async function ensureAestheticPickers(calCfgOverride, forceRebuild = false) {
        const bgHost = document.getElementById('cal-bg-picker-container');
        const grid   = document.getElementById('cal-days-aesthetic-grid');
        if (!bgHost && !grid) return false;

        if (!forceRebuild && s.pickersReady && grid && grid.children.length === 7 && bgHost && bgHost.children.length > 0) {
            return true;
        }
        if (s.pickersPromise && !forceRebuild) {
            return s.pickersPromise;
        }

        const task = (async () => {
            if (calCfgOverride) s.calCfg = calCfgOverride;
            const ok = await _ensureAestheticDeps();
            if (!ok) {
                console.warn('[HCAL] HecosAestheticPicker dependencies could not be loaded.');
                if (grid) {
                    grid.innerHTML = '<div style="font-size:12px; color:var(--muted); grid-column:1/-1;">Color picker unavailable. Reload the page (Ctrl+Shift+R).</div>';
                }
                return false;
            }

            const calCfg = s.calCfg || {};
            const locale = (document.getElementById('cal-set-locale') || {}).value || s.localeStr || calCfg.calendar_locale || 'en-US';
            const dayColorsSrc = Array.isArray(calCfg.day_colors) ? calCfg.day_colors : (Array.isArray(s.dayColors) ? s.dayColors : []);
            const pack = window.hcal.getLocalePack ? window.hcal.getLocalePack(locale) : null;
            const bgLabel = (pack && pack.bgLabel) || 'Calendar Background';

            if (bgHost) {
                s.bgPicker = new window.HecosAestheticPicker(bgHost, {
                    initialColor  : calCfg.bg_color || '',
                    initialImage  : calCfg.bg_image || '',
                    colorLabel    : bgLabel,
                    showHex       : false,
                    onColorChange : () => window.hcal.saveSettings(),
                    onColorLive   : (hex) => {
                        window.hcal._applyCardBackground(hex, s.bgPicker ? s.bgPicker.currentImage : '');
                        window.hcal._applyDayColors(s.dayColors);
                    },
                    onImageChange : () => window.hcal.saveSettings(),
                    onClearImage  : () => window.hcal.saveSettings(),
                    onReset       : (p) => {
                        p.currentColor = '';
                        p.currentImage = '';
                        p.render();
                        window.hcal._applyCardBackground('', '');
                        window.hcal.saveSettings();
                    }
                });
            }

            if (grid) {
                grid.innerHTML = '';
                s.dayPickers = {};
                const order = _getOrderedDayIndices(locale);
                order.forEach((dayIdx) => {
                    const dayDiv = document.createElement('div');
                    dayDiv.id = `cal-day-picker-${dayIdx}`;
                    grid.appendChild(dayDiv);

                    const rawCol = dayColorsSrc[dayIdx] || '';
                    const hexCol = window.hcal._rgbaToHex ? window.hcal._rgbaToHex(rawCol) : rawCol;
                    const label  = window.hcal._getDayLabel ? window.hcal._getDayLabel(dayIdx, locale) : `Day ${dayIdx}`;

                    s.dayPickers[dayIdx] = new window.HecosAestheticPicker(dayDiv, {
                        initialColor  : hexCol || '',
                        showImage     : false,
                        showHex       : false,
                        colorLabel    : label,
                        onColorChange : () => window.hcal.saveSettings(),
                        onColorLive   : () => window.hcal.previewColors(),
                        onReset       : (p) => {
                            p.currentColor = '';
                            p.render();
                            window.hcal.previewColors();
                            window.hcal.saveSettings();
                        }
                    });
                });
            }

            s.pickersReady = true;
            return true;
        })();

        s.pickersPromise = task;
        try {
            return await task;
        } finally {
            if (s.pickersPromise === task) s.pickersPromise = null;
        }
    }

    function previewColors() {
        const dayColors = Array.isArray(s.dayColors) ? s.dayColors.slice(0, 7) : ['', '', '', '', '', '', ''];
        for (let i = 0; i < 7; i++) {
            if (s.dayPickers[i]) {
                const hex = s.dayPickers[i].currentColor;
                dayColors[i] = hex ? window.hcal._hexToRgba(hex, _dayAlpha(i)) : '';
            }
        }
        window.hcal._applyDayColors(dayColors);
    }

    function handleColorInput() {
        previewColors();
        clearTimeout(s.saveTimeout);
        s.saveTimeout = setTimeout(saveSettings, 1500);
    }

    function saveSettings() {
        const localeEl = document.getElementById('cal-set-locale');
        const countryEl = document.getElementById('cal-set-country');
        const prevCfg = s.calCfg || {};
        const locale = localeEl ? localeEl.value : (s.localeStr || prevCfg.calendar_locale || 'en-US');
        const country = countryEl ? countryEl.value : (s.countryStr || prevCfg.calendar_country || 'IT');
        const localeChanged = locale !== s.localeStr;
        const countryChanged = country !== s.countryStr;
        s.localeStr = locale;
        s.countryStr = country;

        // Apply UI + FullCalendar locale immediately for snappy feedback
        if (window.hcal.applyLocale) window.hcal.applyLocale(locale);
        const pack = window.hcal.getLocalePack ? window.hcal.getLocalePack(locale) : null;

        const dayColors = ['', '', '', '', '', '', ''];
        for (let i = 0; i < 7; i++) {
            if (s.dayPickers[i]) {
                const hex = s.dayPickers[i].currentColor;
                dayColors[i] = hex ? window.hcal._hexToRgba(hex, _dayAlpha(i)) : '';
            } else if (Array.isArray(s.dayColors) && s.dayColors[i]) {
                dayColors[i] = s.dayColors[i];
            } else if (Array.isArray(prevCfg.day_colors) && prevCfg.day_colors[i]) {
                dayColors[i] = prevCfg.day_colors[i];
            }
        }

        const bg_color = s.bgPicker ? s.bgPicker.currentColor : (prevCfg.bg_color || '');
        const bg_image = s.bgPicker ? s.bgPicker.currentImage : (prevCfg.bg_image || '');

        const statusEl = document.getElementById('cal-settings-status');
        if (statusEl) {
            statusEl.style.color   = 'var(--muted)';
            statusEl.style.opacity = '1';
            statusEl.innerHTML     = `<i class="fas fa-sync-alt fa-spin"></i> ${(pack && pack.saving) || 'Saving...'}`;
        }

        const calendarDataToSave = {
            calendar_locale   : locale,
            calendar_country  : country,
            day_colors        : dayColors,
            bg_color          : bg_color,
            bg_image          : bg_image,
            calendar_sync_urls: s.syncUrls
        };

        // Post settings directly to our autonomous endpoint
        fetch('/api/packages/calendar/config', {
            method  : 'POST',
            headers : { 'Content-Type': 'application/json' },
            body    : JSON.stringify({
                extensions: {
                    calendar: calendarDataToSave
                }
            })
        })
        .then(r => r.json())
        .then(d => {
            if (statusEl) {
                if (d.ok) {
                    statusEl.style.color = 'var(--green)';
                    statusEl.innerHTML   = `<i class="fas fa-check"></i> ${(pack && pack.saved) || 'Saved'}`;
                    setTimeout(() => { statusEl.style.opacity = '0'; }, 3000);
                } else {
                    statusEl.style.color = '#ff5c6c';
                    statusEl.innerHTML   = `<i class="fas fa-exclamation-triangle"></i> ${(pack && pack.error) || 'Error'}: ${d.error || 'Server error'}`;
                }
            }
            if (d.ok) {
                s.calCfg = Object.assign({}, calendarDataToSave);
                window.hcal._applyCardBackground(bg_color, bg_image);
                window.hcal._applyDayColors(dayColors);

                if (localeChanged && s.pickersReady) {
                    ensureAestheticPickers(s.calCfg, true);
                }

                if (s.calendar) {
                    if (window.hcal.applyLocale) window.hcal.applyLocale(locale);
                    if (localeChanged || countryChanged) {
                        s.calendar.refetchEvents();
                    }
                    s.calendar.render();
                    window.hcal._applyDayColors(dayColors);
                }

                const syncStatus = document.getElementById('cal-sync-status');
                if (syncStatus) {
                    syncStatus.style.opacity = '1';
                    setTimeout(() => { syncStatus.style.opacity = '0'; }, 2000);
                }
            }
        })
        .catch(e => console.error('CALENDAR: Auto-save failed', e));
    }

    function toggleColorSettings() {
        const panel    = document.getElementById('cal-color-settings');
        const btn      = document.getElementById('cal-btn-colors');
        if (!panel) return;
        const isHidden = panel.style.display === 'none' || getComputedStyle(panel).display === 'none';
        panel.style.display = isHidden ? 'block' : 'none';
        if (btn) btn.classList.toggle('active-view', isHidden);
        if (isHidden) {
            ensureAestheticPickers(s.calCfg);
        }
    }

    function toggleSyncSettings() {
        const panel    = document.getElementById('cal-sync-settings');
        const btn      = document.getElementById('cal-btn-sync');
        const isHidden = panel.style.display === 'none';
        panel.style.display = isHidden ? 'block' : 'none';
        btn.classList.toggle('active-view', isHidden);
    }

    function _renderSyncList() {
        const list = document.getElementById('cal-sync-list');
        if (!list) return;
        if (s.syncUrls.length === 0) {
            list.innerHTML = '<div style="font-size:11px; color:rgba(255,255,255,0.2); font-style:italic;">No external calendars configured.</div>';
            return;
        }
        const esc = window.hcal._escHtml || ((v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])));
        list.innerHTML = s.syncUrls.map((url, idx) => `
            <div style="display:flex; justify-content:space-between; align-items:center; background:rgba(255,255,255,0.03); padding:6px 10px; border-radius:4px; border:1px solid rgba(255,255,255,0.05);">
                <div style="font-size:11px; color:var(--muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1;" title="${esc(url)}">${esc(url)}</div>
                <button onclick="hcal.removeSyncUrl(${idx})" style="background:none; border:none; color:#e05; cursor:pointer; font-size:14px; margin-left:10px;" title="Remove">&times;</button>
            </div>
        `).join('');
    }

    function addSyncUrl() {
        const input = document.getElementById('cal-sync-new-url');
        if (!input) return;
        let url = (input.value || '').trim();
        if (!url) return;
        // Support Apple iCloud webcal:// links cleanly
        if (/^webcal:\/\//i.test(url)) url = 'https://' + url.slice(9);
        else if (/^webcals:\/\//i.test(url)) url = 'https://' + url.slice(10);
        if (!/^https?:\/\//i.test(url)) {
            alert('Invalid URL. Use https://, http:// or webcal://');
            return;
        }
        if (s.syncUrls.includes(url)) {
            if (window.toast) window.toast('info', 'Calendar URL already added.');
            return;
        }
        s.syncUrls.push(url);
        input.value = '';
        _renderSyncList();
        saveSettings();
    }

    function removeSyncUrl(idx) {
        if (!confirm('Rimuovere questo calendario?')) return;
        s.syncUrls.splice(idx, 1);
        _renderSyncList();
        saveSettings();
    }

    function runManualSync() {
        const btn          = document.getElementById('btn-sync-now');
        const originalText = btn.textContent;
        btn.textContent    = 'Syncing...';
        btn.disabled       = true;

        fetch('/api/ext/calendar/sync', { method: 'POST' })
        .then(r => r.json())
        .then(d => {
            btn.innerHTML = d.ok
                ? '<i class="fas fa-check-circle"></i> Done'
                : '<i class="fas fa-exclamation-circle"></i> Error';
            if (d.ok && s.calendar) s.calendar.refetchEvents();
            if (d.ok && window.calendarWidget) calendarWidget.refresh();
            setTimeout(() => { btn.textContent = originalText; btn.disabled = false; }, 2000);
        })
        .catch(() => {
            btn.innerHTML = '<i class="fas fa-exclamation-circle"></i> Fail';
            btn.disabled  = false;
            setTimeout(() => { btn.textContent = originalText; }, 2000);
        });
    }

    function resetAllAesthetics() {
        if (!confirm('Reset ALL day column colors and background to defaults?')) return;
        console.log('[HCAL] Global reset triggered...');
        for (let i = 0; i < 7; i++) {
            if (s.dayPickers[i]) { s.dayPickers[i].currentColor = ''; s.dayPickers[i].render(); }
        }
        s.dayColors = ['', '', '', '', '', '', ''];
        if (s.bgPicker) { s.bgPicker.currentColor = ''; s.bgPicker.currentImage = ''; s.bgPicker.render(); }
        if (window.hcal._applyCardBackground) window.hcal._applyCardBackground('', '');
        previewColors();
        saveSettings();
    }

    Object.assign(window.hcal, {
        ensureAestheticPickers,
        previewColors, handleColorInput, saveSettings,
        toggleColorSettings, toggleSyncSettings,
        _renderSyncList, addSyncUrl, removeSyncUrl, runManualSync,
        resetAllAesthetics
    });

})();
