// ── Create Flow with AI (NLP Modal) ───────────────────────────────
const _NLP_EXAMPLES = {
  cron: {
    name: '🌅 Morning Briefing',
    text: "Every morning at 7 check the weather; if it's cold notify me with voice and toast to wear a coat, otherwise wish me a great day.",
  },
  ram: {
    name: '📊 High RAM Alert',
    text: 'When RAM exceeds 85%, send a warning to toast, chat, and OS tray saying memory is high and suggest closing heavy apps.',
  },
  event: {
    name: '📡 Vision Event Reaction',
    text: 'When a vision.object.detected event arrives with label "dog", announce via Companion on toast and chat that a dog was detected.',
  },
  ask: {
    name: '🎤 Ask User Confirmation',
    text: 'Ask the user via input (chat, execution log, and OS tray) whether to start focus mode; if they reply "yes" confirm with a message, otherwise cancel.',
  },
};

let _nlpPresetsLoaded = false;

async function _loadNlpPresets() {
  if (_nlpPresetsLoaded) return;
  const sel = document.getElementById('nlp-preset-select');
  if (!sel) return;
  try {
    const res = await fetch('/api/flows/presets', { credentials: 'same-origin' });
    const d = await res.json();
    if (!d.ok || !Array.isArray(d.presets)) return;
    d.presets.forEach(p => {
      const opt = document.createElement('option');
      opt.value = p.id || p.name || '';
      opt.textContent = p.label || p.name || p.id || 'Preset';
      sel.appendChild(opt);
    });
    _nlpPresetsLoaded = true;
  } catch (_) {}
}

window.nlpFillExample = function(key) {
  const ex = _NLP_EXAMPLES[key];
  if (!ex) return;
  const na = document.getElementById('nlp-name-input');
  const ta = document.getElementById('nlp-textarea');
  if (na) na.value = ex.name;
  if (ta) { ta.value = ex.text; ta.focus(); }
};

function _nlpClearResults() {
  const card = document.getElementById('nlp-summary-card');
  const err = document.getElementById('nlp-error-card');
  const prevWrap = document.getElementById('nlp-yaml-preview-wrap');
  const prev = document.getElementById('nlp-yaml-preview');
  const btnSave = document.getElementById('btn-save-compiled');
  if (card) { card.className = ''; card.textContent = ''; }
  if (err) { err.className = ''; err.textContent = ''; }
  if (prevWrap) { prevWrap.classList.remove('show'); prevWrap.open = false; }
  if (prev) prev.textContent = '';
  if (btnSave) btnSave.style.display = 'none';
}

function openNlpModal() {
  compiledYaml = null;
  const nInput = document.getElementById('nlp-name-input');
  const tArea = document.getElementById('nlp-textarea');
  const prog = document.getElementById('nlp-compile-progress');
  const btnCompile = document.getElementById('btn-compile');
  if (nInput) nInput.value = '';
  if (tArea) tArea.value = '';
  if (prog) prog.className = '';
  if (btnCompile) {
    btnCompile.disabled = false;
    btnCompile.innerHTML = '<i class="fas fa-wand-magic-sparkles"></i> Compile';
  }
  _nlpClearResults();
  _loadNlpPresets();
  const modal = document.getElementById('nlp-modal-bg');
  if (modal) modal.classList.add('open');
  if (tArea) setTimeout(() => tArea.focus(), 60);
}

function closeNlpModal() {
  const modal = document.getElementById('nlp-modal-bg');
  if (modal) modal.classList.remove('open');
  if (typeof isRecording !== 'undefined' && isRecording) stopVoiceInput();
}

