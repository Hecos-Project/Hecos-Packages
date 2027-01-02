/**
 * Hecos Document Reader — Chat Integration & Toolbar Launcher
 * Injects "Read Document" onto readable file cards in chat, injects the compact
 * Floating Mini-Player button next to the Reader toolbar button, and handles
 * last-folder-aware file opening without hardcoding media/documents.
 */

(function() {
    'use strict';

    const SUPPORTED_EXTS = [
        '.pdf', '.txt', '.md', '.markdown', '.mdx', '.html', '.htm', '.docx',
        '.py', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx',
        '.json', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf',
        '.css', '.scss', '.sh', '.bat', '.cmd', '.ps1', '.sql', '.xml', '.csv', '.log'
    ];

    function _extractCleanPath(raw) {
        if (!raw || typeof raw !== 'string') return '';
        let p = raw.trim();
        while (p.includes('?path=')) {
            try {
                const u = new URL(p, window.location.origin);
                const val = u.searchParams.get('path');
                if (val) p = decodeURIComponent(val);
                else break;
            } catch (e) {
                const m = p.match(/[?&]path=([^&]+)/);
                if (m) p = decodeURIComponent(m[1]);
                else break;
            }
        }
        if (p.startsWith('file:///')) {
            p = decodeURIComponent(p.substring(8));
        } else if (p.startsWith('file://')) {
            p = decodeURIComponent(p.substring(7));
        }
        return p.replace(/\\/g, '/');
    }

    // ── Keep Chat Input Toolbar Clean (Single Reader Button Only) ────────────
    function _upgradeToolbarReaderTooltip() {
        const toolbar = document.getElementById('input-toolbar');
        if (!toolbar) return;
        // Remove legacy duplicate mini-player button if present from an earlier session
        document.getElementById('btn-toolbar-docreader-mini')?.remove();
        const readerBtn = Array.from(toolbar.querySelectorAll('button')).find(
            b => (b.getAttribute('onclick') || '').includes('docReaderOpenFilePicker')
        );
        if (readerBtn) {
            readerBtn.title = 'Open Document Reader (Markdown, PDF, DOCX, Code & Floating Player)';
        }
    }

    // ── Scan for document/code cards and inject "Read Document" ──────────────
    function _scanAndInject() {
        _upgradeToolbarReaderTooltip();

        document.querySelectorAll('.chat-file-card').forEach(card => {
            if (card.querySelector('.docreader-chat-btn')) return;

            const nameEl = card.querySelector('.chat-file-name');
            if (!nameEl) return;

            const title = nameEl.getAttribute('title') || '';
            const name = (nameEl.textContent || '').trim();
            const candidateStr = (name || title).toLowerCase();

            if (!SUPPORTED_EXTS.some(ext => candidateStr.endsWith(ext))) return;

            const actionDiv = card.querySelector('.chat-file-action');
            if (!actionDiv) return;

            let rawPath = title;
            if (!rawPath) {
                const dlLink = actionDiv.querySelector('a[href]');
                if (dlLink) {
                    const href = dlLink.getAttribute('href') || '';
                    if (href.includes('?path=')) rawPath = href;
                }
            }
            if (!rawPath) rawPath = name;

            const docPath = _extractCleanPath(rawPath);
            if (!docPath) return;

            const btn = document.createElement('button');
            btn.className = 'docreader-chat-btn';
            btn.innerHTML = '<i class="fas fa-book-reader"></i> Read';
            btn.title = 'Open and read aloud in Document Reader';

            btn.onclick = async (e) => {
                e.preventDefault();
                e.stopPropagation();
                let curRaw = '';
                const curDl = actionDiv.querySelector('a[href]');
                if (curDl && (curDl.getAttribute('href') || '').includes('?path=')) {
                    curRaw = curDl.getAttribute('href');
                } else if (nameEl.getAttribute('title')) {
                    curRaw = nameEl.getAttribute('title');
                } else {
                    curRaw = (nameEl.textContent || '').trim();
                }
                const targetPath = _extractCleanPath(curRaw) || docPath;
                await _ensureDocReaderLoaded();
                if (window.DocReader && typeof window.DocReader.open === 'function') {
                    window.DocReader.open(targetPath, { resume: true });
                }
            };

            const dlBtn = actionDiv.querySelector('a[download]');
            if (dlBtn && dlBtn.nextSibling) {
                actionDiv.insertBefore(btn, dlBtn.nextSibling);
            } else {
                actionDiv.appendChild(btn);
            }
        });

        // Detect <docreader-open path="..."> tags from LLM tool responses
        document.querySelectorAll('docreader-open').forEach(el => {
            const path = el.getAttribute('path');
            if (path) {
                _ensureDocReaderLoaded().then(() => {
                    if (window.DocReader && typeof window.DocReader.open === 'function') {
                        window.DocReader.open(_extractCleanPath(path), { resume: true });
                    }
                });
            }
            el.remove();
        });

        // Detect <docreader-stop> tags
        document.querySelectorAll('docreader-stop').forEach(el => {
            if (window.DocReader && typeof window.DocReader.stop === 'function') {
                window.DocReader.stop();
            }
            el.remove();
        });

        // Detect <docreader-picker> tags
        document.querySelectorAll('docreader-picker').forEach(el => {
            if (typeof window.docReaderOpenFilePicker === 'function') {
                window.docReaderOpenFilePicker();
            }
            el.remove();
        });

        // Detect sanitized [DOCREADER:open:PATH] / [DOCREADER:stop] tags
        document.querySelectorAll('.chat-bubble, .message-content, .chat-message').forEach(bubble => {
            if (bubble._docReaderHandled) return;
            const text = bubble.innerHTML || '';
            const m = text.match(/\[DOCREADER:open:([^\]]+)\]/);
            if (m) {
                bubble._docReaderHandled = true;
                bubble.innerHTML = text.replace(/\[DOCREADER:open:[^\]]+\]/g, '');
                const cleanP = _extractCleanPath(m[1].trim());
                if (cleanP) {
                    _ensureDocReaderLoaded().then(() => {
                        if (window.DocReader && typeof window.DocReader.open === 'function') {
                            window.DocReader.open(cleanP, { resume: true });
                        }
                    });
                }
            } else if (text.includes('[DOCREADER:stop]')) {
                bubble._docReaderHandled = true;
                bubble.innerHTML = text.replace(/\[DOCREADER:stop\]/g, '');
                if (window.DocReader && typeof window.DocReader.stop === 'function') {
                    window.DocReader.stop();
                }
            }
        });
    }

    function _startObserver() {
        const targetContainer = document.getElementById('chat-area') ||
                                document.getElementById('chat') ||
                                document.getElementById('main') ||
                                document.body;

        const observer = new MutationObserver((mutations) => {
            let shouldScan = false;
            for (const m of mutations) {
                if (m.addedNodes.length > 0) {
                    shouldScan = true;
                    break;
                }
            }
            if (shouldScan) {
                clearTimeout(window._docReaderScanTimer);
                window._docReaderScanTimer = setTimeout(_scanAndInject, 150);
            }
        });

        observer.observe(targetContainer, { childList: true, subtree: true });

        _scanAndInject();
        setTimeout(_scanAndInject, 500);
        setTimeout(_scanAndInject, 1500);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', _startObserver);
    } else {
        _startObserver();
    }

    window.docReaderScanCards = _scanAndInject;

    async function _ensureDocReaderLoaded() {
        if (window.DocReader && typeof window.DocReader.open === 'function') {
            return true;
        }
        if (!document.querySelector('link[href*="document_reader.css"]')) {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = '/hpm_plugin/document_reader/web/static/css/document_reader.css?t=' + Date.now();
            link.onerror = () => { link.href = '/static/css/document_reader.css?t=' + Date.now(); };
            document.head.appendChild(link);
        }
        if (!window.DocReader) {
            await new Promise((resolve) => {
                const s = document.createElement('script');
                s.src = '/hpm_plugin/document_reader/web/static/js/document_reader.js?t=' + Date.now();
                s.onload = resolve;
                s.onerror = () => {
                    const s2 = document.createElement('script');
                    s2.src = '/static/js/document_reader.js?t=' + Date.now();
                    s2.onload = resolve;
                    s2.onerror = resolve;
                    document.head.appendChild(s2);
                };
                document.head.appendChild(s);
            });
        }
        return !!(window.DocReader && typeof window.DocReader.open === 'function');
    }

    // ── Smart Reader Launcher & File Picker (Remembers Last Folder, Supports All Text/Code/Docs) ──
    window.docReaderOpenFilePicker = async function(options) {
        const opts = options || {};

        // Open dedicated standalone /reader tab synchronously inside the click gesture (never blocked by popup blocker)
        if (!opts.browseDirectly) {
            const p = String(window.location.pathname || '/').replace(/\/+$/, '') || '/';
            if (p !== '/reader' && p !== '/document_reader') {
                const win = window.open('/reader', 'hecos_document_reader');
                if (win) {
                    try { win.focus(); } catch (_) {}
                } else {
                    window.location.href = '/reader';
                }
                return;
            }
            const readyNow = await _ensureDocReaderLoaded();
            if (readyNow && window.DocReader) {
                if (typeof window.DocReader.restoreOrShowFull === 'function') {
                    await window.DocReader.restoreOrShowFull();
                } else if (typeof window.DocReader.showHome === 'function') {
                    await window.DocReader.showHome();
                }
            }
            return;
        }

        const ready = await _ensureDocReaderLoaded();

        const initialDir = opts.initialPath ||
            (window.DocReaderState ? window.DocReaderState.getLastFolder() : (localStorage.getItem('hecos_docreader_last_folder') || 'C:\\Hecos\\hecos\\media\\documents'));

        if (typeof HecosFilePicker !== 'undefined') {
            HecosFilePicker.open({
                title: 'Open File in Document Reader',
                mode: 'file',
                initialPath: initialDir,
                onSelect: async function(path) {
                    if (!path) return;
                    if (window.DocReaderState) {
                        const fld = window.DocReaderState.extractFolderFromPath(path);
                        if (fld) window.DocReaderState.setLastFolder(fld);
                    }
                    if (window.DocReader && typeof window.DocReader.open === 'function') {
                        window.DocReader.open(path, { resume: true });
                    }
                }
            });
        } else {
            let fi = document.getElementById('docreader-direct-file-input');
            if (!fi) {
                fi = document.createElement('input');
                fi.id = 'docreader-direct-file-input';
                fi.type = 'file';
                fi.style.display = 'none';
                document.body.appendChild(fi);
                fi.addEventListener('change', async (e) => {
                    const file = e.target.files[0];
                    if (!file) return;
                    const fd = new FormData();
                    fd.append('files', file);
                    try {
                        const r = await fetch('/api/upload', { method: 'POST', body: fd });
                        const d = await r.json();
                        if (d.ok && d.saved_files && d.saved_files.length > 0) {
                            const savedPath = d.saved_files[0].path;
                            if (window.DocReader && typeof window.DocReader.open === 'function') {
                                window.DocReader.open(savedPath, { resume: true });
                            }
                        }
                    } catch (err) {
                        if (window.showToast) window.showToast('Error opening file: ' + err.message);
                    }
                    fi.value = '';
                });
            }
            fi.click();
        }
    };

})();
