/**
 * Hecos Document Reader — Main Controller & Public API Facade
 * Universal document, Markdown, DOCX, source code, and system-wide text reader with TTS.
 */

(function () {
    'use strict';

    function _getBaseScriptPath() {
        const scripts = document.getElementsByTagName('script');
        for (let i = scripts.length - 1; i >= 0; i--) {
            const s = scripts[i];
            if (s.src && s.src.includes('document_reader.js')) {
                const dir = s.src.substring(0, s.src.lastIndexOf('/') + 1);
                if (dir.includes('/hpm_plugin/') || dir.includes('/hecos/api/plugins/')) {
                    return dir;
                }
            }
        }
        return '/hpm_plugin/document_reader/web/static/js/';
    }

    const _basePath = _getBaseScriptPath();
    const LS_VIEW_STATE = 'hecos_docreader_view_state_v1';
    let _initPromise = null;
    let _restoreAttempted = false;

    function _saveViewState(isOpen, path = null, isHome = false) {
        try {
            localStorage.setItem(LS_VIEW_STATE, JSON.stringify({
                isOpen: Boolean(isOpen),
                path: path ? String(path) : null,
                isHome: Boolean(isHome),
                updatedAt: Date.now(),
            }));
        } catch (_) { }
    }

    function _readViewState() {
        try {
            const raw = localStorage.getItem(LS_VIEW_STATE);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            return (parsed && typeof parsed === 'object') ? parsed : null;
        } catch (_) {
            return null;
        }
    }

    function _cleanupTempSession(sessionId, useBeacon = false) {
        const sid = String(sessionId || '').trim();
        if (!sid) return;
        const url = '/hecos/api/plugins/document_reader/temp_cleanup';
        const payload = JSON.stringify({ session_id: sid });
        if (useBeacon && navigator && typeof navigator.sendBeacon === 'function') {
            try {
                const blob = new Blob([payload], { type: 'application/json' });
                navigator.sendBeacon(url, blob);
                return;
            } catch (_) { }
        }
        fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
            keepalive: true,
        }).catch(() => { });
    }

    function _isSameTempSession(filePath, tempRoot) {
        if (!filePath || !tempRoot) return false;
        const normP = String(filePath).replace(/\\/g, '/').toLowerCase();
        const normR = String(tempRoot).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
        return normP === normR || normP.startsWith(normR + '/');
    }

    window.addEventListener('beforeunload', () => {
        const STATE = _getState();
        if (STATE && STATE._tempSessionId) {
            _cleanupTempSession(STATE._tempSessionId, true);
        }
    });

    function _maybeRestoreViewState() {
        // Never hijack /home, /chat, or /hecos/config/ui with an automatic fullscreen overlay.
        // Clear any leftover auto-open flag from older builds so users are never locked out of Home.
        try { localStorage.removeItem(LS_VIEW_STATE); } catch (_) {}
    }

    async function _loadScript(fileName) {
        return new Promise((resolve) => {
            const script = document.createElement('script');
            script.src = _basePath + fileName + '?t=' + Date.now();
            script.onload = () => resolve(true);
            script.onerror = () => resolve(false);
            document.head.appendChild(script);
        });
    }

    async function _ensureModulesLoaded() {
        if (!_initPromise) {
            _initPromise = (async () => {
                if (!window.DocReaderState) await _loadScript('docreader_state.js');
                if (!window.DocReaderLoader) await _loadScript('docreader_loader.js');
                if (!window.DocReaderAudio) await _loadScript('docreader_audio.js');
                if (!window.DocReaderUI) {
                    await _loadScript('docreader_ui_overlay.js');
                    await _loadScript('docreader_ui_popovers.js');
                    await _loadScript('docreader_ui_presets.js');
                    await _loadScript('docreader_ui_segmenter.js');
                    await _loadScript('docreader_ui_renderer.js');
                    await _loadScript('docreader_ui.js');
                }
                if (!window.DocReaderMiniPlayer) await _loadScript('docreader_miniplayer.js');
                // Ensure overlay config & voice presets are initialized at least once even before fullscreen open
                if (window.DocReaderUI && !document.getElementById('docreader-overlay')) {
                    window.DocReaderUI.createOverlay();
                }
            })();
        }
        return _initPromise;
    }

    _ensureModulesLoaded().then(() => {
        _maybeRestoreViewState();
    });

    function _getState() {
        return (window.DocReaderState && window.DocReaderState.state) ? window.DocReaderState.state : {};
    }

    function _sanitizePath(raw) {
        if (typeof raw !== 'string') return '';
        let filePath = raw.trim();
        while (filePath.includes('?path=')) {
            try {
                const u = new URL(filePath, window.location.origin);
                const p = u.searchParams.get('path');
                if (p) filePath = decodeURIComponent(p);
                else break;
            } catch (e) {
                const m = filePath.match(/[?&]path=([^&]+)/);
                if (m) filePath = decodeURIComponent(m[1]);
                else break;
            }
        }
        if (filePath.startsWith('file:///')) {
            filePath = decodeURIComponent(filePath.substring(8));
        } else if (filePath.startsWith('file://')) {
            filePath = decodeURIComponent(filePath.substring(7));
        }
        return filePath.replace(/\\/g, '/');
    }

    // ── Public API ───────────────────────────────────────────────────────────
    window.DocReader = {
        open: async function (filePath, options = {}) {
            await _ensureModulesLoaded();
            const STATE = _getState();

            // Mutual exclusion: close Float Mini-Player whenever Fullscreen Reader opens
            if (window.DocReaderMiniPlayer && typeof window.DocReaderMiniPlayer.close === 'function') {
                window.DocReaderMiniPlayer.close();
            }

            if (!filePath || typeof filePath !== 'string' || !filePath.trim()) {
                return this.showHome();
            }

            filePath = _sanitizePath(filePath);
            let targetAnchor = options.anchor || '';
            if (filePath.includes('#')) {
                const hashSplit = filePath.split('#');
                filePath = hashSplit[0];
                if (!targetAnchor) targetAnchor = hashSplit.slice(1).join('#');
            }

            // Check saved resume position before clearing state
            let resumeIdx = 0;
            if (typeof options.startIndex === 'number') {
                resumeIdx = options.startIndex;
            } else if (options.resume !== false && window.DocReaderState) {
                const saved = window.DocReaderState.getRecentEntry(filePath);
                if (saved && saved.currentIndex > 0) {
                    resumeIdx = saved.currentIndex;
                }
            }

            this.stop();
            STATE._audioCache.clear();
            STATE._prefetchSet.clear();
            STATE.sentences = [];
            STATE.pages = [];
            if (STATE.pdfDoc && typeof STATE.pdfDoc.destroy === 'function') {
                try { STATE.pdfDoc.destroy(); } catch (e) { }
                STATE.pdfDoc = null;
            }

            // Manage ephemeral temp session cleanup when switching to a different file/folder
            const nextTempSid = options.tempSessionId !== undefined
                ? options.tempSessionId
                : (_isSameTempSession(filePath, STATE._tempRoot) ? STATE._tempSessionId : null);
            const nextTempRoot = options.tempRoot !== undefined
                ? options.tempRoot
                : (nextTempSid ? STATE._tempRoot : null);
            if (STATE._tempSessionId && STATE._tempSessionId !== nextTempSid) {
                _cleanupTempSession(STATE._tempSessionId);
            }
            STATE._tempSessionId = nextTempSid || null;
            STATE._tempRoot = nextTempRoot || null;

            const sessionId = Date.now();
            STATE._sessionId = sessionId;
            STATE.currentPath = filePath;
            STATE.currentFilename = filePath.split('/').pop() || 'Document';
            STATE.isOpen = true;
            STATE.isHomeView = false;
            STATE.currentIndex = 0;
            // Never persist ephemeral temp paths in localStorage (they are deleted on close/restart)
            if (window._DOCREADER_STANDALONE) {
                try {
                    if (STATE._tempSessionId) {
                        localStorage.removeItem('hecos_docreader_standalone_last_path');
                        if (window.history && window.history.replaceState) {
                            window.history.replaceState(null, '', '/reader');
                        }
                    } else {
                        localStorage.setItem('hecos_docreader_standalone_last_path', filePath);
                        if (window.history && window.history.replaceState) {
                            window.history.replaceState(null, '', `/reader?path=${encodeURIComponent(filePath)}`);
                        }
                    }
                } catch (_) {}
            } else {
                _saveViewState(false, null, false);
            }

            const overlay = window.DocReaderUI ? window.DocReaderUI.createOverlay() : document.getElementById('docreader-overlay');
            if (overlay) overlay.classList.add('active');
            if (window.DocReaderUI) {
                window.DocReaderUI.closePopovers();
                window.DocReaderUI.updateSpeedUI(STATE.rate || 1.0);
                window.DocReaderUI.updateHeaderMeta();
            }

            const contentEl = document.getElementById('docreader-content');
            const tocEl = document.getElementById('docreader-toc');
            if (tocEl) tocEl.innerHTML = '';
            if (contentEl) {
                contentEl.innerHTML = `
                    <div class="docreader-loading" id="docreader-loading">
                        <div class="docreader-spinner"></div>
                        <div class="docreader-loading-text">Loading ${_sanitizePath(STATE.currentFilename)}...</div>
                    </div>
                `;
            }

            try {
                const docData = await window.DocReaderLoader.loadAnyDocument(filePath, sessionId);
                if (STATE._sessionId !== sessionId) return;

                if (!docData || (!docData.pages?.length && !docData.codeLines?.length)) {
                    contentEl.innerHTML = `
                        <div class="docreader-loading">
                            <i class="fas fa-exclamation-triangle" style="font-size:2em; color:#fbbf24;"></i>
                            <div class="docreader-loading-text">No readable content found in this file.</div>
                        </div>
                    `;
                    return;
                }

                STATE.pages = docData.pages || [];
                STATE.docData = docData;
                STATE.pdfDoc = docData.pdfDoc || null;

                if (window.DocReaderUI) {
                    window.DocReaderUI.renderContent(docData, sessionId, targetAnchor ? 0 : resumeIdx);
                    if (targetAnchor && typeof window.DocReaderUI.scrollToAnchor === 'function') {
                        setTimeout(() => window.DocReaderUI.scrollToAnchor(targetAnchor), 50);
                        window.DocReaderUI.updateStatus('ready', 'Ready');
                    } else if (resumeIdx > 0 && resumeIdx < STATE.sentences.length) {
                        window.DocReaderUI.updateStatus('ready', `Resumed (${resumeIdx + 1}/${STATE.sentences.length})`);
                    } else {
                        window.DocReaderUI.updateStatus('ready', 'Ready');
                    }
                }
            } catch (e) {
                if (STATE._sessionId !== sessionId) return;
                console.error('[DocReader] Failed to load file:', e);
                contentEl.innerHTML = `
                    <div class="docreader-loading">
                        <i class="fas fa-exclamation-triangle" style="font-size:2em; color:#ef4444;"></i>
                        <div class="docreader-loading-text">${e.message || 'Failed to load document'} — use <strong>Open</strong> or <strong>Folders</strong> in the top bar to pick another file.</div>
                    </div>
                `;
            }
        },

        showHome: async function () {
            await _ensureModulesLoaded();
            // Mutual exclusion: close Float Mini-Player whenever Fullscreen Reader opens
            if (window.DocReaderMiniPlayer && typeof window.DocReaderMiniPlayer.close === 'function') {
                window.DocReaderMiniPlayer.close();
            }
            const STATE = _getState();
            const overlay = window.DocReaderUI ? window.DocReaderUI.createOverlay() : document.getElementById('docreader-overlay');
            if (overlay) overlay.classList.add('active');
            STATE.isOpen = true;
            if (window._DOCREADER_STANDALONE) {
                try {
                    localStorage.removeItem('hecos_docreader_standalone_last_path');
                    if (window.history && window.history.replaceState) {
                        window.history.replaceState(null, '', '/reader');
                    }
                } catch (_) {}
            } else {
                _saveViewState(false, null, false);
            }
            if (window.DocReaderUI) {
                window.DocReaderUI.closePopovers();
                if (STATE._bgNativeReading && STATE._lastExternalSession) {
                    const ext = STATE._lastExternalSession;
                    this.loadExternalSession(ext.rawText, ext.sentences, ext.sourceLabel, STATE.currentIndex || 0);
                } else {
                    await window.DocReaderUI.renderHomeView();
                    if (STATE._lastExternalSession && STATE._lastExternalSession.rawText) {
                        const ta = document.getElementById('dr-home-paste');
                        if (ta && !ta.value.trim()) ta.value = STATE._lastExternalSession.rawText;
                    }
                }
            }
        },

        hideFullscreen: function () {
            const STATE = _getState();
            const overlay = document.getElementById('docreader-overlay');
            if (overlay) overlay.classList.remove('active');
            STATE.isOpen = false;
            _saveViewState(false, STATE.currentPath || null, Boolean(STATE.isHomeView));
            const tooltip = document.getElementById('docreader-selection-tooltip');
            if (tooltip) tooltip.classList.remove('visible');
            const hud = document.getElementById('docreader-readalong-hud');
            if (hud) hud.classList.remove('visible');
            if (window.DocReaderUI) window.DocReaderUI.closePopovers();
        },

        restoreOrShowFull: async function () {
            await _ensureModulesLoaded();
            if (window.DocReaderMiniPlayer && typeof window.DocReaderMiniPlayer.close === 'function') {
                window.DocReaderMiniPlayer.close();
            }
            const STATE = _getState();
            if (STATE.currentPath && STATE.sentences.length > 0) {
                const overlay = window.DocReaderUI ? window.DocReaderUI.createOverlay() : document.getElementById('docreader-overlay');
                if (overlay) overlay.classList.add('active');
                STATE.isOpen = true;
                STATE.isHomeView = false;
                _saveViewState(true, STATE.currentPath || null, false);
                if (window.DocReaderUI) {
                    window.DocReaderUI.closePopovers();
                    window.DocReaderUI.updateHeaderMeta();
                    window.DocReaderUI.updatePlayBtn();
                    window.DocReaderUI.updateProgress();
                    if (STATE.isReading) window.DocReaderUI.highlightSentence(STATE.currentIndex);
                }
            } else if (STATE.currentPath) {
                await this.open(STATE.currentPath, { resume: true });
            } else {
                await this.showHome();
            }
        },

        browseFiles: async function (explicitInitialFolder) {
            await _ensureModulesLoaded();
            let startDir = explicitInitialFolder || (window.DocReaderState ? window.DocReaderState.getLastFolder() : 'C:\\Hecos\\hecos\\media');
            if (/^[A-Za-z]:/.test(startDir)) {
                startDir = startDir.replace(/\//g, '\\').replace(/\\+$/, '');
                if (/^[A-Za-z]:$/.test(startDir)) startDir += '\\';
            }

            if (typeof window.HecosFilePicker === 'undefined') {
                await new Promise((resolve) => {
                    const s = document.createElement('script');
                    s.src = '/static/js/hecos_file_picker.js';
                    s.onload = resolve;
                    s.onerror = resolve;
                    document.head.appendChild(s);
                });
            }

            if (typeof window.HecosFilePicker !== 'undefined') {
                window.HecosFilePicker.close();
                window.HecosFilePicker.open({
                    title: 'Open File in Document Reader',
                    mode: 'file',
                    initialPath: startDir,
                    onSelect: (chosenPath) => {
                        if (!chosenPath) return;
                        if (window.DocReaderState) {
                            const fld = window.DocReaderState.extractFolderFromPath(chosenPath);
                            if (fld) window.DocReaderState.setLastFolder(fld);
                        }
                        this.open(chosenPath, { resume: true });
                    }
                });
                return;
            }

            if (typeof window.docReaderOpenFilePicker === 'function') {
                window.docReaderOpenFilePicker({ browseDirectly: true, initialPath: startDir });
            }
        },

        prevSiblingFile: function () {
            const STATE = _getState();
            if (!Array.isArray(STATE.siblings) || STATE.siblingIndex <= 0) return;
            const target = STATE.siblings[STATE.siblingIndex - 1];
            if (target && target.path) {
                this.open(target.path, { resume: true });
            }
        },

        nextSiblingFile: function () {
            const STATE = _getState();
            if (!Array.isArray(STATE.siblings) || STATE.siblingIndex < 0 || STATE.siblingIndex >= STATE.siblings.length - 1) return;
            const target = STATE.siblings[STATE.siblingIndex + 1];
            if (target && target.path) {
                this.open(target.path, { resume: true });
            }
        },

        reloadCurrent: function (silent = false) {
            const STATE = _getState();
            if (!STATE.currentPath) return;
            const curIdx = STATE.currentIndex || 0;
            this.open(STATE.currentPath, { startIndex: curIdx }).then(() => {
                if (!silent && window.showToast) {
                    window.showToast('↻ Reloaded file from disk', 'info');
                }
            });
        },

        openInMonaco: function () {
            const STATE = _getState();
            if (!STATE.currentPath) return;
            if (this.isReading()) {
                this.stop();
            }
            if (window._HecosWorkspaceShared && typeof window._HecosWorkspaceShared.openMonacoModal === 'function') {
                window._HecosWorkspaceShared.openMonacoModal(STATE.currentPath);
                return;
            }
            window.open(`/drive/editor?path=${encodeURIComponent(STATE.currentPath)}`, '_blank', 'noopener');
        },

        exportPdf: async function (mode = 'file') {
            const STATE = _getState();
            if (!STATE.currentPath) return null;
            const exportBtn = document.getElementById('docreader-export-pdf-btn');
            const origHtml = exportBtn ? exportBtn.innerHTML : '';
            if (exportBtn) {
                exportBtn.disabled = true;
                exportBtn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> <span>PDF...</span>`;
            }
            if (window.DocReaderUI) {
                window.DocReaderUI.updateStatus('loading', mode === 'folder' ? 'Building Book PDF...' : 'Exporting PDF...');
            }
            if (window.showToast) {
                window.showToast(mode === 'folder' ? 'Generating A4 Book PDF (with Mermaid SVGs)...' : 'Generating A4 PDF...', 'info');
            }
            try {
                const res = await fetch('/api/document_reader/export-pdf', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        path: STATE.currentPath,
                        mode: mode === 'folder' ? 'folder' : 'file',
                    }),
                });
                const data = await res.json();
                if (!res.ok || !data.ok) {
                    throw new Error(data.error || 'PDF export failed');
                }
                if (window.DocReaderUI) {
                    window.DocReaderUI.updateStatus('ready', `PDF ready (${data.pages || 0} pages)`);
                }
                const mmInfo = data.mermaid_diagrams ? ` · ${data.mermaid_diagrams} Mermaid` : '';
                if (window.showToast) {
                    window.showToast(`✓ PDF created: ${data.filename} (${data.pages} pages${mmInfo})`, 'success');
                }
                if (data.download_url) {
                    const a = document.createElement('a');
                    a.href = data.download_url;
                    a.download = data.filename || 'document.pdf';
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                }
                return data;
            } catch (err) {
                console.error('[DocReader] Export PDF error:', err);
                if (window.DocReaderUI) window.DocReaderUI.updateStatus('ready', 'PDF export failed');
                if (window.showToast) window.showToast(`PDF export failed: ${err.message || err}`, 'error');
                return null;
            } finally {
                if (exportBtn) {
                    exportBtn.disabled = false;
                    exportBtn.innerHTML = origHtml;
                }
            }
        },

        setCodeBlockMode: function (mode) {
            if (!['announce', 'skip', 'read'].includes(mode)) return;
            const STATE = _getState();
            STATE.codeBlockMode = mode;
            STATE._audioCache.clear();

            // Update existing Markdown code block sentence entries dynamically
            STATE.sentences.forEach(s => {
                if (!s.isCodeBlock) return;
                if (mode === 'skip') {
                    s.skipInFlow = true;
                    s.speechText = `Code block, ${s.codeLines || 1} lines.`;
                } else if (mode === 'read') {
                    s.skipInFlow = false;
                    s.speechText = (s.rawCode || '').replace(/[{}()[\];]/g, ' ').replace(/\s+/g, ' ').trim();
                } else {
                    s.skipInFlow = false;
                    const langPart = (s.codeLang && s.codeLang !== 'code') ? ` in ${s.codeLang}` : '';
                    s.speechText = `Code block${langPart}, ${s.codeLines || 1} line${s.codeLines === 1 ? '' : 's'}.`;
                }
            });

            if (window.DocReaderUI) window.DocReaderUI.saveConfig();
        },

        setCodeFileMode: function (mode) {
            if (!['all', 'comments'].includes(mode)) return;
            const STATE = _getState();
            const wasReading = STATE.isReading;
            this.stop();
            STATE.codeFileMode = mode;
            STATE._audioCache.clear();
            if (STATE.docType === 'code' && STATE.docData && window.DocReaderUI) {
                window.DocReaderUI.renderContent(STATE.docData, STATE._sessionId, 0);
            }
            if (window.DocReaderUI) window.DocReaderUI.saveConfig();
            if (wasReading && STATE.sentences.length > 0) {
                this.readFromIndex(0);
            }
        },

        speakText: async function (text, sourceLabel = 'External Text') {
            await _ensureModulesLoaded();
            if (!text || !String(text).trim()) return false;
            if (window.DocReaderAudio) {
                return window.DocReaderAudio.speakAdhocText(String(text).trim(), sourceLabel, 0);
            }
            return false;
        },

        readOSClipboard: async function () {
            await _ensureModulesLoaded();
            let text = '';
            try {
                const res = await fetch('/hecos/api/plugins/document_reader/clipboard', { cache: 'no-store' });
                if (res.ok) {
                    const data = await res.json();
                    if (data.ok && data.text) text = data.text;
                }
            } catch (e) { }

            if (!text && navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
                try { text = await navigator.clipboard.readText(); } catch (e2) { }
            }

            if (!text || !text.trim()) {
                if (window.showToast) window.showToast('Clipboard is empty or contains no text', 'warning');
                return false;
            }
            return this.speakText(text, 'Clipboard');
        },

        setClipboardWatch: async function (enabled) {
            await _ensureModulesLoaded();
            const STATE = _getState();
            STATE.clipboardWatch = !!enabled;
            try {
                const res = await fetch('/hecos/api/plugins/document_reader/clipboard_watch', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ enabled: !!enabled })
                });
                if (res.ok) {
                    const d = await res.json();
                    if (d.hotkey_status) STATE.hotkeyStatus = d.hotkey_status;
                }
            } catch (e) { }
            if (window.DocReaderState) {
                window.DocReaderState.notifySubscribers('clipboard_watch', STATE.clipboardWatch);
            }
            return STATE.clipboardWatch;
        },

        openMiniPlayer: async function () {
            await _ensureModulesLoaded();
            if (window.DocReaderMiniPlayer && typeof window.DocReaderMiniPlayer.open === 'function') {
                return window.DocReaderMiniPlayer.open();
            }
        },

        close: function () {
            const STATE = _getState();
            this.stop();
            if (STATE._tempSessionId) {
                _cleanupTempSession(STATE._tempSessionId);
                STATE._tempSessionId = null;
                STATE._tempRoot = null;
            }
            if (window.DocReaderState) window.DocReaderState.clearColdLoadTracker();
            STATE._sessionId = Date.now();
            STATE._audioCache.clear();
            STATE._prefetchSet.clear();
            const overlay = document.getElementById('docreader-overlay');
            if (overlay) overlay.classList.remove('active');
            STATE.isOpen = false;
            STATE.isHomeView = false;
            STATE.sentences = [];
            STATE.pages = [];
            STATE.currentPath = null;
            if (STATE.pdfDoc && typeof STATE.pdfDoc.destroy === 'function') {
                try { STATE.pdfDoc.destroy(); } catch (e) { }
                STATE.pdfDoc = null;
            }
            const contentEl = document.getElementById('docreader-content');
            if (contentEl) contentEl.innerHTML = '';
            const tocEl = document.getElementById('docreader-toc');
            if (tocEl) tocEl.innerHTML = '';
            const tooltip = document.getElementById('docreader-selection-tooltip');
            if (tooltip) tooltip.classList.remove('visible');
            const hud = document.getElementById('docreader-readalong-hud');
            if (hud) hud.classList.remove('visible');
            if (window.DocReaderUI) window.DocReaderUI.closePopovers();
            document.querySelectorAll('.docreader-page-card.reading-page').forEach(c => c.classList.remove('reading-page'));
            if (window._DOCREADER_STANDALONE) {
                this.showHome();
            } else {
                _saveViewState(false, null, false);
            }
        },

        goHome: function() {
            const p = String(window.location.pathname || '/').replace(/\/+$/, '') || '/';
            _saveViewState(false, null, false);
            if (window._DOCREADER_STANDALONE || (p !== '/home' && p !== '/' && p !== '/chat')) {
                const win = window.open('/home', 'hecos_home');
                if (win) {
                    try { win.focus(); } catch (_) {}
                } else {
                    window.location.href = '/home';
                }
                return;
            }
            this.close();
        },

        loadExternalSession: function (rawText, sentences, sourceLabel = 'Hotkey Selection', activeIdx = 0) {
            const STATE = _getState();
            const cleanSentences = (Array.isArray(sentences) && sentences.length > 0)
                ? sentences
                : [String(rawText || '').trim()].filter(Boolean);
            if (!cleanSentences.length) return;

            STATE._lastExternalSession = {
                rawText: String(rawText || cleanSentences.join(' ')),
                sentences: cleanSentences,
                sourceLabel: sourceLabel || 'Hotkey Selection',
                activeIdx: activeIdx || 0
            };

            const queue = cleanSentences.map((s) => ({
                text: s,
                speechText: s,
                el: null,
                pageIdx: 0,
                pageNum: 1
            }));
            STATE._adhocQueue = queue;
            STATE._adhocIndex = Math.max(0, Math.min(queue.length - 1, activeIdx || 0));
            STATE.sourceLabel = sourceLabel || 'Hotkey Selection';

            const overlay = document.getElementById('docreader-overlay');
            const isOverlayVisible = !!(STATE.isOpen || (overlay && overlay.classList.contains('active')));
            const contentEl = document.getElementById('docreader-content');

            if (isOverlayVisible && contentEl) {
                STATE.isHomeView = false;
                STATE.currentPath = null;
                STATE.currentFilename = sourceLabel || 'Hotkey Selection';
                STATE.docType = 'txt';
                STATE.sentences = queue;
                STATE.currentIndex = STATE._adhocIndex;

                const esc = (str) => String(str || '')
                    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');

                contentEl.innerHTML = '';
                const container = document.createElement('div');
                container.className = 'docreader-pages-container docreader-view-text';
                container.id = 'docreader-pages-container';

                const card = document.createElement('div');
                card.className = 'docreader-page-card docreader-rich-article docreader-type-txt';
                card.id = 'docreader-page-1';

                const headerBanner = document.createElement('div');
                headerBanner.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px;padding-bottom:10px;border-bottom:1px solid rgba(167,139,250,0.2);font-size:0.85em;color:#c4b5fd;';
                headerBanner.innerHTML = `<span><i class="fas fa-align-left" style="margin-right:6px;"></i><strong>${esc(sourceLabel)}</strong></span><span style="opacity:0.75;">${cleanSentences.length} sentence${cleanSentences.length === 1 ? '' : 's'}</span>`;
                card.appendChild(headerBanner);

                const body = document.createElement('div');
                body.className = 'docreader-markdown-body';
                const p = document.createElement('p');
                p.style.lineHeight = '1.8';

                queue.forEach((unit, idx) => {
                    const span = document.createElement('span');
                    span.className = 'docreader-sentence';
                    span.dataset.sentenceIdx = String(idx);
                    span.textContent = unit.text + ' ';
                    span.style.cursor = 'pointer';
                    span.addEventListener('click', () => {
                        if (window.DocReader) window.DocReader.readFromIndex(idx);
                    });
                    unit.el = span;
                    p.appendChild(span);
                });

                body.appendChild(p);
                card.appendChild(body);
                container.appendChild(card);
                contentEl.appendChild(container);

                if (window.DocReaderUI) {
                    window.DocReaderUI.updateHeaderMeta();
                    window.DocReaderUI.highlightSentence(STATE.currentIndex);
                    window.DocReaderUI.updateProgress();
                    window.DocReaderUI.updateReadAlongHud({
                        text: queue[STATE.currentIndex].text,
                        pageNum: `${STATE.currentIndex + 1}/${queue.length}`,
                        badgeLabel: sourceLabel
                    }, -1);
                }
            }
        },

        togglePlayPause: function () {
            const STATE = _getState();
            if (STATE._bgNativeReading) {
                this.stop();
                return;
            }
            if (STATE.isReading && !STATE.isPaused) {
                if (STATE.voiceSource === 'browser') {
                    if (typeof speechSynthesis !== 'undefined') speechSynthesis.pause();
                } else if (STATE._currentAudio) {
                    STATE._currentAudio.pause();
                }
                STATE.isPaused = true;
                if (window.DocReaderUI) {
                    window.DocReaderUI.updatePlayBtn();
                    window.DocReaderUI.updateStatus('paused', 'Paused');
                }
            } else if (STATE.isPaused) {
                if (STATE.voiceSource === 'browser') {
                    if (typeof speechSynthesis !== 'undefined') speechSynthesis.resume();
                } else if (STATE._currentAudio) {
                    STATE._currentAudio.play().catch(e => console.warn(e));
                }
                STATE.isPaused = false;
                if (window.DocReaderUI) {
                    window.DocReaderUI.updatePlayBtn();
                    window.DocReaderUI.updateStatus('reading', 'Reading...');
                }
            } else if (Array.isArray(STATE._adhocQueue) && STATE._adhocQueue.length > 0 && window.DocReaderAudio) {
                const label = STATE.sourceLabel || 'External Text';
                const joined = STATE._adhocQueue.map(u => u.text).join(' ');
                window.DocReaderAudio.speakAdhocText(joined, label, STATE._adhocIndex || 0);
            } else if (STATE.sentences.length > 0) {
                this.readFromIndex(STATE.currentIndex || 0);
            } else {
                this.readOSClipboard();
            }
        },

        stop: function (fromSSE = false) {
            const STATE = _getState();
            if (!fromSSE && STATE._bgNativeReading) {
                fetch('/hecos/api/plugins/document_reader/stop', { method: 'POST' }).catch(() => { });
            }
            STATE._bgNativeReading = false;
            if (window.DocReaderState) window.DocReaderState.clearColdLoadTracker();
            if (window.DocReaderAudio) window.DocReaderAudio.stopAudio();
            STATE.isReading = false;
            STATE.isPaused = false;
            STATE.utterance = null;
            if (window.DocReaderUI) {
                window.DocReaderUI.highlightSentence(-1, true);
                window.DocReaderUI.updatePlayBtn();
                window.DocReaderUI.updateProgress();
                window.DocReaderUI.updateStatus('ready', 'Ready');
            }
            const hud = document.getElementById('docreader-readalong-hud');
            if (hud) hud.classList.remove('visible');
            document.querySelectorAll('.docreader-page-card.reading-page').forEach(c => c.classList.remove('reading-page'));

            const bufferEl = document.getElementById('docreader-audio-buffer-fill');
            if (bufferEl) {
                bufferEl.classList.remove('loading-engine');
                bufferEl.style.width = '0%';
            }
            const barEl = document.getElementById('docreader-progress-bar');
            if (barEl) barEl.classList.remove('synthesizing');
        },

        readFromIndex: function (index) {
            const STATE = _getState();
            this.stop();
            if (STATE.sentences.length === 0) return;
            STATE.isReading = true;
            STATE.currentIndex = Math.max(0, Math.min(STATE.sentences.length - 1, index));
            if (window.DocReaderUI) {
                window.DocReaderUI.updatePlayBtn();
                window.DocReaderUI.updateStatus('reading', 'Reading...');
            }

            const readNext = (idx) => {
                if (!STATE.isReading || idx >= STATE.sentences.length) {
                    this.stop();
                    return;
                }
                STATE.currentIndex = idx;
                if (window.DocReaderAudio) {
                    window.DocReaderAudio.speakSentence(idx, (done) => {
                        if (!done && STATE.isReading) {
                            readNext(idx + 1);
                        } else if (done) {
                            this.stop();
                        }
                    });
                }
            };

            readNext(STATE.currentIndex);
        },

        prevSentence: function () {
            const STATE = _getState();
            if (Array.isArray(STATE._adhocQueue) && STATE._adhocQueue.length > 0 && window.DocReaderAudio) {
                const target = Math.max(0, (STATE._adhocIndex || 0) - 1);
                const queueCopy = STATE._adhocQueue.map(u => u.text).join(' ');
                const label = STATE.sourceLabel || 'External Text';
                window.DocReaderAudio.speakAdhocText(queueCopy, label, target);
                return;
            }
            if (STATE.sentences.length === 0) return;
            const wasReading = STATE.isReading;
            this.stop();
            STATE.currentIndex = Math.max(0, STATE.currentIndex - 1);
            if (window.DocReaderUI) {
                window.DocReaderUI.highlightSentence(STATE.currentIndex);
                window.DocReaderUI.updateProgress();
            }
            if (wasReading) {
                this.readFromIndex(STATE.currentIndex);
            }
        },

        nextSentence: function () {
            const STATE = _getState();
            if (Array.isArray(STATE._adhocQueue) && STATE._adhocQueue.length > 0 && window.DocReaderAudio) {
                const target = Math.min(STATE._adhocQueue.length - 1, (STATE._adhocIndex || 0) + 1);
                const queueCopy = STATE._adhocQueue.map(u => u.text).join(' ');
                const label = STATE.sourceLabel || 'External Text';
                window.DocReaderAudio.speakAdhocText(queueCopy, label, target);
                return;
            }
            if (STATE.sentences.length === 0) return;
            const wasReading = STATE.isReading;
            this.stop();
            STATE.currentIndex = Math.min(STATE.sentences.length - 1, STATE.currentIndex + 1);
            if (window.DocReaderUI) {
                window.DocReaderUI.highlightSentence(STATE.currentIndex);
                window.DocReaderUI.updateProgress();
            }
            if (wasReading) {
                this.readFromIndex(STATE.currentIndex);
            }
        },

        readSelection: function () {
            if (window.DocReaderAudio) {
                window.DocReaderAudio.readSelection();
            }
        },

        readFromHere: function () {
            const sel = window.getSelection();
            if (!sel || !sel.rangeCount) return;

            const range = sel.getRangeAt(0);
            const startNode = range.startContainer;

            let sentenceEl = startNode.nodeType === Node.TEXT_NODE
                ? startNode.parentElement
                : startNode;
            while (sentenceEl && !sentenceEl.classList?.contains('docreader-sentence')) {
                sentenceEl = sentenceEl.parentElement;
            }

            if (sentenceEl && sentenceEl.dataset.sentenceIdx !== undefined) {
                const idx = parseInt(sentenceEl.dataset.sentenceIdx, 10);
                this.readFromIndex(idx);
            }

            const tooltip = document.getElementById('docreader-selection-tooltip');
            if (tooltip) tooltip.classList.remove('visible');
        },

        seekProgress: function (e) {
            const bar = document.getElementById('docreader-progress-bar');
            if (!bar) return;
            const rect = bar.getBoundingClientRect();
            const pct = Math.max(0, Math.min(0.999, (e.clientX - rect.left) / rect.width));
            this.seekToFraction(pct);
        },

        seekToFraction: function (pct) {
            const STATE = _getState();
            if (Array.isArray(STATE._adhocQueue) && STATE._adhocQueue.length > 0 && window.DocReaderAudio) {
                const idx = Math.max(0, Math.min(STATE._adhocQueue.length - 1, Math.floor(pct * STATE._adhocQueue.length)));
                const queueCopy = STATE._adhocQueue.map(u => u.text).join(' ');
                window.DocReaderAudio.speakAdhocText(queueCopy, STATE.sourceLabel || 'External Text', idx);
                return;
            }
            if (STATE.sentences.length === 0) return;
            const idx = Math.max(0, Math.min(STATE.sentences.length - 1, Math.floor(pct * STATE.sentences.length)));
            const wasReading = STATE.isReading;
            this.stop();
            STATE.currentIndex = idx;
            if (window.DocReaderUI) {
                window.DocReaderUI.highlightSentence(STATE.currentIndex);
                window.DocReaderUI.updateProgress();
            }
            if (wasReading) {
                this.readFromIndex(STATE.currentIndex);
            }
        },

        changeSpeed: function (val, showToastFeedback = false) {
            const STATE = _getState();
            let rate = parseFloat(val);
            if (isNaN(rate)) rate = 1.0;
            rate = Math.max(0.5, Math.min(3.0, Math.round(rate * 100) / 100));
            STATE.rate = rate;

            if (window.DocReaderUI) {
                window.DocReaderUI.updateSpeedUI(rate);
            }

            if (STATE.voiceSource === 'hecos' && STATE._currentAudio) {
                STATE._currentAudio.playbackRate = STATE.rate;
            } else if (STATE.voiceSource === 'browser' && STATE.isReading && !STATE.isPaused) {
                clearTimeout(this._speedRestartTimer);
                this._speedRestartTimer = setTimeout(() => {
                    if (STATE.isReading && !STATE.isPaused && STATE.sentences.length > 0 && !STATE._adhocQueue) {
                        const idx = STATE.currentIndex;
                        this.stop();
                        this.readFromIndex(idx);
                    }
                }, 250);
            }

            if (showToastFeedback && window.showToast) {
                const formatted = window.DocReaderState ? window.DocReaderState.formatSpeed(rate) : (rate + '×');
                window.showToast(`⚡ Speed: ${formatted}`, 'info');
            }
        },

        changeSpeedDelta: function (delta, showToastFeedback = true) {
            const STATE = _getState();
            const cur = STATE.rate || 1.0;
            const next = Math.max(0.5, Math.min(3.0, Math.round((cur + delta) * 100) / 100));
            this.changeSpeed(next, showToastFeedback);
        },

        resetSpeed: function () {
            this.changeSpeed(1.0, true);
        },

        cycleSpeed: function () {
            this.changeSpeedDelta(0.1, true);
        },

        nextPage: function () {
            const STATE = _getState();
            const curPage = (STATE.sentences[STATE.currentIndex] && STATE.sentences[STATE.currentIndex].pageIdx) || 0;
            const maxPage = (STATE.pages && STATE.pages.length) ? STATE.pages.length - 1 : 0;
            if (curPage < maxPage && window.DocReaderUI) window.DocReaderUI.scrollToPage(curPage + 1);
        },

        prevPage: function () {
            const STATE = _getState();
            const curPage = (STATE.sentences[STATE.currentIndex] && STATE.sentences[STATE.currentIndex].pageIdx) || 0;
            if (curPage > 0 && window.DocReaderUI) window.DocReaderUI.scrollToPage(curPage - 1);
        },

        changeAudioEngine: function (engine) {
            const STATE = _getState();
            STATE.audioEngine = engine;
            if (engine === 'browser') {
                STATE.voiceSource = 'browser';
                if (!STATE.selectedVoice) {
                    const voices = (typeof speechSynthesis !== 'undefined') ? speechSynthesis.getVoices() : [];
                    if (voices && voices.length > 0) STATE.selectedVoice = voices[0].name;
                }
            } else {
                STATE.voiceSource = 'hecos';
            }
            STATE.audioPreset = '';
            STATE.audioVoice = 'default';

            if (window.DocReaderUI) {
                window.DocReaderUI.populateEngineSelect();
                window.DocReaderUI.populateVoiceAndPresetSelect();
                window.DocReaderUI.saveConfig();
            }

            STATE._pendingEngineSwitch = true;
            STATE._audioCache.clear();
            STATE._prefetchSet.clear();

            if (STATE.isReading && !STATE.isPaused && STATE.sentences.length > 0 && !STATE._adhocQueue) {
                const idx = STATE.currentIndex;
                this.stop();
                this.readFromIndex(idx);
            }
        },

        changeVoice: function (val) {
            if (!val) return;
            const STATE = _getState();
            if (val.startsWith('browser:')) {
                STATE.voiceSource = 'browser';
                STATE.audioEngine = 'browser';
                STATE.selectedVoice = val.replace('browser:', '');
                STATE.audioPreset = '';
                STATE.audioVoice = 'default';
                const eSelect = document.getElementById('docreader-engine-select');
                if (eSelect) eSelect.value = 'browser';
            } else if (val.startsWith('preset:')) {
                STATE.voiceSource = 'hecos';
                STATE.audioPreset = val.replace('preset:', '');
                STATE.audioVoice = 'default';
            } else if (val.startsWith('voice:')) {
                STATE.voiceSource = 'hecos';
                STATE.audioVoice = val.replace('voice:', '');
                STATE.audioPreset = '';
            } else {
                STATE.audioPreset = '';
                STATE.audioVoice = 'default';
            }

            STATE._pendingEngineSwitch = true;
            STATE._audioCache.clear();
            STATE._prefetchSet.clear();
            if (window.DocReaderUI) {
                window.DocReaderUI.syncVoiceUI();
                window.DocReaderUI.saveConfig();
            }

            if (STATE.isReading && !STATE.isPaused && STATE.sentences.length > 0 && !STATE._adhocQueue) {
                const idx = STATE.currentIndex;
                this.stop();
                this.readFromIndex(idx);
            }
        },

        changeHecosPreset: function (presetId) {
            const STATE = _getState();
            STATE.hecosPresetId = presetId;
            STATE._pendingEngineSwitch = true;
            STATE._audioCache.clear();
            STATE._prefetchSet.clear();
            if (window.DocReaderUI) {
                window.DocReaderUI.populatePresetSelect();
                window.DocReaderUI.saveConfig();
            }

            if (STATE.isReading && !STATE.isPaused && STATE.sentences.length > 0 && !STATE._adhocQueue) {
                const idx = STATE.currentIndex;
                this.stop();
                this.readFromIndex(idx);
            }
        },

        changeVoiceSource: function (val) {
            this.changeVoice(val);
        },

        changeVolume: function (val) {
            const STATE = _getState();
            STATE.volume = parseFloat(val);
            if (STATE._currentAudio) {
                STATE._currentAudio.volume = STATE.volume;
            }
        },

        changeFontSize: function (delta) {
            const STATE = _getState();
            STATE.fontSize = Math.max(0.7, Math.min(2.5, STATE.fontSize + delta));
            STATE.visualZoom = Math.max(0.5, Math.min(2.5, (STATE.visualZoom || 1.0) + delta));
            const content = document.getElementById('docreader-content');
            if (content) content.style.fontSize = STATE.fontSize + 'em';

            document.querySelectorAll('.docreader-pdf-canvas').forEach(canvas => {
                const baseW = parseFloat(canvas.dataset.baseWidth);
                const baseH = parseFloat(canvas.dataset.baseHeight);
                if (baseW && baseH) {
                    canvas.style.width = Math.floor(baseW * STATE.visualZoom) + 'px';
                    canvas.style.height = Math.floor(baseH * STATE.visualZoom) + 'px';
                }
            });
        },

        setViewMode: function (mode) {
            if (!['visual', 'split', 'text'].includes(mode)) return;
            const STATE = _getState();
            STATE.viewMode = mode;
            const container = document.getElementById('docreader-pages-container');
            if (container) {
                container.className = `docreader-pages-container docreader-view-${mode}`;
            }
            document.querySelectorAll('#docreader-view-modes .docreader-view-btn').forEach(btn => {
                btn.classList.toggle('active', btn.id === `docreader-mode-${mode}`);
            });
            if (STATE.sentences[STATE.currentIndex] && window.DocReaderUI) {
                window.DocReaderUI.highlightSentence(STATE.currentIndex);
            }
        },

        toggleSidebar: function () {
            const STATE = _getState();
            STATE.sidebarOpen = !STATE.sidebarOpen;
            const sidebar = document.getElementById('docreader-sidebar');
            if (sidebar) sidebar.classList.toggle('open', STATE.sidebarOpen);
        },

        isReading: function () {
            const STATE = _getState();
            return !!(STATE.isReading && !STATE.isPaused);
        },

        isOpen: function () {
            const STATE = _getState();
            return !!STATE.isOpen;
        }
    };

    // ── Register SSE Listeners for Global Hotkey & External Text Reading ──────
    function _registerSSEBridge() {
        window._hecosSSEHandlers = window._hecosSSEHandlers || {};

        // Native background hotkey status — syncs full captured text, player UI & Mini-Player
        window._hecosSSEHandlers.docreader_bg_status = (ev) => {
            const STATE = _getState();
            if (ev && ev.reading) {
                // Pause any active browser playback so two voices never collide
                if (STATE.isReading && !STATE._bgNativeReading) {
                    window.DocReader.stop(true);
                }
                const label = ev.window_title
                    ? `${ev.source === 'hotkey_clipboard' ? 'Clipboard' : 'Selection'} · ${ev.window_title.slice(0, 36)}`
                    : (ev.source === 'hotkey_clipboard' ? 'Clipboard' : 'Hotkey Selection');
                STATE._bgNativeReading = true;
                STATE.isReading = true;
                STATE.isPaused = false;
                STATE.sourceLabel = label;

                if (ev.text || (Array.isArray(ev.sentences) && ev.sentences.length > 0)) {
                    window.DocReader.loadExternalSession(
                        ev.text || ev.preview || '',
                        ev.sentences || [],
                        label,
                        ev.index || 0
                    );
                }

                const voiceTag = ev.voice_label ? ` (${ev.voice_label})` : '';
                if (window.DocReaderUI) {
                    window.DocReaderUI.updatePlayBtn();
                    window.DocReaderUI.updateStatus('reading', `Reading${voiceTag}...`);
                }
                if (window.DocReaderState) {
                    window.DocReaderState.notifySubscribers('bg_status', ev);
                    window.DocReaderState.notifySubscribers('playstate', { isReading: true, isPaused: false, sourceLabel: label });
                }
            } else {
                STATE._bgNativeReading = false;
                STATE.isReading = false;
                STATE.isPaused = false;
                if (window.DocReaderUI) {
                    window.DocReaderUI.highlightSentence(-1, true);
                    window.DocReaderUI.updatePlayBtn();
                    window.DocReaderUI.updateProgress();
                    window.DocReaderUI.updateStatus('ready', 'Ready');
                }
                const hud = document.getElementById('docreader-readalong-hud');
                if (hud) hud.classList.remove('visible');
                if (window.DocReaderState) {
                    window.DocReaderState.notifySubscribers('bg_status', ev);
                    window.DocReaderState.notifySubscribers('playstate', { isReading: false, isPaused: false });
                }
            }
        };

        // Live sentence-by-sentence progress from native background hotkey playback
        window._hecosSSEHandlers.docreader_bg_progress = (ev) => {
            if (!ev) return;
            const STATE = _getState();
            if (!STATE._bgNativeReading) return;
            const idx = Math.max(0, Number(ev.index || 0));
            const total = Math.max(1, Number(ev.total || (STATE._adhocQueue ? STATE._adhocQueue.length : 1)));
            STATE._adhocIndex = idx;
            STATE.currentIndex = idx;

            if (STATE._lastExternalSession) {
                STATE._lastExternalSession.activeIdx = idx;
            }
            if (window.DocReaderUI) {
                if (STATE.sentences && STATE.sentences[idx] && STATE.sentences[idx].el) {
                    window.DocReaderUI.highlightSentence(idx);
                }
                window.DocReaderUI.updateProgress();
                window.DocReaderUI.updateReadAlongHud({
                    text: ev.sentence || '',
                    pageNum: `${idx + 1}/${total}`,
                    badgeLabel: STATE.sourceLabel || 'Hotkey Selection'
                }, -1);
                const voiceTag = ev.voice_label ? ` · ${ev.voice_label}` : '';
                window.DocReaderUI.updateStatus('reading', `Reading ${idx + 1}/${total}${voiceTag}`);
            }
            if (window.DocReaderState) {
                const unit = (STATE._adhocQueue && STATE._adhocQueue[idx]) || { text: ev.sentence || '' };
                window.DocReaderState.notifySubscribers('sentence', { index: idx, total, sentenceData: unit, isAdhoc: true });
            }
        };

        window._hecosSSEHandlers.docreader_speak = (ev) => {
            if (!ev || !ev.text) return;
            if (window.DocReaderMiniPlayer && typeof window.DocReaderMiniPlayer.shouldHandleGlobalSSE === 'function') {
                if (!window.DocReaderMiniPlayer.shouldHandleGlobalSSE()) return;
            }
            window.DocReader.speakText(ev.text, 'External Text');
        };

        window._hecosSSEHandlers.docreader_stop = () => {
            window.DocReader.stop(true);
        };

        window.addEventListener('hecos_sse', function (e) {
            if (!e.detail) return;
            if (e.detail.type === 'document_reader_open' && e.detail.path) {
                window.DocReader.open(e.detail.path);
            } else if (e.detail.type === 'document_reader_stop') {
                window.DocReader.stop(true);
            }
        });
    }

    _registerSSEBridge();

})();
