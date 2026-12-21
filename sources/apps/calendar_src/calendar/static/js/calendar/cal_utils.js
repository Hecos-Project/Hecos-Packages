/**
 * cal_utils.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Hecos Calendar — Pure helper functions and utilities
 * ─────────────────────────────────────────────────────────────────────────────
 */

(function () {
    const s = window.hcal_state;

    function _parseCssRgb(str) {
        if (!str || typeof str !== 'string') return null;
        const sVal = str.trim();
        if (sVal.startsWith('#')) {
            if (sVal.length === 4) {
                return {
                    r: parseInt(sVal[1] + sVal[1], 16),
                    g: parseInt(sVal[2] + sVal[2], 16),
                    b: parseInt(sVal[3] + sVal[3], 16),
                    a: 1
                };
            }
            if (sVal.length >= 7) {
                return {
                    r: parseInt(sVal.slice(1, 3), 16),
                    g: parseInt(sVal.slice(3, 5), 16),
                    b: parseInt(sVal.slice(5, 7), 16),
                    a: 1
                };
            }
        }
        const m = sVal.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)/i);
        if (m) {
            return {
                r: Math.min(255, Math.max(0, parseFloat(m[1]))),
                g: Math.min(255, Math.max(0, parseFloat(m[2]))),
                b: Math.min(255, Math.max(0, parseFloat(m[3]))),
                a: m[4] !== undefined ? Math.min(1, Math.max(0, parseFloat(m[4]))) : 1
            };
        }
        return null;
    }

    function _relativeLuminance(rgb) {
        const toLin = (c) => {
            const v = c / 255;
            return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
        };
        return 0.2126 * toLin(rgb.r) + 0.7152 * toLin(rgb.g) + 0.0722 * toLin(rgb.b);
    }

    function _contrastRatio(l1, l2) {
        const lighter = Math.max(l1, l2);
        const darker  = Math.min(l1, l2);
        return (lighter + 0.05) / (darker + 0.05);
    }

    function _getEffectiveBgRgb(el) {
        let node = el;
        while (node && node !== document.documentElement) {
            const parsed = _parseCssRgb(window.getComputedStyle(node).backgroundColor);
            if (parsed && parsed.a >= 0.85) return parsed;
            node = node.parentElement;
        }
        const bodyBg = _parseCssRgb(window.getComputedStyle(document.body).backgroundColor);
        return (bodyBg && bodyBg.a > 0) ? bodyBg : { r: 18, g: 22, b: 36, a: 1 };
    }

    function _getReadableTextStyle(fgCss, baseBgRgb) {
        const fg = _parseCssRgb(fgCss);
        if (!fg) return null;
        const a = fg.a;
        const eff = {
            r: fg.r * a + baseBgRgb.r * (1 - a),
            g: fg.g * a + baseBgRgb.g * (1 - a),
            b: fg.b * a + baseBgRgb.b * (1 - a),
        };
        const effL  = _relativeLuminance(eff);
        const darkL = _relativeLuminance({ r: 15, g: 23, b: 42 });   // #0f172a
        const lightL = _relativeLuminance({ r: 248, g: 250, b: 252 }); // #f8fafc
        const useDark = _contrastRatio(effL, darkL) >= _contrastRatio(effL, lightL);
        return {
            color: useDark ? '#0f172a' : '#f8fafc',
            shadow: useDark ? '0 1px 0 rgba(255,255,255,0.35)' : '0 1px 2px rgba(0,0,0,0.55)',
            useDark
        };
    }

    function _applyDayColors(colors) {
        s.dayColors = Array.isArray(colors) ? colors.slice(0, 7) : ['', '', '', '', '', '', ''];
        let styleEl = document.getElementById('cal-dynamic-styles');
        if (!styleEl) {
            styleEl = document.createElement('style');
            styleEl.id = 'cal-dynamic-styles';
            document.head.appendChild(styleEl);
        }

        const bgColor = (s.bgPicker && s.bgPicker.currentColor) || (s.calCfg && s.calCfg.bg_color) || '';
        const bgImage = (s.bgPicker && s.bgPicker.currentImage) || (s.calCfg && s.calCfg.bg_image) || '';

        const calCard = document.getElementById('tab-calendar')?.querySelector('.card');
        if (calCard) {
            // Never paint the outer card (keeps header, dropdowns, Color/iSync panels & toolbar clean)
            calCard.style.backgroundImage    = '';
            calCard.style.backgroundSize     = '';
            calCard.style.backgroundPosition = '';
            calCard.style.backgroundColor    = '';
        }

        const fallbackBg = calCard ? _getEffectiveBgRgb(calCard) : { r: 18, g: 22, b: 36, a: 1 };
        const gridBg     = _parseCssRgb(bgColor) || fallbackBg;
        const headerRef  = document.querySelector('#hecos-fullcalendar .fc-col-header-cell');
        const hdrBaseBg  = _parseCssRgb(bgColor) || (headerRef ? _getEffectiveBgRgb(headerRef) : fallbackBg);

        let css = '';

        // Apply calendar background color / image strictly to the days grid (.fc-view-harness)
        if (bgColor || bgImage) {
            const bgRules = [];
            if (bgColor) bgRules.push(`background-color: ${bgColor} !important;`);
            if (bgImage) {
                const safeImg = String(`/media/file?path=${encodeURIComponent(bgImage)}`).replace(/'/g, "%27");
                bgRules.push(`background-image: url('${safeImg}') !important;`);
                bgRules.push(`background-size: cover !important;`);
                bgRules.push(`background-position: center !important;`);
                bgRules.push(`background-repeat: no-repeat !important;`);
            }
            bgRules.push(`border-radius: 8px; overflow: hidden;`);
            css += `#hecos-fullcalendar .fc-view-harness { ${bgRules.join(' ')} }\n`;
            css += `#hecos-fullcalendar .fc-scrollgrid, #hecos-fullcalendar .fc-daygrid-body, #hecos-fullcalendar .fc-timegrid-body, #hecos-fullcalendar .fc-list { background: transparent !important; }\n`;

            // Keep uncolored cells readable against custom bgColor
            if (bgColor) {
                const baseText = _getReadableTextStyle(bgColor, fallbackBg);
                if (baseText) {
                    css += `#hecos-fullcalendar td.fc-daygrid-day .fc-daygrid-day-number { color: ${baseText.color} !important; text-shadow: ${baseText.shadow} !important; }\n`;
                    css += `#hecos-fullcalendar th.fc-col-header-cell .fc-col-header-cell-cushion { color: ${baseText.color} !important; text-shadow: ${baseText.shadow} !important; }\n`;
                }
            }
            if (bgImage) {
                css += `#hecos-fullcalendar th.fc-col-header-cell { background-color: rgba(15, 23, 42, 0.55) !important; backdrop-filter: blur(4px); }\n`;
                css += `#hecos-fullcalendar th.fc-col-header-cell .fc-col-header-cell-cushion { color: #f8fafc !important; text-shadow: 0 1px 2px rgba(0,0,0,0.65) !important; }\n`;
                css += `#hecos-fullcalendar .fc-daygrid-day-number { text-shadow: 0 1px 3px rgba(0,0,0,0.75) !important; }\n`;
            }
        }

        const dayMap = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
        for (let i = 0; i < 7; i++) {
            const col = s.dayColors[i];
            if (col && col !== 'transparent' && col !== '#00000000') {
                const hdrText  = _getReadableTextStyle(col, hdrBaseBg);
                const cellText = _getReadableTextStyle(col, gridBg);
                const dayCls   = dayMap[i];

                css += `#hecos-fullcalendar .fc-day-${dayCls} { background-color: ${col} !important; }\n`;
                css += `#hecos-fullcalendar th.fc-col-header-cell.fc-day-${dayCls} { background-color: ${col} !important; }\n`;
                if (hdrText) {
                    css += `#hecos-fullcalendar th.fc-col-header-cell.fc-day-${dayCls} .fc-col-header-cell-cushion { color: ${hdrText.color} !important; text-shadow: ${hdrText.shadow} !important; }\n`;
                }
                if (cellText) {
                    css += `#hecos-fullcalendar td.fc-day-${dayCls} .fc-daygrid-day-number { color: ${cellText.color} !important; text-shadow: ${cellText.shadow} !important; opacity: 0.95 !important; }\n`;
                }
                css += `#hecos-fullcalendar .fc-day-${dayCls} .fc-daygrid-day-bg { background-color: ${col} !important; }\n`;
                css += `#hecos-fullcalendar .fc-day-${dayCls} .fc-daygrid-day-frame { background-color: transparent !important; }\n`;
                css += `#hecos-fullcalendar .fc-timegrid-col.fc-day-${dayCls} { background-color: ${col} !important; }\n`;
            }
        }
        styleEl.textContent = css;
    }

    function _applyCardBackground(bgColor, bgImage) {
        // Keep s.calCfg synced so _applyDayColors renders bg strictly inside #hecos-fullcalendar .fc-view-harness
        s.calCfg = Object.assign({}, s.calCfg || {}, {
            bg_color: bgColor || '',
            bg_image: bgImage || ''
        });
        _applyDayColors(s.dayColors);
    }

    function _rgbaToHex(col) {
        if (!col || col === 'transparent') return '';
        if (col.startsWith('#')) return col.slice(0, 7);
        if (col.startsWith('rgb')) {
            const m = col.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
            if (m) {
                const r = parseInt(m[1], 10).toString(16).padStart(2, '0');
                const g = parseInt(m[2], 10).toString(16).padStart(2, '0');
                const b = parseInt(m[3], 10).toString(16).padStart(2, '0');
                return `#${r}${g}${b}`;
            }
        }
        return '';
    }

    function _getDayLabel(dayIndex, locale) {
        try {
            // 2023-01-01 was a Sunday (index 0)
            const ref = new Date(Date.UTC(2023, 0, 1 + dayIndex, 12, 0, 0));
            const raw = new Intl.DateTimeFormat(locale || s.localeStr || 'en-US', { weekday: 'long', timeZone: 'UTC' }).format(ref);
            if (raw) return raw.charAt(0).toUpperCase() + raw.slice(1);
        } catch (_) {}
        const fallback = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        return fallback[dayIndex] || `Day ${dayIndex}`;
    }

    function _hexToRgba(hex, alpha) {
        if (!hex || hex === 'transparent' || hex.toUpperCase() === '#00000000' || hex.length < 4) return 'transparent';
        if (hex.startsWith('rgba')) return hex;
        let r = 0, g = 0, b = 0;
        try {
            if (hex.length === 4) {
                r = parseInt(hex[1] + hex[1], 16);
                g = parseInt(hex[2] + hex[2], 16);
                b = parseInt(hex[3] + hex[3], 16);
            } else if (hex.length === 7) {
                r = parseInt(hex.substring(1, 3), 16);
                g = parseInt(hex.substring(3, 5), 16);
                b = parseInt(hex.substring(5, 7), 16);
            } else {
                return 'transparent'; // guard against invalid hex strings
            }
            return `rgba(${r},${g},${b},${alpha})`;
        } catch (e) { return hex; }
    }

    function _fmt(iso) {
        if (!iso) return '';
        try {
            const d = new Date(iso);
            return d.toLocaleDateString(s.localeStr, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })
                 + ' ' + d.toLocaleTimeString(s.localeStr, { hour: '2-digit', minute: '2-digit' });
        } catch (e) { return iso; }
    }

    function _escHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function _downloadBlob(content, filename) {
        const blob = new Blob([content], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    // ── Backup / Restore ────────────────────────────────────────────────────────
    async function backupEvents() {
        try {
            if (window.toast) window.toast('info', 'Preparing calendar backup...');
            const res = await fetch('/api/ext/calendar/backup');
            if (!res.ok) throw new Error('Backup request failed');
            const data = await res.json();
            if (!data.ok) throw new Error(data.error || 'Backup failed');

            const defaultFilename = `hecos_calendar_backup_${new Date().toISOString().split('T')[0]}.json`;
            const content = JSON.stringify(data, null, 2);

            let saved = false;
            if (window.showSaveFilePicker) {
                try {
                    const fileHandle = await window.showSaveFilePicker({
                        suggestedName: defaultFilename,
                        types: [{ description: 'JSON Files', accept: { 'application/json': ['.json'] } }]
                    });
                    const writable = await fileHandle.createWritable();
                    await writable.write(content);
                    await writable.close();
                    saved = true;
                } catch (err) {
                    if (err && err.name === 'AbortError') return;
                    console.warn('[CALENDAR] showSaveFilePicker failed, falling back to Blob download:', err);
                }
            }
            if (!saved) {
                _downloadBlob(content, defaultFilename);
            }

            if (window.toast) window.toast('success', `Backup di ${data.count} eventi completato`);
        } catch (err) {
            console.error('[CALENDAR] Backup error:', err);
            if (window.toast) window.toast('error', err.message);
            else alert('Backup error: ' + err.message);
        }
    }

    async function restoreEvents(event) {
        const file = event.target.files[0];
        if (!file) return;
        event.target.value = '';

        let mode = 'duplicate';
        const msg = "Ripristino backup calendario.\n\nOK = Aggiungi come copie (sicuro)\nAnnulla = Sostituisci tutto (cancella gli eventi esistenti)";
        if (!confirm(msg)) {
            mode = 'replace';
            if (!confirm('⚠️ Attenzione: TUTTI gli eventi esistenti verranno cancellati. Continuare?')) return;
        }

        try {
            const text = await file.text();
            const payload = JSON.parse(text);
            // Support both UI backup ({events: [...]}) and Global Backup ({data: [...]})
            const eventsList = Array.isArray(payload.events)
                ? payload.events
                : (Array.isArray(payload.data) ? payload.data : null);
            if (!eventsList) {
                throw new Error("File non valido. Assicurati che sia un backup JSON di Hecos Calendar.");
            }

            if (window.toast) window.toast('info', `Ripristino di ${eventsList.length} eventi...`);

            const res = await fetch('/api/ext/calendar/restore', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ events: eventsList, mode })
            });
            const result = await res.json();
            if (!result.ok) throw new Error(result.error || 'Restore failed');

            const skippedNote = result.skipped ? ` (${result.skipped} saltati)` : '';
            if (window.toast) window.toast('success', `Ripristinati ${result.restored_count} eventi${skippedNote}`);
            
            // Refresh calendar UI
            if (s.calendar) s.calendar.refetchEvents();
            if (window.calendarWidget) calendarWidget.refresh();

        } catch (err) {
            console.error('[CALENDAR] Restore error:', err);
            if (window.toast) window.toast('error', err.message);
            else alert('Restore error: ' + err.message);
        }
    }

    // Attach to namespace
    Object.assign(window.hcal, {
        _escHtml,
        _applyDayColors,
        _applyCardBackground,
        _rgbaToHex,
        _getDayLabel,
        _hexToRgba,
        _fmt,
        backupEvents,
        restoreEvents
    });
})();

