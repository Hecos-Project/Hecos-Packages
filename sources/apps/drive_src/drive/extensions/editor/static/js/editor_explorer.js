/**
 * editor_explorer.js
 * Project Explorer sidebar tree, directory caching, Git-changes filter,
 * and file/folder CRUD actions (New File, New Folder, Rename, Delete).
 */

let treeRootPath = '';
const expandedDirs = new Set();
const dirCache = new Map(); // normDir -> entries[]
let changesOnlyFilter = false;

function toggleSidebar(forceOpen) {
  const sb = document.getElementById('sidebar');
  if (!sb) return;
  if (typeof forceOpen === 'boolean') {
    sb.classList.toggle('collapsed', !forceOpen);
  } else {
    sb.classList.toggle('collapsed');
  }
}

function _initSidebarEvents() {
  document.getElementById('sidebar-toggle-btn')?.addEventListener('click', () => toggleSidebar());
  document.getElementById('sb-close-btn')?.addEventListener('click', () => toggleSidebar(false));
  document.getElementById('sb-refresh-btn')?.addEventListener('click', () => {
    dirCache.clear();
    if (treeRootPath) loadTreeRoot(treeRootPath, activeFilePath);
  });
  document.getElementById('sb-up-btn')?.addEventListener('click', () => {
    const parent = _parentDir(treeRootPath);
    if (parent && parent !== treeRootPath) {
      loadTreeRoot(parent, activeFilePath);
    }
  });
  document.getElementById('sb-changes-btn')?.addEventListener('click', () => {
    changesOnlyFilter = !changesOnlyFilter;
    document.getElementById('sb-changes-btn')?.classList.toggle('is-active', changesOnlyFilter);
    renderExplorerTree();
    showToast(changesOnlyFilter ? 'Showing modified & new Git files only' : 'Showing all Explorer files');
  });
  document.getElementById('sb-newfile-btn')?.addEventListener('click', createNewFileInTree);
  document.getElementById('sb-newfolder-btn')?.addEventListener('click', createNewFolderInTree);
}

async function _fetchDirEntries(dirPath) {
  const norm = _normPath(dirPath);
  if (dirCache.has(norm)) return dirCache.get(norm);
  const resp = await fetch(`/drive/api/list?path=${encodeURIComponent(norm)}`);
  const data = await resp.json();
  if (!data.ok || !Array.isArray(data.entries)) return [];
  const baseAbs = _normPath(data.abs_path || norm);
  const sorted = data.entries.map((entry) => ({
    ...entry,
    abs_path: entry.abs_path
      ? _normPath(entry.abs_path)
      : (baseAbs.endsWith('/') ? `${baseAbs}${entry.name}` : `${baseAbs}/${entry.name}`),
  })).sort((a, b) => {
    if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
    return String(a.name).localeCompare(String(b.name));
  });
  dirCache.set(norm, sorted);
  return sorted;
}

async function loadTreeRoot(rootPath, revealFilePath) {
  treeRootPath = _normPath(rootPath);
  expandedDirs.add(treeRootPath);

  const rootLabel = document.getElementById('sidebar-root-label');
  const pathEl = document.getElementById('sidebar-path');
  if (rootLabel) rootLabel.innerHTML = `<i class="fas fa-folder-open"></i> ${_esc(_baseName(treeRootPath) || treeRootPath)}`;
  if (pathEl) { pathEl.textContent = treeRootPath; pathEl.title = treeRootPath; }

  // Auto-expand ancestors of active file inside treeRootPath
  if (revealFilePath) {
    const revNorm = _normPath(revealFilePath);
    if (revNorm.toLowerCase().startsWith(treeRootPath.toLowerCase() + '/')) {
      let cur = _parentDir(revNorm);
      while (cur && cur.toLowerCase().startsWith(treeRootPath.toLowerCase()) && cur !== treeRootPath) {
        expandedDirs.add(cur);
        await _fetchDirEntries(cur);
        cur = _parentDir(cur);
      }
    }
  }

  await _fetchDirEntries(treeRootPath);
  renderExplorerTree();
  if (activeFilePath && openTabs.has(activeFilePath)) {
    _syncTitleAndNav(openTabs.get(activeFilePath));
  }
}

function renderExplorerTree() {
  const body = document.getElementById('sidebar-body');
  if (!body || !treeRootPath) return;
  body.innerHTML = '';
  const rootList = document.createElement('ul');
  rootList.className = 'sb-tree-list';
  _appendTreeNodes(rootList, treeRootPath, 0);
  if (!rootList.children.length && changesOnlyFilter) {
    body.innerHTML = '<div class="sb-empty">No modified or untracked Git files detected.</div>';
    return;
  }
  body.appendChild(rootList);
}

