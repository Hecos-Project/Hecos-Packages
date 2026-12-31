// ── Flows Sidebar: Order, Render, Filter & Drag-Sort ─────────────────────────
// Group controls/resizer live in flows_sidebar_groups.js.
// Single-flow settings modal lives in flows_settings_modal.js.

const FLOWS_ORDER_KEY = 'hecos_flows_order';
const FLOWS_CAT_FILTER_KEY = 'hecos_flows_sidebar_cat_filter';

window.setFlowsSidebarCategory = function(cat) {
  try { localStorage.setItem(FLOWS_CAT_FILTER_KEY, String(cat || '')); } catch (_) {}
  filterFlowsList();
};

function _syncResetFiltersButton() {
  const btn = document.getElementById('btn-flows-reset-filters');
  if (!btn) return;
  const query = (document.getElementById('flows-search-input')?.value || '').trim();
  const state = document.getElementById('flows-state-filter')?.value || '';
  const tag = document.getElementById('flows-tag-filter')?.value || '';
  const category = document.getElementById('flows-category-filter')?.value || '';
  const sortVal = document.getElementById('flows-sort-order')?.value || 'custom';
  const hasAny = Boolean(query || state || tag || category || (sortVal && sortVal !== 'custom'));
  btn.disabled = !hasAny;
  btn.classList.toggle('is-active', hasAny);
}

window.resetFlowsSidebarFilters = function() {
  const searchEl = document.getElementById('flows-search-input');
  const stateEl = document.getElementById('flows-state-filter');
  const tagEl = document.getElementById('flows-tag-filter');
  const catEl = document.getElementById('flows-category-filter');
  const sortEl = document.getElementById('flows-sort-order');
  if (searchEl) searchEl.value = '';
  if (stateEl) stateEl.value = '';
  if (tagEl) tagEl.value = '';
  if (catEl) catEl.value = '';
  if (sortEl) sortEl.value = 'custom';
  try { localStorage.removeItem(FLOWS_CAT_FILTER_KEY); } catch (_) {}
  filterFlowsList();
};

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
  return [...ranked, ...remaining];
}

let _sidebarViewMode = localStorage.getItem('flows_sidebar_view') || 'compact';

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
  const ok = await window.flowsConfirm({
    title: 'Reset to Pack Default',
    icon: 'fa-rotate-left',
    danger: true,
    message: `Reset "${flowName || flowId}" back to the Flow Pack default?\nYour local edits will be discarded.`,
    confirmLabel: 'Reset',
    cancelLabel: 'Cancel',
  });
  if (!ok) return;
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

async function loadFlowsList() {
  try {
    const res = await fetch('/api/flows/list');
    const d = await res.json();
    if (!d.ok) throw new Error(d.error);
    _allFlows = d.flows || [];
    if (typeof currentFlowId !== 'undefined' && currentFlowId && typeof currentFlowData !== 'undefined' && currentFlowData && window.HecosFlowsSync) {
      const fresh = _allFlows.find(x => x.id === currentFlowId);
      if (fresh && typeof fresh.enabled === 'boolean') {
        currentFlowData.enabled = fresh.enabled;
        window.HecosFlowsSync.renderTabTriggerBar(currentFlowData, { flowId: currentFlowId });
      }
    }
    _syncCategoryFilterOptions();
    filterFlowsList();
  } catch(e) { toast('error','Could not load flows: '+e.message); }
}

