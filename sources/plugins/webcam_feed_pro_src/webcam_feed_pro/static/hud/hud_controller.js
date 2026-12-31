/* webcam_feed/static/hud/hud_controller.js
 * Orchestrator for the Webcam Feed Optical Telemetry HUD:
 * - State/options, optical vision modes, HUD palettes, tripwire, Vision Core prefs, and init.
 * - Composes WebcamFeedHudStreamMixin (hud_stream.js), WebcamFeedHudLayoutMixin (hud_layout.js),
 *   and WebcamFeedHudMasksMixin (hud_masks.js).
 */
(function () {
    'use strict';

    const LS_KEYS = {
        ENABLED: 'hecos_wf_hud_enabled',
        RETICLES: 'hecos_wf_hud_reticles',
        PHANTOMS: 'hecos_wf_hud_phantoms',
        MOTION_REGIONS: 'hecos_wf_hud_motion_regions',
        OBJECTS: 'hecos_wf_hud_objects',
        PERSON_BODY: 'hecos_wf_hud_person_body',
        MOTION: 'hecos_wf_hud_motion',
        LOG: 'hecos_wf_hud_log',
        LAYOUT: 'hecos_wf_hud_layout',
        LOG_H: 'hecos_wf_log_h',
        LOG_COLLAPSED: 'hecos_wf_log_collapsed',
        LOG_STRIPED: 'hecos_wf_log_striped',
        OPTIC_MODE: 'hecos_wf_optic_mode',
        HUD_PALETTE: 'hecos_wf_hud_palette',
        TRAILS: 'hecos_wf_hud_trails',
        TELEMETRY: 'hecos_wf_hud_telemetry',
        MASK_BLUR: 'hecos_wf_mask_blur',
        TRIPWIRE: 'hecos_wf_tripwire_line',
    };

    const VALID_OPTICS = ['normal', 'tactical_red', 'thermal', 'nvg', 'cyber_noir'];
    const VALID_PALETTES = ['auto', 'cyan', 'red', 'green', 'amber', 'white'];

    const controller = {
        _LS_KEYS: LS_KEYS,
        _sse: null,
        _pollTimer: null,
        _resizeObs: null,
        _lastSeq: 0,
        _lastCmdSeq: null,
        _lastSnapshot: null,
        _serverHudCfg: null,
        _wfHost: null,
        _logHeightPx: 0,
        _logCollapsed: false,
        _logResizerBound: false,
        _interactionTool: 'normal', // 'normal' | 'auto_mask' | 'tripwire'
        _hoveredZoneId: null,
        _prevFaceCount: 0,
        _tripwireLastTriggerTs: 0,

        _getBoolPref(lsKey, serverKey, fallback = true) {
            if (this._serverHudCfg && typeof this._serverHudCfg[serverKey] === 'boolean') {
                return this._serverHudCfg[serverKey];
            }
            const raw = localStorage.getItem(lsKey);
            if (raw === 'true') return true;
            if (raw === 'false') return false;
            return fallback;
        },

        getOptions() {
            const serverEnabled = this._serverHudCfg ? (this._serverHudCfg.enabled !== false) : true;
            const localRaw = localStorage.getItem(LS_KEYS.ENABLED);
            const localEnabled = localRaw === 'false' ? false : true;
            return {
                hudEnabled: Boolean(serverEnabled && localEnabled),
                showReticles: this._getBoolPref(LS_KEYS.RETICLES, 'show_face_reticles', true),
                showFilteredPhantoms: this._getBoolPref(LS_KEYS.PHANTOMS, 'show_filtered_phantoms', false),
                showMotionRegions: this._getBoolPref(LS_KEYS.MOTION_REGIONS, 'show_motion_regions', false),
                showObjectReticles: this._getBoolPref(LS_KEYS.OBJECTS, 'show_object_reticles', false),
                showPersonBody: this._getBoolPref(LS_KEYS.PERSON_BODY, 'show_person_body', true),
                showMotion: this._getBoolPref(LS_KEYS.MOTION, 'show_motion_bar', true),
                showLog: this._getBoolPref(LS_KEYS.LOG, 'show_event_log', true),
                stripedRows: localStorage.getItem(LS_KEYS.LOG_STRIPED) !== 'false',
                showTrails: localStorage.getItem(LS_KEYS.TRAILS) !== 'false',
                showTelemetry: localStorage.getItem(LS_KEYS.TELEMETRY) !== 'false',
                opticalMode: this.getOpticalMode(),
                hudPalette: this.getHudPalette(),
                maskPrivacyBlur: localStorage.getItem(LS_KEYS.MASK_BLUR) === 'true',
                interactionTool: this._interactionTool || 'normal',
                hoveredZoneId: this._hoveredZoneId,
                tripwireLine: this.getTripwireLine(),
                tripwireStatus: (this._lastSnapshot && this._lastSnapshot.tripwire_status) || null,
                onTripwireCrossed: (info) => this._onTripwireCrossed(info),
                showVlmSync: this._serverHudCfg ? (this._serverHudCfg.show_vlm_sync_banner !== false) : true,
                maxLines: Number((this._serverHudCfg && this._serverHudCfg.max_log_lines) || 80),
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
            setChk('webcam-feed-hud-phantoms', opts.showFilteredPhantoms);
            setChk('webcam-feed-hud-motion-regions', opts.showMotionRegions);
            setChk('webcam-feed-hud-objects', opts.showObjectReticles);
            setChk('webcam-feed-hud-person-body', opts.showPersonBody);
            setChk('webcam-feed-hud-motion', opts.showMotion);
            setChk('webcam-feed-hud-log', opts.showLog);
            setChk('webcam-feed-log-striped', opts.stripedRows);
            setChk('webcam-feed-hud-trails', opts.showTrails);
            setChk('webcam-feed-hud-telemetry', opts.showTelemetry);
            setChk('webcam-feed-mask-blur', opts.maskPrivacyBlur);
            if (window.webcamFeedSfx && typeof window.webcamFeedSfx.syncUI === 'function') {
                window.webcamFeedSfx.syncUI();
            } else if (window.webcamFeedSfx) {
                setChk('webcam-feed-hud-sfx', window.webcamFeedSfx.isEnabled());
            }
            const optSel = document.getElementById('webcam-feed-optic-mode');
            if (optSel) optSel.value = opts.opticalMode;
            const palSel = document.getElementById('webcam-feed-hud-palette');
            if (palSel) palSel.value = opts.hudPalette;
            const autoBtn = document.getElementById('webcam-feed-automask-btn');
            if (autoBtn) autoBtn.classList.toggle('is-active', opts.interactionTool === 'auto_mask');
            const twBtn = document.getElementById('webcam-feed-tripwire-btn');
            if (twBtn) {
                const twStatus = opts.tripwireStatus || null;
                const hasLine = Boolean(opts.tripwireLine);
                const isLive = Boolean(hasLine && twStatus && twStatus.server_active);
                const isPaused = Boolean(hasLine && twStatus && !twStatus.server_active);
                twBtn.classList.toggle('is-active', opts.interactionTool === 'tripwire' || hasLine);
                twBtn.classList.toggle('is-armed-live', isLive);
                twBtn.classList.toggle('is-armed-paused', isPaused);
                if (opts.interactionTool === 'tripwire') {
                    twBtn.title = 'Tripwire drawing mode: drag a line across the frame';
                } else if (isLive) {
                    const srcs = [];
                    if (twStatus.motion_active) srcs.push('Motion');
                    if (twStatus.yolo_active) srcs.push('YOLO');
                    if (twStatus.faces_active) srcs.push('Faces');
                    twBtn.title = `Laser Tripwire: ARMED 24/7 (Server · ${srcs.join('+') || 'Active'}) — works even with browser closed. Click to clear.`;
                } else if (isPaused) {
                    const r = twStatus.reason || 'paused';
                    const why = r === 'shutter_closed' ? 'Optical Shutter CLOSED' : (r === 'incognito' ? 'Incognito mode' : (r === 'vision_disabled' ? 'Vision Core OFF' : 'Enable YOLO or Face Tracking'));
                    twBtn.title = `Laser Tripwire: ARMED but PAUSED (${why}). Click to clear.`;
                } else {
                    twBtn.title = 'Laser Tripwire (24/7 Server): drag a line across the frame to detect perimeter crossings (Shift+Drag anytime)';
                }
            }
            const opticBtn = document.getElementById('webcam-feed-optic-btn');
            if (opticBtn) opticBtn.classList.toggle('is-active', opts.opticalMode !== 'normal');
            this._applyOpticalClass(opts.opticalMode);
            const btn = document.getElementById('webcam-feed-hud-btn');
            if (btn) btn.classList.toggle('is-active', opts.hudEnabled);

            const mode = this.getLayoutMode();
            const sel = document.getElementById('webcam-feed-hud-layout-select');
            if (sel) sel.value = mode;
            const profSel = document.getElementById('webcam-feed-live-profile');
            if (profSel && this._lastSnapshot && this._lastSnapshot.reactivity_profile) {
                profSel.value = this._lastSnapshot.reactivity_profile;
            }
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

        renderFrame(draftIgnoreBox = null, draftTripwire = null) {
            const opts = this.getOptions();
            opts.draftIgnoreBox = draftIgnoreBox || null;
            opts.draftTripwire = draftTripwire || null;
            this._syncControlCheckboxes();
            this._syncWideLayout();
            if (window.webcamFeedHudOverlay) {
                window.webcamFeedHudOverlay.render(this._lastSnapshot, opts);
            }
            if (window.webcamFeedHudTicker) {
                window.webcamFeedHudTicker.update(this._lastSnapshot, opts);
            }
            // Smooth 250ms countdown repaint while tripwire flash or cooldown is active
            if (window.webcamFeedHudTripwire && window.webcamFeedHudTripwire.hasActiveCooldown(this._lastSnapshot, opts)) {
                if (!this._twCdTimer) {
                    this._twCdTimer = setTimeout(() => {
                        this._twCdTimer = null;
                        this.renderFrame();
                    }, 250);
                }
            } else if (this._twCdTimer) {
                clearTimeout(this._twCdTimer);
                this._twCdTimer = null;
            }
        },

        getOpticalMode() {
            const raw = localStorage.getItem(LS_KEYS.OPTIC_MODE) || 'normal';
            return VALID_OPTICS.includes(raw) ? raw : 'normal';
        },

        _applyOpticalClass(mode) {
            const stage = document.getElementById('webcam-feed-stage');
            if (!stage) return;
            VALID_OPTICS.forEach((m) => stage.classList.remove(`wf-optic-${m}`));
            if (mode && mode !== 'normal') stage.classList.add(`wf-optic-${mode}`);
        },

        setOpticalMode(mode, playSfx = true) {
            const norm = VALID_OPTICS.includes(String(mode || '').toLowerCase()) ? String(mode).toLowerCase() : 'normal';
            localStorage.setItem(LS_KEYS.OPTIC_MODE, norm);
            this._applyOpticalClass(norm);
            if (playSfx && window.webcamFeedSfx) window.webcamFeedSfx.play('mode_switch');
            this.renderFrame();
            return norm;
        },

        cycleOpticalMode() {
            const cur = this.getOpticalMode();
            const idx = VALID_OPTICS.indexOf(cur);
            const next = VALID_OPTICS[(idx + 1) % VALID_OPTICS.length];
            this.setOpticalMode(next, true);
            if (typeof window.showToast === 'function') {
                window.showToast(`Optical Mode: ${next.replace('_', ' ').toUpperCase()}`, 1800, 'info');
            }
            return next;
        },

        getHudPalette() {
            const raw = localStorage.getItem(LS_KEYS.HUD_PALETTE) || 'auto';
            return VALID_PALETTES.includes(raw) ? raw : 'auto';
        },

        setHudPalette(pal) {
            const norm = VALID_PALETTES.includes(String(pal || '').toLowerCase()) ? String(pal).toLowerCase() : 'auto';
            localStorage.setItem(LS_KEYS.HUD_PALETTE, norm);
            if (window.webcamFeedSfx) window.webcamFeedSfx.play('click');
            this.renderFrame();
            return norm;
        },

        setVisualFlag(key, enabled) {
            const map = { trails: LS_KEYS.TRAILS, telemetry: LS_KEYS.TELEMETRY, maskBlur: LS_KEYS.MASK_BLUR };
            if (map[key]) localStorage.setItem(map[key], enabled ? 'true' : 'false');
            if (window.webcamFeedSfx) window.webcamFeedSfx.play('click');
            this.renderFrame();
        },

        toggleInteractionTool(tool) {
            if (tool === 'tripwire' && this._interactionTool !== 'tripwire' && this.getTripwireLine()) {
                this.setTripwireLine(null);
                if (window.webcamFeedSfx) window.webcamFeedSfx.play('mask_remove');
                if (typeof window.showToast === 'function') window.showToast('Laser Tripwire cleared.', 2000, 'info');
                return;
            }
            this._interactionTool = (this._interactionTool === tool) ? 'normal' : tool;
            const stage = document.getElementById('webcam-feed-stage');
            if (stage) {
                stage.classList.toggle('is-masking', this._interactionTool === 'auto_mask' || this._interactionTool === 'tripwire');
            }
            if (window.webcamFeedSfx) window.webcamFeedSfx.play('click');
            if (typeof window.showToast === 'function') {
                if (this._interactionTool === 'auto_mask') {
                    window.showToast('🪄 Auto-Mask active — click any mirror, TV, or object to auto-trace its contour (or Middle-Click anytime).', 3600, 'info');
                } else if (this._interactionTool === 'tripwire') {
                    window.showToast('Tripwire mode — drag a line across the frame (saved on server for 24/7 monitoring).', 3400, 'info');
                }
            }
            this.renderFrame();
        },

        _getActiveServerTripwire() {
            const list = (this._lastSnapshot && Array.isArray(this._lastSnapshot.tripwires))
                ? this._lastSnapshot.tripwires
                : null;
            if (!list || !list.length) return null;
            const camId = String((this._wfHost && this._wfHost._getActiveCameraId ? this._wfHost._getActiveCameraId() : '') || '').trim().toLowerCase();
            return list.find((tw) => tw && tw.enabled !== false && (
                !String(tw.camera_id || '').trim() || String(tw.camera_id || '').trim().toLowerCase() === camId
            )) || null;
        },

        getTripwireLine() {
            const srv = this._getActiveServerTripwire();
            if (srv && Array.isArray(srv.p1) && Array.isArray(srv.p2)) {
                return [srv.p1, srv.p2];
            }
            try {
                const camKey = (this._wfHost && this._wfHost.camInstanceId) || 'webcam_feed_pro';
                const raw = localStorage.getItem(`${LS_KEYS.TRIPWIRE}_${camKey}`);
                if (!raw) return null;
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed) && parsed.length === 2) {
                    // One-time migration from legacy localStorage to server-side vision.yaml
                    if (this._lastSnapshot && Array.isArray(this._lastSnapshot.tripwires) && !this._twMigrated) {
                        this._twMigrated = true;
                        this.setTripwireLine(parsed, true);
                    }
                    return parsed;
                }
            } catch (_) {}
            return null;
        },

        async setTripwireLine(line, silent = false) {
            const camKey = (this._wfHost && this._wfHost.camInstanceId) || 'webcam_feed_pro';
            const camId = String((this._wfHost && this._wfHost._getActiveCameraId ? this._wfHost._getActiveCameraId() : '') || '').trim();
            const camLabel = String((this._wfHost && this._wfHost.camCode) || 'CAM-01').trim();
            if (!line) {
                const existing = this._getActiveServerTripwire();
                localStorage.removeItem(`${LS_KEYS.TRIPWIRE}_${camKey}`);
                if (existing && existing.id) {
                    try {
                        const res = await fetch(`/api/ext/vision_core/tripwires/${encodeURIComponent(existing.id)}`, { method: 'DELETE' });
                        const data = await res.json();
                        if (res.ok && data.ok) {
                            this._lastSnapshot = this._lastSnapshot || { ok: true };
                            this._lastSnapshot.tripwires = data.tripwires || [];
                            this._lastSnapshot.tripwire_status = data.tripwire_status || null;
                        }
                    } catch (_) {}
                }
                this.renderFrame();
                return;
            }
            localStorage.removeItem(`${LS_KEYS.TRIPWIRE}_${camKey}`);
            try {
                const res = await fetch('/api/ext/vision_core/tripwires/set', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        id: `tw_${camKey}`,
                        camera_id: camId,
                        label: `${camLabel} Tripwire`,
                        p1: line[0],
                        p2: line[1],
                        enabled: true,
                        watch_motion: true,
                        watch_objects: true,
                        watch_faces: true,
                    }),
                });
                const data = await res.json();
                if (res.ok && data.ok) {
                    this._lastSnapshot = this._lastSnapshot || { ok: true };
                    this._lastSnapshot.tripwires = data.tripwires || [];
                    this._lastSnapshot.tripwire_status = data.tripwire_status || null;
                    if (!silent && typeof window.showToast === 'function') {
                        const st = data.tripwire_status || {};
                        if (st.server_active) {
                            window.showToast('Laser Tripwire armed 24/7 on server (active even if browser closes).', 3200, 'info');
                        } else {
                            const why = st.reason === 'shutter_closed' ? 'Optical Shutter is closed'
                                : (st.reason === 'incognito' ? 'Incognito mode is active'
                                : (st.reason === 'vision_disabled' ? 'Vision Core is disabled'
                                : 'enable Track Objects (YOLO) or Face Tracking'));
                            window.showToast(`Tripwire saved on server, currently paused (${why}).`, 3800, 'warning');
                        }
                    }
                }
            } catch (_) {}
            this.renderFrame();
        },

        _onTripwireCrossed(info) {
            const now = Date.now();
            if (now - this._tripwireLastTriggerTs < 3500) return;
            this._tripwireLastTriggerTs = now;
            // Avoid duplicate event emission AND phantom local SFX when server-side 24/7 evaluator is active
            const twSt = this._lastSnapshot && this._lastSnapshot.tripwire_status;
            if (twSt && twSt.server_active) return;
            if (window.webcamFeedSfx) window.webcamFeedSfx.play('tripwire');
            fetch('/api/ext/vision_core/tripwire/trigger', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    target: (info && info.target) || 'Target',
                    direction: (info && info.direction) || 'crossed',
                    cam_code: (this._wfHost && this._wfHost.camCode) || 'CAM-01',
                    camera_id: (this._wfHost && this._wfHost._getActiveCameraId ? this._wfHost._getActiveCameraId() : ''),
                }),
            }).catch(() => {});
        },

        async setLiveProfile(profile) {
            const norm = ['quiet', 'balanced', 'live'].includes(profile) ? profile : 'balanced';
            try {
                const res = await fetch('/api/ext/vision_core/live/profile', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ reactivity_profile: norm }),
                });
                const data = await res.json();
                if (res.ok && data.ok) {
                    await this.fetchSnapshot();
                    if (typeof window.showToast === 'function') {
                        window.showToast(`Live Vision speed set to ${norm.toUpperCase()}`, 2200, 'info');
                    }
                }
            } catch (_) {}
        },

        toggleHud(forceVal) {
            const cur = this.getOptions().hudEnabled;
            const next = (typeof forceVal === 'boolean') ? forceVal : !cur;
            localStorage.setItem(LS_KEYS.ENABLED, String(next));
            if (next) {
                this.fetchSnapshot();
            }
            this._connectStream();
            this.renderFrame();
        },

        async setSubPref(kind, checked) {
            const map = {
                reticles: [LS_KEYS.RETICLES, 'show_face_reticles'],
                phantoms: [LS_KEYS.PHANTOMS, 'show_filtered_phantoms'],
                motionRegions: [LS_KEYS.MOTION_REGIONS, 'show_motion_regions'],
                objects: [LS_KEYS.OBJECTS, 'show_object_reticles'],
                personBody: [LS_KEYS.PERSON_BODY, 'show_person_body'],
                motion: [LS_KEYS.MOTION, 'show_motion_bar'],
                log: [LS_KEYS.LOG, 'show_event_log'],
            };
            const entry = map[kind];
            if (entry) {
                const [lsKey, serverKey] = entry;
                localStorage.setItem(lsKey, String(Boolean(checked)));
                if (this._serverHudCfg) {
                    this._serverHudCfg[serverKey] = Boolean(checked);
                }
                this.renderFrame();
                try {
                    const patch = {};
                    patch[serverKey] = Boolean(checked);
                    await fetch('/api/ext/vision_core/config', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ optical_hud: patch }),
                    });
                    if (kind === 'objects' && checked) {
                        const stRes = await fetch('/api/ext/vision_core/object-models/status');
                        const stData = await stRes.json();
                        if (stData.object_model && !stData.object_model.ready) {
                            await fetch('/api/ext/vision_core/object-models/download', { method: 'POST' });
                            if (typeof window.showToast === 'function') {
                                window.showToast('Downloading YOLOv8n ONNX (12.2 MB) for local object reticles...', 3500, 'info');
                            }
                        }
                    }
                    await this.fetchSnapshot();
                } catch (_) {}
            } else {
                this.renderFrame();
            }
        },

        clearLog() {
            if (window.webcamFeedHudTicker) {
                window.webcamFeedHudTicker.clear();
            }
        },

        toggleLogStriped(checked) {
            const on = Boolean(checked);
            try { localStorage.setItem(LS_KEYS.LOG_STRIPED, on ? 'true' : 'false'); } catch (_) {}
            const logBox = document.getElementById('webcam-feed-monitor-log');
            if (logBox) logBox.classList.toggle('striped-rows', on);
            this.renderFrame();
        },

        onTransformChange() {
            if (this.getOptions().hudEnabled && window.webcamFeedHudOverlay) {
                window.webcamFeedHudOverlay.render(this._lastSnapshot, this.getOptions());
            }
        },

        init(wfHost) {
            this._wfHost = wfHost || null;
            this._logHeightPx = Number(localStorage.getItem(LS_KEYS.LOG_H) || 0) || 0;
            this._logCollapsed = localStorage.getItem(LS_KEYS.LOG_COLLAPSED) === 'true';
            this._bindLogHeightResizer();
            this._applyLogHeight();
            this._bindStageMaskEvents();
            const widget = document.getElementById('webcam-feed-widget');
            if (widget && typeof ResizeObserver !== 'undefined' && !this._resizeObs) {
                this._resizeObs = new ResizeObserver(() => this.renderFrame());
                this._resizeObs.observe(widget);
            }
            this._connectStream();
            this.renderFrame();
            if (!this._unloadBound) {
                this._unloadBound = true;
                const cleanup = () => this._disconnectStream();
                window.addEventListener('pagehide', cleanup);
                window.addEventListener('beforeunload', cleanup);
            }
        },
    };

    Object.assign(
        controller,
        window.WebcamFeedHudStreamMixin || {},
        window.WebcamFeedHudLayoutMixin || {},
        window.WebcamFeedHudMasksMixin || {}
    );

    window.webcamFeedHud = controller;
})();
