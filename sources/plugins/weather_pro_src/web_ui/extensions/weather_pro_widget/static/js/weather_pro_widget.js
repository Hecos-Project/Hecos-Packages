/* Weather Pro Widget Controller v1.0.9 */
(function () {
    'use strict';

    const DATA_API   = '/api/weather_pro/data';
    const LOCALE_API = '/api/weather_pro/locales';
    const CONFIG_API = '/hecos/api/plugins/weather_pro/config';
    const LANG_KEY   = 'hecos_wp_widget_lang_v1';
    const SPLIT_KEY  = 'hecos_wp_split_ratio_v1';

    const DEFAULT_PACK = {
        intl_locale: 'en-US',
        dir: 'ltr',
        wp_loading: 'Loading weather…',
        wp_error_default: 'Could not load weather data.',
        wp_network_err: 'Network error. Check connection.',
        wp_retry: 'Retry',
        wp_refresh: 'Refresh',
        wp_today: 'Today',
        wp_tmrw: 'Tmrw',
        wp_live_badge: 'LIVE · TODAY',
        wp_back_live: 'Live Today',
        wp_feels: 'Feels like',
        wp_min: 'Min',
        wp_max: 'Max',
        wp_wind: 'Wind',
        wp_gusts: 'Gusts',
        wp_rain: 'Rain',
        wp_humidity: 'Humidity',
        wp_clouds: 'Clouds',
        wp_pressure: 'Pressure',
        wp_uv: 'UV Max',
        wp_sun: 'Sun',
        wp_sunrise: 'Sunrise',
        wp_sunset: 'Sunset',
        wp_sunrise_hint: 'Time of sunrise',
        wp_sunset_hint: 'Time of sunset',
        wp_hourly: 'Hourly Breakdown',
        wp_updated: 'Upd.',
        wp_click_hint: 'Click to inspect this day in the widget',
        wp_search_ph: 'Search city or street...',
        wp_search_btn: 'Search',
        wp_reset_loc: 'Reset to your location',
        wp_prev_days: 'Previous days',
        wp_next_days: 'Next days',
        wp_split_tip: 'Drag up/down to resize cards · Double-click to reset',
        wp_settings_title: 'Widget Settings',
        wp_settings_btn: 'Widget settings',
        wp_close: 'Close',
        wp_lang_label: 'Language',
        wp_lang_auto: 'Auto (Hecos System)',
        wp_units_short: 'Temperature',
        wp_days_short_lbl: 'Forecast',
        wp_days_unit: 'days',
        wp_reset_layout: 'Reset Card Size',
        wp_open_full_cfg: 'Full Settings',
        wp_location_lbl: 'Location',
        wp_coords_lbl: 'Coordinates',
        wp_day_0: 'Sun', wp_day_1: 'Mon', wp_day_2: 'Tue', wp_day_3: 'Wed',
        wp_day_4: 'Thu', wp_day_5: 'Fri', wp_day_6: 'Sat'
    };

    const SUPPORTED_LANGS_FALLBACK = [
        { code: 'auto', label: 'Auto (Hecos System)' },
        { code: 'en', label: 'English' },
        { code: 'it', label: 'Italiano' },
        { code: 'es', label: 'Español' },
        { code: 'fr', label: 'Français' },
        { code: 'de', label: 'Deutsch' },
        { code: 'pt', label: 'Português' },
        { code: 'ru', label: 'Русский' },
        { code: 'ar', label: 'العربية' },
        { code: 'zh', label: '中文 (简体)' },
        { code: 'ja', label: '日本語' },
        { code: 'ko', label: '한국어' },
        { code: 'hi', label: 'हिन्दी' },
        { code: 'th', label: 'ไทย' },
        { code: 'vi', label: 'Tiếng Việt' },
        { code: 'id', label: 'Bahasa Indonesia' }
    ];

    const WMO_ICONS = {
        0:'☀️', 1:'🌤️', 2:'⛅', 3:'☁️',
        45:'🌫️', 48:'🌫️',
        51:'🌦️', 53:'🌧️', 55:'🌧️',
        61:'🌧️', 63:'🌧️', 65:'🌧️',
        71:'❄️', 73:'❄️', 75:'❄️', 77:'❄️',
        80:'🌦️', 81:'🌧️', 82:'⛈️',
        85:'🌨️', 86:'🌨️',
        95:'⛈️', 96:'⛈️', 99:'⛈️'
    };

    const _packCache = Object.create(null);
    let _langPref = 'auto';
    let _resolvedLang = ((document.documentElement.lang || window.HecosLang || 'en').slice(0, 2) || 'en').toLowerCase();
    let _pack = Object.assign({}, DEFAULT_PACK);
    let _languagesList = SUPPORTED_LANGS_FALLBACK.slice();
    let _cfgUnits = 'celsius';
    let _cfgDays = 10;

    let _currentCity = '';
    let _weatherData = null;
    let _selectedIdx = 0;
    let _viewMode = 'live';
    let _pinnedHourEl = null;
    let _pinnedLoc = false;
    let _baseBottomH = 0;

    function tr(key, fallback) {
        if (_pack && Object.prototype.hasOwnProperty.call(_pack, key) && _pack[key]) {
            return String(_pack[key]);
        }
        if (_langPref === 'auto' && typeof window.t === 'function') {
            const v = window.t(key);
            if (v && v !== key) return v;
        }
        return fallback !== undefined ? String(fallback) : String(DEFAULT_PACK[key] || key);
    }

    function esc(s) {
        return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function getIcon(code) { return WMO_ICONS[code] || '🌡️'; }
    function getDesc(code) { return tr(`wp_wmo_${code}`, `WMO ${code}`); }

    function degToDir(deg) {
        if (deg === null || deg === undefined) return '';
        const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
        return dirs[Math.round(deg / 45) % 8];
    }

    function fmtDayNumMonth(dateStr) {
        const p = String(dateStr || '').split('-');
        return p.length === 3 ? `${p[2]}/${p[1]}` : dateStr;
    }

    function fmtLongDate(dateStr) {
        try {
            const d = new Date(dateStr + 'T12:00:00');
            return d.toLocaleDateString(_pack.intl_locale || 'en-US', { weekday: 'long', day: 'numeric', month: 'long' });
        } catch (_) {
            return dateStr;
        }
    }

    function getDayTopLabel(dateStr, idx) {
        if (idx === 0) return tr('wp_today');
        if (idx === 1) return tr('wp_tmrw');
        const d = new Date(dateStr + 'T12:00:00');
        return tr(`wp_day_${d.getDay()}`, '');
    }

    function applyPackToDom() {
        const root = document.getElementById('wp-root');
        if (root) root.setAttribute('dir', _pack.dir === 'rtl' ? 'rtl' : 'ltr');

        document.querySelectorAll('[data-wp-i18n]').forEach((el) => {
            const key = el.getAttribute('data-wp-i18n');
            if (key) el.textContent = tr(key, el.textContent);
        });
        document.querySelectorAll('[data-wp-i18n-title]').forEach((el) => {
            const key = el.getAttribute('data-wp-i18n-title');
            if (key) el.setAttribute('title', tr(key, el.getAttribute('title') || ''));
        });
        const inp = document.getElementById('wp-city-input');
        if (inp) inp.placeholder = tr('wp_search_ph');

        const langSel = document.getElementById('wp-set-lang');
        if (langSel) {
            const autoOpt = langSel.querySelector('option[value="auto"]');
            if (autoOpt) autoOpt.textContent = tr('wp_lang_auto');
        }
        if (_weatherData) {
            renderHeader();
            renderForecastCards();
        }
    }

    async function loadLanguagePack(prefCode) {
        const req = (prefCode || 'auto').trim().toLowerCase();
        _langPref = req;
        const sysLang = ((document.documentElement.lang || window.HecosLang || 'en').slice(0, 2) || 'en').toLowerCase();
        const target = (req === 'auto') ? sysLang : req;

        if (_packCache[target]) {
            _resolvedLang = target;
            _pack = Object.assign({}, DEFAULT_PACK, _packCache[target]);
            applyPackToDom();
            return;
        }
        try {
            const resp = await fetch(`${LOCALE_API}?lang=${encodeURIComponent(req)}`, {
                credentials: 'same-origin',
                cache: 'no-store'
            });
            const data = await resp.json();
            if (data && data.ok && data.translations) {
                if (Array.isArray(data.languages) && data.languages.length) {
                    _languagesList = data.languages;
                    populateLangSelect();
                }
                _resolvedLang = data.lang || target;
                _packCache[_resolvedLang] = data.translations;
                _pack = Object.assign({}, DEFAULT_PACK, data.translations);
                applyPackToDom();
                return;
            }
        } catch (_) {}
        _pack = Object.assign({}, DEFAULT_PACK);
        applyPackToDom();
    }

    function populateLangSelect() {
        const sel = document.getElementById('wp-set-lang');
        if (!sel) return;
        const cur = _langPref;
        sel.innerHTML = '';
        _languagesList.forEach((item) => {
            const opt = document.createElement('option');
            opt.value = item.code;
            opt.textContent = item.code === 'auto' ? tr('wp_lang_auto', item.label) : item.label;
            sel.appendChild(opt);
        });
        sel.value = [...sel.options].some(o => o.value === cur) ? cur : 'auto';
    }

    function syncSettingsControls() {
        const sel = document.getElementById('wp-set-lang');
        if (sel && [...sel.options].some(o => o.value === _langPref)) {
            sel.value = _langPref;
        }
        document.querySelectorAll('.wp-seg-btn[data-units]').forEach((b) => {
            b.classList.toggle('active', b.dataset.units === _cfgUnits);
        });
        document.querySelectorAll('.wp-seg-btn[data-days]').forEach((b) => {
            b.classList.toggle('active', Number(b.dataset.days) === Number(_cfgDays));
        });
    }

    async function savePluginConfigPatch(patch, refreshAfter = false) {
        try {
            const resp = await fetch(CONFIG_API, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ weather_pro: patch })
            });
            const data = await resp.json();
            if (data && data.ok && refreshAfter) {
                await fetchWeather(_currentCity, true);
            }
        } catch (_) {}
    }

    async function loadInitialConfig() {
        let localLang = '';
        try { localLang = localStorage.getItem(LANG_KEY) || ''; } catch (_) {}
        try {
            const resp = await fetch(CONFIG_API, { credentials: 'same-origin', cache: 'no-store' });
            const data = await resp.json();
            const wp = (data && (data.weather_pro || data.config)) || {};
            _cfgUnits = wp.units === 'fahrenheit' ? 'fahrenheit' : 'celsius';
            _cfgDays = Number(wp.forecast_days) || 10;
            const serverLang = (wp.widget_language || 'auto').trim().toLowerCase();
            _langPref = localLang || serverLang || 'auto';
        } catch (_) {
            _langPref = localLang || 'auto';
        }
        populateLangSelect();
        syncSettingsControls();
        await loadLanguagePack(_langPref);
    }

    function setLoading(on) {
        const root = document.getElementById('wp-root');
        const inRoom = Boolean(root && root.classList.contains('wp-in-room'));
        document.getElementById('wp-loading').style.display = on ? (inRoom ? 'flex' : 'block') : 'none';
        document.getElementById('wp-content').style.display = on ? 'none' : (inRoom ? 'flex' : 'block');
        document.getElementById('wp-error').style.display = 'none';
        if (!on) requestAnimationFrame(() => applySavedSplit());
    }

    function setError(msg) {
        const root = document.getElementById('wp-root');
        const inRoom = Boolean(root && root.classList.contains('wp-in-room'));
        if (_weatherData) {
            const t = document.getElementById('wp-toast-err');
            if (t) {
                t.textContent = `⚠️ ${msg}`;
                t.style.display = 'block';
                setTimeout(() => { t.style.display = 'none'; }, 5000);
            }
            return;
        }
        document.getElementById('wp-loading').style.display = 'none';
        document.getElementById('wp-content').style.display = 'none';
        document.getElementById('wp-error').style.display = inRoom ? 'flex' : 'block';
        document.getElementById('wp-error-msg').textContent = msg;
    }

    function buildDayDetails(i) {
        const daily = (_weatherData && _weatherData.daily) || {};
        const dates = daily.time || [];
        if (i < 0 || i >= dates.length) return null;
        return {
            date: dates[i],
            longDate: fmtLongDate(dates[i]),
            code: (daily.weather_code || [])[i],
            tmax: (daily.temperature_2m_max || [])[i],
            tmin: (daily.temperature_2m_min || [])[i],
            amax: (daily.apparent_temperature_max || [])[i],
            amin: (daily.apparent_temperature_min || [])[i],
            rainProb: (daily.precipitation_probability_max || [])[i] ?? 0,
            rainMm: (daily.precipitation_sum || [])[i] ?? 0,
            windMax: (daily.wind_speed_10m_max || [])[i] ?? '—',
            gustMax: (daily.wind_gusts_10m_max || [])[i] ?? '—',
            windDir: degToDir((daily.wind_direction_10m_dominant || [])[i]),
            uvMax: (daily.uv_index_max || [])[i] ?? '—',
            sunrise: String((daily.sunrise || [''])[i] || '').slice(-5),
            sunset: String((daily.sunset || [''])[i] || '').slice(-5)
        };
    }

    function ensureTooltipPortal() {
        let tip = document.getElementById('wp-floating-tooltip');
        if (!tip) {
            tip = document.createElement('div');
            tip.id = 'wp-floating-tooltip';
            tip.className = 'wp-tooltip';
            document.body.appendChild(tip);
        }
        return tip;
    }

    function hideTooltip() {
        const tip = document.getElementById('wp-floating-tooltip');
        if (tip) tip.style.display = 'none';
    }

    function clearPinnedHour() {
        if (_pinnedHourEl) {
            _pinnedHourEl.classList.remove('is-hour-active');
            _pinnedHourEl = null;
        }
    }

    function clearPinnedLocation() {
        _pinnedLoc = false;
        const wrap = document.getElementById('wp-location-wrap');
        if (wrap) wrap.classList.remove('is-loc-active');
    }

    function showLocationTooltip(anchorEl) {
        const tip = ensureTooltipPortal();
        if (!tip || !_weatherData) return;
        const locName = _weatherData.location || '—';
        const detail = _weatherData.resolved_detail || '';
        const coords = _weatherData.coords;
        const coordStr = (coords && coords.lat != null && coords.lon != null)
            ? `${Number(coords.lat).toFixed(4)}, ${Number(coords.lon).toFixed(4)}`
            : '';
        const upd = _weatherData.fetched_time || '';
        tip.innerHTML = `
            <div class="wp-tip-head">📍 ${esc(tr('wp_location_lbl', 'Location'))}</div>
            <div style="font-weight:700; color:#f8fafc; margin-bottom:${detail && detail !== locName ? '3px' : '5px'};">${esc(locName)}</div>
            ${detail && detail !== locName ? `<div style="color:#cbd5e1; font-size:10.5px; line-height:1.4; margin-bottom:5px;">${esc(detail)}</div>` : ''}
            ${coordStr ? `<div class="wp-tip-row"><span class="wp-tip-lbl">${esc(tr('wp_coords_lbl', 'Coordinates'))}</span><span class="wp-tip-val">${esc(coordStr)}</span></div>` : ''}
            ${upd ? `<div class="wp-tip-row"><span class="wp-tip-lbl">${esc(tr('wp_updated', 'Upd.'))}</span><span class="wp-tip-val">${esc(upd)}</span></div>` : ''}
        `;
        positionTooltip(tip, anchorEl);
    }

    function positionTooltip(tip, anchorEl) {
        tip.style.display = 'block';
        const rect = anchorEl.getBoundingClientRect();
        const tipW = tip.offsetWidth || 210;
        const tipH = tip.offsetHeight || 110;
        let left = rect.left + (rect.width / 2) - (tipW / 2);
        left = Math.max(8, Math.min(window.innerWidth - tipW - 8, left));
        let top = rect.top - tipH - 8;
        if (top < 8) top = rect.bottom + 8;
        tip.style.left = `${Math.round(left)}px`;
        tip.style.top = `${Math.round(top)}px`;
    }

    function showHourTooltip(pillEl, s, tempUnit, windUnit) {
        const tip = ensureTooltipPortal();
        if (!s || !tip) return;
        const tempStr = (s.temp != null) ? `${s.temp}${tempUnit}` : '—';
        const feelsStr = (s.apparent != null) ? `${s.apparent}${tempUnit}` : '—';
        const humStr = (s.humidity != null) ? `${s.humidity}%` : '—';
        const windStr = (s.wind != null) ? `${s.wind} ${windUnit || 'km/h'}` : '—';
        tip.innerHTML = `
            <div class="wp-tip-head">${getIcon(s.code)} ${esc(fmtLongDate(s.dateStr))} · ${esc(s.hour)}</div>
            <div class="wp-tip-row"><span class="wp-tip-lbl">${esc(getDesc(s.code))}</span><span class="wp-tip-val">${esc(tempStr)}</span></div>
            <div class="wp-tip-row"><span class="wp-tip-lbl">${esc(tr('wp_feels'))}</span><span class="wp-tip-val">${esc(feelsStr)}</span></div>
            <div class="wp-tip-row"><span class="wp-tip-lbl">${esc(tr('wp_rain'))}</span><span class="wp-tip-val">${s.rainP}% (${s.rainMm} mm)</span></div>
            <div class="wp-tip-row"><span class="wp-tip-lbl">${esc(tr('wp_humidity'))}</span><span class="wp-tip-val">${esc(humStr)}</span></div>
            <div class="wp-tip-row"><span class="wp-tip-lbl">${esc(tr('wp_wind'))}</span><span class="wp-tip-val">${esc(windStr)}</span></div>
        `;
        positionTooltip(tip, pillEl);
    }

    function showSunTooltip(el, kind, timeStr) {
        const tip = ensureTooltipPortal();
        if (!tip) return;
        const isRise = kind === 'sunrise';
        tip.innerHTML = `
            <div class="wp-tip-head">${isRise ? '🌅' : '🌇'} ${esc(isRise ? tr('wp_sunrise') : tr('wp_sunset'))}</div>
            <div class="wp-tip-row"><span class="wp-tip-lbl">${esc(isRise ? tr('wp_sunrise_hint') : tr('wp_sunset_hint'))}</span><span class="wp-tip-val">${esc(timeStr || '—')}</span></div>
        `;
        positionTooltip(tip, el);
    }

    function showTooltip(cardEl, idx) {
        const d = buildDayDetails(idx);
        const tip = ensureTooltipPortal();
        if (!d || !tip) return;
        const windUnit = (_weatherData && _weatherData.current_units && _weatherData.current_units.wind_speed_10m) || 'km/h';
        tip.innerHTML = `
            <div class="wp-tip-head">${getIcon(d.code)} ${esc(d.longDate)}</div>
            <div class="wp-tip-row"><span class="wp-tip-lbl">${esc(getDesc(d.code))}</span><span class="wp-tip-val">${d.tmin}° / ${d.tmax}°</span></div>
            <div class="wp-tip-row"><span class="wp-tip-lbl">${esc(tr('wp_feels'))}</span><span class="wp-tip-val">${d.amin}° – ${d.amax}°</span></div>
            <div class="wp-tip-row"><span class="wp-tip-lbl">${esc(tr('wp_rain'))}</span><span class="wp-tip-val">${d.rainProb}% (${d.rainMm} mm)</span></div>
            <div class="wp-tip-row"><span class="wp-tip-lbl">${esc(tr('wp_wind'))} / ${esc(tr('wp_gusts'))}</span><span class="wp-tip-val">${d.windMax} ${esc(windUnit)} ${d.windDir} (${esc(tr('wp_max'))} ${d.gustMax})</span></div>
            <div class="wp-tip-row"><span class="wp-tip-lbl">${esc(tr('wp_uv'))}</span><span class="wp-tip-val">${d.uvMax}</span></div>
            <div class="wp-tip-row"><span class="wp-tip-lbl">${esc(tr('wp_sun'))}</span><span class="wp-tip-val">🌅 ${d.sunrise} · 🌇 ${d.sunset}</span></div>
            <div style="margin-top:4px; font-size:9.5px; color:#9ec2ff; text-align:center;">${esc(tr('wp_click_hint'))}</div>
        `;
        positionTooltip(tip, cardEl);
    }

    function renderSunSpan(sunSpan, dInfo) {
        if (!sunSpan || !dInfo) return;
        const riseT = esc(dInfo.sunrise || '—');
        const setT = esc(dInfo.sunset || '—');
        sunSpan.innerHTML = `
            <span class="wp-sun-item" data-sun="sunrise" data-time="${riseT}" tabindex="0" aria-label="${esc(tr('wp_sunrise'))}: ${riseT}">🌅 ${riseT}</span>
            <span class="wp-sun-sep">·</span>
            <span class="wp-sun-item" data-sun="sunset" data-time="${setT}" tabindex="0" aria-label="${esc(tr('wp_sunset'))}: ${setT}">🌇 ${setT}</span>
        `;
        sunSpan.querySelectorAll('.wp-sun-item').forEach((el) => {
            const kind = el.dataset.sun;
            const val = el.dataset.time;
            el.addEventListener('mouseenter', () => showSunTooltip(el, kind, val));
            el.addEventListener('mouseleave', hideTooltip);
            el.addEventListener('focus', () => showSunTooltip(el, kind, val));
            el.addEventListener('blur', hideTooltip);
        });
    }

    function renderHourlyForDate(dateStr, tempUnit, windUnit) {
        const h = (_weatherData && _weatherData.hourly) || {};
        const times = h.time || [];
        const wrap = document.getElementById('wp-hourly-wrap');
        const strip = document.getElementById('wp-hourly-strip');
        if (!wrap || !strip || !times.length || !dateStr) {
            if (wrap) wrap.style.display = 'none';
            return;
        }
        const slots = [];
        for (let idx = 0; idx < times.length; idx++) {
            const tStr = String(times[idx] || '');
            if (!tStr.startsWith(dateStr)) continue;
            const hh = parseInt(tStr.slice(11, 13), 10);
            if ([0, 3, 6, 9, 12, 15, 18, 21].includes(hh)) {
                slots.push({
                    dateStr,
                    hour: `${String(hh).padStart(2, '0')}:00`,
                    temp: (h.temperature_2m || [])[idx],
                    apparent: (h.apparent_temperature || [])[idx],
                    code: (h.weather_code || [])[idx],
                    rainP: (h.precipitation_probability || [])[idx] ?? 0,
                    rainMm: (h.precipitation || [])[idx] ?? 0,
                    humidity: (h.relative_humidity_2m || [])[idx],
                    wind: (h.wind_speed_10m || [])[idx]
                });
            }
        }
        if (!slots.length) {
            wrap.style.display = 'none';
            return;
        }
        clearPinnedHour();
        strip.innerHTML = '';
        slots.forEach((s) => {
            const pill = document.createElement('div');
            pill.className = 'wp-hour-pill';
            pill.tabIndex = 0;
            pill.setAttribute('role', 'button');
            pill.setAttribute('aria-label', `${s.hour} ${getDesc(s.code)} ${Math.round(s.temp ?? 0)}${tempUnit}`);
            pill.innerHTML = `
                <div class="wp-hour-t">${s.hour}</div>
                <div class="wp-hour-ic">${getIcon(s.code)}</div>
                <div class="wp-hour-v">${Math.round(s.temp ?? 0)}${tempUnit}</div>
                <div class="wp-hour-r">${s.rainP > 0 ? `💧${s.rainP}%` : '&nbsp;'}</div>
            `;
            pill.addEventListener('mouseenter', () => showHourTooltip(pill, s, tempUnit, windUnit));
            pill.addEventListener('mouseleave', () => {
                if (_pinnedHourEl !== pill) hideTooltip();
            });
            pill.addEventListener('focus', () => showHourTooltip(pill, s, tempUnit, windUnit));
            pill.addEventListener('blur', () => {
                if (_pinnedHourEl === pill) _pinnedHourEl = null;
                pill.classList.remove('is-hour-active');
                hideTooltip();
            });
            pill.addEventListener('click', (e) => {
                e.stopPropagation();
                const alreadyPinned = (_pinnedHourEl === pill);
                clearPinnedHour();
                if (!alreadyPinned) {
                    _pinnedHourEl = pill;
                    pill.classList.add('is-hour-active');
                    showHourTooltip(pill, s, tempUnit, windUnit);
                } else {
                    hideTooltip();
                }
            });
            pill.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    pill.click();
                }
            });
            strip.appendChild(pill);
        });
        wrap.style.display = 'block';
    }

    function renderHeader() {
        if (!_weatherData) return;
        const c = _weatherData.current || {};
        const u = _weatherData.current_units || {};
        const tempUnit = u.temperature_2m || '°C';
        const windUnit = u.wind_speed_10m || 'km/h';

        document.getElementById('wp-location').textContent = _weatherData.location || '—';
        const detail = _weatherData.resolved_detail || '';
        const upd = _weatherData.fetched_time ? `${tr('wp_updated')} ${_weatherData.fetched_time}` : '';
        document.getElementById('wp-location-sub').textContent =
            detail && detail !== _weatherData.location ? `${detail}${upd ? ' · ' + upd : ''}` : upd;

        const dInfo = buildDayDetails(_selectedIdx);
        const backBtn = document.getElementById('wp-back-today-btn');
        const banner = document.getElementById('wp-day-banner');
        const grid = document.getElementById('wp-meta-grid');
        const sunSpan = document.getElementById('wp-hourly-sun');
        document.getElementById('wp-hourly-title').textContent = tr('wp_hourly');
        document.getElementById('wp-back-lbl').textContent = tr('wp_back_live');

        if (_viewMode === 'live' && _selectedIdx === 0) {
            backBtn.style.display = 'none';
            banner.textContent = `${tr('wp_live_badge')}${dInfo ? ' · ' + fmtDayNumMonth(dInfo.date) : ''}`;
            document.getElementById('wp-icon-main').textContent = getIcon(c.weather_code);
            document.getElementById('wp-temp').textContent = `${c.temperature_2m ?? '—'}${tempUnit}`;
            document.getElementById('wp-condition').textContent = getDesc(c.weather_code);
            const rangeStr = dInfo ? ` · ${tr('wp_min')} ${dInfo.tmin}° / ${tr('wp_max')} ${dInfo.tmax}°` : '';
            document.getElementById('wp-feels').textContent =
                `${tr('wp_feels')} ${c.apparent_temperature ?? '—'}${tempUnit}${rangeStr}`;

            const wdir = degToDir(c.wind_direction_10m);
            grid.innerHTML = `
                <div class="wp-meta-chip" title="${esc(tr('wp_humidity'))}"><i class="fas fa-tint"></i> ${c.relative_humidity_2m ?? '—'}%</div>
                <div class="wp-meta-chip" title="${esc(tr('wp_wind'))} / ${esc(tr('wp_gusts'))}"><i class="fas fa-wind"></i> ${c.wind_speed_10m ?? '—'} ${wdir} (${c.wind_gusts_10m ?? '—'})</div>
                <div class="wp-meta-chip" title="${esc(tr('wp_rain'))}"><i class="fas fa-umbrella"></i> ${dInfo ? dInfo.rainProb : 0}% (${c.precipitation ?? 0}mm)</div>
                <div class="wp-meta-chip" title="${esc(tr('wp_clouds'))}"><i class="fas fa-cloud"></i> ${c.cloud_cover ?? '—'}%</div>
                <div class="wp-meta-chip" title="${esc(tr('wp_pressure'))}"><i class="fas fa-gauge-high"></i> ${Math.round(c.surface_pressure ?? 0)} hPa</div>
                <div class="wp-meta-chip" title="${esc(tr('wp_uv'))}"><i class="fas fa-sun"></i> UV ${dInfo ? dInfo.uvMax : '—'}</div>
            `;
            if (dInfo) renderSunSpan(sunSpan, dInfo);
            if (dInfo) renderHourlyForDate(dInfo.date, tempUnit, windUnit);
        } else if (dInfo) {
            backBtn.style.display = 'inline-flex';
            banner.textContent = `${dInfo.longDate.toUpperCase()}`;
            document.getElementById('wp-icon-main').textContent = getIcon(dInfo.code);
            document.getElementById('wp-temp').textContent = `${dInfo.tmax ?? '—'}° / ${dInfo.tmin ?? '—'}°`;
            document.getElementById('wp-condition').textContent = getDesc(dInfo.code);
            document.getElementById('wp-feels').textContent =
                `${tr('wp_feels')}: ${dInfo.amin ?? '—'}${tempUnit} – ${dInfo.amax ?? '—'}${tempUnit}`;

            grid.innerHTML = `
                <div class="wp-meta-chip" title="${esc(tr('wp_rain'))}"><i class="fas fa-umbrella"></i> ${dInfo.rainProb}% (${dInfo.rainMm}mm)</div>
                <div class="wp-meta-chip" title="${esc(tr('wp_wind'))} / ${esc(tr('wp_gusts'))}"><i class="fas fa-wind"></i> ${dInfo.windMax} ${dInfo.windDir} (${dInfo.gustMax})</div>
                <div class="wp-meta-chip" title="${esc(tr('wp_uv'))}"><i class="fas fa-sun"></i> UV ${dInfo.uvMax}</div>
                <div class="wp-meta-chip" title="${esc(tr('wp_sunrise'))}: ${dInfo.sunrise}"><i class="fas fa-arrow-up"></i> 🌅 ${dInfo.sunrise}</div>
                <div class="wp-meta-chip" title="${esc(tr('wp_sunset'))}: ${dInfo.sunset}"><i class="fas fa-arrow-down"></i> 🌇 ${dInfo.sunset}</div>
                <div class="wp-meta-chip" title="${esc(tr('wp_wind'))}"><i class="fas fa-compass"></i> ${windUnit}</div>
            `;
            renderSunSpan(sunSpan, dInfo);
            renderHourlyForDate(dInfo.date, tempUnit, windUnit);
        }
    }

    function renderForecastCards() {
        const fEl = document.getElementById('wp-forecast');
        if (!fEl || !_weatherData) return;
        const dates = (_weatherData.daily && _weatherData.daily.time) || [];
        fEl.innerHTML = '';

        dates.forEach((dateStr, i) => {
            const d = buildDayDetails(i);
            const card = document.createElement('div');
            card.className = 'wp-day'
                + (i === 0 ? ' is-today' : '')
                + (i === _selectedIdx ? ' is-selected' : '');
            card.tabIndex = 0;
            card.innerHTML = `
                <div class="wp-day-name">${esc(getDayTopLabel(dateStr, i))}</div>
                <div class="wp-day-date">${fmtDayNumMonth(dateStr)}</div>
                <div class="wp-day-icon">${getIcon(d.code)}</div>
                <div class="wp-day-max">${d.tmax ?? '—'}°</div>
                <div class="wp-day-min">${d.tmin ?? '—'}°</div>
                <div class="wp-day-rain">${d.rainProb > 0 ? `💧${d.rainProb}%` : ''}</div>
            `;
            card.addEventListener('click', () => {
                _selectedIdx = i;
                _viewMode = (i === 0 && _viewMode === 'day') ? 'live' : 'day';
                renderHeader();
                renderForecastCards();
            });
            card.addEventListener('mouseenter', () => showTooltip(card, i));
            card.addEventListener('mouseleave', hideTooltip);
            card.addEventListener('focus', () => showTooltip(card, i));
            card.addEventListener('blur', hideTooltip);
            card.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    card.click();
                }
            });
            fEl.appendChild(card);
        });
    }

    function render(data) {
        if (!data || data.error) {
            setError((data && data.error) || tr('wp_error_default'));
            return;
        }
        _weatherData = data;
        if (_selectedIdx >= ((data.daily && data.daily.time) || []).length) {
            _selectedIdx = 0;
            _viewMode = 'live';
        }
        const resetBtn = document.getElementById('wp-reset-loc-btn');
        if (resetBtn) resetBtn.style.display = _currentCity ? 'inline-flex' : 'none';

        renderHeader();
        renderForecastCards();
        setLoading(false);
    }

    async function fetchWeather(city = '', forceRefresh = false) {
        const btn = document.getElementById('wp-refresh-btn');
        if (btn) btn.classList.add('spinning');
        try {
            const params = new URLSearchParams();
            if (city) params.set('city', city);
            if (forceRefresh) params.set('refresh', '1');
            params.set('_t', String(Date.now()));
            const resp = await fetch(`${DATA_API}?${params.toString()}`, {
                credentials: 'same-origin',
                cache: 'no-store'
            });
            const data = await resp.json();
            render(data);
        } catch (_) {
            setError(tr('wp_network_err'));
        } finally {
            if (btn) btn.classList.remove('spinning');
        }
    }

    // ── Settings Gear Drawer ──────────────────────────────────────────────────
    function toggleSettings(force) {
        const panel = document.getElementById('wp-settings-panel');
        const btn = document.getElementById('wp-gear-btn');
        if (!panel) return;
        const nextOpen = (typeof force === 'boolean') ? force : (panel.style.display === 'none' || !panel.style.display);
        panel.style.display = nextOpen ? 'block' : 'none';
        if (btn) {
            btn.classList.toggle('is-active', nextOpen);
            btn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
        }
        if (nextOpen) {
            syncSettingsControls();
            hideTooltip();
        }
    }

    // ── Resizable Splitter between Blue Header & Bottom Cards ────────────────
    function _syncHeaderCompact() {
        const hdr = document.getElementById('wp-header');
        if (!hdr) return;
        hdr.classList.toggle('is-header-compact', hdr.clientHeight > 0 && hdr.clientHeight < 225);
    }

    function _setSplitState(bottomPx, scale) {
        const root = document.getElementById('wp-root');
        const bottom = document.getElementById('wp-bottom-pane');
        if (!root || !bottom) return;
        const clScale = Math.max(0.92, Math.min(1.78, scale));
        root.style.setProperty('--wp-scale', clScale.toFixed(3));
        bottom.style.height = (bottomPx && bottomPx > 0) ? `${Math.round(bottomPx)}px` : '';
        requestAnimationFrame(_syncHeaderCompact);
    }

    function applySavedSplit() {
        const root = document.getElementById('wp-root');
        const content = document.getElementById('wp-content');
        const bottom = document.getElementById('wp-bottom-pane');
        if (!root || !content || !bottom || content.style.display === 'none') return;

        const inRoom = root.classList.contains('wp-in-room');
        let saved = null;
        try {
            const raw = localStorage.getItem(SPLIT_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') saved = parsed;
            }
        } catch (_) {}

        if (!inRoom) {
            const s = (saved && typeof saved.scale === 'number') ? saved.scale : 1;
            _setSplitState(0, s);
            return;
        }
        if (!saved || typeof saved.ratio !== 'number') {
            _setSplitState(0, 1);
            _baseBottomH = bottom.scrollHeight || bottom.offsetHeight || 220;
            return;
        }
        const totalH = content.clientHeight;
        if (totalH < 260) return;
        if (!_baseBottomH) {
            bottom.style.height = '';
            root.style.setProperty('--wp-scale', '1');
            _baseBottomH = bottom.offsetHeight || 220;
        }
        const minBottom = Math.min(165, Math.max(130, Math.round(totalH * 0.25)));
        const maxBottom = Math.max(minBottom + 30, totalH - 148);
        const targetBottom = Math.max(minBottom, Math.min(maxBottom, totalH * saved.ratio));
        const scale = targetBottom / Math.max(185, _baseBottomH || 220);
        _setSplitState(targetBottom, scale);
    }

    function resetLayoutSplit() {
        try { localStorage.removeItem(SPLIT_KEY); } catch (_) {}
        _baseBottomH = 0;
        _setSplitState(0, 1);
    }

    function initSplitter() {
        const bar = document.getElementById('wp-split-bar');
        const root = document.getElementById('wp-root');
        const content = document.getElementById('wp-content');
        const bottom = document.getElementById('wp-bottom-pane');
        if (!bar || !root || !content || !bottom) return;

        let drag = null;
        bar.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            hideTooltip();
            const inRoom = root.classList.contains('wp-in-room');
            if (!_baseBottomH) {
                const prevH = bottom.style.height;
                bottom.style.height = '';
                root.style.setProperty('--wp-scale', '1');
                _baseBottomH = bottom.offsetHeight || 220;
                if (prevH) bottom.style.height = prevH;
            }
            const curScale = parseFloat(getComputedStyle(root).getPropertyValue('--wp-scale')) || 1;
            drag = {
                id: e.pointerId,
                startY: e.clientY,
                startBottomH: bottom.offsetHeight || _baseBottomH,
                startScale: curScale,
                inRoom
            };
            bar.classList.add('is-dragging');
            try { bar.setPointerCapture(e.pointerId); } catch (_) {}
        });

        bar.addEventListener('pointermove', (e) => {
            if (!drag) return;
            const dy = drag.startY - e.clientY;
            if (drag.inRoom) {
                const totalH = content.clientHeight || 500;
                const minB = Math.min(165, Math.max(130, Math.round(totalH * 0.24)));
                const maxB = Math.max(minB + 30, totalH - 148);
                const nextB = Math.max(minB, Math.min(maxB, drag.startBottomH + dy));
                const nextScale = nextB / Math.max(185, _baseBottomH || 220);
                _setSplitState(nextB, nextScale);
            } else {
                const nextScale = Math.max(0.92, Math.min(1.65, drag.startScale + (dy / 160)));
                _setSplitState(0, nextScale);
            }
        });

        const finishDrag = () => {
            if (!drag) return;
            try { bar.releasePointerCapture(drag.id); } catch (_) {}
            bar.classList.remove('is-dragging');
            const totalH = content.clientHeight || 1;
            const scaleVal = parseFloat(root.style.getPropertyValue('--wp-scale')) || 1;
            const ratioVal = drag.inRoom ? Math.max(0.2, Math.min(0.75, (bottom.offsetHeight || 220) / totalH)) : null;
            drag = null;
            try {
                const prev = JSON.parse(localStorage.getItem(SPLIT_KEY) || '{}') || {};
                if (ratioVal !== null) prev.ratio = Number(ratioVal.toFixed(4));
                prev.scale = Number(scaleVal.toFixed(3));
                localStorage.setItem(SPLIT_KEY, JSON.stringify(prev));
            } catch (_) {}
        };

        bar.addEventListener('pointerup', finishDrag);
        bar.addEventListener('pointercancel', finishDrag);
        bar.addEventListener('dblclick', resetLayoutSplit);

        if (typeof ResizeObserver !== 'undefined') {
            new ResizeObserver(() => {
                if (!drag) applySavedSplit();
            }).observe(content);
        } else {
            window.addEventListener('resize', applySavedSplit);
        }
    }

    // ── Event Wiring & Global Hooks ──────────────────────────────────────────
    window.wpRefresh = () => fetchWeather(_currentCity, true);
    window.wpBackToLive = () => {
        _selectedIdx = 0;
        _viewMode = 'live';
        renderHeader();
        renderForecastCards();
    };
    window.wpSearch = () => {
        const v = (document.getElementById('wp-city-input')?.value || '').trim();
        _currentCity = v;
        _selectedIdx = 0;
        _viewMode = 'live';
        fetchWeather(v, true);
    };
    window.wpClearSearch = () => {
        _currentCity = '';
        const inp = document.getElementById('wp-city-input');
        if (inp) inp.value = '';
        _selectedIdx = 0;
        _viewMode = 'live';
        fetchWeather('', true);
    };
    window.wpScrollForecast = (dir) => {
        const fEl = document.getElementById('wp-forecast');
        if (fEl) fEl.scrollBy({ left: dir * 185, behavior: 'smooth' });
    };
    window.wpToggleSettings = toggleSettings;
    window.wpResetLayout = () => {
        resetLayoutSplit();
        toggleSettings(false);
    };
    window.wpOpenFullConfig = () => {
        toggleSettings(false);
        if (typeof window.hecosOpenConfig === 'function') {
            window.hecosOpenConfig('#weather_pro');
        } else if (window.parent && typeof window.parent.hecosOpenConfig === 'function') {
            window.parent.hecosOpenConfig('#weather_pro');
        } else {
            window.open('/hecos/config/ui#weather_pro', '_blank', 'noopener');
        }
    };
    window.wpOnLangChange = async (code) => {
        const clean = (code || 'auto').trim().toLowerCase();
        try { localStorage.setItem(LANG_KEY, clean); } catch (_) {}
        await loadLanguagePack(clean);
        savePluginConfigPatch({ widget_language: clean }, false);
    };
    window.wpSetUnits = (units) => {
        const clean = units === 'fahrenheit' ? 'fahrenheit' : 'celsius';
        _cfgUnits = clean;
        syncSettingsControls();
        savePluginConfigPatch({ units: clean }, true);
    };
    window.wpSetDays = (days) => {
        const d = Math.max(7, Math.min(14, Number(days) || 10));
        _cfgDays = d;
        syncSettingsControls();
        savePluginConfigPatch({ forecast_days: d }, true);
    };

    const fRail = document.getElementById('wp-forecast');
    if (fRail) {
        fRail.addEventListener('wheel', (e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                e.preventDefault();
                fRail.scrollLeft += e.deltaY;
            }
        }, { passive: false });
    }

    const locWrap = document.getElementById('wp-location-wrap');
    if (locWrap) {
        locWrap.addEventListener('mouseenter', () => {
            if (_weatherData) showLocationTooltip(locWrap);
        });
        locWrap.addEventListener('mouseleave', () => {
            if (!_pinnedLoc) hideTooltip();
        });
        locWrap.addEventListener('focus', () => {
            if (_weatherData) showLocationTooltip(locWrap);
        });
        locWrap.addEventListener('blur', () => {
            clearPinnedLocation();
            hideTooltip();
        });
        locWrap.addEventListener('click', (e) => {
            e.stopPropagation();
            if (!_weatherData) return;
            const wasPinned = _pinnedLoc;
            clearPinnedHour();
            clearPinnedLocation();
            if (!wasPinned) {
                _pinnedLoc = true;
                locWrap.classList.add('is-loc-active');
                showLocationTooltip(locWrap);
            } else {
                hideTooltip();
            }
        });
        locWrap.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                locWrap.click();
            }
        });
    }

    document.addEventListener('click', (e) => {
        if (_pinnedHourEl && !_pinnedHourEl.contains(e.target)) {
            clearPinnedHour();
            hideTooltip();
        }
        if (_pinnedLoc && (!locWrap || !locWrap.contains(e.target))) {
            clearPinnedLocation();
            hideTooltip();
        }
        const panel = document.getElementById('wp-settings-panel');
        const gearBtn = document.getElementById('wp-gear-btn');
        if (panel && panel.style.display === 'block') {
            if (!panel.contains(e.target) && (!gearBtn || !gearBtn.contains(e.target))) {
                toggleSettings(false);
            }
        }
    });

    window.hecosGetAutoFitHeight = function () {
        const root = document.getElementById('wp-root');
        const bottom = document.getElementById('wp-bottom-pane');
        if (!root) return 0;
        const prevBottomH = bottom ? bottom.style.height : '';
        if (bottom) bottom.style.height = '';
        let probe = document.getElementById('wp-autofit-probe-style');
        if (!probe && document.head) {
            probe = document.createElement('style');
            probe.id = 'wp-autofit-probe-style';
            probe.textContent = [
                'html, body { height: auto !important; min-height: 0 !important; overflow: visible !important; }',
                '#main-wrapper, #main-wrapper #wp-root, #wp-root.wp-in-room { height: auto !important; min-height: 0 !important; }',
                '#wp-root.wp-in-room #wp-content, #wp-root.wp-in-room .wp-header { flex: 0 0 auto !important; height: auto !important; overflow: visible !important; }',
                '#wp-root .wp-bottom-pane { flex: 0 0 auto !important; height: auto !important; max-height: none !important; overflow: visible !important; }',
                '#wp-root .wp-forecast-shell { flex: 0 0 auto !important; height: auto !important; min-height: 0 !important; overflow: visible !important; }'
            ].join('\n');
            document.head.appendChild(probe);
        }
        try {
            void root.offsetHeight;
            return Math.ceil(root.getBoundingClientRect().height || root.scrollHeight || 0);
        } finally {
            if (bottom) bottom.style.height = prevBottomH;
            if (probe && probe.parentNode) probe.parentNode.removeChild(probe);
        }
    };

    window.weatherProWidget = {
        refresh: () => fetchWeather(_currentCity, true),
        setLanguage: (code) => window.wpOnLangChange(code)
    };

    initSplitter();
    if (window._wpPollTimer) clearInterval(window._wpPollTimer);
    window._wpPollTimer = setInterval(() => fetchWeather(_currentCity, false), 30 * 60 * 1000);

    Promise.all([loadInitialConfig(), fetchWeather('', false)]);
})();
