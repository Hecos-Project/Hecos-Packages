// ── Flows Execution & Lifecycle ──────────────────────────────────
// ── Sidebar running-state badges ──────────────────────────────────

/** Last known running map: { flow_id: run_id } – shared across polling & setRunningState */
let _lastKnownRunning = {};
/** Last known paused map: { flow_id: run_id } */
let _lastKnownPaused = {};
/** Last known live activity snapshot from /api/flows/running */
let _lastKnownActivity = { by_topic: {}, by_flow: {}, active: [], recent: [], server_ts: 0 };

/** Last run outcome per flow: { flow_id: 'done' | 'error' | 'aborted' } */
let _flowLastOutcome = {};

/**
 * Apply last-run outcome class to a sidebar item element.
 * Called after polling clears 'running' state, or on initial render.
 */
let _livePillTimer = null;
let _liveRunStartedAt = null;

function _updateStopAllButton(runningMap) {
  const btn = document.getElementById('btn-stop-all');
  const cnt = document.getElementById('stop-all-count');
  const n = Object.keys(runningMap || {}).length;
  if (cnt) {
    cnt.textContent = `(${n})`;
    cnt.style.display = n > 0 ? 'inline' : 'none';
  }
  if (btn) {
    btn.disabled = n === 0;
    btn.classList.toggle('has-running', n > 0);
    btn.title = n > 0
      ? `PANIC STOP ALL — ${n} flow(s) running! Click or press Shift+Esc`
      : 'No active flows to stop (Shift+Esc still silences audio)';
  }
}

function _updateLivePill(state, label) {
  const pill = document.getElementById('flow-live-pill');
  const txt = document.getElementById('flow-live-pill-text');
  if (!pill || !txt) return;
  pill.classList.remove('is-idle', 'is-running', 'is-done', 'is-error', 'is-aborted');
  pill.classList.add('is-' + (state || 'idle'));
  txt.textContent = label || 'Idle';
  if (state === 'running') {
    if (!_liveRunStartedAt) _liveRunStartedAt = Date.now();
    if (!_livePillTimer) {
      _livePillTimer = setInterval(() => {
        if (!_liveRunStartedAt) return;
        const sec = Math.floor((Date.now() - _liveRunStartedAt) / 1000);
        const mm = String(Math.floor(sec / 60)).padStart(2, '0');
        const ss = String(sec % 60).padStart(2, '0');
        const t = document.getElementById('flow-live-pill-text');
        if (t) t.textContent = `Running ${mm}:${ss}`;
      }, 1000);
    }
  } else {
    _liveRunStartedAt = null;
    if (_livePillTimer) { clearInterval(_livePillTimer); _livePillTimer = null; }
  }
}

function applyFlowOutcome(flowId, outcome) {
  _flowLastOutcome[flowId] = outcome;
  if (flowId === currentFlowId) {
    if (outcome === 'done') _updateLivePill('done', 'Done ✓');
    else if (outcome === 'error') _updateLivePill('error', 'Error ✗');
    else if (outcome === 'aborted') _updateLivePill('aborted', 'Stopped');
  }
  const el = document.querySelector(`.flow-item[data-id="${flowId}"]`);
  if (!el) return;
  el.classList.remove('state-done', 'state-error', 'state-aborted');
  const indicator = el.querySelector('.flow-status-indicator');
  const txtStatus = el.querySelector('.flow-run-text-status');
  if (outcome === 'done') {
    el.classList.add('state-done');
    if (indicator) { indicator.classList.remove('enabled','disabled','error','running','aborted'); indicator.classList.add('done'); indicator.title = 'Last run: OK'; }
    if (txtStatus) { txtStatus.textContent = 'Done'; txtStatus.style.color = 'var(--flows-accent)'; }
  } else if (outcome === 'error') {
    el.classList.add('state-error');
    // Re-trigger CSS animation
    el.style.animation = 'none';
    el.offsetHeight; // reflow
    el.style.animation = '';
    if (indicator) { indicator.classList.remove('enabled','disabled','done','running','aborted'); indicator.classList.add('error'); indicator.title = 'Last run: Error'; }
    if (txtStatus) { txtStatus.textContent = 'Error'; txtStatus.style.color = 'var(--flows-danger)'; }
  } else if (outcome === 'aborted') {
    el.classList.add('state-aborted');
    if (indicator) { indicator.classList.remove('enabled','disabled','done','running','error'); indicator.classList.add('aborted'); indicator.title = 'Last run: Aborted'; }
    if (txtStatus) { txtStatus.textContent = 'Aborted'; txtStatus.style.color = '#fb923c'; }
  }
}
window.applyFlowOutcome = applyFlowOutcome;

