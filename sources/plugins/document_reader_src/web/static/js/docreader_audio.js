/**
 * Hecos Document Reader — Unified Audio & Speech Synthesis Engine
 * Single queue + prefetch + cache engine powering full documents, text selections,
 * OS clipboard reading, global hotkeys, and the Floating Mini-Player.
 */

(function() {
    'use strict';

    let _rafWordTimer = null;

    function _getState() {
        return (window.DocReaderState && window.DocReaderState.state) ? window.DocReaderState.state : {};
    }

    function _notify(ev, detail) {
        if (window.DocReaderState && typeof window.DocReaderState.notifySubscribers === 'function') {
            window.DocReaderState.notifySubscribers(ev, detail);
        }
    }

    function _clearWordSyncTimer() {
        if (_rafWordTimer) {
            cancelAnimationFrame(_rafWordTimer);
            _rafWordTimer = null;
        }
    }

    function _startAudioWordSync(audio, sentenceData) {
        _clearWordSyncTimer();
        const STATE = _getState();
        if (!STATE.wordHighlight || !sentenceData || !sentenceData.text) return;

        const wordEls = sentenceData.el ? Array.from(sentenceData.el.querySelectorAll('.docreader-word')) : [];
        const rawWords = sentenceData.text.trim().split(/\s+/).filter(Boolean);
        if (rawWords.length === 0) return;

        // Weight word timing by character length + punctuation pause weight
        const weights = rawWords.map(w => Math.max(2, w.length) + (/[,;:]$/.test(w) ? 3 : 0));
        const totalWeight = weights.reduce((acc, v) => acc + v, 0) || 1;
        const cumulative = [];
        let sum = 0;
        for (let i = 0; i < weights.length; i++) {
            sum += weights[i];
            cumulative.push(sum / totalWeight);
        }

        let lastWordIdx = -1;

        const tick = () => {
            if (!STATE.isReading || STATE._currentAudio !== audio) return;
            if (!STATE.isPaused && audio.duration && isFinite(audio.duration) && audio.duration > 0) {
                const ratio = Math.min(0.999, Math.max(0, audio.currentTime / audio.duration));
                let wIdx = cumulative.findIndex(th => ratio <= th);
                if (wIdx === -1) wIdx = rawWords.length - 1;

                if (wIdx !== lastWordIdx) {
                    lastWordIdx = wIdx;
                    STATE.activeWordIndex = wIdx;
                    if (wordEls.length > 0) {
                        wordEls.forEach((el, idx) => el.classList.toggle('active-word', idx === wIdx));
                    }
                    if (window.DocReaderUI) {
                        window.DocReaderUI.updateReadAlongHud(sentenceData, wIdx);
                    }
                    _notify('word', { wordIndex: wIdx, sentenceData });
                }
            }
            _rafWordTimer = requestAnimationFrame(tick);
        };

        _rafWordTimer = requestAnimationFrame(tick);
    }

    function getActiveQueueInfo() {
        const STATE = _getState();
        if (Array.isArray(STATE._adhocQueue) && STATE._adhocQueue.length > 0) {
            return {
                isAdhoc: true,
                items: STATE._adhocQueue,
                index: STATE._adhocIndex || 0,
                label: STATE.sourceLabel || 'Selection'
            };
        }
        return {
            isAdhoc: false,
            items: STATE.sentences || [],
            index: STATE.currentIndex || 0,
            label: STATE.currentFilename || STATE.sourceLabel || 'Document'
        };
    }

    // ── Speak a sentence from the active document ────────────────────────────
    function speakSentence(index, onEnd) {
        const STATE = _getState();
        STATE._adhocQueue = null;
        STATE._adhocIndex = 0;

        if (index < 0 || index >= STATE.sentences.length) {
            if (onEnd) onEnd(true);
            return;
        }

        const sentenceData = STATE.sentences[index];
        if (!sentenceData || sentenceData.skipInFlow || !(sentenceData.speechText || sentenceData.text || '').trim()) {
            // Seamlessly skip non-spoken blocks (e.g. skipped code blocks) during continuous reading
            if (onEnd) onEnd(false);
            return;
        }

        STATE.currentIndex = index;
        STATE.activeWordIndex = -1;
        STATE.sourceLabel = STATE.currentFilename || 'Document';

        // Persist reading position in Recents
        if (STATE.currentPath && window.DocReaderState) {
            window.DocReaderState.upsertRecent({
                path: STATE.currentPath,
                name: STATE.currentFilename,
                docType: STATE.docType,
                currentIndex: index,
                totalSentences: STATE.sentences.length
            });
        }

        if (window.DocReaderUI) {
            window.DocReaderUI.highlightSentence(index);
            window.DocReaderUI.updateProgress();
        }

        document.querySelectorAll('.docreader-toc-item').forEach(el => {
            if (el.dataset.sentenceIdx !== undefined) {
                const targetIdx = parseInt(el.dataset.sentenceIdx, 10);
                el.classList.toggle('active', index >= targetIdx && index < (parseInt(el.dataset.nextSentenceIdx || '999999', 10)));
            } else if (el.dataset.pageIdx !== undefined) {
                el.classList.toggle('active', parseInt(el.dataset.pageIdx, 10) === sentenceData.pageIdx);
            }
        });

        _notify('sentence', { index, total: STATE.sentences.length, sentenceData, isAdhoc: false });

        // Find next speakable sentence for background prefetching
        let nextSpeakableIdx = index + 1;
        while (
            nextSpeakableIdx < STATE.sentences.length &&
            (STATE.sentences[nextSpeakableIdx].skipInFlow || !(STATE.sentences[nextSpeakableIdx].speechText || STATE.sentences[nextSpeakableIdx].text || '').trim())
        ) {
            nextSpeakableIdx++;
        }

        _speakUnit(sentenceData, index, nextSpeakableIdx < STATE.sentences.length ? STATE.sentences[nextSpeakableIdx] : null, nextSpeakableIdx, onEnd);
    }

    // ── Speak arbitrary / external text (Selection, Clipboard, Global Hotkey, Mini-Player) ──
    function speakAdhocText(rawText, sourceLabel = 'External Text', startIdx = 0) {
        const STATE = _getState();
        const cleanedRaw = String(rawText || '').trim();
        if (!cleanedRaw) return false;

        if (window.DocReader) window.DocReader.stop();

        const splitter = window.DocReaderState ? window.DocReaderState.splitIntoSentences : (t => [t]);
        const normalizer = window.DocReaderState ? window.DocReaderState.normalizeTextForSpeech : (t => t);

        // Pre-collapse multi-line fenced code blocks before paragraph/sentence splitting
        const preProcessed = cleanedRaw.replace(/\r\n/g, '\n').replace(
            /```([a-zA-Z0-9_+\-]*)[^\n]*\n([\s\S]*?)```/g,
            (_, lang, code) => {
                const lines = code.trim() ? code.trim().split('\n').length : 1;
                if (STATE.codeBlockMode === 'skip') return '\n\n';
                if (STATE.codeBlockMode === 'read' || lines <= 2) return '\n\n' + code + '\n\n';
                return `\n\nCode block${lang ? ' in ' + lang : ''}, ${lines} lines.\n\n`;
            }
        );

        const rawChunks = splitter(preProcessed);
        const queue = [];
        rawChunks.forEach((chunk) => {
            const spoken = normalizer(chunk);
            if (spoken && spoken.length > 0) {
                queue.push({
                    text: chunk.replace(/\s+/g, ' ').trim(),
                    speechText: spoken,
                    el: null,
                    pageIdx: 0,
                    pageNum: 1
                });
            }
        });

        if (queue.length === 0) {
            const fallback = normalizer(cleanedRaw);
            if (!fallback) return false;
            queue.push({ text: cleanedRaw.slice(0, 240), speechText: fallback, el: null, pageIdx: 0, pageNum: 1 });
        }

        STATE._adhocQueue = queue;
        STATE._adhocIndex = Math.max(0, Math.min(queue.length - 1, startIdx));
        STATE.sourceLabel = sourceLabel;
        STATE.isReading = true;
        STATE.isPaused = false;

        if (window.DocReaderUI) {
            window.DocReaderUI.updatePlayBtn();
            window.DocReaderUI.updateStatus('reading', `Reading (${sourceLabel})...`);
        }
        _notify('playstate', { isReading: true, isPaused: false, sourceLabel });

        _runAdhocFrom(STATE._adhocIndex);
        return true;
    }

    function _runAdhocFrom(idx) {
        const STATE = _getState();
        const queue = STATE._adhocQueue;
        if (!STATE.isReading || !Array.isArray(queue) || idx < 0 || idx >= queue.length) {
            if (window.DocReader) window.DocReader.stop();
            return;
        }

        STATE._adhocIndex = idx;
        STATE.activeWordIndex = -1;
        const unit = queue[idx];
        const nextUnit = (idx + 1 < queue.length) ? queue[idx + 1] : null;

        if (window.DocReaderUI) {
            window.DocReaderUI.updateReadAlongHud({
                text: unit.text,
                pageNum: `${idx + 1}/${queue.length}`,
                badgeLabel: STATE.sourceLabel || 'External'
            }, -1);
        }

        _notify('sentence', { index: idx, total: queue.length, sentenceData: unit, isAdhoc: true });

        // Offset cache index key so adhoc sentences never collide with document indices
        const cacheIdx = 100000 + idx;
        const nextCacheIdx = 100000 + idx + 1;

        _speakUnit(unit, cacheIdx, nextUnit, nextCacheIdx, (stoppedOrErr) => {
            if (!stoppedOrErr && STATE.isReading && STATE._adhocQueue === queue) {
                _runAdhocFrom(idx + 1);
            } else if (stoppedOrErr && STATE.isReading) {
                if (window.DocReader) window.DocReader.stop();
            }
        });
    }

    // ── Core Synthesis Dispatcher (Browser Web Speech vs Hecos Local Neural) ─
    function _speakUnit(sentenceData, cacheIndex, nextUnit, nextCacheIndex, onEnd) {
        const STATE = _getState();
        if (STATE.voiceSource === 'browser') {
            speakWithWebSpeech(sentenceData, onEnd);
        } else {
            speakWithHecosLocal(cacheIndex, sentenceData, nextUnit, nextCacheIndex, onEnd);
        }
    }

    function speakWithWebSpeech(sentenceData, onEnd) {
        const STATE = _getState();
        _clearWordSyncTimer();
        if (window.DocReaderState) {
            window.DocReaderState.clearColdLoadTracker();
        }

        const spoken = (sentenceData.speechText !== undefined ? sentenceData.speechText : sentenceData.text) || '';
        if (!spoken.trim()) {
            if (onEnd) onEnd(false);
            return;
        }

        const utterance = new SpeechSynthesisUtterance(spoken);
        utterance.rate = STATE.rate;
        utterance.pitch = STATE.pitch;
        utterance.volume = STATE.volume;

        if (STATE.selectedVoice) {
            const voices = (typeof speechSynthesis !== 'undefined') ? speechSynthesis.getVoices() : [];
            const v = voices.find(item => item.name === STATE.selectedVoice);
            if (v) utterance.voice = v;
        }

        if (STATE.wordHighlight) {
            utterance.onboundary = (event) => {
                if (event.name === 'word') {
                    const wordElements = sentenceData.el ? sentenceData.el.querySelectorAll('.docreader-word') : [];
                    wordElements.forEach(w => w.classList.remove('active-word'));

                    const charIdx = event.charIndex;
                    let wordCount = 0;
                    let i = 0;
                    while (i < charIdx && i < spoken.length) {
                        if (/\s/.test(spoken[i])) {
                            while (i < charIdx && i < spoken.length && /\s/.test(spoken[i])) i++;
                            wordCount++;
                        } else {
                            i++;
                        }
                    }
                    STATE.activeWordIndex = wordCount;
                    if (wordElements[wordCount]) {
                        wordElements[wordCount].classList.add('active-word');
                    }
                    if (window.DocReaderUI) {
                        window.DocReaderUI.updateReadAlongHud(sentenceData, wordCount);
                    }
                    _notify('word', { wordIndex: wordCount, sentenceData });
                }
            };
        }

        utterance.onstart = () => {
            if (window.DocReaderUI) {
                window.DocReaderUI.updateStatus('reading', 'Reading (Browser)...');
            }
            _notify('playstate', { isReading: true, isPaused: false });
        };

        utterance.onend = () => {
            STATE.utterance = null;
            if (onEnd) onEnd(false);
        };

        utterance.onerror = (e) => {
            if (e.error !== 'interrupted' && e.error !== 'canceled') {
                console.error('[DocReader] Browser TTS error:', e.error);
            }
            STATE.utterance = null;
            if (onEnd) onEnd(true);
        };

        STATE.utterance = utterance;
        if (typeof speechSynthesis !== 'undefined') {
            speechSynthesis.speak(utterance);
        }
    }

    async function speakWithHecosLocal(cacheIndex, sentenceData, nextUnit, nextCacheIndex, onEnd) {
        const STATE = _getState();
        _clearWordSyncTimer();
        if (!STATE.isReading) return;

        const spoken = ((sentenceData.speechText !== undefined ? sentenceData.speechText : sentenceData.text) || '').trim();
        if (!spoken) {
            if (onEnd) onEnd(false);
            return;
        }

        const cacheKey = window.DocReaderState ? window.DocReaderState.getAudioCacheKey(cacheIndex, sentenceData) : '';
        let audioUrl = STATE._audioCache.get(cacheKey);
        const engineKey = window.DocReaderState ? window.DocReaderState.getCurrentEngineKey() : '';
        const isCold = !STATE._loadedEngines.has(engineKey) || STATE._pendingEngineSwitch;

        if (!audioUrl) {
            if (isCold && window.DocReaderState) {
                window.DocReaderState.startColdLoadTracker();
                _notify('loading', { engine: engineKey });
            } else if (window.DocReaderUI) {
                window.DocReaderUI.updateStatus('reading', 'Reading (Hecos Neural)...');
            }

            try {
                const res = await fetch('/hecos/api/plugins/document_reader/tts', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        text: spoken,
                        preset_id: STATE.hecosPresetId || 'current',
                        engine: STATE.audioEngine || 'auto',
                        audio_preset: STATE.audioPreset || '',
                        voice: STATE.audioVoice || 'default',
                        rate: STATE.rate || 1.0
                    })
                });
                if (!res.ok) throw new Error('TTS server status ' + res.status);
                const data = await res.json();
                if (!data.ok || !data.audio_url) throw new Error(data.error || 'No audio returned');
                audioUrl = data.audio_url;
                STATE._audioCache.set(cacheKey, audioUrl);

                if (isCold && window.DocReaderState) {
                    STATE._loadedEngines.add(engineKey);
                    STATE._pendingEngineSwitch = false;
                    window.DocReaderState.completeColdLoadTracker();
                }
            } catch (err) {
                console.warn('[DocReader] Hecos TTS error:', err);
                if (isCold && window.DocReaderState) {
                    window.DocReaderState.errorColdLoadTracker();
                }
                if (window.DocReaderUI) {
                    window.DocReaderUI.updateStatus('error', 'Voice synthesis error, continuing...');
                }
                setTimeout(() => {
                    if (STATE.isReading && onEnd) onEnd(false);
                }, 800);
                return;
            }
        } else {
            STATE._loadedEngines.add(engineKey);
            STATE._pendingEngineSwitch = false;
        }

        if (!STATE.isReading) return;

        const audio = new Audio(audioUrl);
        audio.playbackRate = STATE.rate || 1.0;
        audio.volume = STATE.volume !== undefined ? STATE.volume : 1.0;
        STATE._currentAudio = audio;

        audio.onplay = () => {
            if (window.DocReaderUI) {
                window.DocReaderUI.updateStatus('reading', 'Reading (Hecos Neural)...');
            }
            _startAudioWordSync(audio, sentenceData);
            _notify('playstate', { isReading: true, isPaused: false });
            if (nextUnit) {
                prefetchUnit(nextCacheIndex, nextUnit);
            }
        };

        audio.onended = () => {
            _clearWordSyncTimer();
            if (STATE._currentAudio === audio) STATE._currentAudio = null;
            if (onEnd) onEnd(false);
        };

        audio.onerror = (e) => {
            _clearWordSyncTimer();
            console.warn('[DocReader] Audio play error:', e);
            if (STATE._currentAudio === audio) STATE._currentAudio = null;
            if (onEnd) onEnd(false);
        };

        audio.play().catch(err => {
            _clearWordSyncTimer();
            console.warn('[DocReader] Play error:', err);
            if (STATE._currentAudio === audio) STATE._currentAudio = null;
            if (onEnd) onEnd(false);
        });
    }

    async function prefetchUnit(cacheIndex, unit) {
        const STATE = _getState();
        if (STATE.voiceSource !== 'hecos' || !unit) return;
        const spoken = ((unit.speechText !== undefined ? unit.speechText : unit.text) || '').trim();
        if (!spoken) return;

        const cacheKey = window.DocReaderState ? window.DocReaderState.getAudioCacheKey(cacheIndex, unit) : '';
        if (!cacheKey || STATE._audioCache.has(cacheKey) || STATE._prefetchSet.has(cacheKey)) return;

        STATE._prefetchSet.add(cacheKey);
        try {
            const res = await fetch('/hecos/api/plugins/document_reader/tts', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    text: spoken,
                    preset_id: STATE.hecosPresetId || 'current',
                    engine: STATE.audioEngine || 'auto',
                    audio_preset: STATE.audioPreset || '',
                    voice: STATE.audioVoice || 'default',
                    rate: STATE.rate || 1.0
                })
            });
            if (res.ok) {
                const data = await res.json();
                if (data.ok && data.audio_url) {
                    STATE._audioCache.set(cacheKey, data.audio_url);
                }
            }
        } catch (e) {
            // Ignore background prefetch errors
        } finally {
            STATE._prefetchSet.delete(cacheKey);
        }
    }

    function prefetchNextSentence(nextIdx) {
        const STATE = _getState();
        if (nextIdx >= 0 && nextIdx < STATE.sentences.length) {
            prefetchUnit(nextIdx, STATE.sentences[nextIdx]);
        }
    }

    function readSingleWord(word) {
        const clean = String(word || '').replace(/^[^\wÀ-ÿ]+|[^\wÀ-ÿ]+$/g, '').trim() || String(word || '').trim();
        if (!clean) return;
        speakAdhocText(clean, 'Word');
    }

    function readSelection() {
        const STATE = _getState();
        const text = STATE._selectedText;
        if (!text) return;
        const tooltip = document.getElementById('docreader-selection-tooltip');
        if (tooltip) tooltip.classList.remove('visible');
        speakAdhocText(text, 'Selection');
    }

    function stopAudio() {
        const STATE = _getState();
        _clearWordSyncTimer();
        if (typeof speechSynthesis !== 'undefined') {
            try { speechSynthesis.cancel(); } catch (e) {}
        }
        if (STATE._currentAudio) {
            try {
                STATE._currentAudio.pause();
                STATE._currentAudio.currentTime = 0;
            } catch (e) {}
            STATE._currentAudio = null;
        }
        STATE.utterance = null;
        STATE._adhocQueue = null;
        STATE._adhocIndex = 0;
        STATE.activeWordIndex = -1;
        _notify('playstate', { isReading: false, isPaused: false });
    }

    window.DocReaderAudio = {
        getActiveQueueInfo,
        speakSentence,
        speakAdhocText,
        speakWithWebSpeech,
        speakWithHecosLocal,
        prefetchNextSentence,
        readSingleWord,
        readSelection,
        stopAudio
    };

})();