function _appendTreeNodes(containerEl, dirPath, depth) {
  const entries = dirCache.get(_normPath(dirPath)) || [];
  const skipHidden = new Set(['__pycache__', '.git', 'node_modules', '.pytest_cache']);
  const ordered = entries.filter(e => !skipHidden.has(e.name) && !e.name.startsWith('.aider.tags'));
  const hiddenNoise = entries.filter(e => skipHidden.has(e.name) || e.name.startsWith('.aider.tags'));
  const all = changesOnlyFilter ? ordered : [...ordered, ...hiddenNoise];

  all.forEach((entry) => {
    const entryNorm = _normPath(entry.abs_path || entry.path);
    const li = document.createElement('li');

    if (entry.is_dir) {
      const dirStatus = _getDirGitStatus(entryNorm);
      if (changesOnlyFilter && !dirStatus) return;
      const isExp = expandedDirs.has(entryNorm);
      const row = document.createElement('div');
      row.className = 'sb-dir-item';
      row.style.paddingLeft = `${10 + depth * 14}px`;
      row.title = dirStatus ? `${entryNorm} [contains ${dirStatus} changes]` : entryNorm;
      row.innerHTML = `
        <span class="sb-dir-chevron">${isExp ? '▾' : '▸'}</span>
        <span class="sb-file-icon">${_fileIcon(entry.name, true, isExp)}</span>
        <span class="sb-file-name"></span>
        ${dirStatus ? `<span class="git-dir-badge git-${_esc(dirStatus)}" title="Contains modified/new files">${_esc(dirStatus)}</span>` : ''}
      `;
      const nameEl = row.querySelector('.sb-file-name');
      nameEl.textContent = entry.name;
      if (dirStatus) nameEl.classList.add(`git-name-${dirStatus}`);
      _attachRowActions(row, entryNorm, entry.name, true);
      row.onclick = async () => {
        if (expandedDirs.has(entryNorm)) {
          expandedDirs.delete(entryNorm);
          renderExplorerTree();
        } else {
          expandedDirs.add(entryNorm);
          await _fetchDirEntries(entryNorm);
          renderExplorerTree();
        }
      };
      li.appendChild(row);

      if (isExp) {
        const sub = document.createElement('ul');
        sub.className = 'sb-tree-list';
        _appendTreeNodes(sub, entryNorm, depth + 1);
        li.appendChild(sub);
      }
    } else {
      const fileStatus = _getFileGitStatus(entryNorm);
      if (changesOnlyFilter && !fileStatus) return;
      const editable = _isEditableFile(entry.name);
      const row = document.createElement('div');
      row.className = 'sb-file-item' +
        (activeFilePath && activeFilePath.toLowerCase() === entryNorm.toLowerCase() ? ' active' : '') +
        (editable ? '' : ' dimmed');
      row.dataset.filePath = entryNorm;
      row.style.paddingLeft = `${24 + depth * 14}px`;
      const statusLabelMap = { M: 'Modified', U: 'Untracked (New)', A: 'Added', D: 'Deleted', R: 'Renamed' };
      const stSuffix = fileStatus ? ` [${statusLabelMap[fileStatus] || fileStatus}]` : '';
      row.title = editable ? `${entryNorm}${stSuffix}` : `${entryNorm} (binary/non-code)`;
      row.innerHTML = `
        <span class="sb-file-icon">${_fileIcon(entry.name, false, false)}</span>
        <span class="sb-file-name"></span>
        ${fileStatus ? `<span class="git-badge git-${_esc(fileStatus)}" title="${_esc(statusLabelMap[fileStatus] || fileStatus)}">${_esc(fileStatus)}</span>` : ''}
      `;
      const nameEl = row.querySelector('.sb-file-name');
      nameEl.textContent = entry.name;
      if (fileStatus) nameEl.classList.add(`git-name-${fileStatus}`);
      _attachRowActions(row, entryNorm, entry.name, false);
      row.onclick = () => {
        if (editable) {
          openFileTab(entryNorm);
        } else {
          showToast('File type not editable in Monaco', true);
        }
      };
      li.appendChild(row);
    }

    containerEl.appendChild(li);
  });
}

function _attachRowActions(row, entryNorm, entryName, isDir) {
  const wrap = document.createElement('span');
  wrap.className = 'sb-row-actions';

  const renBtn = document.createElement('button');
  renBtn.type = 'button';
  renBtn.className = 'sb-row-act-btn';
  renBtn.title = `Rename ${entryName}`;
  renBtn.innerHTML = '<i class="fas fa-pen"></i>';
  renBtn.onclick = (ev) => {
    ev.stopPropagation();
    renameTreeEntry(entryNorm, entryName, isDir);
  };

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'sb-row-act-btn danger';
  delBtn.title = `Delete ${entryName}`;
  delBtn.innerHTML = '<i class="fas fa-trash"></i>';
  delBtn.onclick = (ev) => {
    ev.stopPropagation();
    deleteTreeEntry(entryNorm, entryName, isDir);
  };

  wrap.appendChild(renBtn);
  wrap.appendChild(delBtn);
  row.appendChild(wrap);
}

function _highlightSidebarFile(normPath) {
  document.querySelectorAll('#sidebar-body .sb-file-item').forEach((el) => {
    const same = (el.dataset.filePath || '').toLowerCase() === String(normPath || '').toLowerCase();
    el.classList.toggle('active', same);
  });
}

