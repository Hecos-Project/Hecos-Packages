/* webcam_feed_pro/static/js/wf_remote.js
 * Real-time AI & Slash Command execution bridge for Webcam Feed Pro.
 * Receives commands via VisionMonitor SSE/poll stream, matches target camera
 * (CAM-XX, custom name, device, or primary), executes widget actions, and
 * posts ACK + live state back to /api/ext/vision_core/widget-command/ack.
 */
(function () {
    'use strict';
    if (window._wfRemoteBound) return;
    window._wfRemoteBound = true;

    const _seenCmdIds = new Set();

    function _wf() {
        return window.webcamFeed || null;
    }

    function _hud() {
        return window.webcamFeedHud || null;
    }

    function _collectState() {
        const wf = _wf();
        if (!wf) return {};
        const hud = _hud();
        const hudOpts = hud && typeof hud.getOptions === 'function' ? hud.getOptions() : {};
        const devSel = wf.$('webcam-feed-device-select');
        const audSel = wf.$('webcam-feed-audio-select');
        const devices = devSel
            ? [...devSel.options].map(o => ({ value: o.value, label: o.text }))
            : [];
        const audioDevices = audSel
            ? [...audSel.options].map(o => ({ value: o.value, label: o.text }))
            : [];
        return {
            widget_instance: wf.camInstanceId || 'webcam_feed_pro',
            cam_number: Number(wf.camNumber || 1),
            cam_code: wf.camCode || 'CAM-01',
            cam_display_name: wf.camDisplayName || 'Camera 1',
            is_live: Boolean(wf.isLive),
            active_vision_cam_id: wf.activeVisionCamId || '',
            active_device_id: devSel ? (devSel.value || '') : '',
            active_device_label: (devSel && devSel.selectedOptions && devSel.selectedOptions[0]) ? devSel.selectedOptions[0].text : '',
            view_mode: wf._viewMode || 'live',
            zoom: Number(wf.zoom || 1.0),
            fit_mode: wf.fitMode || 'contain',
            mirror: Boolean(wf.mirror),
            recording: Boolean(wf._recActive),
            recording_audio: Boolean(wf.$('webcam-feed-rec-audio')?.checked),
            recording_osd: Boolean(wf.$('webcam-feed-rec-osd')?.checked ?? true),
            audio_device_id: audSel ? (audSel.value || '') : '',
            video_collapsed: Boolean(wf._videoCollapsed),
            log_collapsed: Boolean(hud && hud._logCollapsed),
            clips_open: Boolean(wf._clipsOpen),
            clips_view_mode: wf._clipsViewMode || 'list',
            hud_enabled: Boolean(hudOpts.hudEnabled),
            hud_layout: hud && typeof hud.getLayoutMode === 'function' ? hud.getLayoutMode() : 'auto',
            optical_mode: hudOpts.opticalMode || 'normal',
            hud_palette: hudOpts.hudPalette || 'auto',
            show_trails: Boolean(hudOpts.showTrails),
            show_telemetry: Boolean(hudOpts.showTelemetry),
            mask_privacy_blur: Boolean(hudOpts.maskPrivacyBlur),
            sfx_enabled: Boolean(window.webcamFeedSfx && window.webcamFeedSfx.isEnabled()),
            tripwire_active: Boolean(hudOpts.tripwireLine),
            available_devices: devices,
            available_audio_devices: audioDevices,
        };
    }

    async function _pushState() {
        const st = _collectState();
        if (!st.widget_instance) return;
        try {
            await fetch('/api/ext/vision_core/widget-state', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ widget_instance: st.widget_instance, state: st }),
            });
        } catch (_) {}
    }

    function _matchesTarget(target) {
        const wf = _wf();
        if (!wf) return false;
        const raw = String(target || '').trim().toLowerCase();
        if (!raw) {
            return Number(wf.camNumber || 1) === 1 || wf.camInstanceId === 'webcam_feed_pro' || wf.camInstanceId === 'webcam_feed';
        }
        if (raw === 'all' || raw === '*') return true;

        const inst = String(wf.camInstanceId || '').toLowerCase();
        const code = String(wf.camCode || '').toLowerCase();
        const num = String(wf.camNumber || '1');
        const name = String(wf.camDisplayName || '').toLowerCase();
        const vcam = String(wf.activeVisionCamId || '').toLowerCase();

        if (raw === inst || raw === code || raw === num || raw === `cam${num}` || raw === `cam-${num}` || raw === `cam_${num}` || raw === `cam-0${num}` || raw === `camera ${num}`) {
            return true;
        }
        if (vcam && (raw === vcam || raw === `vcam:${vcam}`)) return true;
        if (name && (name === raw || name.includes(raw))) return true;
        return false;
    }

    async function _ack(cmdId, ok, message, data) {
        const st = _collectState();
        try {
            await fetch('/api/ext/vision_core/widget-command/ack', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    cmd_id: cmdId,
                    ok: Boolean(ok),
                    message: String(message || ''),
                    data: data || {},
                    state: st,
                    widget_instance: st.widget_instance || 'webcam_feed_pro',
                }),
            });
        } catch (_) {}
    }

    async function _executeOne(cmd) {
        const wf = _wf();
        const hud = _hud();
        if (!wf) return { ok: false, message: 'Widget controller not initialized.' };

        const action = String(cmd.action || '').trim().toLowerCase();
        const p = cmd.params || {};

        if (action === 'state') {
            return { ok: true, message: 'State synced', data: _collectState() };
        }

        if (action === 'power') {
            const mode = String(p.mode || 'status').toLowerCase();
            if (mode === 'switch_device') {
                const sel = wf.$('webcam-feed-device-select');
                if (!sel) return { ok: false, message: 'Device selector missing' };
                const req = String(p.device_id || p.device_name || '').trim().toLowerCase();
                if (!req) return { ok: false, message: 'device_id or device_name is required' };
                const match = [...sel.options].find(o =>
                    o.value.toLowerCase() === req ||
                    o.value.toLowerCase() === `vcam:${req}` ||
                    o.text.toLowerCase().includes(req)
                );
                if (!match) {
                    return { ok: false, message: `Camera device '${req}' not found`, data: { available: [...sel.options].map(o => o.text) } };
                }
                sel.value = match.value;
                wf.onDeviceChange();
                return { ok: true, message: `Switched camera to ${match.text}`, data: { device: match.value, label: match.text } };
            }
            if (mode === 'start') {
                if (wf._viewMode === 'playback' && typeof wf.setViewMode === 'function') {
                    wf.setViewMode('live');
                }
                if (!wf.isLive) await wf.start({ isAutostart: false });
                return { ok: Boolean(wf.isLive), message: wf.isLive ? `${wf.camCode} live started` : 'Could not start camera' };
            }
            if (mode === 'stop') {
                wf.stop(true);
                return { ok: true, message: `${wf.camCode} stopped` };
            }
            if (mode === 'toggle') {
                if (wf.isLive) { wf.stop(true); return { ok: true, message: `${wf.camCode} stopped` }; }
                await wf.start({ isAutostart: false });
                return { ok: Boolean(wf.isLive), message: wf.isLive ? `${wf.camCode} started` : 'Could not start camera' };
            }
            return { ok: true, message: `${wf.camCode} (${wf.camDisplayName}) is ${wf.isLive ? 'LIVE' : 'OFFLINE'}`, data: _collectState() };
        }

        if (action === 'view') {
            const msgs = [];
            if (p.fit === true) {
                wf.fitCenter();
                msgs.push('view reset to 1.0x FIT');
            } else {
                if (typeof p.zoom === 'number' && Number.isFinite(p.zoom)) {
                    wf.zoom = Math.max(1.0, Math.round(p.zoom * 100) / 100);
                    wf._clampPan();
                    localStorage.setItem(wf.KEY_ZOOM, String(wf.zoom));
                    wf._applyTransform();
                    msgs.push(`zoom ${wf.zoom.toFixed(2)}x`);
                } else if (typeof p.zoom_delta === 'number' && Number.isFinite(p.zoom_delta)) {
                    wf.adjustZoom(p.zoom_delta);
                    msgs.push(`zoom ${wf.zoom.toFixed(2)}x`);
                }
                if (p.framing === 'cover' || p.framing === 'contain') {
                    wf.setFitMode(p.framing);
                    msgs.push(`framing ${p.framing}`);
                }
            }
            if (typeof p.mirror === 'boolean') {
                const cb = wf.$('webcam-feed-mirror');
                if (cb) cb.checked = p.mirror;
                wf.toggleMirror(p.mirror);
                msgs.push(`mirror ${p.mirror ? 'ON' : 'OFF'}`);
            }
            if (typeof p.video_collapse === 'boolean' && typeof wf._setVideoCollapsed === 'function') {
                wf._setVideoCollapsed(p.video_collapse, true);
                msgs.push(p.video_collapse ? 'video collapsed' : 'video expanded');
            } else if (p.fit_video === true && typeof wf.fitTightToVideo === 'function') {
                wf.fitTightToVideo();
                msgs.push('video height fitted tightly');
            } else if (typeof p.video_height === 'number' && p.video_height >= 56 && typeof wf._applyStageHeight === 'function') {
                wf._videoCollapsed = false;
                wf._stageHeightPx = Math.round(p.video_height);
                localStorage.setItem(wf.KEY_STAGE_H, String(wf._stageHeightPx));
                wf._applyStageHeight();
                msgs.push(`video height ${wf._stageHeightPx}px`);
            }
            if (hud) {
                if (typeof p.log_collapse === 'boolean' && typeof hud._setLogCollapsed === 'function') {
                    hud._setLogCollapsed(p.log_collapse, true);
                    msgs.push(p.log_collapse ? 'logs collapsed' : 'logs expanded');
                } else if (p.log_reset === true && typeof hud.resetLogHeight === 'function') {
                    hud.resetLogHeight();
                    msgs.push('log height auto-fill');
                } else if (typeof p.log_height === 'number' && p.log_height >= 36 && typeof hud._applyLogHeight === 'function') {
                    hud._logCollapsed = false;
                    hud._logHeightPx = Math.round(p.log_height);
                    localStorage.setItem('hecos_wf_log_h', String(hud._logHeightPx));
                    hud._applyLogHeight();
                    msgs.push(`log height ${hud._logHeightPx}px`);
                }
                if (p.layout && ['auto', 'side', 'stack_top', 'stack_bottom'].includes(String(p.layout))) {
                    hud.setLayoutMode(String(p.layout));
                    msgs.push(`layout ${p.layout}`);
                }
            }
            return { ok: true, message: msgs.length ? msgs.join(', ') : 'View updated', data: _collectState() };
        }

        if (action === 'capture_photo') {
            if (!wf.isLive) {
                await wf.start({ isAutostart: false });
                await new Promise(r => setTimeout(r, 450));
            }
            if (typeof wf.takeSnapshot !== 'function') {
                return { ok: false, message: 'Snapshot module unavailable' };
            }
            const snap = wf.takeSnapshot();
            if (!snap) return { ok: false, message: 'Could not capture frame (camera inactive or not ready)' };
            let attached = false;
            if (p.send_to_chat !== false && typeof wf.sendSnapshotToChat === 'function') {
                await wf.sendSnapshotToChat();
                attached = true;
            }
            return {
                ok: true,
                message: attached
                    ? `Captured ${snap.filename} (${snap.width}x${snap.height}) and sent to chat`
                    : `Captured ${snap.filename} (${snap.width}x${snap.height})`,
                data: { filename: snap.filename, width: snap.width, height: snap.height, sent_to_chat: attached },
            };
        }

        if (action === 'recording') {
            const isVlog = Boolean(p.vlog) || String(p.trigger || '').toLowerCase() === 'vlog';
            if (typeof p.osd === 'boolean') {
                const osdChk = wf.$('webcam-feed-rec-osd');
                if (osdChk) osdChk.checked = p.osd;
                if (typeof wf.toggleRecOsdPref === 'function') wf.toggleRecOsdPref();
            }
            const effAudio = (typeof p.audio === 'boolean') ? p.audio : (isVlog ? true : null);
            if (typeof effAudio === 'boolean') {
                const audChk = wf.$('webcam-feed-rec-audio');
                if (audChk) audChk.checked = effAudio;
                if (typeof wf.toggleRecAudioPref === 'function') wf.toggleRecAudioPref();
            }
            if (p.audio_device) {
                const audSel = wf.$('webcam-feed-audio-select');
                if (audSel) {
                    const req = String(p.audio_device).toLowerCase();
                    const opt = [...audSel.options].find(o => o.value.toLowerCase() === req || o.text.toLowerCase().includes(req));
                    if (opt) {
                        audSel.value = opt.value;
                        if (typeof wf.onAudioDeviceChange === 'function') wf.onAudioDeviceChange();
                    }
                }
            }
            const recOpts = {
                trigger: isVlog ? 'vlog' : (String(p.trigger || 'manual').trim().toLowerCase() || 'manual'),
                title: String(p.title || '').trim(),
                tags: Array.isArray(p.tags) ? p.tags : (isVlog ? ['vlog'] : []),
            };
            const mode = String(p.mode || 'status').toLowerCase();
            if (mode === 'start') {
                if (!wf.isLive) {
                    await wf.start({ isAutostart: false });
                    await new Promise(r => setTimeout(r, 450));
                }
                if (!wf._recActive && typeof wf.startRecording === 'function') {
                    await wf.startRecording(recOpts);
                }
                const kindLbl = isVlog ? (recOpts.title ? `VLOG "${recOpts.title}"` : 'VLOG') : 'Recording';
                return { ok: Boolean(wf._recActive), message: wf._recActive ? `${kindLbl} started on ${wf.camCode}` : 'Failed to start recording' };
            }
            if (mode === 'stop') {
                const wasActive = Boolean(wf._recActive);
                if (wasActive && typeof wf.stopRecording === 'function') {
                    await wf.stopRecording();
                }
                return {
                    ok: true,
                    message: wasActive ? `Recording stopped on ${wf.camCode}` : `No active recording on ${wf.camCode}`,
                    data: { was_active: wasActive },
                };
            }
            if (mode === 'toggle') {
                if (wf._recActive && typeof wf.stopRecording === 'function') await wf.stopRecording();
                else if (typeof wf.startRecording === 'function') await wf.startRecording(recOpts);
                return { ok: true, message: wf._recActive ? `Recording started on ${wf.camCode}` : `Recording stopped on ${wf.camCode}` };
            }
            return { ok: true, message: wf._recActive ? `Recording active on ${wf.camCode}` : `Recorder idle on ${wf.camCode}`, data: _collectState() };
        }

        if (action === 'playback') {
            const sub = String(p.action || '').toLowerCase();
            const mode = String(p.mode || '').toLowerCase();
            if ((mode === 'live' || sub === 'live' || sub === 'off') && typeof wf.setViewMode === 'function') {
                wf.setViewMode('live');
                if (!wf.isLive && typeof wf.start === 'function') {
                    await wf.start({ isAutostart: false });
                }
                return { ok: true, message: `${wf.camCode} switched to LIVE mode` };
            }
            if ((mode === 'playback' || sub === 'on' || sub === 'latest' || p.filename || sub === 'next' || sub === 'prev' || sub === 'pause' || sub === 'play' || sub === 'resume' || typeof p.speed === 'number' || sub === 'info') && typeof wf.setViewMode === 'function') {
                if (wf._viewMode !== 'playback') {
                    wf.setViewMode('playback');
                    await new Promise(r => setTimeout(r, 200));
                }
                if (typeof wf.loadPlaybackClips === 'function') {
                    await wf.loadPlaybackClips(false);
                }
            }
            if (p.filename && typeof wf.playClip === 'function') {
                await wf.playClip(String(p.filename));
                return { ok: true, message: `Playing ${p.filename}` };
            }
            if ((sub === 'latest' || sub === 'on' || mode === 'playback') && wf._pbClips && wf._pbClips.length) {
                if (typeof wf._loadClipAtIndex === 'function') {
                    wf._loadClipAtIndex(0, true);
                } else if (typeof wf.playClip === 'function') {
                    await wf.playClip(wf._pbClips[0]);
                }
                return { ok: true, message: `Playing latest clip: ${wf._pbClips[0].filename}` };
            }
            if (sub === 'next' && typeof wf.playNextClip === 'function') {
                wf.playNextClip();
                return { ok: true, message: 'Playing older clip' };
            }
            if (sub === 'prev' && typeof wf.playPrevClip === 'function') {
                wf.playPrevClip();
                return { ok: true, message: 'Playing newer clip' };
            }
            if (sub === 'pause') {
                wf.$('webcam-feed-playback-video')?.pause?.();
                return { ok: true, message: 'Playback paused' };
            }
            if (sub === 'play' || sub === 'resume') {
                const pbVid = wf.$('webcam-feed-playback-video');
                if (pbVid && (!pbVid.getAttribute('src') || wf._pbIndex < 0) && wf._pbClips && wf._pbClips.length) {
                    wf._loadClipAtIndex(0, true);
                    return { ok: true, message: `Playing ${wf._pbClips[0].filename}` };
                }
                if (pbVid) {
                    pbVid.play().catch(() => {
                        pbVid.muted = true;
                        pbVid.play().catch(() => {});
                    });
                }
                return { ok: true, message: 'Playback playing' };
            }
            if (typeof p.speed === 'number' && typeof wf.setPlaybackSpeed === 'function') {
                wf.setPlaybackSpeed(p.speed);
                return { ok: true, message: `Playback speed set to ${p.speed}x` };
            }
            if (sub === 'clips_open' || sub === 'clips_close') {
                const wantOpen = (sub === 'clips_open');
                if (Boolean(wf._clipsOpen) !== wantOpen && typeof wf.toggleClipsDrawer === 'function') {
                    wf.toggleClipsDrawer();
                }
                return { ok: true, message: wantOpen ? 'Recordings drawer opened' : 'Recordings drawer closed' };
            }
            if ((p.clips_view === 'cards' || p.clips_view === 'list') && typeof wf.setClipsViewMode === 'function') {
                wf.setClipsViewMode(p.clips_view);
                if (!wf._clipsOpen && typeof wf.toggleClipsDrawer === 'function') wf.toggleClipsDrawer();
                return { ok: true, message: `Recordings view switched to ${p.clips_view}` };
            }
            if (sub === 'info' && typeof wf.showCurrentClipSpecs === 'function') {
                wf.showCurrentClipSpecs();
                return { ok: true, message: 'Showing clip technical specs' };
            }
            return { ok: true, message: `${wf.camCode} playback updated` };
        }

        if (action === 'hud') {
            if (!hud) return { ok: false, message: 'HUD controller unavailable' };
            if (typeof p.enabled === 'boolean') hud.toggleHud(p.enabled);
            if (typeof p.reticles === 'boolean') await hud.setSubPref('reticles', p.reticles);
            if (typeof p.phantoms === 'boolean') await hud.setSubPref('phantoms', p.phantoms);
            if (typeof p.motion_regions === 'boolean') await hud.setSubPref('motionRegions', p.motion_regions);
            if (typeof p.objects === 'boolean') await hud.setSubPref('objects', p.objects);
            if (typeof p.motion === 'boolean') await hud.setSubPref('motion', p.motion);
            if (typeof p.log === 'boolean') await hud.setSubPref('log', p.log);
            if (p.clear_log === true) hud.clearLog();
            if (typeof p.optical_mode === 'string' && p.optical_mode && typeof hud.setOpticalMode === 'function') {
                hud.setOpticalMode(p.optical_mode, true);
            }
            if (typeof p.hud_palette === 'string' && p.hud_palette && typeof hud.setHudPalette === 'function') {
                hud.setHudPalette(p.hud_palette);
            }
            if (typeof p.trails === 'boolean' && typeof hud.setVisualFlag === 'function') {
                hud.setVisualFlag('trails', p.trails);
            }
            if (typeof p.telemetry === 'boolean' && typeof hud.setVisualFlag === 'function') {
                hud.setVisualFlag('telemetry', p.telemetry);
            }
            if (typeof p.mask_blur === 'boolean' && typeof hud.setVisualFlag === 'function') {
                hud.setVisualFlag('maskBlur', p.mask_blur);
            }
            if (typeof p.sfx === 'boolean' && window.webcamFeedSfx) {
                window.webcamFeedSfx.setEnabled(p.sfx);
                hud.renderFrame();
            }
            if (p.clear_tripwire === true && typeof hud.setTripwireLine === 'function') {
                hud.setTripwireLine(null);
            }
            return { ok: true, message: 'HUD settings updated', data: _collectState() };
        }

        if (action === 'rename') {
            const nextName = String(p.display_name || p.name || '').trim();
            if (!nextName) return { ok: false, message: 'display_name is required' };
            await wf.saveCameraName(nextName);
            return { ok: true, message: `Renamed ${wf.camCode} to ${wf.camDisplayName}`, data: _collectState() };
        }

        return { ok: false, message: `Unknown widget command action: ${action}` };
    }

    window.webcamFeedRemote = {
        collectState: _collectState,
        pushState: _pushState,
        async handleCommands(commands) {
            if (!Array.isArray(commands) || !commands.length) return;
            for (const cmd of commands) {
                if (!cmd || !cmd.cmd_id || _seenCmdIds.has(cmd.cmd_id)) continue;
                _seenCmdIds.add(cmd.cmd_id);
                if (_seenCmdIds.size > 200) {
                    const first = _seenCmdIds.values().next().value;
                    _seenCmdIds.delete(first);
                }
                const isGlobalRecStop =
                    String(cmd.action || '').toLowerCase() === 'recording' &&
                    String(cmd.params?.mode || '').toLowerCase() === 'stop' &&
                    !String(cmd.target || '').trim() &&
                    Boolean(_wf()?._recActive);
                const isGlobalReturnLive =
                    String(cmd.action || '').toLowerCase() === 'playback' &&
                    (String(cmd.params?.mode || '').toLowerCase() === 'live' || String(cmd.params?.action || '').toLowerCase() === 'live') &&
                    !String(cmd.target || '').trim() &&
                    _wf()?._viewMode === 'playback';
                if (!isGlobalRecStop && !isGlobalReturnLive && !_matchesTarget(cmd.target)) continue;
                try {
                    const res = await _executeOne(cmd);
                    await _ack(cmd.cmd_id, res.ok !== false, res.message, res.data);
                } catch (err) {
                    await _ack(cmd.cmd_id, false, err?.message || 'Execution failed', {});
                }
            }
        },
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => setTimeout(_pushState, 600));
    } else {
        setTimeout(_pushState, 600);
    }
    setInterval(_pushState, 25000);
})();
