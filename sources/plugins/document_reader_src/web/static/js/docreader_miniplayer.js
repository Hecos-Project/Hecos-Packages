/**
 * Hecos Document Reader — Floating Always-On-Top Mini-Player (Document PiP + Draggable Dock)
 * Lets the user control TTS playback, voices, speed, OS clipboard reading, auto-clipboard watch,
 * and pasted text from an always-on-top window floating above any desktop application (e.g. Antigravity).
 */

(function() {
    'use strict';

    const TAB_ID = 'dr_' + Math.random().toString(36).slice(2, 10);
    const LS_LEADER_KEY = 'hecos_docreader_sse_leader';

    let _pipWin = null;
    let _dockEl = null;
    let _pasteExpanded = false;

    function _getState() {
        return (window.DocReaderState && window.DocReaderState.state) ? window.DocReaderState.state : {};
    }

    function _escHtml(s) {
        return String(s || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    // ── Multi-Tab SSE Leader Election (prevents echo when multiple Hecos tabs are open) ──
    function _getTabPriority() {
        const S = _getState();
        if (_pipWin && !_pipWin.closed) return 3;
        if (S.isOpen || (_dockEl && _dockEl.classList.contains('open'))) return 2;
        if (!document.hidden) return 1;
        return 0;
    }

    function _publishHeartbeat() {
        try {
            const myPrio = _getTabPriority();
            const raw = localStorage.getItem(LS_LEADER_KEY);
            const now = Date.now();
            if (raw) {
                const cur = JSON.parse(raw);
                if (cur && cur.tabId !== TAB_ID && (now - cur.ts) < 5500 && cur.prio > myPrio) {
                    return;
                }
            }
            localStorage.setItem(LS_LEADER_KEY, JSON.stringify({
                tabId: TAB_ID,
                prio: myPrio,
                ts: now
            }));
        } catch (e) {}
    }

    function shouldHandleGlobalSSE() {
        try {
            _publishHeartbeat();
            const raw = localStorage.getItem(LS_LEADER_KEY);
            if (!raw) return true;
            const cur = JSON.parse(raw);
            if (!cur || (Date.now() - cur.ts) > 6000) {
                localStorage.setItem(LS_LEADER_KEY, JSON.stringify({ tabId: TAB_ID, prio: _getTabPriority(), ts: Date.now() }));
                return true;
            }
            return cur.tabId === TAB_ID;
        } catch (e) {
            return true;
        }
    }

    window.addEventListener('focus', _publishHeartbeat);
    document.addEventListener('visibilitychange', _publishHeartbeat);
    setInterval(_publishHeartbeat, 3500);
    _publishHeartbeat();

    // ── Self-Contained Styles for Both Document PiP Window and In-Page Dock ──
    function _getMiniPlayerCSS() {
        return `
            .dr-mp-shell {
                font-family: 'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif;
                background: linear-gradient(145deg, #0f1120 0%, #171a30 60%, #111528 100%);
                color: #e2e8f0;
                display: flex;
                flex-direction: column;
                gap: 10px;
                padding: 12px 14px;
                box-sizing: border-box;
                user-select: none;
                height: 100%;
            }
            .dr-mp-dock {
                position: fixed;
                right: 22px;
                bottom: 22px;
                width: 390px;
                max-width: calc(100vw - 28px);
                z-index: 99960;
                border-radius: 14px;
                border: 1px solid rgba(167, 139, 250, 0.38);
                box-shadow: 0 18px 48px rgba(0, 0, 0, 0.72), 0 0 24px rgba(139, 92, 246, 0.22);
                overflow: hidden;
                display: none;
            }
            .dr-mp-dock.open {
                display: block;
            }
            .dr-mp-top {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                cursor: grab;
            }
            .dr-mp-brand {
                display: flex;
                align-items: center;
                gap: 7px;
                font-weight: 700;
                font-size: 13px;
                color: #c4b5fd;
                min-width: 0;
            }
            .dr-mp-source {
                font-size: 11px;
                font-weight: 600;
                color: #94a3b8;
                background: rgba(255, 255, 255, 0.06);
                padding: 2px 7px;
                border-radius: 999px;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
                max-width: 165px;
            }
            .dr-mp-top-btns {
                display: flex;
                align-items: center;
                gap: 4px;
                flex-shrink: 0;
            }
            .dr-mp-icon-btn {
                background: rgba(255, 255, 255, 0.06);
                border: 1px solid rgba(255, 255, 255, 0.1);
                color: #cbd5e1;
                border-radius: 6px;
                padding: 4px 7px;
                font-size: 11px;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                gap: 4px;
                font-family: inherit;
                transition: all 0.15s ease;
            }
            .dr-mp-icon-btn:hover {
                background: rgba(167, 139, 250, 0.24);
                border-color: rgba(167, 139, 250, 0.45);
                color: #fff;
            }
            .dr-mp-icon-btn.close:hover {
                background: rgba(239, 68, 68, 0.25);
                border-color: rgba(239, 68, 68, 0.5);
                color: #fecaca;
            }
            .dr-mp-karaoke {
                background: rgba(8, 10, 20, 0.68);
                border: 1px solid rgba(255, 255, 255, 0.07);
                border-radius: 10px;
                padding: 9px 11px;
                min-height: 50px;
                max-height: 76px;
                overflow-y: auto;
                font-size: 12.5px;
                line-height: 1.48;
                color: #e2e8f0;
                user-select: text;
            }
            .dr-mp-karaoke.idle {
                color: rgba(255, 255, 255, 0.42);
                font-size: 11.5px;
            }
            .dr-mp-word.active {
                background: rgba(251, 191, 36, 0.42);
                color: #fef08a;
                font-weight: 700;
                border-radius: 3px;
                padding: 0 2px;
            }
            .dr-mp-prog-row {
                display: flex;
                align-items: center;
                gap: 8px;
            }
            .dr-mp-bar {
                flex: 1;
                height: 5px;
                background: rgba(255, 255, 255, 0.1);
                border-radius: 3px;
                overflow: hidden;
                cursor: pointer;
                position: relative;
            }
            .dr-mp-bar-fill {
                height: 100%;
                width: 0%;
                background: linear-gradient(90deg, #818cf8, #a78bfa);
                border-radius: 3px;
                transition: width 0.2s ease;
            }
            .dr-mp-count {
                font-size: 10.5px;
                color: rgba(255, 255, 255, 0.5);
                min-width: 44px;
                text-align: right;
            }
            .dr-mp-transport-row {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
            }
            .dr-mp-transport {
                display: flex;
                align-items: center;
                gap: 5px;
            }
            .dr-mp-tbtn {
                width: 30px;
                height: 30px;
                border-radius: 50%;
                border: none;
                background: rgba(255, 255, 255, 0.07);
                color: #e2e8f0;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                font-size: 11px;
                transition: all 0.15s ease;
            }
            .dr-mp-tbtn:hover {
                background: rgba(255, 255, 255, 0.16);
                color: #fff;
            }
            .dr-mp-tbtn.play {
                width: 36px;
                height: 36px;
                background: linear-gradient(135deg, #818cf8, #a78bfa);
                color: #fff;
                font-size: 13px;
                box-shadow: 0 4px 14px rgba(129, 140, 248, 0.4);
            }
            .dr-mp-tbtn.play.active {
                background: linear-gradient(135deg, #ef4444, #f87171);
                box-shadow: 0 4px 14px rgba(239, 68, 68, 0.4);
            }
            .dr-mp-speed {
                display: flex;
                align-items: center;
                gap: 6px;
                background: rgba(255, 255, 255, 0.05);
                border: 1px solid rgba(255, 255, 255, 0.08);
                border-radius: 7px;
                padding: 3px 8px;
            }
            .dr-mp-speed input[type="range"] {
                width: 68px;
                height: 4px;
                accent-color: #a78bfa;
                cursor: pointer;
            }
            .dr-mp-speed-badge {
                background: rgba(167, 139, 250, 0.18);
                border: 1px solid rgba(167, 139, 250, 0.35);
                color: #ddd6fe;
                border-radius: 5px;
                padding: 1px 6px;
                font-size: 11px;
                font-weight: 700;
                cursor: pointer;
            }
            .dr-mp-voice-row {
                display: grid;
                grid-template-columns: 1fr 1.3fr;
                gap: 6px;
            }
            .dr-mp-select {
                width: 100%;
                background: rgba(255, 255, 255, 0.07);
                border: 1px solid rgba(255, 255, 255, 0.12);
                color: #e2e8f0;
                border-radius: 6px;
                padding: 4px 7px;
                font-size: 11.5px;
                font-family: inherit;
                outline: none;
                cursor: pointer;
            }
            .dr-mp-select option, .dr-mp-select optgroup {
                background: #171a30;
                color: #e2e8f0;
            }
            .dr-mp-actions-row {
                display: flex;
                align-items: center;
                gap: 6px;
                flex-wrap: wrap;
            }
            .dr-mp-act-btn {
                flex: 1;
                background: rgba(139, 92, 246, 0.15);
                border: 1px solid rgba(139, 92, 246, 0.32);
                color: #ddd6fe;
                border-radius: 7px;
                padding: 5px 8px;
                font-size: 11.5px;
                font-weight: 600;
                font-family: inherit;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                gap: 5px;
                white-space: nowrap;
                transition: all 0.15s ease;
            }
            .dr-mp-act-btn:hover {
                background: rgba(139, 92, 246, 0.28);
                color: #fff;
            }
            .dr-mp-act-btn.toggle-on {
                background: rgba(16, 185, 129, 0.2);
                border-color: rgba(16, 185, 129, 0.5);
                color: #6ee7b7;
            }
            .dr-mp-paste-drawer {
                display: none;
                flex-direction: column;
                gap: 6px;
            }
            .dr-mp-paste-drawer.open {
                display: flex;
            }
            .dr-mp-textarea {
                width: 100%;
                box-sizing: border-box;
                background: rgba(8, 10, 20, 0.8);
                border: 1px solid rgba(167, 139, 250, 0.3);
                border-radius: 7px;
                color: #f1f5f9;
                padding: 7px 9px;
                font-size: 12px;
                font-family: inherit;
                resize: vertical;
                outline: none;
            }
            .dr-mp-hint {
                font-size: 10px;
                color: rgba(255, 255, 255, 0.38);
                text-align: center;
                letter-spacing: 0.2px;
            }
            .dr-mp-hint kbd {
                background: rgba(255, 255, 255, 0.09);
                padding: 1px 5px;
                border-radius: 3px;
                color: #cbd5e1;
                font-family: inherit;
            }
        `;
    }

    function _buildMiniPlayerMarkup(isPipWindow) {
        const canPip = !isPipWindow && ('documentPictureInPicture' in window);
        return `
            <div class="dr-mp-shell">
                <div class="dr-mp-top" data-mp-drag-handle="1">
                    <div class="dr-mp-brand">
                        <span>🎧 Reader</span>
                        <span class="dr-mp-source" data-mp="source">Ready</span>
                    </div>
                    <div class="dr-mp-top-btns">
                        ${canPip ? `<button type="button" class="dr-mp-icon-btn" data-mp="popout" title="Pop out Always-on-Top window over all apps">📌 Top</button>` : ''}
                        <button type="button" class="dr-mp-icon-btn" data-mp="open-full" title="Open Fullscreen Document Reader">📖 Full</button>
                        <button type="button" class="dr-mp-icon-btn close" data-mp="close" title="Close Mini-Player">&times;</button>
                    </div>
                </div>

                <div class="dr-mp-karaoke idle" data-mp="karaoke">
                    Select text in any app and press <strong>Ctrl+Alt+Space</strong> (or <strong>Ctrl+Alt+R</strong>) to hear it instantly without opening any window.
                </div>

                <div class="dr-mp-prog-row">
                    <div class="dr-mp-bar" data-mp="bar" title="Click to seek">
                        <div class="dr-mp-bar-fill" data-mp="bar-fill"></div>
                    </div>
                    <span class="dr-mp-count" data-mp="count">0 / 0</span>
                </div>

                <div class="dr-mp-transport-row">
                    <div class="dr-mp-transport">
                        <button type="button" class="dr-mp-tbtn" data-mp="prev" title="Previous sentence">⏮</button>
                        <button type="button" class="dr-mp-tbtn play" data-mp="play" title="Play / Pause">▶</button>
                        <button type="button" class="dr-mp-tbtn" data-mp="next" title="Next sentence">⏭</button>
                        <button type="button" class="dr-mp-tbtn" data-mp="stop" title="Stop">⏹</button>
                    </div>
                    <div class="dr-mp-speed" data-mp="speed-wrap" title="Scroll wheel or drag to adjust speed">
                        <input type="range" min="0.5" max="3.0" step="0.05" value="1.0" data-mp="speed-slider">
                        <button type="button" class="dr-mp-speed-badge" data-mp="speed-badge" title="Reset to 1.00×">1.00×</button>
                    </div>
                </div>

                <div class="dr-mp-voice-row">
                    <select class="dr-mp-select" data-mp="engine-select" title="TTS Engine">
                        <option value="auto">⚡ Auto (GP)</option>
                        <option value="kokoro">Kokoro TTS</option>
                        <option value="piper">Piper ONNX</option>
                        <option value="xtts2">XTTS v2</option>
                        <option value="fish_speech">Fish Speech</option>
                        <option value="browser">🌐 Browser</option>
                    </select>
                    <select class="dr-mp-select" data-mp="voice-select" title="Voice / Preset">
                        <option value="default">✨ Default Voice</option>
                    </select>
                </div>

                <div class="dr-mp-actions-row">
                    <button type="button" class="dr-mp-act-btn" data-mp="read-clip" title="Read current OS clipboard aloud">
                        📋 Clipboard
                    </button>
                    <button type="button" class="dr-mp-act-btn" data-mp="auto-clip" title="Auto-read whenever you press Ctrl+C in any app">
                        🔄 Auto-Copy: OFF
                    </button>
                    <button type="button" class="dr-mp-act-btn" style="flex:0.6;" data-mp="toggle-paste" title="Paste or type custom text">
                        ✍️ Paste
                    </button>
                </div>

                <div class="dr-mp-paste-drawer" data-mp="paste-drawer">
                    <textarea class="dr-mp-textarea" rows="3" data-mp="paste-input" placeholder="Paste text here and click Read..."></textarea>
                    <div style="display:flex;justify-content:flex-end;gap:6px;">
                        <button type="button" class="dr-mp-icon-btn" data-mp="paste-clear">Clear</button>
                        <button type="button" class="dr-mp-act-btn" style="flex:0;padding:4px 12px;" data-mp="paste-speak">▶ Read</button>
                    </div>
                </div>

                <div class="dr-mp-hint" data-mp="hint">
                    Toggle anywhere: <kbd>Ctrl+Alt+Space</kbd> (or <kbd>Ctrl+Alt+R</kbd>) Read / Stop
                </div>
            </div>
        `;
    }

    function _wireMiniPlayerContainer(rootEl, isPipWindow) {
        const q = (sel) => rootEl.querySelector(`[data-mp="${sel}"]`);

        q('prev')?.addEventListener('click', () => window.DocReader.prevSentence());
        q('play')?.addEventListener('click', () => window.DocReader.togglePlayPause());
        q('next')?.addEventListener('click', () => window.DocReader.nextSentence());
        q('stop')?.addEventListener('click', () => window.DocReader.stop());

        q('bar')?.addEventListener('click', (e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const pct = Math.max(0, Math.min(0.999, (e.clientX - rect.left) / rect.width));
            window.DocReader.seekToFraction(pct);
        });

        const speedSlider = q('speed-slider');
        speedSlider?.addEventListener('input', (e) => {
            window.DocReader.changeSpeed(e.target.value, false);
        });
        q('speed-badge')?.addEventListener('click', () => window.DocReader.resetSpeed());
        q('speed-wrap')?.addEventListener('wheel', (e) => {
            e.preventDefault();
            window.DocReader.changeSpeedDelta(e.deltaY < 0 ? 0.05 : -0.05, false);
        }, { passive: false });

        const engSel = q('engine-select');
        const voiceSel = q('voice-select');
        engSel?.addEventListener('change', (e) => {
            window.DocReader.changeAudioEngine(e.target.value);
            _syncMiniPlayerUI(rootEl);
        });
        voiceSel?.addEventListener('change', (e) => {
            window.DocReader.changeVoice(e.target.value);
        });

        q('read-clip')?.addEventListener('click', () => {
            window.DocReader.readOSClipboard();
        });

        q('auto-clip')?.addEventListener('click', async () => {
            const S = _getState();
            await window.DocReader.setClipboardWatch(!S.clipboardWatch);
            _syncMiniPlayerUI(rootEl);
        });

        q('toggle-paste')?.addEventListener('click', () => {
            _pasteExpanded = !_pasteExpanded;
            q('paste-drawer')?.classList.toggle('open', _pasteExpanded);
            if (_pasteExpanded && isPipWindow && _pipWin && !_pipWin.closed) {
                try { _pipWin.resizeTo(_pipWin.outerWidth, Math.max(_pipWin.outerHeight, 410)); } catch (e) {}
            }
        });

        q('paste-clear')?.addEventListener('click', () => {
            const inp = q('paste-input');
            if (inp) inp.value = '';
        });

        q('paste-speak')?.addEventListener('click', () => {
            const inp = q('paste-input');
            const val = inp ? inp.value.trim() : '';
            if (val) window.DocReader.speakText(val, 'Mini-Player Paste');
        });

        q('open-full')?.addEventListener('click', () => {
            close();
            window.focus();
            if (window.DocReader && typeof window.DocReader.restoreOrShowFull === 'function') {
                window.DocReader.restoreOrShowFull();
            } else if (window.DocReader) {
                window.DocReader.showHome();
            }
        });

        q('popout')?.addEventListener('click', () => {
            open();
        });

        q('close')?.addEventListener('click', () => {
            close();
        });

        _syncMiniPlayerUI(rootEl);
    }

    function _syncMiniPlayerUI(rootEl) {
        if (!rootEl) return;
        const STATE = _getState();
        const q = (sel) => rootEl.querySelector(`[data-mp="${sel}"]`);

        const qInfo = window.DocReaderAudio
            ? window.DocReaderAudio.getActiveQueueInfo()
            : { items: STATE.sentences || [], index: STATE.currentIndex || 0, label: STATE.sourceLabel || 'Ready' };

        const srcEl = q('source');
        if (srcEl) {
            srcEl.textContent = qInfo.label || (STATE.currentFilename || 'Ready');
        }

        const playBtn = q('play');
        if (playBtn) {
            const active = STATE.isReading && !STATE.isPaused;
            playBtn.textContent = active ? '⏸' : '▶';
            playBtn.classList.toggle('active', active);
        }

        const speedSlider = q('speed-slider');
        if (speedSlider) speedSlider.value = STATE.rate || 1.0;
        const speedBadge = q('speed-badge');
        if (speedBadge) {
            speedBadge.textContent = window.DocReaderState
                ? window.DocReaderState.formatSpeed(STATE.rate || 1.0)
                : ((STATE.rate || 1.0) + '×');
        }

        const engSel = q('engine-select');
        const voiceSel = q('voice-select');
        if (engSel && window.DocReaderUI) window.DocReaderUI.populateEngineSelect(engSel);
        if (voiceSel && window.DocReaderUI) window.DocReaderUI.populateVoiceAndPresetSelect(voiceSel);

        const autoBtn = q('auto-clip');
        if (autoBtn) {
            autoBtn.classList.toggle('toggle-on', !!STATE.clipboardWatch);
            autoBtn.textContent = STATE.clipboardWatch ? '🔄 Auto-Copy: ON' : '🔄 Auto-Copy: OFF';
        }

        const hk = STATE.hotkeyStatus || {};
        const hintEl = q('hint');
        if (hintEl && hk.read_combo) {
            hintEl.innerHTML = `Global: <kbd>${_escHtml(hk.read_combo.toUpperCase())}</kbd> Read Selection · <kbd>${_escHtml((hk.stop_combo || 'ctrl+alt+s').toUpperCase())}</kbd> Stop`;
        }

        // Progress & Karaoke sentence display
        const total = qInfo.items.length;
        const idx = qInfo.index;
        const countEl = q('count');
        const fillEl = q('bar-fill');
        if (countEl) countEl.textContent = total > 0 ? `${Math.min(total, idx + 1)} / ${total}` : '0 / 0';
        if (fillEl) fillEl.style.width = total > 0 ? `${((idx + 1) / total) * 100}%` : '0%';

        const karaokeEl = q('karaoke');
        if (karaokeEl) {
            const curUnit = qInfo.items[idx];
            if (curUnit && curUnit.text) {
                karaokeEl.classList.remove('idle');
                const words = curUnit.text.split(/(\s+)/);
                let wIdx = 0;
                const activeWord = STATE.activeWordIndex;
                karaokeEl.innerHTML = words.map(part => {
                    if (/^\s+$/.test(part)) return part;
                    const cls = (wIdx === activeWord && STATE.isReading) ? 'dr-mp-word active' : 'dr-mp-word';
                    wIdx++;
                    return `<span class="${cls}">${_escHtml(part)}</span>`;
                }).join('');
            } else {
                karaokeEl.classList.add('idle');
                const comboLbl = (STATE.hotkeyStatus && STATE.hotkeyStatus.read_combo) ? STATE.hotkeyStatus.read_combo.toUpperCase() : 'Ctrl+Alt+Space';
                karaokeEl.innerHTML = `Select text in any app and press <strong>${_escHtml(comboLbl)}</strong>, or click <strong>Clipboard</strong> below.`;
            }
        }
    }

    function _syncAllActiveSurfaces() {
        if (_pipWin && !_pipWin.closed && _pipWin.document) {
            _syncMiniPlayerUI(_pipWin.document.body);
        }
        if (_dockEl && _dockEl.classList.contains('open')) {
            _syncMiniPlayerUI(_dockEl);
        }
    }

    // Subscribe to reactive state changes
    function _attachStateSubscription() {
        if (window.DocReaderState && typeof window.DocReaderState.subscribe === 'function') {
            window.DocReaderState.subscribe(() => {
                _syncAllActiveSurfaces();
            });
        } else {
            setTimeout(_attachStateSubscription, 300);
        }
    }
    _attachStateSubscription();

    // ── Open True Always-On-Top Document Picture-in-Picture Window ───────────
    async function open() {
        // Mutual exclusion: immediately hide Fullscreen Reader when Float opens
        if (window.DocReader && typeof window.DocReader.hideFullscreen === 'function') {
            window.DocReader.hideFullscreen();
        }

        if (_pipWin && !_pipWin.closed) {
            try { _pipWin.focus(); } catch (e) {}
            return true;
        }

        if ('documentPictureInPicture' in window) {
            try {
                const pip = await window.documentPictureInPicture.requestWindow({
                    width: 410,
                    height: 320
                });
                _pipWin = pip;

                // Close in-page dock if open so we don't show two widgets
                if (_dockEl) _dockEl.classList.remove('open');

                pip.document.title = 'Hecos Reader — Always on Top';
                const style = pip.document.createElement('style');
                style.textContent = `
                    html, body { margin: 0; padding: 0; height: 100%; background: #0f1120; overflow: hidden; }
                    ${_getMiniPlayerCSS()}
                `;
                pip.document.head.appendChild(style);
                pip.document.body.innerHTML = _buildMiniPlayerMarkup(true);

                _wireMiniPlayerContainer(pip.document.body, true);
                _publishHeartbeat();

                pip.addEventListener('pagehide', () => {
                    _pipWin = null;
                    _publishHeartbeat();
                });

                return true;
            } catch (err) {
                console.warn('[DocReader] Document PiP unavailable or blocked, using floating dock:', err);
            }
        }

        return openFloatingDock();
    }

    // ── Draggable In-Page Floating Widget Fallback ───────────────────────────
    function openFloatingDock() {
        // Mutual exclusion: immediately hide Fullscreen Reader when Float opens
        if (window.DocReader && typeof window.DocReader.hideFullscreen === 'function') {
            window.DocReader.hideFullscreen();
        }

        if (_pipWin && !_pipWin.closed) return true;

        if (!document.getElementById('dr-mp-dock-style')) {
            const st = document.createElement('style');
            st.id = 'dr-mp-dock-style';
            st.textContent = _getMiniPlayerCSS();
            document.head.appendChild(st);
        }

        if (!_dockEl) {
            _dockEl = document.createElement('div');
            _dockEl.className = 'dr-mp-dock';
            _dockEl.innerHTML = _buildMiniPlayerMarkup(false);
            document.body.appendChild(_dockEl);
            _wireMiniPlayerContainer(_dockEl, false);
            _enableDockDragging(_dockEl);
        }

        _dockEl.classList.add('open');
        _syncMiniPlayerUI(_dockEl);
        _publishHeartbeat();
        return true;
    }

    function _enableDockDragging(dock) {
        const handle = dock.querySelector('[data-mp-drag-handle]');
        if (!handle) return;
        let dragging = false;
        let startX = 0, startY = 0, origRight = 22, origBottom = 22;

        handle.addEventListener('mousedown', (e) => {
            if (e.target.closest('button')) return;
            dragging = true;
            startX = e.clientX;
            startY = e.clientY;
            const rect = dock.getBoundingClientRect();
            origRight = window.innerWidth - rect.right;
            origBottom = window.innerHeight - rect.bottom;
            e.preventDefault();
        });

        document.addEventListener('mousemove', (e) => {
            if (!dragging) return;
            const dx = e.clientX - startX;
            const dy = e.clientY - startY;
            dock.style.right = Math.max(8, Math.min(window.innerWidth - dock.offsetWidth - 8, origRight - dx)) + 'px';
            dock.style.bottom = Math.max(8, Math.min(window.innerHeight - dock.offsetHeight - 8, origBottom - dy)) + 'px';
        });

        document.addEventListener('mouseup', () => {
            dragging = false;
        });
    }

    function close() {
        if (_pipWin && !_pipWin.closed) {
            try { _pipWin.close(); } catch (e) {}
        }
        _pipWin = null;
        if (_dockEl) {
            _dockEl.classList.remove('open');
        }
        _publishHeartbeat();
    }

    function isOpen() {
        return !!((_pipWin && !_pipWin.closed) || (_dockEl && _dockEl.classList.contains('open')));
    }

    window.DocReaderMiniPlayer = {
        open,
        openFloatingDock,
        close,
        isOpen,
        shouldHandleGlobalSSE
    };

})();
