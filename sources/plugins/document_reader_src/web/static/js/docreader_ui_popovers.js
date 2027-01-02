/**
 * Hecos Document Reader — Quick Folders, Recents, Siblings Popovers & Header/Home View
 */

(function() {
    'use strict';

    const H = (window._DocReaderUIHelpers = window._DocReaderUIHelpers || {});
    let _cachedQuickFolders = null;
    let _cachedHiddenCount = 0;
    let _cachedHiddenIds = new Set();
    let _qfAddOpen = false;

    function _normalizeFolderKey(p) {
        return String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    }

    function _applyQuickFoldersPayload(data) {
        const rawList = (data && Array.isArray(data.folders)) ? data.folders : [];
        _cachedHiddenCount = Number(data && data.hidden_count) || 0;
        _cachedHiddenIds = new Set(
            ((data && Array.isArray(data.hidden_ids)) ? data.hidden_ids : []).map(x => String(x || '').toLowerCase())
        );

        const liveLast = window.DocReaderState ? window.DocReaderState.getLastFolder() : '';
        const merged = [];
        const seen = new Set();

        const pushUnique = (item) => {
            if (!item || !item.path) return;
            const key = _normalizeFolderKey(item.path);
            if (!key || seen.has(key)) return;
            seen.add(key);
            merged.push(item);
        };

        rawList.forEach(f => {
            pushUnique({
                id: f.id || '',
                label: (f.label === 'Hecos Documents') ? 'Documents' : (f.label || f.path),
                icon: f.icon || 'fa-folder',
                path: f.path,
                source: f.source || 'default',
            });
        });

        // Include live browser last_folder only if not explicitly hidden/removed by the user
        if (liveLast && !_cachedHiddenIds.has('last_folder') && !_cachedHiddenIds.has(_normalizeFolderKey(liveLast))) {
            const hasLast = merged.some(f => f.id === 'last_folder' || _normalizeFolderKey(f.path) === _normalizeFolderKey(liveLast));
            if (!hasLast) {
                const insertAt = merged.length > 0 && merged[0].id === 'media' ? 1 : 0;
                const entry = { id: 'last_folder', label: 'Last Folder', icon: 'fa-history', path: liveLast, source: 'default' };
                seen.add(_normalizeFolderKey(liveLast));
                merged.splice(insertAt, 0, entry);
            }
        }

        _cachedQuickFolders = merged;
        return merged;
    }

    async function loadQuickFolders() {
        try {
            const res = await fetch('/hecos/api/plugins/document_reader/quick_folders', { cache: 'no-store' });
            if (res.ok) {
                const data = await res.json();
                if (data.ok) {
                    return _applyQuickFoldersPayload(data);
                }
            }
        } catch (e) {}
        return _cachedQuickFolders || [];
    }

    function closePopovers() {
        _qfAddOpen = false;
        document.querySelectorAll('.docreader-popover.open').forEach(p => p.classList.remove('open'));
    }

    function _renderQuickFoldersPopover(pop, folders, errMsg = '') {
        const STATE = H.getState ? H.getState() : {};
        const currentFolder = String(STATE.currentFolder || (window.DocReaderState ? window.DocReaderState.getLastFolder() : '') || '').trim();
        const curAlreadyAdded = currentFolder && folders.some(f => _normalizeFolderKey(f.path) === _normalizeFolderKey(currentFolder));

        let html = `
            <div class="docreader-pop-section-title docreader-qf-header">
                <span>Quick Folders</span>
                <span class="docreader-qf-header-actions">
                    ${_cachedHiddenCount > 0 ? `<button type="button" class="docreader-link-btn docreader-qf-mini-btn" id="docreader-qf-reset" title="Restore removed default folders">Restore (${_cachedHiddenCount})</button>` : ''}
                    <button type="button" class="docreader-link-btn docreader-qf-mini-btn" id="docreader-qf-toggle-add" title="Add a custom quick folder">
                        <i class="fas ${_qfAddOpen ? 'fa-minus' : 'fa-plus'}"></i> ${_qfAddOpen ? 'Close' : 'Add'}
                    </button>
                </span>
            </div>
        `;

        if (_qfAddOpen) {
            html += `
                <div class="docreader-qf-add-box">
                    ${currentFolder && !curAlreadyAdded ? `
                        <button type="button" class="docreader-qf-add-current" id="docreader-qf-add-current" title="${H.escHtml(currentFolder)}">
                            <i class="fas fa-folder-plus"></i> Pin current folder
                        </button>
                    ` : ''}
                    <input type="text" id="docreader-qf-path-input" class="docreader-qf-input" placeholder="Folder path (e.g. D:\\Notes)" autocomplete="off" />
                    <div class="docreader-qf-add-row">
                        <input type="text" id="docreader-qf-label-input" class="docreader-qf-input" placeholder="Label (optional)" autocomplete="off" />
                        <button type="button" class="docreader-qf-save-btn" id="docreader-qf-save-btn">Add</button>
                    </div>
                    ${errMsg ? `<div class="docreader-qf-err">${H.escHtml(errMsg)}</div>` : ''}
                </div>
            `;
        }

        if (folders.length === 0) {
            html += `<div class="docreader-pop-empty">No quick folders configured. Click <strong>+ Add</strong> to pin your folders.</div>`;
        } else {
            html += `<div class="docreader-recents-list">`;
            folders.forEach((f, idx) => {
                const shortPath = String(f.path || '').replace(/\\/g, '/');
                const customTag = f.source === 'custom' ? `<span class="docreader-ext-tag docreader-qf-badge">custom</span>` : '';
                html += `
                    <div class="docreader-recent-row" data-qf-idx="${idx}" title="${H.escHtml(f.path)}">
                        <i class="fas ${H.escHtml(f.icon || 'fa-folder')} docreader-recent-icon"></i>
                        <div class="docreader-recent-meta">
                            <div class="docreader-recent-name">${H.escHtml(f.label)} ${customTag}</div>
                            <div class="docreader-recent-sub">${H.escHtml(shortPath)}</div>
                        </div>
                        <button type="button" class="docreader-recent-del" data-qf-del-idx="${idx}" title="${f.source === 'custom' ? 'Delete quick folder' : 'Remove from Quick Folders'}">&times;</button>
                    </div>
                `;
            });
            html += `</div>`;
        }

        html += `<div class="docreader-qf-drop-hint"><i class="fas fa-shield-halved"></i> Overlay drops are temporary &amp; auto-deleted. Drop a path here to link without copying (imported copies are deleted on &times;).</div>`;

        pop.innerHTML = html;

        if (!pop._qfDropBound) {
            pop._qfDropBound = true;
            let qfDragDepth = 0;
            pop.addEventListener('dragenter', (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                qfDragDepth++;
                pop.classList.add('is-drop-target');
            });
            pop.addEventListener('dragover', (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                pop.classList.add('is-drop-target');
            });
            pop.addEventListener('dragleave', (ev) => {
                ev.stopPropagation();
                qfDragDepth = Math.max(0, qfDragDepth - 1);
                if (qfDragDepth === 0) pop.classList.remove('is-drop-target');
            });
            pop.addEventListener('drop', async (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                qfDragDepth = 0;
                pop.classList.remove('is-drop-target');

                // 1. OS folder drop -> import into media/documents/imported/<name> and pin automatically
                if (typeof H.collectDroppedFolder === 'function' && typeof H.uploadDroppedFolder === 'function') {
                    const droppedFolder = await H.collectDroppedFolder(ev.dataTransfer);
                    if (droppedFolder) {
                        if (!droppedFolder.files.length) {
                            _renderQuickFoldersPopover(pop, _cachedQuickFolders || [], `Folder "${droppedFolder.folderName}" is empty.`);
                            return;
                        }
                        try {
                            const imported = await H.uploadDroppedFolder(droppedFolder.folderName, droppedFolder.files, { pinQuickFolder: true });
                            if (imported.quick_folders && imported.quick_folders.ok) {
                                const updated = _applyQuickFoldersPayload(imported.quick_folders);
                                _renderQuickFoldersPopover(pop, updated);
                            } else {
                                const refreshed = await loadQuickFolders();
                                _renderQuickFoldersPopover(pop, refreshed);
                            }
                        } catch (err) {
                            _renderQuickFoldersPopover(pop, _cachedQuickFolders || [], err.message || 'Could not import dropped folder.');
                        }
                        return;
                    }
                }

                // 2. Dropped local folder path / file:// URI -> pin directly without copying
                const droppedPath = (typeof H.extractDroppedLocalPath === 'function') ? H.extractDroppedLocalPath(ev.dataTransfer) : '';
                if (droppedPath) {
                    const label = droppedPath.replace(/\\/g, '/').split('/').filter(Boolean).pop() || droppedPath;
                    try {
                        const res = await fetch('/hecos/api/plugins/document_reader/quick_folders', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ path: droppedPath, label }),
                        });
                        const data = await res.json();
                        if (!res.ok || !data.ok) {
                            _qfAddOpen = true;
                            _renderQuickFoldersPopover(pop, _cachedQuickFolders || [], (data && data.error) || 'Could not pin dropped path.');
                            return;
                        }
                        const updated = _applyQuickFoldersPayload(data);
                        _renderQuickFoldersPopover(pop, updated);
                    } catch (_) {
                        _qfAddOpen = true;
                        _renderQuickFoldersPopover(pop, _cachedQuickFolders || [], 'Network error while pinning folder.');
                    }
                } else {
                    _qfAddOpen = true;
                    _renderQuickFoldersPopover(pop, _cachedQuickFolders || [], 'Drop a folder (or paste a real path below to link without copying).');
                }
            });
        }

        pop.querySelector('#docreader-qf-toggle-add')?.addEventListener('click', (ev) => {
            ev.stopPropagation();
            _qfAddOpen = !_qfAddOpen;
            _renderQuickFoldersPopover(pop, _cachedQuickFolders || folders);
            if (_qfAddOpen) {
                setTimeout(() => pop.querySelector('#docreader-qf-path-input')?.focus(), 20);
            }
        });

        pop.querySelector('#docreader-qf-reset')?.addEventListener('click', async (ev) => {
            ev.stopPropagation();
            try {
                const res = await fetch('/hecos/api/plugins/document_reader/quick_folders/reset', { method: 'POST' });
                const data = await res.json();
                if (data && data.ok) {
                    const updated = _applyQuickFoldersPayload(data);
                    _renderQuickFoldersPopover(pop, updated);
                }
            } catch (_) {}
        });

        const submitAdd = async (pathVal, labelVal) => {
            const cleanPath = String(pathVal || '').trim();
            if (!cleanPath) {
                _renderQuickFoldersPopover(pop, _cachedQuickFolders || folders, 'Enter a valid folder path.');
                return;
            }
            try {
                const res = await fetch('/hecos/api/plugins/document_reader/quick_folders', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ path: cleanPath, label: String(labelVal || '').trim() }),
                });
                const data = await res.json();
                if (!res.ok || !data.ok) {
                    _renderQuickFoldersPopover(pop, _cachedQuickFolders || folders, (data && data.error) || 'Could not add folder.');
                    return;
                }
                _qfAddOpen = false;
                const updated = _applyQuickFoldersPayload(data);
                _renderQuickFoldersPopover(pop, updated);
            } catch (err) {
                _renderQuickFoldersPopover(pop, _cachedQuickFolders || folders, 'Network error while adding folder.');
            }
        };

        pop.querySelector('#docreader-qf-add-current')?.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const label = currentFolder.replace(/\\/g, '/').split('/').filter(Boolean).pop() || currentFolder;
            submitAdd(currentFolder, label);
        });

        pop.querySelector('#docreader-qf-save-btn')?.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const p = pop.querySelector('#docreader-qf-path-input')?.value || '';
            const l = pop.querySelector('#docreader-qf-label-input')?.value || '';
            submitAdd(p, l);
        });

        pop.querySelectorAll('.docreader-qf-input').forEach(inp => {
            inp.addEventListener('click', ev => ev.stopPropagation());
            inp.addEventListener('keydown', ev => {
                ev.stopPropagation();
                if (ev.key === 'Enter') {
                    const p = pop.querySelector('#docreader-qf-path-input')?.value || '';
                    const l = pop.querySelector('#docreader-qf-label-input')?.value || '';
                    submitAdd(p, l);
                }
            });
        });

        pop.querySelectorAll('[data-qf-del-idx]').forEach(delBtn => {
            delBtn.addEventListener('click', async (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                const f = folders[parseInt(delBtn.dataset.qfDelIdx, 10)];
                if (!f) return;
                try {
                    const res = await fetch('/hecos/api/plugins/document_reader/quick_folders', {
                        method: 'DELETE',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ id: f.id || '', path: f.path || '', source: f.source || 'default' }),
                    });
                    const data = await res.json();
                    if (data && data.ok) {
                        const updated = _applyQuickFoldersPayload(data);
                        _renderQuickFoldersPopover(pop, updated);
                    }
                } catch (_) {}
            });
        });

        pop.querySelectorAll('[data-qf-idx]').forEach(row => {
            row.addEventListener('click', (ev) => {
                if (ev.target.closest('[data-qf-del-idx]')) return;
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

        pop.innerHTML = `<div class="docreader-pop-section-title">Quick Folders</div><div class="docreader-pop-empty">Loading folders...</div>`;
        pop.classList.add('open');

        const folders = await loadQuickFolders();
        if (!pop.classList.contains('open')) return;
        _renderQuickFoldersPopover(pop, folders);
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
                        <i class="fas ${H.docTypeIcon(r.docType)} docreader-recent-icon"></i>
                        <div class="docreader-recent-meta">
                            <div class="docreader-recent-name">${H.escHtml(r.name)}</div>
                            <div class="docreader-recent-sub">${H.escHtml(folderShort)}</div>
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
        const STATE = H.getState();
        const pop = document.getElementById('docreader-siblings-popover');
        if (!pop) return;
        const wasOpen = pop.classList.contains('open');
        closePopovers();
        if (wasOpen) return;

        const siblings = STATE.siblings || [];
        const folderLabel = STATE.currentFolder || '';
        let html = `<div class="docreader-pop-section-title" title="${H.escHtml(folderLabel)}">
            <i class="fas fa-folder-open"></i> ${H.escHtml(folderLabel.split('/').slice(-2).join('/') || 'Current Folder')} (${siblings.length})
        </div>`;

        if (siblings.length === 0) {
            html += `<div class="docreader-pop-empty">No other readable files detected in this folder.</div>`;
        } else {
            html += `<div class="docreader-recents-list">`;
            siblings.forEach((sib, idx) => {
                const isCur = idx === STATE.siblingIndex;
                html += `
                    <div class="docreader-recent-row ${isCur ? 'active-sibling' : ''}" data-sib-idx="${idx}">
                        <i class="fas ${H.docTypeIcon(sib.doc_type)} docreader-recent-icon"></i>
                        <div class="docreader-recent-meta">
                            <div class="docreader-recent-name">${H.escHtml(sib.name)}</div>
                        </div>
                        ${sib.ext ? `<span class="docreader-ext-tag">${H.escHtml(sib.ext.toUpperCase())}</span>` : ''}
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

    function toggleExportPdfMenu(e) {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        const STATE = H.getState();
        const pop = document.getElementById('docreader-export-pdf-popover');
        if (!pop) return;
        const wasOpen = pop.classList.contains('open');
        closePopovers();
        if (wasOpen) return;

        const siblings = Array.isArray(STATE.siblings) ? STATE.siblings : [];
        const mdSiblings = siblings.filter(s => ['md', 'markdown', 'mdx', 'mmd', 'mermaid'].includes(String(s.ext || '').toLowerCase()));
        const hasFolderBook = mdSiblings.length >= 2;
        const folderName = String(STATE.currentFolder || '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || 'folder';

        let html = `<div class="docreader-pop-section-title"><i class="fas fa-file-pdf"></i> Export PDF / Book</div>`;
        html += `<div class="docreader-recents-list">`;
        html += `
            <div class="docreader-recent-row" data-export-mode="file">
                <i class="fas fa-file-lines docreader-recent-icon"></i>
                <div class="docreader-recent-meta">
                    <div class="docreader-recent-name">Export This File (PDF)</div>
                    <div class="docreader-recent-sub">A4 editorial layout · offline Mermaid SVGs</div>
                </div>
            </div>
        `;
        if (hasFolderBook) {
            html += `
                <div class="docreader-recent-row" data-export-mode="folder">
                    <i class="fas fa-book docreader-recent-icon"></i>
                    <div class="docreader-recent-meta">
                        <div class="docreader-recent-name">Export Folder as Book (PDF)</div>
                        <div class="docreader-recent-sub">${H.escHtml(folderName)} · ${mdSiblings.length} chapters + cover &amp; TOC</div>
                    </div>
                </div>
            `;
        }
        html += `</div>`;

        pop.innerHTML = html;
        pop.classList.add('open');

        pop.querySelectorAll('[data-export-mode]').forEach(row => {
            row.onclick = (ev) => {
                ev.stopPropagation();
                const mode = row.dataset.exportMode || 'file';
                closePopovers();
                if (window.DocReader && typeof window.DocReader.exportPdf === 'function') {
                    window.DocReader.exportPdf(mode);
                }
            };
        });
    }

    function updateHeaderMeta() {
        const STATE = H.getState();
        const sibBar = document.getElementById('docreader-sibling-bar');
        const fnameEl = document.getElementById('docreader-filename');
        const fIconEl = document.getElementById('docreader-file-icon');
        const sibCountEl = document.getElementById('docreader-sibling-count');
        const prevBtn = document.getElementById('docreader-sib-prev');
        const nextBtn = document.getElementById('docreader-sib-next');
        const monacoBtn = document.getElementById('docreader-monaco-btn');
        const exportPdfWrap = document.getElementById('docreader-export-pdf-wrap');
        const reloadBtn = document.getElementById('docreader-reload-btn');
        const sidebarBtn = document.getElementById('docreader-sidebar-btn');
        const pdfModes = document.getElementById('docreader-view-modes');
        const mdCodeGroup = document.getElementById('docreader-md-code-group');
        const codeModes = document.getElementById('docreader-code-modes');

        if (!STATE.currentPath || STATE.isHomeView) {
            if (sibBar) sibBar.style.display = 'none';
            if (monacoBtn) monacoBtn.style.display = 'none';
            if (exportPdfWrap) exportPdfWrap.style.display = 'none';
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
        if (fIconEl) fIconEl.className = `fas ${H.docTypeIcon(STATE.docType)}`;

        const sibTotal = (STATE.siblings && STATE.siblings.length) || 0;
        if (sibCountEl) {
            sibCountEl.textContent = (sibTotal > 1 && STATE.siblingIndex >= 0)
                ? `${STATE.siblingIndex + 1}/${sibTotal}`
                : '';
        }
        if (prevBtn) prevBtn.disabled = !(sibTotal > 1 && STATE.siblingIndex > 0);
        if (nextBtn) nextBtn.disabled = !(sibTotal > 1 && STATE.siblingIndex >= 0 && STATE.siblingIndex < sibTotal - 1);

        if (reloadBtn) reloadBtn.style.display = 'inline-flex';
        if (exportPdfWrap) {
            const canExport = ['md', 'txt'].includes(STATE.docType);
            exportPdfWrap.style.display = canExport ? 'inline-flex' : 'none';
        }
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

    async function renderHomeView() {
        const STATE = H.getState();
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
                                Use the top bar for <strong>Open</strong>, <strong>Folders</strong>, <strong>Recents</strong>, <strong>Clipboard</strong>, and <strong>Float</strong> — or drop a file anywhere here / paste text below. Global shortcut in any app: <kbd>${H.escHtml(hkCombo)}</kbd>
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

    H.loadQuickFolders = loadQuickFolders;
    H.closePopovers = closePopovers;
    H.toggleQuickFoldersMenu = toggleQuickFoldersMenu;
    H.toggleRecentsMenu = toggleRecentsMenu;
    H.toggleSiblingsMenu = toggleSiblingsMenu;
    H.toggleExportPdfMenu = toggleExportPdfMenu;
    H.updateHeaderMeta = updateHeaderMeta;
    H.renderHomeView = renderHomeView;
})();
