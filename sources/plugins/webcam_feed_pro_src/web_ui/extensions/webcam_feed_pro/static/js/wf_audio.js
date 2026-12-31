/* webcam_feed_pro/static/js/wf_audio.js
 * Phase 1 — Per-camera Audio Monitor (3 states: OFF · METER/MUTED · LISTEN)
 * Independent from Hecos sidebar `Mic IN` (server/PTT microphone).
 *  - Meter button (wave icon): opens camera mic MUTED so you can see live sound
 *    levels without outputting audio to speakers.
 *  - AUDIO button (speaker icon): toggles speaker playback (Listen ON/OFF).
 * Defaults to OFF/muted on load to avoid unexpected echo or open microphones.
 */
(function () {
    'use strict';

    window.WebcamFeedAudioMixin = {
        _camAudioStream: null,
        _camAudioCtx: null,
        _camAudioSource: null,
        _camAudioGain: null,
        _camAudioAnalyser: null,
        _camAudioBuf: null,
        _camAudioRaf: null,
        _camAudioMeterOn: false,
        _camAudioListening: false,
        _camAudioVolume: 0.85,

        _initCameraAudioUI () {
            try {
                const rawVol = parseFloat(localStorage.getItem(this.KEY_CAM_AUDIO_VOL || 'hecos_wf_cam_audio_vol'));
                if (Number.isFinite(rawVol)) this._camAudioVolume = Math.max(0.05, Math.min(1.0, rawVol));
            } catch (_) {}
            const volSlider = this.$('webcam-feed-cam-audio-vol');
            if (volSlider) volSlider.value = String(Math.round(this._camAudioVolume * 100));
            const volLbl = this.$('webcam-feed-cam-audio-vol-lbl');
            if (volLbl) volLbl.textContent = Math.round(this._camAudioVolume * 100) + '%';

            const autoChk = this.$('webcam-feed-cam-audio-autometer');
            if (autoChk) {
                try {
                    autoChk.checked = localStorage.getItem(this.KEY_CAM_AUDIO_AUTOMETER || 'hecos_wf_cam_audio_autometer') === 'true';
                } catch (_) {
                    autoChk.checked = false;
                }
            }
            this._syncCameraAudioUI(0);
        },

        saveCamAudioAutoMeterPref () {
            const chk = this.$('webcam-feed-cam-audio-autometer');
            try {
                localStorage.setItem(this.KEY_CAM_AUDIO_AUTOMETER || 'hecos_wf_cam_audio_autometer', chk && chk.checked ? 'true' : 'false');
            } catch (_) {}
        },

        maybeAutoStartCamAudioMeter () {
            try {
                if (localStorage.getItem(this.KEY_CAM_AUDIO_AUTOMETER || 'hecos_wf_cam_audio_autometer') === 'true') {
                    this.startCameraAudioStream({ listen: false });
                }
            } catch (_) {}
        },

        _syncCameraAudioUI (pct = 0) {
            const listenBtn = this.$('webcam-feed-cam-audio-btn');
            const listenIco = listenBtn ? listenBtn.querySelector('i') : null;
            const meterBtn = this.$('webcam-feed-cam-meter-btn');
            const fill = this.$('wf-mon-audio-fill');
            const val = this.$('wf-mon-audio-val');

            const streamOn = Boolean(this._camAudioStream && (this._camAudioMeterOn || this._camAudioListening));
            const listenOn = Boolean(streamOn && this._camAudioListening);
            const shown = streamOn ? Math.max(0, Math.min(100, Math.round(pct))) : 0;

            if (listenBtn) {
                listenBtn.classList.toggle('is-active', listenOn);
                listenBtn.classList.toggle('is-monitoring', streamOn && !listenOn);
                listenBtn.setAttribute('aria-pressed', listenOn ? 'true' : 'false');
                listenBtn.title = listenOn
                    ? 'Camera Audio Listen: ON (Click to mute speakers)'
                    : (streamOn
                        ? 'Meter active (MUTED) — Click to hear this camera on speakers'
                        : 'Camera Audio: OFF — Click to hear this camera live');
            }
            if (listenIco) {
                listenIco.className = listenOn ? 'fas fa-volume-high' : 'fas fa-volume-xmark';
            }
            if (meterBtn) {
                meterBtn.classList.toggle('is-active', streamOn);
                meterBtn.setAttribute('aria-pressed', streamOn ? 'true' : 'false');
                meterBtn.title = streamOn
                    ? 'Silent VU Meter: ON (Click to close camera audio stream)'
                    : 'Silent VU Meter: OFF (Click to monitor camera sound level MUTED)';
            }
            if (fill) {
                fill.style.width = shown + '%';
                fill.classList.toggle('is-hit', shown >= 68);
                fill.classList.toggle('is-muted-mon', streamOn && !listenOn);
            }
            if (val) {
                if (!streamOn) {
                    val.textContent = 'OFF';
                    val.style.color = '';
                } else if (listenOn) {
                    val.textContent = `${String(shown).padStart(2, ' ')}%`;
                    val.style.color = shown >= 68 ? '#f87171' : '#34d399';
                } else {
                    val.textContent = `${String(shown).padStart(2, ' ')}%`;
                    val.style.color = shown >= 68 ? '#fbbf24' : '#38bdf8';
                }
            }
        },

        setCameraAudioVolume (valPct) {
            const pct = Math.max(0, Math.min(100, parseInt(valPct, 10) || 0));
            this._camAudioVolume = pct / 100;
            try { localStorage.setItem(this.KEY_CAM_AUDIO_VOL || 'hecos_wf_cam_audio_vol', String(this._camAudioVolume)); } catch (_) {}
            const lbl = this.$('webcam-feed-cam-audio-vol-lbl');
            if (lbl) lbl.textContent = pct + '%';
            if (this._camAudioGain) {
                try { this._camAudioGain.gain.value = this._camAudioListening ? this._camAudioVolume : 0; } catch (_) {}
            }
        },

        async toggleCameraAudioMeter () {
            if (this._camAudioStream) {
                this.stopCameraAudio();
            } else {
                await this.startCameraAudioStream({ listen: false });
            }
        },

        async toggleCameraAudio () {
            if (!this._camAudioStream) {
                await this.startCameraAudioStream({ listen: true });
                return;
            }
            // Stream is already open: toggle speakers only (keep silent VU meter alive!)
            this._camAudioListening = !this._camAudioListening;
            if (this._camAudioGain) {
                try { this._camAudioGain.gain.value = this._camAudioListening ? this._camAudioVolume : 0; } catch (_) {}
            }
            this._syncCameraAudioUI(0);
            if (window.webcamFeedSfx && typeof window.webcamFeedSfx.play === 'function') {
                window.webcamFeedSfx.play('click');
            }
        },

        async startCameraAudio () {
            return this.startCameraAudioStream({ listen: true });
        },

        async startCameraAudioStream ({ listen = false } = {}) {
            if (this._camAudioStream) {
                this._camAudioMeterOn = true;
                this._camAudioListening = Boolean(listen);
                if (this._camAudioGain) {
                    try { this._camAudioGain.gain.value = this._camAudioListening ? this._camAudioVolume : 0; } catch (_) {}
                }
                this._syncCameraAudioUI(0);
                return true;
            }
            if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
                if (typeof this._notify === 'function') {
                    this._notify('Browser microphone API unavailable (requires HTTPS or localhost).', 'warning');
                }
                return false;
            }
            if (this.activeVisionCamId && listen) {
                if (typeof this._notify === 'function') {
                    this._notify('RTSP/server camera audio relay is planned for Phase 2 — using local browser microphone.', 'info');
                }
            }

            const sel = this.$('webcam-feed-audio-select');
            let devId = sel ? String(sel.value || '').trim() : '';
            if (!devId) {
                try { devId = String(localStorage.getItem(this.KEY_AUDIO_DEVICE || 'hecos_wf_audio_device') || '').trim(); } catch (_) {}
            }

            const audioConstraints = {
                echoCancellation: true,
                noiseSuppression: false,
                autoGainControl: true,
            };
            if (devId && devId !== 'default') {
                audioConstraints.deviceId = { ideal: devId };
            }

            try {
                const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false });
                const Ctx = window.AudioContext || window.webkitAudioContext;
                const ctx = new Ctx();
                if (ctx.state === 'suspended') {
                    try { await ctx.resume(); } catch (_) {}
                }
                const source = ctx.createMediaStreamSource(stream);
                const analyser = ctx.createAnalyser();
                analyser.fftSize = 256;
                analyser.smoothingTimeConstant = 0.6;
                const gain = ctx.createGain();
                gain.gain.value = listen ? this._camAudioVolume : 0;

                source.connect(analyser);
                analyser.connect(gain);
                gain.connect(ctx.destination);

                this._camAudioStream = stream;
                this._camAudioCtx = ctx;
                this._camAudioSource = source;
                this._camAudioAnalyser = analyser;
                this._camAudioGain = gain;
                this._camAudioBuf = new Uint8Array(analyser.fftSize);
                this._camAudioMeterOn = true;
                this._camAudioListening = Boolean(listen);

                if (typeof this.populateAudioDevices === 'function') {
                    this.populateAudioDevices({ allowProbe: false });
                }

                const tick = () => {
                    if (!this._camAudioStream || !this._camAudioAnalyser || !this._camAudioBuf) {
                        this._camAudioRaf = null;
                        this._syncCameraAudioUI(0);
                        return;
                    }
                    this._camAudioAnalyser.getByteTimeDomainData(this._camAudioBuf);
                    let sumSq = 0;
                    for (let i = 0; i < this._camAudioBuf.length; i++) {
                        const v = (this._camAudioBuf[i] - 128) / 128;
                        sumSq += v * v;
                    }
                    const rms = Math.sqrt(sumSq / this._camAudioBuf.length);
                    const pct = Math.min(100, rms * 280);
                    this._syncCameraAudioUI(pct);
                    this._camAudioRaf = requestAnimationFrame(tick);
                };
                this._camAudioRaf = requestAnimationFrame(tick);
                if (listen && window.webcamFeedSfx && typeof window.webcamFeedSfx.play === 'function') {
                    window.webcamFeedSfx.play('click');
                }
                return true;
            } catch (err) {
                this.stopCameraAudio();
                if (typeof this._notify === 'function') {
                    this._notify('Could not open camera audio: ' + (err && err.message ? err.message : err), 'error');
                }
                return false;
            }
        },

        stopCameraAudio () {
            this._camAudioMeterOn = false;
            this._camAudioListening = false;
            if (this._camAudioRaf !== null) {
                cancelAnimationFrame(this._camAudioRaf);
                this._camAudioRaf = null;
            }
            if (this._camAudioSource) {
                try { this._camAudioSource.disconnect(); } catch (_) {}
                this._camAudioSource = null;
            }
            if (this._camAudioAnalyser) {
                try { this._camAudioAnalyser.disconnect(); } catch (_) {}
                this._camAudioAnalyser = null;
            }
            if (this._camAudioGain) {
                try { this._camAudioGain.disconnect(); } catch (_) {}
                this._camAudioGain = null;
            }
            if (this._camAudioCtx) {
                try { this._camAudioCtx.close().catch(() => {}); } catch (_) {}
                this._camAudioCtx = null;
            }
            if (this._camAudioStream) {
                try { this._camAudioStream.getTracks().forEach((t) => t.stop()); } catch (_) {}
                this._camAudioStream = null;
            }
            this._camAudioBuf = null;
            this._syncCameraAudioUI(0);
        },

        async restartCameraAudioIfActive () {
            if (!this._camAudioStream) return;
            const wasListening = this._camAudioListening;
            this.stopCameraAudio();
            await this.startCameraAudioStream({ listen: wasListening });
        },
    };
})();