async function createNewFileInTree() {
  const targetDir = treeRootPath || _parentDir(activeFilePath);
  if (!targetDir) return;
  const name = prompt(`Create new file inside ${targetDir}:`, 'new_module.py');
  if (!name || !name.trim()) return;

  try {
    const resp = await fetch('/drive/api/editor/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dir_path: targetDir, name: name.trim(), content: '' }),
    });
    const data = await resp.json();
    if (!data.ok) {
      showToast(data.error || 'Failed creating file', true);
      return;
    }
    dirCache.delete(_normPath(targetDir));
    await _fetchDirEntries(targetDir);
    renderExplorerTree();
    await openFileTab(data.path);
    showToast(`✓ Created ${data.filename}`);
  } catch (e) {
    showToast(`Create error: ${e}`, true);
  }
}

async function createNewFolderInTree() {
  const targetDir = treeRootPath || _parentDir(activeFilePath);
  if (!targetDir) return;
  const name = prompt(`Create new folder inside ${targetDir}:`, 'new_folder');
  if (!name || !name.trim()) return;

  try {
    const resp = await fetch('/drive/api/editor/mkdir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dir_path: targetDir, name: name.trim() }),
    });
    const data = await resp.json();
    if (!data.ok) {
      showToast(data.error || 'Failed creating folder', true);
      return;
    }
    expandedDirs.add(_normPath(data.path));
    await _refreshExpandedTree();
    showToast(`✓ Folder created: ${data.name}`);
  } catch (e) {
    showToast(`Folder error: ${e}`, true);
  }
}

function _rekeyRenamedTabs(oldNorm, newNorm, isDir) {
  const oldLow = oldNorm.toLowerCase();
  const entries = Array.from(openTabs.entries());
  for (const [tPath, tab] of entries) {
    const tLow = tPath.toLowerCase();
    let updatedPath = '';
    if (!isDir && tLow === oldLow) {
      updatedPath = newNorm;
    } else if (isDir && tLow.startsWith(oldLow + '/')) {
      updatedPath = newNorm + tPath.slice(oldNorm.length);
    }
    if (!updatedPath) continue;
    openTabs.delete(tPath);
    tab.path = updatedPath;
    tab.name = _baseName(updatedPath);
    openTabs.set(updatedPath, tab);
    const idx = tabOrder.indexOf(tPath);
    if (idx >= 0) tabOrder[idx] = updatedPath;
    if (activeFilePath === tPath) {
      activeFilePath = updatedPath;
      _syncTitleAndNav(tab);
    }
  }
  if (isDir) {
    for (const d of Array.from(expandedDirs)) {
      const dLow = d.toLowerCase();
      if (dLow === oldLow) {
        expandedDirs.delete(d);
        expandedDirs.add(newNorm);
      } else if (dLow.startsWith(oldLow + '/')) {
        expandedDirs.delete(d);
        expandedDirs.add(newNorm + d.slice(oldNorm.length));
      }
    }
  }
}

async function renameTreeEntry(entryNorm, curName, isDir) {
  const newName = prompt(`Rename "${curName}" to:`, curName);
  if (!newName || !newName.trim() || newName.trim() === curName) return;

  try {
    const resp = await fetch('/drive/api/editor/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: entryNorm, new_name: newName.trim() }),
    });
    const data = await resp.json();
    if (!data.ok) {
      showToast(data.error || 'Rename failed', true);
      return;
    }
    _rekeyRenamedTabs(_normPath(data.old_path || entryNorm), _normPath(data.new_path), isDir);
    renderTabs();
    await _refreshExpandedTree();
    window.HecosIDEPanels?.renderProblems?.();
    showToast(`✓ Renamed to ${data.name}`);
  } catch (e) {
    showToast(`Rename error: ${e}`, true);
  }
}

async function deleteTreeEntry(entryNorm, curName, isDir) {
  if (!confirm(`Delete ${isDir ? 'folder' : 'file'} "${curName}" permanently?`)) return;

  try {
    const resp = await fetch('/drive/api/editor/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: entryNorm }),
    });
    const data = await resp.json();
    if (!data.ok) {
      showToast(data.error || 'Delete failed', true);
      return;
    }
    const delLow = _normPath(entryNorm).toLowerCase();
    const matching = tabOrder.filter((p) => {
      const pLow = p.toLowerCase();
      return pLow === delLow || (isDir && pLow.startsWith(delLow + '/'));
    });
    for (const mPath of matching) {
      const idx = _forceDropTab(mPath);
      _selectFallbackTabAfterClose(mPath, idx);
    }
    if (isDir) {
      for (const d of Array.from(expandedDirs)) {
        const dLow = d.toLowerCase();
        if (dLow === delLow || dLow.startsWith(delLow + '/')) expandedDirs.delete(d);
      }
    }
    await _refreshExpandedTree();
    window.HecosIDEPanels?.renderProblems?.();
    showToast(`Deleted ${curName}`);
  } catch (e) {
    showToast(`Delete error: ${e}`, true);
  }
}
