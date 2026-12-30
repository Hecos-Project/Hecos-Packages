/**
 * Hecos Document Reader — Live Karaoke HUD, Playback Progress & Public DocReaderUI Facade
 */

(function() {
    'use strict';

    const H = (window._DocReaderUIHelpers = window._DocReaderUIHelpers || {});

    function _getState() {
        return H.getState ? H.getState() : ((window.DocReaderState && window.DocReaderState.state) ? window.DocReaderState.state : {});
    }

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

    H.scrollToAnchor = scrollToAnchor;
    H.scrollToPage = scrollToPage;
    H.updateProgress = updateProgress;
    H.updateStatus = updateStatus;
    H.updatePlayBtn = updatePlayBtn;
    H.highlightSentence = highlightSentence;

    if (H.ensureCSS) H.ensureCSS();

    window.DocReaderUI = {
        createOverlay: H.createOverlay,
        renderHomeView: H.renderHomeView,
        updateHeaderMeta: H.updateHeaderMeta,
        toggleQuickFoldersMenu: H.toggleQuickFoldersMenu,
        toggleRecentsMenu: H.toggleRecentsMenu,
        toggleSiblingsMenu: H.toggleSiblingsMenu,
        toggleExportPdfMenu: H.toggleExportPdfMenu,
        closePopovers: H.closePopovers,
        loadQuickFolders: H.loadQuickFolders,
        loadHecosPresets: H.loadHecosPresets,
        populatePresetSelect: H.populatePresetSelect,
        populateEngineSelect: H.populateEngineSelect,
        populateVoiceAndPresetSelect: H.populateVoiceAndPresetSelect,
        loadConfig: H.loadConfig,
        saveConfig: H.saveConfig,
        updateSpeedUI: H.updateSpeedUI,
        syncVoiceUI: H.syncVoiceUI,
        populateVoices: H.populateVoices,
        handleSelectionTooltip: H.handleSelectionTooltip,
        renderContent: H.renderContent,
        renderPdfPageCanvas: H.renderPdfPageCanvas,
        renderPdfPageThumb: H.renderPdfPageThumb,
        updateReadAlongHud,
        scrollToAnchor,
        scrollToPage,
        updateProgress,
        updateStatus,
        updatePlayBtn,
        highlightSentence,
        ensureCSS: H.ensureCSS
    };
})();
