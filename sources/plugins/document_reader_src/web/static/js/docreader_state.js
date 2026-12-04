/**
 * Hecos Document Reader — State Management, Smart Sentence Splitter, Speech Normalizer & Recents
 * Holds playback state, reactive pub/sub, intelligent text segmentation, and persistent folder/recent history.
 */

(function() {
    'use strict';

    const LS_LAST_FOLDER = 'hecos_docreader_last_folder';
    const LS_RECENTS = 'hecos_docreader_recents_v1';
    const MAX_RECENTS = 15;
    const DEFAULT_DOCS_DIR = 'C:\\Hecos\\hecos\\media\\documents';

    const _subscribers = new Set();

    const STATE = {
        isOpen: false,
        isHomeView: false,
        isReading: false,
        isPaused: false,
        currentPath: null,
        currentFilename: '',
        currentFolder: '',
        sourceLabel: '',        // Label shown in Mini-Player ('Hotkey Selection', 'Clipboard', or filename)
        sentences: [],          // Array of {text, speechText, el, pageIdx, pageNum, isCodeBlock}
        currentIndex: 0,
        activeWordIndex: -1,
        rate: 1.0,
        pitch: 1.0,
        volume: 1.0,
        voiceSource: 'hecos',   // 'hecos' | 'browser'
        hecosPresetId: 'current',
        audioEngine: 'auto',    // 'auto' | 'kokoro' | 'piper' | 'xtts2' | 'fish_speech' | 'browser'
        audioPreset: '',
        audioVoice: 'default',
        audioPresetsMap: {},
        audioVoicesMap: {},
        systemActiveEngine: 'kokoro',
        selectedVoice: null,
        fontSize: 1.1,
        visualZoom: 1.0,
        viewMode: 'visual',     // 'visual' | 'split' | 'text' (PDF)
        docType: 'pdf',         // 'pdf' | 'md' | 'docx' | 'html' | 'code' | 'txt' | 'adhoc'
        language: '',
        monacoSupported: false,
        codeBlockMode: 'announce', // 'announce' | 'skip' | 'read'
        codeFileMode: 'all',       // 'all' | 'comments'
        siblings: [],           // Sibling readable files in the same folder
        siblingIndex: -1,
        clipboardWatch: false,
        hotkeyStatus: {},
        utterance: null,
        _currentAudio: null,
        _audioCache: new Map(),
        _prefetchSet: new Set(),
        _synthesisInterval: null,
        _loadedEngines: new Set(),
        _pendingEngineSwitch: false,
        availablePresets: [],
        activePresetName: '',
        sidebarOpen: false,
        pages: [],
        tocItems: [],           // Heading outline for MD/HTML/DOCX/Code
        wordHighlight: true,
        _sessionId: 0,
        _selectedText: ''
    };

    function subscribe(fn) {
        if (typeof fn === 'function') _subscribers.add(fn);
        return () => _subscribers.delete(fn);
    }

    function notifySubscribers(eventType, detail) {
        _subscribers.forEach(fn => {
            try { fn(eventType, detail, STATE); } catch (e) {}
        });
    }

    // ── Smart Sentence Splitter (preserves filenames, versions, decimals, URLs, abbreviations) ──
    const _ABBREV_SET = new Set([
        'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'vs', 'etc', 'inc', 'ltd', 'co', 'fig', 'eq', 'vol', 'no', 'ch', 'sec',
        'dott', 'sig', 'sigg', 'ing', 'avv', 'arch', 'rag', 'geom', 'es', 'ecc', 'cap', 'pag', 'pagg', 'art', 'artt', 'n', 'nr', 'num', 'spett', 'cfr',
        'e.g', 'i.e'
    ]);

    function splitIntoSentences(text) {
        if (!text || typeof text !== 'string') return [];

        // Split paragraphs / explicit line blocks first (normalize CRLF)
        const blocks = text.replace(/\r\n/g, '\n').split(/\n{2,}/);
        const results = [];

        for (const rawBlock of blocks) {
            const block = rawBlock.replace(/\s+/g, ' ').trim();
            if (!block) continue;

            let current = '';
            let i = 0;
            const len = block.length;

            while (i < len) {
                const ch = block[i];
                current += ch;

                if (ch === '.' || ch === '!' || ch === '?' || ch === '…') {
                    // Consume consecutive terminal punctuation (e.g. '...', '?!', '!!')
                    while (i + 1 < len && (block[i + 1] === '.' || block[i + 1] === '!' || block[i + 1] === '?' || block[i + 1] === '…')) {
                        i++;
                        current += block[i];
                    }
                    // Consume closing quotes/brackets immediately after punctuation
                    while (i + 1 < len && /["'”’)\]]/.test(block[i + 1])) {
                        i++;
                        current += block[i];
                    }

                    const nextChar = (i + 1 < len) ? block[i + 1] : '';
                    const isEnd = (i + 1 >= len);
                    const hasSpaceAfter = /\s/.test(nextChar);

                    if (isEnd) {
                        const trimmed = current.trim();
                        if (trimmed) results.push(trimmed);
                        current = '';
                    } else if (hasSpaceAfter) {
                        // Decide whether '.' is a false boundary (abbreviation, numbered item, etc.)
                        let shouldSplit = true;
                        if (ch === '.' && !current.endsWith('...')) {
                            const beforeDot = current.slice(0, -1).trim();
                            const lastTokenMatch = beforeDot.match(/([A-Za-z0-9_.\-]+)$/);
                            const lastToken = lastTokenMatch ? lastTokenMatch[1] : '';
                            const lastTokenLow = lastToken.toLowerCase();

                            // 1. Common Italian / English abbreviation
                            if (_ABBREV_SET.has(lastTokenLow)) {
                                shouldSplit = false;
                            }
                            // 2. Single uppercase initial (e.g. "A. Turing") or standalone number at start ("1. First")
                            else if (/^[A-Z]$/.test(lastToken) || (beforeDot === lastToken && /^\d{1,3}$/.test(lastToken))) {
                                shouldSplit = false;
                            }
                            // 3. Next non-space character is lowercase (usually continuation, e.g. "es. questo")
                            else {
                                let k = i + 1;
                                while (k < len && /\s/.test(block[k])) k++;
                                if (k < len && /[a-zàèéìòù]/.test(block[k]) && lastToken.length <= 4) {
                                    shouldSplit = false;
                                }
                            }
                        }

                        if (shouldSplit) {
                            const trimmed = current.trim();
                            if (trimmed) results.push(trimmed);
                            current = '';
                            while (i + 1 < len && /\s/.test(block[i + 1])) i++;
                        }
                    }
                    // Note: if nextChar is NOT whitespace (e.g. main.py, v1.0.1, 3.14, https://a.b), we do NOT split!
                }
                i++;
            }

            if (current.trim()) {
                results.push(current.trim());
            }
        }

        return results;
    }

    // ── Speech Text Normalizer (prevents TTS from reading Markdown symbols, pipes, URLs, emojis) ──
    function normalizeTextForSpeech(rawText, opts) {
        if (!rawText || typeof rawText !== 'string') return '';
        const options = opts || {};
        let s = rawText.replace(/\r\n/g, '\n');

        // 1. Handle fenced code blocks in raw copied/hotkey text
        if (!options.keepCodeBlocks) {
            s = s.replace(/```([a-zA-Z0-9_+\-]*)[^\n]*\n([\s\S]*?)```/g, (_, lang, code) => {
                const lines = code.trim().split('\n').length;
                if (STATE.codeBlockMode === 'skip') return ' ';
                if (STATE.codeBlockMode === 'read' || lines <= 2) return ' ' + code + ' ';
                return ` Code block${lang ? ' in ' + lang : ''}, ${lines} lines. `;
            });
        }

        // 2. GitHub-style Markdown alerts
        s = s.replace(/\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/gi, (_, kind) => {
            const k = kind.toLowerCase();
            return k.charAt(0).toUpperCase() + k.slice(1) + ': ';
        });

        // 3. Markdown images ![alt](url) -> alt text if meaningful
        s = s.replace(/!\[([^\]]*)\]\([^)]+\)/g, (_, alt) => (alt ? `Image: ${alt}. ` : ''));

        // 4. Markdown links [label](url) -> label
        s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1');

        // 5. Bare URLs (http/https/file) -> concise spoken word "link" unless tiny
        s = s.replace(/\b(?:https?|file):\/\/[^\s<>)"']+/gi, 'link');

        // 6. Remove pure Markdown table separator rows & horizontal rules
        s = s.replace(/^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/gm, ' ');
        s = s.replace(/^\s*[-*_]{3,}\s*$/gm, ' ');

        // 7. Strip heading hashes, blockquote carets, task-list checkboxes
        s = s.replace(/^\s*#{1,6}\s+/gm, '');
        s = s.replace(/^\s*>\s?/gm, '');
        s = s.replace(/^\s*[-*+]\s+\[([ xX])\]\s+/gm, (_, chk) => (chk.trim() ? 'Completed: ' : 'Todo: '));
        s = s.replace(/^\s*[-*+]\s+/gm, '');

        // 8. Strip inline formatting tokens (**bold**, *italic*, ~~strike~~, `code`)
        s = s.replace(/\*\*\*([^*]+)\*\*\*/g, '$1');
        s = s.replace(/\*\*([^*]+)\*\*/g, '$1');
        s = s.replace(/__([^_]+)__/g, '$1');
        s = s.replace(/~~([^~]+)~~/g, '$1');
        s = s.replace(/`([^`]+)`/g, '$1');

        // 9. Table cell pipes & arrows -> natural speech pauses
        s = s.replace(/\s*\|\s*/g, ', ');
        s = s.replace(/\s*(?:->|=>|→|⟶|←|↔)\s*/g, ', ');

        // 10. Strip box-drawing borders and decorative emojis that trip neural TTS phonemizers
        s = s.replace(/[─━│┃┌┍┎┏┐┑┒┓└┕┖┗┘┙┚┛├┝┞┟┠┡┢┣┤┥┦┧┨┩┪┫┬┭┮┯┰┱┲┳┴┵┶┷┸┹┺┻┼┽┾┿╀╁╂╃╄╅╆╇╈╉╊╋═║╔╦╗╠╬╣╚╩╝]/g, ' ');
        try {
            s = s.replace(/[\p{Extended_Pictographic}\uFE0F]/gu, ' ');
        } catch (e) {
            // Fallback for older regex engines
            s = s.replace(/[\uD83C-\uDBFF][\uDC00-\uDFFF]/g, ' ');
        }

        // 11. Collapse whitespace
        s = s.replace(/\s+/g, ' ').trim();
        return s;
    }

    // ── Folder & Recent Files Persistence ────────────────────────────────────
    function extractFolderFromPath(filePath) {
        if (!filePath || typeof filePath !== 'string') return '';
        const norm = filePath.replace(/\\/g, '/').replace(/\/+$/, '');
        const idx = norm.lastIndexOf('/');
        if (idx <= 0) return '';
        const folder = norm.substring(0, idx);
        // Convert back to Windows backslashes if drive-letter path for HecosFilePicker compatibility
        if (/^[A-Za-z]:/.test(folder)) {
            return folder.replace(/\//g, '\\');
        }
        return folder;
    }

    function getLastFolder() {
        try {
            const saved = localStorage.getItem(LS_LAST_FOLDER);
            if (saved && saved.trim()) return saved.trim();
        } catch (e) {}
        if (STATE.currentFolder) {
            return /^[A-Za-z]:/.test(STATE.currentFolder)
                ? STATE.currentFolder.replace(/\//g, '\\')
                : STATE.currentFolder;
        }
        return DEFAULT_DOCS_DIR;
    }

    function setLastFolder(folderPath) {
        if (!folderPath || typeof folderPath !== 'string') return;
        let clean = folderPath.trim();
        if (!clean) return;
        if (/^[A-Za-z]:/.test(clean)) {
            clean = clean.replace(/\//g, '\\').replace(/\\+$/, '');
            if (/^[A-Za-z]:$/.test(clean)) clean += '\\';
        }
        STATE.currentFolder = clean.replace(/\\/g, '/');
        try {
            localStorage.setItem(LS_LAST_FOLDER, clean);
        } catch (e) {}
    }

    function getRecents() {
        try {
            const raw = localStorage.getItem(LS_RECENTS);
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
        } catch (e) {
            return [];
        }
    }

    function saveRecentsList(list) {
        try {
            localStorage.setItem(LS_RECENTS, JSON.stringify(list.slice(0, MAX_RECENTS)));
        } catch (e) {}
        notifySubscribers('recents', list);
    }

    function _normPathKey(p) {
        return String(p || '').replace(/\\/g, '/').toLowerCase();
    }

    function getRecentEntry(filePath) {
        if (!filePath) return null;
        const key = _normPathKey(filePath);
        return getRecents().find(item => _normPathKey(item.path) === key) || null;
    }

    function upsertRecent(entry) {
        if (!entry || !entry.path) return;
        const normPath = entry.path.replace(/\\/g, '/');
        const key = _normPathKey(normPath);
        const list = getRecents();
        const existing = list.find(item => _normPathKey(item.path) === key) || {};
        const filtered = list.filter(item => _normPathKey(item.path) !== key);

        const merged = {
            path: normPath,
            name: entry.name || existing.name || normPath.split('/').pop() || 'Document',
            folder: entry.folder || existing.folder || extractFolderFromPath(normPath),
            docType: entry.docType || existing.docType || 'txt',
            currentIndex: (typeof entry.currentIndex === 'number') ? entry.currentIndex : (existing.currentIndex || 0),
            totalSentences: (typeof entry.totalSentences === 'number') ? entry.totalSentences : (existing.totalSentences || 0),
            updatedAt: Date.now()
        };

        filtered.unshift(merged);
        saveRecentsList(filtered);
    }

    function removeRecent(filePath) {
        const key = _normPathKey(filePath);
        const filtered = getRecents().filter(item => _normPathKey(item.path) !== key);
        saveRecentsList(filtered);
    }

    function clearRecents() {
        saveRecentsList([]);
    }

    function formatSpeed(val) {
        const num = parseFloat(val);
        if (isNaN(num)) return '1.00×';
        return num.toFixed(2) + '×';
    }

    function getAudioCacheKey(index, sentenceData) {
        const text = sentenceData
            ? ((sentenceData.speechText !== undefined ? sentenceData.speechText : sentenceData.text) || '').trim()
            : '';
        const path = STATE.currentPath || 'adhoc';
        const gp = STATE.hecosPresetId || 'current';
        const eng = STATE.audioEngine || 'auto';
        const ap = STATE.audioPreset || '';
        const v = STATE.audioVoice || 'default';
        const rate = STATE.rate || 1.0;
        return `${path}:::${gp}:::${eng}:::${ap}:::${v}:::${rate}:::${index}:::${text}`;
    }

    function getCurrentEngineKey() {
        if (STATE.voiceSource === 'browser') {
            return 'browser:' + (STATE.selectedVoice || 'default');
        }
        const eng = STATE.audioEngine || 'auto';
        const ap = STATE.audioPreset || '';
        const v = STATE.audioVoice || 'default';
        const gp = STATE.hecosPresetId || 'current';
        return `hecos:${eng}:${ap}:${v}:${gp}`;
    }

    function getActiveEngineName() {
        if (STATE.voiceSource === 'browser') {
            return 'Browser Voice (' + (STATE.selectedVoice || 'Default') + ')';
        }
        if (STATE.audioPreset) {
            return `${(STATE.audioEngine || 'TTS').toUpperCase()} · ${STATE.audioPreset}`;
        }
        if (STATE.audioVoice && STATE.audioVoice !== 'default') {
            return `${(STATE.audioEngine || 'TTS').toUpperCase()} · ${STATE.audioVoice}`;
        }
        if (STATE.audioEngine && STATE.audioEngine !== 'auto') {
            return `${STATE.audioEngine.toUpperCase()} Voice`;
        }
        if (STATE.availablePresets && STATE.hecosPresetId && STATE.hecosPresetId !== 'current') {
            const found = STATE.availablePresets.find(p => p.id === STATE.hecosPresetId);
            if (found && found.name) return found.name;
        }
        return STATE.activePresetName || 'Hecos Neural';
    }

    function clearColdLoadTracker() {
        if (STATE._synthesisInterval) {
            clearInterval(STATE._synthesisInterval);
            STATE._synthesisInterval = null;
        }
    }

    function startColdLoadTracker() {
        clearColdLoadTracker();

        const engineLabel = getActiveEngineName();
        const bufferEl = document.getElementById('docreader-audio-buffer-fill');
        const barEl = document.getElementById('docreader-progress-bar');
        if (bufferEl) {
            bufferEl.classList.add('loading-engine');
            bufferEl.style.width = '10%';
        }
        if (barEl) barEl.classList.add('synthesizing');

        if (window.DocReaderUI) {
            window.DocReaderUI.updateStatus('loading', `Loading ${engineLabel}...`);
        }

        let currentPct = 10;
        let elapsedMs = 0;
        const intervalMs = 120;

        STATE._synthesisInterval = setInterval(() => {
            elapsedMs += intervalMs;
            if (elapsedMs < 600) {
                currentPct = Math.min(30, currentPct + 4);
                if (window.DocReaderUI) window.DocReaderUI.updateStatus('loading', `Loading ${engineLabel}... (${Math.round(currentPct)}%)`);
            } else if (elapsedMs < 4000) {
                currentPct = Math.min(75, currentPct + 2.5);
                if (window.DocReaderUI) window.DocReaderUI.updateStatus('loading', `Initializing model in memory... (${Math.round(currentPct)}%)`);
            } else {
                currentPct = Math.min(94, currentPct + 0.8);
                if (window.DocReaderUI) window.DocReaderUI.updateStatus('loading', `Synthesizing ${engineLabel}... (${Math.round(currentPct)}%)`);
            }
            if (bufferEl) bufferEl.style.width = currentPct + '%';
        }, intervalMs);
    }

    function completeColdLoadTracker(onComplete) {
        clearColdLoadTracker();
        const bufferEl = document.getElementById('docreader-audio-buffer-fill');
        const barEl = document.getElementById('docreader-progress-bar');
        if (bufferEl) {
            bufferEl.style.width = '100%';
        }
        if (window.DocReaderUI) {
            window.DocReaderUI.updateStatus('reading', 'Reading...');
        }

        setTimeout(() => {
            if (bufferEl) {
                bufferEl.classList.remove('loading-engine');
                bufferEl.style.width = '0%';
            }
            if (barEl) barEl.classList.remove('synthesizing');
            if (onComplete) onComplete();
        }, 350);
    }

    function errorColdLoadTracker() {
        clearColdLoadTracker();
        const bufferEl = document.getElementById('docreader-audio-buffer-fill');
        const barEl = document.getElementById('docreader-progress-bar');
        if (bufferEl) {
            bufferEl.classList.remove('loading-engine');
            bufferEl.style.width = '0%';
        }
        if (barEl) barEl.classList.remove('synthesizing');
        if (window.DocReaderUI) {
            window.DocReaderUI.updateStatus('error', 'TTS loading error');
        }
    }

    window.DocReaderState = {
        state: STATE,
        subscribe,
        notifySubscribers,
        splitIntoSentences,
        normalizeTextForSpeech,
        extractFolderFromPath,
        getLastFolder,
        setLastFolder,
        getRecents,
        getRecentEntry,
        upsertRecent,
        removeRecent,
        clearRecents,
        formatSpeed,
        getAudioCacheKey,
        getCurrentEngineKey,
        getActiveEngineName,
        clearColdLoadTracker,
        startColdLoadTracker,
        completeColdLoadTracker,
        errorColdLoadTracker
    };

})();
