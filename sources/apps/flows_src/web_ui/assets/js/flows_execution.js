// ── Flows Execution & Lifecycle Controls ─────────────────────────────────────
// Polling, live pill & sidebar badges live in flows_execution_status.js.

// ── Run state helpers ────────────────────────────────────────────
let _currentRunId = null;
let _currentRunIsDryRun = false;

function setRunningState(running, runId, runMode = 'live') {
  _currentRunId = running ? runId : null;
  _currentRunIsDryRun = Boolean(running && runMode === 'dry_run');
  const btn = document.getElementById('btn-run');
  const dryBtn = document.getElementById('btn-dry-run');
  if (dryBtn) dryBtn.disabled = !currentFlowId || Boolean(running);
  if (!btn) return;
  if (running) {
    btn.classList.add('running');
    btn.innerHTML = '<i class="fas fa-stop-circle"></i> Stop';
    btn.title = 'Click to stop the running flow (F5)';
    if (_currentRunIsDryRun) {
      _updateLivePill('dry-run', 'TEST / DRY-RUN 00:00');
    } else {
      _updateLivePill('running', 'Running 00:00');
    }
    startStatusPolling();
  } else {
    btn.classList.remove('running');
    btn.innerHTML = '<i class="fas fa-play"></i> Run';
    btn.title = 'Execute this flow (F5)';
    const out = currentFlowId ? _flowLastOutcome[currentFlowId] : null;
    if (!out) _updateLivePill('idle', 'Idle');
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

async function runCurrentFlow(opts = {}) {
  if (!currentFlowId) return;
  const isDryRun = Boolean(opts && opts.dryRun);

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
  if (typeof _updateLivePill === 'function') {
    _updateLivePill(isDryRun ? 'dry-run' : 'running', isDryRun ? 'TEST / DRY-RUN…' : 'Starting…');
  }
  await saveCurrentFlow(true, { asyncSync: true }); // Flush canvas -> YAML without blocking on Companion sync

  try {
    const res = await fetch(`/api/flows/${currentFlowId}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dry_run: isDryRun }),
    });
    const d = await res.json();

    // 409 = already running
    if (res.status === 409) {
      toast('info', '⚠️ Flow is already running (run: ' + d.run_id + ')');
      setRunningState(true, d.run_id);
      if (typeof window.openLogPanel === 'function') window.openLogPanel();
      if (typeof startLogStream === 'function') startLogStream(d.run_id);
      return;
    }

    if (!d.ok) throw new Error(d.error);

    const effMode = d.run_mode || (isDryRun ? 'dry_run' : 'live');
    setRunningState(true, d.run_id, effMode);
    toast('info', isDryRun ? `🧪 TEST / DRY-RUN started (run: ${d.run_id})` : `▶ Flow started (run: ${d.run_id})`);

    if (typeof window.openLogPanel === 'function') window.openLogPanel();
    if (typeof startLogStream === 'function') startLogStream(d.run_id, () => setRunningState(false));
  } catch(e) {
    if (typeof _updateLivePill === 'function') _updateLivePill('error', 'Error');
    toast('error', 'Run failed: ' + e.message);
  }
}

function runCurrentFlowDryRun() {
  return runCurrentFlow({ dryRun: true });
}
window.runCurrentFlowDryRun = runCurrentFlowDryRun;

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