/**
 * Update the sidebar spinner badges based on a running-map snapshot.
 * Does NOT modify _lastKnownRunning — call this purely for DOM sync.
 */
function _applyRunningBadges(runningMap) {
  const list = document.getElementById('flows-list');
  if (!list) return;
  const byTopic = (_lastKnownActivity && _lastKnownActivity.by_topic) || {};
  const byFlow = (_lastKnownActivity && _lastKnownActivity.by_flow) || {};
  const autoTriggers = new Set(['event', 'cron', 'interval', 'metric_watch', 'webhook']);

  const groupStats = {}; // groupName -> { total, enabled, running, firing }

  list.querySelectorAll('.flow-item[data-id]').forEach(el => {
    const flowId = el.dataset.id;
    const topic = el.dataset.topic || '';
    const trigType = el.dataset.triggerType || 'manual';
    const gName = el.dataset.group || 'General';
    const isEnabled = el.dataset.enabled !== 'false';
    const isRunning = !!runningMap[flowId];

    // Live activity lookup (matches either flow_id OR linked Companion topic!)
    const actF = byFlow[flowId] || null;
    const actT = topic ? (byTopic[topic] || null) : null;
    const act = (actT && (!actF || (actT.last_ts || 0) >= (actF.last_ts || 0))) ? actT : actF;
    const isFiringGlow = Boolean(!isRunning && act && act.in_afterglow);
    const cdRem = act ? Number(act.cooldown_remaining_sec || 0) : 0;

    if (!groupStats[gName]) groupStats[gName] = { total: 0, enabled: 0, running: 0, firing: 0 };
    groupStats[gName].total += 1;
    if (isEnabled) groupStats[gName].enabled += 1;
    if (isRunning) groupStats[gName].running += 1;
    if (isFiringGlow) groupStats[gName].firing += 1;

    el.classList.toggle('is-running', isRunning);
    el.classList.toggle('is-firing', isFiringGlow);
    const indicator = el.querySelector('.flow-status-indicator');
    const txtStatus = el.querySelector('.flow-run-text-status');

    if (isRunning) {
      const isPaused = Boolean(_lastKnownPaused && _lastKnownPaused[flowId]);
      el.classList.remove('state-done', 'state-error', 'state-aborted');
      if (indicator) { indicator.className = 'flow-status-indicator ' + (isPaused ? 'paused' : 'running'); indicator.title = isPaused ? 'Paused' : 'Running now'; }
      if (txtStatus) { txtStatus.textContent = isPaused ? 'Paused' : 'Running'; txtStatus.style.color = isPaused ? '#f59e0b' : '#38bdf8'; }
      const playBtn = el.querySelector('.flow-item-play');
      const pauseBtn = el.querySelector('.flow-item-pause');
      const stopBtn = el.querySelector('.flow-item-stop');
      if (playBtn) playBtn.style.display = 'none';
      if (pauseBtn) {
        pauseBtn.style.display = 'inline-flex';
        pauseBtn.title = isPaused ? 'Resume flow' : 'Pause flow';
        pauseBtn.innerHTML = isPaused ? '<i class="fas fa-play"></i>' : '<i class="fas fa-pause"></i>';
      }
      if (stopBtn) stopBtn.style.display = 'inline-flex';
    } else if (isFiringGlow) {
      const st = act.last_state || act.state || 'firing';
      const isErr = st === 'error';
      if (indicator) {
        indicator.className = 'flow-status-indicator ' + (isErr ? 'error' : 'firing');
        indicator.title = `${st.toUpperCase()} (${act.count || 1}x)${act.reason ? ' · ' + act.reason : ''}`;
      }
      if (txtStatus) {
        txtStatus.textContent = isErr ? 'Error' : (st === 'suppressed' ? 'Muted' : 'Firing');
        txtStatus.style.color = isErr ? '#ef4444' : (st === 'suppressed' ? '#94a3b8' : '#38bdf8');
      }
      const playBtn = el.querySelector('.flow-item-play');
      const pauseBtn = el.querySelector('.flow-item-pause');
      const stopBtn = el.querySelector('.flow-item-stop');
      if (playBtn) playBtn.style.display = '';
      if (pauseBtn) pauseBtn.style.display = 'none';
      if (stopBtn) stopBtn.style.display = 'none';
    } else {
      const playBtn = el.querySelector('.flow-item-play');
      const pauseBtn = el.querySelector('.flow-item-pause');
      const stopBtn = el.querySelector('.flow-item-stop');
      if (playBtn) playBtn.style.display = '';
      if (pauseBtn) pauseBtn.style.display = 'none';
      if (stopBtn) stopBtn.style.display = 'none';

      const outcome = _flowLastOutcome[flowId];
      if (outcome) {
        applyFlowOutcome(flowId, outcome);
      } else if (!isEnabled) {
        el.classList.remove('state-done', 'state-error', 'state-aborted');
        if (indicator) { indicator.className = 'flow-status-indicator disabled'; indicator.title = 'Disabled (Off)'; }
        if (txtStatus) { txtStatus.textContent = 'Off'; txtStatus.style.color = 'var(--flows-muted)'; }
      } else if (cdRem > 0) {
        el.classList.remove('state-done', 'state-error', 'state-aborted');
        if (indicator) { indicator.className = 'flow-status-indicator cooldown'; indicator.title = `Armed · Cooldown ${cdRem}s`; }
        if (txtStatus) { txtStatus.textContent = `CD ${cdRem}s`; txtStatus.style.color = '#fbbf24'; }
      } else {
        el.classList.remove('state-done', 'state-error', 'state-aborted');
        const isAuto = autoTriggers.has(trigType);
        if (indicator) {
          indicator.className = 'flow-status-indicator ' + (isAuto ? 'armed' : 'ready');
          indicator.title = isAuto ? `Armed — listening (${trigType})` : 'Ready (manual trigger)';
        }
        if (txtStatus) {
          txtStatus.textContent = isAuto ? 'Armed' : 'Ready';
          txtStatus.style.color = isAuto ? '#4ade80' : '#2dd4bf';
        }
      }
    }
  });

  // Update folder LEDs, armed/total counts & group Stop buttons
  list.querySelectorAll('summary.flow-group-summary[data-group]').forEach(sum => {
    const gName = sum.dataset.group;
    const gs = groupStats[gName] || { total: 0, enabled: 0, running: 0, firing: 0 };
    const led = sum.querySelector('.flow-group-led');
    const cnt = sum.querySelector('.flow-group-count');
    const stopBtn = sum.querySelector('.fg-stop');
    const allOn = gs.total > 0 && gs.enabled === gs.total;
    const noneOn = gs.enabled === 0;

    sum.classList.toggle('has-firing', gs.firing > 0 || gs.running > 0);
    if (led) {
      let lcls = 'flow-group-led';
      if (gs.running > 0) lcls += ' running';
      else if (gs.firing > 0) lcls += ' firing';
      else if (allOn) lcls += ' armed';
      else if (!noneOn) lcls += ' partial';
      led.className = lcls;
      led.title = gs.running > 0 ? `${gs.running} running` : (gs.firing > 0 ? `${gs.firing} firing now` : `${gs.enabled}/${gs.total} armed`);
    }
    if (cnt) {
      cnt.textContent = `${gs.enabled}/${gs.total}`;
      cnt.className = 'flow-group-count ' + (allOn ? 'all-on' : (noneOn ? '' : 'partial'));
    }
    if (stopBtn) stopBtn.style.display = gs.running > 0 ? 'inline-flex' : 'none';
  });

  // Update macro-folder aggregate LEDs & counts
  list.querySelectorAll('details.flow-macro-folder[data-macro-id]').forEach(mac => {
    const mid = mac.dataset.macroId;
    const items = mac.querySelectorAll('.flow-item[data-id]');
    const total = items.length;
    let enabled = 0, running = 0, firing = 0;
    items.forEach(it => {
      if (it.dataset.enabled !== 'false') enabled += 1;
      if (it.classList.contains('is-running')) running += 1;
      if (it.classList.contains('is-firing')) firing += 1;
    });
    const allOn = total > 0 && enabled === total;
    const noneOn = enabled === 0;
    const led = mac.querySelector(`[data-macro-led="${CSS.escape(mid)}"]`);
    const cnt = mac.querySelector(`[data-macro-count="${CSS.escape(mid)}"]`);
    if (led) {
      let lcls = 'flow-group-led';
      if (running > 0) lcls += ' running';
      else if (firing > 0) lcls += ' firing';
      else if (allOn) lcls += ' armed';
      else if (!noneOn) lcls += ' partial';
      led.className = lcls;
      led.title = running > 0 ? `${running} running` : `${enabled}/${total} armed`;
    }
    if (cnt) {
      cnt.textContent = `${enabled}/${total}`;
      cnt.className = 'flow-group-count ' + (allOn ? 'all-on' : (noneOn ? '' : 'partial'));
    }
  });
}

