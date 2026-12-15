/* webcam_feed/static/hud/hud_ticker.js
 * Renders the top phase sync badge, CPU motion gate bar, and rolling diagnostic
 * event console inside the Webcam Feed widget.
 */
(function () {
    'use strict';

    const PHASE_LABELS = {
        standby: 'OPTICAL STANDBY',
        motion_gate: 'MOTION TRIGGERED',
        capturing: 'CAPTURING FRAME',
        vlm_inspecting: 'ANALYZING SCENE...',
        detected: 'EVENT LOCKED',
        cooldown: 'COOLDOWN HOLD',
        paused_incognito: 'INCOGNITO PAUSED',
        shutter_closed: 'SHUTTER CLOSED',
    };

    const _history = [];

    function _esc(s) {
        return String(s ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    function _updatePhaseBanner(snapshot, opts) {
        const pill = document.getElementById('wf-hud-phase-pill');
        const toast = document.getElementById('wf-hud-detect-toast');
        if (!pill) return;

        const phase = (snapshot && snapshot.pipeline_phase) || 'standby';
        let label = PHASE_LABELS[phase] || phase.toUpperCase();
        if (snapshot && snapshot.shutter_open === false) {
            label = 'SHUTTER CLOSED';
        } else if (snapshot && snapshot.live_enabled === false && snapshot.face_status === 'absent') {
            label = 'FACE MONITOR ONLY';
        }

        pill.className = `wf-hud-phase-pill phase-${phase}`;
        const txt = pill.querySelector('.wf-hud-phase-txt');
        if (txt) txt.textContent = label;

        if (toast) {
            const vlm = (snapshot && snapshot.vlm) || {};
            const showSync = !(opts && opts.showVlmSync === false);
            const ageSec = vlm.last_detect_ts ? (Date.now() / 1000 - vlm.last_detect_ts) : 999;
            if (showSync && ageSec >= 0 && ageSec <= 7 && (vlm.category || vlm.subject || vlm.action)) {
                const cat = String(vlm.category || 'scene').toUpperCase();
                const desc = [vlm.subject, vlm.action].filter(Boolean).join(' · ') || vlm.summary || '';
                const shortLine = `${cat}: ${desc}`;
                toast.textContent = shortLine;

                const tipLines = [
                    `Category: ${cat}`,
                    vlm.subject ? `Subject: ${vlm.subject}` : '',
                    vlm.action ? `Action: ${vlm.action}` : '',
                    vlm.notable_change ? `Change: ${vlm.notable_change}` : '',
                    vlm.summary ? `Summary: ${vlm.summary}` : '',
                    vlm.mode_used ? `Engine: ${vlm.mode_used}` : '',
                ].filter(Boolean);
                const fullTip = tipLines.join('\n');
                toast.title = fullTip;
                if (window.HecosTooltip && typeof window.HecosTooltip.setRichTip === 'function') {
                    window.HecosTooltip.setRichTip(toast, {
                        title: `Optical Detection · ${cat}`,
                        items: tipLines.map((line) => {
                            const idx = line.indexOf(':');
                            return idx > 0
                                ? { k: line.slice(0, idx), v: line.slice(idx + 1).trim() }
                                : { k: 'Info', v: line };
                        }),
                    });
                } else {
                    toast.setAttribute('data-hecos-tip-title', `Optical Detection · ${cat}`);
                    toast.setAttribute('data-hecos-tip', fullTip);
                }
                toast.classList.add('is-visible');
            } else {
                toast.classList.remove('is-visible');
            }
        }
    }

    function _updateMotionBar(snapshot, opts) {
        const row = document.getElementById('wf-mon-motion-row');
        const fill = document.getElementById('wf-mon-motion-fill');
        const tick = document.getElementById('wf-mon-thresh-tick');
        const val = document.getElementById('wf-mon-motion-val');
        if (!row) return;

        const visible = Boolean(opts && opts.hudEnabled && opts.showMotion !== false);
        row.style.display = visible ? 'flex' : 'none';
        if (!visible) return;

        const m = (snapshot && snapshot.motion) || {};
        const score = Math.max(0, Number(m.score || 0));
        const thresh = Math.max(0.004, Number(m.threshold || 0.024));
        const scaleMax = Math.max(thresh * 2.5, 0.08);
        const pct = Math.min(100, Math.round((score / scaleMax) * 100));
        const threshPct = Math.min(96, Math.max(4, Math.round((thresh / scaleMax) * 100)));

        if (fill) {
            fill.style.width = `${pct}%`;
            fill.classList.toggle('is-hit', Boolean(m.hit || score >= thresh));
        }
        if (tick) tick.style.left = `${threshPct}%`;
        if (val) val.textContent = `${score.toFixed(3)}/${thresh.toFixed(3)}`;
    }

    function _renderLog(snapshot, opts) {
        const panel = document.getElementById('webcam-feed-telemetry-panel');
        const logBox = document.getElementById('webcam-feed-monitor-log');
        const logWrap = document.getElementById('wf-mon-log-wrap');
        if (!panel || !logBox) return;

        const hudEnabled = Boolean(opts && opts.hudEnabled);
        const showMotion = !(opts && opts.showMotion === false);
        const showLog = !(opts && opts.showLog === false);
        panel.classList.toggle('is-visible', hudEnabled && (showMotion || showLog));
        if (logWrap) logWrap.style.display = (hudEnabled && showLog) ? 'block' : 'none';
        if (!hudEnabled || !showLog) return;

        const incoming = (snapshot && Array.isArray(snapshot.events)) ? snapshot.events : [];
        const maxLines = Math.max(4, Math.min(40, Number((opts && opts.maxLines) || 16)));
        incoming.forEach((ev) => {
            if (!ev || !ev.seq) return;
            if (_history.some((x) => x.seq === ev.seq)) return;
            _history.push(ev);
        });
        while (_history.length > maxLines) {
            _history.shift();
        }

        if (!_history.length) {
            logBox.innerHTML = '<div class="wf-mon-log-empty">Awaiting optical detection or motion telemetry...</div>';
            return;
        }

        logBox.innerHTML = _history.map((ev) => {
            const sev = _esc(ev.severity || 'info');
            const detail = ev.detail ? ` <span style="opacity:0.78;">— ${_esc(ev.detail)}</span>` : '';
            return `<div class="wf-mon-log-item sev-${sev}"><span class="wf-mon-ts">${_esc(ev.time_str || '')}</span><span class="wf-mon-tag">${_esc(ev.kind || 'SYS')}</span><span>${_esc(ev.title || '')}${detail}</span></div>`;
        }).join('');
        logBox.scrollTop = logBox.scrollHeight;
    }

    function updateTicker(snapshot, opts) {
        _updatePhaseBanner(snapshot, opts);
        _updateMotionBar(snapshot, opts);
        _renderLog(snapshot, opts);
    }

    function clearHistory() {
        _history.length = 0;
        const logBox = document.getElementById('webcam-feed-monitor-log');
        if (logBox) {
            logBox.innerHTML = '<div class="wf-mon-log-empty">Telemetry log cleared.</div>';
        }
        try {
            fetch('/api/ext/vision_core/monitor/clear', { method: 'POST' }).catch(() => {});
        } catch (_) {}
    }

    window.webcamFeedHudTicker = {
        update: updateTicker,
        clear: clearHistory,
    };
})();
