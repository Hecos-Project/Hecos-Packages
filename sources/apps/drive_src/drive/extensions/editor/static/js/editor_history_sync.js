/**
 * editor_history_sync.js
 * Real-time Live Disk Sync polling, external conflict resolution banner,
 * and Git Checkpoints / Restore modal for Hecos Monaco IDE.
 */

const LIVE_SYNC_KEY = 'hecos_monaco_live_sync';
let _liveSyncTimer = null;
let _lastTreeSig = '';
let _lastWatchedRoot = '';
let _isPollingDisk = false;

function _isLiveSyncEnabled() {
  try {
    return localStorage.getItem(LIVE_SYNC_KEY) !== 'false';
  } catch (e) {
    return true;
  }
}

function _updateConflictBanner(tab) {
  const banner = document.getElementById('disk-conflict-banner');
  if (!banner) return;
  banner.style.display = (tab && tab.hasDiskConflict) ? 'flex' : 'none';
}

async function _reloadTabFromDisk(tab, preserveUndo) {
  if (!tab || !editor) return;
  try {
    const resp = await fetch(`/drive/api/editor/read?path=${encodeURIComponent(tab.path)}`);
    const data = await resp.json();
    if (!data.ok) return;

    const newText = String(data.content ?? '');
    tab.lastMtimeNs = Number(data.mtime_ns || tab.lastMtimeNs || 0);
    tab.hasDiskConflict = false;
    tab.originalContent = newText;
    tab.gitStatus = data.git_status || _getFileGitStatus(tab.path);
    if (typeof data.base_content === 'string') {
      tab.baseContent = data.base_content;
      tab.baseLabel = data.base_label || tab.baseLabel || 'HEAD';
    }

    if (tab.model.getValue() !== newText) {
      const wasActive = (activeFilePath === tab.path);
      const savedView = wasActive ? editor.saveViewState() : tab.viewState;
      if (preserveUndo) {
        tab.model.pushEditOperations(
          [],
          [{ range: tab.model.getFullModelRange(), text: newText }],
          () => null
        );
      } else {
        tab.model.setValue(newText);
      }
      tab.isModified = false;
      if (wasActive) {
        if (savedView) editor.restoreViewState(savedView);
        document.getElementById('save-btn').disabled = true;
        _syncTitleAndNav(tab);
        setMsg('⚡ Synced from disk', 'ok');
        setTimeout(() => setMsg(''), 2200);
      }
      renderTabs();
    } else {
      tab.isModified = false;
      renderTabs();
    }
    if (tab.path === activeFilePath) {
      _applyInlineDiffDecorations(tab);
      if (diffViewActive) _syncDiffEditorModels(tab);
    }
    _setTabDiagnostics(tab, Array.isArray(data.diagnostics) ? data.diagnostics : []);
    _updateConflictBanner(tab);
  } catch (e) {}
}

async function _refreshExpandedTree() {
  if (!treeRootPath || window.NO_SIDEBAR) return;
  const dirs = Array.from(expandedDirs);
  if (!dirs.includes(treeRootPath)) dirs.unshift(treeRootPath);
  dirCache.clear();
  for (const d of dirs) {
    await _fetchDirEntries(d);
  }
  renderExplorerTree();
  if (activeFilePath) _highlightSidebarFile(activeFilePath);
}