// ── Status polling ────────────────────────────────────────────────
let _statusPollTimer = null;

async function _pollRunningFlows() {
  try {
    const res = await fetch('/api/flows/running');
    if (!res.ok) return;
    const d = await res.json();
    if (!d.ok) return;
    _lastKnownRunning = d.running || {};
    _lastKnownPaused = d.paused || {};
    if (typeof d.frozen === 'boolean' && window.HecosFlowsSync && typeof window.HecosFlowsSync.setFrozenState === 'function') {
      window.HecosFlowsSync.setFrozenState(d.frozen, false);
    }
    if (d.activity && typeof d.activity === 'object') {
      _lastKnownActivity = d.activity;
      if (window.HecosLiveRadar && typeof window.HecosLiveRadar.update === 'function') {
        window.HecosLiveRadar.update(d.activity);
      }
    }
    _applyRunningBadges(_lastKnownRunning);
    _updateStopAllButton(_lastKnownRunning);
    _updatePauseButton();

    // Auto-refresh sidebar when user is filtering specifically by Running / Firing
    const stateFilterEl = document.getElementById('flows-state-filter');
    if (stateFilterEl && stateFilterEl.value === 'running' && typeof filterFlowsList === 'function') {
      const byTopic = (_lastKnownActivity && _lastKnownActivity.by_topic) || {};
      const byFlow = (_lastKnownActivity && _lastKnownActivity.by_flow) || {};
      const liveIds = _allFlows
        .filter(f => {
          if (_lastKnownRunning[f.id]) return true;
          const af = byFlow[f.id];
          const at = f.topic ? byTopic[f.topic] : null;
          const act = (at && (!af || (at.last_ts || 0) >= (af.last_ts || 0))) ? at : af;
          return Boolean(act && act.in_afterglow);
        })
        .map(f => f.id)
        .sort()
        .join(',');
      if (liveIds !== window._lastLiveFilterSig) {
        window._lastLiveFilterSig = liveIds;
        filterFlowsList();
      }
    }

    // Sync the Run/Stop button with actual server-side state (including background triggers)
    if (currentFlowId) {
      const serverRunId = _lastKnownRunning[currentFlowId] || null;
      if (serverRunId && !_currentRunId) {
        setRunningState(true, serverRunId);
      } else if (!serverRunId && _currentRunId) {
        setRunningState(false);
      } else if (serverRunId && _lastKnownPaused[currentFlowId]) {
        _updateLivePill('paused', 'Paused ⏸');
      }
    }

    // Keep polling fast (1.8s) while running or firing, moderate (3.5s) when idle so live LEDs stay snappy
    const hasRunning = Object.keys(_lastKnownRunning).length > 0 || ((_lastKnownActivity && _lastKnownActivity.active_count) || 0) > 0;
    const targetMs = hasRunning ? 1800 : 3500;
    if (_statusPollIntervalMs !== targetMs) {
      stopStatusPolling();
      _statusPollIntervalMs = targetMs;
      _statusPollTimer = setInterval(_pollRunningFlows, targetMs);
    }
  } catch { /* network hiccup – stay silent */ }
}