function renderSidebar(flows) {
  const list = document.getElementById('flows-list');
  const empty = document.getElementById('flows-sidebar-empty');
  if(!list) return;

  list.querySelectorAll('.flow-item, .flow-group, .flow-macro-folder').forEach(el => el.remove());

  const viewToggleBtn = document.getElementById('btn-flows-view-toggle');
  if (viewToggleBtn) {
    viewToggleBtn.innerHTML = _sidebarViewMode === 'compact' ? '<i class="fas fa-th-list"></i>' : '<i class="fas fa-list"></i>';
  }

  if (!flows.length && _allFlows.length === 0) {
    if(empty) empty.style.display='flex';
    return;
  }
  if(empty) empty.style.display = 'none';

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

  const tagFilter = document.getElementById('flows-tag-filter');
  if (tagFilter && tagFilter.options.length <= 1 && _allFlows.length) {
    const currentVal = tagFilter.value;
    const allTags = new Set();
    _allFlows.forEach(f => (f.tags || []).forEach(t => allTags.add(t)));
    tagFilter.innerHTML = '<option value="">All Tags</option>';
    Array.from(allTags).sort().forEach(tag => {
      tagFilter.innerHTML += `<option value="${tag}">${tag}</option>`;
    });
    tagFilter.value = currentVal;
  }

  const catFilterEl = document.getElementById('flows-category-filter');
  const activeCat = catFilterEl ? catFilterEl.value : '';
  const searchQuery = (document.getElementById('flows-search-input')?.value || '').trim();
  const stateFilterVal = (document.getElementById('flows-state-filter')?.value || '').trim();
  const tagFilterVal = (document.getElementById('flows-tag-filter')?.value || '').trim();
  const hasActiveFilter = Boolean(activeCat || searchQuery || stateFilterVal || tagFilterVal);

  const savedGroupState = _getGroupsState();

  function buildFlowEl(f, gName, opts = {}) {
    const inCustomFolder = opts.inCustomFolder || null;
    const el = document.createElement('div');
    el.className = 'flow-item' + (f.id === currentFlowId ? ' active' : '');
    el.dataset.id = f.id;
    el.dataset.enabled = f.enabled ? 'true' : 'false';
    el.dataset.topic = f.topic || '';
    el.dataset.triggerType = f.trigger_type || 'manual';
    el.dataset.group = gName;
    if (inCustomFolder) el.dataset.inCustomFolder = 'true';
    el.draggable = true;
    const tooltip = [
      f.description ? f.description : null,
      f.is_pack_flow ? `Flow Pack: ${f.source_pack_name || f.source_pack_id}${f.is_overridden_pack ? ' (edited locally)' : ' (read-only default)'}` : null,
      `Trigger: ${f.trigger_type}${f.trigger_expr?' ('+f.trigger_expr+')':''}`,
      `Steps: ${f.step_count}`,
      `Tags: ${(f.tags && f.tags.length) ? f.tags.join(', ') : 'None'}`,
      `Last Run: ${f.last_run ? new Date(f.last_run).toLocaleString() : 'Never'}`,
      'Tip: Ctrl+Click to multi-select & group into folders'
    ].filter(x=>x).join('\n');
    const packPill = f.is_pack_flow
      ? (f.is_core_builtin && !f.is_overridden_pack
          ? `<span style="font-size:.58rem;padding:1px 5px;border-radius:999px;border:1px solid rgba(168,85,247,.45);color:#c084fc;background:rgba(168,85,247,.12);flex-shrink:0;" title="Built-in Proactive Companion rule (save creates local override)">Core</span>`
          : `<span style="font-size:.58rem;padding:1px 5px;border-radius:999px;border:1px solid rgba(14,165,233,.45);color:#38bdf8;background:rgba(14,165,233,.12);flex-shrink:0;" title="${f.is_overridden_pack ? 'Edited locally (reset reverts to default)' : 'From Flow Pack: ' + (f.source_pack_name || f.source_pack_id)}">${f.is_overridden_pack ? 'Edited' : 'Pack'}</span>`)
      : '';

    const loopIconHtml = (window.HecosFlowsSync && typeof window.HecosFlowsSync.buildAutoLoopIconHtml === 'function')
      ? window.HecosFlowsSync.buildAutoLoopIconHtml(f)
      : '';
    const ejectBtnHtml = inCustomFolder
      ? `<button type="button" class="flow-item-eject compact-btn" title="Remove from folder" data-flow-id="${f.id}"><i class="fas fa-folder-minus"></i></button>`
      : '';
    const isFlowPinned = (window.HecosFlowsPinnedRecent && typeof window.HecosFlowsPinnedRecent.isPinned === 'function')
      ? window.HecosFlowsPinnedRecent.isPinned(f.id)
      : false;
    const pinBtnCompactHtml = `<button type="button" class="flow-item-pin compact-btn${isFlowPinned ? ' is-pinned' : ''}" title="${isFlowPinned ? 'Unpin flow' : 'Pin flow to top'}" data-flow-id="${f.id}"><i class="fas fa-thumbtack"></i></button>`;
    const pinBtnDetailHtml = `<button type="button" class="flow-item-pin${isFlowPinned ? ' is-pinned' : ''}" title="${isFlowPinned ? 'Unpin flow' : 'Pin flow to top'}" data-flow-id="${f.id}"><i class="fas fa-thumbtack"></i></button>`;

    el.title = tooltip;
    if (_sidebarViewMode === 'compact') {
      el.innerHTML = `
        <div style="display:flex; align-items:center; width:100%; gap:.4rem; min-width:0; overflow:hidden;">
          <span class="flow-drag-handle" style="cursor:grab; opacity:0.4; font-size:.8rem; flex-shrink:0;">⠿</span>
          <span class="flow-status-indicator ${f.enabled ? 'enabled' : 'disabled'}" style="flex-shrink:0;"></span>
          ${loopIconHtml}
          <span class="flow-item-name--compact" onmouseenter="(function(el){const inner=el.querySelector('span');if(inner){const overflow=inner.scrollWidth-el.offsetWidth;el.style.setProperty('--hc-overflow',(-Math.max(overflow,0)-8)+'px');}})(this)"><span>${f.name}</span></span>
          ${packPill}
          <div style="display:flex; align-items:center; margin-left:4px; position:relative; flex-shrink:0; min-width:74px; justify-content:flex-end; gap:2px;">
            <span class="flow-run-text-status flow-run-text-status-compact" style="color:var(--flows-success);">Stopped</span>
            <button type="button" class="flow-item-play compact-btn" title="Run flow" data-flow-id="${f.id}"><i class="fas fa-play"></i></button>
            <button type="button" class="flow-item-pause" title="Pause / Resume flow" data-flow-id="${f.id}" style="display:none;"><i class="fas fa-pause"></i></button>
            <button type="button" class="flow-item-stop" title="Stop (Kill) this flow" data-flow-id="${f.id}" style="display:none;"><i class="fas fa-stop"></i></button>
            ${ejectBtnHtml}
            ${pinBtnCompactHtml}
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
          ${loopIconHtml}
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
          ${ejectBtnHtml}
          ${pinBtnDetailHtml}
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
    const ejectBtn = el.querySelector('.flow-item-eject');
    if (ejectBtn) ejectBtn.addEventListener('click', e => {
      e.stopPropagation();
      if (window.HecosFlowsFolders) window.HecosFlowsFolders.unassignItems([], [f.id]);
    });
    const pinBtn = el.querySelector('.flow-item-pin');
    if (pinBtn) pinBtn.addEventListener('click', e => {
      e.stopPropagation();
      if (window.HecosFlowsPinnedRecent) window.HecosFlowsPinnedRecent.togglePin(f.id);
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
      btn.style.opacity = '0.4';
      try {
        if (window.HecosFlowsSync && typeof window.HecosFlowsSync.setFlowEnabled === 'function') {
          await window.HecosFlowsSync.setFlowEnabled(flowId, !isEnabled, { source: 'flows_sidebar' });
        } else {
          const action = isEnabled ? 'disable' : 'enable';
          const r = await fetch(`/api/flows/${flowId}/${action}`, { method: 'POST' });
          const d = await r.json();
          if (!d.ok) throw new Error(d.error);
          const flowObj = _allFlows.find(x => x.id === flowId);
          if (flowObj) flowObj.enabled = !isEnabled;
          btn.dataset.enabled = isEnabled ? 'false' : 'true';
          btn.title = isEnabled ? 'Enable flow' : 'Disable flow';
          btn.querySelector('i').className = `fas ${isEnabled ? 'fa-toggle-off' : 'fa-toggle-on'}`;
          el.dataset.enabled = isEnabled ? 'false' : 'true';
          if (typeof _applyRunningBadges === 'function') _applyRunningBadges(_lastKnownRunning);
          if (d.companion_synced > 0) _broadcastFlowsRulesChanged();
          toast('ok', `Flow ${isEnabled ? 'disabled (OFF)' : 'armed (ON)'}.`);
        }
      } catch(err) {
        toast('error', 'Could not toggle flow: ' + err.message);
      } finally {
        btn.style.opacity = '';
      }
    });
    el.addEventListener('click', e => {
      if (e.target.closest('.flow-drag-handle') || e.target.closest('.flow-item-del') || e.target.closest('.flow-item-toggle') || e.target.closest('.flow-item-play') || e.target.closest('.flow-item-pause') || e.target.closest('.flow-item-stop') || e.target.closest('.flow-item-dup') || e.target.closest('.flow-item-reset') || e.target.closest('.flow-item-eject') || e.target.closest('.flow-item-pin')) return;
      if (window.HecosFlowsSidebarFolders && window.HecosFlowsSidebarFolders.handleSelectionClick('flow', f.id, e)) return;
      selectFlow(f.id);
    });
    return el;
  }

  function buildGroupEl(groupObj, opts = {}) {
    const gName = groupObj.name;
    const displayName = groupObj.displayName || gName;
    const gItems = groupObj.items || [];
    const inCustomFolder = opts.inCustomFolder || null;
    const isInsideAuto = Boolean(opts.isInsideAuto);
    const forceOpen = Boolean(opts.forceOpen);

    const groupContainer = document.createElement('details');
    groupContainer.className = 'flow-group';
    groupContainer.dataset.group = gName;
    const isCoreGroup = gName.startsWith('Companion ·');
    const defaultOpen = isInsideAuto ? false : !isCoreGroup;
    groupContainer.open = forceOpen ? true : (savedGroupState[gName] !== undefined ? Boolean(savedGroupState[gName]) : defaultOpen);
    groupContainer.style.marginBottom = '5px';
    groupContainer.addEventListener('toggle', () => _setGroupState(gName, groupContainer.open));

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
    const escTitle = gName.replace(/"/g, '&quot;');

    const summary = document.createElement('summary');
    summary.className = 'flow-group-summary';
    summary.dataset.group = gName;
    summary.draggable = true;
    summary.innerHTML = `
      <i class="fas fa-chevron-right flow-group-chev"></i>
      <span class="flow-group-led ${ledCls}" data-group-led="${escTitle}" title="${enabledCnt}/${totalCnt} armed"></span>
      <span class="flow-group-title" title="${escTitle} (Ctrl+Click to select, or drag into a folder)">${displayName}</span>
      <span class="flow-group-count ${cntCls}" data-group-count="${escTitle}">${enabledCnt}/${totalCnt}</span>
      <span class="flow-group-actions">
        ${inCustomFolder ? `<button type="button" class="fg-btn fg-eject" title="Remove group from folder"><i class="fas fa-folder-minus"></i></button>` : ''}
        <button type="button" class="fg-btn fg-run" title="Run all flows in ${escTitle}"><i class="fas fa-play"></i></button>
        <button type="button" class="fg-btn fg-stop" data-group-stop="${escTitle}" title="Stop all active flows in ${escTitle}" style="display:none;"><i class="fas fa-stop"></i></button>
        <button type="button" class="fg-btn fg-toggle ${togCls}" title="${nextEnable ? 'Enable (Arm) all in group' : 'Disable (Off) all in group'}"><i class="fas ${togIcon}"></i></button>
      </span>
    `;

    summary.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      if (window.HecosFlowsSidebarFolders && window.HecosFlowsSidebarFolders.handleSelectionClick('group', gName, e)) return;
    });
    summary.addEventListener('dragstart', (e) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('application/x-hecos-flow-group', gName);
      if (inCustomFolder && window.HecosFlowsSidebarFolders) {
        window.HecosFlowsSidebarFolders.setRootDropZoneVisible(true);
      }
    });
    summary.addEventListener('dragend', () => {
      if (window.HecosFlowsSidebarFolders) {
        window.HecosFlowsSidebarFolders.setRootDropZoneVisible(false);
      }
    });

    const gEjectBtn = summary.querySelector('.fg-eject');
    const gRunBtn = summary.querySelector('.fg-run');
    const gStopBtn = summary.querySelector('.fg-stop');
    const gTogBtn = summary.querySelector('.fg-toggle');
    if (gEjectBtn) gEjectBtn.addEventListener('click', e => {
      e.preventDefault(); e.stopPropagation();
      if (window.HecosFlowsFolders) window.HecosFlowsFolders.unassignItems([gName], []);
    });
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

    gItems.forEach(f => groupList.appendChild(buildFlowEl(f, gName, { inCustomFolder: null })));
    groupContainer.appendChild(groupList);
    return groupContainer;
  }

  if (window.HecosFlowsPinnedRecent && typeof window.HecosFlowsPinnedRecent.render === 'function') {
    window.HecosFlowsPinnedRecent.render(_allFlows);
  }

  if (window.HecosFlowsFolders && window.HecosFlowsSidebarFolders) {
    const tree = window.HecosFlowsFolders.buildHierarchy(sorted, { showEmptyCustom: !hasActiveFilter });
    const renderOpts = { forceOpen: hasActiveFilter, buildGroupEl, buildFlowEl };
    tree.customFolders.forEach(m => list.appendChild(window.HecosFlowsSidebarFolders.buildMacroFolderElement(m, renderOpts)));
    tree.rootGroups.forEach(g => list.appendChild(buildGroupEl(g, { forceOpen: hasActiveFilter })));
    tree.autoFolders.forEach(m => list.appendChild(window.HecosFlowsSidebarFolders.buildMacroFolderElement(m, renderOpts)));
  } else {
    const groups = {};
    sorted.forEach(f => {
      const g = f.group || "General";
      if (!groups[g]) groups[g] = [];
      groups[g].push(f);
    });
    Object.keys(groups).sort().forEach(gName => {
      list.appendChild(buildGroupEl({ name: gName, displayName: gName, items: groups[gName] }, { forceOpen: hasActiveFilter }));
    });
  }

  _applyRunningBadges(_lastKnownRunning);
  if (window.HecosFlowsSidebarFolders) window.HecosFlowsSidebarFolders.syncSelectionUI();
  initSidebarDragSort();
}

function _syncCategoryFilterOptions() {
  const catFilter = document.getElementById('flows-category-filter');
  if (!catFilter) return;
  let savedCat = '';
  try { savedCat = localStorage.getItem(FLOWS_CAT_FILTER_KEY) || ''; } catch (_) {}
  const curVal = catFilter.value || savedCat;
  const counts = new Map();
  (_allFlows || []).forEach(f => {
    const g = f.group || 'General';
    counts.set(g, (counts.get(g) || 0) + 1);
  });
  catFilter.innerHTML = `<option value="">All Categories (${(_allFlows || []).length})</option>`;
  Array.from(counts.keys()).sort((a, b) => a.localeCompare(b)).forEach(g => {
    const opt = document.createElement('option');
    opt.value = g;
    opt.textContent = `${g} (${counts.get(g)})`;
    catFilter.appendChild(opt);
  });
  if (curVal && counts.has(curVal)) {
    catFilter.value = curVal;
  } else {
    catFilter.value = '';
    if (savedCat) { try { localStorage.removeItem(FLOWS_CAT_FILTER_KEY); } catch (_) {} }
  }
}

function filterFlowsList() {
  _syncResetFiltersButton();
  const query = (document.getElementById('flows-search-input')?.value || '').toLowerCase();
  const tag = document.getElementById('flows-tag-filter')?.value || '';
  const state = document.getElementById('flows-state-filter')?.value || '';
  const category = document.getElementById('flows-category-filter')?.value || '';
  const runningMap = (typeof _lastKnownRunning !== 'undefined' && _lastKnownRunning) || {};
  const actObj = (typeof _lastKnownActivity !== 'undefined' && _lastKnownActivity) || {};
  const byFlow = actObj.by_flow || {};
  const byTopic = actObj.by_topic || {};

  let filtered = _allFlows.filter(f => {
    const fGroup = f.group || 'General';
    const matchCategory = !category || fGroup === category;
    const matchQuery = !query || (f.name && f.name.toLowerCase().includes(query)) || (f.id && f.id.toLowerCase().includes(query)) || (fGroup.toLowerCase().includes(query));
    const matchTag = !tag || (f.tags && f.tags.includes(tag));
    let matchState = true;
    if (state === 'running') {
      const af = byFlow[f.id] || null;
      const at = f.topic ? (byTopic[f.topic] || null) : null;
      const act = (at && (!af || (at.last_ts || 0) >= (af.last_ts || 0))) ? at : af;
      matchState = Boolean(runningMap[f.id]) || Boolean(act && act.in_afterglow);
    }
    else if (state === 'enabled') matchState = f.enabled !== false;
    else if (state === 'disabled') matchState = f.enabled === false;
    else if (state === 'pack') matchState = Boolean(f.is_pack_flow && !f.is_core_builtin);
    else if (state === 'core') matchState = Boolean(f.is_core_builtin);
    else if (state === 'companion') matchState = (f.group === 'Proactive Companion') || String(f.group || '').startsWith('Companion ·') || (Array.isArray(f.tags) && f.tags.includes('proactive'));
    return matchCategory && matchQuery && matchTag && matchState;
  });
  renderSidebar(filtered);
}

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
      e.dataTransfer.setData('application/x-hecos-flow-item', item.dataset.id);
      if (item.dataset.inCustomFolder === 'true' && window.HecosFlowsSidebarFolders) {
        window.HecosFlowsSidebarFolders.setRootDropZoneVisible(true);
      }
    });

    item.addEventListener('dragend', () => {
      item.classList.remove('dragging');
      list.querySelectorAll('.flow-item').forEach(el => {
        el.classList.remove('drag-over-top', 'drag-over-bottom');
      });
      if (window.HecosFlowsSidebarFolders) {
        window.HecosFlowsSidebarFolders.setRootDropZoneVisible(false);
      }
      dragSrc = null;
      const ids = [...list.querySelectorAll('.flow-item[data-id]')].map(el => el.dataset.id);
      saveOrder(ids);
    });

    item.addEventListener('dragover', e => {
      if (!dragSrc || dragSrc === item || dragSrc.parentElement !== item.parentElement) return;
      e.preventDefault();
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
      if (!dragSrc || dragSrc === item || dragSrc.parentElement !== item.parentElement) return;
      e.preventDefault();
      const rect = item.getBoundingClientRect();
      const mid  = rect.top + rect.height / 2;
      if (e.clientY < mid) {
        item.parentElement.insertBefore(dragSrc, item);
      } else {
        item.after(dragSrc);
      }
      item.classList.remove('drag-over-top', 'drag-over-bottom');
    });
  });
}

// ── Live Cross-Tab Sync (Flows Tab Bar ↔ Flows Sidebar ↔ Central Hub ↔ Panic Freeze) ──
(function _bindFlowsStudioStateSync() {
  if (window._flowsStudioStateSyncBound || !window.HecosFlowsSync) return;
  window._flowsStudioStateSyncBound = true;

  function _syncYamlEnabledLine(targetEnabled) {
    try {
      if (typeof cmEditor === 'undefined' || !cmEditor) return;
      const cur = cmEditor.getValue();
      if (!cur || !cur.trim()) return;
      const desired = targetEnabled ? 'true' : 'false';
      let next = cur;
      if (/^enabled\s*:/m.test(cur)) {
        next = cur.replace(/^enabled\s*:\s*(true|false)\b/m, `enabled: ${desired}`);
      } else {
        next = cur.replace(/^(name\s*:[^\n]*\n)/m, `$1enabled: ${desired}\n`);
      }
      if (next !== cur) {
        const scrollInfo = cmEditor.getScrollInfo();
        cmEditor.setValue(next);
        cmEditor.scrollTo(scrollInfo.left, scrollInfo.top);
      }
    } catch (_) {}
  }

  function _refreshSidebarLoopIcon(el, flowObj) {
    if (!el || !flowObj || !window.HecosFlowsSync) return;
    const ind = el.querySelector('.flw-loop-ind');
    if (!ind) return;
    const frozen = window.HecosFlowsSync.isFrozen();
    const info = window.HecosFlowsSync.describeTrigger(flowObj);
    const stateCls = frozen ? 'is-frozen' : (info.enabled ? 'is-armed' : 'is-off');
    ind.className = `flw-loop-ind ${stateCls}`;
    ind.title = info.tooltip;
    const ic = ind.querySelector('i');
    if (ic) ic.className = `fas ${frozen ? 'fa-snowflake' : 'fa-arrows-spin'}`;
  }

  function _applySingleFlowEnabledLocal(flowId, enabled) {
    const flowObj = (_allFlows || []).find(x => x.id === flowId);
    if (flowObj) flowObj.enabled = Boolean(enabled);

    const el = document.querySelector(`#flows-list .flow-item[data-id="${CSS.escape(flowId)}"]`);
    if (el) {
      el.dataset.enabled = enabled ? 'true' : 'false';
      const togBtn = el.querySelector('.flow-item-toggle');
      if (togBtn) {
        togBtn.dataset.enabled = enabled ? 'true' : 'false';
        togBtn.title = enabled ? 'Disable flow' : 'Enable flow';
        const ic = togBtn.querySelector('i');
        if (ic) ic.className = `fas ${enabled ? 'fa-toggle-on' : 'fa-toggle-off'}`;
      }
      if (flowObj) _refreshSidebarLoopIcon(el, flowObj);
    }

    if (typeof currentFlowId !== 'undefined' && currentFlowId === flowId && typeof currentFlowData !== 'undefined' && currentFlowData) {
      currentFlowData.enabled = Boolean(enabled);
      _syncYamlEnabledLine(Boolean(enabled));
      window.HecosFlowsSync.renderTabTriggerBar(currentFlowData, { flowId: currentFlowId });
    }
  }

  window.HecosFlowsSync.onSync((msg) => {
    if (!msg || !msg.type) return;

    if (msg.type === 'flow_toggle' && msg.flow_id) {
      _applySingleFlowEnabledLocal(msg.flow_id, Boolean(msg.enabled));
      if (typeof _applyRunningBadges === 'function') _applyRunningBadges(_lastKnownRunning);
      if (msg.companion_synced > 0 && typeof window.refreshFlowsCompanionBadge === 'function') {
        window.refreshFlowsCompanionBadge();
      }
      return;
    }

    if (msg.type === 'group_toggle' && Array.isArray(msg.flow_ids)) {
      msg.flow_ids.forEach((fid) => _applySingleFlowEnabledLocal(fid, Boolean(msg.enabled)));
      if (typeof _applyRunningBadges === 'function') _applyRunningBadges(_lastKnownRunning);
      if (typeof window.refreshFlowsCompanionBadge === 'function') window.refreshFlowsCompanionBadge();
      return;
    }

    if (msg.type === 'freeze_changed') {
      (_allFlows || []).forEach((f) => {
        const el = document.querySelector(`#flows-list .flow-item[data-id="${CSS.escape(f.id)}"]`);
        if (el) _refreshSidebarLoopIcon(el, f);
      });
      if (typeof currentFlowId !== 'undefined' && currentFlowId && typeof currentFlowData !== 'undefined' && currentFlowData) {
        window.HecosFlowsSync.renderTabTriggerBar(currentFlowData, { flowId: currentFlowId, frozen: Boolean(msg.frozen) });
      }
      return;
    }

    if (msg.type === 'flows_changed' && msg.fromRemote) {
      if (typeof loadFlowsList === 'function') loadFlowsList();
    }
  });
})();
