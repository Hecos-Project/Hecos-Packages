/**
 * Hecos Document Reader — Document & High-DPI PDF Canvas Renderer
 */

(function() {
    'use strict';

    const H = (window._DocReaderUIHelpers = window._DocReaderUIHelpers || {});

    function _applyInitialPosition(resumeIndex) {
        const STATE = H.getState();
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

        if (H.updateProgress) H.updateProgress();

        if (startIdx > 0 && STATE.sentences[startIdx] && STATE.sentences[startIdx].el) {
            if (H.highlightSentence) H.highlightSentence(startIdx);
            const hud = document.getElementById('docreader-readalong-hud');
            if (hud) hud.classList.remove('visible');
        }
    }

    function renderContent(docData, sessionId, resumeIndex = 0) {
        const STATE = H.getState();
        if (sessionId && STATE._sessionId !== sessionId) return;
        const contentEl = document.getElementById('docreader-content');
        const tocEl = document.getElementById('docreader-toc');
        if (!contentEl) return;

        STATE.isHomeView = false;
        STATE.docType = docData.docType || 'pdf';
        if (H.updateHeaderMeta) H.updateHeaderMeta();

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
            H.renderCodeDocument(docData, container, tocEl);
            _applyInitialPosition(resumeIndex);
            return;
        }

        if (!isPdf) {
            const page = (docData.pages && docData.pages[0]) || { htmlContent: '', text: '' };
            const richCard = document.createElement('div');
            richCard.className = `docreader-page-card docreader-rich-article docreader-type-${docData.docType}`;
            richCard.id = 'docreader-page-1';

            const articleBody = document.createElement('div');
            articleBody.className = 'docreader-markdown-body';
            articleBody.innerHTML = page.htmlContent || `<p>${H.escHtml(page.text || '')}</p>`;
            richCard.appendChild(articleBody);
            container.appendChild(richCard);

            H.instrumentRichDocumentRoot(articleBody);
            H.renderMermaidInArticle(articleBody);
            H.populateOutlineSidebar(tocEl);
            _applyInitialPosition(resumeIndex);
            return;
        }

        // PDF Visual / Split / Text Rendering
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

                    H.bindSentenceClick(span);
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
                        <div class="docreader-toc-snippet">${snippet ? H.escHtml(snippet) + '…' : 'Visual Page'}</div>
                    </div>
                `;
                tocItem.onclick = () => { if (H.scrollToPage) H.scrollToPage(pageIdx); };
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

    async function renderPdfPageCanvas(pageData, pageIdx, sessionId) {
        const STATE = H.getState();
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
        const STATE = H.getState();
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

    H.renderContent = renderContent;
    H.renderPdfPageCanvas = renderPdfPageCanvas;
    H.renderPdfPageThumb = renderPdfPageThumb;
})();
