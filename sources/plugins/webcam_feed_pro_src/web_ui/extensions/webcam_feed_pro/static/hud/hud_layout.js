/* webcam_feed/static/hud/hud_layout.js
 * Responsive HUD layout modes (auto/side/stack_top/stack_bottom) and log panel resizer/collapse mixin.
 */
(function () {
    'use strict';

    window.WebcamFeedHudLayoutMixin = {
        getLayoutMode() {
            const raw = localStorage.getItem(this._LS_KEYS.LAYOUT) || 'auto';
            return ['auto', 'side', 'stack_top', 'stack_bottom'].includes(raw) ? raw : 'auto';
        },

        setLayoutMode(mode) {
            const norm = ['auto', 'side', 'stack_top', 'stack_bottom'].includes(mode) ? mode : 'auto';
            localStorage.setItem(this._LS_KEYS.LAYOUT, norm);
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
            const logOpen = Boolean(opts.showLog && !this._logCollapsed);
            const mode = this.getLayoutMode();

            const isWide = panelActive && (mode === 'side' || (mode === 'auto' && logOpen && widget.clientWidth >= 520));
            const isTop = panelActive && mode === 'stack_top';

            widget.classList.toggle('wf-hud-wide', isWide);
            widget.classList.toggle('wf-hud-stack-top', isTop && !isWide);
        },

        _bindLogHeightResizer() {
            const handle = document.getElementById('webcam-feed-log-resizer');
            const logBox = document.getElementById('webcam-feed-monitor-log');
            if (!handle || !logBox || this._logResizerBound) return;
            this._logResizerBound = true;

            let dragState = null;
            handle.addEventListener('pointerdown', (ev) => {
                if (ev.target && ev.target.closest('button')) return;
                if (ev.button !== 0) return;
                ev.preventDefault();
                const startH = this._logCollapsed ? 0 : (logBox.getBoundingClientRect().height || 98);
                dragState = {
                    pointerId: ev.pointerId,
                    startY: ev.clientY,
                    startH: startH,
                };
                handle.classList.add('is-resizing');
                try { handle.setPointerCapture(ev.pointerId); } catch (_) {}
            });

            handle.addEventListener('pointermove', (ev) => {
                if (!dragState) return;
                const dy = ev.clientY - dragState.startY;
                const rawH = Math.round(dragState.startH + dy);
                if (rawH < 24) {
                    this._setLogCollapsed(true, false);
                } else {
                    const maxH = Math.max(1200, (window.innerHeight || 800) * 2);
                    const clamped = Math.max(36, Math.min(maxH, rawH));
                    this._setLogCollapsed(false, false);
                    this._logHeightPx = clamped;
                    this._applyLogHeight();
                }
            });

            const finishResize = () => {
                if (!dragState) return;
                try { handle.releasePointerCapture(dragState.pointerId); } catch (_) {}
                dragState = null;
                handle.classList.remove('is-resizing');
                try {
                    if (this._logHeightPx) {
                        localStorage.setItem(this._LS_KEYS.LOG_H, String(this._logHeightPx));
                    }
                    localStorage.setItem(this._LS_KEYS.LOG_COLLAPSED, this._logCollapsed ? 'true' : 'false');
                } catch (_) {}
            };
            handle.addEventListener('pointerup', finishResize);
            handle.addEventListener('pointercancel', finishResize);
            handle.addEventListener('dblclick', (ev) => {
                if (ev.target && ev.target.closest('button')) return;
                this.toggleLogCollapse();
            });
        },

        _applyLogHeight() {
            const panel = document.getElementById('webcam-feed-telemetry-panel');
            const logBox = document.getElementById('webcam-feed-monitor-log');
            const lbl = document.getElementById('webcam-feed-log-resizer-lbl');
            const ico = document.getElementById('webcam-feed-collapse-log-ico');
            if (!logBox) return;

            logBox.classList.toggle('is-log-collapsed', Boolean(this._logCollapsed));
            if (panel) panel.classList.toggle('is-log-collapsed', Boolean(this._logCollapsed));
            if (ico) ico.className = this._logCollapsed ? 'fas fa-chevron-down' : 'fas fa-chevron-up';

            if (this._logCollapsed) {
                logBox.classList.remove('has-custom-log-h');
                if (panel) panel.classList.remove('has-custom-log-h');
                logBox.style.height = '0px';
                logBox.style.maxHeight = '0px';
                if (lbl) lbl.textContent = 'Logs Collapsed (click ▼ or drag down)';
            } else if (this._logHeightPx && this._logHeightPx >= 36) {
                const px = `${Math.round(this._logHeightPx)}px`;
                logBox.classList.add('has-custom-log-h');
                if (panel) panel.classList.add('has-custom-log-h');
                logBox.style.height = px;
                logBox.style.maxHeight = px;
                if (lbl) lbl.textContent = `Log ${px}`;
            } else {
                logBox.classList.remove('has-custom-log-h');
                if (panel) panel.classList.remove('has-custom-log-h');
                logBox.style.height = '';
                logBox.style.maxHeight = '';
                if (lbl) lbl.textContent = 'Log Height (Auto-Fill · drag)';
            }
        },

        toggleLogCollapse() {
            this._setLogCollapsed(!this._logCollapsed, true);
        },

        _setLogCollapsed(collapsed, persist = true) {
            this._logCollapsed = Boolean(collapsed);
            if (!this._logCollapsed && (!this._logHeightPx || this._logHeightPx < 36)) {
                this._logHeightPx = 0;
            }
            this._applyLogHeight();
            this._syncWideLayout();
            if (persist) {
                try { localStorage.setItem(this._LS_KEYS.LOG_COLLAPSED, this._logCollapsed ? 'true' : 'false'); } catch (_) {}
            }
        },

        resetLogHeight() {
            this._logCollapsed = false;
            this._logHeightPx = 0;
            try {
                localStorage.removeItem(this._LS_KEYS.LOG_H);
                localStorage.setItem(this._LS_KEYS.LOG_COLLAPSED, 'false');
            } catch (_) {}
            this._applyLogHeight();
        },
    };
})();
