/**
 * document_reader_panel.js
 * Controller script for Document Reader v1.3.2 configuration panel in Hecos Central Hub.
 */

let _docreaderSaveTimer = null;
let _docreaderVoices = [];
let _docreaderActiveSoulName = 'Current Active Voice';
let _docreaderActiveSoulId = 'urania_9800_gp';
let _docreaderTestAudio = null;

function docreaderInit() {
    docreaderLoadPresets();
    docreaderPopulateVoices();
    docreaderLoadConfig();

    if ('speechSynthesis' in window) {
        window.speechSynthesis.onvoiceschanged = () => {
            docreaderPopulateVoices();
        };
    }
}

function docreaderUpdateVoiceSourceLabel() {
    const hecosLabel = document.getElementById('docreader-opt-voice-hecos-label');
    const presetSelect = document.getElementById('docreader-opt-hecos-preset');
    if (!hecosLabel || !presetSelect) return;

    const selectedVal = presetSelect.value;
    let labelText = _docreaderActiveSoulName || 'Current Active Voice';

    if (selectedVal !== 'current') {
        const selectedOpt = presetSelect.options[presetSelect.selectedIndex];
        if (selectedOpt) {
            labelText = selectedOpt.textContent.split('(')[0].trim();
        }
    }

    hecosLabel.textContent = `✨ Hecos Local Neural TTS (${labelText})`;
}

function docreaderOnPresetChange() {
    docreaderUpdateVoiceSourceLabel();
    docreaderSaveConfig();
}

async function docreaderLoadPresets() {
    const select = document.getElementById('docreader-opt-hecos-preset');
    if (!select) return;

    try {
        const [soulsRes, cfgRes] = await Promise.all([
            fetch('/api/souls', { cache: 'no-store' }).catch(() => null),
            fetch('/hecos/config', { cache: 'no-store' }).catch(() => null)
        ]);

        let souls = [];
        if (soulsRes && soulsRes.ok) {
            const soulsData = await soulsRes.json();
            if (soulsData.ok && Array.isArray(soulsData.souls)) {
                souls = soulsData.souls;
            }
        }

        if (cfgRes && cfgRes.ok) {
            const cfgData = await cfgRes.json();
            if (cfgData.ai && cfgData.ai.active_global_preset) {
                _docreaderActiveSoulId = cfgData.ai.active_global_preset;
            }
        }

        if (souls.length === 0) {
            try {
                const pRes = await fetch('/hecos/api/plugins/document_reader/presets');
                if (pRes.ok) {
                    const pData = await pRes.json();
                    if (pData.ok && Array.isArray(pData.presets)) {
                        _docreaderActiveSoulId = pData.active_preset_id || _docreaderActiveSoulId;
                        _docreaderActiveSoulName = pData.active_preset_name || _docreaderActiveSoulName;
                        pData.presets.forEach(p => {
                            souls.push({
                                meta: { id: p.id, name: p.name },
                                voice: { tts_engine: p.engine, tts_voice: p.voice }
                            });
                        });
                    }
                }
            } catch (e) {}
        }

        if (souls.length > 0) {
            const matchedActive = souls.find(s => s.meta && s.meta.id === _docreaderActiveSoulId);
            if (matchedActive && matchedActive.meta && matchedActive.meta.name) {
                _docreaderActiveSoulName = matchedActive.meta.name;
            }

            const currentSelected = select.value;
            select.innerHTML = '';

            const currOpt = document.createElement('option');
            currOpt.value = 'current';
            currOpt.textContent = `✨ Use Current Hecos Voice (Local) [${_docreaderActiveSoulName}]`;
            select.appendChild(currOpt);

            souls.sort((a, b) => (a.meta?.name || '').localeCompare(b.meta?.name || ''));

            souls.forEach(s => {
                const opt = document.createElement('option');
                opt.value = s.meta.id;
                const eng = s.voice?.tts_engine ? s.voice.tts_engine.toUpperCase() : 'LOCAL';
                const v = s.voice?.tts_voice ? ` · ${s.voice.tts_voice}` : '';
                opt.textContent = `${s.meta.name} (${eng}${v})`;
                select.appendChild(opt);
            });

            if (currentSelected) {
                select.value = currentSelected;
            }
        }

        docreaderUpdateVoiceSourceLabel();
    } catch (e) {
        console.warn('[DocReader] Failed to load presets:', e);
        docreaderUpdateVoiceSourceLabel();
    }
}

