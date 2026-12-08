/**
 * editor_ide_panels.js
 * Modular IDE panels & commands for Hecos Monaco Editor:
 * - Ctrl+P Quick Open palette
 * - Ctrl+Shift+F Cross-file workspace search
 * - Live Problems list & status bar counters
 * - Git Commit action
 * - Collapsible & resizable bottom IDE drawer (Problems / Run & Test / Terminal / Web Preview)
 */
(function () {
  let _initialized = false;
  let _bottomOpen = false;
  let _activeBottomTab = 'problems';
  let _quickFiles = [];
  let _quickFiltered = [];
  let _quickSelectedIdx = 0;

  let _activeRunId = '';
  let _logPollTimer = null;
  let _logOffset = 0;
  let _previewUrl = '';

  const _shellHistory = [];
  let _shellHistIdx = -1;

  function _ide() {
    return window.HecosIDE || null;
  }

  function _escHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[c]));
  }

  function _toast(msg, isError) {
    if (typeof showToast === 'function') {
      showToast(msg, !!isError);
    }
  }

  function _getWorkspaceRoot() {
    const st = _ide()?.getState?.();
    const raw = st?.treeRootPath || window.WORKSPACE_ROOT || st?.activeFilePath || window.FILE_PATH || '';
    return String(raw).replace(/\\/g, '/');
  }

  function _getActiveTargetPath() {
    const st = _ide()?.getState?.();
    return st?.activeFilePath || _getWorkspaceRoot();
  }

  function _layoutEditorSoon() {
    requestAnimationFrame(() => {
      try {
        if (typeof editor !== 'undefined' && editor && typeof editor.layout === 'function') {
          editor.layout();
        }
        if (typeof diffEditor !== 'undefined' && diffEditor && typeof diffEditor.layout === 'function') {
          diffEditor.layout();
        }
      } catch (e) {}
    });
  }

  // ── Collapsible & Resizable Bottom Drawer ───────────────────────────
  function switchBottomTab(tabName) {
    const target = tabName || 'problems';
    _activeBottomTab = target;
    document.querySelectorAll('.ide-ptab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.ideTab === target);
    });
    document.querySelectorAll('.ide-pane').forEach((pane) => {
      pane.classList.toggle('active', pane.id === `ide-pane-${target}`);
    });
    if (target === 'terminal') {
      setTimeout(() => document.getElementById('ide-shell-input')?.focus(), 20);
    }
    if (target === 'preview' && !_previewUrl) {
      _maybePreviewActiveHtml();
    }
  }

  function openBottomPanel(tabName) {
    const panel = document.getElementById('ide-bottom-panel');
    const resizer = document.getElementById('ide-panel-resizer');
    if (!panel) return;
    _bottomOpen = true;
    panel.style.display = 'flex';
    if (resizer) resizer.style.display = 'block';
    document.getElementById('panel-toggle-btn')?.classList.add('is-active');
    if (tabName) {
      switchBottomTab(tabName);
    } else {
      switchBottomTab(_activeBottomTab);
    }
    _layoutEditorSoon();
  }

  function closeBottomPanel() {
    const panel = document.getElementById('ide-bottom-panel');
    const resizer = document.getElementById('ide-panel-resizer');
    if (!panel) return;
    _bottomOpen = false;
    panel.style.display = 'none';
    if (resizer) resizer.style.display = 'none';
    document.getElementById('panel-toggle-btn')?.classList.remove('is-active');
    _layoutEditorSoon();
  }

  function toggleBottomPanel(tabName) {
    if (!_bottomOpen) {
      openBottomPanel(tabName || _activeBottomTab);
      return;
    }
    if (tabName && tabName !== _activeBottomTab) {
      switchBottomTab(tabName);
      return;
    }
    closeBottomPanel();
  }

  function _initResizer() {
    const resizer = document.getElementById('ide-panel-resizer');
    const panel = document.getElementById('ide-bottom-panel');
    if (!resizer || !panel) return;

    let dragging = false;
    let startY = 0;
    let startH = 230;

    resizer.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      dragging = true;
      startY = ev.clientY;
      startH = panel.getBoundingClientRect().height || 230;
      document.body.style.cursor = 'row-resize';
    });

    window.addEventListener('mousemove', (ev) => {
      if (!dragging) return;
      const dy = startY - ev.clientY;
      const maxH = Math.max(180, Math.round(window.innerHeight * 0.65));
      const nextH = Math.max(110, Math.min(maxH, Math.round(startH + dy)));
      panel.style.height = `${nextH}px`;
      _layoutEditorSoon();
    });

    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      document.body.style.cursor = '';
      _layoutEditorSoon();
    });
  }

  // ── Live Problems Panel & Status Bar Counters ───────────────────────
  function renderProblems() {
    const state = _ide()?.getState?.();
    const tabsMap = state?.openTabs;
    const activePath = state?.activeFilePath || '';

    const errEl = document.getElementById('status-err-count');
    const warnEl = document.getElementById('status-warn-count');
    const badgeEl = document.getElementById('ide-prob-badge');
    const container = document.getElementById('ide-pane-problems');

    const rows = [];
    let errCount = 0;
    let warnCount = 0;

    if (tabsMap && typeof tabsMap.forEach === 'function') {
      tabsMap.forEach((tab) => {
        const diags = Array.isArray(tab.diagnostics) ? tab.diagnostics : [];
        diags.forEach((d) => {
          if (d.severity === 'error') errCount++;
          else warnCount++;
          rows.push({ tab, diag: d, isActive: tab.path === activePath });
        });
      });
    }

    rows.sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      const sevRank = (s) => (s === 'error' ? 0 : (s === 'warning' ? 1 : 2));
      const dr = sevRank(a.diag.severity) - sevRank(b.diag.severity);
      if (dr !== 0) return dr;
      return Number(a.diag.line || 1) - Number(b.diag.line || 1);
    });

    const total = rows.length;
    if (errEl) errEl.textContent = String(errCount);
    if (warnEl) warnEl.textContent = String(warnCount);
    if (badgeEl) {
      badgeEl.textContent = String(total);
      badgeEl.classList.toggle('has-err', errCount > 0);
    }
    if (!container) return;

    if (!total) {
      container.innerHTML = '<div class="sb-empty">No syntax or lint issues detected.</div>';
      return;
    }

    container.innerHTML = '';
    rows.forEach(({ tab, diag }) => {
      const row = document.createElement('div');
      row.className = 'ide-prob-row';
      const isErr = diag.severity === 'error';
      const sevCls = isErr ? 'ide-prob-sev-error' : 'ide-prob-sev-warning';
      const iconCls = isErr ? 'fa-times-circle' : 'fa-exclamation-triangle';
      const codeStr = diag.code ? `[${diag.code}] ` : '';
      const ln = Math.max(1, Number(diag.line || 1));
      const cl = Math.max(1, Number(diag.col || 1));
      row.innerHTML = `
        <i class="fas ${iconCls} ${sevCls}"></i>
        <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${_escHtml(codeStr)}${_escHtml(diag.message || '')}</span>
        <span style="color:var(--muted);flex-shrink:0;">${_escHtml(tab.name)}:${ln}:${cl}</span>
      `;
      row.title = `${tab.path}:${ln}:${cl} (${diag.source || 'lint'})`;
      row.onclick = () => _ide()?.openFileAt?.(tab.path, ln, cl);
      container.appendChild(row);
    });
  }

  // ── Ctrl+P Quick Open Palette ───────────────────────────────────────
  function _renderQuickList() {
    const listEl = document.getElementById('quick-open-list');
    const qInput = document.getElementById('quick-open-input');
    if (!listEl) return;

    const raw = (qInput?.value || '').trim().toLowerCase();
    const tokens = raw ? raw.split(/\s+/).filter(Boolean) : [];
    _quickFiltered = _quickFiles.filter((f) => {
      if (!tokens.length) return true;
      const hay = `${f.name} ${f.rel}`.toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    }).slice(0, 60);

    if (!_quickFiltered.length) {
      listEl.innerHTML = '<div class="sb-empty">No matching files found.</div>';
      _quickSelectedIdx = 0;
      return;
    }
    if (_quickSelectedIdx >= _quickFiltered.length) _quickSelectedIdx = 0;

    listEl.innerHTML = '';
    _quickFiltered.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'qo-item' + (idx === _quickSelectedIdx ? ' active' : '');
      row.innerHTML = `
        <span>${_escHtml(item.name)}</span>
        <span class="qo-rel">${_escHtml(item.rel)}</span>
      `;
      row.onclick = () => _pickQuickItem(idx);
      listEl.appendChild(row);
    });
  }

  function _pickQuickItem(idx) {
    const item = _quickFiltered[idx];
    if (!item) return;
    closeQuickOpen();
    _ide()?.openFileAt?.(item.path, 1, 1);
  }

  async function openQuickOpen() {
    const backdrop = document.getElementById('quick-open-backdrop');
    const input = document.getElementById('quick-open-input');
    const listEl = document.getElementById('quick-open-list');
    if (!backdrop || !input || !listEl) return;

    backdrop.style.display = 'flex';
    input.value = '';
    _quickSelectedIdx = 0;
    listEl.innerHTML = '<div class="sb-empty">Indexing project files…</div>';
    input.focus();

    try {
      const root = _getWorkspaceRoot();
      const resp = await fetch(`/drive/api/editor/files?root=${encodeURIComponent(root)}`);
      const data = await resp.json();
      if (data.ok && Array.isArray(data.files)) {
        _quickFiles = data.files;
        _renderQuickList();
      } else {
        listEl.innerHTML = `<div class="sb-empty">${_escHtml(data.error || 'Could not list files')}</div>`;
      }
    } catch (e) {
      listEl.innerHTML = `<div class="sb-empty">File index error: ${_escHtml(e)}</div>`;
    }
  }

  function closeQuickOpen() {
    const backdrop = document.getElementById('quick-open-backdrop');
    if (backdrop) backdrop.style.display = 'none';
  }

  // ── Ctrl+Shift+F Cross-File Search Pane ─────────────────────────────
  function toggleSearchPane(forceOpen) {
    const pane = document.getElementById('sidebar-search-pane');
    const btn = document.getElementById('sb-search-btn');
    const sidebar = document.getElementById('sidebar');
    if (!pane) return;

    if (sidebar && sidebar.classList.contains('collapsed') && forceOpen !== false) {
      sidebar.classList.remove('collapsed');
    }
    const next = typeof forceOpen === 'boolean' ? forceOpen : pane.style.display === 'none';
    pane.style.display = next ? 'flex' : 'none';
    if (btn) btn.classList.toggle('is-active', next);
    if (next) {
      setTimeout(() => document.getElementById('sb-search-input')?.focus(), 20);
    }
  }

  function focusSearch() {
    toggleSearchPane(true);
  }

  async function runWorkspaceSearch() {
    const qInput = document.getElementById('sb-search-input');
    const globInput = document.getElementById('sb-search-glob');
    const caseCb = document.getElementById('sb-search-case');
    const metaEl = document.getElementById('sb-search-meta');
    const resEl = document.getElementById('sb-search-results');
    if (!qInput || !resEl) return;

    const query = qInput.value.trim();
    if (!query) {
      if (metaEl) metaEl.textContent = 'Enter query to search workspace';
      resEl.innerHTML = '';
      return;
    }

    const root = _getWorkspaceRoot();
    const glob = globInput ? globInput.value.trim() : '';
    const cs = caseCb && caseCb.checked ? '1' : '0';
    if (metaEl) metaEl.textContent = 'Searching workspace…';

    try {
      const url = `/drive/api/editor/search?root=${encodeURIComponent(root)}&q=${encodeURIComponent(query)}&glob=${encodeURIComponent(glob)}&case=${cs}`;
      const resp = await fetch(url);
      const data = await resp.json();
      if (!data.ok) {
        if (metaEl) metaEl.textContent = data.error || 'Search failed';
        resEl.innerHTML = '';
        return;
      }

      const matches = Array.isArray(data.matches) ? data.matches : [];
      if (metaEl) {
        metaEl.textContent = `${matches.length} match(es) across ${data.files_searched || 0} file(s)` + (data.truncated ? ' (capped)' : '');
      }
      if (!matches.length) {
        resEl.innerHTML = '<div class="sb-empty">No matches found.</div>';
        return;
      }

      resEl.innerHTML = '';
      matches.forEach((m) => {
        const hit = document.createElement('div');
        hit.className = 'sb-search-hit';
        hit.title = `${m.path}:${m.line}:${m.col}`;
        hit.innerHTML = `
          <span class="sb-search-hit-file">${_escHtml(m.rel)}:${m.line}:${m.col}</span>
          <span class="sb-search-hit-line">${_escHtml(m.text)}</span>
        `;
        hit.onclick = () => _ide()?.openFileAt?.(m.path, m.line, m.col);
        resEl.appendChild(hit);
      });
    } catch (e) {
      if (metaEl) metaEl.textContent = `Search error: ${e}`;
    }
  }

  // ── Git Commit Action ───────────────────────────────────────────────
  async function commitChanges() {
    const target = _getActiveTargetPath();
    if (!target) {
      _toast('Open a project or file first.', true);
      return;
    }
    const state = _ide()?.getState?.();
    const curTab = state?.openTabs?.get(state?.activeFilePath);
    if (curTab?.isModified) {
      if (confirm(`Save unsaved edits in ${curTab.name} before committing?`)) {
        await _ide()?.saveFile?.();
      }
    }

    const msg = prompt('Commit all workspace changes with message:', 'chore: update from Hecos IDE');
    if (!msg || !msg.trim()) return;

    try {
      const resp = await fetch('/drive/api/editor/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: target, message: msg.trim() }),
      });
      const data = await resp.json();
      _toast(data.message || (data.ok ? 'Committed' : (data.error || 'Commit failed')), !data.ok);
      if (data.ok && _ide()?.refreshWorkspaceAfterGit) {
        await _ide().refreshWorkspaceAfterGit();
      }
    } catch (e) {
      _toast(`Commit error: ${e}`, true);
    }
  }

  // ── Web Preview Helpers ─────────────────────────────────────────────
  function openPreviewUrl(url, displayLabel) {
    if (!url) return;
    _previewUrl = url;
    const frame = document.getElementById('ide-preview-frame');
    const lbl = document.getElementById('ide-preview-url-label');
    const pop = document.getElementById('ide-preview-open');
    if (frame) frame.src = url;
    if (lbl) lbl.textContent = displayLabel || url;
    if (pop) {
      pop.href = url;
      pop.style.display = 'inline-flex';
    }
    openBottomPanel('preview');
  }

  function _maybePreviewActiveHtml() {
    const st = _ide()?.getState?.();
    const active = st?.activeFilePath || '';
    if (/\.(html?|htm)$/i.test(active)) {
      const url = `/api/serve_html?path=${encodeURIComponent(active)}`;
      openPreviewUrl(url, active);
    }
  }

  function _renderDetectedUrls(runId, urls) {
    const wrap = document.getElementById('ide-run-urls');
    if (!wrap) return;
    wrap.innerHTML = '';
    if (!Array.isArray(urls) || !urls.length) return;
    urls.forEach((rawUrl, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-sm';
      const proxyUrl = runId ? `/api/workspace/preview_proxy/${encodeURIComponent(runId)}/` : rawUrl;
      btn.innerHTML = `<i class="fas fa-globe"></i> Open Preview${idx > 0 ? ` ${idx + 1}` : ''}`;
      btn.title = rawUrl;
      btn.onclick = () => openPreviewUrl(proxyUrl, `${rawUrl} (via proxy)`);
      wrap.appendChild(btn);
    });
  }

  // ── Run & Test Drawer ───────────────────────────────────────────────
  function _stopLogPoll() {
    if (_logPollTimer) {
      clearInterval(_logPollTimer);
      _logPollTimer = null;
    }
  }

  function _setRunBusy(running, runId) {
    const stopBtn = document.getElementById('ide-stop-btn');
    if (stopBtn) stopBtn.style.display = running && runId ? 'inline-flex' : 'none';
  }

  async function _pollRunLogs() {
    if (!_activeRunId) return;
    const consoleEl = document.getElementById('ide-run-console');
    const statusEl = document.getElementById('ide-run-status');
    try {
      const resp = await fetch(`/api/workspace/runs/${encodeURIComponent(_activeRunId)}/logs?offset=${_logOffset}&tail_bytes=131072`);
      const data = await resp.json();
      if (!data.ok) {
        _stopLogPoll();
        _setRunBusy(false, '');
        return;
      }
      if (consoleEl && data.chunk) {
        consoleEl.textContent += data.chunk;
        consoleEl.scrollTop = consoleEl.scrollHeight;
      }
      if (typeof data.offset === 'number') _logOffset = data.offset;
      if (Array.isArray(data.detected_urls) && data.detected_urls.length) {
        _renderDetectedUrls(_activeRunId, data.detected_urls);
      }
      if (data.status !== 'running') {
        _stopLogPoll();
        _setRunBusy(false, '');
        if (statusEl) {
          statusEl.textContent = `Finished (${data.status}, exit ${data.exit_code ?? '?'})`;
        }
      } else if (statusEl) {
        statusEl.textContent = `Running (${_activeRunId})`;
      }
    } catch (e) {}
  }

  async function triggerRun(mode) {
    openBottomPanel('runner');
    _stopLogPoll();
    _activeRunId = '';
    _logOffset = 0;

    const consoleEl = document.getElementById('ide-run-console');
    const statusEl = document.getElementById('ide-run-status');
    const target = _getActiveTargetPath();
    if (!target) {
      if (consoleEl) consoleEl.textContent = 'No active file or workspace path to run.';
      return;
    }

    if (/\.(html?|htm)$/i.test(target) && mode !== 'test') {
      const url = `/api/serve_html?path=${encodeURIComponent(target)}`;
      if (consoleEl) consoleEl.textContent = `Opened static HTML preview for ${target}`;
      if (statusEl) statusEl.textContent = 'Preview Ready';
      openPreviewUrl(url, target);
      return;
    }

    if (statusEl) statusEl.textContent = mode === 'test' ? 'Running test suite…' : 'Starting…';
    if (consoleEl) consoleEl.textContent = `Running (${mode}) on ${target}…\n`;
    _renderDetectedUrls('', []);

    try {
      const resp = await fetch('/api/workspace/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: target, mode: mode || 'auto' }),
      });
      const data = await resp.json();
      if (!data.ok && !data.output) {
        if (statusEl) statusEl.textContent = 'Error';
        if (consoleEl) consoleEl.textContent = data.error || 'Execution failed.';
        _setRunBusy(false, '');
        return;
      }

      _activeRunId = data.run_id || '';
      if (consoleEl) {
        consoleEl.textContent = data.output || '(no output)';
        consoleEl.scrollTop = consoleEl.scrollHeight;
      }
      if (Array.isArray(data.detected_urls) && data.detected_urls.length) {
        _renderDetectedUrls(_activeRunId, data.detected_urls);
      }

      if (data.status === 'running' && _activeRunId) {
        _setRunBusy(true, _activeRunId);
        if (statusEl) statusEl.textContent = `Running (${_activeRunId})`;
        _logPollTimer = setInterval(_pollRunLogs, 1100);
      } else {
        _setRunBusy(false, '');
        if (statusEl) {
          statusEl.textContent = `Finished (${data.status || 'done'}, exit ${data.exit_code ?? 0})`;
        }
      }
    } catch (e) {
      if (statusEl) statusEl.textContent = 'Network Error';
      if (consoleEl) consoleEl.textContent = `Request failed: ${e}`;
      _setRunBusy(false, '');
    }
  }

  async function stopActiveRun() {
    if (!_activeRunId) return;
    const stopId = _activeRunId;
    try {
      await fetch(`/api/workspace/runs/${encodeURIComponent(stopId)}/stop`, { method: 'POST' });
    } catch (e) {}
    _stopLogPoll();
    _setRunBusy(false, '');
    const statusEl = document.getElementById('ide-run-status');
    if (statusEl) statusEl.textContent = `Stopped (${stopId})`;
  }

  // ── Integrated Shell Terminal ───────────────────────────────────────
  function _appendShellLine(text) {
    const outEl = document.getElementById('ide-shell-output');
    if (!outEl) return;
    let combined = (outEl.textContent || '') + text;
    if (combined.length > 65000) {
      combined = combined.slice(combined.length - 55000);
    }
    outEl.textContent = combined;
    outEl.scrollTop = outEl.scrollHeight;
  }

  async function executeShellCommand() {
    const input = document.getElementById('ide-shell-input');
    const runBtn = document.getElementById('ide-shell-run');
    if (!input) return;

    const cmd = input.value.trim();
    if (!cmd) return;
    _shellHistory.push(cmd);
    _shellHistIdx = _shellHistory.length;
    input.value = '';
    if (runBtn) runBtn.disabled = true;

    const cwd = _getWorkspaceRoot();
    _appendShellLine(`\n$ ${cmd}\n`);

    try {
      const resp = await fetch('/drive/api/editor/shell', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: cmd, cwd }),
      });
      const data = await resp.json();
      if (data.ok) {
        _appendShellLine(`${String(data.output || '(done)').trimEnd()}\n`);
        _ide()?.refreshWorkspaceAfterGit?.();
      } else {
        _appendShellLine(`[Error] ${data.error || 'Command failed'}\n`);
      }
    } catch (e) {
      _appendShellLine(`[Network Error] ${e}\n`);
    } finally {
      if (runBtn) runBtn.disabled = false;
      input.focus();
    }
  }

  // ── DOM & Keyboard Wiring ───────────────────────────────────────────
  function init() {
    if (_initialized) {
      renderProblems();
      return;
    }
    _initialized = true;

    document.getElementById('quick-open-btn')?.addEventListener('click', openQuickOpen);
    document.getElementById('git-commit-btn')?.addEventListener('click', commitChanges);
    document.getElementById('panel-toggle-btn')?.addEventListener('click', () => toggleBottomPanel());
    document.getElementById('status-panel-btn')?.addEventListener('click', () => toggleBottomPanel());
    document.getElementById('status-problems-btn')?.addEventListener('click', () => openBottomPanel('problems'));
    document.getElementById('ide-panel-close')?.addEventListener('click', closeBottomPanel);

    document.querySelectorAll('.ide-ptab').forEach((btn) => {
      btn.addEventListener('click', () => switchBottomTab(btn.dataset.ideTab));
    });

    // Search pane
    document.getElementById('sb-search-btn')?.addEventListener('click', () => toggleSearchPane());
    document.getElementById('sb-search-run')?.addEventListener('click', runWorkspaceSearch);
    document.getElementById('sb-search-input')?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') runWorkspaceSearch();
    });
    document.getElementById('sb-search-glob')?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') runWorkspaceSearch();
    });

    // Quick Open palette
    const qoBackdrop = document.getElementById('quick-open-backdrop');
    const qoInput = document.getElementById('quick-open-input');
    qoBackdrop?.addEventListener('click', (ev) => {
      if (ev.target === qoBackdrop) closeQuickOpen();
    });
    qoInput?.addEventListener('input', () => {
      _quickSelectedIdx = 0;
      _renderQuickList();
    });
    qoInput?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        closeQuickOpen();
      } else if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        if (_quickFiltered.length) {
          _quickSelectedIdx = (_quickSelectedIdx + 1) % _quickFiltered.length;
          _renderQuickList();
        }
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        if (_quickFiltered.length) {
          _quickSelectedIdx = (_quickSelectedIdx - 1 + _quickFiltered.length) % _quickFiltered.length;
          _renderQuickList();
        }
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        _pickQuickItem(_quickSelectedIdx);
      }
    });

    // Run & Test + Preview
    document.getElementById('ide-run-btn')?.addEventListener('click', () => triggerRun('auto'));
    document.getElementById('ide-test-btn')?.addEventListener('click', () => triggerRun('test'));
    document.getElementById('ide-stop-btn')?.addEventListener('click', stopActiveRun);
    document.getElementById('ide-preview-refresh')?.addEventListener('click', () => {
      const frame = document.getElementById('ide-preview-frame');
      if (frame && _previewUrl) frame.src = _previewUrl;
      else _maybePreviewActiveHtml();
    });

    // Integrated Shell
    const shInput = document.getElementById('ide-shell-input');
    document.getElementById('ide-shell-run')?.addEventListener('click', executeShellCommand);
    shInput?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        executeShellCommand();
      } else if (ev.key === 'ArrowUp' && _shellHistory.length) {
        ev.preventDefault();
        _shellHistIdx = Math.max(0, _shellHistIdx - 1);
        shInput.value = _shellHistory[_shellHistIdx] || '';
      } else if (ev.key === 'ArrowDown' && _shellHistory.length) {
        ev.preventDefault();
        _shellHistIdx = Math.min(_shellHistory.length, _shellHistIdx + 1);
        shInput.value = _shellHistory[_shellHistIdx] || '';
      }
    });

    // Global keyboard shortcuts when inside Monaco IDE (including Escape handling)
    function _isElVisible(el) {
      if (!el) return false;
      const st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }

    function _hasActiveMonacoWidget() {
      const selectors = [
        '.monaco-editor .find-widget.visible',
        '.monaco-editor .suggest-widget.visible',
        '.monaco-editor .parameter-hints-widget.visible',
        '.monaco-editor .rename-box.visible',
        '.monaco-editor .quick-input-widget',
        '.context-view .monaco-menu',
      ];
      for (const sel of selectors) {
        const nodes = document.querySelectorAll(sel);
        for (const n of nodes) {
          if (_isElVisible(n)) return true;
        }
      }
      if (typeof editor !== 'undefined' && editor && typeof editor.getSelections === 'function') {
        const activeEl = document.activeElement;
        if (activeEl && activeEl.closest && activeEl.closest('#monaco-editor')) {
          const sels = editor.getSelections() || [];
          if (sels.length > 1 || sels.some((s) => s && !s.isEmpty())) {
            return true;
          }
        }
      }
      return false;
    }

    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        const qo = document.getElementById('quick-open-backdrop');
        if (qo && qo.style.display === 'flex') {
          ev.preventDefault();
          ev.stopPropagation();
          closeQuickOpen();
          return;
        }
        const hm = document.getElementById('history-modal-backdrop');
        if (hm && hm.style.display === 'flex') {
          ev.preventDefault();
          ev.stopPropagation();
          hm.style.display = 'none';
          return;
        }
        const mmLb = document.getElementById('hecos-mermaid-lightbox');
        if (mmLb && mmLb.classList.contains('is-open')) {
          ev.preventDefault();
          ev.stopPropagation();
          mmLb.classList.remove('is-open');
          return;
        }
        // Only dismiss embedded chat modal window when no Monaco inner widget/selection owns Escape
        const isEmbedded = window.parent && window.parent !== window && /(?:\?|&)embed=1(?:&|$)/.test(window.location.search || '');
        if (isEmbedded && !_hasActiveMonacoWidget()) {
          ev.preventDefault();
          ev.stopPropagation();
          try {
            window.parent.postMessage({ type: 'hecos:close_monaco_modal' }, window.location.origin);
          } catch (e) {
            window.parent.postMessage({ type: 'hecos:close_monaco_modal' }, '*');
          }
        }
        return;
      }

      const mod = ev.ctrlKey || ev.metaKey;
      if (mod && !ev.shiftKey && ev.key.toLowerCase() === 'p') {
        ev.preventDefault();
        openQuickOpen();
      } else if (mod && ev.shiftKey && ev.key.toLowerCase() === 'f') {
        ev.preventDefault();
        focusSearch();
      } else if (mod && (ev.key === '`' || ev.code === 'Backquote')) {
        ev.preventDefault();
        toggleBottomPanel();
      }
    }, true);

    _initResizer();
    renderProblems();
  }

  window.HecosIDEPanels = {
    init,
    openQuickOpen,
    closeQuickOpen,
    focusSearch,
    toggleSearchPane,
    openBottomPanel,
    closeBottomPanel,
    toggleBottomPanel,
    switchBottomTab,
    renderProblems,
    commitChanges,
    triggerRun,
    stopActiveRun,
    executeShellCommand,
    openPreviewUrl,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