let _statusPollIntervalMs = 0;

function startStatusPolling() {
  if (_statusPollTimer && _statusPollIntervalMs === 2000) return;
  stopStatusPolling();
  _statusPollIntervalMs = 2000;
  _statusPollTimer = setInterval(_pollRunningFlows, 2000);
  _pollRunningFlows(); // Immediate first tick
}

function stopStatusPolling() {
  if (_statusPollTimer) {
    clearInterval(_statusPollTimer);
    _statusPollTimer = null;
    _statusPollIntervalMs = 0;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  setTimeout(_pollRunningFlows, 1200);
});

// ── Run state helpers ────────────────────────────────────────────
let _currentRunId = null;

function setRunningState(running, runId) {
  _currentRunId = running ? runId : null;
  const btn = document.getElementById('btn-run');
  if (!btn) return;
  if (running) {
    btn.classList.add('running');
    btn.innerHTML = '<i class="fas fa-stop-circle"></i> Stop';
    btn.title = 'Click to stop the running flow (F5)';
    _updateLivePill('running', 'Running 00:00');
    // Start global polling so all sidebar items light up correctly
    startStatusPolling();
  } else {
    btn.classList.remove('running');
    btn.innerHTML = '<i class="fas fa-play"></i> Run';
    btn.title = 'Execute this flow (F5)';
    const out = currentFlowId ? _flowLastOutcome[currentFlowId] : null;
    if (!out) _updateLivePill('idle', 'Idle');
    // Trigger one last poll to clear badges
    _pollRunningFlows();
  }
}

