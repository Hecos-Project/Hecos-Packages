/**
 * lists_widget_mic.js
 * Voice dictation module for Lists Manager widget.
 * Reuses Hecos core /api/audio/transcribe, /static/js/audio_encoder.js,
 * and window.HecosAudioBus for cross-tab mic & TTS coordination,
 * plus live config sync from /hecos/api/plugins/lists/config.
 */
(function (global) {
    'use strict';

    function tr(key, fallback) {
        return (global.LW_I18N && global.LW_I18N[key]) || (global.I18N && global.I18N[key]) || fallback;
    }

    const micCtrl = {
        _stream: null,
        _recorder: null,
        _chunks: [],
        _audioCtx: null,
        _state: 'idle', // 'idle' | 'listening' | 'transcribing'
        _cfg: {
            voice_auto_add: false,
            voice_split_items: true,
            voice_language: 'auto'
        },

        async loadConfig() {
            try {
                const res = await fetch('/hecos/api/plugins/lists/config', { cache: 'no-store' });
                const data = await res.json();
                if (data && data.ok && data.config) {
                    this.applyConfig(data.config);
                }
            } catch (_) {}
        },

        applyConfig(cfg) {
            if (!cfg || typeof cfg !== 'object') return;
            this._cfg = {
                voice_auto_add: Boolean(cfg.voice_auto_add),
                voice_split_items: cfg.voice_split_items !== false,
                voice_language: String(cfg.voice_language || 'auto')
            };
            this._updateButtonTooltip();
        },

        _btn() { return document.getElementById('lw-mic-btn'); },
        _input() { return document.getElementById('lw-add-input'); },

        _updateButtonTooltip() {
            const btn = this._btn();
            if (!btn || this._state !== 'idle') return;
            const modeHint = this._cfg.voice_auto_add
                ? tr('lists_mic_tip_instant', 'Voice input (auto-adds directly to list)')
                : tr('lists_mic_tip_review', 'Voice input (fills box for review)');
            btn.title = modeHint;
        },

        _setState(next) {
            this._state = next;
            const btn = this._btn();
            const inp = this._input();
            if (btn) {
                btn.classList.remove('is-listening', 'is-transcribing');
                if (next === 'listening') {
                    btn.classList.add('is-listening');
                    btn.innerHTML = '<i class="fas fa-microphone-lines"></i>';
                    btn.title = tr('lists_mic_stop_tip', 'Listening… click to stop & transcribe');
                } else if (next === 'transcribing') {
                    btn.classList.add('is-transcribing');
                    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
                    btn.title = tr('lists_mic_busy_tip', 'Transcribing voice…');
                } else {
                    btn.innerHTML = '<i class="fas fa-microphone"></i>';
                    this._updateButtonTooltip();
                }
            }
            if (inp) {
                if (next === 'listening') {
                    if (!inp.dataset.origPh) inp.dataset.origPh = inp.placeholder;
                    inp.placeholder = tr('lists_mic_listening_ph', 'Listening… click mic to stop');
                } else if (next === 'transcribing') {
                    if (!inp.dataset.origPh) inp.dataset.origPh = inp.placeholder;
                    inp.placeholder = tr('lists_mic_transcribing_ph', 'Transcribing voice…');
                } else if (inp.dataset.origPh) {
                    inp.placeholder = inp.dataset.origPh;
                    delete inp.dataset.origPh;
                }
            }
        },

        _stopTracks() {
            if (this._stream) {
                try { this._stream.getTracks().forEach(t => t.stop()); } catch (_) {}
                this._stream = null;
            }
        },

        cancelRecording() {
            if (this._state !== 'listening' || !this._recorder) return;
            this._chunks = [];
            try {
                this._recorder.onstop = null;
                this._recorder.stop();
            } catch (_) {}
            this._stopTracks();
            this._setState('idle');
        },

        async toggle() {
            if (this._state === 'transcribing') return;
            if (this._state === 'listening') {
                this.stopAndTranscribe();
                return;
            }
            await this.start();
        },

        async start() {
            const btn = this._btn();
            if (btn && btn.disabled) return;
            if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
                this._showError(tr('lists_mic_unavailable', 'Microphone API unavailable in this browser.'));
                return;
            }

            if (global.HecosAudioBus) {
                global.HecosAudioBus.stopAll('lists_widget_mic');
                global.HecosAudioBus.claimMic('lists_widget_mic');
            }

            try {
                this._stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
            } catch (_) {
                this._showError(tr('lists_mic_denied', 'Microphone permission denied.'));
                return;
            }

            this._chunks = [];
            const mime = (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/webm')) ? 'audio/webm' : '';
            try {
                this._recorder = mime ? new MediaRecorder(this._stream, { mimeType: mime }) : new MediaRecorder(this._stream);
            } catch (_) {
                this._stopTracks();
                this._showError(tr('lists_mic_unavailable', 'MediaRecorder unavailable.'));
                return;
            }

            this._recorder.ondataavailable = (ev) => {
                if (ev.data && ev.data.size > 0) this._chunks.push(ev.data);
            };
            this._recorder.onstop = () => this._processRecordedChunks();
            this._recorder.start();
            this._setState('listening');
        },

        stopAndTranscribe() {
            if (this._state !== 'listening' || !this._recorder) return;
            this._setState('transcribing');
            try {
                this._recorder.stop();
            } catch (_) {
                this._stopTracks();
                this._setState('idle');
            }
        },

        async _processRecordedChunks() {
            this._stopTracks();
            if (!this._chunks.length) {
                this._setState('idle');
                return;
            }
            const mime = (this._recorder && this._recorder.mimeType) || 'audio/webm';
            const blob = new Blob(this._chunks, { type: mime });
            this._chunks = [];

            try {
                const wavBlob = await this._toWavBlob(blob);
                const fd = new FormData();
                fd.append('audio_file', wavBlob, 'speech.wav');
                fd.append('language', this._cfg.voice_language || 'auto');

                const res = await fetch('/api/audio/transcribe', { method: 'POST', body: fd });
                const data = await res.json();
                if (data && data.ok && data.text) {
                    await this.handleTranscribedText(data.text);
                } else if (data && data.ok && !data.text) {
                    this._showError(tr('lists_mic_empty', 'No speech recognized — try speaking closer.'));
                } else if (data && !data.ok && data.error) {
                    this._showError(data.error);
                }
            } catch (e) {
                console.error('[LW Mic] transcribe error:', e);
                this._showError(tr('lists_mic_err', 'Voice transcription failed.'));
            } finally {
                this._setState('idle');
            }
        },

        async _toWavBlob(blob) {
            if (typeof global._audioBufferToWav === 'function') {
                const arr = await blob.arrayBuffer();
                if (!this._audioCtx) {
                    const AudioCtx = global.AudioContext || global.webkitAudioContext;
                    this._audioCtx = new AudioCtx();
                }
                const audioBuf = await this._audioCtx.decodeAudioData(arr);
                return global._audioBufferToWav(audioBuf);
            }
            return blob;
        },

        async handleTranscribedText(rawText) {
            const clean = String(rawText || '').trim();
            if (!clean) return;

            await this.loadConfig();

            if (this._cfg.voice_auto_add && typeof global._lwAddItemsBatch === 'function') {
                const items = this._cfg.voice_split_items
                    ? clean.split(/\s*[,;\n]+\s*/).map(s => s.trim()).filter(Boolean)
                    : [clean];
                if (items.length > 0) {
                    await global._lwAddItemsBatch(items);
                }
                return;
            }

            const inp = this._input();
            if (inp) {
                inp.value = inp.value ? `${inp.value.trim()} ${clean}` : clean;
                inp.dispatchEvent(new Event('input', { bubbles: true }));
                inp.focus();
            }
        },

        _showError(msg) {
            const inp = this._input();
            if (!inp) return;
            const prev = inp.dataset.origPh || inp.placeholder;
            inp.placeholder = msg;
            setTimeout(() => {
                if (this._state === 'idle') inp.placeholder = prev;
            }, 3000);
        }
    };

    if (global.HecosAudioBus && typeof global.HecosAudioBus.onMicClaim === 'function') {
        global.HecosAudioBus.onMicClaim((msg) => {
            if (msg && msg.owner !== 'lists_widget_mic' && micCtrl._state === 'listening') {
                micCtrl.cancelRecording();
            }
        });
    }

    try {
        if (typeof BroadcastChannel !== 'undefined') {
            const ch = new BroadcastChannel('hecos_lists_cfg');
            ch.onmessage = (ev) => {
                if (ev && ev.data && ev.data.type === 'lists_cfg_updated') {
                    micCtrl.applyConfig(ev.data.config);
                }
            };
        }
    } catch (_) {}

    global.addEventListener('focus', () => micCtrl.loadConfig());
    global._lwMic = micCtrl;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => micCtrl.loadConfig());
    } else {
        micCtrl.loadConfig();
    }
})(window);
