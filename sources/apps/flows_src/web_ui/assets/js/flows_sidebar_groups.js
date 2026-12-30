// ── Flows Sidebar Groups, Resizer, Shortcuts & Cross-Tab Sync ────────────────

const FLOWS_GROUPS_STATE_KEY = 'hecos_flows_groups_state';
const FLOWS_SIDEBAR_COLLAPSED_KEY = 'hecos_flows_sidebar_collapsed';

function _getGroupsState() {
  try { return JSON.parse(localStorage.getItem(FLOWS_GROUPS_STATE_KEY)) || {}; }
  catch { return {}; }
}

function _setGroupState(groupName, isOpen) {
  const st = _getGroupsState();
  st[groupName] = Boolean(isOpen);
  localStorage.setItem(FLOWS_GROUPS_STATE_KEY, JSON.stringify(st));
}

window.expandAllFlowGroups = function() {
  if (window.HecosFlowsSidebarFolders) window.HecosFlowsSidebarFolders.setAllMacroOpen(true);
  const st = _getGroupsState();
  document.querySelectorAll('#flows-list details.flow-group').forEach(d => {
    d.open = true;
    if (d.dataset.group) st[d.dataset.group] = true;
  });
  localStorage.setItem(FLOWS_GROUPS_STATE_KEY, JSON.stringify(st));
};

window.collapseAllFlowGroups = function() {
  if (window.HecosFlowsSidebarFolders) window.HecosFlowsSidebarFolders.setAllMacroOpen(false);
  const st = _getGroupsState();
  document.querySelectorAll('#flows-list details.flow-group').forEach(d => {
    d.open = false;
    if (d.dataset.group) st[d.dataset.group] = false;
  });
  localStorage.setItem(FLOWS_GROUPS_STATE_KEY, JSON.stringify(st));
};

window.toggleFlowsSidebar = function(forceCollapsed) {
  const sb = document.getElementById('flows-sidebar');
  if (!sb) return;
  const next = (typeof forceCollapsed === 'boolean') ? forceCollapsed : !sb.classList.contains('collapsed');
  sb.classList.toggle('collapsed', next);
  localStorage.setItem(FLOWS_SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
};

const FLOWS_SIDEBAR_WIDTH_KEY = 'hecos_flows_sidebar_width';
const FLOWS_SIDEBAR_DEFAULT_W = 268;
const FLOWS_SIDEBAR_MIN_W = 210;
const FLOWS_SIDEBAR_MAX_W = 600;

function _clampSidebarWidth(w) {
  const n = Number(w);
  if (!Number.isFinite(n)) return FLOWS_SIDEBAR_DEFAULT_W;
  return Math.max(FLOWS_SIDEBAR_MIN_W, Math.min(FLOWS_SIDEBAR_MAX_W, Math.round(n)));
}

function initFlowsSidebarResizer() {
  const sb = document.getElementById('flows-sidebar');
  const handle = document.getElementById('flows-sidebar-resizer');
  if (!sb || !handle || handle.dataset.resizeBound === '1') return;
  handle.dataset.resizeBound = '1';

  try {
    const savedW = localStorage.getItem(FLOWS_SIDEBAR_WIDTH_KEY);
    if (savedW !== null) {
      sb.style.width = `${_clampSidebarWidth(savedW)}px`;
    }
  } catch (_) {}

  let dragging = false;
  let startX = 0;
  let startW = FLOWS_SIDEBAR_DEFAULT_W;

  const stopDrag = () => {
    if (!dragging) return;
    dragging = false;
    sb.classList.remove('is-resizing');
    handle.classList.remove('is-resizing');
    document.body.style.userSelect = '';
    document.body.style.cursor = '';
    try {
      localStorage.setItem(FLOWS_SIDEBAR_WIDTH_KEY, String(_clampSidebarWidth(sb.getBoundingClientRect().width)));
    } catch (_) {}
  };

  handle.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (sb.classList.contains('collapsed')) return;
    e.preventDefault();
    dragging = true;
    startX = e.clientX;
    startW = sb.getBoundingClientRect().width || FLOWS_SIDEBAR_DEFAULT_W;
    sb.classList.add('is-resizing');
    handle.classList.add('is-resizing');
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
    try { handle.setPointerCapture(e.pointerId); } catch (_) {}
  });

  handle.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const nextW = _clampSidebarWidth(startW + (e.clientX - startX));
    sb.style.width = `${nextW}px`;
  });

  handle.addEventListener('pointerup', stopDrag);
  handle.addEventListener('pointercancel', stopDrag);

  handle.addEventListener('dblclick', () => {
    sb.style.width = `${FLOWS_SIDEBAR_DEFAULT_W}px`;
    try { localStorage.removeItem(FLOWS_SIDEBAR_WIDTH_KEY); } catch (_) {}
  });
}

window.initFlowsSidebarState = function() {
  initFlowsSidebarResizer();
  if (localStorage.getItem(FLOWS_SIDEBAR_COLLAPSED_KEY) === '1') {
    window.toggleFlowsSidebar(true);
  }
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initFlowsSidebarResizer);
} else {
  initFlowsSidebarResizer();
}

window.toggleShortcutsModal = function(forceOpen) {
  const m = document.getElementById('modal-flows-shortcuts');
  if (!m) return;
  const open = (typeof forceOpen === 'boolean') ? forceOpen : !m.classList.contains('open');
  m.classList.toggle('open', open);
};

