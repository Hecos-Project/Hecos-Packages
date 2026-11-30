/**
 * cli_bridge/editor_cli_bridge.js
 * Modular CLI & Aider Bridge for Hecos Monaco IDE:
 * - Native Windows PowerShell & Interactive Aider CLI launcher buttons
 * - Live Coding Action Trace tab (`#ide-pane-actions`) with real-time polling
 * - Direct In-IDE Streaming Aider execution inside the Terminal drawer (`$ Shell` / `⚡ Direct Aider` or `/aider ...`)
 */
(function () {
  let _lastActionSeq = 0;
  let _actionsPollTimer = null;
  let _activeAiderTaskId = '';
  let _aiderOffset = 0;
  let _aiderPollTimer = null;

  function _ide() {
    return window.HecosIDE || null;
  }

  function _panels() {
    return window.HecosIDEPanels || null;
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

  function _getActiveFilePath() {
    const st = _ide()?.getState?.();
    return String(st?.activeFilePath || window.FILE_PATH || '').replace(/\\/g, '/');
  }

  function _appendTerminalText(text) {
    const outEl = document.getElementById('ide-shell-output');
    if (!outEl) return;
    let combined = (outEl.textContent || '') + text;
    if (combined.length > 75000) {
      combined = combined.slice(combined.length - 60000);
    }
    outEl.textContent = combined;
    outEl.scrollTop = outEl.scrollHeight;
  }

  // ── 1. Native Windows CLI / Aider / Trace Window Launcher ───────────
  async function openNativeCli(mode) {
    const cleanMode = mode || 'shell';
    const rootPath = _getWorkspaceRoot();
    const activeFile = _getActiveFilePath();
    const files = activeFile ? [activeFile] : [];

    try {
      const resp = await fetch('/drive/api/editor/cli/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: cleanMode,
          path: rootPath || activeFile,
          files,
        }),
      });
      const data = await resp.json();
      if (data.ok) {
        if (cleanMode === 'aider') {
          _toast(`Opened Interactive Aider CLI (${data.model || 'active model'})`);
        } else if (cleanMode === 'trace') {
          _toast('Opened Live Coding Action Trace window');
        } else {
          _toast(`Opened Coding Shell in ${data.cwd || 'workspace'}`);
        }
        pollLiveActions();
      } else {
        _toast(data.error || 'Could not launch native CLI window', true);
      }
    } catch (e) {
      _toast(`CLI launch error: ${e}`, true);
    }
  }

  // ── 2. Live Coding Actions Tab (`#ide-pane-actions`) ────────────────
  function _renderActionItem(ev) {
    const row = document.createElement('div');
    const st = String(ev.status || 'ok').toLowerCase();
    const borderCol = st === 'error' ? '#ef4444' : (st === 'running' ? '#f59e0b' : '#10b981');
    row.className = 'ide-action-row';
    row.style.cssText = `padding:5px 8px;border-bottom:1px solid rgba(255,255,255,0.06);border-left:3px solid ${borderCol};font-family:'JetBrains Mono',monospace;font-size:11.5px;`;

    const toolTag = String(ev.tool_name || 'ACTION').toUpperCase();
    const tagCol = toolTag.includes('AIDER') ? '#c084fc' : (st === 'error' ? '#f87171' : '#38bdf8');
    const outText = String(ev.output || '').trim();

    row.innerHTML = `
      <div style="display:flex;align-items:center;gap:8px;">
        <span style="color:var(--muted);font-size:10.5px;">${_escHtml(ev.iso_time || '')}</span>
        <span style="color:${tagCol};font-weight:600;">[${_escHtml(toolTag)}]</span>
        <span style="color:var(--fg, #e5e7eb);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${_escHtml(ev.command || '')}">$ ${_escHtml(ev.command || '')}</span>
      </div>
      ${outText ? `<pre style="margin:3px 0 0 16px;padding:3px 6px;background:rgba(0,0,0,0.25);border-radius:4px;color:var(--muted, #9ca3af);font-size:10.5px;white-space:pre-wrap;max-height:96px;overflow:auto;">${_escHtml(outText)}</pre>` : ''}
    `;
    return row;
  }

  async function pollLiveActions() {
    const listEl = document.getElementById('ide-actions-list');
    const badgeEl = document.getElementById('ide-actions-badge');
    if (!listEl) return;

    try {
      const resp = await fetch(`/drive/api/editor/cli/actions?since_seq=${_lastActionSeq}&limit=120`);
      const data = await resp.json();
      if (!data.ok || !Array.isArray(data.events)) return;

      if (data.events.length > 0) {
        const emptyEl = listEl.querySelector('.sb-empty');
        if (emptyEl) emptyEl.remove();

        data.events.forEach((ev) => {
          if (Number(ev.seq || 0) > _lastActionSeq) {
            _lastActionSeq = Number(ev.seq);
          }
          listEl.appendChild(_renderActionItem(ev));
        });

        while (listEl.children.length > 180) {
          listEl.removeChild(listEl.firstChild);
        }
        listEl.scrollTop = listEl.scrollHeight;
      }

      if (badgeEl) {
        const count = listEl.querySelectorAll('.ide-action-row').length;
        badgeEl.textContent = String(count);
      }
    } catch (e) {}
  }

  async function clearLiveActions() {
    const listEl = document.getElementById('ide-actions-list');
    const badgeEl = document.getElementById('ide-actions-badge');
    try {
      const resp = await fetch('/drive/api/editor/cli/actions/clear', { method: 'POST' });
      const data = await resp.json();
      if (typeof data.latest_seq === 'number') {
        _lastActionSeq = data.latest_seq;
      }
    } catch (e) {}
    if (listEl) {
      listEl.innerHTML = '<div class="sb-empty">No coding actions recorded yet. Run a tool, test, or Aider prompt.</div>';
    }
    if (badgeEl) badgeEl.textContent = '0';
  }

  // ── 3. Direct In-IDE Streaming Aider Execution ──────────────────────
  function _setAiderBusy(busy) {
    const stopBtn = document.getElementById('ide-aider-stop-btn');
    const runBtn = document.getElementById('ide-shell-run');
    if (stopBtn) stopBtn.style.display = busy ? 'inline-flex' : 'none';
    if (runBtn) runBtn.disabled = !!busy;
  }

  function _stopAiderPoll() {
    if (_aiderPollTimer) {
      clearInterval(_aiderPollTimer);
      _aiderPollTimer = null;
    }
  }

  async function _pollDirectAider() {
    if (!_activeAiderTaskId) return;
    try {
      const resp = await fetch(`/drive/api/editor/cli/aider_direct/${encodeURIComponent(_activeAiderTaskId)}?offset=${_aiderOffset}`);
      const data = await resp.json();
      if (!data.ok) {
        _stopAiderPoll();
        _setAiderBusy(false);
        return;
      }
      if (data.chunk) {
        _appendTerminalText(data.chunk);
      }
      if (typeof data.offset === 'number') {
        _aiderOffset = data.offset;
      }
      if (data.status !== 'running') {
        _stopAiderPoll();
        _setAiderBusy(false);
        _activeAiderTaskId = '';
        _ide()?.refreshWorkspaceAfterGit?.();
        pollLiveActions();
      }
    } catch (e) {}
  }

  async function runDirectAider(instruction) {
    const cleanInst = String(instruction || '').trim();
    if (!cleanInst) return;

    const rootPath = _getWorkspaceRoot();
    const activeFile = _getActiveFilePath();
    const files = activeFile ? [activeFile] : [];

    _panels()?.openBottomPanel?.('terminal');
    _stopAiderPoll();
    _activeAiderTaskId = '';
    _aiderOffset = 0;
    _setAiderBusy(true);

    _appendTerminalText(`\n⚡ [Direct Aider] ${cleanInst}\n`);

    try {
      const resp = await fetch('/drive/api/editor/cli/aider_direct', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: rootPath || activeFile,
          files,
          instruction: cleanInst,
        }),
      });
      const data = await resp.json();
      if (!data.ok) {
        _appendTerminalText(`[Aider Error] ${data.error || 'Failed starting direct Aider task'}\n`);
        _setAiderBusy(false);
        return;
      }
      _activeAiderTaskId = data.task_id;
      _aiderPollTimer = setInterval(_pollDirectAider, 850);
      pollLiveActions();
    } catch (e) {
      _appendTerminalText(`[Network Error] ${e}\n`);
      _setAiderBusy(false);
    }
  }

  async function stopDirectAider() {
    if (!_activeAiderTaskId) return;
    const tid = _activeAiderTaskId;
    try {
      await fetch(`/drive/api/editor/cli/aider_direct/${encodeURIComponent(tid)}/stop`, { method: 'POST' });
    } catch (e) {}
    _stopAiderPoll();
    _setAiderBusy(false);
    _activeAiderTaskId = '';
    _appendTerminalText('[Direct Aider] Stopped.\n');
  }

  function _updateTermModeUI() {
    const sel = document.getElementById('ide-term-mode');
    const input = document.getElementById('ide-shell-input');
    const prefix = document.getElementById('ide-shell-prefix');
    if (!sel || !input) return;
    if (sel.value === 'aider') {
      if (prefix) prefix.textContent = '⚡';
      input.placeholder = 'Direct Aider instruction on current project/file (e.g. Add dark mode toggle and unit tests)…';
    } else {
      if (prefix) prefix.textContent = '$';
      input.placeholder = 'Shell command (e.g. pytest -v, ruff check .) or /aider <instruction>…';
    }
  }

  function initCliBridge() {
    document.getElementById('open-native-shell-btn')?.addEventListener('click', () => openNativeCli('shell'));
    document.getElementById('open-native-aider-btn')?.addEventListener('click', () => openNativeCli('aider'));
    document.getElementById('ide-open-trace-win-btn')?.addEventListener('click', () => openNativeCli('trace'));
    document.getElementById('ide-term-pop-shell-btn')?.addEventListener('click', () => openNativeCli('shell'));
    document.getElementById('ide-term-pop-aider-btn')?.addEventListener('click', () => openNativeCli('aider'));
    document.getElementById('ide-actions-clear-btn')?.addEventListener('click', clearLiveActions);
    document.getElementById('ide-aider-stop-btn')?.addEventListener('click', stopDirectAider);

    const modeSel = document.getElementById('ide-term-mode');
    modeSel?.addEventListener('change', _updateTermModeUI);

    // Quick-command chips inside Terminal toolbar
    document.querySelectorAll('[data-ide-quick-cmd]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cmd = btn.getAttribute('data-ide-quick-cmd') || '';
        const input = document.getElementById('ide-shell-input');
        if (!input || !cmd) return;
        if (modeSel) {
          modeSel.value = 'shell';
          _updateTermModeUI();
        }
        input.value = cmd;
        _panels()?.executeShellCommand?.();
      });
    });

    // Intercept Terminal input when in Direct Aider mode or starting with `/aider `
    const shInput = document.getElementById('ide-shell-input');
    const shRun = document.getElementById('ide-shell-run');

    const handleIntercept = (ev) => {
      if (!shInput) return;
      const raw = shInput.value.trim();
      if (!raw) return;
      const isAiderMode = modeSel && modeSel.value === 'aider';
      const isAiderSlash = /^\/aider\s+/i.test(raw);
      if (isAiderMode || isAiderSlash) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        const prompt = isAiderSlash ? raw.replace(/^\/aider\s+/i, '').trim() : raw;
        shInput.value = '';
        runDirectAider(prompt);
      }
    };

    shRun?.addEventListener('click', handleIntercept, true);
    shInput?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        handleIntercept(ev);
      }
    }, true);

    pollLiveActions();
    if (!_actionsPollTimer) {
      _actionsPollTimer = setInterval(() => {
        const panel = document.getElementById('ide-bottom-panel');
        if (panel && panel.style.display !== 'none') {
          pollLiveActions();
        }
      }, 1500);
    }
  }

  window.HecosIDECliBridge = {
    init: initCliBridge,
    openNativeCli,
    runDirectAider,
    stopDirectAider,
    pollLiveActions,
    clearLiveActions,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initCliBridge);
  } else {
    initCliBridge();
  }
})();
