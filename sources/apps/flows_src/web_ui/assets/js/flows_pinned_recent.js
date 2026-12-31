/**
 * flows_pinned_recent.js
 * ======================
 * Lightweight, zero-backend Pinned & Recently Opened flows sections
 * rendered at the top of the Hecos Flows sidebar (`localStorage` persisted).
 */
(function () {
  'use strict';

  if (window.HecosFlowsPinnedRecent) return;

  const LS_PINNED = 'hecos_flows_pinned_ids';
  const LS_RECENT = 'hecos_flows_recent_ids';
  const LS_OPEN_PIN = 'hecos_flows_sec_pinned_open';
  const LS_OPEN_REC = 'hecos_flows_sec_recent_open';
  const MAX_RECENT = 5;

  function _readArr(key) {
    try {
      const v = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()) : [];
    } catch (_) {
      return [];
    }
  }

  function _writeArr(key, arr) {
    try { localStorage.setItem(key, JSON.stringify(arr)); } catch (_) {}
  }

  function _readBool(key, defVal) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return defVal;
      return raw === 'true';
    } catch (_) {
      return defVal;
    }
  }

  function _writeBool(key, val) {
    try { localStorage.setItem(key, val ? 'true' : 'false'); } catch (_) {}
  }

  function _esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getPinnedIds() {
    return _readArr(LS_PINNED);
  }

  function getRecentIds() {
    return _readArr(LS_RECENT);
  }

  function isPinned(flowId) {
    return Boolean(flowId) && getPinnedIds().includes(String(flowId));
  }

  function togglePin(flowId) {
    const id = String(flowId || '').trim();
    if (!id) return false;
    const pinned = getPinnedIds();
    const idx = pinned.indexOf(id);
    let nowPinned = false;
    if (idx !== -1) {
      pinned.splice(idx, 1);
    } else {
      pinned.unshift(id);
      nowPinned = true;
    }
    _writeArr(LS_PINNED, pinned);
    // Re-render sidebar pin states & top sections
    if (typeof window.filterFlowsList === 'function') {
      window.filterFlowsList();
    } else if (typeof window._allFlows !== 'undefined') {
      render(window._allFlows);
    }
    return nowPinned;
  }

  function recordRecent(flowId) {
    const id = String(flowId || '').trim();
    if (!id) return;
    const next = [id, ...getRecentIds().filter((x) => x !== id)].slice(0, MAX_RECENT);
    _writeArr(LS_RECENT, next);
    if (typeof window._allFlows !== 'undefined') {
      render(window._allFlows);
    }
  }

  function clearRecent() {
    _writeArr(LS_RECENT, []);
    if (typeof window._allFlows !== 'undefined') {
      render(window._allFlows);
    }
  }

  function _buildQuickRow(flowObj, kind) {
    const row = document.createElement('div');
    const activeId = (typeof window.currentFlowId !== 'undefined') ? window.currentFlowId : null;
    row.className = 'fpr-row' + (activeId === flowObj.id ? ' is-active' : '');
    row.dataset.id = flowObj.id;
    row.title = `${flowObj.name || flowObj.id}${flowObj.group ? ' · ' + flowObj.group : ''}`;

    const dotCls = flowObj.enabled === false ? 'disabled' : 'enabled';
    const loopHtml = (window.HecosFlowsSync && typeof window.HecosFlowsSync.buildAutoLoopIconHtml === 'function')
      ? window.HecosFlowsSync.buildAutoLoopIconHtml(flowObj)
      : '';
    const isPin = kind === 'pin';
    const actIcon = isPin ? 'fa-thumbtack' : 'fa-thumbtack';
    const actTitle = isPin ? 'Unpin flow' : 'Pin flow to top';
    const actCls = isPin ? 'fpr-act is-pinned' : 'fpr-act';

    row.innerHTML = `
      <span class="flow-status-indicator ${dotCls}" style="flex-shrink:0;"></span>
      ${loopHtml}
      <span class="fpr-name">${_esc(flowObj.name || flowObj.id)}</span>
      <button type="button" class="${actCls}" title="${actTitle}" data-fpr-pin="${_esc(flowObj.id)}">
        <i class="fas ${actIcon}"></i>
      </button>
    `;

    row.querySelector('[data-fpr-pin]').addEventListener('click', (e) => {
      e.stopPropagation();
      togglePin(flowObj.id);
    });
    row.addEventListener('click', (e) => {
      if (e.target.closest('[data-fpr-pin]')) return;
      if (typeof window.selectFlow === 'function') window.selectFlow(flowObj.id);
    });
    return row;
  }

  function _buildSection(id, iconCls, title, items, kind, openKey, defaultOpen) {
    const sec = document.createElement('details');
    sec.className = `fpr-section fpr-${kind}`;
    sec.dataset.fprSec = id;
    sec.open = _readBool(openKey, defaultOpen);
    sec.addEventListener('toggle', () => _writeBool(openKey, sec.open));

    const summary = document.createElement('summary');
    summary.className = 'fpr-summary';
    summary.innerHTML = `
      <i class="fas fa-chevron-right fpr-chev"></i>
      <i class="fas ${iconCls} fpr-ico"></i>
      <span class="fpr-title">${_esc(title)}</span>
      <span class="fpr-count">${items.length}</span>
      ${kind === 'recent' ? `<button type="button" class="fpr-clear" title="Clear recent list"><i class="fas fa-xmark"></i></button>` : ''}
    `;
    const clrBtn = summary.querySelector('.fpr-clear');
    if (clrBtn) {
      clrBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        clearRecent();
      });
    }
    sec.appendChild(summary);

    const body = document.createElement('div');
    body.className = 'fpr-body';
    items.forEach((f) => body.appendChild(_buildQuickRow(f, kind)));
    sec.appendChild(body);
    return sec;
  }

  function render(allFlows) {
    const host = document.getElementById('flows-quick-sections');
    if (!host) return;
    const flows = Array.isArray(allFlows) ? allFlows : [];
    const byId = new Map(flows.map((f) => [f.id, f]));

    const pinnedIds = getPinnedIds();
    const pinnedSet = new Set(pinnedIds);
    const pinnedFlows = pinnedIds.map((id) => byId.get(id)).filter(Boolean);
    const recentFlows = getRecentIds()
      .filter((id) => !pinnedSet.has(id))
      .map((id) => byId.get(id))
      .filter(Boolean);

    host.innerHTML = '';
    if (!pinnedFlows.length && !recentFlows.length) {
      host.style.display = 'none';
      return;
    }
    host.style.display = 'flex';
    if (pinnedFlows.length) {
      host.appendChild(_buildSection('pinned', 'fa-thumbtack', 'Pinned', pinnedFlows, 'pin', LS_OPEN_PIN, true));
    }
    if (recentFlows.length) {
      host.appendChild(_buildSection('recent', 'fa-clock-rotate-left', 'Recent', recentFlows, 'recent', LS_OPEN_REC, true));
    }
  }

  window.HecosFlowsPinnedRecent = {
    getPinnedIds,
    getRecentIds,
    isPinned,
    togglePin,
    recordRecent,
    clearRecent,
    render,
  };
})();
