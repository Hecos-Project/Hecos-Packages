// ── Flows Sidebar & Settings ────────────────────────────────────
// ── Sidebar order persistence ─────────────────────────────────────
const FLOWS_ORDER_KEY = 'hecos_flows_order';

function getSavedOrder() {
  try { return JSON.parse(localStorage.getItem(FLOWS_ORDER_KEY)) || []; }
  catch { return []; }
}

function saveOrder(ids) {
  localStorage.setItem(FLOWS_ORDER_KEY, JSON.stringify(ids));
}

function sortFlowsByOrder(flows) {
  const order = getSavedOrder();
  if (!order.length) return flows;
  const ranked = [];
  const remaining = [...flows];
  order.forEach(id => {
    const idx = remaining.findIndex(f => f.id === id);
    if (idx !== -1) ranked.push(remaining.splice(idx, 1)[0]);
  });
  return [...ranked, ...remaining]; // unseen flows go to end
}

let _sidebarViewMode = localStorage.getItem('flows_sidebar_view') || 'compact';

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
  const st = _getGroupsState();
  document.querySelectorAll('#flows-list details.flow-group').forEach(d => {
    d.open = true;
    if (d.dataset.group) st[d.dataset.group] = true;
  });
  localStorage.setItem(FLOWS_GROUPS_STATE_KEY, JSON.stringify(st));
};

window.collapseAllFlowGroups = function() {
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

  // Restore persisted width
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

async function duplicateFlowById(flowId) {
  try {
    const res = await fetch(`/api/flows/${encodeURIComponent(flowId)}`);
    const d = await res.json();
    if (!d.ok || !d.yaml) throw new Error(d.error || 'Could not load flow');
    if (typeof jsyaml === 'undefined') throw new Error('YAML parser unavailable');
    const obj = jsyaml.load(d.yaml) || {};
    const newId = `${flowId}_copy_${Date.now().toString(36).slice(-4)}`;
    obj.id = newId;
    obj.name = `${obj.name || flowId} (Copy)`;
    delete obj._meta;
    const newYaml = jsyaml.dump(obj, { indent: 2, lineWidth: -1 });
    const sr = await fetch('/api/flows/save', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ yaml: newYaml }),
    });
    const sd = await sr.json();
    if (!sd.ok) throw new Error((sd.errors || [sd.error]).join('; '));
    toast('ok', `Duplicated as "${obj.name}"`);
    await loadFlowsList();
    if (typeof selectFlow === 'function') selectFlow(sd.flow_id);
  } catch (err) {
    toast('error', 'Duplicate failed: ' + err.message);
  }
}
window.duplicateFlowById = duplicateFlowById;

async function resetPackFlowById(flowId, flowName) {
  if (!confirm(`Reset "${flowName || flowId}" back to the Flow Pack default?\nYour local edits will be discarded.`)) return;
  try {
    const res = await fetch(`/api/flows/${encodeURIComponent(flowId)}`, { method: 'DELETE' });
    const d = await res.json();
    if (!d.ok) throw new Error(d.error || 'Reset failed');
    toast('ok', `Reset "${flowName || flowId}" to Flow Pack default.`);
    await loadFlowsList();
    if (currentFlowId === flowId && typeof selectFlow === 'function') selectFlow(flowId);
  } catch (err) {
    toast('error', 'Reset failed: ' + err.message);
  }
}
window.resetPackFlowById = resetPackFlowById;

window.toggleSidebarViewMode = function() {
  _sidebarViewMode = _sidebarViewMode === 'compact' ? 'detailed' : 'compact';
  localStorage.setItem('flows_sidebar_view', _sidebarViewMode);
  renderSidebar(_allFlows);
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

function _bindCompanionCrossTabSync() {
  if (window._flowsCmpSyncBound) return;
  window._flowsCmpSyncBound = true;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('hecos_companion_sync');
      ch.onmessage = (ev) => {
        if (ev && ev.data && ev.data.type === 'rules_changed' && ev.data.source !== 'flows') {
          if (typeof loadFlowsList === 'function') loadFlowsList();
        }
      };
    }
  } catch (_) {}
}
_bindCompanionCrossTabSync();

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
    if (d.companion_synced > 0) _broadcastFlowsRulesChanged();
    toast('ok', `${groupName}: ${(d.updated || []).length} flow(s) ${targetEnabled ? 'armed (ON)' : 'disabled (OFF)'}.`);
  } catch (err) {
    toast('error', `Group toggle failed: ${err.message}`);
  }
};

