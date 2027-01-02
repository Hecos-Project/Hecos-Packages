/**
 * Hecos Document Reader — Overlay DOM, Global Shortcuts, Drag-Drop & CSS Loader
 */

(function () {
    'use strict';

    const H = (window._DocReaderUIHelpers = window._DocReaderUIHelpers || {});

    H.getState = function () {
        return (window.DocReaderState && window.DocReaderState.state) ? window.DocReaderState.state : {};
    };

    H.escHtml = function (s) {
        return String(s || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    };

    H.docTypeIcon = function (docType) {
        switch (docType) {
            case 'pdf': return 'fa-file-pdf';
            case 'md': return 'fa-brands fa-markdown';
            case 'code': return 'fa-file-code';
            case 'docx': return 'fa-file-word';
            case 'html': return 'fa-code';
            default: return 'fa-file-lines';
        }
    };

    let _monacoObserverAttached = false;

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
                    <button type="button" class="docreader-logo docreader-logo-btn" onclick="window.DocReader.showHome()" title="Hecos Document Reader — Paste / Drop Text Canvas">
                        <img src="/assets/Hecos_Logo_SQR_NBG_LogoOnly.png" alt="Hecos" class="docreader-brand-img">
                        <span class="docreader-brand-text">Hecos</span>
                        <span class="docreader-brand-badge"><i class="fas fa-book-reader"></i> Reader</span>
                    </button>

                    <!-- File & Clipboard Hub -->
                    <div class="docreader-file-hub">
                        <button type="button" class="docreader-btn docreader-btn-open" onclick="window.DocReader.browseFiles()" title="Open file from disk — remembers last folder (Ctrl+O)">
                            <i class="fas fa-folder-open"></i> <span>Open</span>
                        </button>

                        <div class="docreader-popover-anchor">
                            <button type="button" class="docreader-btn" id="docreader-folders-btn" onclick="window.DocReaderUI.toggleQuickFoldersMenu(event)" title="Quick Folders — browse, add or remove folders">
                                <i class="fas fa-folder-tree"></i> <span>Folders</span> <i class="fas fa-chevron-down" style="font-size:0.7em;opacity:0.7;"></i>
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

                    <!-- Reload, Export PDF & Monaco Editor Actions -->
                    <button type="button" class="docreader-btn-icon" id="docreader-reload-btn" style="display:none;" onclick="window.DocReader.reloadCurrent()" title="Reload current file from disk">
                        <i class="fas fa-rotate-right"></i>
                    </button>
                    <div class="docreader-popover-anchor" id="docreader-export-pdf-wrap" style="display:none;">
                        <button type="button" class="docreader-btn docreader-btn-pdf" id="docreader-export-pdf-btn" onclick="window.DocReaderUI.toggleExportPdfMenu(event)" title="Export as A4 Book PDF (with vector Mermaid diagrams)">
                            <i class="fas fa-file-pdf"></i> <span>PDF</span> <i class="fas fa-chevron-down" style="font-size:0.7em;opacity:0.7;"></i>
                        </button>
                        <div class="docreader-popover docreader-export-popover" id="docreader-export-pdf-popover"></div>
                    </div>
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
                    <button type="button" class="docreader-btn" onclick="window.DocReader.goHome()" title="Close Reader and return to Hecos Home / Chat">
                        <i class="fas fa-home"></i> <span>Home</span>
                    </button>
                    <a href="/hecos/config/ui#document_reader" target="_blank" rel="noopener noreferrer" class="docreader-btn docreader-nav-link" title="Open Document Reader settings in Central Hub">
                        <i class="fas fa-cog"></i> <span>Hub</span>
                    </a>
                    <button class="docreader-btn docreader-btn-close" onclick="window.DocReader.close()" title="Close Document Reader (Esc)">
                        <i class="fas fa-times"></i> <span>Close</span>
                    </button>
                </div>
            </div>

            <!-- Drag & Drop Visual Cue -->
            <div class="docreader-drop-banner" id="docreader-drop-banner">
                <div class="docreader-drop-box">
                    <i class="fas fa-file-import"></i>
                    <div>Drop a file, folder, or text to open &amp; read aloud</div>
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

        if (H.loadConfig) H.loadConfig();
        if (H.loadHecosPresets) H.loadHecosPresets();
        if (H.loadQuickFolders) H.loadQuickFolders();
        if (typeof speechSynthesis !== 'undefined' && speechSynthesis.onvoiceschanged !== undefined) {
            speechSynthesis.onvoiceschanged = () => { if (H.populateVoices) H.populateVoices(); };
        }

        return overlay;
    }

    function _bindGlobalEvents(overlay) {
        // Close popovers on outside click
        document.addEventListener('click', (e) => {
            if (!e.target.closest('.docreader-popover-anchor')) {
                if (H.closePopovers) H.closePopovers();
            }
        });

        // Keyboard shortcuts inside Reader (respecting stacked modals like FilePicker and Monaco)
        document.addEventListener('keydown', function (e) {
            const S = H.getState();
            if (!S.isOpen) return;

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

            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
                e.preventDefault();
                e.stopPropagation();
                window.DocReader.browseFiles();
                return;
            }

            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e' && S.monacoSupported && S.currentPath) {
                e.preventDefault();
                e.stopPropagation();
                window.DocReader.openInMonaco();
                return;
            }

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
                    if (H.closePopovers) H.closePopovers();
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

            if (e.key === 'ArrowUp' || (e.key === 'ArrowRight' && e.shiftKey)) {
                e.preventDefault();
                e.stopPropagation();
                window.DocReader.changeSpeedDelta(0.05, true);
                return;
            }
            if (e.key === 'ArrowDown' || (e.key === 'ArrowLeft' && e.shiftKey)) {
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
            speedGroup.addEventListener('wheel', function (e) {
                e.preventDefault();
                e.stopPropagation();
                const delta = e.deltaY < 0 ? 0.05 : -0.05;
                window.DocReader.changeSpeedDelta(delta, false);
            }, { passive: false });
        }

        const volGroup = overlay.querySelector('#docreader-volume')?.parentElement;
        if (volGroup) {
            volGroup.addEventListener('wheel', function (e) {
                e.preventDefault();
                e.stopPropagation();
                const S = H.getState();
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
                    if (H.scrollToAnchor) H.scrollToAnchor(anchor);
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

                const rawLink = e.target.closest('a[href]');
                if (rawLink) {
                    const href = (rawLink.getAttribute('href') || '').trim();
                    if (href && !/^(?:https?:|mailto:|tel:|javascript:)/i.test(href)) {
                        e.preventDefault();
                        e.stopPropagation();
                        if (href.startsWith('#')) {
                            if (H.scrollToAnchor) H.scrollToAnchor(href.substring(1));
                        } else {
                            const S = H.getState();
                            const folder = (S.currentFolder || '').replace(/\\/g, '/').replace(/\/+$/, '');
                            const candidate = folder ? `${folder}/${href.replace(/^\.\//, '')}` : href;
                            if (window.DocReader) window.DocReader.open(candidate);
                        }
                    }
                }
            });
        }

        // Shared Drag & Drop folder/path helpers (also reused by Quick Folders popover)
        const SKIP_DIRS = new Set(['.git', 'node_modules', '__pycache__', '.venv', 'venv', 'dist', 'build']);
        const MAX_DROP_FILES = 200;

        function _readAllDirEntries(dirReader) {
            return new Promise((resolve) => {
                const collected = [];
                const pump = () => {
                    dirReader.readEntries((batch) => {
                        if (!batch || batch.length === 0) {
                            resolve(collected);
                            return;
                        }
                        collected.push(...batch);
                        pump();
                    }, () => resolve(collected));
                };
                pump();
            });
        }

        async function _walkEntry(entry, prefix, out) {
            if (!entry || out.length >= MAX_DROP_FILES) return;
            if (entry.isFile) {
                const file = await new Promise((resolve) => entry.file(resolve, () => resolve(null)));
                if (file) {
                    const rel = prefix ? `${prefix}/${file.name}` : file.name;
                    out.push({ file, relPath: rel });
                }
            } else if (entry.isDirectory) {
                if (SKIP_DIRS.has(String(entry.name || '').toLowerCase())) return;
                const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
                const children = await _readAllDirEntries(entry.createReader());
                for (const child of children) {
                    if (out.length >= MAX_DROP_FILES) break;
                    await _walkEntry(child, nextPrefix, out);
                }
            }
        }

        async function collectDroppedFolder(dataTransfer) {
            const items = dataTransfer && dataTransfer.items;
            if (!items || !items.length) return null;
            for (let i = 0; i < items.length; i++) {
                const it = items[i];
                const entry = (typeof it.webkitGetAsEntry === 'function') ? it.webkitGetAsEntry() : null;
                if (entry && entry.isDirectory) {
                    const files = [];
                    await _walkEntry(entry, '', files);
                    return { folderName: entry.name || 'imported_folder', files };
                }
            }
            return null;
        }

        async function uploadDroppedFolder(folderName, files, opts = {}) {
            const fd = new FormData();
            fd.append('folder_name', folderName || 'dropped_folder');
            if (opts.pinQuickFolder) {
                fd.append('pin_quick_folder', 'true');
                fd.append('ephemeral', 'false');
            } else {
                fd.append('ephemeral', opts.ephemeral === false ? 'false' : 'true');
            }
            files.forEach(item => {
                fd.append('files', item.file, item.file.name);
                fd.append('rel_paths', item.relPath || item.file.name);
            });
            const res = await fetch('/hecos/api/plugins/document_reader/upload_folder', { method: 'POST', body: fd });
            const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
            if (!res.ok || !data.ok) throw new Error(data.error || 'Folder import failed');
            return data;
        }

        function extractDroppedLocalPath(dataTransfer) {
            if (!dataTransfer) return '';
            const uriList = (dataTransfer.getData('text/uri-list') || '').trim();
            if (uriList) {
                const first = uriList.split(/\r?\n/).find(line => line && !line.startsWith('#')) || '';
                if (/^file:\/\//i.test(first)) {
                    let p = decodeURIComponent(first.replace(/^file:\/+/i, ''));
                    if (/^[A-Za-z]:/.test(p)) return p.replace(/\//g, '\\');
                    return '/' + p;
                }
            }
            const txt = (dataTransfer.getData('text/plain') || '').trim();
            if (txt && !txt.includes('\n') && (/^[A-Za-z]:[\\/]/.test(txt) || /^file:\/\//i.test(txt))) {
                return /^file:\/\//i.test(txt)
                    ? decodeURIComponent(txt.replace(/^file:\/+/i, '')).replace(/\//g, '\\')
                    : txt;
            }
            return '';
        }

        H.collectDroppedFolder = collectDroppedFolder;
        H.uploadDroppedFolder = uploadDroppedFolder;
        H.extractDroppedLocalPath = extractDroppedLocalPath;

        // Drag & Drop support on overlay
        let dragDepth = 0;
        const dropBanner = overlay.querySelector('#docreader-drop-banner');
        overlay.addEventListener('dragenter', (e) => {
            if (e.target && e.target.closest && e.target.closest('#docreader-folders-popover')) return;
            e.preventDefault();
            dragDepth++;
            if (dropBanner) dropBanner.classList.add('visible');
        });
        overlay.addEventListener('dragover', (e) => {
            if (e.target && e.target.closest && e.target.closest('#docreader-folders-popover')) return;
            e.preventDefault();
        });
        overlay.addEventListener('dragleave', (e) => {
            if (e.target && e.target.closest && e.target.closest('#docreader-folders-popover')) return;
            dragDepth = Math.max(0, dragDepth - 1);
            if (dragDepth === 0 && dropBanner) dropBanner.classList.remove('visible');
        });
        overlay.addEventListener('drop', async (e) => {
            if (e.target && e.target.closest && e.target.closest('#docreader-folders-popover')) return;
            e.preventDefault();
            dragDepth = 0;
            if (dropBanner) dropBanner.classList.remove('visible');

            // 1. Folder drop (ephemeral temp session — auto-deleted on close/unload/restart!)
            try {
                const droppedFolder = await collectDroppedFolder(e.dataTransfer);
                if (droppedFolder) {
                    if (!droppedFolder.files.length) {
                        if (window.DocReaderUI && window.DocReaderUI.updateStatus) {
                            window.DocReaderUI.updateStatus('error', `Folder "${droppedFolder.folderName}" is empty`);
                        }
                        return;
                    }
                    if (window.DocReaderUI && window.DocReaderUI.updateStatus) {
                        window.DocReaderUI.updateStatus('ready', `Opening temp "${droppedFolder.folderName}" (${droppedFolder.files.length} files)...`);
                    }
                    const imported = await uploadDroppedFolder(droppedFolder.folderName, droppedFolder.files, { pinQuickFolder: false, ephemeral: true });
                    if (imported.first_file && window.DocReader) {
                        window.DocReader.open(imported.first_file, {
                            resume: true,
                            tempSessionId: imported.temp_session_id || null,
                            tempRoot: imported.folder_path || null,
                        });
                    }
                    return;
                }
            } catch (err) {
                console.error('[DocReader] Folder drop error:', err);
                if (window.DocReaderUI && window.DocReaderUI.updateStatus) {
                    window.DocReaderUI.updateStatus('error', err.message || 'Folder drop failed');
                }
                return;
            }

            // 2. Single file drop (ephemeral temp session — NEVER pollutes media/documents!)
            const files = e.dataTransfer && e.dataTransfer.files;
            if (files && files.length > 0) {
                const file = files[0];
                try {
                    const imported = await uploadDroppedFolder(
                        'single_drop',
                        [{ file, relPath: file.name }],
                        { pinQuickFolder: false, ephemeral: true }
                    );
                    if (imported.first_file && window.DocReader) {
                        window.DocReader.open(imported.first_file, {
                            resume: false,
                            tempSessionId: imported.temp_session_id || null,
                            tempRoot: imported.folder_path || null,
                        });
                        return;
                    }
                } catch (err) {
                    console.debug('[DocReader] Ephemeral file drop fallback to memory:', err);
                }
                try {
                    const txt = await file.text();
                    if (txt && window.DocReader) window.DocReader.speakText(txt, file.name);
                } catch (e2) { }
                return;
            }

            // 3. Dropped text or local path
            const droppedPath = extractDroppedLocalPath(e.dataTransfer);
            if (droppedPath && window.DocReader) {
                window.DocReader.open(droppedPath, { resume: true });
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
                        const S = H.getState();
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

    function handleSelectionTooltip() {
        const STATE = H.getState();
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

    H.createOverlay = createOverlay;
    H.handleSelectionTooltip = handleSelectionTooltip;
    H.ensureCSS = ensureCSS;
})();
