/**
 * Hecos Document Reader — Presets, Voices, Speed & Plugin Config Sync
 */

(function() {
    'use strict';

    const H = (window._DocReaderUIHelpers = window._DocReaderUIHelpers || {});

    async function loadHecosPresets() {
        const STATE = H.getState();
        try {
            const res = await fetch('/hecos/api/plugins/document_reader/presets', { cache: 'no-store' });
            if (res.ok) {
                const data = await res.json();
                if (data.ok) {
                    if (Array.isArray(data.presets)) STATE.availablePresets = data.presets;
                    STATE.activePresetName = data.active_preset_name || 'Active GP';
                    STATE.systemActiveEngine = data.active_engine || 'kokoro';
                    STATE.audioPresetsMap = data.audio_presets || {};
                    STATE.audioVoicesMap = data.voices || {};

                    populatePresetSelect();
                    populateEngineSelect();
                    populateVoiceAndPresetSelect();
                    if (window.DocReaderState) window.DocReaderState.notifySubscribers('presets', data);
                    return;
                }
            }
        } catch (e) {
            console.warn('[DocReader] Presets API load failed, falling back:', e);
        }

        try {
            const soulsRes = await fetch('/api/souls', { cache: 'no-store' });
            if (soulsRes && soulsRes.ok) {
                const soulsData = await soulsRes.json();
                if (soulsData.ok && Array.isArray(soulsData.souls)) {
                    STATE.availablePresets = soulsData.souls.map(s => ({
                        id: s.meta.id,
                        name: s.meta.name,
                        engine: s.voice?.tts_engine ? s.voice.tts_engine.toUpperCase() : 'LOCAL',
                        voice: s.voice?.tts_voice || ''
                    }));
                    populatePresetSelect();
                    populateEngineSelect();
                    populateVoiceAndPresetSelect();
                }
            }
        } catch (err) {}
    }

    function populatePresetSelect(targetEl) {
        const STATE = H.getState();
        const pSelect = targetEl || document.getElementById('docreader-preset-select');
        if (!pSelect) return;
        pSelect.innerHTML = '';

        const currOpt = document.createElement('option');
        currOpt.value = 'current';
        currOpt.textContent = `✨ Active GP (${STATE.activePresetName || 'Hecos'})`;
        pSelect.appendChild(currOpt);

        if (Array.isArray(STATE.availablePresets)) {
            STATE.availablePresets.forEach(p => {
                const opt = document.createElement('option');
                opt.value = p.id;
                opt.textContent = `${p.name} (${p.engine}${p.voice ? ' · ' + p.voice : ''})`;
                pSelect.appendChild(opt);
            });
        }

        if (STATE.hecosPresetId) pSelect.value = STATE.hecosPresetId;
    }

    function populateEngineSelect(targetEl) {
        const STATE = H.getState();
        const eSelect = targetEl || document.getElementById('docreader-engine-select');
        if (!eSelect) return;
        if (STATE.audioEngine) eSelect.value = STATE.audioEngine;
    }

    function _appendVoicesOptgroup(vSelect, label, voicesObj) {
        const keys = Object.keys(voicesObj || {});
        if (!keys.length) return;
        const grp = document.createElement('optgroup');
        grp.label = label;
        keys.forEach(id => {
            const opt = document.createElement('option');
            opt.value = 'voice:' + id;
            opt.textContent = voicesObj[id] || id;
            grp.appendChild(opt);
        });
        vSelect.appendChild(grp);
    }

    function populateVoiceAndPresetSelect(targetEl) {
        const STATE = H.getState();
        const vSelect = targetEl || document.getElementById('docreader-voice-select');
        if (!vSelect) return;
        vSelect.innerHTML = '';

        const engine = STATE.audioEngine || 'auto';

        if (engine === 'browser') {
            const group = document.createElement('optgroup');
            group.label = 'Browser Voices (Web Speech)';
            const voices = (typeof speechSynthesis !== 'undefined') ? speechSynthesis.getVoices() : [];
            if (voices && voices.length > 0) {
                const priority = ['it', 'en', 'es', 'fr', 'de', 'pt'];
                const sorted = [...voices].sort((a, b) => {
                    const aLang = a.lang.split('-')[0].toLowerCase();
                    const bLang = b.lang.split('-')[0].toLowerCase();
                    const aIdx = priority.indexOf(aLang);
                    const bIdx = priority.indexOf(bLang);
                    if (aIdx !== -1 && bIdx !== -1) return aIdx - bIdx;
                    if (aIdx !== -1) return -1;
                    if (bIdx !== -1) return 1;
                    return a.name.localeCompare(b.name);
                });
                sorted.forEach(v => {
                    const opt = document.createElement('option');
                    opt.value = 'browser:' + v.name;
                    opt.textContent = `${v.name} (${v.lang})`;
                    group.appendChild(opt);
                });
            } else {
                const opt = document.createElement('option');
                opt.value = 'browser:default';
                opt.textContent = 'Browser Default Voice';
                group.appendChild(opt);
            }
            vSelect.appendChild(group);
            if (STATE.selectedVoice) vSelect.value = 'browser:' + STATE.selectedVoice;
            return;
        }

        const defaultOpt = document.createElement('option');
        defaultOpt.value = 'default';
        defaultOpt.textContent = (engine === 'auto')
            ? `✨ Default Voice (Auto: ${STATE.systemActiveEngine || 'Kokoro'})`
            : `✨ Default Voice (${engine.toUpperCase()})`;
        vSelect.appendChild(defaultOpt);

        const presets = (STATE.audioPresetsMap && STATE.audioPresetsMap[engine]) || [];
        if (presets.length > 0) {
            const pGroup = document.createElement('optgroup');
            pGroup.label = `${engine.toUpperCase()} Audio Presets`;
            presets.forEach(pName => {
                const opt = document.createElement('option');
                opt.value = 'preset:' + pName;
                opt.textContent = `🎙️ ${pName}`;
                pGroup.appendChild(opt);
            });
            vSelect.appendChild(pGroup);
        }

        const voicesObj = (STATE.audioVoicesMap && STATE.audioVoicesMap[engine]) || {};
        const voiceKeys = Object.keys(voicesObj);
        if (voiceKeys.length > 0) {
            const vGroup = document.createElement('optgroup');
            vGroup.label = `${engine.toUpperCase()} Voices & Clones`;
            voiceKeys.forEach(vId => {
                const opt = document.createElement('option');
                opt.value = 'voice:' + vId;
                const vLabel = voicesObj[vId] || vId;
                opt.textContent = (vLabel.startsWith('🎭') || vLabel.startsWith('✨')) ? vLabel : `🗣️ ${vLabel}`;
                vGroup.appendChild(opt);
            });
            vSelect.appendChild(vGroup);
        }

        if (engine === 'auto') {
            const kPresets = (STATE.audioPresetsMap && STATE.audioPresetsMap.kokoro) || [];
            if (kPresets.length > 0) {
                const kpGroup = document.createElement('optgroup');
                kpGroup.label = 'Kokoro Audio Presets';
                kPresets.forEach(pName => {
                    const opt = document.createElement('option');
                    opt.value = 'preset:' + pName;
                    opt.textContent = `🎙️ ${pName}`;
                    kpGroup.appendChild(opt);
                });
                vSelect.appendChild(kpGroup);
            }

            _appendVoicesOptgroup(vSelect, 'Kokoro Voices', STATE.audioVoicesMap && STATE.audioVoicesMap.kokoro);
            _appendVoicesOptgroup(vSelect, 'Piper Voices', STATE.audioVoicesMap && STATE.audioVoicesMap.piper);
        }

        if (STATE.audioPreset) {
            vSelect.value = 'preset:' + STATE.audioPreset;
        } else if (STATE.audioVoice && STATE.audioVoice !== 'default') {
            vSelect.value = 'voice:' + STATE.audioVoice;
        } else {
            vSelect.value = 'default';
        }
    }

    async function loadConfig() {
        const STATE = H.getState();
        try {
            const res = await fetch('/hecos/api/plugins/document_reader/config');
            if (!res.ok) return;
            const cfg = await res.json();
            if (cfg.voice_source) STATE.voiceSource = cfg.voice_source;
            if (cfg.hecos_preset) STATE.hecosPresetId = cfg.hecos_preset;
            if (cfg.audio_engine) STATE.audioEngine = cfg.audio_engine;
            if (cfg.audio_preset !== undefined) STATE.audioPreset = cfg.audio_preset;
            if (cfg.audio_voice) STATE.audioVoice = cfg.audio_voice;
            if (cfg.default_voice) STATE.selectedVoice = cfg.default_voice;
            if (cfg.default_rate) STATE.rate = parseFloat(cfg.default_rate);
            if (cfg.default_pitch) STATE.pitch = parseFloat(cfg.default_pitch);
            if (cfg.default_volume !== undefined) STATE.volume = parseFloat(cfg.default_volume);
            if (cfg.code_block_mode) STATE.codeBlockMode = cfg.code_block_mode;
            if (cfg.code_file_mode) STATE.codeFileMode = cfg.code_file_mode;
            if (typeof cfg.clipboard_watch === 'boolean') STATE.clipboardWatch = cfg.clipboard_watch;
            if (cfg.hotkey_status) STATE.hotkeyStatus = cfg.hotkey_status;
            if (cfg.last_folder && window.DocReaderState && !localStorage.getItem('hecos_docreader_last_folder')) {
                window.DocReaderState.setLastFolder(cfg.last_folder);
            }
            if (cfg.highlight_color) {
                document.documentElement.style.setProperty('--docreader-highlight-color', cfg.highlight_color);
            }
            if (typeof cfg.word_highlight === 'boolean') STATE.wordHighlight = cfg.word_highlight;

            updateSpeedUI(STATE.rate);
            const volSlider = document.getElementById('docreader-volume');
            if (volSlider) volSlider.value = STATE.volume;

            syncVoiceUI();
            if (window.DocReaderState) window.DocReaderState.notifySubscribers('config', cfg);
        } catch (e) {
            console.warn('[DocReader] Failed to load config:', e);
        }
    }

    async function saveConfig() {
        const STATE = H.getState();
        try {
            await fetch('/hecos/api/plugins/document_reader/config', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    voice_source: STATE.voiceSource,
                    hecos_preset: STATE.hecosPresetId,
                    audio_engine: STATE.audioEngine,
                    audio_preset: STATE.audioPreset,
                    audio_voice: STATE.audioVoice,
                    default_voice: STATE.selectedVoice,
                    default_rate: STATE.rate,
                    default_pitch: STATE.pitch,
                    default_volume: STATE.volume,
                    code_block_mode: STATE.codeBlockMode,
                    code_file_mode: STATE.codeFileMode
                })
            });
            if (window.DocReaderState) window.DocReaderState.notifySubscribers('config_saved', STATE);
        } catch (e) {
            console.warn('[DocReader] Failed to save config:', e);
        }
    }

    function updateSpeedUI(val) {
        const speedSlider = document.getElementById('docreader-speed-slider');
        if (speedSlider) speedSlider.value = val;
        const speedBadge = document.getElementById('docreader-speed-badge');
        const helper = window.DocReaderState ? window.DocReaderState.formatSpeed : (v => v + '×');
        if (speedBadge) speedBadge.textContent = helper(val);
        if (window.DocReaderState) window.DocReaderState.notifySubscribers('speed', val);
    }

    function syncVoiceUI() {
        populateEngineSelect();
        populatePresetSelect();
        populateVoiceAndPresetSelect();
    }

    function populateVoices() {
        const STATE = H.getState();
        if (STATE.audioEngine === 'browser') {
            populateVoiceAndPresetSelect();
        }
    }

    H.loadHecosPresets = loadHecosPresets;
    H.populatePresetSelect = populatePresetSelect;
    H.populateEngineSelect = populateEngineSelect;
    H.populateVoiceAndPresetSelect = populateVoiceAndPresetSelect;
    H.loadConfig = loadConfig;
    H.saveConfig = saveConfig;
    H.updateSpeedUI = updateSpeedUI;
    H.syncVoiceUI = syncVoiceUI;
    H.populateVoices = populateVoices;
})();