window.runGroupFlows = async function(groupName, flowIds) {
  const isCompanion = String(groupName || '').startsWith('Companion ·');
  if ((isCompanion || flowIds.length > 5) && !confirm(`Run all ${flowIds.length} flow(s) in "${groupName}" simultaneously?`)) {
    return;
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

async function loadFlowsList() {
  try {
    const res = await fetch('/api/flows/list');
    const d = await res.json();
    if (!d.ok) throw new Error(d.error);
    _allFlows = d.flows || [];
    renderSidebar(_allFlows);
  } catch(e) { toast('error','Could not load flows: '+e.message); }
}

function renderSidebar(flows) {
  const list = document.getElementById('flows-list');
  const empty = document.getElementById('flows-sidebar-empty');
  if(!list) return;
  
  // Rimuove i gruppi e gli item per non distruggere l'elemento "empty" dal DOM
  list.querySelectorAll('.flow-item, .flow-group').forEach(el => el.remove());

  const viewToggleBtn = document.getElementById('btn-flows-view-toggle');
  if (viewToggleBtn) {
    viewToggleBtn.innerHTML = _sidebarViewMode === 'compact' ? '<i class="fas fa-th-list"></i>' : '<i class="fas fa-list"></i>';
  }

  if (!flows.length && _allFlows.length === 0) {
    if(empty) empty.style.display='flex';
    return;
  }
  if(empty) empty.style.display = 'none';

  // Apply sorting
  let sorted = [...flows];
  const sortSelect = document.getElementById('flows-sort-order');
  const sortMode = sortSelect ? sortSelect.value : 'custom';
  
  if (sortMode === 'custom') {
    sorted = sortFlowsByOrder(sorted);
  } else if (sortMode === 'name') {
    sorted.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  } else if (sortMode === 'updated') {
    sorted.sort((a, b) => new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0));
  } else if (sortMode === 'created') {
    sorted.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
  } else if (sortMode === 'last_run_desc') {
    sorted.sort((a, b) => new Date(b.last_run || 0) - new Date(a.last_run || 0));
  } else if (sortMode === 'last_run_asc') {
    sorted.sort((a, b) => {
      const ta = a.last_run ? new Date(a.last_run).getTime() : Infinity;
      const tb = b.last_run ? new Date(b.last_run).getTime() : Infinity;
      return ta - tb;
    });
  } else if (sortMode === 'never_run') {
    sorted = sorted.filter(f => !f.last_run).concat(sorted.filter(f => !!f.last_run));
  }

  // Populate tags filter
  const tagFilter = document.getElementById('flows-tag-filter');
  if (tagFilter && flows === _allFlows) {
    const currentVal = tagFilter.value;
    const allTags = new Set();
    _allFlows.forEach(f => (f.tags || []).forEach(t => allTags.add(t)));
    tagFilter.innerHTML = '<option value="">All Tags</option>';
    Array.from(allTags).sort().forEach(tag => {
      tagFilter.innerHTML += `<option value="${tag}">${tag}</option>`;
    });
    tagFilter.value = currentVal;
  }

  // Group by folder
  const groups = {};
  sorted.forEach(f => {
    const g = f.group || "General";
    if (!groups[g]) groups[g] = [];
    groups[g].push(f);
  });

  const savedGroupState = _getGroupsState();
  Object.keys(groups).sort().forEach(gName => {
    const groupContainer = document.createElement('details');
    groupContainer.className = 'flow-group';
    groupContainer.dataset.group = gName;
    const isCoreGroup = gName.startsWith('Companion ·');
    groupContainer.open = savedGroupState[gName] !== undefined ? Boolean(savedGroupState[gName]) : !isCoreGroup;
    groupContainer.style.marginBottom = '6px';
    groupContainer.addEventListener('toggle', () => _setGroupState(gName, groupContainer.open));
    
    const gItems = groups[gName];
    const gIds = gItems.map(x => x.id);
    const enabledCnt = gItems.filter(x => x.enabled !== false).length;
    const totalCnt = gItems.length;
    const allOn = totalCnt > 0 && enabledCnt === totalCnt;
    const noneOn = enabledCnt === 0;
    const cntCls = allOn ? 'all-on' : (noneOn ? '' : 'partial');
    const ledCls = allOn ? 'armed' : (noneOn ? '' : 'partial');
    const togIcon = allOn ? 'fa-toggle-on' : 'fa-toggle-off';
    const togCls = allOn ? 'is-on' : (noneOn ? 'is-off' : 'is-partial');
    const nextEnable = !allOn;

    const summary = document.createElement('summary');
    summary.className = 'flow-group-summary';
    summary.dataset.group = gName;
    summary.innerHTML = `
      <i class="fas fa-chevron-right flow-group-chev"></i>
      <span class="flow-group-led ${ledCls}" data-group-led="${gName.replace(/"/g, '&quot;')}" title="${enabledCnt}/${totalCnt} armed"></span>
      <span class="flow-group-title" title="${gName.replace(/"/g, '&quot;')}">${gName}</span>
      <span class="flow-group-count ${cntCls}" data-group-count="${gName.replace(/"/g, '&quot;')}">${enabledCnt}/${totalCnt}</span>
      <span class="flow-group-actions">
        <button type="button" class="fg-btn fg-run" title="Run all flows in ${gName.replace(/"/g, '&quot;')}"><i class="fas fa-play"></i></button>
        <button type="button" class="fg-btn fg-stop" data-group-stop="${gName.replace(/"/g, '&quot;')}" title="Stop all active flows in ${gName.replace(/"/g, '&quot;')}" style="display:none;"><i class="fas fa-stop"></i></button>
        <button type="button" class="fg-btn fg-toggle ${togCls}" title="${nextEnable ? 'Enable (Arm) all in group' : 'Disable (Off) all in group'}"><i class="fas ${togIcon}"></i></button>
      </span>
    `;
    const gRunBtn = summary.querySelector('.fg-run');
    const gStopBtn = summary.querySelector('.fg-stop');
    const gTogBtn = summary.querySelector('.fg-toggle');
    if (gRunBtn) gRunBtn.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); window.runGroupFlows(gName, gIds); });
    if (gStopBtn) gStopBtn.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); window.stopGroupFlows(gName, gIds); });
    if (gTogBtn) gTogBtn.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); window.toggleGroupEnabled(gName, gIds, nextEnable); });
    groupContainer.appendChild(summary);

    const groupList = document.createElement('div');
    groupList.className = 'flow-group-list';
    groupList.style.paddingLeft = '10px';
    groupList.style.marginTop = '4px';
    groupList.style.display = 'flex';
    groupList.style.flexDirection = 'column';
    groupList.style.gap = '4px';

    groups[gName].forEach(f => {
      const el = document.createElement('div');
      el.className = 'flow-item' + (f.id === currentFlowId ? ' active' : '');
      el.dataset.id = f.id;
      el.dataset.enabled = f.enabled ? 'true' : 'false';
      el.dataset.topic = f.topic || '';
      el.dataset.triggerType = f.trigger_type || 'manual';
      el.dataset.group = gName;
      el.draggable = true;
      const tooltip = [
        f.description ? f.description : null,
        f.is_pack_flow ? `Flow Pack: ${f.source_pack_name || f.source_pack_id}${f.is_overridden_pack ? ' (edited locally)' : ' (read-only default)'}` : null,
        `Trigger: ${f.trigger_type}${f.trigger_expr?' ('+f.trigger_expr+')':''}`,
        `Steps: ${f.step_count}`,
        `Tags: ${(f.tags && f.tags.length) ? f.tags.join(', ') : 'None'}`,
        `Last Run: ${f.last_run ? new Date(f.last_run).toLocaleString() : 'Never'}`
      ].filter(x=>x).join('\n');
      const packPill = f.is_pack_flow
        ? (f.is_core_builtin && !f.is_overridden_pack
            ? `<span style="font-size:.58rem;padding:1px 5px;border-radius:999px;border:1px solid rgba(168,85,247,.45);color:#c084fc;background:rgba(168,85,247,.12);flex-shrink:0;" title="Built-in Proactive Companion rule (save creates local override)">Core</span>`
            : `<span style="font-size:.58rem;padding:1px 5px;border-radius:999px;border:1px solid rgba(14,165,233,.45);color:#38bdf8;background:rgba(14,165,233,.12);flex-shrink:0;" title="${f.is_overridden_pack ? 'Edited locally (reset reverts to default)' : 'From Flow Pack: ' + (f.source_pack_name || f.source_pack_id)}">${f.is_overridden_pack ? 'Edited' : 'Pack'}</span>`)
        : '';
      
      el.title = tooltip;
      if (_sidebarViewMode === 'compact') {
        el.innerHTML = `
          <div style="display:flex; align-items:center; width:100%; gap:.4rem; min-width:0; overflow:hidden;">
            <span class="flow-drag-handle" style="cursor:grab; opacity:0.4; font-size:.8rem; flex-shrink:0;">⠿</span>
            <span class="flow-status-indicator ${f.enabled ? 'enabled' : 'disabled'}" style="flex-shrink:0;"></span>
            <span class="flow-item-name--compact" onmouseenter="(function(el){const inner=el.querySelector('span');if(inner){const overflow=inner.scrollWidth-el.offsetWidth;el.style.setProperty('--hc-overflow',(-Math.max(overflow,0)-8)+'px');}})(this)"><span>${f.name}</span></span>
            ${packPill}
            <div style="display:flex; align-items:center; margin-left:4px; position:relative; flex-shrink:0; min-width:74px; justify-content:flex-end; gap:2px;">
              <span class="flow-run-text-status flow-run-text-status-compact" style="color:var(--flows-success);">Stopped</span>
              <button type="button" class="flow-item-play compact-btn" title="Run flow" data-flow-id="${f.id}"><i class="fas fa-play"></i></button>
              <button type="button" class="flow-item-pause" title="Pause / Resume flow" data-flow-id="${f.id}" style="display:none;"><i class="fas fa-pause"></i></button>
              <button type="button" class="flow-item-stop" title="Stop (Kill) this flow" data-flow-id="${f.id}" style="display:none;"><i class="fas fa-stop"></i></button>
              <button type="button" class="flow-item-dup compact-btn" title="Duplicate flow" data-flow-id="${f.id}"><i class="fas fa-copy"></i></button>
              ${f.is_overridden_pack ? `<button type="button" class="flow-item-reset compact-btn" title="Reset to Flow Pack default" data-flow-id="${f.id}"><i class="fas fa-rotate-left"></i></button>` : ''}
              <button type="button" class="flow-item-toggle compact-btn" data-flow-id="${f.id}" data-enabled="${f.enabled ? 'true' : 'false'}" title="${f.enabled ? 'Disable flow' : 'Enable flow'}">
                <i class="fas ${f.enabled ? 'fa-toggle-on' : 'fa-toggle-off'}"></i>
              </button>
              <button type="button" class="flow-item-del compact-btn" data-flow-id="${f.id}" title="${f.is_overridden_pack ? 'Reset to Pack Default' : 'Delete flow'}"><i class="fas fa-trash"></i></button>
            </div>
          </div>`;
      } else {
        el.innerHTML = `
          <span class="flow-drag-handle" title="${window.t('flows_drag_to_reorder')}">⠿</span>
          <div class="flow-item-name">
            <span class="flow-status-indicator ${f.enabled ? 'enabled' : 'disabled'}"></span>
            ${f.name} ${packPill}
          </div>
          <div class="flow-item-meta" style="flex-wrap:wrap; margin-top:2px;">
            <span><i class="fas fa-bolt" style="font-size:.6rem"></i> ${f.trigger_type}${f.trigger_expr?' ('+f.trigger_expr+')':''}</span>
            <span>${f.step_count} steps</span>
            <span>${f.last_run ? '<i class="fas fa-history" style="font-size:.6rem; color:var(--flows-accent);"></i>' : '<i class="fas fa-minus-circle" style="font-size:.6rem; color:var(--flows-muted);"></i>'} ${f.last_run ? new Date(f.last_run).toLocaleString() : 'Never'}</span>
            <span class="flow-run-text-status" style="font-weight:700; font-size:0.6rem; color:var(--flows-success); text-transform:uppercase;">Stopped</span>
            ${(f.tags && f.tags.length > 0) ? `<span style="color:var(--flows-accent); font-size:0.6rem;">[${f.tags.join(', ')}]</span>` : ''}
            <button type="button" class="flow-item-play" title="Run flow" data-flow-id="${f.id}"><i class="fas fa-play"></i></button>
            <button type="button" class="flow-item-pause" title="Pause / Resume flow" data-flow-id="${f.id}" style="display:none;"><i class="fas fa-pause"></i></button>
            <button type="button" class="flow-item-stop" title="Stop (Kill) this flow" data-flow-id="${f.id}" style="display:none;"><i class="fas fa-stop"></i></button>
            <button type="button" class="flow-item-dup" title="Duplicate flow" data-flow-id="${f.id}"><i class="fas fa-copy"></i></button>
            ${f.is_overridden_pack ? `<button type="button" class="flow-item-reset" title="Reset to Flow Pack default" data-flow-id="${f.id}"><i class="fas fa-rotate-left"></i></button>` : ''}
            <button class="flow-item-toggle" title="${f.enabled ? 'Disable flow' : 'Enable flow'}" data-flow-id="${f.id}" data-enabled="${f.enabled ? 'true' : 'false'}">
              <i class="fas ${f.enabled ? 'fa-toggle-on' : 'fa-toggle-off'}"></i>
            </button>
            <button class="flow-item-del" title="${window.t('flows_delete_flow')}" data-flow-id="${f.id}"><i class="fas fa-trash"></i></button>
          </div>`;
      }
      const playBtn = el.querySelector('.flow-item-play');
      if (playBtn) playBtn.addEventListener('click', e => {
        e.stopPropagation();
        if (typeof window.runFlowById === 'function') window.runFlowById(f.id);
      });
      const pauseBtn = el.querySelector('.flow-item-pause');
      if (pauseBtn) pauseBtn.addEventListener('click', e => {
        e.stopPropagation();
        if (typeof window.togglePauseFlowById === 'function') window.togglePauseFlowById(f.id);
      });
      const stopBtn = el.querySelector('.flow-item-stop');
      if (stopBtn) stopBtn.addEventListener('click', e => {
        e.stopPropagation();
        if (typeof window.stopFlowById === 'function') window.stopFlowById(f.id);
      });
      const dupBtn = el.querySelector('.flow-item-dup');
      if (dupBtn) dupBtn.addEventListener('click', e => {
        e.stopPropagation();
        duplicateFlowById(f.id);
      });
      const resetBtn = el.querySelector('.flow-item-reset');
      if (resetBtn) resetBtn.addEventListener('click', e => {
        e.stopPropagation();
        resetPackFlowById(f.id, f.name);
      });
      el.querySelector('.flow-item-del').addEventListener('click', e => {
        e.stopPropagation();
        if (f.is_overridden_pack) resetPackFlowById(f.id, f.name);
        else deleteFlowById(f.id, f.name);
      });
      el.querySelector('.flow-item-toggle').addEventListener('click', async e => {
        e.stopPropagation();
        const btn = e.currentTarget;
        const flowId = btn.dataset.flowId;
        const isEnabled = btn.dataset.enabled === 'true';
        const action = isEnabled ? 'disable' : 'enable';
        btn.style.opacity = '0.4';
        try {
          const r = await fetch(`/api/flows/${flowId}/${action}`, { method: 'POST' });
          const d = await r.json();
          if (!d.ok) throw new Error(d.error);
          // Update local _allFlows state & re-apply badges/group counts
          const flowObj = _allFlows.find(x => x.id === flowId);
          if (flowObj) flowObj.enabled = !isEnabled;
          btn.dataset.enabled = isEnabled ? 'false' : 'true';
          btn.title = isEnabled ? 'Enable flow' : 'Disable flow';
          btn.querySelector('i').className = `fas ${isEnabled ? 'fa-toggle-off' : 'fa-toggle-on'}`;
          el.dataset.enabled = isEnabled ? 'false' : 'true';
          if (typeof _applyRunningBadges === 'function') _applyRunningBadges(_lastKnownRunning);
          if (d.companion_synced > 0) _broadcastFlowsRulesChanged();
          toast('ok', `Flow ${isEnabled ? 'disabled (OFF)' : 'armed (ON)'}.`);
        } catch(err) {
          toast('error', 'Could not toggle flow: ' + err.message);
        } finally {
          btn.style.opacity = '1';
        }
      });
      el.addEventListener('click', e => {
        if (e.target.closest('.flow-drag-handle') || e.target.closest('.flow-item-del') || e.target.closest('.flow-item-toggle') || e.target.closest('.flow-item-play') || e.target.closest('.flow-item-pause') || e.target.closest('.flow-item-stop') || e.target.closest('.flow-item-dup') || e.target.closest('.flow-item-reset')) return;
        selectFlow(f.id);
      });
      groupList.appendChild(el);
    });
    groupContainer.appendChild(groupList);
    list.appendChild(groupContainer);
  });

  // Re-apply current running state on the new DOM
  _applyRunningBadges(_lastKnownRunning);

  initSidebarDragSort();
}