function docreaderPopulateVoices() {
    if (!('speechSynthesis' in window)) return;
    _docreaderVoices = window.speechSynthesis.getVoices() || [];

    const select = document.getElementById('docreader-opt-voice');
    if (!select) return;

    const currentVal = select.value;
    select.innerHTML = '<option value="">-- Default System Voice --</option>';

    const sorted = [..._docreaderVoices].sort((a, b) => {
        const aIsIt = a.lang.toLowerCase().startsWith('it');
        const bIsIt = b.lang.toLowerCase().startsWith('it');
        if (aIsIt && !bIsIt) return -1;
        if (!aIsIt && bIsIt) return 1;
        return a.name.localeCompare(b.name);
    });

    sorted.forEach(v => {
        const opt = document.createElement('option');
        opt.value = v.name;
        opt.textContent = `${v.name} (${v.lang})${v.default ? ' [Default]' : ''}`;
        select.appendChild(opt);
    });

    if (currentVal) select.value = currentVal;
}

function docreaderOnVoiceSourceChange() {
    const srcEl = document.getElementById('docreader-opt-voice-source');
    const hecosField = document.getElementById('docreader-hecos-preset-field');
    const browserField = document.getElementById('docreader-browser-voice-field');

    const source = srcEl ? srcEl.value : 'hecos';
    if (source === 'hecos') {
        if (hecosField) hecosField.style.display = 'block';
        if (browserField) browserField.style.display = 'none';
    } else {
        if (hecosField) hecosField.style.display = 'none';
        if (browserField) browserField.style.display = 'block';
    }

    docreaderUpdateVoiceSourceLabel();
    docreaderSaveConfig();
}

function _updateHotkeyBadge(hkStatus) {
    const badge = document.getElementById('docreader-hotkey-status-badge');
    if (!badge || !hkStatus) return;
    if (!hkStatus.enabled) {
        badge.textContent = 'Disabled';
        badge.style.background = 'rgba(148,163,184,0.16)';
        badge.style.color = '#94a3b8';
    } else if (hkStatus.registered_read) {
        badge.textContent = `Active (${(hkStatus.read_combo || 'ctrl+alt+space').toUpperCase()})`;
        badge.style.background = 'rgba(16,185,129,0.15)';
        badge.style.color = '#6ee7b7';
    } else if (hkStatus.last_error) {
        badge.textContent = 'Conflict / Unavailable';
        badge.title = hkStatus.last_error;
        badge.style.background = 'rgba(239,68,68,0.16)';
        badge.style.color = '#fca5a5';
    }
}