async function _pollDiskWatch() {
  if (_isPollingDisk || !_isLiveSyncEnabled()) return;
  if (!tabOrder.length && !treeRootPath) return;
  if (_lastWatchedRoot !== treeRootPath) {
    _lastWatchedRoot = treeRootPath;
    _lastTreeSig = '';
  }
  _isPollingDisk = true;
  try {
    const expList = (typeof expandedDirs !== 'undefined' && expandedDirs) ? Array.from(expandedDirs) : [];
    const resp = await fetch('/drive/api/editor/watch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths: tabOrder, tree_root: treeRootPath, expanded_dirs: expList }),
    });
    if (!resp.ok) return;
    const data = await resp.json();
    if (!data.ok) return;

    const gitChanged = data.git_statuses ? _setGitStatuses(data.git_statuses) : false;
    const newSig = String(data.tree_sig || '');
    const treeChanged = Boolean(newSig && _lastTreeSig && newSig !== _lastTreeSig);
    if (newSig) _lastTreeSig = newSig;

    if (treeChanged) {
      await _refreshExpandedTree();
    } else if (gitChanged) {
      renderExplorerTree();
      if (activeFilePath) _highlightSidebarFile(activeFilePath);
    }
    if (gitChanged) {
      renderTabs();
      if (activeFilePath && openTabs.has(activeFilePath)) {
        _applyInlineDiffDecorations(openTabs.get(activeFilePath));
      }
    }

    const files = data.files || {};
    for (const norm of tabOrder) {
      const tab = openTabs.get(norm);
      if (!tab) continue;
      const info = files[norm] || files[Object.keys(files).find(k => k.toLowerCase() === norm.toLowerCase())];
      if (!info || !info.exists || !info.mtime_ns) continue;
      if (tab.lastMtimeNs && info.mtime_ns !== tab.lastMtimeNs) {
        if (!tab.isModified) {
          await _reloadTabFromDisk(tab, true);
        } else {
          tab.lastMtimeNs = info.mtime_ns;
          tab.hasDiskConflict = true;
          if (activeFilePath === norm) _updateConflictBanner(tab);
        }
      } else if (!tab.lastMtimeNs) {
        tab.lastMtimeNs = info.mtime_ns;
      }
    }
  } catch (e) {
  } finally {
    _isPollingDisk = false;
  }
}

async function openHistoryModal() {
  const backdrop = document.getElementById('history-modal-backdrop');
  const body = document.getElementById('history-modal-body');
  const sub = document.getElementById('history-modal-sub');
  if (!backdrop || !body) return;
  const target = activeFilePath || treeRootPath || window.FILE_PATH;
  backdrop.style.display = 'flex';
  if (sub) sub.textContent = _baseName(target);
  body.innerHTML = '<div class="sb-empty">Loading Git checkpoints &amp; commits…</div>';

  try {
    const resp = await fetch(`/drive/api/editor/history?path=${encodeURIComponent(target)}`);
    const data = await resp.json();
    if (!data.ok || !data.has_git) {
      body.innerHTML = `<div class="sb-empty">${_esc(data.message || 'No Git history yet in this folder. Click "Snapshot Now" to initialize a restore point.')}</div>`;
      return;
    }
    const entries = data.entries || [];
    if (!entries.length) {
      body.innerHTML = '<div class="sb-empty">No checkpoints or commits yet. Click <strong>Snapshot Now</strong> to create one.</div>';
      return;
    }
    body.innerHTML = entries.map((e) => `
      <div class="history-row">
        <div class="history-row-meta">
          <div>
            <span class="history-kind-pill ${e.kind === 'checkpoint' ? 'history-kind-cp' : 'history-kind-cm'}">${e.kind === 'checkpoint' ? 'CHECKPOINT' : 'COMMIT'}</span>
            <strong>${_esc(e.label)}</strong>
            <span style="font-size:11px; color:var(--muted); margin-left:6px;">${_esc(e.when)}</span>
          </div>
          <div style="font-size:12px; color:var(--text);">${_esc(e.subject)}</div>
        </div>
        <div style="display:flex; gap:6px;">
          ${data.file_rel ? `<button type="button" class="btn btn-drive history-act-btn" data-scope="file" data-ref="${_esc(e.ref)}" title="Restore only ${_esc(data.file_rel)}">Restore File</button>` : ''}
          <button type="button" class="btn btn-drive history-act-btn" data-scope="project" data-ref="${_esc(e.ref)}" title="Restore all tracked files in project">Restore Project</button>
        </div>
      </div>
    `).join('');

    body.querySelectorAll('.history-act-btn').forEach((btn) => {
      btn.onclick = async () => {
        const ref = btn.dataset.ref;
        const scope = btn.dataset.scope;
        const label = scope === 'project' ? 'all tracked files in the project' : _baseName(target);
        if (!confirm(`Restore ${label} to ${ref}? (A safety snapshot will be saved first.)`)) return;
        btn.disabled = true;
        try {
          const r2 = await fetch('/drive/api/editor/restore', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: target, ref, scope }),
          });
          const d2 = await r2.json();
          if (!d2.ok) {
            showToast(d2.error || d2.message || 'Restore failed', true);
            return;
          }
          showToast('✓ ' + (d2.message || 'Restored cleanly'));
          backdrop.style.display = 'none';
          for (const norm of tabOrder) {
            const t = openTabs.get(norm);
            if (t) await _reloadTabFromDisk(t, true);
          }
          await _refreshExpandedTree();
          await _pollDiskWatch();
        } catch (err) {
          showToast('Restore error: ' + err, true);
        } finally {
          btn.disabled = false;
        }
      };
    });
  } catch (err) {
    body.innerHTML = `<div class="sb-empty">Failed loading history: ${_esc(err)}</div>`;
  }
}