function _updatePauseButton() {
  const btn = document.getElementById('btn-pause');
  if (!btn) return;
  const isRunning = Boolean(currentFlowId && _lastKnownRunning && _lastKnownRunning[currentFlowId]);
  const isPaused = Boolean(isRunning && _lastKnownPaused && _lastKnownPaused[currentFlowId]);
  btn.disabled = !isRunning;
  btn.classList.toggle('is-paused', isPaused);
  if (isPaused) {
    btn.innerHTML = '<i class="fas fa-play"></i> Resume';
    btn.title = 'Resume paused flow from next node';
  } else {
    btn.innerHTML = '<i class="fas fa-pause"></i> Pause';
    btn.title = 'Pause active flow cleanly before the next node';
  }
}

window.runFlowById = async function(flowId) {
  try {
    const res = await fetch(`/api/flows/${encodeURIComponent(flowId)}/run`, { method: 'POST' });
    const d = await res.json();
    if (res.status === 409) {
      toast('info', `⚠️ "${flowId}" is already running.`);
      setTimeout(_pollRunningFlows, 200);
      return;
    }
    if (!d.ok) throw new Error(d.error || 'Run failed');
    toast('info', `▶ Started "${flowId}" (run: ${d.run_id})`);
    if (flowId === currentFlowId) {
      setRunningState(true, d.run_id);
      if (typeof window.openLogPanel === 'function') window.openLogPanel();
      if (typeof startLogStream === 'function') startLogStream(d.run_id, () => setRunningState(false));
    }
    setTimeout(_pollRunningFlows, 180);
  } catch (e) {
    toast('error', 'Run failed: ' + e.message);
  }
};

window.togglePauseFlowById = async function(flowId) {
  const isPaused = Boolean(_lastKnownPaused && _lastKnownPaused[flowId]);
  const action = isPaused ? 'resume' : 'pause';
  try {
    const res = await fetch(`/api/flows/${encodeURIComponent(flowId)}/${action}`, { method: 'POST' });
    const d = await res.json();
    if (!d.ok) throw new Error(d.error || `${action} failed`);
    if (isPaused) {
      delete _lastKnownPaused[flowId];
      toast('info', `▶ Resumed "${flowId}".`);
    } else {
      _lastKnownPaused[flowId] = d.run_id;
      toast('info', `⏸ Paused "${flowId}" (will stop before next node).`);
    }
    _applyRunningBadges(_lastKnownRunning);
    _updatePauseButton();
    if (flowId === currentFlowId) {
      _updateLivePill(isPaused ? 'running' : 'paused', isPaused ? 'Running…' : 'Paused ⏸');
    }
  } catch (e) {
    toast('error', `${action} failed: ` + e.message);
  }
};

window.togglePauseCurrentFlow = function() {
  if (!currentFlowId) return;
  window.togglePauseFlowById(currentFlowId);
};

window.stopFlowById = async function(flowId) {
  try {
    const res = await fetch(`/api/flows/${encodeURIComponent(flowId)}/stop`, { method: 'POST' });
    const d = await res.json();
    if (!d.ok) throw new Error(d.error || 'Could not stop flow');
    toast('info', `⏹ Stop signal sent to "${flowId}".`);
    if (flowId === currentFlowId) setRunningState(false);
    setTimeout(_pollRunningFlows, 350);
  } catch (e) {
    toast('error', 'Stop failed: ' + e.message);
  }
};

window.stopAllFlows = async function() {
  try {
    const res = await fetch('/api/flows/stop-all', { method: 'POST' });
    const d = await res.json();
    if (!d.ok) throw new Error(d.error || 'Stop All failed');
    const n = Number(d.count || 0);
    if (n > 0) {
      toast('error', `🛑 PANIC STOP: aborted ${n} running flow(s) & silenced audio.`);
    } else {
      toast('info', '🛑 Panic Stop sent — audio silenced (no active flows).');
    }
    _lastKnownRunning = {};
    _applyRunningBadges({});
    _updateStopAllButton({});
    if (_currentRunId) setRunningState(false);
    setTimeout(_pollRunningFlows, 400);
  } catch (e) {
    toast('error', 'Stop All failed: ' + e.message);
  }
};