async function compileFlow() {
  const ta = document.getElementById('nlp-textarea');
  const na = document.getElementById('nlp-name-input');
  const ps = document.getElementById('nlp-preset-select');
  const prog = document.getElementById('nlp-compile-progress');
  const card = document.getElementById('nlp-summary-card');
  const errBox = document.getElementById('nlp-error-card');
  const prevWrap = document.getElementById('nlp-yaml-preview-wrap');
  const prev = document.getElementById('nlp-yaml-preview');
  const saveBtn = document.getElementById('btn-save-compiled');
  const compileBtn = document.getElementById('btn-compile');
  if (!ta) return;

  const desc = ta.value.trim();
  const name = na ? na.value.trim() : '';
  const presetId = ps ? ps.value : '';
  if (!desc) {
    if (errBox) {
      errBox.textContent = 'Please describe the flow you want to create.';
      errBox.className = 'show';
    }
    ta.focus();
    return;
  }

  _nlpClearResults();
  compiledYaml = null;
  if (prog) prog.className = 'show';
  if (compileBtn) {
    compileBtn.disabled = true;
    compileBtn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> Compiling…';
  }

  try {
    const res = await fetch('/api/flows/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        description: desc,
        flow_name: name || undefined,
        preset_id: presetId || undefined,
      }),
    });
    const d = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    if (!res.ok || !d.ok) throw new Error(d.error || `HTTP ${res.status}`);

    compiledYaml = d.yaml;
    if (card) {
      card.textContent = d.summary || 'Flow compiled successfully.';
      card.className = 'show';
    }
    if (prev && prevWrap) {
      prev.textContent = d.yaml || '';
      prevWrap.classList.add('show');
    }
    if (saveBtn) saveBtn.style.display = 'inline-flex';
    if (typeof toast === 'function') toast('ok', 'Flow compiled successfully!');
  } catch (e) {
    if (errBox) {
      errBox.textContent = 'Compilation failed: ' + e.message;
      errBox.className = 'show';
    }
    if (typeof toast === 'function') toast('error', 'Compilation failed: ' + e.message);
  } finally {
    if (prog) prog.className = '';
    if (compileBtn) {
      compileBtn.disabled = false;
      compileBtn.innerHTML = '<i class="fas fa-wand-magic-sparkles"></i> Compile';
    }
  }
}

async function saveCompiledFlow() {
  if (!compiledYaml) return;
  const saveBtn = document.getElementById('btn-save-compiled');
  const errBox = document.getElementById('nlp-error-card');
  if (saveBtn) saveBtn.disabled = true;
  try {
    const res = await fetch('/api/flows/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ yaml: compiledYaml }),
    });
    const d = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    if (!res.ok || !d.ok) throw new Error((d.errors || [d.error || `HTTP ${res.status}`]).join('; '));
    closeNlpModal();
    if (typeof toast === 'function') toast('ok', 'Flow saved!');
    if (typeof loadFlowsList === 'function') await loadFlowsList();
    if (typeof selectFlow === 'function') selectFlow(d.flow_id, { trackOpen: false });
  } catch (e) {
    if (errBox) {
      errBox.textContent = 'Save failed: ' + e.message;
      errBox.className = 'show';
    }
    if (typeof toast === 'function') toast('error', 'Save failed: ' + e.message);
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

// ── Voice input (uses Hecos real STT route /api/audio/transcribe) ─
function toggleVoiceInput() {
  isRecording ? stopVoiceInput() : startVoiceInput();
}

async function startVoiceInput() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    if (typeof toast === 'function') toast('error', 'Microphone not available in this browser.');
    return;
  }
  const btn = document.getElementById('nlp-voice-btn');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    if (typeof toast === 'function') toast('error', 'Microphone access denied: ' + err.message);
    return;
  }

  if (btn) {
    btn.classList.add('recording');
    btn.innerHTML = '<i class="fas fa-stop-circle"></i> Stop recording';
  }
  isRecording = true;

  const chunks = [];
  mediaRecorder = new MediaRecorder(stream);
  mediaRecorder.ondataavailable = e => { if (e.data && e.data.size > 0) chunks.push(e.data); };
  mediaRecorder.onstop = async () => {
    stream.getTracks().forEach(t => t.stop());
    const blob = new Blob(chunks, { type: mediaRecorder.mimeType || 'audio/webm' });
    if (blob.size < 200) return;
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> Transcribing…';
    }
    try {
      const fd = new FormData();
      fd.append('audio_file', blob, 'flow_prompt.webm');
      const res = await fetch('/api/audio/transcribe', {
        method: 'POST',
        credentials: 'same-origin',
        body: fd,
      });
      const d = await res.json();
      const ta = document.getElementById('nlp-textarea');
      if (d && d.ok && d.text && ta) {
        const prev = ta.value.trim();
        ta.value = prev ? `${prev} ${String(d.text).trim()}` : String(d.text).trim();
        ta.focus();
      } else {
        throw new Error((d && d.error) || 'Empty transcript');
      }
    } catch (e) {
      if (typeof toast === 'function') toast('info', 'Voice transcription unavailable — type your description instead.');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<i class="fas fa-microphone"></i> Speak your flow';
      }
    }
  };
  mediaRecorder.start();
}

function stopVoiceInput() {
  isRecording = false;
  if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
  const btn = document.getElementById('nlp-voice-btn');
  if (btn) {
    btn.classList.remove('recording');
    btn.innerHTML = '<i class="fas fa-microphone"></i> Speak your flow';
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const ta = document.getElementById('nlp-textarea');
  if (ta) {
    ta.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        compileFlow();
      }
    });
  }
});
