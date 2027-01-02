// ── SSE Log stream ────────────────────────────────────────────────
function startLogStream(runId, onDone) {
  if (sseSource) sseSource.close();
  const log1 = document.getElementById('log-output');
  const log2 = document.getElementById('canvas-log-output');
  if (log1) log1.innerHTML = '';
  if (log2) log2.innerHTML = '';
  const status = document.getElementById('log-status');
  if (status) status.textContent = `Run: ${runId}`;

  sseSource = new EventSource(`/api/flows/${currentFlowId}/log/stream?run_id=${runId}`);
  sseSource.onmessage = e => {
    const ev = JSON.parse(e.data);
    appendLog(ev);
    if (ev.type === 'stream_end') { 
      sseSource.close();
      if (status) status.textContent = 'Done';
      if (typeof onDone === 'function') onDone();
      fetch('/api/flows/list')
        .then(r => r.json())
        .then(d => {
          if (!d || !d.ok || !Array.isArray(d.flows) || typeof _allFlows === 'undefined' || !Array.isArray(_allFlows)) return;
          const byId = new Map(d.flows.map(x => [x.id, x]));
          _allFlows.forEach(item => {
            const fresh = byId.get(item.id);
            if (!fresh) return;
            item.run_count = fresh.run_count;
            item.open_count = fresh.open_count;
            item.last_run = fresh.last_run;
            item.last_opened = fresh.last_opened;
            if (typeof window.updateFlowTooltipById === 'function') {
              window.updateFlowTooltipById(item.id);
            }
          });
        })
        .catch(() => {});
    }
  };
  sseSource.onerror = () => { 
    if (status) status.textContent = 'Stream ended'; 
    sseSource.close();
    if (typeof onDone === 'function') onDone();
  };
}

