/**
 * Hecos Document Reader — Universal Document Loaders
 * Handles PDF (PDF.js visual canvas), GFM Markdown (marked + GitHub alerts + hljs),
 * DOCX, HTML, Source Code (highlight.js + comment extractor), and arbitrary text files.
 */

(function() {
    'use strict';

    function _escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function _slugifyHeading(text) {
        return String(text || '')
            .trim()
            .toLowerCase()
            .replace(/[^\w\sÀ-ÿ\-]/g, '')
            .replace(/\s+/g, '-')
            .replace(/^-+|-+$/g, '');
    }

    function _resolveLocalPathAgainstBase(baseDir, rawHref) {
        let p = String(rawHref || '').trim();
        let hash = '';
        const hashIdx = p.indexOf('#');
        if (hashIdx !== -1) {
            hash = p.substring(hashIdx + 1);
            p = p.substring(0, hashIdx);
        }
        p = p.split('?')[0];
        try { p = decodeURIComponent(p); } catch (e) {}
        p = p.replace(/\\/g, '/');

        if (p.toLowerCase().startsWith('file:///')) {
            p = p.substring(8);
        } else if (p.toLowerCase().startsWith('file://')) {
            p = p.substring(7);
        } else if (!/^[A-Za-z]:\//.test(p) && !p.startsWith('/')) {
            const cleanBase = String(baseDir || '').replace(/\\/g, '/').replace(/\/+$/, '');
            p = cleanBase ? `${cleanBase}/${p}` : p;
        }

        // Normalize '.' and '..' path segments while preserving drive prefix (e.g. 'C:')
        const parts = p.split('/');
        const stack = [];
        for (let i = 0; i < parts.length; i++) {
            const seg = parts[i];
            if (seg === '' && i === 0) {
                stack.push('');
                continue;
            }
            if (!seg || seg === '.') continue;
            if (seg === '..') {
                if (stack.length > 1 || (stack.length === 1 && !/^[A-Za-z]:$/i.test(stack[0]) && stack[0] !== '')) {
                    stack.pop();
                }
            } else {
                stack.push(seg);
            }
        }
        return { path: stack.join('/'), hash };
    }

    function _wireLinksAndHeadings(doc, basePath) {
        const usedIds = new Set();
        doc.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach(h => {
            if (!h.id) {
                let slug = _slugifyHeading(h.textContent);
                if (!slug) return;
                let candidate = slug;
                let n = 1;
                while (usedIds.has(candidate)) {
                    candidate = `${slug}-${n++}`;
                }
                usedIds.add(candidate);
                h.id = candidate;
            } else {
                usedIds.add(h.id);
            }
        });

        doc.querySelectorAll('a[href]').forEach(a => {
            const href = (a.getAttribute('href') || '').trim();
            if (!href || /^javascript:/i.test(href)) {
                a.setAttribute('href', 'javascript:void(0)');
                return;
            }

            if (href.startsWith('#')) {
                const anchor = href.substring(1);
                a.setAttribute('data-docreader-anchor', anchor);
                a.setAttribute('href', 'javascript:void(0)');
                return;
            }

            if (/^(?:https?:|mailto:|tel:)/i.test(href)) {
                a.setAttribute('target', '_blank');
                a.setAttribute('rel', 'noopener noreferrer');
                return;
            }

            if (!href.startsWith('/api/') && !href.startsWith('/hecos/')) {
                const resolved = _resolveLocalPathAgainstBase(basePath, href);
                if (resolved.path) {
                    a.setAttribute('data-docreader-local-link', resolved.path);
                    if (resolved.hash) {
                        a.setAttribute('data-docreader-link-hash', resolved.hash);
                    }
                    a.setAttribute('href', 'javascript:void(0)');
                    a.setAttribute('title', `Open in Document Reader: ${resolved.path}${resolved.hash ? '#' + resolved.hash : ''}`);
                }
            }
        });
    }

    function _loadExternalScript(src) {
        return new Promise((resolve) => {
            const s = document.createElement('script');
            s.src = src;
            s.onload = () => resolve(true);
            s.onerror = () => resolve(false);
            document.head.appendChild(s);
        });
    }

    function _ensureHighlightCSS() {
        if (document.querySelector('link[href*="github-dark.min.css"]')) return;
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = '/static/vendor/github-dark.min.css';
        document.head.appendChild(link);
    }

    async function ensureVendorLibraries() {
        _ensureHighlightCSS();
        const tasks = [];
        if (typeof window.marked === 'undefined') {
            tasks.push(_loadExternalScript('/static/vendor/marked.min.js'));
        }
        if (typeof window.hljs === 'undefined') {
            tasks.push(_loadExternalScript('/static/vendor/highlight.min.js'));
        }
        if (tasks.length > 0) {
            await Promise.all(tasks);
        }
    }

    function loadPDFJS(callback) {
        if (window.pdfjsLib) {
            if (!window.pdfjsLib.GlobalWorkerOptions.workerSrc) {
                window.pdfjsLib.GlobalWorkerOptions.workerSrc =
                    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
            }
            if (callback) callback();
            return;
        }
        const fallbackScript = document.createElement('script');
        fallbackScript.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
        fallbackScript.onload = () => {
            if (window.pdfjsLib) {
                window.pdfjsLib.GlobalWorkerOptions.workerSrc =
                    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
                if (callback) callback();
            }
        };
        fallbackScript.onerror = () => {
            console.error('[DocReader] Failed to load PDF.js');
        };
        document.head.appendChild(fallbackScript);
    }

    async function loadPDFDocument(url, sessionId) {
        const STATE = (window.DocReaderState && window.DocReaderState.state) ? window.DocReaderState.state : {};
        return new Promise((resolve, reject) => {
            loadPDFJS(async () => {
                try {
                    const loadingTask = window.pdfjsLib.getDocument({ url: url, withCredentials: true });
                    const pdf = await loadingTask.promise;
                    if (sessionId && STATE._sessionId !== sessionId) {
                        try { pdf.destroy(); } catch (e) {}
                        return reject(new Error('Document session expired'));
                    }
                    const pages = [];
                    for (let i = 1; i <= pdf.numPages; i++) {
                        if (sessionId && STATE._sessionId !== sessionId) {
                            try { pdf.destroy(); } catch (e) {}
                            return reject(new Error('Document session expired'));
                        }
                        const page = await pdf.getPage(i);
                        const textContent = await page.getTextContent();
                        const pageText = textContent.items
                            .map(item => item.str)
                            .join(' ')
                            .replace(/\s+/g, ' ')
                            .trim();
                        pages.push({
                            pageNum: i,
                            text: pageText || '',
                            pdfPage: page,
                            textContent: textContent
                        });
                    }
                    resolve({ pages: pages, pdfDoc: pdf, docType: 'pdf' });
                } catch (e) {
                    reject(e);
                }
            });
        });
    }

    function _maybeFenceRawMermaidMarkdown(rawText, forceMermaidLang) {
        const txt = String(rawText || '');
        if (!txt.trim() || /(?:```|~~~)\s*(?:mermaid|mmd)\b/i.test(txt)) {
            return txt;
        }
        if (forceMermaidLang && !/^\s*(?:```|~~~)/m.test(txt)) {
            return '```mermaid\n' + txt.trim() + '\n```';
        }
        if (window.HecosMermaid && typeof window.HecosMermaid.extractRawMermaidDocument === 'function') {
            const det = window.HecosMermaid.extractRawMermaidDocument(txt);
            if (det && det.code) {
                const headingPrefix = det.title && txt.trim().startsWith('#') ? `# ${det.title}\n\n` : '';
                return `${headingPrefix}\`\`\`mermaid\n${det.code}\n\`\`\``;
            }
            return txt;
        }
        // Lightweight fallback check when HecosMermaid is lazy-loaded later by DocReaderUI
        let body = txt.replace(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '').trim();
        let leadTitle = '';
        const hm = body.match(/^(#\s+[^\r\n]+)\r?\n+([\s\S]+)$/);
        if (hm) {
            leadTitle = hm[1].trim();
            body = hm[2].trim();
        }
        const active = body.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('%%'));
        if (!active.length) return txt;
        const first = active[0];
        const isRawMmd = /^(?:sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gitGraph|quadrantChart|requirementDiagram|xychart-beta|sankey-beta|block-beta|architecture-beta|packet-beta|C4Context|C4Container|C4Component|C4Dynamic|C4Deployment)\b/i.test(first)
            || (/^(?:flowchart|graph)(?:\s+(?:TB|TD|BT|RL|LR))?\s*;?\s*$/i.test(first) && active.length >= 2)
            || (/^(?:mindmap|gantt|timeline|journey|kanban)\s*$/i.test(first) && active.length >= 2);
        if (!isRawMmd) return txt;
        return (leadTitle ? `${leadTitle}\n\n` : '') + '```mermaid\n' + body + '\n```';
    }

    // ── Markdown Renderer (GFM via marked + GitHub Alerts + relative media + hljs) ──
    function renderMarkdownToHtml(markdownText, rawFilePath) {
        const basePath = rawFilePath ? rawFilePath.replace(/\\/g, '/').replace(/\/[^/]*$/, '/') : '';

        // Convert GitHub Alert blockquotes (> [!NOTE], > [!TIP], > [!IMPORTANT], > [!WARNING], > [!CAUTION])
        const alertIcons = {
            note: 'fa-circle-info',
            tip: 'fa-lightbulb',
            important: 'fa-star',
            warning: 'fa-triangle-exclamation',
            caution: 'fa-shield-halved'
        };
        const preprocessed = String(markdownText || '').replace(
            /(?:^>[ \t]*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*\r?\n)((?:^>.*(?:\r?\n|$))*)/gim,
            (_, typeRaw, bodyRaw) => {
                const kind = typeRaw.toLowerCase();
                const title = kind.charAt(0).toUpperCase() + kind.slice(1);
                const icon = alertIcons[kind] || 'fa-circle-info';
                const innerMd = bodyRaw.replace(/^>[ \t]?/gm, '').trim();
                let innerHtml = innerMd;
                if (window.marked && typeof window.marked.parse === 'function') {
                    try { innerHtml = window.marked.parse(innerMd, { gfm: true, breaks: false }); } catch (e) {}
                }
                return `\n<div class="docreader-md-alert docreader-md-alert-${kind}" data-alert-kind="${title}">` +
                    `<div class="docreader-md-alert-title"><i class="fas ${icon}"></i> <span>${title}</span></div>` +
                    `<div class="docreader-md-alert-body">${innerHtml}</div>` +
                    `</div>\n`;
            }
        );

        let html = '';
        if (window.marked && typeof window.marked.parse === 'function') {
            try {
                html = window.marked.parse(preprocessed, { gfm: true, breaks: false });
            } catch (e) {
                html = `<pre>${_escapeHtml(markdownText)}</pre>`;
            }
        } else {
            html = `<div style="white-space:pre-wrap;">${_escapeHtml(markdownText)}</div>`;
        }

        // Post-process in detached DOM: rewrite relative images, highlight code blocks, wire file:// links
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');
        doc.querySelectorAll('script').forEach(el => el.remove());

        doc.querySelectorAll('img').forEach(img => {
            const src = (img.getAttribute('src') || '').trim();
            if (src && !/^(?:https?:|data:|\/api\/)/i.test(src)) {
                const resolvedImg = _resolveLocalPathAgainstBase(basePath, src);
                if (resolvedImg.path) {
                    img.setAttribute('src', `/api/local_file?path=${encodeURIComponent(resolvedImg.path)}`);
                }
            }
            img.classList.add('docreader-rich-img');
        });

        _wireLinksAndHeadings(doc, basePath);

        doc.querySelectorAll('pre > code').forEach(codeEl => {
            const pre = codeEl.parentElement;
            const rawCode = codeEl.textContent || '';
            const lineCount = rawCode.trim() ? rawCode.replace(/\n$/, '').split('\n').length : 0;
            const cls = codeEl.className || '';
            const langMatch = cls.match(/language-([a-z0-9_+\-]+)/i);
            const lang = langMatch ? langMatch[1].toLowerCase() : '';

            if (window.hljs && lang !== 'mermaid' && lang !== 'mmd') {
                try {
                    if (lang && window.hljs.getLanguage(lang)) {
                        codeEl.innerHTML = window.hljs.highlight(rawCode, { language: lang }).value;
                    } else {
                        codeEl.innerHTML = window.hljs.highlightAuto(rawCode).value;
                    }
                    codeEl.classList.add('hljs');
                } catch (e) {}
            }

            if (pre) {
                pre.classList.add('docreader-fenced-code');
                pre.setAttribute('data-code-lang', lang || 'code');
                pre.setAttribute('data-code-lines', String(lineCount));

                const header = doc.createElement('div');
                header.className = 'docreader-codeblock-bar';
                header.innerHTML = `<span class="docreader-codeblock-lang"><i class="fas fa-terminal"></i> ${_escapeHtml(lang || 'code')}</span>` +
                    `<span class="docreader-codeblock-meta">${lineCount} line${lineCount === 1 ? '' : 's'}</span>`;
                pre.insertBefore(header, codeEl);
            }
        });

        return doc.body ? doc.body.innerHTML : html;
    }

    // ── Sanitize HTML document ───────────────────────────────────────────────
    function renderHtmlDocument(rawHtml, rawFilePath) {
        const parser = new DOMParser();
        const doc = parser.parseFromString(rawHtml, 'text/html');
        doc.querySelectorAll('script, iframe, object, embed').forEach(el => el.remove());

        const basePath = rawFilePath ? rawFilePath.replace(/\\/g, '/').replace(/\/[^/]*$/, '/') : '';
        doc.querySelectorAll('img').forEach(img => {
            const src = (img.getAttribute('src') || '').trim();
            if (src && !/^(?:https?:|data:|\/api\/)/i.test(src)) {
                const resolvedImg = _resolveLocalPathAgainstBase(basePath, src);
                if (resolvedImg.path) {
                    img.setAttribute('src', `/api/local_file?path=${encodeURIComponent(resolvedImg.path)}`);
                }
            }
            img.classList.add('docreader-rich-img');
        });

        _wireLinksAndHeadings(doc, basePath);

        return doc.body ? doc.body.innerHTML : _escapeHtml(rawHtml);
    }

    // ── Plain Text to Semantic HTML Paragraphs ───────────────────────────────
    function renderPlainTextToHtml(rawText) {
        const blocks = String(rawText || '').replace(/\r\n/g, '\n').split(/\n{2,}/);
        return blocks
            .map(b => b.trim())
            .filter(Boolean)
            .map(b => `<p>${_escapeHtml(b).replace(/\n/g, '<br>')}</p>`)
            .join('\n');
    }

    // ── Source Code Parser & Highlighter (for .py, .js, .ts, .json, .toml, etc.) ──
    function parseCodeLinesAndComments(rawCode, language) {
        const lines = String(rawCode || '').replace(/\r\n/g, '\n').split('\n');
        let highlightedLines = null;

        if (window.hljs) {
            try {
                let hlHtml = '';
                if (language && window.hljs.getLanguage(language)) {
                    hlHtml = window.hljs.highlight(rawCode, { language }).value;
                } else {
                    hlHtml = window.hljs.highlightAuto(rawCode).value;
                }
                // Split highlighted HTML safely by newline while keeping open span tags balanced
                highlightedLines = _splitHighlightedHtmlLines(hlHtml);
            } catch (e) {
                highlightedLines = null;
            }
        }

        let inBlockComment = false;
        let inPyDocstring = null; // '"""' or "'''"

        const parsedLines = lines.map((rawLine, idx) => {
            const trimmed = rawLine.trim();
            let isComment = false;
            let cleanSpeech = trimmed;

            // Detect block docstrings / multi-line comments
            if (language === 'python') {
                if (inPyDocstring) {
                    isComment = true;
                    if (trimmed.includes(inPyDocstring)) {
                        cleanSpeech = trimmed.replace(inPyDocstring, '').trim();
                        inPyDocstring = null;
                    }
                } else if (trimmed.startsWith('"""') || trimmed.startsWith("'''")) {
                    const delim = trimmed.slice(0, 3);
                    isComment = true;
                    const rest = trimmed.slice(3);
                    if (rest.includes(delim)) {
                        cleanSpeech = rest.replace(delim, '').trim();
                    } else {
                        inPyDocstring = delim;
                        cleanSpeech = rest.trim();
                    }
                } else if (trimmed.startsWith('#')) {
                    isComment = true;
                    cleanSpeech = trimmed.replace(/^#+\s*/, '');
                }
            } else {
                if (inBlockComment) {
                    isComment = true;
                    if (trimmed.includes('*/')) {
                        cleanSpeech = trimmed.replace(/\*\/.*$/, '').replace(/^\*\s?/, '').trim();
                        inBlockComment = false;
                    } else {
                        cleanSpeech = trimmed.replace(/^\*\s?/, '').trim();
                    }
                } else if (trimmed.startsWith('/*')) {
                    isComment = true;
                    const rest = trimmed.replace(/^\/\*+\s?/, '');
                    if (rest.includes('*/')) {
                        cleanSpeech = rest.replace(/\*\/.*$/, '').trim();
                    } else {
                        inBlockComment = true;
                        cleanSpeech = rest.trim();
                    }
                } else if (trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('--')) {
                    isComment = true;
                    cleanSpeech = trimmed.replace(/^(?:\/\/+|#+|--+)\s*/, '');
                }
            }

            // Detect top-level symbols for sidebar outline (def, class, function, export, section)
            let symbolLabel = '';
            const pyMatch = rawLine.match(/^\s*(class|def|async\s+def)\s+([A-Za-z0-9_]+)/);
            const jsMatch = rawLine.match(/^\s*(?:export\s+)?(?:async\s+)?(function|class)\s+([A-Za-z0-9_$]+)/);
            const tomlMatch = (language === 'ini') ? rawLine.match(/^\s*\[([^\]]+)\]/) : null;
            if (pyMatch) symbolLabel = `${pyMatch[1].replace('async ', '')} ${pyMatch[2]}`;
            else if (jsMatch) symbolLabel = `${jsMatch[1]} ${jsMatch[2]}`;
            else if (tomlMatch) symbolLabel = `[${tomlMatch[1]}]`;

            return {
                lineNum: idx + 1,
                raw: rawLine,
                html: highlightedLines && highlightedLines[idx] !== undefined ? highlightedLines[idx] : _escapeHtml(rawLine),
                isComment,
                cleanSpeech: cleanSpeech.replace(/^[=\-*#/\s]+$/, '').trim(),
                symbolLabel
            };
        });

        return parsedLines;
    }

    function _splitHighlightedHtmlLines(html) {
        const rawLines = html.split('\n');
        const openTags = [];
        return rawLines.map(line => {
            const prefix = openTags.join('');
            const tagRegex = /<\/?span[^>]*>/g;
            let match;
            while ((match = tagRegex.exec(line)) !== null) {
                if (match[0].startsWith('</')) {
                    openTags.pop();
                } else {
                    openTags.push(match[0]);
                }
            }
            const suffix = openTags.map(() => '</span>').join('');
            return prefix + line + suffix;
        });
    }

    // ── Universal Entry Point: Load Any Document or Code File ────────────────
    async function loadAnyDocument(filePath, sessionId) {
        const STATE = (window.DocReaderState && window.DocReaderState.state) ? window.DocReaderState.state : {};
        const cleanFile = filePath.split('#')[0];

        // 1. Query backend universal inspector first
        let inspectData = null;
        try {
            const resp = await fetch(`/hecos/api/plugins/document_reader/inspect?path=${encodeURIComponent(cleanFile)}&_t=${sessionId}`, {
                cache: 'no-store'
            });
            if (resp.ok) {
                inspectData = await resp.json();
            } else if (resp.status === 415 || resp.status === 413 || resp.status === 404) {
                const errJson = await resp.json().catch(() => ({}));
                throw new Error(errJson.error || `Cannot open file (HTTP ${resp.status})`);
            }
        } catch (err) {
            // Re-throw explicit binary/missing/size errors from inspect
            if (err && /Cannot open|Binary|Unsupported|File not found|too large/i.test(err.message)) {
                throw err;
            }
            inspectData = null;
        }

        if (sessionId && STATE._sessionId !== sessionId) {
            throw new Error('Document session expired');
        }

        if (inspectData && inspectData.ok) {
            STATE.currentPath = inspectData.path || cleanFile;
            STATE.currentFilename = inspectData.filename || cleanFile.split('/').pop();
            STATE.siblings = Array.isArray(inspectData.siblings) ? inspectData.siblings : [];
            STATE.siblingIndex = typeof inspectData.sibling_index === 'number' ? inspectData.sibling_index : -1;
            STATE.language = inspectData.language || '';
            STATE.monacoSupported = !!inspectData.monaco_supported;
            if (inspectData.folder && window.DocReaderState) {
                window.DocReaderState.setLastFolder(inspectData.folder);
            }

            const docType = inspectData.doc_type || 'txt';
            if (docType === 'pdf') {
                const pdfUrl = `/api/local_file?path=${encodeURIComponent(STATE.currentPath)}&_t=${sessionId}`;
                return await loadPDFDocument(pdfUrl, sessionId);
            }

            await ensureVendorLibraries();
            if (sessionId && STATE._sessionId !== sessionId) {
                throw new Error('Document session expired');
            }

            if (docType === 'md') {
                const rawMd = inspectData.content || '';
                const mdInput = _maybeFenceRawMermaidMarkdown(rawMd, STATE.language === 'mermaid');
                const htmlContent = renderMarkdownToHtml(mdInput, STATE.currentPath);
                return {
                    docType: 'md',
                    rawText: rawMd,
                    pages: [{ pageNum: 1, text: rawMd, htmlContent }]
                };
            }

            if (docType === 'docx') {
                return {
                    docType: 'docx',
                    rawText: inspectData.content || '',
                    pages: [{ pageNum: 1, text: inspectData.content || '', htmlContent: inspectData.html_content || '' }]
                };
            }

            if (docType === 'html') {
                const htmlContent = renderHtmlDocument(inspectData.content || '', STATE.currentPath);
                return {
                    docType: 'html',
                    rawText: inspectData.content || '',
                    pages: [{ pageNum: 1, text: inspectData.content || '', htmlContent }]
                };
            }

            if (docType === 'code') {
                const codeLines = parseCodeLinesAndComments(inspectData.content || '', STATE.language);
                return {
                    docType: 'code',
                    language: STATE.language,
                    rawText: inspectData.content || '',
                    codeLines,
                    pages: [{ pageNum: 1, text: inspectData.content || '' }]
                };
            }

            const txtHtml = renderPlainTextToHtml(inspectData.content || '');
            return {
                docType: 'txt',
                rawText: inspectData.content || '',
                pages: [{ pageNum: 1, text: inspectData.content || '', htmlContent: txtHtml }]
            };
        }

        // 2. Graceful fallback if backend /inspect endpoint is not yet active
        const filename = cleanFile.split('/').pop() || 'document';
        const ext = (filename.match(/\.([a-z0-9]+)$/i) || ['', 'txt'])[1].toLowerCase();
        const folder = window.DocReaderState ? window.DocReaderState.extractFolderFromPath(cleanFile) : '';
        if (folder && window.DocReaderState) window.DocReaderState.setLastFolder(folder);
        STATE.siblings = [];
        STATE.siblingIndex = -1;

        const apiUrl = (cleanFile.startsWith('http://') || cleanFile.startsWith('https://'))
            ? `${cleanFile}${cleanFile.includes('?') ? '&' : '?'}_t=${sessionId}`
            : `/api/local_file?path=${encodeURIComponent(cleanFile)}&_t=${sessionId}`;

        if (ext === 'pdf') {
            STATE.monacoSupported = false;
            return await loadPDFDocument(apiUrl, sessionId);
        }

        await ensureVendorLibraries();
        const response = await fetch(apiUrl);
        if (!response.ok) throw new Error(`HTTP ${response.status} loading file`);
        const text = await response.text();

        const codeExts = {
            py: 'python', js: 'javascript', ts: 'typescript', jsx: 'javascript', tsx: 'typescript',
            json: 'json', yaml: 'yaml', yml: 'yaml', toml: 'ini', ini: 'ini', css: 'css', scss: 'scss',
            sh: 'bash', ps1: 'powershell', bat: 'dos', sql: 'sql', xml: 'xml'
        };
        STATE.monacoSupported = ['py', 'js', 'ts', 'jsx', 'tsx', 'json', 'yaml', 'yml', 'toml', 'html', 'htm', 'css', 'scss', 'sh', 'bat', 'ps1', 'md', 'mmd', 'mermaid', 'txt', 'ini', 'sql', 'xml', 'csv'].includes(ext);

        if (ext === 'mmd' || ext === 'mermaid') {
            STATE.language = 'mermaid';
            const fenced = /^\s*```/m.test(text) ? text : ('```mermaid\n' + text + '\n```');
            return {
                docType: 'md',
                rawText: text,
                pages: [{ pageNum: 1, text, htmlContent: renderMarkdownToHtml(fenced, cleanFile) }]
            };
        }
        if (ext === 'md' || ext === 'markdown') {
            const mdInput = _maybeFenceRawMermaidMarkdown(text, false);
            return {
                docType: 'md',
                rawText: text,
                pages: [{ pageNum: 1, text, htmlContent: renderMarkdownToHtml(mdInput, cleanFile) }]
            };
        }
        if (ext === 'html' || ext === 'htm') {
            return {
                docType: 'html',
                rawText: text,
                pages: [{ pageNum: 1, text, htmlContent: renderHtmlDocument(text, cleanFile) }]
            };
        }
        if (codeExts[ext]) {
            STATE.language = codeExts[ext];
            return {
                docType: 'code',
                language: codeExts[ext],
                rawText: text,
                codeLines: parseCodeLinesAndComments(text, codeExts[ext]),
                pages: [{ pageNum: 1, text }]
            };
        }
        return {
            docType: 'txt',
            rawText: text,
            pages: [{ pageNum: 1, text, htmlContent: renderPlainTextToHtml(text) }]
        };
    }

    window.DocReaderLoader = {
        ensureVendorLibraries,
        loadPDFJS,
        loadPDFDocument,
        loadAnyDocument,
        loadTextDocument: loadAnyDocument,
        renderMarkdownToHtml,
        parseCodeLinesAndComments
    };

})();