function filterFlowsList() {
  const query = (document.getElementById('flows-search-input')?.value || '').toLowerCase();
  const tag = document.getElementById('flows-tag-filter')?.value || '';
  const state = document.getElementById('flows-state-filter')?.value || '';
  const runningMap = (typeof _lastKnownRunning !== 'undefined' && _lastKnownRunning) || {};

  let filtered = _allFlows.filter(f => {
    const matchQuery = !query || (f.name && f.name.toLowerCase().includes(query)) || (f.id && f.id.toLowerCase().includes(query)) || (f.group && f.group.toLowerCase().includes(query));
    const matchTag = !tag || (f.tags && f.tags.includes(tag));
    let matchState = true;
    if (state === 'running') matchState = Boolean(runningMap[f.id]);
    else if (state === 'enabled') matchState = f.enabled !== false;
    else if (state === 'disabled') matchState = f.enabled === false;
    else if (state === 'pack') matchState = Boolean(f.is_pack_flow && !f.is_core_builtin);
    else if (state === 'core') matchState = Boolean(f.is_core_builtin);
    else if (state === 'companion') matchState = (f.group === 'Proactive Companion') || String(f.group || '').startsWith('Companion ·') || (Array.isArray(f.tags) && f.tags.includes('proactive'));
    return matchQuery && matchTag && matchState;
  });
  renderSidebar(filtered);
}

