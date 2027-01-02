// ── Flows Sidebar: Drag-to-Reorder & Cross-Tab State Sync ────────────────────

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
