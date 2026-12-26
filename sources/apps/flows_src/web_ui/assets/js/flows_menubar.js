// ── Flows Desktop Menu Bar (File | Edit | Run | View | Help) ──────────────
(function () {
  'use strict';

  let _openMenu = null;

  function _syncMenuItemStates() {
    const hasFlow = typeof currentFlowId !== 'undefined' && Boolean(currentFlowId);
    const hasRunning = typeof _lastKnownRunning !== 'undefined' && Object.keys(_lastKnownRunning || {}).length > 0;
    const isRunningActive = hasFlow && typeof _lastKnownRunning !== 'undefined' && Boolean(_lastKnownRunning[currentFlowId]);

    const flowObj = (hasFlow && typeof _allFlows !== 'undefined')
      ? _allFlows.find(f => f.id === currentFlowId)
      : null;
    const isOverriddenPack = Boolean(flowObj && flowObj.is_overridden_pack);

    const setDisabled = (id, dis) => {
      const el = document.getElementById(id);
      if (el) el.classList.toggle('is-disabled', Boolean(dis));
    };

    setDisabled('mb-save', !hasFlow);
    setDisabled('mb-dup', !hasFlow);
    setDisabled('mb-export', !hasFlow);
    setDisabled('mb-flow-settings', !hasFlow);
    setDisabled('mb-del-flow', !hasFlow);
    setDisabled('mb-reset-pack', !isOverriddenPack);
    setDisabled('mb-run', !hasFlow);
    setDisabled('mb-pause', !isRunningActive);
    setDisabled('mb-stop-all', !hasRunning);
    setDisabled('mb-palette', !hasFlow);

    const isPausedActive = isRunningActive && typeof _lastKnownPaused !== 'undefined' && Boolean(_lastKnownPaused[currentFlowId]);
    const pauseLbl = document.getElementById('mb-pause-label');
    if (pauseLbl) pauseLbl.textContent = isPausedActive ? 'Resume Active Flow' : 'Pause Active Flow';

    const runLbl = document.getElementById('mb-run-label');
    if (runLbl) runLbl.textContent = isRunningActive ? 'Stop Active Flow' : 'Run Active Flow';

    const stopCnt = document.getElementById('mb-stop-all-label');
    const n = (typeof _lastKnownRunning !== 'undefined' && _lastKnownRunning)
      ? Object.keys(_lastKnownRunning).length
      : 0;
    if (stopCnt) stopCnt.textContent = n > 0 ? `Panic Stop All (${n})` : 'Panic Stop All';
  }

  function closeFlowsMenus() {
    document.querySelectorAll('#flows-menubar .mb-menu.is-open').forEach(m => m.classList.remove('is-open'));
    _openMenu = null;
  }

  function openFlowsMenu(menuEl) {
    if (!menuEl) return;
    _syncMenuItemStates();
    document.querySelectorAll('#flows-menubar .mb-menu.is-open').forEach(m => {
      if (m !== menuEl) m.classList.remove('is-open');
    });
    menuEl.classList.add('is-open');
    _openMenu = menuEl;
  }

  window.closeFlowsMenus = closeFlowsMenus;

  window.flowsMenuRun = function (action) {
    closeFlowsMenus();
    switch (action) {
      case 'new_canvas':
        if (typeof newEmptyCanvas === 'function') newEmptyCanvas();
        break;
      case 'new_ai':
        if (typeof openNlpModal === 'function') openNlpModal();
        break;
      case 'save':
        if (typeof saveCurrentFlow === 'function') saveCurrentFlow();
        break;
      case 'duplicate':
        if (currentFlowId && typeof duplicateFlowById === 'function') duplicateFlowById(currentFlowId);
        break;
      case 'reset_pack':
        if (currentFlowId && typeof resetPackFlowById === 'function') {
          const fl = (typeof _allFlows !== 'undefined') ? _allFlows.find(f => f.id === currentFlowId) : null;
          resetPackFlowById(currentFlowId, fl ? fl.name : currentFlowId);
        }
        break;
      case 'export':
        if (typeof exportCurrentFlow === 'function') exportCurrentFlow();
        break;
      case 'import':
        document.getElementById('flow-import-input')?.click();
        break;
      case 'settings_global':
        window.open('/hecos/config/ui#flows', '_blank');
        break;
      case 'mode_select':
        if (typeof window.setInteractionMode === 'function') window.setInteractionMode('select');
        break;
      case 'mode_hand':
        if (typeof window.setInteractionMode === 'function') window.setInteractionMode('hand');
        break;
      case 'flow_settings':
        if (typeof openFlowSettings === 'function') openFlowSettings();
        break;
      case 'del_node':
        if (typeof deleteSelectedNodes === 'function') deleteSelectedNodes();
        break;
      case 'del_flow':
        if (typeof deleteCurrentFlow === 'function') deleteCurrentFlow();
        break;
      case 'run':
        if (typeof runCurrentFlow === 'function') runCurrentFlow();
        break;
      case 'pause_resume':
        if (typeof window.togglePauseCurrentFlow === 'function') window.togglePauseCurrentFlow();
        break;
      case 'stop_all':
        if (typeof window.stopAllFlows === 'function') window.stopAllFlows();
        break;
      case 'toggle_sidebar':
        if (typeof window.toggleFlowsSidebar === 'function') window.toggleFlowsSidebar();
        break;
      case 'expand_all':
        if (typeof window.expandAllFlowGroups === 'function') window.expandAllFlowGroups();
        break;
      case 'collapse_all':
        if (typeof window.collapseAllFlowGroups === 'function') window.collapseAllFlowGroups();
        break;
      case 'palette':
        if (typeof window.togglePalette === 'function') window.togglePalette();
        break;
      case 'log':
        if (typeof window.toggleLogPanel === 'function') window.toggleLogPanel();
        break;
      case 'timeline':
        if (typeof window.toggleTimelinePanel === 'function') window.toggleTimelinePanel();
        break;
      case 'live_radar':
        if (window.HecosLiveRadar && typeof window.HecosLiveRadar.toggle === 'function') window.HecosLiveRadar.toggle();
        break;
      case 'shortcuts':
        if (typeof window.toggleShortcutsModal === 'function') window.toggleShortcutsModal(true);
        break;
      case 'health':
        fetch('/api/flows/health', { cache: 'no-store' })
          .then(r => r.json())
          .then(d => {
            const diag = (d && d.diagnostics) || {};
            const msg = `Canvas=${diag.bundle_js_exists ? 'OK' : 'MISSING'} | Actions=${diag.actions_count ?? 0} | Flows=${diag.flows_count ?? 0} | Packs=${diag.flow_packs_count ?? 0} (${diag.pack_flows_count ?? 0} flows) | Scheduler=${diag.scheduler_enabled ? 'ON' : 'OFF'}`;
            if (typeof toast === 'function') toast(d.ok ? 'ok' : 'error', msg);
          })
          .catch(e => { if (typeof toast === 'function') toast('error', 'Health check failed: ' + e.message); });
        break;
    }
  };

  function initMenubar() {
    const bar = document.getElementById('flows-menubar');
    if (!bar) return;

    bar.querySelectorAll('.mb-menu').forEach(menuEl => {
      const trigger = menuEl.querySelector('.mb-trigger');
      if (!trigger) return;
      trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        if (menuEl.classList.contains('is-open')) closeFlowsMenus();
        else openFlowsMenu(menuEl);
      });
      // Classic desktop app behavior: once one menu is open, hovering switches smoothly
      menuEl.addEventListener('mouseenter', () => {
        if (_openMenu && _openMenu !== menuEl) openFlowsMenu(menuEl);
      });
    });

    document.addEventListener('click', (e) => {
      if (_openMenu && !e.target.closest('#flows-menubar')) closeFlowsMenus();
    });
  }

  document.addEventListener('DOMContentLoaded', initMenubar);
})();
