/**
 * flows_folders_engine.js
 * =======================
 * Shared modular macro-folder tree builder, REST client, interactive dialogs,
 * and cross-tab synchronization for BOTH Flows Studio Sidebar and Central Hub
 * Saved Flows.
 *
 * Hierarchy:
 *   1. User Custom Macro-Folders (persisted in workspace/flows/_folders.json)
 *      - Can hold whole groups AND/OR individual flows without modifying YAMLs.
 *   2. Root User Groups (personal/custom groups not inside a custom folder)
 *   3. Automatic Macro-Folders:
 *      - "Proactive Companion" (all `Companion · *`, `Proactive Companion`, core rules)
 *      - "Plugin & Flow Packs" (installed module & HPM Flow Pack groups)
 */
(function () {
  'use strict';

  if (window.HecosFlowsFolders) return;

  const AUTO_COMPANION_ID = '__auto_companion__';
  const AUTO_PACKS_ID = '__auto_packs__';

  let _folders = [];
  let _loaded = false;
  let _loadingPromise = null;
  const _changeListeners = new Set();

  function _notifyToast(type, msg) {
    if (typeof window.toast === 'function') {
      window.toast(type === 'success' ? 'ok' : type, msg);
    } else if (typeof window.showToast === 'function') {
      window.showToast(msg, type === 'ok' ? 'success' : type);
    }
  }

  function _emitChange(fromRemote = false) {
    _changeListeners.forEach((fn) => {
      try { fn(_folders, { fromRemote }); } catch (e) { console.error('[HecosFlowsFolders] listener error:', e); }
    });
  }

  function _applyFoldersFromServer(nextFolders, broadcast = true) {
    _folders = Array.isArray(nextFolders) ? nextFolders : [];
    _loaded = true;
    _emitChange(false);
    if (broadcast && window.HecosFlowsSync && typeof window.HecosFlowsSync.broadcastFlowState === 'function') {
      window.HecosFlowsSync.broadcastFlowState({
        type: 'folders_changed',
        folders: _folders,
      });
    }
  }

  async function loadFolders(force = false) {
    if (_loaded && !force) return _folders;
    if (_loadingPromise && !force) return _loadingPromise;
    _loadingPromise = fetch('/api/flows/folders', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (d && d.ok && Array.isArray(d.folders)) {
          _folders = d.folders;
          _loaded = true;
          _emitChange(false);
        }
        return _folders;
      })
      .catch(() => _folders)
      .finally(() => { _loadingPromise = null; });
    return _loadingPromise;
  }

  function getFolders() {
    return _folders;
  }

  function onFoldersChange(fn) {
    if (typeof fn === 'function') _changeListeners.add(fn);
    return () => _changeListeners.delete(fn);
  }

  function isGroupInCustomFolder(groupName) {
    return _folders.find((f) => Array.isArray(f.groups) && f.groups.includes(groupName)) || null;
  }

  function isFlowInCustomFolder(flowId) {
    return _folders.find((f) => Array.isArray(f.flows) && f.flows.includes(flowId)) || null;
  }

  async function createFolder(name, groups = [], flows = [], icon = 'fa-folder-open') {
    const res = await fetch('/api/flows/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, groups, flows, icon }),
    });
    const d = await res.json();
    if (!res.ok || !d.ok) throw new Error(d.error || 'Could not create folder');
    _applyFoldersFromServer(d.folders, true);
    _notifyToast('ok', `Folder "${d.folder.name}" created.`);
    return d.folder;
  }

  async function renameFolder(folderId, newName) {
    const res = await fetch(`/api/flows/folders/${encodeURIComponent(folderId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName }),
    });
    const d = await res.json();
    if (!res.ok || !d.ok) throw new Error(d.error || 'Could not rename folder');
    _applyFoldersFromServer(d.folders, true);
    _notifyToast('ok', `Renamed folder to "${d.folder.name}".`);
    return d.folder;
  }

  async function assignToFolder(folderId, groups = [], flows = []) {
    const res = await fetch(`/api/flows/folders/${encodeURIComponent(folderId)}/assign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ groups, flows }),
    });
    const d = await res.json();
    if (!res.ok || !d.ok) throw new Error(d.error || 'Could not move items into folder');
    _applyFoldersFromServer(d.folders, true);
    _notifyToast('ok', `Moved into "${d.folder.name}".`);
    return d.folder;
  }

  async function unassignItems(groups = [], flows = []) {
    const res = await fetch('/api/flows/folders/unassign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ groups, flows }),
    });
    const d = await res.json();
    if (!res.ok || !d.ok) throw new Error(d.error || 'Could not remove items from folder');
    _applyFoldersFromServer(d.folders, true);
    _notifyToast('ok', 'Removed from folder.');
    return d.folders;
  }

  async function deleteFolder(folderId) {
    const res = await fetch(`/api/flows/folders/${encodeURIComponent(folderId)}`, {
      method: 'DELETE',
    });
    const d = await res.json();
    if (!res.ok || !d.ok) throw new Error(d.error || 'Could not dissolve folder');
    _applyFoldersFromServer(d.folders, true);
    _notifyToast('ok', 'Folder dissolved (all flows kept safe).');
    return d.folders;
  }

  // ── Shared Native Modal Helpers ────────────────────────────────────────────

  async function promptCreateFolder(groups = [], flows = []) {
    const total = (groups?.length || 0) + (flows?.length || 0);
    const hint = total > 0
      ? `Create a custom folder containing ${total} selected item(s). Your flows and YAML files are never modified.`
      : 'Create a new empty custom folder. You can drag groups/flows into it or Ctrl+Click items to group them.';
    const name = await window.flowsPrompt({
      title: 'New Custom Folder',
      icon: 'fa-folder-plus',
      message: hint,
      placeholder: 'e.g. Office, Security, Daily Tools…',
      confirmLabel: 'Create Folder',
    });
    if (!name) return null;
    try {
      return await createFolder(name, groups, flows);
    } catch (e) {
      _notifyToast('error', e.message);
      return null;
    }
  }

  async function promptRenameFolder(folder) {
    if (!folder) return null;
    const name = await window.flowsPrompt({
      title: 'Rename Folder',
      icon: 'fa-pen',
      defaultValue: folder.name || '',
      placeholder: 'Folder name',
      confirmLabel: 'Rename',
    });
    if (!name || name === folder.name) return null;
    try {
      return await renameFolder(folder.id, name);
    } catch (e) {
      _notifyToast('error', e.message);
      return null;
    }
  }

  async function promptMoveToFolder(groups = [], flows = []) {
    const total = (groups?.length || 0) + (flows?.length || 0);
    if (total === 0) return null;
    if (!_folders.length) {
      return promptCreateFolder(groups, flows);
    }
    const choices = _folders.map((f) => ({
      id: f.id,
      label: `📁 ${f.name}`,
    }));
    choices.push({ id: '__new__', label: '+ Create New Folder…', primary: true });
    const picked = await window.flowsChoice({
      title: 'Move to Custom Folder',
      icon: 'fa-folder-tree',
      message: `Choose a destination folder for ${total} selected item(s):`,
      choices,
    });
    if (!picked) return null;
    if (picked === '__new__') return promptCreateFolder(groups, flows);
    try {
      return await assignToFolder(picked, groups, flows);
    } catch (e) {
      _notifyToast('error', e.message);
      return null;
    }
  }

  async function confirmDeleteFolder(folder) {
    if (!folder) return false;
    const ok = await window.flowsConfirm({
      title: 'Dissolve Folder',
      icon: 'fa-folder-minus',
      message: `Remove the folder "${folder.name}"?\nAll groups and flows inside will return safely to the main list — no flows will be deleted.`,
      confirmLabel: 'Dissolve Folder',
      cancelLabel: 'Cancel',
    });
    if (!ok) return false;
    try {
      await deleteFolder(folder.id);
      return true;
    } catch (e) {
      _notifyToast('error', e.message);
      return false;
    }
  }

  // ── Pure Tree Classifier ───────────────────────────────────────────────────

  function _isCompanionGroup(groupName, items) {
    if (groupName === 'Proactive Companion' || String(groupName).startsWith('Companion ·')) return true;
    return items.length > 0 && items.every((x) => Boolean(x.is_core_builtin));
  }

  function _isPackGroup(items) {
    return items.length > 0 && items.every((x) => Boolean(x.is_pack_flow && !x.is_core_builtin));
  }

  function _displaySubgroupName(groupName, autoId) {
    if (autoId === AUTO_COMPANION_ID && String(groupName).startsWith('Companion · ')) {
      return String(groupName).slice('Companion · '.length);
    }
    return groupName;
  }

  /**
   * Build the 3-section hierarchy from a filtered list of flow summaries.
   * Ensures every flow appears in EXACTLY ONE place (zero duplication).
   */
  function buildHierarchy(flows, opts = {}) {
    const showEmptyCustom = opts.showEmptyCustom !== false;
    const flowById = new Map();
    (flows || []).forEach((f) => flowById.set(f.id, f));

    // 1. Track individual flows explicitly pinned to custom folders
    const pinnedFlowToFolder = new Map();
    _folders.forEach((fld) => {
      (fld.flows || []).forEach((fid) => {
        if (flowById.has(fid)) pinnedFlowToFolder.set(fid, fld.id);
      });
    });

    // 2. Group remaining flows by their natural `group`
    const groupMap = new Map();
    (flows || []).forEach((f) => {
      if (pinnedFlowToFolder.has(f.id)) return;
      const g = String(f.group || 'General').trim() || 'General';
      if (!groupMap.has(g)) groupMap.set(g, []);
      groupMap.get(g).push(f);
    });

    // 3. Track groups explicitly assigned to custom folders
    const assignedGroupToFolder = new Map();
    _folders.forEach((fld) => {
      (fld.groups || []).forEach((gName) => {
        assignedGroupToFolder.set(gName, fld.id);
      });
    });

    // 4. Assemble Custom Macro-Folders
    const customFolders = [];
    _folders.forEach((fld) => {
      const subgroups = [];
      (fld.groups || []).forEach((gName) => {
        const items = groupMap.get(gName);
        if (items && items.length) {
          subgroups.push({ name: gName, displayName: gName, items });
        }
      });
      subgroups.sort((a, b) => a.displayName.localeCompare(b.displayName));

      const looseFlows = [];
      (fld.flows || []).forEach((fid) => {
        const f = flowById.get(fid);
        if (f) looseFlows.push(f);
      });

      const allItems = [
        ...looseFlows,
        ...subgroups.flatMap((sg) => sg.items),
      ];

      if (allItems.length > 0 || showEmptyCustom) {
        customFolders.push({
          id: fld.id,
          name: fld.name,
          icon: fld.icon || 'fa-folder-open',
          isCustom: true,
          subgroups,
          looseFlows,
          allItems,
          raw: fld,
        });
      }
    });

    // 5. Partition all remaining groups into Root User Groups vs Auto Macro-Folders
    const rootGroups = [];
    const companionSubgroups = [];
    const packSubgroups = [];

    Array.from(groupMap.keys()).sort((a, b) => a.localeCompare(b)).forEach((gName) => {
      if (assignedGroupToFolder.has(gName)) return;
      const items = groupMap.get(gName) || [];
      if (!items.length) return;

      if (_isCompanionGroup(gName, items)) {
        companionSubgroups.push({
          name: gName,
          displayName: _displaySubgroupName(gName, AUTO_COMPANION_ID),
          items,
        });
      } else if (_isPackGroup(items)) {
        packSubgroups.push({
          name: gName,
          displayName: gName,
          items,
        });
      } else {
        rootGroups.push({ name: gName, displayName: gName, items });
      }
    });

    const autoFolders = [];
    if (companionSubgroups.length) {
      companionSubgroups.sort((a, b) => a.displayName.localeCompare(b.displayName));
      autoFolders.push({
        id: AUTO_COMPANION_ID,
        name: 'Proactive Companion',
        icon: 'fa-brain',
        accent: 'companion',
        isAuto: true,
        subgroups: companionSubgroups,
        looseFlows: [],
        allItems: companionSubgroups.flatMap((sg) => sg.items),
      });
    }
    if (packSubgroups.length) {
      packSubgroups.sort((a, b) => a.displayName.localeCompare(b.displayName));
      autoFolders.push({
        id: AUTO_PACKS_ID,
        name: 'Plugin & Flow Packs',
        icon: 'fa-cubes',
        accent: 'packs',
        isAuto: true,
        subgroups: packSubgroups,
        looseFlows: [],
        allItems: packSubgroups.flatMap((sg) => sg.items),
      });
    }

    return { customFolders, rootGroups, autoFolders };
  }

  // ── Cross-Tab Sync Subscription ────────────────────────────────────────────
  if (window.HecosFlowsSync && typeof window.HecosFlowsSync.onSync === 'function') {
    window.HecosFlowsSync.onSync((msg) => {
      if (msg && msg.type === 'folders_changed' && msg.fromRemote) {
        if (Array.isArray(msg.folders)) {
          _folders = msg.folders;
          _loaded = true;
          _emitChange(true);
        } else {
          loadFolders(true);
        }
      }
    });
  }

  // Preload once lazily
  loadFolders();

  window.HecosFlowsFolders = {
    AUTO_COMPANION_ID,
    AUTO_PACKS_ID,
    loadFolders,
    getFolders,
    onFoldersChange,
    isGroupInCustomFolder,
    isFlowInCustomFolder,
    createFolder,
    renameFolder,
    assignToFolder,
    unassignItems,
    deleteFolder,
    promptCreateFolder,
    promptRenameFolder,
    promptMoveToFolder,
    confirmDeleteFolder,
    buildHierarchy,
  };
})();