async function runCurrentFlow() {
  if (!currentFlowId) return;

  // If already running — act as immediate STOP (never wait for save/sync!)
  if (_currentRunId) {
    try {
      const res = await fetch(`/api/flows/${currentFlowId}/stop`, { method: 'POST' });
      const d = await res.json();
      if (d.ok) {
        toast('info', '⏹ Stop signal sent — flow will halt after current step.');
      } else {
        toast('error', 'Could not stop: ' + (d.error || 'unknown'));
      }
    } catch(e) { toast('error', 'Stop failed: ' + e.message); }
    return;
  }

  // Immediate visual feedback before saving/launching
  if (typeof _updateLivePill === 'function') _updateLivePill('running', 'Starting…');
  await saveCurrentFlow(true, { asyncSync: true }); // Flush canvas -> YAML without blocking on Companion sync

  try {
    const res = await fetch(`/api/flows/${currentFlowId}/run`, { method: 'POST' });
    const d = await res.json();

    // 409 = already running
    if (res.status === 409) {
      toast('info', '⚠️ Flow is already running (run: ' + d.run_id + ')');
      // Reconnect to existing stream
      setRunningState(true, d.run_id);
      if (typeof window.openLogPanel === 'function') window.openLogPanel();
      if (typeof startLogStream === 'function') startLogStream(d.run_id);
      return;
    }

    if (!d.ok) throw new Error(d.error);

    setRunningState(true, d.run_id);
    toast('info', `▶ Flow started (run: ${d.run_id})`);

    if (typeof window.openLogPanel === 'function') window.openLogPanel();
    if (typeof startLogStream === 'function') startLogStream(d.run_id, () => setRunningState(false));
  } catch(e) {
    if (typeof _updateLivePill === 'function') _updateLivePill('error', 'Error');
    toast('error', 'Run failed: ' + e.message);
  }
}

async function deleteCurrentFlow() {
  if (!currentFlowId) { toast('info', window.t('flows_select_first')); return; }
  await deleteFlowById(currentFlowId, currentFlowData?.name || currentFlowId);
}

async function deleteFlowById(flowId, flowName) {
  const bg = document.getElementById('confirm-modal-bg');
  const text = document.getElementById('confirm-modal-text');
  const yesBtn = document.getElementById('confirm-modal-yes');
  
  if(bg && text && yesBtn) {
    text.innerText = window.t('flows_confirm_delete_text').replace('{name}', flowName);
    bg.style.display = 'flex';
    yesBtn.onclick = async () => {
      bg.style.display = 'none';
      await _doDeleteFlowById(flowId);
    };
  } else {
    const ok = await window.flowsConfirm({
      title: window.t('flows_confirm_delete_title') || 'Delete Flow',
      danger: true,
      message: window.t('flows_confirm_delete_text').replace('{name}', flowName),
      confirmLabel: window.t('flows_confirm_delete_yes') || 'Delete',
      cancelLabel: window.t('flows_confirm_delete_cancel') || 'Cancel',
    });
    if (!ok) return;
    await _doDeleteFlowById(flowId);
  }
}

async function _doDeleteFlowById(flowId) {
  try {
    const res = await fetch(`/api/flows/${flowId}`, {method:'DELETE'});
    const d = await res.json();
    if (!d.ok) throw new Error(d.error);

    if (currentFlowId === flowId) {
      currentFlowId = null;
      currentFlowData = null;
      if (cmEditor) cmEditor.setValue('');
      // Clear ReactFlow canvas via bridge
      if (typeof renderCanvasFromFlow === 'function') renderCanvasFromFlow({ pipeline: [] });
      const tlInput = document.getElementById('flow-title');
      if (tlInput) tlInput.value='';
      ['btn-run','btn-save','btn-delete','btn-export','btn-flow-settings'].forEach(id => {
        const btn = document.getElementById(id);
        if (btn) btn.disabled=true;
      });
      if (typeof renderTimeline === 'function') renderTimeline(null);
    }

    toast('ok', window.t('flows_deleted_toast'));
    loadFlowsList();
  } catch(e) { toast('error', window.t('flows_delete_failed_toast').replace('{error}', e.message)); }
}