// ── Sidebar drag-to-reorder ───────────────────────────────────────
function initSidebarDragSort() {
  const list = document.getElementById('flows-list');
  if (!list) return;

  let dragSrc = null;

  list.querySelectorAll('.flow-item[draggable]').forEach(item => {
    item.addEventListener('dragstart', e => {
      dragSrc = item;
      item.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', item.dataset.id);
    });

    item.addEventListener('dragend', () => {
      item.classList.remove('dragging');
      list.querySelectorAll('.flow-item').forEach(el => {
        el.classList.remove('drag-over-top', 'drag-over-bottom');
      });
      dragSrc = null;
      // Save the new order
      const ids = [...list.querySelectorAll('.flow-item[data-id]')].map(el => el.dataset.id);
      saveOrder(ids);
    });

    item.addEventListener('dragover', e => {
      e.preventDefault();
      if (!dragSrc || dragSrc === item) return;
      e.dataTransfer.dropEffect = 'move';
      list.querySelectorAll('.flow-item').forEach(el => {
        el.classList.remove('drag-over-top', 'drag-over-bottom');
      });
      const rect = item.getBoundingClientRect();
      const mid  = rect.top + rect.height / 2;
      if (e.clientY < mid) {
        item.classList.add('drag-over-top');
      } else {
        item.classList.add('drag-over-bottom');
      }
    });

    item.addEventListener('dragleave', () => {
      item.classList.remove('drag-over-top', 'drag-over-bottom');
    });

    item.addEventListener('drop', e => {
      e.preventDefault();
      if (!dragSrc || dragSrc === item) return;
      const rect = item.getBoundingClientRect();
      const mid  = rect.top + rect.height / 2;
      if (e.clientY < mid) {
        list.insertBefore(dragSrc, item);
      } else {
        item.after(dragSrc);
      }
      item.classList.remove('drag-over-top', 'drag-over-bottom');
    });
  });
}

