// ── Flows Sidebar: Filter, Category Sync, Reset & Sort Helpers ───────────────

const FLOWS_ORDER_KEY = 'hecos_flows_order';
const FLOWS_CAT_FILTER_KEY = 'hecos_flows_sidebar_cat_filter';
const FLOWS_SORT_ORDER_KEY = 'hecos_flows_sort_order';
let _flowsSortOrderRestored = false;

window.setFlowsSidebarCategory = function(cat) {
  try { localStorage.setItem(FLOWS_CAT_FILTER_KEY, String(cat || '')); } catch (_) {}
  filterFlowsList();
};

window.setFlowsSortOrder = function(sortMode) {
  const mode = String(sortMode || 'custom');
  try { localStorage.setItem(FLOWS_SORT_ORDER_KEY, mode); } catch (_) {}
  filterFlowsList();
};

function _restoreSortOrderOnce() {
  if (_flowsSortOrderRestored) return;
  _flowsSortOrderRestored = true;
  const sortEl = document.getElementById('flows-sort-order');
  if (!sortEl) return;
  let saved = '';
  try { saved = localStorage.getItem(FLOWS_SORT_ORDER_KEY) || ''; } catch (_) {}
  if (saved && Array.from(sortEl.options).some(opt => opt.value === saved)) {
    sortEl.value = saved;
  } else if (saved) {
    try { localStorage.removeItem(FLOWS_SORT_ORDER_KEY); } catch (_) {}
  }
}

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
  try { localStorage.removeItem(FLOWS_SORT_ORDER_KEY); } catch (_) {}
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

function _sortSidebarFlows(flows, sortMode) {
  let sorted = [...flows];
  if (sortMode === 'custom') {
    sorted = sortFlowsByOrder(sorted);
  } else if (sortMode === 'name') {
    sorted.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  } else if (sortMode === 'updated') {
    sorted.sort((a, b) => new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0));
  } else if (sortMode === 'created') {
    sorted.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
  } else if (sortMode === 'opens_desc') {
    sorted.sort((a, b) => {
      const diff = (Number(b.open_count) || 0) - (Number(a.open_count) || 0);
      if (diff !== 0) return diff;
      const td = new Date(b.last_opened || 0).getTime() - new Date(a.last_opened || 0).getTime();
      if (td !== 0) return td;
      return (a.name || '').localeCompare(b.name || '');
    });
  } else if (sortMode === 'opens_asc') {
    sorted.sort((a, b) => {
      const diff = (Number(a.open_count) || 0) - (Number(b.open_count) || 0);
      if (diff !== 0) return diff;
      return (a.name || '').localeCompare(b.name || '');
    });
  } else if (sortMode === 'runs_desc') {
    sorted.sort((a, b) => {
      const diff = (Number(b.run_count) || 0) - (Number(a.run_count) || 0);
      if (diff !== 0) return diff;
      const td = new Date(b.last_run || 0).getTime() - new Date(a.last_run || 0).getTime();
      if (td !== 0) return td;
      return (a.name || '').localeCompare(b.name || '');
    });
  } else if (sortMode === 'runs_asc') {
    sorted.sort((a, b) => {
      const diff = (Number(a.run_count) || 0) - (Number(b.run_count) || 0);
      if (diff !== 0) return diff;
      return (a.name || '').localeCompare(b.name || '');
    });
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
  return sorted;
}

function _sidebarGroupTimestamp(items, sortMode) {
  if (!Array.isArray(items) || !items.length) return 0;
  if (sortMode === 'updated') {
    return Math.max(...items.map(f => new Date(f.updated_at || f.created_at || 0).getTime() || 0));
  }
  if (sortMode === 'created') {
    return Math.max(...items.map(f => new Date(f.created_at || 0).getTime() || 0));
  }
  if (sortMode === 'last_run_desc') {
    return Math.max(...items.map(f => new Date(f.last_run || 0).getTime() || 0));
  }
  if (sortMode === 'last_run_asc') {
    return Math.min(...items.map(f => (f.last_run ? new Date(f.last_run).getTime() : Infinity)));
  }
  return 0;
}

function _sidebarGroupUsageSum(items, sortMode) {
  if (!Array.isArray(items) || !items.length) return 0;
  if (sortMode === 'opens_desc' || sortMode === 'opens_asc') {
    return items.reduce((acc, f) => acc + (Number(f.open_count) || 0), 0);
  }
  if (sortMode === 'runs_desc' || sortMode === 'runs_asc') {
    return items.reduce((acc, f) => acc + (Number(f.run_count) || 0), 0);
  }
  return 0;
}

function _sortSidebarGroupsByMode(groupObjs, sortMode) {
  if (sortMode === 'updated' || sortMode === 'created' || sortMode === 'last_run_desc') {
    return [...groupObjs].sort((a, b) => _sidebarGroupTimestamp(b.items, sortMode) - _sidebarGroupTimestamp(a.items, sortMode));
  }
  if (sortMode === 'last_run_asc') {
    return [...groupObjs].sort((a, b) => _sidebarGroupTimestamp(a.items, sortMode) - _sidebarGroupTimestamp(b.items, sortMode));
  }
  if (sortMode === 'opens_desc' || sortMode === 'runs_desc') {
    return [...groupObjs].sort((a, b) => {
      const diff = _sidebarGroupUsageSum(b.items, sortMode) - _sidebarGroupUsageSum(a.items, sortMode);
      if (diff !== 0) return diff;
      return (a.displayName || a.name || '').localeCompare(b.displayName || b.name || '');
    });
  }
  if (sortMode === 'opens_asc' || sortMode === 'runs_asc') {
    return [...groupObjs].sort((a, b) => {
      const diff = _sidebarGroupUsageSum(a.items, sortMode) - _sidebarGroupUsageSum(b.items, sortMode);
      if (diff !== 0) return diff;
      return (a.displayName || a.name || '').localeCompare(b.displayName || b.name || '');
    });
  }
  return groupObjs;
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
  _restoreSortOrderOnce();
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

