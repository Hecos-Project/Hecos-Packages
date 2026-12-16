/* Hecos Simple Webcam Feed v1.0.0 — Lightweight Mirror Controller */
(function () {
    'use strict';
    if (window._simpleWebcamFeedInitDone) return;
    window._simpleWebcamFeedInitDone = true;

    const swf = {
        stream: null,
        isLive: false,
        mirror: true,
        _snapshot: null,
        _sending: false,
        _sentResetTimer: null,

        KEY_COLLAPSED: 'hecos_swf_collapsed',
        KEY_AUTOSTART: 'hecos_swf_autostart',
        KEY_DEVICE:    'hecos_swf_device',
        KEY_MIRROR:    'hecos_swf_mirror',

        $ (id) { return document.getElementById(id); },

        async init () {
            if (localStorage.getItem(this.KEY_COLLAPSED) === 'true') {
                this.$('swf-body')?.classList.add('is-collapsed');
                const ch = this.$('swf-chevron');
                if (ch) ch.style.transform = 'rotate(-90deg)';
            }
            this.mirror = localStorage.getItem(this.KEY_MIRROR) !== 'false';
            const autostart = localStorage.getItem(this.KEY_AUTOSTART) === 'true';

            if (this.$('swf-mirror')) this.$('swf-mirror').checked = this.mirror;
            if (this.$('swf-autostart')) this.$('swf-autostart').checked = autostart;

            this._applyMirror();
            this._updateUI();

            await this.populateDevices(autostart);
            if (autostart) await this.start(true);
        },

        toggleBody () {
            const body = this.$('swf-body');
            const ch = this.$('swf-chevron');
            if (!body) return;
            const collapsed = body.classList.toggle('is-collapsed');
            if (ch) ch.style.transform = collapsed ? 'rotate(-90deg)' : 'rotate(0deg)';
            localStorage.setItem(this.KEY_COLLAPSED, collapsed ? 'true' : 'false');
        },

        toggleSettings () {
            const panel = this.$('swf-settings');
            if (!panel) return;
            panel.style.display = (panel.style.display === 'flex') ? 'none' : 'flex';
        },

        toggleMirror (checked) {
            this.mirror = Boolean(checked);
            localStorage.setItem(this.KEY_MIRROR, this.mirror ? 'true' : 'false');
            this._applyMirror();
        },

        _applyMirror () {
            const video = this.$('swf-video');
            if (video) video.classList.toggle('is-mirrored', this.mirror);
        },

        saveAutostart () {
            localStorage.setItem(this.KEY_AUTOSTART, this.$('swf-autostart')?.checked ? 'true' : 'false');
        },

        async populateDevices (skipProbe = false) {
            const sel = this.$('swf-device-select');
            if (!sel || !navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
            try {
                let devices = await navigator.mediaDevices.enumerateDevices();
                let cams = devices.filter(d => d.kind === 'videoinput');
                if (!skipProbe && !this.isLive && cams.length > 0 && cams.every(c => !c.label) && navigator.mediaDevices.getUserMedia) {
                    try {
                        const tmp = await navigator.mediaDevices.getUserMedia({ video: true });
                        tmp.getTracks().forEach(t => t.stop());
                        devices = await navigator.mediaDevices.enumerateDevices();
                        cams = devices.filter(d => d.kind === 'videoinput');
                    } catch (_) {}
                }
                sel.innerHTML = '';
                if (!cams.length) {
                    sel.innerHTML = '<option value="">No camera found</option>';
                    return;
                }
                cams.forEach((c, i) => {
                    const opt = document.createElement('option');
                    opt.value = c.deviceId;
                    opt.text = c.label || `Camera ${i + 1}`;
                    sel.appendChild(opt);
                });
                const saved = localStorage.getItem(this.KEY_DEVICE);
                if (saved && [...sel.options].some(o => o.value === saved)) {
                    sel.value = saved;
                }
            } catch (err) {
                sel.innerHTML = '<option value="">Permission denied</option>';
                console.warn('[Simple Webcam] Device error:', err);
            }
        },

        onDeviceChange () {
            const val = this.$('swf-device-select')?.value || '';
            localStorage.setItem(this.KEY_DEVICE, val);
            if (this.isLive) this.start();
        },

        async start (silent = false) {
            this.stop(false);
            const devId = this.$('swf-device-select')?.value || localStorage.getItem(this.KEY_DEVICE) || '';
            const constraints = devId
                ? { video: { deviceId: { ideal: devId }, width: { ideal: 1280 }, height: { ideal: 720 } } }
                : { video: { width: { ideal: 1280 }, height: { ideal: 720 } } };
            try {
                this.stream = await navigator.mediaDevices.getUserMedia(constraints);
                const video = this.$('swf-video');
                if (video) {
                    video.srcObject = this.stream;
                    video.style.display = 'block';
                    video.play?.().catch(() => {});
                }
                if (this.$('swf-placeholder')) this.$('swf-placeholder').style.display = 'none';
                if (this.$('swf-live-tag')) this.$('swf-live-tag').classList.add('is-live');
                this.isLive = true;
                this._applyMirror();
                this._updateUI();
            } catch (err) {
                this.stop(true);
                if (!silent) this._notify('Camera error: ' + (err?.message || err?.name || 'denied'), 'error');
            }
        },

        stop (updateUI = true) {
            if (this.stream) {
                this.stream.getTracks().forEach(t => t.stop());
                this.stream = null;
            }
            if (updateUI) {
                const video = this.$('swf-video');
                if (video) { video.srcObject = null; video.style.display = 'none'; }
                if (this.$('swf-placeholder')) this.$('swf-placeholder').style.display = 'flex';
                if (this.$('swf-live-tag')) this.$('swf-live-tag').classList.remove('is-live');
                this.isLive = false;
                this._updateUI();
            }
        },

        toggle () {
            this.isLive ? this.stop(true) : this.start(false);
        },

        takeSnapshot () {
            const video = this.$('swf-video');
            if (!this.isLive || !video || !video.srcObject || video.readyState < 2) {
                this._notify('Start the camera before taking a photo.', 'warning');
                return null;
            }
            const vw = video.videoWidth || 1280;
            const vh = video.videoHeight || 720;
            const scale = Math.min(1, 1600 / Math.max(vw, vh));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(160, Math.round(vw * scale));
            canvas.height = Math.max(120, Math.round(vh * scale));
            canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);

            const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
            const parts = dataUrl.split(',');
            const bin = atob(parts[1] || '');
            const arr = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
            const blob = new Blob([arr], { type: 'image/jpeg' });

            const d = new Date();
            const pad = (n) => String(n).padStart(2, '0');
            const filename = `webcam_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.jpg`;

            const flash = this.$('swf-flash');
            if (flash) {
                flash.classList.remove('is-flashing');
                void flash.offsetWidth;
                flash.classList.add('is-flashing');
            }

            this._snapshot = { dataUrl, blob, filename };
            this._setSendFeedback('idle');
            this._updateUI();
            this._notify(`Photo captured (${canvas.width}x${canvas.height})`, 'info');
            return this._snapshot;
        },

        clearSnapshot (ev) {
            if (ev) { ev.stopPropagation(); ev.preventDefault(); }
            this._snapshot = null;
            this._setSendFeedback('idle');
            this._updateUI();
        },

        previewSnapshot () {
            if (!this._snapshot || !this._snapshot.dataUrl) return;
            const chatWin = this._getChatWindow();
            if (chatWin && typeof chatWin.openLightbox === 'function') {
                chatWin.openLightbox(this._snapshot.dataUrl);
            } else if (typeof window.openLightbox === 'function') {
                window.openLightbox(this._snapshot.dataUrl);
            }
        },

        async sendSnapshotToChat () {
            if (!this._snapshot || this._sending) return;
            const snap = this._snapshot;
            this._sending = true;
            this._setSendFeedback('sending');
            this._updateUI();

            try {
                const chatWin = this._getChatWindow();
                const FileCtor = (chatWin && chatWin.File) ? chatWin.File : File;
                const file = new FileCtor([snap.blob], snap.filename, { type: 'image/jpeg' });

                if (chatWin && typeof chatWin.handleFiles === 'function') {
                    chatWin.handleFiles([file], 'img');
                    this._snapshot = null;
                    this._setSendFeedback('sent');
                    const uInput = chatWin.document && chatWin.document.getElementById('user-input');
                    if (uInput && typeof uInput.focus === 'function') {
                        try { uInput.focus({ preventScroll: true }); } catch (_) {}
                    }
                    this._notify('Photo attached to chat input.', 'info');
                    return;
                }

                const fd = new FormData();
                fd.append('files', file);
                const upRes = await fetch('/api/upload', { method: 'POST', body: fd });
                const upData = await upRes.json();
                if (!upRes.ok || !upData.ok) throw new Error((upData && upData.error) || 'Upload failed');

                const saved = (upData.saved_files && upData.saved_files[0]) || null;
                if (saved) {
                    if (typeof BroadcastChannel !== 'undefined') {
                        const bc = new BroadcastChannel('hecos_chat_attach');
                        bc.postMessage({ type: 'attach_uploaded_file', file: saved });
                        bc.close();
                    }
                    this._snapshot = null;
                    this._setSendFeedback('sent');
                    this._notify('Photo sent to open Hecos chat tab.', 'success');
                }
            } catch (err) {
                this._setSendFeedback('idle');
                this._notify('Failed to send photo: ' + (err?.message || err), 'error');
            } finally {
                this._sending = false;
                this._updateUI();
            }
        },

        _getChatWindow () {
            if (typeof window.handleFiles === 'function') return window;
            try {
                if (window.parent && window.parent !== window && typeof window.parent.handleFiles === 'function') return window.parent;
                if (window.top && window.top !== window && typeof window.top.handleFiles === 'function') return window.top;
                if (window.opener && !window.opener.closed && typeof window.opener.handleFiles === 'function') return window.opener;
            } catch (_) {}
            return null;
        },

        _notify (msg, level = 'info') {
            const cw = this._getChatWindow();
            if (cw && typeof cw.showToast === 'function') { cw.showToast(msg, 3200, level); return; }
            if (typeof window.showToast === 'function') window.showToast(msg, 3200, level);
        },

        _setSendFeedback (state) {
            const btn = this.$('swf-send-btn');
            const lbl = this.$('swf-send-label');
            const ico = btn ? btn.querySelector('i') : null;
            if (this._sentResetTimer) { clearTimeout(this._sentResetTimer); this._sentResetTimer = null; }
            if (!btn || !lbl || !ico) return;
            btn.classList.remove('is-sent');
            if (state === 'sending') {
                ico.className = 'fas fa-spinner fa-spin';
                lbl.textContent = 'Sending...';
            } else if (state === 'sent') {
                btn.classList.add('is-sent');
                ico.className = 'fas fa-check';
                lbl.textContent = 'Sent';
                this._sentResetTimer = setTimeout(() => { this._sentResetTimer = null; this._setSendFeedback('idle'); }, 1400);
            } else {
                ico.className = 'fas fa-paper-plane';
                lbl.textContent = 'Send to Chat';
            }
        },

        _updateUI () {
            const tBtn = this.$('swf-toggle-btn');
            const tLbl = this.$('swf-toggle-label');
            const tIco = tBtn ? tBtn.querySelector('i') : null;
            if (tBtn && tLbl) {
                tBtn.classList.toggle('is-live', this.isLive);
                tLbl.textContent = this.isLive ? 'Stop' : 'Start';
                if (tIco) tIco.className = this.isLive ? 'fas fa-stop' : 'fas fa-power-off';
            }

            const snapBtn = this.$('swf-snap-btn');
            const snapLbl = this.$('swf-snap-label');
            const sendBtn = this.$('swf-send-btn');
            const pip = this.$('swf-snap-pip');
            const img = this.$('swf-snap-img');

            if (snapBtn) snapBtn.disabled = !this.isLive || this._sending;
            if (snapLbl) snapLbl.textContent = this._snapshot ? 'Retake' : 'Take Photo';
            if (sendBtn) sendBtn.disabled = !this._snapshot || this._sending;
            if (pip && img) {
                if (this._snapshot && this._snapshot.dataUrl) {
                    img.src = this._snapshot.dataUrl;
                    pip.classList.add('is-visible');
                } else {
                    img.removeAttribute('src');
                    pip.classList.remove('is-visible');
                }
            }
        },
    };

    window.simpleWebcamFeed = swf;
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => swf.init());
    } else {
        swf.init();
    }
})();