// ── Flow Settings (Modal) ─────────────────────────────────────────

function _getActiveFlowMeta() {
  let flow = (typeof _allFlows !== 'undefined' && currentFlowId)
    ? _allFlows.find(f => f.id === currentFlowId)
    : null;
  if (!flow && typeof currentFlowData !== 'undefined' && currentFlowData && typeof currentFlowData === 'object') {
    flow = currentFlowData;
  }
  if (!flow && typeof cmEditor !== 'undefined' && cmEditor && typeof jsyaml !== 'undefined') {
    try {
      const parsed = jsyaml.load(cmEditor.getValue());
      if (parsed && typeof parsed === 'object') flow = parsed;
    } catch (_) {}
  }
  return flow || null;
}

function openFlowSettings() {
  const modal = document.getElementById('modal-flow-settings');
  if (!modal) {
    if (typeof toast === 'function') toast('error', 'Flow Settings modal not found.');
    return;
  }
  const flow = _getActiveFlowMeta();
  if (!flow && !currentFlowId) {
    if (typeof toast === 'function') toast('info', 'Select or create a flow first.');
    return;
  }
  const meta = flow || {};
  const tags = Array.isArray(meta.tags) ? meta.tags : (meta.tags ? [String(meta.tags)] : []);
  document.getElementById('fs-name').value = meta.name || currentFlowId || '';
  document.getElementById('fs-group').value = meta.group || '';
  document.getElementById('fs-tags').value = tags.join(', ');
  document.getElementById('fs-description').value = meta.description || '';
  modal.classList.add('open');
}