function _initLiveSyncAndHistory() {
  document.getElementById('diff-toggle-btn')?.addEventListener('click', () => toggleDiffView());
  const liveBtn = document.getElementById('live-sync-btn');
  function _syncBtnUi() {
    if (!liveBtn) return;
    const on = _isLiveSyncEnabled();
    liveBtn.classList.toggle('is-active', on);
    liveBtn.innerHTML = on ? '<i class="fas fa-bolt"></i> Live' : '<i class="fas fa-pause"></i> Paused';
  }
  _syncBtnUi();
  liveBtn?.addEventListener('click', () => {
    const next = !_isLiveSyncEnabled();
    try { localStorage.setItem(LIVE_SYNC_KEY, next ? 'true' : 'false'); } catch (e) {}
    _syncBtnUi();
    showToast(next ? '⚡ Live Disk Sync enabled' : '⏸ Live Disk Sync paused');
    if (next) _pollDiskWatch();
  });

  document.getElementById('conflict-reload-btn')?.addEventListener('click', async () => {
    if (activeFilePath && openTabs.has(activeFilePath)) {
      await _reloadTabFromDisk(openTabs.get(activeFilePath), true);
    }
  });
  document.getElementById('conflict-keep-btn')?.addEventListener('click', () => {
    if (activeFilePath && openTabs.has(activeFilePath)) {
      const t = openTabs.get(activeFilePath);
      t.hasDiskConflict = false;
      _updateConflictBanner(t);
    }
  });

  document.getElementById('git-restore-btn')?.addEventListener('click', openHistoryModal);
  const backdrop = document.getElementById('history-modal-backdrop');
  document.getElementById('history-close-btn')?.addEventListener('click', () => {
    if (backdrop) backdrop.style.display = 'none';
  });
  backdrop?.addEventListener('click', (e) => {
    if (e.target === backdrop) backdrop.style.display = 'none';
  });
  document.getElementById('history-snapshot-btn')?.addEventListener('click', async () => {
    const target = activeFilePath || treeRootPath || window.FILE_PATH;
    if (!target) return;
    const r = await fetch('/drive/api/editor/checkpoint', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: target, message: 'manual snapshot from Monaco' }),
    });
    const d = await r.json();
    showToast(d.message || (d.ok ? 'Snapshot saved' : 'Snapshot failed'), !d.ok);
    if (d.ok) openHistoryModal();
  });

  if (_liveSyncTimer) clearInterval(_liveSyncTimer);
  _liveSyncTimer = setInterval(() => {
    if (document.visibilityState === 'visible') _pollDiskWatch();
  }, 2000);

  const _triggerOnResume = () => {
    if (document.visibilityState === 'visible') _pollDiskWatch();
  };
  window.addEventListener('focus', _triggerOnResume);
  document.addEventListener('visibilitychange', _triggerOnResume);

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('hecos_workspace_bus');
      ch.onmessage = (ev) => {
        const t = ev && ev.data && ev.data.type;
        if (t === 'wr_files_changed' || t === 'wr_runs_changed') _pollDiskWatch();
      };
    }
  } catch (e) {}
  window.addEventListener('storage', (ev) => {
    if (ev.key !== 'hecos_workspace_bus_event' || !ev.newValue) return;
    try {
      const msg = JSON.parse(ev.newValue);
      if (msg && (msg.type === 'wr_files_changed' || msg.type === 'wr_runs_changed')) _pollDiskWatch();
    } catch (e) {}
  });
}