async function docreaderLoadConfig() {
    try {
        const res = await fetch('/hecos/api/plugins/document_reader/config');
        if (!res.ok) return;
        const cfg = await res.json();

        const srcEl = document.getElementById('docreader-opt-voice-source');
        if (srcEl && cfg.voice_source) srcEl.value = cfg.voice_source;

        const presetEl = document.getElementById('docreader-opt-hecos-preset');
        if (presetEl && cfg.hecos_preset) presetEl.value = cfg.hecos_preset;

        const voiceEl = document.getElementById('docreader-opt-voice');
        if (voiceEl && cfg.default_voice) voiceEl.value = cfg.default_voice;

        const rateEl = document.getElementById('docreader-opt-rate');
        const rateValEl = document.getElementById('docreader-val-rate');
        if (rateEl) {
            rateEl.value = cfg.default_rate || 1.0;
            if (rateValEl) rateValEl.textContent = parseFloat(rateEl.value).toFixed(2) + '×';
        }

        const pitchEl = document.getElementById('docreader-opt-pitch');
        const pitchValEl = document.getElementById('docreader-val-pitch');
        if (pitchEl) {
            pitchEl.value = cfg.default_pitch || 1.0;
            if (pitchValEl) pitchValEl.textContent = parseFloat(pitchEl.value).toFixed(2);
        }

        const volEl = document.getElementById('docreader-opt-volume');
        const volValEl = document.getElementById('docreader-val-volume');
        if (volEl) {
            volEl.value = cfg.default_volume !== undefined ? cfg.default_volume : 1.0;
            if (volValEl) volValEl.textContent = Math.round(parseFloat(volEl.value) * 100) + '%';
        }

        const colEl = document.getElementById('docreader-opt-color');
        const colHexEl = document.getElementById('docreader-opt-color-hex');
        if (colEl && cfg.highlight_color) {
            colEl.value = cfg.highlight_color;
            if (colHexEl) colHexEl.value = cfg.highlight_color;
        }

        const wordEl = document.getElementById('docreader-opt-word-highlight');
        if (wordEl) wordEl.checked = cfg.word_highlight !== false;

        const cbModeEl = document.getElementById('docreader-opt-codeblock-mode');
        if (cbModeEl && cfg.code_block_mode) cbModeEl.value = cfg.code_block_mode;

        const hkEnEl = document.getElementById('docreader-opt-global-hotkey');
        if (hkEnEl) hkEnEl.checked = cfg.global_hotkey_enabled !== false;

        const hkReadEl = document.getElementById('docreader-opt-hk-read');
        if (hkReadEl && cfg.hotkey_read_selection) hkReadEl.value = cfg.hotkey_read_selection;

        const hkStopEl = document.getElementById('docreader-opt-hk-stop');
        if (hkStopEl && cfg.hotkey_stop) hkStopEl.value = cfg.hotkey_stop;

        if (cfg.hotkey_status) _updateHotkeyBadge(cfg.hotkey_status);

        docreaderOnVoiceSourceChange();
        docreaderUpdateVoiceSourceLabel();
    } catch (e) {
        console.warn('[DocReader] Failed to load config:', e);
    }
}

function docreaderDebounceSave() {
    clearTimeout(_docreaderSaveTimer);
    _docreaderSaveTimer = setTimeout(docreaderSaveConfig, 400);
}

async function docreaderSaveConfig() {
    const srcEl = document.getElementById('docreader-opt-voice-source');
    const presetEl = document.getElementById('docreader-opt-hecos-preset');
    const voiceEl = document.getElementById('docreader-opt-voice');
    const rateEl = document.getElementById('docreader-opt-rate');
    const pitchEl = document.getElementById('docreader-opt-pitch');
    const volEl = document.getElementById('docreader-opt-volume');
    const colEl = document.getElementById('docreader-opt-color');
    const wordEl = document.getElementById('docreader-opt-word-highlight');
    const cbModeEl = document.getElementById('docreader-opt-codeblock-mode');
    const hkEnEl = document.getElementById('docreader-opt-global-hotkey');
    const hkReadEl = document.getElementById('docreader-opt-hk-read');
    const hkStopEl = document.getElementById('docreader-opt-hk-stop');

    const payload = {
        enabled: true,
        voice_source: srcEl ? srcEl.value : 'hecos',
        hecos_preset: presetEl ? presetEl.value : 'current',
        default_voice: voiceEl ? voiceEl.value : '',
        default_rate: rateEl ? parseFloat(rateEl.value) : 1.0,
        default_pitch: pitchEl ? parseFloat(pitchEl.value) : 1.0,
        default_volume: volEl ? parseFloat(volEl.value) : 1.0,
        highlight_color: colEl ? colEl.value : '#a78bfa',
        word_highlight: wordEl ? wordEl.checked : true,
        code_block_mode: cbModeEl ? cbModeEl.value : 'announce',
        global_hotkey_enabled: hkEnEl ? hkEnEl.checked : true,
        hotkey_read_selection: hkReadEl ? hkReadEl.value.trim().toLowerCase() : 'ctrl+alt+space',
        hotkey_stop: hkStopEl ? hkStopEl.value.trim().toLowerCase() : 'ctrl+alt+s'
    };

    try {
        const res = await fetch('/hecos/api/plugins/document_reader/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (res.ok) {
            const data = await res.json().catch(() => ({}));
            if (data.config && data.config.hotkey_status) {
                _updateHotkeyBadge(data.config.hotkey_status);
            }
            const statusEl = document.getElementById('docreader-save-status');
            if (statusEl) {
                statusEl.style.display = 'inline-flex';
                clearTimeout(statusEl._hideTimer);
                statusEl._hideTimer = setTimeout(() => {
                    statusEl.style.display = 'none';
                }, 2500);
            }
        }
    } catch (e) {
        console.error('[DocReader] Save error:', e);
    }
}