function _broadcastFlowsRulesChanged() {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('hecos_companion_sync');
      ch.postMessage({ type: 'rules_changed', source: 'flows', ts: Date.now() });
      ch.close();
    }
  } catch (_) {}
}

window.refreshFlowsCompanionBadge = async function() {
  const badge = document.getElementById('flows-cmp-preset-badge');
  const nameEl = document.getElementById('flows-cmp-preset-name');
  const cntEl = document.getElementById('flows-cmp-preset-count');
  if (!badge || !nameEl) return;
  try {
    const res = await fetch('/api/flows/companion-status', { cache: 'no-store' });
    const d = await res.json();
    if (!d.ok) return;
    const shortName = String(d.active_preset_name || 'Custom');
    nameEl.textContent = shortName;
    if (cntEl) cntEl.textContent = `${d.enabled_rules}/${d.total_rules}`;
    const isActive = Boolean(d.enabled && !d.session_paused);
    badge.classList.toggle('is-paused', !isActive);
    const stateTxt = !d.enabled ? 'OFF' : (d.session_paused ? 'Paused' : 'Active');
    badge.title = `Proactive Companion [${stateTxt}] — Preset: ${shortName} (${d.enabled_rules}/${d.total_rules} rules ON). Click to change presets, Quiet Hours, or channels in Central Hub.`;
  } catch (_) {}
};

function _bindCompanionCrossTabSync() {
  if (window._flowsCmpSyncBound) return;
  window._flowsCmpSyncBound = true;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('hecos_companion_sync');
      ch.onmessage = (ev) => {
        if (ev && ev.data && ev.data.type === 'rules_changed' && ev.data.source !== 'flows') {
          if (typeof loadFlowsList === 'function') loadFlowsList();
          if (typeof window.refreshFlowsCompanionBadge === 'function') window.refreshFlowsCompanionBadge();
        }
      };
    }
  } catch (_) {}
}
_bindCompanionCrossTabSync();

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => setTimeout(() => window.refreshFlowsCompanionBadge && window.refreshFlowsCompanionBadge(), 250));
} else {
  setTimeout(() => window.refreshFlowsCompanionBadge && window.refreshFlowsCompanionBadge(), 250);
}

window.toggleGroupEnabled = async function(groupName, flowIds, targetEnabled) {
  try {
    const res = await fetch('/api/flows/group/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ group: groupName, flow_ids: flowIds, enabled: Boolean(targetEnabled) }),
    });
    const d = await res.json();
    if (!d.ok) throw new Error(d.error || 'Group toggle failed');
    const updatedSet = new Set(d.updated || []);
    _allFlows.forEach(f => {
      if (updatedSet.has(f.id)) f.enabled = Boolean(targetEnabled);
    });
    filterFlowsList();
    if (window.HecosFlowsSync) {
      window.HecosFlowsSync.broadcastFlowState({
        type: 'group_toggle',
        group: groupName,
        flow_ids: Array.from(updatedSet),
        enabled: Boolean(targetEnabled),
        source: 'flows_group',
      });
      if (typeof currentFlowId !== 'undefined' && updatedSet.has(currentFlowId) && typeof currentFlowData !== 'undefined' && currentFlowData) {
        currentFlowData.enabled = Boolean(targetEnabled);
        window.HecosFlowsSync.renderTabTriggerBar(currentFlowData, { flowId: currentFlowId });
      }
    }
    if (d.companion_synced > 0) {
      _broadcastFlowsRulesChanged();
      if (typeof window.refreshFlowsCompanionBadge === 'function') window.refreshFlowsCompanionBadge();
    }
    toast('ok', `${groupName}: ${(d.updated || []).length} flow(s) ${targetEnabled ? 'armed (ON)' : 'disabled (OFF)'}.`);
  } catch (err) {
    toast('error', `Group toggle failed: ${err.message}`);
  }
};

window.runGroupFlows = async function(groupName, flowIds) {
  const isCompanion = String(groupName || '').startsWith('Companion ·');
  if (isCompanion || flowIds.length > 5) {
    const ok = await window.flowsConfirm({
      title: 'Run Group Flows',
      icon: 'fa-play',
      message: `Run all ${flowIds.length} flow(s) in "${groupName}" simultaneously?`,
      confirmLabel: `Run ${flowIds.length} Flows`,
      cancelLabel: 'Cancel',
    });
    if (!ok) return;
  }
  try {
    const res = await fetch('/api/flows/group/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ group: groupName, flow_ids: flowIds }),
    });
    const d = await res.json();
    if (!d.ok) throw new Error(d.error || 'Group run failed');
    const skippedN = (d.skipped || []).length;
    toast('info', `▶ ${groupName}: started ${d.count} flow(s)${skippedN ? ` (${skippedN} skipped)` : ''}.`);
    if (typeof _pollRunningFlows === 'function') setTimeout(_pollRunningFlows, 180);
  } catch (err) {
    toast('error', `Group run failed: ${err.message}`);
  }
};

window.stopGroupFlows = async function(groupName, flowIds) {
  try {
    const res = await fetch('/api/flows/group/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ group: groupName, flow_ids: flowIds }),
    });
    const d = await res.json();
    if (!d.ok) throw new Error(d.error || 'Group stop failed');
    toast('ok', `⏹ ${groupName}: stopped ${d.count} active flow(s).`);
    if (typeof _pollRunningFlows === 'function') setTimeout(_pollRunningFlows, 180);
  } catch (err) {
    toast('error', `Group stop failed: ${err.message}`);
  }
};
