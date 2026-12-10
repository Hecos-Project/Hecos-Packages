/**
 * Hecos Document Reader — Rich DOM Sentence/Word Segmenter, Code Renderer, Outline & Mermaid
 */

(function() {
    'use strict';

    const H = (window._DocReaderUIHelpers = window._DocReaderUIHelpers || {});
    let _docreaderMermaidLoadPromise = null;

    function wrapWordsInContainer(containerEl) {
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

    function bindSentenceClick(spanEl) {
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
            wrapWordsInContainer(span);

            const cleanVis = rawSentences[0].trim();
            const cleanSpeech = normalizer((speechPrefix ? speechPrefix + ' ' : '') + cleanVis);
            registerSentenceFn({ text: cleanVis, speechText: cleanSpeech, el: span });
            bindSentenceClick(span);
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
            wrapWordsInContainer(span);
            const cleanVis = fullText.replace(/\s+/g, ' ').trim();
            registerSentenceFn({
                text: cleanVis,
                speechText: normalizer((speechPrefix ? speechPrefix + ' ' : '') + cleanVis),
                el: span
            });
            bindSentenceClick(span);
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
                wrapWordsInContainer(span);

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
            bindSentenceClick(entry.el);
        });
    }

    function instrumentRichDocumentRoot(rootEl) {
        const STATE = H.getState();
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
                bindSentenceClick(el);
                return;
            }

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

            if (tag === 'table') {
                el.querySelectorAll('tr').forEach((tr, rIdx) => {
                    const cells = Array.from(tr.querySelectorAll('th, td'));
                    const cellTexts = cells.map(c => (c.textContent || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
                    if (cellTexts.length === 0) return;

                    cells.forEach(c => wrapWordsInContainer(c));
                    tr.classList.add('docreader-sentence', 'docreader-table-row-sentence');
                    const rowVis = cellTexts.join(' · ');
                    const rowSpeech = normalizer((rIdx === 0 ? 'Table columns: ' : '') + cellTexts.join(', ') + '.');
                    registerSentence({ text: rowVis, speechText: rowSpeech, el: tr });
                    bindSentenceClick(tr);
                });
                return;
            }

            if (tag === 'li') {
                const blockChildren = Array.from(el.children).filter(c =>
                    /^(p|ul|ol|pre|blockquote|table|div)$/i.test(c.tagName)
                );
                if (blockChildren.length === 0) {
                    _segmentBlockElementInPlace(el, inheritedAlertPrefix, registerSentence);
                } else {
                    const inlineNodes = [];
                    const flushInline = (prefix) => {
                        if (inlineNodes.length === 0) return;
                        if (inlineNodes.some(n => (n.textContent || '').trim().length > 0)) {
                            const wrapSpan = document.createElement('span');
                            el.insertBefore(wrapSpan, inlineNodes[0]);
                            inlineNodes.forEach(n => wrapSpan.appendChild(n));
                            _segmentBlockElementInPlace(wrapSpan, prefix, registerSentence);
                        }
                        inlineNodes.length = 0;
                    };
                    Array.from(el.childNodes).forEach(cn => {
                        if (cn.nodeType === Node.ELEMENT_NODE && /^(p|ul|ol|pre|blockquote|table|div)$/i.test(cn.tagName)) {
                            flushInline(inheritedAlertPrefix);
                            walkElement(cn, '');
                        } else {
                            inlineNodes.push(cn);
                        }
                    });
                    flushInline('');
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

        if (STATE.sentences.length === 0 && (rootEl.textContent || '').trim()) {
            _segmentBlockElementInPlace(rootEl, '', registerSentence);
        }
    }

    function renderCodeDocument(docData, container, tocEl) {
        const STATE = H.getState();
        const codeLines = docData.codeLines || [];
        const lang = (docData.language || 'code').toUpperCase();
        const commentsOnly = STATE.codeFileMode === 'comments';

        const card = document.createElement('div');
        card.className = 'docreader-page-card docreader-code-card';

        const header = document.createElement('div');
        header.className = 'docreader-page-header';
        header.innerHTML = `
            <span class="docreader-page-badge"><i class="fas fa-file-code"></i> ${H.escHtml(lang)} · ${codeLines.length} lines</span>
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
                bindSentenceClick(row);
                globalIdx++;
            }

            tableWrap.appendChild(row);
        });

        if (commentsOnly && STATE.sentences.length === 0) {
            const note = document.createElement('div');
            note.className = 'docreader-pop-empty';
            note.innerHTML = 'No comments or docstrings found in this file. Switch to <strong>All Lines</strong> above to read code lines.';
            card.insertBefore(note, tableWrap);
        }

        card.appendChild(tableWrap);
        container.appendChild(card);

        populateOutlineSidebar(tocEl);
    }

    function populateOutlineSidebar(tocEl) {
        const STATE = H.getState();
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
                    <div class="docreader-toc-title">${H.escHtml(item.title)}</div>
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

    function _rebindMermaidSentenceElements(articleBody) {
        const STATE = H.getState();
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

    async function renderMermaidInArticle(articleBody) {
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

    H.wrapWordsInContainer = wrapWordsInContainer;
    H.bindSentenceClick = bindSentenceClick;
    H.instrumentRichDocumentRoot = instrumentRichDocumentRoot;
    H.renderCodeDocument = renderCodeDocument;
    H.populateOutlineSidebar = populateOutlineSidebar;
    H.renderMermaidInArticle = renderMermaidInArticle;
})();
