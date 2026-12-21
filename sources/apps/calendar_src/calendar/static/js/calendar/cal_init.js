/**
 * cal_init.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Hecos Calendar — FullCalendar Bootloader and Initial Fetch
 * ─────────────────────────────────────────────────────────────────────────────
 */

(function () {
    const s = window.hcal_state;

    async function init() {
        const el = document.getElementById('hecos-fullcalendar');
        if (!el || !window.FullCalendar) return;

        try {
            const resp = await fetch('/api/packages/calendar/config');
            const data = await resp.json();
            const calCfg = (data.extensions || {}).calendar || {};
            s.calCfg     = calCfg;
            
            s.localeStr  = calCfg.calendar_locale || 'en-US';
            s.countryStr = calCfg.calendar_country || 'IT';
            if (window.hcal._applyCardBackground) {
                window.hcal._applyCardBackground(calCfg.bg_color, calCfg.bg_image);
            }
            window.hcal._applyDayColors(calCfg.day_colors);

            // Populate locale / country dropdowns
            const locEl = document.getElementById('cal-set-locale');
            const cntEl = document.getElementById('cal-set-country');
            if (locEl && calCfg.calendar_locale && locEl.querySelector(`option[value="${calCfg.calendar_locale}"]`)) {
                locEl.value = calCfg.calendar_locale;
            }
            if (cntEl && calCfg.calendar_country && cntEl.querySelector(`option[value="${calCfg.calendar_country}"]`)) {
                cntEl.value = calCfg.calendar_country;
            }
            if (window.hcal.applyLocale) {
                window.hcal.applyLocale(s.localeStr);
            }

            // Ensure Aesthetic Pickers (loads Phase 2 scripts on demand if not ready yet)
            if (window.hcal.ensureAestheticPickers) {
                window.hcal.ensureAestheticPickers(calCfg);
            }

            s.syncUrls = calCfg.calendar_sync_urls || [];
            window.hcal._renderSyncList();

        } catch (e) { console.warn('Calendar config fetch error:', e); }

        // FullCalendar instance (with offline localized options)
        const fcLocOpts = window.hcal.getFcLocaleOptions
            ? window.hcal.getFcLocaleOptions(s.localeStr)
            : { locale: s.localeStr };

        s.calendar = new FullCalendar.Calendar(el, Object.assign({
            initialView : 'dayGridMonth',
            headerToolbar: { left: 'prev,next today', center: 'title', right: '' },
            height      : 'auto',
            eventSources: [
                {
                    events: function (fetchInfo, successCallback, failureCallback) {
                        fetch(`/api/ext/calendar/events?start=${encodeURIComponent(fetchInfo.startStr)}&end=${encodeURIComponent(fetchInfo.endStr)}&_=${Date.now()}`, { cache: 'no-store' })
                            .then(r => r.json())
                            .then(data => successCallback(data.ok ? data.events : []))
                            .catch(failureCallback);
                    }
                },
                {
                    events: function (fetchInfo, successCallback, failureCallback) {
                        const c = encodeURIComponent(s.countryStr || 'IT');
                        const l = encodeURIComponent(s.localeStr || 'en-US');
                        fetch(`/api/ext/calendar/holidays?start=${encodeURIComponent(fetchInfo.startStr)}&end=${encodeURIComponent(fetchInfo.endStr)}&country=${c}&lang=${l}&_=${Date.now()}`, { cache: 'no-store' })
                            .then(r => r.json())
                            .then(data => {
                                if (data && data.error) {
                                    console.error('Holidays Python Error:', data.error);
                                    const msg = document.getElementById('cal-form-msg');
                                    if (msg) msg.innerHTML = `<span style="color:#e74c3c;">Holiday Fetch Error: ${data.error}</span>`;
                                }
                                successCallback(Array.isArray(data) ? data : []);
                            })
                            .catch(failureCallback);
                    }
                }
            ],
            eventClick : function (info) { window.hcal._showPopup(info); },
            dateClick  : function (info) { window.hcal.openNewEventForm(info.dateStr + 'T09:00:00'); },
        }, fcLocOpts));
        s.calendar.render();
        // Recompute header contrast once FullCalendar mounts .fc-col-header-cell
        if (window.hcal._applyDayColors && s.dayColors && s.dayColors.length) {
            window.hcal._applyDayColors(s.dayColors);
        }

        // FullCalendar calculates column widths at render time. When the panel is
        // lazy-loaded, the container may have width=0 at the instant the first render()
        // runs (browser hasn't painted yet). Force several re-renders so at least one
        // catches the real layout dimensions.
        [50, 150, 400].forEach(ms => setTimeout(() => {
            if (s.calendar) s.calendar.render();
        }, ms));

        // Also watch for future tab activations (user switches away and back)
        const tabEl = document.getElementById('tab-calendar');
        if (tabEl) {
            const observer = new MutationObserver((mutations) => {
                mutations.forEach((mutation) => {
                    if (mutation.attributeName === 'class' && tabEl.classList.contains('active')) {
                        setTimeout(() => { if (s.calendar) s.calendar.render(); }, 50);
                    }
                });
            });
            observer.observe(tabEl, { attributes: true });
        }
    }

    // Bind public refresh function mapping to state
    window.hcal.refresh = () => { if (s.calendar) { s.calendar.refetchEvents(); s.calendar.render(); } };

    // Initialise on load — use a longer delay so the container has real dimensions
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => setTimeout(init, 50));
    } else {
        setTimeout(init, 50);
    }

    // Close popup on outside click
    document.addEventListener('click', function (e) {
        const popup = document.getElementById('cal-event-popup');
        if (popup && !popup.contains(e.target) && !e.target.closest('.fc-event')) {
            popup.style.display = 'none';
        }
    });

})();
