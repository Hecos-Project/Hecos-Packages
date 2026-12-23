/* webcam_feed/static/hud/hud_stream.js
 * Shared VisionMonitor short-polling hub, snapshot ingestion, and stream lifecycle mixin.
 */
(function () {
    'use strict';

    window.WebcamFeedHudStreamMixin = {
        _applySnapshot(data) {
            if (!data || !data.ok) return;
            if (data.hud_config && typeof data.hud_config === 'object') {
                this._serverHudCfg = data.hud_config;
            }
            if (data.seq && data.seq > this._lastSeq) {
                this._lastSeq = Number(data.seq);
            }
            if (typeof data.cmd_seq === 'number' && (this._lastCmdSeq === null || data.cmd_seq > this._lastCmdSeq)) {
                this._lastCmdSeq = Number(data.cmd_seq);
            }
            this._lastSnapshot = data;
            // Subtle target-lock bleep when faces transition from 0 -> 1+
            const faceCount = Array.isArray(data.faces) ? data.faces.filter((f) => f && f.status !== 'ghost').length : 0;
            if (faceCount > 0 && this._prevFaceCount === 0 && this.getOptions().hudEnabled && window.webcamFeedSfx) {
                window.webcamFeedSfx.play('target_lock');
            }
            this._prevFaceCount = faceCount;
            if (Array.isArray(data.commands) && data.commands.length && window.webcamFeedRemote) {
                try {
                    window.webcamFeedRemote.handleCommands(data.commands);
                } catch (_) {}
            }
            this.renderFrame();
        },

        async fetchSnapshot() {
            try {
                const cmdQs = (this._lastCmdSeq !== null) ? `&since_cmd_seq=${this._lastCmdSeq}` : '';
                const res = await fetch(`/api/ext/vision_core/monitor/snapshot?since_seq=${this._lastSeq}${cmdQs}`, { cache: 'no-store' });
                if (!res.ok) return;
                const data = await res.json();
                this._applySnapshot(data);
            } catch (_) {}
        },

        _getSharedMonitorHub() {
            let hostWin = window;
            try {
                if (window.HECOS_WIDGET_FRAME && window.parent && window.parent !== window && window.parent.location.origin === window.location.origin) {
                    hostWin = window.parent;
                }
            } catch (_) {
                hostWin = window;
            }
            if (!hostWin.__hecosVisionMonitorHub) {
                const hub = {
                    subs: new Set(),
                    timer: null,
                    inFlight: false,
                    lastSeq: 0,
                    lastCmdSeq: null,
                    lastSnapshot: null,
                    eventsRing: [],
                    async tick() {
                        if (hub.inFlight || !hub.subs.size) return;
                        hub.inFlight = true;
                        try {
                            const cmdQs = (hub.lastCmdSeq !== null) ? `&since_cmd_seq=${hub.lastCmdSeq}` : '';
                            const res = await hostWin.fetch(
                                `/api/ext/vision_core/monitor/snapshot?since_seq=${hub.lastSeq}${cmdQs}`,
                                { cache: 'no-store' }
                            );
                            if (res.ok) {
                                const data = await res.json();
                                if (data && data.ok) {
                                    if (data.seq && data.seq > hub.lastSeq) hub.lastSeq = Number(data.seq);
                                    if (typeof data.cmd_seq === 'number' && (hub.lastCmdSeq === null || data.cmd_seq > hub.lastCmdSeq)) {
                                        hub.lastCmdSeq = Number(data.cmd_seq);
                                    }
                                    if (Array.isArray(data.events) && data.events.length) {
                                        const seen = new Set(hub.eventsRing.map((e) => e && e.seq));
                                        for (const ev of data.events) {
                                            if (ev && !seen.has(ev.seq)) hub.eventsRing.push(ev);
                                        }
                                        if (hub.eventsRing.length > 200) {
                                            hub.eventsRing = hub.eventsRing.slice(-200);
                                        }
                                    }
                                    hub.lastSnapshot = { ...data, events: hub.eventsRing.slice() };
                                    for (const cb of Array.from(hub.subs)) {
                                        try { cb(data); } catch (_) {}
                                    }
                                }
                            }
                        } catch (_) {}
                        finally {
                            hub.inFlight = false;
                        }
                        hub.schedule();
                    },
                    schedule() {
                        if (hub.timer) { clearTimeout(hub.timer); hub.timer = null; }
                        if (!hub.subs.size) return;
                        const hidden = Boolean(hostWin.document && hostWin.document.hidden);
                        hub.timer = hostWin.setTimeout(() => {
                            hub.timer = null;
                            hub.tick();
                        }, hidden ? 3500 : 800);
                    },
                    subscribe(cb) {
                        hub.subs.add(cb);
                        if (hub.lastSnapshot) {
                            try { cb(hub.lastSnapshot); } catch (_) {}
                        }
                        if (!hub.timer && !hub.inFlight) hub.tick();
                        return () => {
                            hub.subs.delete(cb);
                            if (!hub.subs.size && hub.timer) {
                                hostWin.clearTimeout(hub.timer);
                                hub.timer = null;
                            }
                        };
                    },
                };
                if (hostWin.document && hostWin.document.addEventListener) {
                    hostWin.document.addEventListener('visibilitychange', () => {
                        if (!hostWin.document.hidden && hub.subs.size) hub.tick();
                    });
                }
                hostWin.__hecosVisionMonitorHub = hub;
            }
            return hostWin.__hecosVisionMonitorHub;
        },

        _connectStream() {
            if (this._hubUnsub || this._sse || this._pollTimer) return;
            try {
                const hub = this._getSharedMonitorHub();
                this._hubUnsub = hub.subscribe((data) => this._applySnapshot(data));
            } catch (_) {
                this._startPollFallback();
            }
        },

        _startPollFallback() {
            if (this._pollTimer) return;
            this._pollTimer = setInterval(() => {
                if (document.hidden) return;
                this.fetchSnapshot();
            }, 2000);
        },

        _disconnectStream() {
            if (this._hubUnsub) {
                try { this._hubUnsub(); } catch (_) {}
                this._hubUnsub = null;
            }
            if (this._sse) {
                try { this._sse.close(); } catch (_) {}
                this._sse = null;
            }
            if (this._pollTimer) {
                clearInterval(this._pollTimer);
                this._pollTimer = null;
            }
        },
    };
})();
