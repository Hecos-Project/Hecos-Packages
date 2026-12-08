/**
 * Hecos Document Reader — UI, Layout, File Navigation Hub, In-Place DOM Highlighting & Canvas Rendering
 * Handles Reader Home, Open/Recents/Siblings navigation, Markdown/Code/DOCX rendering, Monaco bridge, and PDF canvases.
 */

(function() {
    'use strict';

    let _cachedQuickFolders = null;
    let _monacoObserverAttached = false;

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

    function _docTypeIcon(docType) {
        switch (docType) {
            case 'pdf': return 'fa-file-pdf';
            case 'md': return 'fa-brands fa-markdown';
            case 'code': return 'fa-file-code';
            case 'docx': return 'fa-file-word';
            case 'html': return 'fa-code';
            default: return 'fa-file-lines';
        }
    }

    // ── Create Overlay DOM ───────────────────────────────────────────────────
    function createOverlay() {
        let overlay = document.getElementById('docreader-overlay');
        if (overlay) return overlay;

        overlay = document.createElement('div');
        overlay.id = 'docreader-overlay';
        overlay.className = 'docreader-overlay';
        overlay.innerHTML = `
            <!-- Header (Single Command Center — No Duplicate Buttons Elsewhere) -->
            <div class="docreader-header">
                <div class="docreader-header-left">
                    <button type="button" class="docreader-logo docreader-logo-btn" onclick="window.DocReader.showHome()" title="Paste / Drop Text Canvas">
                        <i class="fas fa-book-reader"></i>
                        <span>Reader</span>
                    </button>

                    <!-- File & Clipboard Hub -->
                    <div class="docreader-file-hub">
                        <button type="button" class="docreader-btn docreader-btn-open" onclick="window.DocReader.browseFiles()" title="Open file from disk — remembers last folder (Ctrl+O)">
                            <i class="fas fa-folder-open"></i> <span>Open</span>
                        </button>

                        <div class="docreader-popover-anchor">
                            <button type="button" class="docreader-btn" id="docreader-folders-btn" onclick="window.DocReaderUI.toggleQuickFoldersMenu(event)" title="Quick Folders (Media, Last Folder, Antigravity, Workspace)">
                                <i class="fas fa-bolt"></i> <span>Folders</span> <i class="fas fa-chevron-down" style="font-size:0.7em;opacity:0.7;"></i>
                            </button>
                            <div class="docreader-popover" id="docreader-folders-popover"></div>
                        </div>

                        <div class="docreader-popover-anchor">
                            <button type="button" class="docreader-btn docreader-btn-recents" id="docreader-recents-btn" onclick="window.DocReaderUI.toggleRecentsMenu(event)" title="Recent Documents & Saved Progress">
                                <i class="fas fa-clock-rotate-left"></i> <span>Recents</span> <i class="fas fa-chevron-down" style="font-size:0.7em;opacity:0.7;"></i>
                            </button>
                            <div class="docreader-popover" id="docreader-recents-popover"></div>
                        </div>

                        <button type="button" class="docreader-btn" onclick="window.DocReader.readOSClipboard()" title="Read current OS clipboard aloud">
                            <i class="fas fa-clipboard"></i> <span>Clipboard</span>
                        </button>
                    </div>

                    <!-- Current File & Sibling Switcher -->
                    <div class="docreader-sibling-bar" id="docreader-sibling-bar" style="display:none;">
                        <button type="button" class="docreader-sibling-nav-btn" id="docreader-sib-prev" onclick="window.DocReader.prevSiblingFile()" title="Previous file in folder (Alt+Left)">
                            <i class="fas fa-chevron-left"></i>
                        </button>
                        <div class="docreader-popover-anchor">
                            <button type="button" class="docreader-filename-pill" id="docreader-filename-btn" onclick="window.DocReaderUI.toggleSiblingsMenu(event)" title="Files in current folder">
                                <i class="fas fa-file-lines" id="docreader-file-icon"></i>
                                <span class="docreader-filename" id="docreader-filename"></span>
                                <span class="docreader-sibling-count" id="docreader-sibling-count"></span>
                                <i class="fas fa-caret-down" style="opacity:0.6;font-size:0.8em;"></i>
                            </button>
                            <div class="docreader-popover docreader-siblings-popover" id="docreader-siblings-popover"></div>
                        </div>
                        <button type="button" class="docreader-sibling-nav-btn" id="docreader-sib-next" onclick="window.DocReader.nextSiblingFile()" title="Next file in folder (Alt+Right)">
                            <i class="fas fa-chevron-right"></i>
                        </button>
                    </div>

                    <div class="docreader-status" id="docreader-status">
                        <div class="docreader-status-dot" id="docreader-status-dot"></div>
                        <span id="docreader-status-text">Ready</span>
                    </div>
                </div>

                <div class="docreader-header-right">
                    <!-- PDF View Mode Selector -->
                    <div class="docreader-view-modes" id="docreader-view-modes" style="display:none;">
                        <button class="docreader-view-btn active" id="docreader-mode-visual" onclick="window.DocReader.setViewMode('visual')" title="Visual Document">
                            <i class="fas fa-image"></i> Visual
                        </button>
                        <button class="docreader-view-btn" id="docreader-mode-split" onclick="window.DocReader.setViewMode('split')" title="Split View">
                            <i class="fas fa-columns"></i> Split
                        </button>
                        <button class="docreader-view-btn" id="docreader-mode-text" onclick="window.DocReader.setViewMode('text')" title="Text Only">
                            <i class="fas fa-align-left"></i> Text
                        </button>
                    </div>

                    <!-- Markdown Code Block Handling Selector -->
                    <div class="docreader-control-group" id="docreader-md-code-group" style="display:none;" title="How TTS handles fenced code blocks in Markdown">
                        <span class="docreader-control-label"><i class="fas fa-terminal"></i> Code</span>
                        <select class="docreader-engine-select" id="docreader-codeblock-mode" onchange="window.DocReader.setCodeBlockMode(this.value)">
                            <option value="announce">Announce</option>
                            <option value="skip">Skip</option>
                            <option value="read">Read All</option>
                        </select>
                    </div>

                    <!-- Source Code Reading Mode Selector -->
                    <div class="docreader-view-modes" id="docreader-code-modes" style="display:none;">
                        <button class="docreader-view-btn active" id="docreader-codemode-all" onclick="window.DocReader.setCodeFileMode('all')" title="Read all code lines">
                            <i class="fas fa-code"></i> All Lines
                        </button>
                        <button class="docreader-view-btn" id="docreader-codemode-comments" onclick="window.DocReader.setCodeFileMode('comments')" title="Read comments & docstrings only">
                            <i class="fas fa-comment-dots"></i> Comments
                        </button>
                    </div>

                    <!-- Reload & Monaco Editor Actions -->
                    <button type="button" class="docreader-btn-icon" id="docreader-reload-btn" style="display:none;" onclick="window.DocReader.reloadCurrent()" title="Reload current file from disk">
                        <i class="fas fa-rotate-right"></i>
                    </button>
                    <button type="button" class="docreader-btn docreader-btn-monaco" id="docreader-monaco-btn" style="display:none;" onclick="window.DocReader.openInMonaco()" title="Edit file in Monaco Editor (Ctrl+E)">
                        <i class="fas fa-pen-to-square"></i> <span>Monaco</span>
                    </button>

                    <div class="docreader-font-controls">
                        <button class="docreader-font-btn" onclick="window.DocReader.changeFontSize(-0.1)" title="Zoom out / decrease text size">
                            <i class="fas fa-minus"></i>
                        </button>
                        <button class="docreader-font-btn" onclick="window.DocReader.changeFontSize(0.1)" title="Zoom in / increase text size">
                            <i class="fas fa-plus"></i>
                        </button>
                    </div>

                    <button type="button" class="docreader-btn docreader-btn-mini" onclick="window.DocReader.openMiniPlayer()" title="Open Floating Always-on-Top Mini-Player">
                        <i class="fas fa-headphones"></i> <span>Float</span>
                    </button>

                    <button class="docreader-btn-icon" id="docreader-sidebar-btn" style="display:none;" onclick="window.DocReader.toggleSidebar()" title="Outline & Page Navigation">
                        <i class="fas fa-list-ul"></i>
                    </button>
                    <button class="docreader-btn docreader-btn-close" onclick="window.DocReader.close()">
                        <i class="fas fa-times"></i> <span>Close</span>
                    </button>
                </div>
            </div>

            <!-- Drag & Drop Visual Cue -->
            <div class="docreader-drop-banner" id="docreader-drop-banner">
                <div class="docreader-drop-box">
                    <i class="fas fa-file-import"></i>
                    <div>Drop any file or text to read aloud</div>
                </div>
            </div>

            <!-- Body -->
            <div class="docreader-body">
                <div class="docreader-document" id="docreader-document">
                    <div class="docreader-content" id="docreader-content"></div>
                </div>
                <div class="docreader-sidebar" id="docreader-sidebar">
                    <div class="docreader-sidebar-header" id="docreader-sidebar-title">
                        <i class="fas fa-bookmark"></i> <span>Outline</span>
                    </div>
                    <div class="docreader-sidebar-content" id="docreader-toc"></div>
                </div>
            </div>

            <!-- Player Bar -->
            <div class="docreader-player">
                <div class="docreader-transport">
                    <button class="docreader-transport-btn" onclick="window.DocReader.prevSentence()" title="Previous sentence">
                        <i class="fas fa-step-backward"></i>
                    </button>
                    <button class="docreader-transport-btn play-btn" id="docreader-play-btn" onclick="window.DocReader.togglePlayPause()" title="Play / Pause (Space)">
                        <i class="fas fa-play" id="docreader-play-icon"></i>
                    </button>
                    <button class="docreader-transport-btn" onclick="window.DocReader.nextSentence()" title="Next sentence">
                        <i class="fas fa-step-forward"></i>
                    </button>
                    <button class="docreader-transport-btn" onclick="window.DocReader.stop()" title="Stop">
                        <i class="fas fa-stop"></i>
                    </button>
                </div>

                <div class="docreader-progress-wrap">
                    <div class="docreader-progress-bar" id="docreader-progress-bar" onclick="window.DocReader.seekProgress(event)" title="Reading Progress (Click to Seek)">
                        <div class="docreader-audio-buffer-fill" id="docreader-audio-buffer-fill"></div>
                        <div class="docreader-progress-fill" id="docreader-progress-fill"></div>
                    </div>
                    <div class="docreader-progress-info">
                        <span id="docreader-progress-current">0 / 0</span>
                        <span id="docreader-progress-page">Ready</span>
                    </div>
                </div>

                <div class="docreader-controls">
                    <div class="docreader-control-group docreader-speed-group" id="docreader-speed-group" title="Speed: Drag slider, scroll mouse wheel, or use Up/Down arrows (0.5× – 3.0×)">
                        <span class="docreader-control-label"><i class="fas fa-tachometer-alt"></i></span>
                        <input type="range" class="docreader-speed-slider" id="docreader-speed-slider"
                               min="0.5" max="3.0" step="0.05" value="1.0"
                               oninput="window.DocReader.changeSpeed(this.value)">
                        <button class="docreader-speed-badge" id="docreader-speed-badge"
                                onclick="window.DocReader.resetSpeed()"
                                title="Click to reset to 1.00×">1.00×</button>
                    </div>

                    <div class="docreader-control-group docreader-gp-group" id="docreader-preset-group" title="Global Preset (AI Persona)">
                        <span class="docreader-control-label">GP</span>
                        <select class="docreader-preset-select" id="docreader-preset-select" onchange="window.DocReader.changeHecosPreset(this.value)">
                            <option value="current">Active Chat GP</option>
                        </select>
                    </div>

                    <div class="docreader-control-group docreader-engine-group" title="Text-to-Speech Engine">
                        <span class="docreader-control-label">Engine</span>
                        <select class="docreader-engine-select" id="docreader-engine-select" onchange="window.DocReader.changeAudioEngine(this.value)">
                            <option value="auto">⚡ Auto (GP)</option>
                            <option value="kokoro">Kokoro TTS</option>
                            <option value="piper">Piper ONNX</option>
                            <option value="xtts2">XTTS v2</option>
                            <option value="fish_speech">Fish Speech</option>
                            <option value="browser">🌐 Browser</option>
                        </select>
                    </div>

                    <div class="docreader-control-group docreader-voice-group" title="Voice or Audio Preset">
                        <span class="docreader-control-label">Voice</span>
                        <select class="docreader-voice-select" id="docreader-voice-select" onchange="window.DocReader.changeVoice(this.value)">
                            <option value="default">✨ Default Voice</option>
                        </select>
                    </div>

                    <div class="docreader-control-group">
                        <span class="docreader-control-label"><i class="fas fa-volume-up"></i></span>
                        <input type="range" class="docreader-volume-slider" id="docreader-volume"
                               min="0" max="1" step="0.05" value="1"
                               oninput="window.DocReader.changeVolume(this.value)">
                    </div>
                </div>
            </div>

            <!-- Live Read-Along Karaoke HUD -->
            <div class="docreader-readalong-hud" id="docreader-readalong-hud">
                <div class="docreader-readalong-badge" id="docreader-readalong-badge">Page 1</div>
                <div class="docreader-readalong-content" id="docreader-readalong-content">
                    Ready to read...
                </div>
            </div>

            <!-- Selection Tooltip -->
            <div class="docreader-selection-tooltip" id="docreader-selection-tooltip">
                <button onclick="window.DocReader.readSelection()">
                    <i class="fas fa-volume-up"></i> Read Selection
                </button>
                <button onclick="window.DocReader.readFromHere()">
                    <i class="fas fa-play"></i> Read From Here
                </button>
            </div>
        `;
        document.body.appendChild(overlay);

        _bindGlobalEvents(overlay);
        _attachMonacoCloseWatcher();

        loadConfig();
        loadHecosPresets();
        loadQuickFolders();
        if (typeof speechSynthesis !== 'undefined' && speechSynthesis.onvoiceschanged !== undefined) {
            speechSynthesis.onvoiceschanged = populateVoices;
        }

        return overlay;
    }

    function _bindGlobalEvents(overlay) {
        // Close popovers on outside click
        document.addEventListener('click', (e) => {
            if (!e.target.closest('.docreader-popover-anchor')) {
                closePopovers();
            }
        });

        // Keyboard shortcuts inside Reader (respecting stacked modals like FilePicker and Monaco)
        document.addEventListener('keydown', function(e) {
            const S = _getState();
            if (!S.isOpen) return;

            // Yield if File Picker or Monaco modal is open on top of Reader
            const pickerOpen = document.querySelector('.hecos-picker-modal');
            if (pickerOpen) {
                if (e.key === 'Escape' && window.HecosFilePicker) {
                    e.preventDefault();
                    e.stopPropagation();
                    window.HecosFilePicker.close();
                }
                return;
            }
            const monacoOpen = document.getElementById('wr-monaco-backdrop');
            if (monacoOpen && monacoOpen.classList.contains('open')) {
                return;
            }

            // Ctrl+O -> Open file picker at last folder
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
                e.preventDefault();
                e.stopPropagation();
                window.DocReader.browseFiles();
                return;
            }

            // Ctrl+E -> Edit in Monaco
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e' && S.monacoSupported && S.currentPath) {
                e.preventDefault();
                e.stopPropagation();
                window.DocReader.openInMonaco();
                return;
            }

            // Alt+Left / Alt+Right -> Previous / Next file in same folder
            if (e.altKey && e.key === 'ArrowLeft') {
                e.preventDefault();
                e.stopPropagation();
                window.DocReader.prevSiblingFile();
                return;
            }
            if (e.altKey && e.key === 'ArrowRight') {
                e.preventDefault();
                e.stopPropagation();
                window.DocReader.nextSiblingFile();
                return;
            }

            const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
            if (tag === 'textarea' || tag === 'select' || (tag === 'input' && e.target.type !== 'range')) {
                return;
            }

            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                if (document.querySelector('.docreader-popover.open')) {
                    closePopovers();
                    return;
                }
                if (S.isReading) {
                    window.DocReader.stop();
                    if (window.showToast) window.showToast('🔇 Document Reader voice stopped', 'info');
                } else {
                    window.DocReader.close();
                }
                return;
            }

            if (e.key === 'ArrowUp') {
                e.preventDefault();
                e.stopPropagation();
                window.DocReader.changeSpeedDelta(0.05, true);
                return;
            }
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                e.stopPropagation();
                window.DocReader.changeSpeedDelta(-0.05, true);
                return;
            }
            if (e.key === 'ArrowRight' && e.shiftKey) {
                e.preventDefault();
                e.stopPropagation();
                window.DocReader.changeSpeedDelta(0.05, true);
                return;
            }
            if (e.key === 'ArrowLeft' && e.shiftKey) {
                e.preventDefault();
                e.stopPropagation();
                window.DocReader.changeSpeedDelta(-0.05, true);
                return;
            }

            if (e.target !== document.getElementById('docreader-speed-slider') && e.target !== document.getElementById('docreader-volume')) {
                if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    e.stopPropagation();
                    window.DocReader.nextSentence();
                    return;
                }
                if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    e.stopPropagation();
                    window.DocReader.prevSentence();
                    return;
                }
                if (e.code === 'Space') {
                    e.preventDefault();
                    e.stopPropagation();
                    window.DocReader.togglePlayPause();
                    return;
                }
                if (e.key === 'PageDown') {
                    e.preventDefault();
                    e.stopPropagation();
                    window.DocReader.nextPage();
                    return;
                }
                if (e.key === 'PageUp') {
                    e.preventDefault();
                    e.stopPropagation();
                    window.DocReader.prevPage();
                    return;
                }
            }
        });

        // Mouse wheel speed & volume controls
        const speedGroup = overlay.querySelector('#docreader-speed-group');
        if (speedGroup) {
            speedGroup.addEventListener('wheel', function(e) {
                e.preventDefault();
                e.stopPropagation();
                const delta = e.deltaY < 0 ? 0.05 : -0.05;
                window.DocReader.changeSpeedDelta(delta, false);
            }, { passive: false });
        }

        const volGroup = overlay.querySelector('#docreader-volume')?.parentElement;
        if (volGroup) {
            volGroup.addEventListener('wheel', function(e) {
                e.preventDefault();
                e.stopPropagation();
                const S = _getState();
                const delta = e.deltaY < 0 ? 0.05 : -0.05;
                const newVol = Math.max(0, Math.min(1, Math.round(((S.volume !== undefined ? S.volume : 1.0) + delta) * 100) / 100));
                window.DocReader.changeVolume(newVol);
                const slider = document.getElementById('docreader-volume');
                if (slider) slider.value = newVol;
            }, { passive: false });
        }

        // Selection tooltip & local file:// link interception
        const docEl = overlay.querySelector('#docreader-document');
        if (docEl) {
            docEl.addEventListener('mouseup', handleSelectionTooltip);
            docEl.addEventListener('mousedown', () => {
                const tooltip = document.getElementById('docreader-selection-tooltip');
                if (tooltip) tooltip.classList.remove('visible');
            });
            docEl.addEventListener('click', (e) => {
                const anchorLink = e.target.closest('a[data-docreader-anchor]');
                if (anchorLink) {
                    e.preventDefault();
                    e.stopPropagation();
                    const anchor = anchorLink.getAttribute('data-docreader-anchor');
                    scrollToAnchor(anchor);
                    return;
                }

                const localLink = e.target.closest('a[data-docreader-local-link]');
                if (localLink) {
                    e.preventDefault();
                    e.stopPropagation();
                    const targetPath = localLink.getAttribute('data-docreader-local-link');
                    const linkHash = localLink.getAttribute('data-docreader-link-hash') || '';
                    if (targetPath && window.DocReader) {
                        window.DocReader.open(targetPath, { anchor: linkHash, resume: !linkHash });
                    }
                    return;
                }

                // Safety catch-all for any unrewritten relative links (e.g. inside DOCX)
                const rawLink = e.target.closest('a[href]');
                if (rawLink) {
                    const href = (rawLink.getAttribute('href') || '').trim();
                    if (href && !/^(?:https?:|mailto:|tel:|javascript:)/i.test(href)) {
                        e.preventDefault();
                        e.stopPropagation();
                        if (href.startsWith('#')) {
                            scrollToAnchor(href.substring(1));
                        } else {
                            const S = _getState();
                            const folder = (S.currentFolder || '').replace(/\\/g, '/').replace(/\/+$/, '');
                            const candidate = folder ? `${folder}/${href.replace(/^\.\//, '')}` : href;
                            if (window.DocReader) window.DocReader.open(candidate);
                        }
                    }
                }
            });
        }

        // Drag & Drop support on overlay
        let dragDepth = 0;
        const dropBanner = overlay.querySelector('#docreader-drop-banner');
        overlay.addEventListener('dragenter', (e) => {
            e.preventDefault();
            dragDepth++;
            if (dropBanner) dropBanner.classList.add('visible');
        });
        overlay.addEventListener('dragover', (e) => {
            e.preventDefault();
        });
        overlay.addEventListener('dragleave', () => {
            dragDepth = Math.max(0, dragDepth - 1);
            if (dragDepth === 0 && dropBanner) dropBanner.classList.remove('visible');
        });
        overlay.addEventListener('drop', async (e) => {
            e.preventDefault();
            dragDepth = 0;
            if (dropBanner) dropBanner.classList.remove('visible');

            const files = e.dataTransfer && e.dataTransfer.files;
            if (files && files.length > 0) {
                const file = files[0];
                const fd = new FormData();
                fd.append('files', file);
                try {
                    const r = await fetch('/api/upload', { method: 'POST', body: fd });
                    const d = await r.json();
                    if (d.ok && d.saved_files && d.saved_files.length > 0) {
                        window.DocReader.open(d.saved_files[0].path);
                        return;
                    }
                } catch (err) {}
                // Client-side direct text fallback
                try {
                    const txt = await file.text();
                    if (txt && window.DocReader) window.DocReader.speakText(txt, file.name);
                } catch (e2) {}
                return;
            }

            const droppedText = e.dataTransfer ? e.dataTransfer.getData('text/plain') : '';
            if (droppedText && droppedText.trim() && window.DocReader) {
                window.DocReader.speakText(droppedText.trim(), 'Dropped Text');
            }
        });
    }

    function _attachMonacoCloseWatcher() {
        if (_monacoObserverAttached) return;
        _monacoObserverAttached = true;

        const bodyObserver = new MutationObserver(() => {
            const backdrop = document.getElementById('wr-monaco-backdrop');
            if (backdrop && !backdrop._docreaderWatched) {
                backdrop._docreaderWatched = true;
                let wasOpen = backdrop.classList.contains('open');
                const attrObs = new MutationObserver(() => {
                    const nowOpen = backdrop.classList.contains('open');
                    if (wasOpen && !nowOpen) {
                        const S = _getState();
                        if (S.isOpen && S.currentPath && !S.isReading) {
                            window.DocReader.reloadCurrent(true);
                        }
                    }
                    wasOpen = nowOpen;
                });
                attrObs.observe(backdrop, { attributes: true, attributeFilter: ['class'] });
            }
        });
        bodyObserver.observe(document.body, { childList: true });
    }

    // ── Quick Folders & Popover Menus (Strictly Separated: Folders vs Recents vs Siblings) ──
    function _normalizeFolderKey(p) {
        return String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    }

    async function loadQuickFolders() {
        let rawList = [];
        try {
            const res = await fetch('/hecos/api/plugins/document_reader/quick_folders', { cache: 'no-store' });
            if (res.ok) {
                const data = await res.json();
                if (data.ok && Array.isArray(data.folders)) {
                    rawList = data.folders;
                }
            }
        } catch (e) {}

        // Guarantee Media folder is ALWAYS first, followed by live Last Folder, without duplicates
        const mediaDefault = 'C:\\Hecos\\hecos\\media';
        const liveLast = window.DocReaderState ? window.DocReaderState.getLastFolder() : '';
        const merged = [];
        const seen = new Set();

        const pushUnique = (label, icon, path) => {
            if (!path) return;
            const key = _normalizeFolderKey(path);
            if (!key || seen.has(key)) return;
            seen.add(key);
            merged.push({ label, icon, path });
        };

        const serverMedia = rawList.find(f => _normalizeFolderKey(f.path).endsWith('/hecos/media') || f.label === 'Media');
        pushUnique('Media', 'fa-folder-open', serverMedia ? serverMedia.path : mediaDefault);

        if (liveLast) {
            pushUnique('Last Folder', 'fa-history', liveLast);
        }

        rawList.forEach(f => {
            if (f.label === 'Last Folder') return;
            const lbl = (f.label === 'Hecos Documents') ? 'Documents' : f.label;
            pushUnique(lbl, f.icon || 'fa-folder', f.path);
        });

        _cachedQuickFolders = merged;
        return merged;
    }

    function closePopovers() {
        document.querySelectorAll('.docreader-popover.open').forEach(p => p.classList.remove('open'));
    }

    async function toggleQuickFoldersMenu(e) {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        const pop = document.getElementById('docreader-folders-popover');
        if (!pop) return;
        const wasOpen = pop.classList.contains('open');
        closePopovers();
        if (wasOpen) return;

        // Open popover immediately so click feels instantaneous
        pop.innerHTML = `<div class="docreader-pop-section-title">Quick Folders</div><div class="docreader-pop-empty">Loading folders...</div>`;
        pop.classList.add('open');

        const folders = await loadQuickFolders();
        if (!pop.classList.contains('open')) return;

        let html = `<div class="docreader-pop-section-title">Quick Folders</div>`;
        if (folders.length === 0) {
            html += `<div class="docreader-pop-empty">No quick folders available.</div>`;
        } else {
            html += `<div class="docreader-recents-list">`;
            folders.forEach((f, idx) => {
                const shortPath = String(f.path || '').replace(/\\/g, '/');
                html += `
                    <div class="docreader-recent-row" data-qf-idx="${idx}" title="${_escHtml(f.path)}">
                        <i class="fas ${_escHtml(f.icon || 'fa-folder')} docreader-recent-icon"></i>
                        <div class="docreader-recent-meta">
                            <div class="docreader-recent-name">${_escHtml(f.label)}</div>
                            <div class="docreader-recent-sub">${_escHtml(shortPath)}</div>
                        </div>
                    </div>
                `;
            });
            html += `</div>`;
        }

        pop.innerHTML = html;

        pop.querySelectorAll('[data-qf-idx]').forEach(row => {
            row.addEventListener('click', (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                const f = folders[parseInt(row.dataset.qfIdx, 10)];
                closePopovers();
                if (f && f.path) {
                    window.DocReader.browseFiles(f.path);
                }
            });
        });
    }

    async function toggleRecentsMenu(e) {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        const pop = document.getElementById('docreader-recents-popover');
        if (!pop) return;
        const wasOpen = pop.classList.contains('open');
        closePopovers();
        if (wasOpen) return;

        const recents = window.DocReaderState ? window.DocReaderState.getRecents() : [];

        let html = `<div class="docreader-pop-section-title" style="display:flex;justify-content:space-between;align-items:center;">
            <span>Recent Documents</span>
            ${recents.length > 0 ? `<button type="button" class="docreader-link-btn" id="docreader-clear-recents">Clear</button>` : ''}
        </div>`;

        if (recents.length === 0) {
            html += `<div class="docreader-pop-empty">No recent documents yet.</div>`;
        } else {
            html += `<div class="docreader-recents-list">`;
            recents.forEach((r, idx) => {
                const pct = (r.totalSentences > 0 && r.currentIndex > 0)
                    ? Math.min(100, Math.round(((r.currentIndex + 1) / r.totalSentences) * 100))
                    : 0;
                const folderShort = (r.folder || '').replace(/\\/g, '/').split('/').slice(-2).join('/');
                html += `
                    <div class="docreader-recent-row" data-recent-idx="${idx}">
                        <i class="fas ${_docTypeIcon(r.docType)} docreader-recent-icon"></i>
                        <div class="docreader-recent-meta">
                            <div class="docreader-recent-name">${_escHtml(r.name)}</div>
                            <div class="docreader-recent-sub">${_escHtml(folderShort)}</div>
                        </div>
                        ${pct > 0 ? `<span class="docreader-resume-badge" title="Saved position: sentence ${r.currentIndex + 1} of ${r.totalSentences}">${pct}%</span>` : ''}
                        <button type="button" class="docreader-recent-del" data-del-idx="${idx}" title="Remove from recents">&times;</button>
                    </div>
                `;
            });
            html += `</div>`;
        }

        pop.innerHTML = html;
        pop.classList.add('open');

        pop.querySelectorAll('.docreader-recent-row').forEach(row => {
            row.onclick = (ev) => {
                if (ev.target.closest('.docreader-recent-del')) return;
                ev.stopPropagation();
                const r = recents[parseInt(row.dataset.recentIdx, 10)];
                closePopovers();
                if (r && r.path) window.DocReader.open(r.path, { resume: true });
            };
        });

        pop.querySelectorAll('.docreader-recent-del').forEach(delBtn => {
            delBtn.onclick = (ev) => {
                ev.stopPropagation();
                const r = recents[parseInt(delBtn.dataset.delIdx, 10)];
                if (r && window.DocReaderState) {
                    window.DocReaderState.removeRecent(r.path);
                    pop.classList.remove('open');
                    toggleRecentsMenu();
                }
            };
        });

        const clearBtn = pop.querySelector('#docreader-clear-recents');
        if (clearBtn) {
            clearBtn.onclick = (ev) => {
                ev.stopPropagation();
                if (window.DocReaderState) window.DocReaderState.clearRecents();
                closePopovers();
            };
        }
    }

    function toggleSiblingsMenu(e) {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        const STATE = _getState();
        const pop = document.getElementById('docreader-siblings-popover');
        if (!pop) return;
        const wasOpen = pop.classList.contains('open');
        closePopovers();
        if (wasOpen) return;

        const siblings = STATE.siblings || [];
        const folderLabel = STATE.currentFolder || '';
        let html = `<div class="docreader-pop-section-title" title="${_escHtml(folderLabel)}">
            <i class="fas fa-folder-open"></i> ${_escHtml(folderLabel.split('/').slice(-2).join('/') || 'Current Folder')} (${siblings.length})
        </div>`;

        if (siblings.length === 0) {
            html += `<div class="docreader-pop-empty">No other readable files detected in this folder.</div>`;
        } else {
            html += `<div class="docreader-recents-list">`;
            siblings.forEach((sib, idx) => {
                const isCur = idx === STATE.siblingIndex;
                html += `
                    <div class="docreader-recent-row ${isCur ? 'active-sibling' : ''}" data-sib-idx="${idx}">
                        <i class="fas ${_docTypeIcon(sib.doc_type)} docreader-recent-icon"></i>
                        <div class="docreader-recent-meta">
                            <div class="docreader-recent-name">${_escHtml(sib.name)}</div>
                        </div>
                        ${sib.ext ? `<span class="docreader-ext-tag">${_escHtml(sib.ext.toUpperCase())}</span>` : ''}
                    </div>
                `;
            });
            html += `</div>`;
        }

        pop.innerHTML = html;
        pop.classList.add('open');

        const activeEl = pop.querySelector('.active-sibling');
        if (activeEl) {
            setTimeout(() => activeEl.scrollIntoView({ block: 'nearest' }), 20);
        }

        pop.querySelectorAll('[data-sib-idx]').forEach(row => {
            row.onclick = (ev) => {
                ev.stopPropagation();
                const sib = siblings[parseInt(row.dataset.sibIdx, 10)];
                closePopovers();
                if (sib && sib.path) window.DocReader.open(sib.path, { resume: true });
            };
        });
    }

    function updateHeaderMeta() {
        const STATE = _getState();
        const sibBar = document.getElementById('docreader-sibling-bar');
        const fnameEl = document.getElementById('docreader-filename');
        const fIconEl = document.getElementById('docreader-file-icon');
        const sibCountEl = document.getElementById('docreader-sibling-count');
        const prevBtn = document.getElementById('docreader-sib-prev');
        const nextBtn = document.getElementById('docreader-sib-next');
        const monacoBtn = document.getElementById('docreader-monaco-btn');
        const reloadBtn = document.getElementById('docreader-reload-btn');
        const sidebarBtn = document.getElementById('docreader-sidebar-btn');
        const pdfModes = document.getElementById('docreader-view-modes');
        const mdCodeGroup = document.getElementById('docreader-md-code-group');
        const codeModes = document.getElementById('docreader-code-modes');

        if (!STATE.currentPath || STATE.isHomeView) {
            if (sibBar) sibBar.style.display = 'none';
            if (monacoBtn) monacoBtn.style.display = 'none';
            if (reloadBtn) reloadBtn.style.display = 'none';
            if (sidebarBtn) sidebarBtn.style.display = 'none';
            if (pdfModes) pdfModes.style.display = 'none';
            if (mdCodeGroup) mdCodeGroup.style.display = 'none';
            if (codeModes) codeModes.style.display = 'none';
            return;
        }

        if (sibBar) sibBar.style.display = 'inline-flex';
        if (sidebarBtn) sidebarBtn.style.display = 'inline-flex';
        if (fnameEl) fnameEl.textContent = STATE.currentFilename || STATE.currentPath.split('/').pop();
        if (fIconEl) fIconEl.className = `fas ${_docTypeIcon(STATE.docType)}`;

        const sibTotal = (STATE.siblings && STATE.siblings.length) || 0;
        if (sibCountEl) {
            sibCountEl.textContent = (sibTotal > 1 && STATE.siblingIndex >= 0)
                ? `${STATE.siblingIndex + 1}/${sibTotal}`
                : '';
        }
        if (prevBtn) prevBtn.disabled = !(sibTotal > 1 && STATE.siblingIndex > 0);
        if (nextBtn) nextBtn.disabled = !(sibTotal > 1 && STATE.siblingIndex >= 0 && STATE.siblingIndex < sibTotal - 1);

        if (reloadBtn) reloadBtn.style.display = 'inline-flex';
        if (monacoBtn) monacoBtn.style.display = STATE.monacoSupported ? 'inline-flex' : 'none';

        if (pdfModes) pdfModes.style.display = STATE.docType === 'pdf' ? 'flex' : 'none';
        if (mdCodeGroup) {
            mdCodeGroup.style.display = (STATE.docType === 'md' || STATE.docType === 'docx') ? 'flex' : 'none';
            const sel = document.getElementById('docreader-codeblock-mode');
            if (sel) sel.value = STATE.codeBlockMode || 'announce';
        }
        if (codeModes) {
            codeModes.style.display = STATE.docType === 'code' ? 'flex' : 'none';
            document.getElementById('docreader-codemode-all')?.classList.toggle('active', STATE.codeFileMode !== 'comments');
            document.getElementById('docreader-codemode-comments')?.classList.toggle('active', STATE.codeFileMode === 'comments');
        }
    }

    // ── Minimal Landing / Paste Canvas (Zero Duplicate Top-Bar Buttons!) ─────
    async function renderHomeView() {
        const STATE = _getState();
        STATE.isHomeView = true;
        updateHeaderMeta();

        const contentEl = document.getElementById('docreader-content');
        const tocEl = document.getElementById('docreader-toc');
        const sidebar = document.getElementById('docreader-sidebar');
        if (tocEl) tocEl.innerHTML = '';
        if (sidebar) {
            sidebar.classList.remove('open');
            STATE.sidebarOpen = false;
        }
        if (!contentEl) return;

        const hkCombo = (STATE.hotkeyStatus && STATE.hotkeyStatus.read_combo) ? STATE.hotkeyStatus.read_combo.toUpperCase() : 'CTRL+ALT+SPACE';

        contentEl.innerHTML = `
            <div class="docreader-home docreader-home-minimal">
                <div class="docreader-home-card docreader-scratchpad-card">
                    <div class="docreader-scratchpad-head">
                        <div>
                            <div class="docreader-home-card-title" style="margin-bottom:4px;">
                                <i class="fas fa-align-left"></i> Quick Text Reader &amp; Drop Zone
                            </div>
                            <div class="docreader-scratchpad-sub">
                                Use the top bar for <strong>Open</strong>, <strong>Folders</strong>, <strong>Recents</strong>, <strong>Clipboard</strong>, and <strong>Float</strong> — or drop a file anywhere here / paste text below. Global shortcut in any app: <kbd>${_escHtml(hkCombo)}</kbd>
                            </div>
                        </div>
                    </div>
                    <textarea id="dr-home-paste" class="docreader-paste-area" rows="9" placeholder="Paste or type any text, Markdown, or message here and press Read Text..."></textarea>
                    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
                        <button type="button" class="docreader-btn" id="dr-home-paste-clear">Clear</button>
                        <button type="button" class="docreader-cta-btn primary" id="dr-home-paste-play"><i class="fas fa-play"></i> Read Text</button>
                    </div>
                </div>
            </div>
        `;

        const pasteArea = contentEl.querySelector('#dr-home-paste');
        contentEl.querySelector('#dr-home-paste-clear')?.addEventListener('click', () => {
            if (pasteArea) pasteArea.value = '';
        });
        contentEl.querySelector('#dr-home-paste-play')?.addEventListener('click', () => {
            const val = pasteArea ? pasteArea.value.trim() : '';
            if (val) window.DocReader.speakText(val, 'Pasted Text');
        });
    }

    // ── Load Hecos Presets, Audio Presets, and Voices from Backend ───────────
    async function loadHecosPresets() {
        const STATE = _getState();
        try {
            const res = await fetch('/hecos/api/plugins/document_reader/presets', { cache: 'no-store' });
            if (res.ok) {
                const data = await res.json();
                if (data.ok) {
                    if (Array.isArray(data.presets)) STATE.availablePresets = data.presets;
                    STATE.activePresetName = data.active_preset_name || 'Active GP';
                    STATE.systemActiveEngine = data.active_engine || 'kokoro';
                    STATE.audioPresetsMap = data.audio_presets || {};
                    STATE.audioVoicesMap = data.voices || {};

                    populatePresetSelect();
                    populateEngineSelect();
                    populateVoiceAndPresetSelect();
                    if (window.DocReaderState) window.DocReaderState.notifySubscribers('presets', data);
                    return;
                }
            }
        } catch (e) {
            console.warn('[DocReader] Presets API load failed, falling back:', e);
        }

        try {
            const soulsRes = await fetch('/api/souls', { cache: 'no-store' });
            if (soulsRes && soulsRes.ok) {
                const soulsData = await soulsRes.json();
                if (soulsData.ok && Array.isArray(soulsData.souls)) {
                    STATE.availablePresets = soulsData.souls.map(s => ({
                        id: s.meta.id,
                        name: s.meta.name,
                        engine: s.voice?.tts_engine ? s.voice.tts_engine.toUpperCase() : 'LOCAL',
                        voice: s.voice?.tts_voice || ''
                    }));
                    populatePresetSelect();
                    populateEngineSelect();
                    populateVoiceAndPresetSelect();
                }
            }
        } catch (err) {}
    }

    function populatePresetSelect(targetEl) {
        const STATE = _getState();
        const pSelect = targetEl || document.getElementById('docreader-preset-select');
        if (!pSelect) return;
        pSelect.innerHTML = '';

        const currOpt = document.createElement('option');
        currOpt.value = 'current';
        currOpt.textContent = `✨ Active GP (${STATE.activePresetName || 'Hecos'})`;
        pSelect.appendChild(currOpt);

        if (Array.isArray(STATE.availablePresets)) {
            STATE.availablePresets.forEach(p => {
                const opt = document.createElement('option');
                opt.value = p.id;
                opt.textContent = `${p.name} (${p.engine}${p.voice ? ' · ' + p.voice : ''})`;
                pSelect.appendChild(opt);
            });
        }

        if (STATE.hecosPresetId) pSelect.value = STATE.hecosPresetId;
    }

    function populateEngineSelect(targetEl) {
        const STATE = _getState();
        const eSelect = targetEl || document.getElementById('docreader-engine-select');
        if (!eSelect) return;
        if (STATE.audioEngine) eSelect.value = STATE.audioEngine;
    }

    function populateVoiceAndPresetSelect(targetEl) {
        const STATE = _getState();
        const vSelect = targetEl || document.getElementById('docreader-voice-select');
        if (!vSelect) return;
        vSelect.innerHTML = '';

        const engine = STATE.audioEngine || 'auto';

        if (engine === 'browser') {
            const group = document.createElement('optgroup');
            group.label = 'Browser Voices (Web Speech)';
            const voices = (typeof speechSynthesis !== 'undefined') ? speechSynthesis.getVoices() : [];
            if (voices && voices.length > 0) {
                const priority = ['it', 'en', 'es', 'fr', 'de', 'pt'];
                const sorted = [...voices].sort((a, b) => {
                    const aLang = a.lang.split('-')[0].toLowerCase();
                    const bLang = b.lang.split('-')[0].toLowerCase();
                    const aIdx = priority.indexOf(aLang);
                    const bIdx = priority.indexOf(bLang);
                    if (aIdx !== -1 && bIdx !== -1) return aIdx - bIdx;
                    if (aIdx !== -1) return -1;
                    if (bIdx !== -1) return 1;
                    return a.name.localeCompare(b.name);
                });
                sorted.forEach(v => {
                    const opt = document.createElement('option');
                    opt.value = 'browser:' + v.name;
                    opt.textContent = `${v.name} (${v.lang})`;
                    group.appendChild(opt);
                });
            } else {
                const opt = document.createElement('option');
                opt.value = 'browser:default';
                opt.textContent = 'Browser Default Voice';
                group.appendChild(opt);
            }
            vSelect.appendChild(group);
            if (STATE.selectedVoice) vSelect.value = 'browser:' + STATE.selectedVoice;
            return;
        }

        const defaultOpt = document.createElement('option');
        defaultOpt.value = 'default';
        defaultOpt.textContent = (engine === 'auto')
            ? `✨ Default Voice (Auto: ${STATE.systemActiveEngine || 'Kokoro'})`
            : `✨ Default Voice (${engine.toUpperCase()})`;
        vSelect.appendChild(defaultOpt);

        const presets = (STATE.audioPresetsMap && STATE.audioPresetsMap[engine]) || [];
        if (presets.length > 0) {
            const pGroup = document.createElement('optgroup');
            pGroup.label = `${engine.toUpperCase()} Audio Presets`;
            presets.forEach(pName => {
                const opt = document.createElement('option');
                opt.value = 'preset:' + pName;
                opt.textContent = `🎙️ ${pName}`;
                pGroup.appendChild(opt);
            });
            vSelect.appendChild(pGroup);
        }

        const voicesObj = (STATE.audioVoicesMap && STATE.audioVoicesMap[engine]) || {};
        const voiceKeys = Object.keys(voicesObj);
        if (voiceKeys.length > 0) {
            const vGroup = document.createElement('optgroup');
            vGroup.label = `${engine.toUpperCase()} Voices & Clones`;
            voiceKeys.forEach(vId => {
                const opt = document.createElement('option');
                opt.value = 'voice:' + vId;
                const vLabel = voicesObj[vId] || vId;
                opt.textContent = (vLabel.startsWith('🎭') || vLabel.startsWith('✨')) ? vLabel : `🗣️ ${vLabel}`;
                vGroup.appendChild(opt);
            });
            vSelect.appendChild(vGroup);
        }

        if (engine === 'auto') {
            const kPresets = (STATE.audioPresetsMap && STATE.audioPresetsMap.kokoro) || [];
            if (kPresets.length > 0) {
                const kpGroup = document.createElement('optgroup');
                kpGroup.label = 'Kokoro Audio Presets';
                kPresets.forEach(pName => {
                    const opt = document.createElement('option');
                    opt.value = 'preset:' + pName;
                    opt.textContent = `🎙️ ${pName}`;
                    kpGroup.appendChild(opt);
                });
                vSelect.appendChild(kpGroup);
            }

            const kVoices = (STATE.audioVoicesMap && STATE.audioVoicesMap.kokoro) || {};
            Object.keys(kVoices).forEach((vId, i, arr) => {
                if (i === 0) {
                    const kvGroup = document.createElement('optgroup');
                    kvGroup.label = 'Kokoro Voices';
                    arr.forEach(id => {
                        const opt = document.createElement('option');
                        opt.value = 'voice:' + id;
                        opt.textContent = kVoices[id] || id;
                        kvGroup.appendChild(opt);
                    });
                    vSelect.appendChild(kvGroup);
                }
            });

            const piperVoices = (STATE.audioVoicesMap && STATE.audioVoicesMap.piper) || {};
            Object.keys(piperVoices).forEach((vId, i, arr) => {
                if (i === 0) {
                    const ppGroup = document.createElement('optgroup');
                    ppGroup.label = 'Piper Voices';
                    arr.forEach(id => {
                        const opt = document.createElement('option');
                        opt.value = 'voice:' + id;
                        opt.textContent = piperVoices[id] || id;
                        ppGroup.appendChild(opt);
                    });
                    vSelect.appendChild(ppGroup);
                }
            });
        }

        if (STATE.audioPreset) {
            vSelect.value = 'preset:' + STATE.audioPreset;
        } else if (STATE.audioVoice && STATE.audioVoice !== 'default') {
            vSelect.value = 'voice:' + STATE.audioVoice;
        } else {
            vSelect.value = 'default';
        }
    }

    async function loadConfig() {
        const STATE = _getState();
        try {
            const res = await fetch('/hecos/api/plugins/document_reader/config');
            if (!res.ok) return;
            const cfg = await res.json();
            if (cfg.voice_source) STATE.voiceSource = cfg.voice_source;
            if (cfg.hecos_preset) STATE.hecosPresetId = cfg.hecos_preset;
            if (cfg.audio_engine) STATE.audioEngine = cfg.audio_engine;
            if (cfg.audio_preset !== undefined) STATE.audioPreset = cfg.audio_preset;
            if (cfg.audio_voice) STATE.audioVoice = cfg.audio_voice;
            if (cfg.default_voice) STATE.selectedVoice = cfg.default_voice;
            if (cfg.default_rate) STATE.rate = parseFloat(cfg.default_rate);
            if (cfg.default_pitch) STATE.pitch = parseFloat(cfg.default_pitch);
            if (cfg.default_volume !== undefined) STATE.volume = parseFloat(cfg.default_volume);
            if (cfg.code_block_mode) STATE.codeBlockMode = cfg.code_block_mode;
            if (cfg.code_file_mode) STATE.codeFileMode = cfg.code_file_mode;
            if (typeof cfg.clipboard_watch === 'boolean') STATE.clipboardWatch = cfg.clipboard_watch;
            if (cfg.hotkey_status) STATE.hotkeyStatus = cfg.hotkey_status;
            if (cfg.last_folder && window.DocReaderState && !localStorage.getItem('hecos_docreader_last_folder')) {
                window.DocReaderState.setLastFolder(cfg.last_folder);
            }
            if (cfg.highlight_color) {
                document.documentElement.style.setProperty('--docreader-highlight-color', cfg.highlight_color);
            }
            if (typeof cfg.word_highlight === 'boolean') STATE.wordHighlight = cfg.word_highlight;

            updateSpeedUI(STATE.rate);
            const volSlider = document.getElementById('docreader-volume');
            if (volSlider) volSlider.value = STATE.volume;

            syncVoiceUI();
            if (window.DocReaderState) window.DocReaderState.notifySubscribers('config', cfg);
        } catch (e) {
            console.warn('[DocReader] Failed to load config:', e);
        }
    }

    async function saveConfig() {
        const STATE = _getState();
        try {
            await fetch('/hecos/api/plugins/document_reader/config', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    voice_source: STATE.voiceSource,
                    hecos_preset: STATE.hecosPresetId,
                    audio_engine: STATE.audioEngine,
                    audio_preset: STATE.audioPreset,
                    audio_voice: STATE.audioVoice,
                    default_voice: STATE.selectedVoice,
                    default_rate: STATE.rate,
                    default_pitch: STATE.pitch,
                    default_volume: STATE.volume,
                    code_block_mode: STATE.codeBlockMode,
                    code_file_mode: STATE.codeFileMode
                })
            });
            if (window.DocReaderState) window.DocReaderState.notifySubscribers('config_saved', STATE);
        } catch (e) {
            console.warn('[DocReader] Failed to save config:', e);
        }
    }

    function updateSpeedUI(val) {
        const speedSlider = document.getElementById('docreader-speed-slider');
        if (speedSlider) speedSlider.value = val;
        const speedBadge = document.getElementById('docreader-speed-badge');
        const helper = window.DocReaderState ? window.DocReaderState.formatSpeed : (v => v + '×');
        if (speedBadge) speedBadge.textContent = helper(val);
        if (window.DocReaderState) window.DocReaderState.notifySubscribers('speed', val);
    }

    function syncVoiceUI() {
        populateEngineSelect();
        populatePresetSelect();
        populateVoiceAndPresetSelect();
    }

    function populateVoices() {
        const STATE = _getState();
        if (STATE.audioEngine === 'browser') {
            populateVoiceAndPresetSelect();
        }
    }

    function handleSelectionTooltip() {
        const STATE = _getState();
        const sel = window.getSelection();
        const selectedText = sel ? sel.toString().trim() : '';
        const tooltip = document.getElementById('docreader-selection-tooltip');
        if (!tooltip) return;

        if (selectedText.length > 2) {
            STATE._selectedText = selectedText;
            const range = sel.getRangeAt(0);
            const rect = range.getBoundingClientRect();
            tooltip.style.top = Math.max(60, rect.bottom + 8) + 'px';
            tooltip.style.left = Math.max(12, Math.min(window.innerWidth - 260, rect.left)) + 'px';
            tooltip.classList.add('visible');
        } else {
            tooltip.classList.remove('visible');
        }
    }

    // ── In-Place Rich DOM Sentence & Word Segmenter (No Duplicate Text Strip!) ──
    function _wrapWordsInContainer(containerEl) {
        const walker = document.createTreeWalker(containerEl, NodeFilter.SHOW_TEXT, null);
        const textNodes = [];
        let n;
        while ((n = walker.nextNode())) {
            if (n.nodeValue && /\S/.test(n.nodeValue)) {
                textNodes.push(n);
            }
        }
        textNodes.forEach(tNode => {
            const parts = tNode.nodeValue.split(/(\s+)/);
            const frag = document.createDocumentFragment();
            parts.forEach(part => {
                if (!part) return;
                if (/^\s+$/.test(part)) {
                    frag.appendChild(document.createTextNode(part));
                } else {
                    const wSpan = document.createElement('span');
                    wSpan.className = 'docreader-word';
                    wSpan.textContent = part;
                    wSpan.onclick = (e) => {
                        if (e.target.closest('a')) return;
                        // Single click on word starts sentence reading; Alt+Click speaks single word
                        if (e.altKey && window.DocReaderAudio) {
                            e.stopPropagation();
                            window.DocReaderAudio.readSingleWord(part);
                        }
                    };
                    frag.appendChild(wSpan);
                }
            });
            if (tNode.parentNode) {
                tNode.parentNode.replaceChild(frag, tNode);
            }
        });
    }

    function _bindSentenceClick(spanEl) {
        spanEl.onclick = (e) => {
            if (e.target.closest('a')) return;
            const sel = window.getSelection();
            if (sel && sel.toString().trim().length > 2) return;
            e.stopPropagation();
            const idx = parseInt(spanEl.dataset.sentenceIdx, 10);
            if (!isNaN(idx) && window.DocReader) {
                window.DocReader.readFromIndex(idx);
            }
        };
    }

    function _locateOffsetInTextNodes(rootEl, charOffset, isEnd) {
        const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, null);
        let acc = 0;
        let node;
        let lastNode = null;
        while ((node = walker.nextNode())) {
            const len = node.nodeValue.length;
            lastNode = node;
            if (isEnd ? (charOffset <= acc + len) : (charOffset < acc + len)) {
                return { node, offset: Math.max(0, Math.min(len, charOffset - acc)) };
            }
            acc += len;
        }
        if (lastNode) {
            return { node: lastNode, offset: lastNode.nodeValue.length };
        }
        return null;
    }

    function _segmentBlockElementInPlace(blockEl, speechPrefix, registerSentenceFn) {
        const splitter = window.DocReaderState ? window.DocReaderState.splitIntoSentences : (t => [t]);
        const normalizer = window.DocReaderState ? window.DocReaderState.normalizeTextForSpeech : (t => t);

        const fullText = blockEl.textContent || '';
        if (!fullText.trim()) return;

        const rawSentences = splitter(fullText);
        if (rawSentences.length === 0) return;

        if (rawSentences.length === 1) {
            const span = document.createElement('span');
            span.className = 'docreader-sentence';
            while (blockEl.firstChild) {
                span.appendChild(blockEl.firstChild);
            }
            blockEl.appendChild(span);
            _wrapWordsInContainer(span);

            const cleanVis = rawSentences[0].trim();
            const cleanSpeech = normalizer((speechPrefix ? speechPrefix + ' ' : '') + cleanVis);
            registerSentenceFn({ text: cleanVis, speechText: cleanSpeech, el: span });
            _bindSentenceClick(span);
            return;
        }

        // Locate exact [start, end) ranges for each sentence inside fullText
        const ranges = [];
        let cursor = 0;
        rawSentences.forEach(sText => {
            const idx = fullText.indexOf(sText, cursor);
            if (idx !== -1) {
                ranges.push({ start: idx, end: idx + sText.length, text: sText });
                cursor = idx + sText.length;
            }
        });

        if (ranges.length <= 1) {
            const span = document.createElement('span');
            span.className = 'docreader-sentence';
            while (blockEl.firstChild) span.appendChild(blockEl.firstChild);
            blockEl.appendChild(span);
            _wrapWordsInContainer(span);
            const cleanVis = fullText.replace(/\s+/g, ' ').trim();
            registerSentenceFn({
                text: cleanVis,
                speechText: normalizer((speechPrefix ? speechPrefix + ' ' : '') + cleanVis),
                el: span
            });
            _bindSentenceClick(span);
            return;
        }

        // Extract and wrap from LAST sentence backwards so earlier offsets remain untouched
        const createdEntries = [];
        for (let rIdx = ranges.length - 1; rIdx >= 0; rIdx--) {
            const r = ranges[rIdx];
            try {
                const sPos = _locateOffsetInTextNodes(blockEl, r.start, false);
                const ePos = _locateOffsetInTextNodes(blockEl, r.end, true);
                if (!sPos || !ePos) continue;

                const domRange = document.createRange();
                domRange.setStart(sPos.node, sPos.offset);
                domRange.setEnd(ePos.node, ePos.offset);

                const frag = domRange.extractContents();
                const span = document.createElement('span');
                span.className = 'docreader-sentence';
                span.appendChild(frag);
                domRange.insertNode(span);
                _wrapWordsInContainer(span);

                const pref = (rIdx === 0 && speechPrefix) ? (speechPrefix + ' ') : '';
                createdEntries.unshift({
                    text: r.text.replace(/\s+/g, ' ').trim(),
                    speechText: normalizer(pref + r.text),
                    el: span
                });
            } catch (e) {}
        }

        createdEntries.forEach(entry => {
            registerSentenceFn(entry);
            _bindSentenceClick(entry.el);
        });
    }

    function _instrumentRichDocumentRoot(rootEl) {
        const STATE = _getState();
        const normalizer = window.DocReaderState ? window.DocReaderState.normalizeTextForSpeech : (t => t);
        STATE.tocItems = [];
        let globalIdx = 0;

        function registerSentence(item) {
            item.el.dataset.sentenceIdx = globalIdx;
            STATE.sentences.push({
                text: item.text,
                speechText: item.speechText,
                el: item.el,
                pageIdx: 0,
                pageNum: 1,
                isCodeBlock: !!item.isCodeBlock,
                codeLang: item.codeLang || '',
                codeLines: item.codeLines || 0,
                rawCode: item.rawCode || '',
                skipInFlow: !!item.skipInFlow
            });
            globalIdx++;
        }

        function walkElement(el, inheritedAlertPrefix) {
            if (!el || el.nodeType !== Node.ELEMENT_NODE) return;
            const tag = el.tagName.toLowerCase();

            if (el.classList.contains('docreader-md-alert-title')) return;

            // GitHub Alert container
            if (el.classList.contains('docreader-md-alert')) {
                const kind = el.getAttribute('data-alert-kind') || 'Note';
                let usedPrefix = false;
                const body = el.querySelector('.docreader-md-alert-body') || el;
                Array.from(body.children).forEach(child => {
                    walkElement(child, !usedPrefix ? `${kind}:` : '');
                    usedPrefix = true;
                });
                return;
            }

            // Fenced Code Block
            if (tag === 'pre') {
                const codeEl = el.querySelector('code');
                const rawCode = codeEl ? (codeEl.textContent || '') : (el.textContent || '');
                const lang = el.getAttribute('data-code-lang') || '';
                const lineCount = parseInt(el.getAttribute('data-code-lines') || '0', 10) || rawCode.trim().split('\n').length;
                el.classList.add('docreader-sentence', 'docreader-code-sentence');

                const mode = STATE.codeBlockMode || 'announce';
                let speechText = '';
                let skipInFlow = false;
                if (mode === 'skip') {
                    skipInFlow = true;
                    speechText = `Code block${lang && lang !== 'code' ? ' in ' + lang : ''}, ${lineCount} lines.`;
                } else if (mode === 'read') {
                    speechText = rawCode.replace(/[{}()[\];]/g, ' ').replace(/\s+/g, ' ').trim();
                } else {
                    speechText = `Code block${lang && lang !== 'code' ? ' in ' + lang : ''}, ${lineCount} line${lineCount === 1 ? '' : 's'}.`;
                }

                registerSentence({
                    text: `[${(lang || 'code').toUpperCase()} — ${lineCount} lines]`,
                    speechText,
                    el,
                    isCodeBlock: true,
                    codeLang: lang,
                    codeLines: lineCount,
                    rawCode,
                    skipInFlow
                });
                _bindSentenceClick(el);
                return;
            }

            // Headings -> record in Outline TOC + segment text
            if (/^h[1-6]$/.test(tag)) {
                const level = parseInt(tag.substring(1), 10);
                const hText = (el.textContent || '').trim();
                const startSentenceIdx = globalIdx;
                _segmentBlockElementInPlace(el, inheritedAlertPrefix, registerSentence);
                if (hText) {
                    STATE.tocItems.push({
                        level,
                        title: hText,
                        el,
                        sentenceIdx: startSentenceIdx
                    });
                }
                return;
            }

            // Table -> each row is a clean highlightable & speakable unit
            if (tag === 'table') {
                el.querySelectorAll('tr').forEach((tr, rIdx) => {
                    const cells = Array.from(tr.querySelectorAll('th, td'));
                    const cellTexts = cells.map(c => (c.textContent || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
                    if (cellTexts.length === 0) return;

                    cells.forEach(c => _wrapWordsInContainer(c));
                    tr.classList.add('docreader-sentence', 'docreader-table-row-sentence');
                    const rowVis = cellTexts.join(' · ');
                    const rowSpeech = normalizer((rIdx === 0 ? 'Table columns: ' : '') + cellTexts.join(', ') + '.');
                    registerSentence({ text: rowVis, speechText: rowSpeech, el: tr });
                    _bindSentenceClick(tr);
                });
                return;
            }

            // List item -> handle nested lists cleanly without wrapping child <ul>/<ol>
            if (tag === 'li') {
                const blockChildren = Array.from(el.children).filter(c =>
                    /^(p|ul|ol|pre|blockquote|table|div)$/i.test(c.tagName)
                );
                if (blockChildren.length === 0) {
                    _segmentBlockElementInPlace(el, inheritedAlertPrefix, registerSentence);
                } else {
                    // Wrap any leading inline nodes before first nested block child into a helper span
                    const inlineNodes = [];
                    Array.from(el.childNodes).forEach(cn => {
                        if (cn.nodeType === Node.ELEMENT_NODE && /^(p|ul|ol|pre|blockquote|table|div)$/i.test(cn.tagName)) {
                            if (inlineNodes.length > 0) {
                                const hasText = inlineNodes.some(n => (n.textContent || '').trim().length > 0);
                                if (hasText) {
                                    const wrapSpan = document.createElement('span');
                                    el.insertBefore(wrapSpan, inlineNodes[0]);
                                    inlineNodes.forEach(n => wrapSpan.appendChild(n));
                                    _segmentBlockElementInPlace(wrapSpan, inheritedAlertPrefix, registerSentence);
                                }
                                inlineNodes.length = 0;
                            }
                            walkElement(cn, '');
                        } else {
                            inlineNodes.push(cn);
                        }
                    });
                    if (inlineNodes.length > 0 && inlineNodes.some(n => (n.textContent || '').trim().length > 0)) {
                        const wrapSpan = document.createElement('span');
                        el.insertBefore(wrapSpan, inlineNodes[0]);
                        inlineNodes.forEach(n => wrapSpan.appendChild(n));
                        _segmentBlockElementInPlace(wrapSpan, '', registerSentence);
                    }
                }
                return;
            }

            if (tag === 'p') {
                _segmentBlockElementInPlace(el, inheritedAlertPrefix, registerSentence);
                return;
            }

            if (tag === 'blockquote' || tag === 'section' || tag === 'article' || tag === 'div' || tag === 'ul' || tag === 'ol') {
                const hasElementChildren = Array.from(el.children).some(c =>
                    /^(p|h[1-6]|ul|ol|li|pre|blockquote|table|div|section|article)$/i.test(c.tagName)
                );
                if (hasElementChildren) {
                    let first = true;
                    Array.from(el.children).forEach(child => {
                        walkElement(child, first ? inheritedAlertPrefix : '');
                        first = false;
                    });
                } else if ((el.textContent || '').trim()) {
                    _segmentBlockElementInPlace(el, inheritedAlertPrefix, registerSentence);
                }
            }
        }

        Array.from(rootEl.children).forEach(child => walkElement(child, ''));

        // Fallback if document had raw top-level text nodes without block tags
        if (STATE.sentences.length === 0 && (rootEl.textContent || '').trim()) {
            _segmentBlockElementInPlace(rootEl, '', registerSentence);
        }
    }

    function _renderCodeDocument(docData, container, tocEl) {
        const STATE = _getState();
        const codeLines = docData.codeLines || [];
        const lang = (docData.language || 'code').toUpperCase();
        const commentsOnly = STATE.codeFileMode === 'comments';

        const card = document.createElement('div');
        card.className = 'docreader-page-card docreader-code-card';

        const header = document.createElement('div');
        header.className = 'docreader-page-header';
        header.innerHTML = `
            <span class="docreader-page-badge"><i class="fas fa-file-code"></i> ${_escHtml(lang)} · ${codeLines.length} lines</span>
            <span style="font-size:0.78em;color:rgba(255,255,255,0.45);">Click any line to start reading · ${commentsOnly ? 'Comments & Docstrings mode' : 'All lines mode'}</span>
        `;
        card.appendChild(header);

        const tableWrap = document.createElement('div');
        tableWrap.className = 'docreader-code-lines';

        STATE.tocItems = [];
        let globalIdx = 0;

        codeLines.forEach((ln) => {
            const row = document.createElement('div');
            row.className = 'docreader-code-line' + (ln.isComment ? ' is-comment-line' : '');
            row.innerHTML = `<span class="docreader-ln">${ln.lineNum}</span><span class="docreader-lc hljs">${ln.html || '&nbsp;'}</span>`;

            const hasLettersOrDigits = /[A-Za-z0-9À-ÿ]/.test(ln.cleanSpeech || ln.raw);
            const shouldIncludeInSpeech = commentsOnly ? (ln.isComment && !!ln.cleanSpeech) : hasLettersOrDigits;

            if (ln.symbolLabel) {
                STATE.tocItems.push({
                    level: ln.symbolLabel.startsWith('class ') || ln.symbolLabel.startsWith('[') ? 1 : 2,
                    title: `${ln.symbolLabel} (L${ln.lineNum})`,
                    el: row,
                    sentenceIdx: globalIdx
                });
            }

            if (shouldIncludeInSpeech) {
                row.classList.add('docreader-sentence');
                row.dataset.sentenceIdx = globalIdx;

                let speech = ln.isComment ? ln.cleanSpeech : ln.raw.trim();
                // Clean noisy code punctuation for smoother speech
                speech = speech
                    .replace(/_/g, ' ')
                    .replace(/([a-z])([A-Z])/g, '$1 $2')
                    .replace(/[{}()[\];]/g, ' ')
                    .replace(/===|!==|==|!=|<=|>=|=>|->/g, ' ')
                    .replace(/\s+/g, ' ')
                    .trim();

                STATE.sentences.push({
                    text: `L${ln.lineNum}: ${ln.raw.trim()}`,
                    speechText: speech,
                    el: row,
                    pageIdx: 0,
                    pageNum: ln.lineNum
                });
                _bindSentenceClick(row);
                globalIdx++;
            }

            tableWrap.appendChild(row);
        });

        // If commentsOnly yielded 0 comments, provide helpful fallback message
        if (commentsOnly && STATE.sentences.length === 0) {
            const note = document.createElement('div');
            note.className = 'docreader-pop-empty';
            note.innerHTML = 'No comments or docstrings found in this file. Switch to <strong>All Lines</strong> above to read code lines.';
            card.insertBefore(note, tableWrap);
        }

        card.appendChild(tableWrap);
        container.appendChild(card);

        _populateOutlineSidebar(tocEl);
    }

    function _populateOutlineSidebar(tocEl) {
        const STATE = _getState();
        if (!tocEl) return;
        tocEl.innerHTML = '';

        const titleEl = document.getElementById('docreader-sidebar-title');
        if (titleEl) {
            titleEl.innerHTML = `<i class="fas fa-list-tree"></i> <span>Outline (${STATE.tocItems.length})</span>`;
        }

        if (!STATE.tocItems || STATE.tocItems.length === 0) {
            tocEl.innerHTML = `<div class="docreader-pop-empty">No headings or symbols found in this document.</div>`;
            return;
        }

        STATE.tocItems.forEach((item, idx) => {
            const nextItem = STATE.tocItems[idx + 1];
            const div = document.createElement('div');
            div.className = `docreader-toc-item docreader-toc-lvl-${Math.min(4, item.level || 1)}`;
            if (idx === 0) div.classList.add('active');
            div.dataset.sentenceIdx = item.sentenceIdx;
            if (nextItem) div.dataset.nextSentenceIdx = nextItem.sentenceIdx;

            div.innerHTML = `
                <div class="docreader-toc-info">
                    <div class="docreader-toc-title">${_escHtml(item.title)}</div>
                </div>
            `;
            div.onclick = () => {
                if (item.el) item.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                document.querySelectorAll('.docreader-toc-item').forEach(el => el.classList.toggle('active', el === div));
            };
            tocEl.appendChild(div);
        });

        const sidebar = document.getElementById('docreader-sidebar');
        if (sidebar && STATE.tocItems.length >= 3) {
            sidebar.classList.add('open');
            STATE.sidebarOpen = true;
        }
    }

    let _docreaderMermaidLoadPromise = null;
    function _rebindMermaidSentenceElements(articleBody) {
        const STATE = _getState();
        if (!articleBody || !Array.isArray(STATE.sentences)) return;
        const cards = Array.from(articleBody.querySelectorAll('.hecos-mermaid-card'));
        if (!cards.length) return;
        let cardCursor = 0;
        STATE.sentences.forEach((s) => {
            if (!s || !s.isCodeBlock) return;
            const lang = String(s.codeLang || '').toLowerCase();
            if ((lang === 'mermaid' || lang === 'mmd') && (!s.el || !s.el.isConnected) && cardCursor < cards.length) {
                const card = cards[cardCursor++];
                card.classList.add('docreader-sentence');
                card.dataset.sentenceIdx = s.el ? s.el.dataset.sentenceIdx : '';
                s.el = card;
                const kind = card.querySelector('.hecos-mermaid-kind')?.textContent || 'Mermaid';
                if ((STATE.codeBlockMode || 'announce') === 'announce') {
                    s.speechText = `Mermaid diagram: ${kind}.`;
                }
            }
        });
    }

    async function _renderMermaidInArticle(articleBody) {
        if (!articleBody) return;
        const hasMermaidBlock = Boolean(
            articleBody.querySelector('pre > code.language-mermaid, pre > code.lang-mermaid, pre > code.language-mmd, pre > code.lang-mmd')
        );
        if (!hasMermaidBlock) return;
        if (window.HecosMermaid && typeof window.HecosMermaid.renderInContainer === 'function') {
            await window.HecosMermaid.renderInContainer(articleBody, { streaming: false });
            _rebindMermaidSentenceElements(articleBody);
            return;
        }
        if (window.HECOS_MERMAID_AVAILABLE === false) return;
        if (!_docreaderMermaidLoadPromise) {
            _docreaderMermaidLoadPromise = (async () => {
                try {
                    const st = await fetch('/api/mermaid/status', { credentials: 'same-origin' });
                    if (!st.ok) return false;
                    const data = await st.json();
                    window.HECOS_MERMAID_AVAILABLE = Boolean(data && data.enabled);
                    if (!window.HECOS_MERMAID_AVAILABLE) return false;
                    await new Promise((resolve) => {
                        const s = document.createElement('script');
                        s.src = '/assets/vendor/mermaid/hecos_mermaid.js?v=6';
                        s.onload = () => resolve(true);
                        s.onerror = () => resolve(false);
                        document.head.appendChild(s);
                    });
                    return Boolean(window.HecosMermaid);
                } catch (_) {
                    return false;
                }
            })();
        }
        const ok = await _docreaderMermaidLoadPromise;
        if (ok && window.HecosMermaid && typeof window.HecosMermaid.renderInContainer === 'function') {
            await window.HecosMermaid.renderInContainer(articleBody, { streaming: false });
            _rebindMermaidSentenceElements(articleBody);
        }
    }

    // ── Render Pages and Content Area ────────────────────────────────────────
    function renderContent(docData, sessionId, resumeIndex = 0) {
        const STATE = _getState();
        if (sessionId && STATE._sessionId !== sessionId) return;
        const contentEl = document.getElementById('docreader-content');
        const tocEl = document.getElementById('docreader-toc');
        if (!contentEl) return;

        STATE.isHomeView = false;
        STATE.docType = docData.docType || 'pdf';
        updateHeaderMeta();

        contentEl.innerHTML = '';
        if (tocEl) tocEl.innerHTML = '';
        STATE.sentences = [];
        STATE.tocItems = [];

        const isPdf = docData.docType === 'pdf';
        const isCode = docData.docType === 'code';

        const defaultMode = isPdf ? 'visual' : 'text';
        STATE.viewMode = defaultMode;

        const container = document.createElement('div');
        container.className = `docreader-pages-container docreader-view-${defaultMode}`;
        container.id = 'docreader-pages-container';
        contentEl.appendChild(container);

        if (isCode) {
            _renderCodeDocument(docData, container, tocEl);
            _applyInitialPosition(resumeIndex);
            return;
        }

        if (!isPdf) {
            // Rich single-surface rendering for Markdown, DOCX, HTML, and Plain Text (zero duplicate strip!)
            const page = (docData.pages && docData.pages[0]) || { htmlContent: '', text: '' };
            const richCard = document.createElement('div');
            richCard.className = `docreader-page-card docreader-rich-article docreader-type-${docData.docType}`;
            richCard.id = 'docreader-page-1';

            const articleBody = document.createElement('div');
            articleBody.className = 'docreader-markdown-body';
            articleBody.innerHTML = page.htmlContent || `<p>${_escHtml(page.text || '')}</p>`;
            richCard.appendChild(articleBody);
            container.appendChild(richCard);

            _instrumentRichDocumentRoot(articleBody);
            _renderMermaidInArticle(articleBody);
            _populateOutlineSidebar(tocEl);
            _applyInitialPosition(resumeIndex);
            return;
        }

        // PDF Visual / Split / Text Rendering (100% preserved)
        let globalIdx = 0;
        const pages = docData.pages || [];
        const titleEl = document.getElementById('docreader-sidebar-title');
        if (titleEl) titleEl.innerHTML = `<i class="fas fa-bookmark"></i> <span>Pages (${pages.length})</span>`;

        document.querySelectorAll('#docreader-view-modes .docreader-view-btn').forEach(b => b.classList.remove('active'));
        document.getElementById('docreader-mode-visual')?.classList.add('active');

        const splitter = window.DocReaderState ? window.DocReaderState.splitIntoSentences : (t => [t]);
        const normalizer = window.DocReaderState ? window.DocReaderState.normalizeTextForSpeech : (t => t);

        pages.forEach((page, pageIdx) => {
            const pageCard = document.createElement('div');
            pageCard.className = 'docreader-page-card';
            pageCard.id = `docreader-page-${page.pageNum}`;
            pageCard.dataset.pageIdx = pageIdx;
            pageCard.dataset.pageNum = page.pageNum;

            const pageHeader = document.createElement('div');
            pageHeader.className = 'docreader-page-header';
            pageHeader.innerHTML = `
                <span class="docreader-page-badge"><i class="fas fa-file-pdf"></i> Page ${page.pageNum} of ${pages.length}</span>
                <span style="font-size:0.75em;color:rgba(255,255,255,0.4);"><i class="fas fa-mouse-pointer"></i> Click to read</span>
            `;
            pageCard.appendChild(pageHeader);

            const canvasWrap = document.createElement('div');
            canvasWrap.className = 'docreader-canvas-wrap';
            canvasWrap.id = `docreader-canvas-wrap-${page.pageNum}`;
            canvasWrap.innerHTML = `
                <div class="docreader-canvas-loader">
                    <div class="docreader-spinner" style="width:20px;height:20px;border-width:2px;"></div>
                    <span>Rendering Page ${page.pageNum}...</span>
                </div>
            `;
            pageCard.appendChild(canvasWrap);

            const textStrip = document.createElement('div');
            textStrip.className = 'docreader-page-text-strip';
            textStrip.id = `docreader-text-strip-${page.pageNum}`;

            const sentences = splitter(page.text || '');
            if (sentences.length === 0) {
                textStrip.innerHTML = '<span style="opacity:0.4;font-style:italic;font-size:0.85em;">Visual page without extractable text.</span>';
            } else {
                sentences.forEach(sentenceText => {
                    const span = document.createElement('span');
                    span.className = 'docreader-sentence';
                    span.dataset.sentenceIdx = globalIdx;

                    const words = sentenceText.split(/(\s+)/);
                    words.forEach(word => {
                        if (/^\s+$/.test(word)) {
                            span.appendChild(document.createTextNode(word));
                        } else {
                            const wordSpan = document.createElement('span');
                            wordSpan.className = 'docreader-word';
                            wordSpan.textContent = word;
                            wordSpan.onclick = (e) => {
                                if (e.altKey && window.DocReaderAudio) {
                                    e.stopPropagation();
                                    window.DocReaderAudio.readSingleWord(word);
                                }
                            };
                            span.appendChild(wordSpan);
                        }
                    });

                    _bindSentenceClick(span);
                    textStrip.appendChild(span);
                    textStrip.appendChild(document.createTextNode(' '));

                    STATE.sentences.push({
                        text: sentenceText,
                        speechText: normalizer(sentenceText),
                        el: span,
                        pageIdx,
                        pageNum: page.pageNum
                    });
                    globalIdx++;
                });
            }

            pageCard.appendChild(textStrip);
            container.appendChild(pageCard);

            if (tocEl) {
                const tocItem = document.createElement('div');
                tocItem.className = 'docreader-toc-item';
                if (pageIdx === 0) tocItem.classList.add('active');
                tocItem.dataset.pageIdx = pageIdx;
                const snippet = (page.text || '').replace(/\s+/g, ' ').trim().substring(0, 38);

                tocItem.innerHTML = `
                    <div class="docreader-toc-thumb-wrap" id="docreader-toc-thumb-wrap-${page.pageNum}">
                        <div class="docreader-toc-thumb-placeholder"><i class="fas fa-image"></i></div>
                    </div>
                    <div class="docreader-toc-info">
                        <div class="docreader-toc-title"><i class="fas fa-file-alt"></i> Page ${page.pageNum}</div>
                        <div class="docreader-toc-snippet">${snippet ? _escHtml(snippet) + '…' : 'Visual Page'}</div>
                    </div>
                `;
                tocItem.onclick = () => scrollToPage(pageIdx);
                tocEl.appendChild(tocItem);
            }
        });

        if (pages.length > 1) {
            const sidebar = document.getElementById('docreader-sidebar');
            if (sidebar) {
                sidebar.classList.add('open');
                STATE.sidebarOpen = true;
            }
        }

        _applyInitialPosition(resumeIndex);

        (async () => {
            for (let pIdx = 0; pIdx < pages.length; pIdx++) {
                if (sessionId && STATE._sessionId !== sessionId) return;
                await renderPdfPageCanvas(pages[pIdx], pIdx, sessionId);
                if (sessionId && STATE._sessionId !== sessionId) return;
                renderPdfPageThumb(pages[pIdx], pIdx, sessionId);
            }
        })();
    }

    function _applyInitialPosition(resumeIndex) {
        const STATE = _getState();
        const total = STATE.sentences.length;
        let startIdx = 0;

        if (resumeIndex > 0 && resumeIndex < total) {
            startIdx = resumeIndex;
        }
        STATE.currentIndex = startIdx;

        if (STATE.currentPath && window.DocReaderState) {
            window.DocReaderState.upsertRecent({
                path: STATE.currentPath,
                name: STATE.currentFilename,
                docType: STATE.docType,
                currentIndex: startIdx,
                totalSentences: total
            });
        }

        updateProgress();

        if (startIdx > 0 && STATE.sentences[startIdx] && STATE.sentences[startIdx].el) {
            highlightSentence(startIdx);
            const hud = document.getElementById('docreader-readalong-hud');
            if (hud) hud.classList.remove('visible');
        }
    }

    // ── Render High-DPI PDF Page to Canvas ────────────────────────────────────
    async function renderPdfPageCanvas(pageData, pageIdx, sessionId) {
        const STATE = _getState();
        if (sessionId && STATE._sessionId !== sessionId) return;
        const page = pageData.pdfPage;
        if (!page) return;

        const wrap = document.getElementById(`docreader-canvas-wrap-${pageData.pageNum}`);
        if (!wrap) return;

        try {
            const baseViewport = page.getViewport({ scale: 1.0 });
            const docPane = document.getElementById('docreader-document');
            const availWidth = docPane ? Math.max(500, docPane.clientWidth - 100) : 840;
            const targetWidth = Math.min(880, availWidth);
            const scale = targetWidth / baseViewport.width;
            const viewport = page.getViewport({ scale });
            const dpr = Math.min(window.devicePixelRatio || 1, 2);

            const canvas = document.createElement('canvas');
            canvas.className = 'docreader-pdf-canvas';
            canvas.width = Math.floor(viewport.width * dpr);
            canvas.height = Math.floor(viewport.height * dpr);
            const cssW = Math.floor(viewport.width);
            const cssH = Math.floor(viewport.height);
            canvas.style.width = cssW + 'px';
            canvas.style.height = cssH + 'px';
            canvas.dataset.baseWidth = cssW;
            canvas.dataset.baseHeight = cssH;

            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';

            await page.render({
                canvasContext: ctx,
                transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null,
                viewport
            }).promise;
            if (sessionId && STATE._sessionId !== sessionId) return;

            wrap.innerHTML = '';
            wrap.appendChild(canvas);

            if (STATE.visualZoom && STATE.visualZoom !== 1.0) {
                canvas.style.width = Math.floor(cssW * STATE.visualZoom) + 'px';
                canvas.style.height = Math.floor(cssH * STATE.visualZoom) + 'px';
            }

            canvas.style.cursor = 'pointer';
            canvas.title = `Click to start reading page ${pageData.pageNum}`;
            canvas.onclick = () => {
                document.querySelectorAll('.docreader-page-card.reading-page').forEach(c => c.classList.remove('reading-page'));
                const pc = document.getElementById(`docreader-page-${pageData.pageNum}`);
                if (pc) pc.classList.add('reading-page');
                let sIdx = STATE.sentences.findIndex(s => s.pageNum === pageData.pageNum);
                if (sIdx === -1) sIdx = STATE.sentences.findIndex(s => s.pageNum >= pageData.pageNum);
                if (sIdx !== -1 && window.DocReader) window.DocReader.readFromIndex(sIdx);
            };
        } catch (err) {
            if (sessionId && STATE._sessionId !== sessionId) return;
            console.error(`[DocReader] Failed to render page ${pageData.pageNum}:`, err);
            if (wrap) {
                wrap.innerHTML = `<div class="docreader-canvas-loader" style="color:#ef4444;"><i class="fas fa-exclamation-triangle"></i> Error rendering page image</div>`;
            }
        }
    }

    async function renderPdfPageThumb(pageData, pageIdx, sessionId) {
        const STATE = _getState();
        if (sessionId && STATE._sessionId !== sessionId) return;
        const page = pageData.pdfPage;
        if (!page) return;

        const thumbWrap = document.getElementById(`docreader-toc-thumb-wrap-${pageData.pageNum}`);
        if (!thumbWrap) return;

        try {
            const baseViewport = page.getViewport({ scale: 1.0 });
            const thumbScale = 96 / baseViewport.width;
            const thumbViewport = page.getViewport({ scale: thumbScale });

            const canvas = document.createElement('canvas');
            canvas.className = 'docreader-toc-canvas';
            canvas.width = Math.floor(thumbViewport.width);
            canvas.height = Math.floor(thumbViewport.height);

            const ctx = canvas.getContext('2d');
            await page.render({ canvasContext: ctx, viewport: thumbViewport }).promise;
            if (sessionId && STATE._sessionId !== sessionId) return;

            thumbWrap.innerHTML = '';
            thumbWrap.appendChild(canvas);
        } catch (e) {}
    }

    // ── Update Karaoke Read-Along HUD ─────────────────────────────────────────
    function updateReadAlongHud(sentenceData, wordIndex = -1) {
        const STATE = _getState();
        const hud = document.getElementById('docreader-readalong-hud');
        const badge = document.getElementById('docreader-readalong-badge');
        const content = document.getElementById('docreader-readalong-content');
        if (!hud || !content || !sentenceData) return;

        hud.classList.add('visible');
        if (badge) {
            if (sentenceData.badgeLabel) {
                badge.textContent = `${sentenceData.badgeLabel} · ${sentenceData.pageNum}`;
            } else if (STATE.docType === 'code') {
                badge.textContent = `Line ${sentenceData.pageNum}`;
            } else if (STATE.docType === 'pdf') {
                badge.textContent = `Page ${sentenceData.pageNum}`;
            } else {
                badge.textContent = `${STATE.currentIndex + 1} / ${STATE.sentences.length}`;
            }
        }

        const words = (sentenceData.text || '').split(/(\s+)/);
        let wCount = 0;
        content.innerHTML = '';
        words.forEach(w => {
            if (/^\s+$/.test(w)) {
                content.appendChild(document.createTextNode(w));
            } else {
                const sp = document.createElement('span');
                sp.className = 'docreader-hud-word';
                if (wCount === wordIndex) sp.classList.add('active-word');
                sp.textContent = w;
                content.appendChild(sp);
                wCount++;
            }
        });
    }

    function scrollToAnchor(rawAnchor) {
        if (!rawAnchor) return;
        let anchor = rawAnchor;
        try { anchor = decodeURIComponent(anchor); } catch (e) {}
        anchor = anchor.replace(/^#/, '');

        // 1. Line number anchor (e.g. L42 or L42-L50 in source code files)
        const lineMatch = anchor.match(/^L(\d+)/i);
        if (lineMatch) {
            const targetLine = parseInt(lineMatch[1], 10);
            const lines = document.querySelectorAll('.docreader-code-line');
            const row = lines[targetLine - 1];
            if (row) {
                row.scrollIntoView({ behavior: 'smooth', block: 'center' });
                row.classList.add('reading');
                return;
            }
        }

        // 2. Direct element ID or case-insensitive heading slug match
        const contentRoot = document.getElementById('docreader-content');
        if (!contentRoot) return;
        let targetEl = document.getElementById(anchor);
        if (!targetEl) {
            const norm = anchor.toLowerCase();
            targetEl = Array.from(contentRoot.querySelectorAll('[id], h1, h2, h3, h4, h5, h6')).find(el => {
                if (el.id && el.id.toLowerCase() === norm) return true;
                const slug = (el.textContent || '').trim().toLowerCase().replace(/[^\w\sÀ-ÿ\-]/g, '').replace(/\s+/g, '-');
                return slug === norm;
            });
        }
        if (targetEl) {
            targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    }

    function scrollToPage(pageIdx) {
        const pages = document.querySelectorAll('.docreader-page-card, .docreader-page');
        if (pages[pageIdx]) {
            pages[pageIdx].scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        document.querySelectorAll('.docreader-toc-item').forEach(el => {
            el.classList.toggle('active', parseInt(el.dataset.pageIdx, 10) === pageIdx);
        });
    }

    function updateProgress() {
        const STATE = _getState();
        const q = window.DocReaderAudio ? window.DocReaderAudio.getActiveQueueInfo() : { items: STATE.sentences, index: STATE.currentIndex, isAdhoc: false };
        const currentEl = document.getElementById('docreader-progress-current');
        const pageEl = document.getElementById('docreader-progress-page');
        const fillEl = document.getElementById('docreader-progress-fill');

        const total = q.items.length;
        const cur = total > 0 ? Math.min(total, q.index + 1) : 0;

        if (currentEl) currentEl.textContent = `${cur} / ${total}`;
        if (pageEl) {
            if (q.isAdhoc) {
                pageEl.textContent = q.label || 'Selection';
            } else if (STATE.docType === 'code' && q.items[q.index]) {
                pageEl.textContent = `Line ${q.items[q.index].pageNum}`;
            } else if (STATE.docType === 'pdf' && q.items[q.index]) {
                pageEl.textContent = `Page ${q.items[q.index].pageNum}`;
            } else {
                const pct = total > 0 ? Math.round((cur / total) * 100) : 0;
                pageEl.textContent = total > 0 ? `${pct}%` : 'Ready';
            }
        }
        if (fillEl) {
            const pct = total > 0 ? (cur / total) * 100 : 0;
            fillEl.style.width = pct + '%';
        }
    }

    function updateStatus(status, text) {
        const dot = document.getElementById('docreader-status-dot');
        const txt = document.getElementById('docreader-status-text');
        if (dot) {
            dot.className = 'docreader-status-dot';
            if (status === 'reading') dot.classList.add('reading');
            else if (status === 'paused') dot.classList.add('paused');
            else if (status === 'synthesizing' || status === 'loading') dot.classList.add('synthesizing');
        }
        if (txt) txt.textContent = text || 'Ready';
        if (window.DocReaderState) window.DocReaderState.notifySubscribers('status', { status, text });
    }

    function updatePlayBtn() {
        const STATE = _getState();
        const btn = document.getElementById('docreader-play-btn');
        const icon = document.getElementById('docreader-play-icon');
        if (btn && icon) {
            if (STATE.isReading && !STATE.isPaused) {
                icon.className = 'fas fa-pause';
                btn.classList.add('active');
            } else {
                icon.className = 'fas fa-play';
                btn.classList.remove('active');
            }
        }
        if (window.DocReaderState) window.DocReaderState.notifySubscribers('playbtn', { isReading: STATE.isReading, isPaused: STATE.isPaused });
    }

    function highlightSentence(index, clear = false) {
        const STATE = _getState();
        document.querySelectorAll('.docreader-sentence.reading').forEach(el => el.classList.remove('reading'));
        document.querySelectorAll('.docreader-word.active-word').forEach(el => el.classList.remove('active-word'));

        if (clear || index < 0 || index >= STATE.sentences.length) {
            const hud = document.getElementById('docreader-readalong-hud');
            if (hud) hud.classList.remove('visible');
            document.querySelectorAll('.docreader-page-card.reading-page').forEach(c => c.classList.remove('reading-page'));
            return;
        }

        const sentenceData = STATE.sentences[index];
        if (sentenceData) {
            if (sentenceData.el) {
                sentenceData.el.classList.add('reading');
                if (STATE.docType !== 'pdf' || STATE.viewMode === 'text') {
                    sentenceData.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
            }

            if (STATE.docType === 'pdf') {
                const pageCard = document.getElementById(`docreader-page-${sentenceData.pageNum}`);
                if (pageCard) {
                    document.querySelectorAll('.docreader-page-card.reading-page').forEach(c => c.classList.remove('reading-page'));
                    pageCard.classList.add('reading-page');
                    if (STATE.viewMode !== 'text') {
                        pageCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    }
                }
            }

            updateReadAlongHud(sentenceData);
        }
    }

    function ensureCSS() {
        if (document.getElementById('docreader-css') || document.querySelector('link[href*="document_reader.css"]')) return;
        const link = document.createElement('link');
        link.id = 'docreader-css';
        link.rel = 'stylesheet';
        link.href = '/hpm_plugin/document_reader/web/static/css/document_reader.css?t=' + Date.now();
        link.onerror = () => {
            link.href = '/static/css/document_reader.css?t=' + Date.now();
        };
        document.head.appendChild(link);
    }

    ensureCSS();

    window.DocReaderUI = {
        createOverlay,
        renderHomeView,
        updateHeaderMeta,
        toggleQuickFoldersMenu,
        toggleRecentsMenu,
        toggleSiblingsMenu,
        closePopovers,
        loadQuickFolders,
        loadHecosPresets,
        populatePresetSelect,
        populateEngineSelect,
        populateVoiceAndPresetSelect,
        loadConfig,
        saveConfig,
        updateSpeedUI,
        syncVoiceUI,
        populateVoices,
        handleSelectionTooltip,
        renderContent,
        renderPdfPageCanvas,
        renderPdfPageThumb,
        updateReadAlongHud,
        scrollToAnchor,
        scrollToPage,
        updateProgress,
        updateStatus,
        updatePlayBtn,
        highlightSentence,
        ensureCSS
    };

})();