function closeFlowSettings() {
  const modal = document.getElementById('modal-flow-settings');
  if (modal) modal.classList.remove('open');
}

function saveFlowSettings() {
  if (!currentFlowId && (!cmEditor || !cmEditor.getValue().trim())) return;
  const newName = document.getElementById('fs-name').value.trim();
  const newGroup = document.getElementById('fs-group').value.trim();
  const newTags = document.getElementById('fs-tags').value.split(',').map(t => t.trim()).filter(t => t);
  const newDesc = document.getElementById('fs-description').value.trim();

  if (typeof syncCanvasToYaml === 'function') syncCanvasToYaml();
  if (!cmEditor) { toast('error', 'Editor not ready.'); return; }

  let yamlStr = cmEditor.getValue();
  try {
    const flowObj = jsyaml.load(yamlStr) || {};
    if (newName) flowObj.name = newName;
    if (newGroup) flowObj.group = newGroup; else delete flowObj.group;
    if (newTags.length > 0) flowObj.tags = newTags; else delete flowObj.tags;
    if (newDesc) flowObj.description = newDesc; else delete flowObj.description;
    yamlStr = jsyaml.dump(flowObj, { indent: 2, lineWidth: -1 });
    cmEditor.setValue(yamlStr);

    // Reflect changes immediately in toolbar and in-memory state
    if (typeof currentFlowData !== 'undefined' && currentFlowData && typeof currentFlowData === 'object') {
      if (newName) currentFlowData.name = newName;
      if (newGroup) currentFlowData.group = newGroup; else delete currentFlowData.group;
      if (newTags.length > 0) currentFlowData.tags = newTags; else delete currentFlowData.tags;
      if (newDesc) currentFlowData.description = newDesc; else delete currentFlowData.description;
    }
    const tlInput = document.getElementById('flow-title');
    if (tlInput && newName) tlInput.value = newName;
    if (typeof _allFlows !== 'undefined' && currentFlowId) {
      const idx = _allFlows.findIndex(f => f.id === currentFlowId);
      if (idx !== -1) {
        if (newName) _allFlows[idx].name = newName;
        _allFlows[idx].group = newGroup || 'General';
        _allFlows[idx].tags = newTags;
        _allFlows[idx].description = newDesc;
      }
    }

    closeFlowSettings();
    saveCurrentFlow(false);
  } catch(e) {
    toast('error', 'Could not apply settings: ' + e.message);
  }
}

window.openFlowSettings = openFlowSettings;
window.closeFlowSettings = closeFlowSettings;
window.saveFlowSettings = saveFlowSettings;
