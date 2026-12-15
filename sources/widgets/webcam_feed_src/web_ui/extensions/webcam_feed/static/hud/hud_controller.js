/* webcam_feed/static/hud/hud_controller.js
 * Coordinates the Webcam Feed Optical Telemetry HUD:
 * - Connects to Vision Core /api/ext/vision_core/monitor/stream (SSE) with poll fallback
 * - Merges Vision Core central optical_hud settings with local widget toggles
 * - Adapts compact vs wide split layout on Control Room resize
 */
(function () {
    'use strict';

    const LS_KEYS = {
        ENABLED: 'hecos_wf_hud_enabled',
        RETICLES: 'hecos_wf_hud_reticles',
        MOTION: 'hecos_wf_hud_motion',
        LOG: 'hecos_wf_hud_log',
        LAYOUT: 'hecos_wf_hud_layout',
    };

    const controller = {
        _sse: null,
        _pollTimer: null,
        _resizeObs: null,
        _lastSeq: 0,
        _lastSnapshot: null,
        _serverHudCfg: null,
        _wfHost: null,

        _getBoolPref(lsKey, serverKey, fallback = true) {
            const raw = localStorage.getItem(lsKey);
            if (raw === 'true') return true;
            if (raw === 'false') return false;
            if (this._serverHudCfg && typeof this._serverHudCfg[serverKey] === 'boolean') {
                return this._serverHudCfg[serverKey];
            }
            return fallback;
        },

        getOptions() {
            const serverEnabled = this._serverHudCfg ? (this._serverHudCfg.enabled !== false) : true;
            const localEnabled = this._getBoolPref(LS_KEYS.ENABLED, 'enabled', true);
            return {
                hudEnabled: Boolean(serverEnabled && localEnabled),
                showReticles: this._getBoolPref(LS_KEYS.RETICLES, 'show_face_reticles', true),
                showMotion: this._getBoolPref(LS_KEYS.MOTION, 'show_motion_bar', true),
                showLog: this._getBoolPref(LS_KEYS.LOG, 'show_event_log', true),
                showVlmSync: this._serverHudCfg ? (this._serverHudCfg.show_vlm_sync_banner !== false) : true,
                maxLines: Number((this._serverHudCfg && this._serverHudCfg.max_log_lines) || 16),
                wfState: this._wfHost ? {
                    fitMode: this._wfHost.fitMode,
                    zoom: this._wfHost.zoom,
                    panX: this._wfHost.panX,
                    panY: this._wfHost.panY,
                    mirror: this._wfHost.mirror,
                } : null,
            };
        },

        _syncControlCheckboxes() {
            const opts = this.getOptions();
            const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = Boolean(v); };
            setChk('webcam-feed-hud-enabled', opts.hudEnabled);
            setChk('webcam-feed-hud-reticles', opts.showReticles);
            setChk('webcam-feed-hud-motion', opts.showMotion);
            setChk('webcam-feed-hud-log', opts.showLog);
            const btn = document.getElementById('webcam-feed-hud-btn');
            if (btn) btn.classList.toggle('is-active', opts.hudEnabled);

            const mode = this.getLayoutMode();
            const sel = document.getElementById('webcam-feed-hud-layout-select');
            if (sel) sel.value = mode;
            const lBtn = document.getElementById('webcam-feed-hud-layout-btn');
            if (lBtn) {
                const map = {
                    auto: ['fa-columns', 'Auto'],
                    side: ['fa-columns', '2-Col'],
                    stack_top: ['fa-arrow-up', 'Top'],
                    stack_bottom: ['fa-arrow-down', '1-Col'],
                };
                const [ic, txt] = map[mode] || map.auto;
                lBtn.innerHTML = `<i class="fas ${ic}"></i> <span>${txt}</span>`;
            }
        },

        getLayoutMode() {
            const raw = localStorage.getItem(LS_KEYS.LAYOUT) || 'auto';
            return ['auto', 'side', 'stack_top', 'stack_bottom'].includes(raw) ? raw : 'auto';
        },

        setLayoutMode(mode) {
            const norm = ['auto', 'side', 'stack_top', 'stack_bottom'].includes(mode) ? mode : 'auto';
            localStorage.setItem(LS_KEYS.LAYOUT, norm);
            this.renderFrame();
            if (this._wfHost && typeof this._wfHost._applyTransform === 'function') {
                setTimeout(() => this._wfHost._applyTransform(), 30);
            }
        },

        cycleLayout() {
            const cur = this.getLayoutMode();
            const widget = document.getElementById('webcam-feed-widget');
            const isCurrentlyWide = Boolean(widget && widget.classList.contains('wf-hud-wide'));
            let next = 'side';
            if (cur === 'auto') {
                next = isCurrentlyWide ? 'stack_top' : 'side';
            } else if (cur === 'side') {
                next = 'stack_top';
            } else if (cur === 'stack_top') {
                next = 'stack_bottom';
            } else {
                next = 'side';
            }
            this.setLayoutMode(next);
        },

        _syncWideLayout() {
            const widget = document.getElementById('webcam-feed-widget');
            if (!widget) return;
            const opts = this.getOptions();
            const panelActive = Boolean(opts.hudEnabled && (opts.showMotion || opts.showLog));
            const mode = this.getLayoutMode();

            const isWide = panelActive && (mode === 'side' || (mode === 'auto' && widget.clientWidth >= 520));
            const isTop = panelActive && mode === 'stack_top';

            widget.classList.toggle('wf-hud-wide', isWide);
            widget.classList.toggle('wf-hud-stack-top', isTop && !isWide);
        },

        renderFrame() {
            const opts = this.getOptions();
            this._syncControlCheckboxes();
            this._syncWideLayout();
            if (window.webcamFeedHudOverlay) {
                window.webcamFeedHudOverlay.render(this._lastSnapshot, opts);
            }
            if (window.webcamFeedHudTicker) {
                window.webcamFeedHudTicker.update(this._lastSnapshot, opts);
            }
        },

        _applySnapshot(data) {
            if (!data || !data.ok) return;
            if (data.hud_config && typeof data.hud_config === 'object') {
                this._serverHudCfg = data.hud_config;
            }
            if (data.seq && data.seq > this._lastSeq) {
                this._lastSeq = Number(data.seq);
            }
            this._lastSnapshot = data;
            this.renderFrame();
        },

        async fetchSnapshot() {
            try {
                const res = await fetch(`/api/ext/vision_core/monitor/snapshot?since_seq=${this._lastSeq}`, { cache: 'no-store' });
                if (!res.ok) return;
                const data = await res.json();
                this._applySnapshot(data);
            } catch (_) {}
        },

        _connectStream() {
            if (this._sse) return;
            if (typeof EventSource === 'undefined') {
                this._startPollFallback();
                return;
            }
            try {
                const es = new EventSource(`/api/ext/vision_core/monitor/stream?since_seq=${this._lastSeq}`);
                this._sse = es;
                es.onmessage = (ev) => {
                    try {
                        const data = JSON.parse(ev.data || '{}');
                        this._applySnapshot(data);
                    } catch (_) {}
                };
                es.onerror = () => {
                    try { es.close(); } catch (_) {}
                    this._sse = null;
                    this._startPollFallback();
                };
            } catch (_) {
                this._startPollFallback();
            }
        },

        _startPollFallback() {
            if (this._pollTimer) return;
            this._pollTimer = setInterval(() => {
                if (this.getOptions().hudEnabled) {
                    this.fetchSnapshot();
                }
            }, 2000);
        },

        _disconnectStream() {
            if (this._sse) {
                try { this._sse.close(); } catch (_) {}
                this._sse = null;
            }
            if (this._pollTimer) {
                clearInterval(this._pollTimer);
                this._pollTimer = null;
            }
        },

        toggleHud(forceVal) {
            const cur = this.getOptions().hudEnabled;
            const next = (typeof forceVal === 'boolean') ? forceVal : !cur;
            localStorage.setItem(LS_KEYS.ENABLED, String(next));
            if (next) {
                this.fetchSnapshot();
                this._connectStream();
            } else {
                this._disconnectStream();
            }
            this.renderFrame();
        },

        setSubPref(kind, checked) {
            const map = {
                reticles: LS_KEYS.RETICLES,
                motion: LS_KEYS.MOTION,
                log: LS_KEYS.LOG,
            };
            if (map[kind]) {
                localStorage.setItem(map[kind], String(Boolean(checked)));
            }
            this.renderFrame();
        },

        clearLog() {
            if (window.webcamFeedHudTicker) {
                window.webcamFeedHudTicker.clear();
            }
        },

        onTransformChange() {
            if (this.getOptions().hudEnabled && window.webcamFeedHudOverlay) {
                window.webcamFeedHudOverlay.render(this._lastSnapshot, this.getOptions());
            }
        },

        init(wfHost) {
            this._wfHost = wfHost || null;
            const widget = document.getElementById('webcam-feed-widget');
            if (widget && typeof ResizeObserver !== 'undefined' && !this._resizeObs) {
                this._resizeObs = new ResizeObserver(() => this.renderFrame());
                this._resizeObs.observe(widget);
            }
            this.fetchSnapshot().then(() => {
                if (this.getOptions().hudEnabled) {
                    this._connectStream();
                }
                this.renderFrame();
            });
        },
    };

    window.webcamFeedHud = controller;
})();