async function docreaderTestVoice() {
    const srcEl = document.getElementById('docreader-opt-voice-source');
    const presetEl = document.getElementById('docreader-opt-hecos-preset');
    const voiceEl = document.getElementById('docreader-opt-voice');
    const rateEl = document.getElementById('docreader-opt-rate');
    const pitchEl = document.getElementById('docreader-opt-pitch');
    const volEl = document.getElementById('docreader-opt-volume');
    const btn = document.getElementById('docreader-test-btn');

    const source = srcEl ? srcEl.value : 'hecos';
    const rate = rateEl ? parseFloat(rateEl.value) : 1.0;
    const pitch = pitchEl ? parseFloat(pitchEl.value) : 1.0;
    const volume = volEl ? parseFloat(volEl.value) : 1.0;
    const sampleText = 'This is a voice reading test with Hecos Document Reader version one point three point two.';

    if (_docreaderTestAudio) {
        try {
            _docreaderTestAudio.pause();
            _docreaderTestAudio.currentTime = 0;
        } catch (e) {}
        _docreaderTestAudio = null;
    }
    if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
    }

    if (source === 'hecos') {
        const presetId = presetEl ? presetEl.value : 'current';
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Generating...';
        }

        try {
            const res = await fetch('/hecos/api/plugins/document_reader/tts', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    text: sampleText,
                    preset_id: presetId,
                    rate: rate
                })
            });

            if (!res.ok) throw new Error('HTTP ' + res.status);
            const data = await res.json();
            if (!data.ok || !data.audio_url) throw new Error(data.error || 'Empty audio');

            const audio = new Audio(data.audio_url);
            audio.playbackRate = rate;
            audio.volume = volume;
            _docreaderTestAudio = audio;

            if (btn) btn.innerHTML = '<i class="fas fa-volume-up"></i> Playing...';

            const resetBtn = () => {
                _docreaderTestAudio = null;
                if (btn) {
                    btn.disabled = false;
                    btn.innerHTML = '<i class="fas fa-play"></i> Test Voice';
                }
            };
            audio.onended = resetBtn;
            audio.onerror = resetBtn;
            await audio.play();
        } catch (err) {
            console.error('[DocReader] Test voice error:', err);
            alert('Voice test failed: ' + err.message);
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = '<i class="fas fa-play"></i> Test Voice';
            }
        }
    } else {
        if (!('speechSynthesis' in window)) {
            alert('Your browser does not support Web Speech API synthesis.');
            return;
        }
        const voiceName = voiceEl ? voiceEl.value : '';
        const u = new SpeechSynthesisUtterance(sampleText);
        u.rate = rate;
        u.pitch = pitch;
        u.volume = volume;
        if (voiceName) {
            const matched = _docreaderVoices.find(v => v.name === voiceName);
            if (matched) u.voice = matched;
        }
        window.speechSynthesis.speak(u);
    }
}

document.addEventListener('click', (e) => {
    const tabBtn = e.target.closest('[onclick*="document_reader"]');
    if (tabBtn) setTimeout(docreaderInit, 120);
});

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', docreaderInit);
} else {
    docreaderInit();
}

async function _ensureDocReaderLoaded() {
    if (window.DocReader && typeof window.DocReader.open === 'function') return true;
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

async function docreaderLaunchMiniPlayer() {
    await _ensureDocReaderLoaded();
    if (window.DocReader && typeof window.DocReader.openMiniPlayer === 'function') {
        window.DocReader.openMiniPlayer();
    }
}

window.docReaderOpenFilePicker = async function(options) {
    const opts = options || {};
    const ready = await _ensureDocReaderLoaded();
    if (!opts.browseDirectly && ready && window.DocReader) {
        if (typeof window.DocReader.restoreOrShowFull === 'function') {
            await window.DocReader.restoreOrShowFull();
        } else if (typeof window.DocReader.showHome === 'function') {
            await window.DocReader.showHome();
        }
        return;
    }
    if (ready && window.DocReader && typeof window.DocReader.browseFiles === 'function') {
        window.DocReader.browseFiles(opts.initialPath);
    }
};