function appendLog(ev) {
  const log1 = document.getElementById('log-output');
  const log2 = document.getElementById('canvas-log-output');
  if (log1) {
    const empty = log1.querySelector('.log-empty');
    if (empty) empty.remove();
  }
  if (log2) {
    const empty = log2.querySelector('.log-empty');
    if (empty) empty.remove();
  }

  let cls='info', icon='fa-circle', text='';
  const ts = ev.ts ? ev.ts.slice(11,19) : '';
  
  if (ev.type==='flow_start')    {
    const isDry = ev.run_mode === 'dry_run';
    cls='start'; icon=isDry?'fa-flask':'fa-play-circle';
    text=isDry ? `🧪 [TEST / DRY-RUN] Flow started: ${ev.flow_id} (side-effects simulated)` : `▶ Flow started: ${ev.flow_id}`;
    if (typeof resetNodeStates === 'function') resetNodeStates();
    if (typeof resetTimelineNodeStates === 'function') resetTimelineNodeStates();
    const _sc = (typeof currentFlowData !== 'undefined' && currentFlowData && Array.isArray(currentFlowData.pipeline)) ? currentFlowData.pipeline.length : undefined;
    if (typeof startTimelineRun === 'function') startTimelineRun(ev.flow_id, _sc);
  }
  else if (ev.type==='flow_done')    {
    const isDry = ev.run_mode === 'dry_run';
    cls='ok'; icon=isDry?'fa-flask':'fa-check-circle';
    text=isDry ? `🧪 [TEST / DRY-RUN] Simulation completed (no real changes made)` : `✅ Flow completed`;
    if (window.HecosFlowsBridge?._api?.finalizeRunStates) window.HecosFlowsBridge._api.finalizeRunStates();
    if (typeof finishTimelineRun === 'function') finishTimelineRun('done');
    if (typeof applyFlowOutcome === 'function') applyFlowOutcome(currentFlowId || ev.flow_id, 'done');
  }
  else if (ev.type==='flow_paused')  { cls='info';  icon='fa-pause-circle';  text=`⏸ Flow paused before: ${ev.step_id || 'next step'}`;
    if (typeof _updateLivePill === 'function') _updateLivePill('paused', 'Paused ⏸');
  }
  else if (ev.type==='flow_resumed') { cls='info';  icon='fa-play-circle';   text=`▶ Flow resumed at: ${ev.step_id || 'next step'}`;
    if (typeof _updateLivePill === 'function') _updateLivePill('running', 'Running…');
  }
  else if (ev.type==='flow_aborted') { cls='abort';  icon='fa-ban';           text=`⛔ Flow killed immediately`;
    if (typeof resetNodeStates === 'function') resetNodeStates();
    if (typeof finishTimelineRun === 'function') finishTimelineRun('error');
    if (typeof applyFlowOutcome === 'function') applyFlowOutcome(currentFlowId || ev.flow_id, 'aborted');
  }
  else if (ev.type==='flow_error')   { cls='error';  icon='fa-times-circle';  text=`❌ Flow error: ${ev.error}`;
    if (window.HecosFlowsBridge?._api?.finalizeRunStates) window.HecosFlowsBridge._api.finalizeRunStates();
    if (typeof window.openLogPanel === 'function') window.openLogPanel();
    if (typeof finishTimelineRun === 'function') finishTimelineRun('error');
    if (typeof applyFlowOutcome === 'function') applyFlowOutcome(currentFlowId || ev.flow_id, 'error');
  }
  else if (ev.type==='step_start')   {
    if (ev._subflow) {
      cls='info'; icon='fa-caret-right';
      text=`    ↳ [${ev._subflow_id}] ${(ev.step_id||'').trim()} (${ev.action})`;
    } else {
      cls='info'; icon='fa-cog'; text=`  → ${ev.step_id} (${ev.action})`;
      if (typeof setNodeState === 'function') setNodeState(ev.step_id, 'running', { action: ev.action, ts: ev.ts });
      if (typeof setTimelineNodeState === 'function') setTimelineNodeState(ev.step_id, 'running');
      if (typeof _tlUpdateHeaders === 'function') _tlUpdateHeaders({ currentStep: ev.step_id });
    }
  }
  else if (ev.type==='step_ok')      {
    if (ev._subflow) {
      cls='ok'; icon='fa-check';
      text=`    ↳ ✓ [${ev._subflow_id}] ${(ev.step_id||'').trim()}${ev.output ? ' → '+ev.output.slice(0,60) : ''}`.trim();
    } else {
      cls='ok'; icon='fa-check';
      text=`  ✓ ${ev.step_id}${ev.output?' → '+ev.output.slice(0,80):''}`.trim();
      if (typeof setNodeState === 'function') setNodeState(ev.step_id, 'done', { output: ev.output, action: ev.action, ts: ev.ts });
      if (typeof setTimelineNodeState === 'function') setTimelineNodeState(ev.step_id, 'done');
    }
  }
  else if (ev.type==='step_error')   {
    if (typeof window.openLogPanel === 'function') window.openLogPanel();
    if (ev._subflow) {
      cls='error'; icon='fa-exclamation';
      text=`    ↳ ✗ [${ev._subflow_id}] ${(ev.step_id||'').trim()}: ${ev.error}`;
    } else {
      cls='error'; icon='fa-exclamation';
      text=`  ✗ ${ev.step_id}: ${ev.error}`;
      if (typeof setNodeState === 'function') setNodeState(ev.step_id, 'error', { error: ev.error, action: ev.action, ts: ev.ts });
      if (typeof setTimelineNodeState === 'function') setTimelineNodeState(ev.step_id, 'error');
    }
  }
  else if (ev.type==='subflow_start') {
    const fname = ev._subflow_name || ev.flow_id || ev._subflow_id || 'Unknown Flow';
    const rid = ev._sub_run_id || ev.run_id || 'unknown_run';
    
    const banner = document.createElement('div');
    banner.className = 'log-subflow-banner';
    banner.innerHTML = `
      <div class="banner-top"><i class="fas fa-bolt"></i> SUB-FLOW STARTED: <strong>${fname}</strong></div>
      <div class="banner-bot">Run ID: ${rid}</div>
    `;
    
    if (log1) { log1.appendChild(banner.cloneNode(true)); log1.scrollTop = log1.scrollHeight; }
    if (log2) { log2.appendChild(banner.cloneNode(true)); log2.scrollTop = log2.scrollHeight; }
    
    return;
  }
  else if (ev.type==='audio_start')  { cls='info';   icon='fa-volume-up';     text=`  🔊 ${ev.step_id} playing audio...`;
    if (typeof setNodeAudioState === 'function') setNodeAudioState(ev.step_id, true);
  }
  else if (ev.type==='audio_stop')   { cls='info';   icon='fa-volume-mute';   text=`  🔇 ${ev.step_id} finished audio`;
    if (typeof setNodeAudioState === 'function') setNodeAudioState(ev.step_id, false);
  }
  else if (ev.type==='connected')    { cls='info';   icon='fa-link';          text=`Connected to run ${ev.run_id}`; }
  else if (ev.type==='toast')        {
    if (typeof window.toast === 'function') window.toast(ev.level || 'info', ev.message);
    return;
  }
  else if (ev.type==='step_warning') {
    cls='warn'; icon='fa-triangle-exclamation';
    text=`  ⚠ ${ev.step_id ? ev.step_id + ': ' : ''}${ev.message || ev.reason || 'Warning'}`;
  }
  else if (ev.type==='step_skipped' || ev.type==='step_skip') { cls='info'; icon='fa-forward'; text=`  ↷ ${ev.step_id} ${ev.type==='step_skip' ? 'bypassed' : 'skipped'}`;
    if (typeof setNodeState === 'function') setNodeState(ev.step_id, 'skipped', { action: ev.action, ts: ev.ts });
    if (typeof setTimelineNodeState === 'function') setTimelineNodeState(ev.step_id, 'skipped');
  }
  else if (ev.type==='step_waiting_input') {
    const _escapeHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const channels = Array.isArray(ev.channels) && ev.channels.length
      ? ev.channels.map(c => String(c).toLowerCase())
      : ['webui_chat', 'execution_log'];

    const buildPromptCard = (opts = {}) => {
      const card = document.createElement('div');
      card.className = 'log-line log-input-prompt' + (opts.extraClass ? ` ${opts.extraClass}` : '');

      const header = document.createElement('div');
      header.className = 'log-input-prompt-header';
      const label = opts.label || 'Waiting for input:';
      header.innerHTML = `<span class="ts">${_escapeHtml(ts)}</span><span class="evt"><i class="fas fa-microphone"></i> <strong>${_escapeHtml(label)}</strong> ${_escapeHtml(ev.prompt || 'Enter response')}</span>`;

      const row = document.createElement('div');
      row.className = 'log-input-prompt-row';

      const inputField = document.createElement('input');
      inputField.type = 'text';
      inputField.className = 'log-input-prompt-field';
      inputField.name = `hecos_flow_reply_${String(ev.run_id || 'x')}_${Math.random().toString(36).slice(2, 7)}`;
      inputField.placeholder = ev.intercept_mode === 'explicit'
        ? 'Type your answer (sent directly to this flow)…'
        : 'Type your answer and press Enter…';
      // Block Chrome / Edge / Firefox / password-manager username ("admin") autofill
      inputField.setAttribute('autocomplete', 'one-time-code');
      inputField.setAttribute('autocorrect', 'off');
      inputField.setAttribute('autocapitalize', 'off');
      inputField.setAttribute('spellcheck', 'false');
      inputField.setAttribute('data-lpignore', 'true');
      inputField.setAttribute('data-1p-ignore', 'true');
      inputField.setAttribute('data-bwignore', 'true');
      inputField.setAttribute('data-form-type', 'other');
      inputField.setAttribute('role', 'textbox');
      inputField.setAttribute('aria-autocomplete', 'none');
      inputField.readOnly = true;
      const _unlockInput = () => { inputField.readOnly = false; };
      inputField.addEventListener('pointerdown', _unlockInput, { once: true });
      inputField.addEventListener('mousedown', _unlockInput, { once: true });
      inputField.addEventListener('touchstart', _unlockInput, { once: true, passive: true });
      inputField.addEventListener('focus', () => {
        setTimeout(() => { inputField.readOnly = false; }, 30);
      }, { once: true });
      // Also unlock automatically shortly after insertion so keyboard typing works immediately
      setTimeout(() => { inputField.readOnly = false; }, 220);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'log-input-prompt-send';
      btn.innerHTML = '<i class="fas fa-paper-plane"></i> Send';

      const statusEl = document.createElement('div');
      statusEl.className = 'log-input-prompt-status';

      const submit = async () => {
        const text = inputField.value.trim();
        if (!text) {
          statusEl.textContent = 'Enter a value before sending.';
          statusEl.className = 'log-input-prompt-status is-error';
          inputField.focus();
          return;
        }
        btn.disabled = true;
        inputField.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Sending…';
        statusEl.textContent = '';
        statusEl.className = 'log-input-prompt-status';

        try {
          const r = await fetch(`/api/flows/run/${encodeURIComponent(ev.run_id)}/input`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ text }),
          });
          const d = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
          if (!r.ok || !d.ok) {
            const errMsg = d.error || `HTTP ${r.status}`;
            statusEl.textContent = `Error: ${errMsg}`;
            statusEl.className = 'log-input-prompt-status is-error';
            btn.disabled = false;
            inputField.disabled = false;
            btn.innerHTML = '<i class="fas fa-paper-plane"></i> Send';
            if (typeof window.toast === 'function') window.toast('error', errMsg);
            return;
          }
          // Sync all rendered copies (Execution Log + Copilot Dock) for this run_id
          document.querySelectorAll(`.log-input-prompt[data-run-id="${CSS.escape(String(ev.run_id || ''))}"]`).forEach(el => {
            const inp = el.querySelector('.log-input-prompt-field');
            const sbtn = el.querySelector('.log-input-prompt-send');
            const st = el.querySelector('.log-input-prompt-status');
            if (inp) { inp.value = text; inp.disabled = true; }
            if (sbtn) { sbtn.disabled = true; sbtn.classList.add('is-sent'); sbtn.innerHTML = '<i class="fas fa-check"></i> Sent'; }
            if (st) { st.textContent = `Delivered: "${text}"`; st.className = 'log-input-prompt-status is-ok'; }
          });
        } catch (err) {
          statusEl.textContent = `Network error: ${err.message}`;
          statusEl.className = 'log-input-prompt-status is-error';
          btn.disabled = false;
          inputField.disabled = false;
          btn.innerHTML = '<i class="fas fa-paper-plane"></i> Send';
          if (typeof window.toast === 'function') window.toast('error', err.message);
        }
      };

      btn.onclick = submit;
      inputField.onkeydown = e => {
        if (e.key === 'Enter') { e.preventDefault(); submit(); }
      };

      card.dataset.runId = String(ev.run_id || '');
      row.appendChild(inputField);
      row.appendChild(btn);
      card.appendChild(header);
      card.appendChild(row);
      card.appendChild(statusEl);
      return { card, inputField };
    };

    window.flowsBuildInputPromptCard = buildPromptCard;

    let focusTarget = null;
    if (channels.includes('execution_log')) {
      if (typeof window.toast === 'function') window.toast('info', '⏳ Flow is waiting for your input...');
      if (log1) {
        const built = buildPromptCard();
        log1.appendChild(built.card);
        log1.scrollTop = log1.scrollHeight;
        focusTarget = built.inputField;
      }
      if (log2) {
        const built = buildPromptCard();
        log2.appendChild(built.card);
        log2.scrollTop = log2.scrollHeight;
        focusTarget = built.inputField;
      }
    } else {
      // Still log a lightweight status line in Execution Log when another channel handles input
      const note = `<span class="ts">${_escapeHtml(ts)}</span><span class="evt"><i class="fas fa-microphone"></i> Waiting for input via: ${_escapeHtml(channels.join(', '))}</span>`;
      [log1, log2].forEach(el => {
        if (!el) return;
        const div = document.createElement('div');
        div.className = 'log-line info';
        div.innerHTML = note;
        el.appendChild(div);
        el.scrollTop = el.scrollHeight;
      });
    }

    if (channels.includes('copilot_dock') && typeof window.flowsCopilotShowInputPrompt === 'function') {
      const cpInput = window.flowsCopilotShowInputPrompt(ev, buildPromptCard);
      if (cpInput && !focusTarget) focusTarget = cpInput;
    }

    if (focusTarget) setTimeout(() => { try { focusTarget.focus(); } catch (_) {} }, 120);

    return;
  }
  else return;

  const htmlContent = `<span class="ts">${ts}</span><span class="evt"><i class="fas ${icon}"></i> ${text}</span>`;
  
  if (log1) {
    const line1 = document.createElement('div');
    line1.className = `log-line ${cls}`;
    line1.innerHTML = htmlContent;
    log1.appendChild(line1);
    log1.scrollTop = log1.scrollHeight;
  }
  if (log2) {
    const line2 = document.createElement('div');
    line2.className = `log-line ${cls}`;
    line2.innerHTML = htmlContent;
    log2.appendChild(line2);
    log2.scrollTop = log2.scrollHeight;
  }
}

function clearLog() {
  const log1 = document.getElementById('log-output');
  const log2 = document.getElementById('canvas-log-output');
  const msg = '<div class="log-empty">Log cleared.</div>';
  if (log1) log1.innerHTML = msg;
  if (log2) log2.innerHTML = msg;
}
