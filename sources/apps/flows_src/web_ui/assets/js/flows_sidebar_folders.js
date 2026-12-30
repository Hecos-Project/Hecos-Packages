/**
 * flows_sidebar_folders.js
 * ========================
 * Modular UI controller for Flows Studio Sidebar:
 *  - Macro-folder collapsible containers (Custom Folders, Proactive Companion, Plugin & Flow Packs)
 *  - Multi-select via Ctrl+Click / Shift+Click on groups and individual flows
 *  - Floating contextual Selection Action Bar (+ Folder, Move, Ungroup, Clear)
 *  - Drag & Drop of groups or individual flows into/out of custom folders
 *  - Safe Rename & Dissolve Folder actions (never deletes flows)
 */
(function () {
  'use strict';

  const MACRO_STATE_KEY = 'hecos_flows_macro_folders_state';

  const _selGroups = new Set();
  const _selFlows = new Set();
  let _lastAnchor = null; // { kind: 'group'|'flow', id: string }

  function _esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function _getMacroState() {
    try { return JSON.parse(localStorage.getItem(MACRO_STATE_KEY)) || {}; }
    catch { return {}; }
  }

  function _setMacroState(id, isOpen) {
    const st = _getMacroState();
    st[id] = Boolean(isOpen);
    try { localStorage.setItem(MACRO_STATE_KEY, JSON.stringify(st)); } catch (_) {}
  }

  function _selectionCount() {
    return _selGroups.size + _selFlows.size;
  }

  function clearSelection() {
    _selGroups.clear();
    _selFlows.clear();
    _lastAnchor = null;
    syncSelectionUI();
  }

  function _hasAnySelectedInCustomFolder() {
    if (!window.HecosFlowsFolders) return false;
    for (const g of _selGroups) {
      if (window.HecosFlowsFolders.isGroupInCustomFolder(g)) return true;
    }
    for (const fid of _selFlows) {
      if (window.HecosFlowsFolders.isFlowInCustomFolder(fid)) return true;
    }
    return false;
  }

  function syncSelectionUI() {
    // Highlight selected DOM items
    document.querySelectorAll('#flows-list summary.flow-group-summary[data-group]').forEach((el) => {
      el.classList.toggle('is-multi-selected', _selGroups.has(el.dataset.group));
    });
    document.querySelectorAll('#flows-list .flow-item[data-id]').forEach((el) => {
      el.classList.toggle('is-multi-selected', _selFlows.has(el.dataset.id));
    });

    const bar = document.getElementById('flows-selection-bar');
    if (!bar) return;
    const cnt = _selectionCount();
    if (cnt === 0) {
      bar.style.display = 'none';
      bar.innerHTML = '';
      return;
    }

    const canUngroup = _hasAnySelectedInCustomFolder();
    const hasFolders = window.HecosFlowsFolders && window.HecosFlowsFolders.getFolders().length > 0;

    bar.style.display = 'flex';
    bar.innerHTML = `
      <span class="fsb-count"><i class="fas fa-check-double"></i> ${cnt} selected</span>
      <div class="fsb-actions">
        <button type="button" class="fsb-btn is-primary" data-fsb="create" title="Group selected items into a new custom folder">
          <i class="fas fa-folder-plus"></i> Folder
        </button>
        ${hasFolders ? `<button type="button" class="fsb-btn" data-fsb="move" title="Move selected items into an existing folder"><i class="fas fa-folder-tree"></i> Move</button>` : ''}
        ${canUngroup ? `<button type="button" class="fsb-btn is-warn" data-fsb="ungroup" title="Remove selected items from their custom folder"><i class="fas fa-folder-minus"></i></button>` : ''}
        <button type="button" class="fsb-btn" data-fsb="clear" title="Clear selection (Esc)"><i class="fas fa-times"></i></button>
      </div>
    `;

    bar.querySelector('[data-fsb="create"]')?.addEventListener('click', async () => {
      const created = await window.HecosFlowsFolders.promptCreateFolder(Array.from(_selGroups), Array.from(_selFlows));
      if (created) clearSelection();
    });
    bar.querySelector('[data-fsb="move"]')?.addEventListener('click', async () => {
      const moved = await window.HecosFlowsFolders.promptMoveToFolder(Array.from(_selGroups), Array.from(_selFlows));
      if (moved) clearSelection();
    });
    bar.querySelector('[data-fsb="ungroup"]')?.addEventListener('click', async () => {
      await window.HecosFlowsFolders.unassignItems(Array.from(_selGroups), Array.from(_selFlows));
      clearSelection();
    });
    bar.querySelector('[data-fsb="clear"]')?.addEventListener('click', clearSelection);
  }

  /**
   * Handle Ctrl+Click / Shift+Click multi-select on a group header or flow item.
   * Returns true if the click was consumed by multi-select.
   */
  function handleSelectionClick(kind, id, event) {
    if (!event || (!event.ctrlKey && !event.metaKey && !event.shiftKey)) {
      return false;
    }
    event.preventDefault();
    event.stopPropagation();

    const targetSet = (kind === 'group') ? _selGroups : _selFlows;

    if (event.shiftKey && _lastAnchor && _lastAnchor.kind === kind) {
      const selector = (kind === 'group')
        ? '#flows-list summary.flow-group-summary[data-group]'
        : '#flows-list .flow-item[data-id]';
      const attr = (kind === 'group') ? 'group' : 'id';
      const visibleIds = Array.from(document.querySelectorAll(selector)).map((el) => el.dataset[attr]);
      const i1 = visibleIds.indexOf(_lastAnchor.id);
      const i2 = visibleIds.indexOf(id);
      if (i1 !== -1 && i2 !== -1) {
        const [lo, hi] = i1 <= i2 ? [i1, i2] : [i2, i1];
        for (let i = lo; i <= hi; i++) targetSet.add(visibleIds[i]);
        syncSelectionUI();
        return true;
      }
    }

    if (targetSet.has(id)) targetSet.delete(id);
    else targetSet.add(id);
    _lastAnchor = { kind, id };
    syncSelectionUI();
    return true;
  }

  /**
   * Show/hide a root drop-zone bar while dragging an item out of a custom folder.
   */
  function setRootDropZoneVisible(visible) {
    const dz = document.getElementById('flows-root-dropzone');
    if (dz) dz.style.display = visible ? 'flex' : 'none';
  }

  function _initRootDropZone() {
    const dz = document.getElementById('flows-root-dropzone');
    if (!dz || dz.dataset.bound === '1') return;
    dz.dataset.bound = '1';
    dz.addEventListener('dragover', (e) => {
      e.preventDefault();
      dz.classList.add('is-dragover');
    });
    dz.addEventListener('dragleave', () => dz.classList.remove('is-dragover'));
    dz.addEventListener('drop', async (e) => {
      e.preventDefault();
      dz.classList.remove('is-dragover');
      setRootDropZoneVisible(false);
      if (!window.HecosFlowsFolders) return;
      const grp = e.dataTransfer.getData('application/x-hecos-flow-group');
      const fid = e.dataTransfer.getData('application/x-hecos-flow-item') || e.dataTransfer.getData('text/plain');
      if (grp) {
        await window.HecosFlowsFolders.unassignItems([grp], []);
      } else if (fid) {
        await window.HecosFlowsFolders.unassignItems([], [fid]);
      }
    });
  }

  /**
   * Build a collapsible Macro-Folder DOM element (Custom or Auto).
   */
  function buildMacroFolderElement(macro, { forceOpen, buildGroupEl, buildFlowEl }) {
    _initRootDropZone();
    const details = document.createElement('details');
    const accentCls = macro.isCustom ? 'is-custom' : (macro.accent === 'companion' ? 'is-companion' : 'is-packs');
    details.className = `flow-macro-folder ${accentCls}`;
    details.dataset.macroId = macro.id;

    const saved = _getMacroState();
    const defaultOpen = macro.isCustom ? true : false;
    details.open = forceOpen ? true : (saved[macro.id] !== undefined ? Boolean(saved[macro.id]) : defaultOpen);
    details.addEventListener('toggle', () => _setMacroState(macro.id, details.open));

    const allItems = macro.allItems || [];
    const allIds = allItems.map((x) => x.id);
    const enabledCnt = allItems.filter((x) => x.enabled !== false).length;
    const totalCnt = allItems.length;
    const allOn = totalCnt > 0 && enabledCnt === totalCnt;
    const noneOn = enabledCnt === 0;
    const cntCls = allOn ? 'all-on' : (noneOn ? '' : 'partial');
    const ledCls = allOn ? 'armed' : (noneOn ? '' : 'partial');
    const togIcon = allOn ? 'fa-toggle-on' : 'fa-toggle-off';
    const togCls = allOn ? 'is-on' : (noneOn ? 'is-off' : 'is-partial');
    const nextEnable = !allOn;
    const subCnt = (macro.subgroups || []).length;

    const summary = document.createElement('summary');
    summary.className = 'flow-macro-summary';
    summary.dataset.macroId = macro.id;
    summary.innerHTML = `
      <i class="fas fa-chevron-right flow-macro-chev"></i>
      <i class="fas ${_esc(macro.icon || 'fa-folder-open')} flow-macro-icon"></i>
      <span class="flow-macro-title" title="${_esc(macro.name)}${subCnt ? ` (${subCnt} groups · ${totalCnt} flows)` : ` (${totalCnt} flows)`}">${_esc(macro.name)}</span>
      <span class="flow-group-led ${ledCls}" data-macro-led="${_esc(macro.id)}" title="${enabledCnt}/${totalCnt} armed"></span>
      <span class="flow-group-count ${cntCls}" data-macro-count="${_esc(macro.id)}">${enabledCnt}/${totalCnt}</span>
      <span class="flow-macro-actions">
        ${totalCnt > 0 ? `<button type="button" class="fg-btn fg-toggle ${togCls}" title="${nextEnable ? 'Arm all flows in folder' : 'Disarm all flows in folder'}"><i class="fas ${togIcon}"></i></button>` : ''}
        ${macro.isCustom ? `
          <button type="button" class="fg-btn fm-rename" title="Rename folder"><i class="fas fa-pen"></i></button>
          <button type="button" class="fg-btn fm-dissolve" title="Dissolve folder (keeps all flows safe)"><i class="fas fa-folder-minus"></i></button>
        ` : ''}
      </span>
    `;

    const togBtn = summary.querySelector('.fg-toggle');
    if (togBtn) {
      togBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (typeof window.toggleGroupEnabled === 'function') {
          window.toggleGroupEnabled(macro.name, allIds, nextEnable);
        }
      });
    }
    if (macro.isCustom) {
      summary.querySelector('.fm-rename')?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        window.HecosFlowsFolders.promptRenameFolder(macro.raw || macro);
      });
      summary.querySelector('.fm-dissolve')?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        window.HecosFlowsFolders.confirmDeleteFolder(macro.raw || macro);
      });

      // Drag & drop target on Custom Macro-Folder
      const onDragOver = (e) => {
        e.preventDefault();
        e.stopPropagation();
        details.classList.add('is-drop-target');
      };
      const onDragLeave = (e) => {
        if (!details.contains(e.relatedTarget)) {
          details.classList.remove('is-drop-target');
        }
      };
      const onDrop = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        details.classList.remove('is-drop-target');
        setRootDropZoneVisible(false);
        const grp = e.dataTransfer.getData('application/x-hecos-flow-group');
        const fid = e.dataTransfer.getData('application/x-hecos-flow-item') || e.dataTransfer.getData('text/plain');
        if (grp) {
          await window.HecosFlowsFolders.assignToFolder(macro.id, [grp], []);
        } else if (fid) {
          await window.HecosFlowsFolders.assignToFolder(macro.id, [], [fid]);
        }
      };
      details.addEventListener('dragover', onDragOver);
      details.addEventListener('dragleave', onDragLeave);
      details.addEventListener('drop', onDrop);
    }

    details.appendChild(summary);

    const body = document.createElement('div');
    body.className = 'flow-macro-body';

    // 1. Loose individual flows pinned directly to this custom folder
    if (macro.looseFlows && macro.looseFlows.length) {
      const looseWrap = document.createElement('div');
      looseWrap.className = 'flow-macro-loose';
      macro.looseFlows.forEach((f) => {
        looseWrap.appendChild(buildFlowEl(f, f.group || 'General', { inCustomFolder: macro.id }));
      });
      body.appendChild(looseWrap);
    }

    // 2. Subgroups inside this macro-folder
    (macro.subgroups || []).forEach((sg) => {
      body.appendChild(buildGroupEl(sg, {
        inCustomFolder: macro.isCustom ? macro.id : null,
        isInsideAuto: Boolean(macro.isAuto),
        forceOpen,
      }));
    });

    if (macro.isCustom && totalCnt === 0) {
      const emptyHint = document.createElement('div');
      emptyHint.className = 'flow-macro-empty';
      emptyHint.textContent = 'Empty folder — drag groups/flows here or Ctrl+Click items to move them in.';
      body.appendChild(emptyHint);
    }

    details.appendChild(body);
    return details;
  }

  // Global Esc clears multi-selection cleanly
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && _selectionCount() > 0) {
      clearSelection();
    }
  });

  // Re-render sidebar whenever folders change (local or remote from Central Hub!)
  if (window.HecosFlowsFolders && typeof window.HecosFlowsFolders.onFoldersChange === 'function') {
    window.HecosFlowsFolders.onFoldersChange(() => {
      if (typeof window.filterFlowsList === 'function') window.filterFlowsList();
    });
  }

  window.HecosFlowsSidebarFolders = {
    handleSelectionClick,
    clearSelection,
    syncSelectionUI,
    buildMacroFolderElement,
    setRootDropZoneVisible,
    setAllMacroOpen(isOpen) {
      const st = _getMacroState();
      document.querySelectorAll('#flows-list details.flow-macro-folder').forEach((d) => {
        d.open = Boolean(isOpen);
        if (d.dataset.macroId) st[d.dataset.macroId] = Boolean(isOpen);
      });
      try { localStorage.setItem(MACRO_STATE_KEY, JSON.stringify(st)); } catch (_) {}
    },
  };
})();
