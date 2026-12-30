/**
 * editor.js
 * Core multi-tab Monaco IDE orchestrator: themes, bootstrap, tabs, diagnostics, save,
 * shared utilities, and window.HecosIDE public API.
 * Collaborates with editor_diff.js, editor_explorer.js, editor_history_sync.js, and editor_ide_panels.js.
 */

let editor = null;
let _activeEditorTheme = 'hecos-dark';
const openTabs = new Map(); // normPath -> tab object
const tabOrder = [];
let activeFilePath = null;
let _diagDebounceTimer = null;

// ── Path & UI Helpers ────────────────────────────────────────────────
function _normPath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/\/+$/, (m, off, s) => (off <= 2 && s[1] === ':') ? m : '');
}

function _normLower(p) {
  return _normPath(p).toLowerCase();
}

function _baseName(p) {
  const s = _normPath(p);
  const idx = s.lastIndexOf('/');
  return idx >= 0 ? s.slice(idx + 1) : s;
}

function _parentDir(p) {
  const s = _normPath(p);
  if (!s || /^[a-zA-Z]:\/?$/.test(s) || s === '/') return s;
  const idx = s.lastIndexOf('/');
  if (idx <= 0) return s.startsWith('/') ? '/' : s;
  const head = s.slice(0, idx);
  return /^[a-zA-Z]:$/.test(head) ? head + '/' : head;
}

function _isEditableFile(name) {
  const ext = (String(name || '').split('.').pop() || '').toLowerCase();
  const allowed = Array.isArray(window.EDITABLE_EXTS) ? window.EDITABLE_EXTS : [];
  return allowed.includes(ext);
}

function _fileIcon(name, isDir, expanded) {
  if (isDir) return expanded ? '📂' : '📁';
  const ext = (String(name || '').split('.').pop() || '').toLowerCase();
  const map = {
    py: '🐍', js: '🟨', mjs: '🟨', cjs: '🟨', jsx: '⚛️',
    ts: '🔷', tsx: '⚛️', html: '🌐', htm: '🌐', css: '🎨', scss: '🎨',
    json: '📋', yaml: '⚙️', yml: '⚙️', toml: '⚙️', md: '📝', mmd: '🔀', mermaid: '🔀', sql: '🗄️',
    sh: '💻', bat: '💻', cmd: '💻', ps1: '💻',
  };
  return map[ext] || '📄';
}

function _esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function setMsg(text, cls = '') {
  const el = document.getElementById('status-msg');
  if (el) {
    el.textContent = text;
    el.className = cls;
  }
}

function showToast(msg, isError = false) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg;
  t.className = isError ? 'error' : '';
  void t.offsetWidth;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 3200);
}

// ── Monaco Bootstrap ─────────────────────────────────────────────────
require.config({ paths: { vs: 'https://cdn.jsdelivr.net/npm/monaco-editor@0.44.0/min/vs' } });
require(['vs/editor/editor.main'], function () {
  let autoTheme = false;
  let savedTheme = 'cyberpunk';
  try {
    autoTheme = localStorage.getItem('hecos-ui-auto-theme') === 'true';
    savedTheme = localStorage.getItem('hecos-ui-theme') || 'cyberpunk';
  } catch (e) {}
  const zTheme = autoTheme ? 'native' : savedTheme;

  const isNative = (zTheme === 'native') || document.body.classList.contains('theme-native');
  const isDarkOS = isNative && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const isLight = (zTheme === 'light') || (!isDarkOS && isNative) ||
                  document.body.classList.contains('theme-light') ||
                  document.body.classList.contains('theme-solarpunk') ||
                  document.body.classList.contains('theme-corporate');
  const isSolar = (zTheme === 'solarpunk') || document.body.classList.contains('theme-solarpunk');
  const isCorporate = (zTheme === 'corporate') || document.body.classList.contains('theme-corporate');

  monaco.editor.defineTheme('hecos-light', {
    base: 'vs', inherit: true,
    rules: [
      { token: 'comment', foreground: '78716c', fontStyle: 'italic' },
      { token: 'keyword', foreground: '4f46e5', fontStyle: 'bold' },
      { token: 'string', foreground: '059669' },
      { token: 'number', foreground: '7c3aed' },
    ],
    colors: {
      'editor.background': '#fafaf9', 'editor.foreground': '#1c1917',
      'editor.lineHighlightBackground': '#f3f2ef', 'editorLineNumber.foreground': '#a8a29e',
      'editorLineNumber.activeForeground': '#4f46e5', 'editor.selectionBackground': '#e0e7ff',
      'editorWidget.background': '#fafaf9', 'editorWidget.border': '#d6d3cd', 'input.background': '#f3f2ef',
    }
  });

  monaco.editor.defineTheme('hecos-solarpunk', {
    base: 'vs', inherit: true,
    rules: [
      { token: 'comment', foreground: '64748b', fontStyle: 'italic' },
      { token: 'keyword', foreground: '15803d', fontStyle: 'bold' },
      { token: 'string', foreground: '0369a1' },
      { token: 'number', foreground: 'b45309' },
    ],
    colors: {
      'editor.background': '#f0fdf4', 'editor.foreground': '#064e3b',
      'editor.lineHighlightBackground': '#dcfce7', 'editorLineNumber.foreground': '#86efac',
      'editorLineNumber.activeForeground': '#16a34a', 'editor.selectionBackground': '#bbf7d0',
      'editorWidget.background': '#f0fdf4', 'editorWidget.border': '#bbf7d0', 'input.background': '#dcfce7',
    }
  });

  monaco.editor.defineTheme('hecos-corporate', {
    base: 'vs', inherit: true,
    rules: [
      { token: 'comment', foreground: '64748b', fontStyle: 'italic' },
      { token: 'keyword', foreground: '0284c7', fontStyle: 'bold' },
      { token: 'string', foreground: '0d9488' },
      { token: 'number', foreground: '4338ca' },
    ],
    colors: {
      'editor.background': '#f8fafc', 'editor.foreground': '#0f172a',
      'editor.lineHighlightBackground': '#f1f5f9', 'editorLineNumber.foreground': '#94a3b8',
      'editorLineNumber.activeForeground': '#0284c7', 'editor.selectionBackground': '#e0f2fe',
      'editorWidget.background': '#f8fafc', 'editorWidget.border': '#e2e8f0', 'input.background': '#f1f5f9',
    }
  });

  monaco.editor.defineTheme('hecos-native-dark', {
    base: 'vs-dark', inherit: true,
    rules: [
      { token: 'comment', foreground: '8b949e', fontStyle: 'italic' },
      { token: 'keyword', foreground: 'ff7b72', fontStyle: 'bold' },
      { token: 'string', foreground: 'a5d6ff' },
      { token: 'number', foreground: '79c0ff' },
    ],
    colors: {
      'editor.background': '#1C1C1C', 'editor.foreground': '#EAEAEA',
      'editor.lineHighlightBackground': '#282828', 'editorLineNumber.foreground': '#555555',
      'editorLineNumber.activeForeground': '#0060df', 'editor.selectionBackground': '#2f4566',
      'editorWidget.background': '#252525', 'editorWidget.border': '#353535',
    }
  });

  monaco.editor.defineTheme('hecos-native-light', {
    base: 'vs', inherit: true,
    rules: [
      { token: 'comment', foreground: '6a737d', fontStyle: 'italic' },
      { token: 'keyword', foreground: 'd73a49', fontStyle: 'bold' },
      { token: 'string', foreground: '032f62' },
    ],
    colors: {
      'editor.background': '#FFFFFF', 'editor.foreground': '#1A1A1A',
      'editor.lineHighlightBackground': '#F3F3F3', 'editorLineNumber.foreground': '#A0A0A0',
      'editorLineNumber.activeForeground': '#0060df', 'editor.selectionBackground': '#cce0ff',
      'editorWidget.background': '#F9F9F9', 'editorWidget.border': '#E5E5E5',
    }
  });

  monaco.editor.defineTheme('hecos-dark', {
    base: 'vs-dark', inherit: true,
    rules: [
      { token: 'comment', foreground: '6b7280', fontStyle: 'italic' },
      { token: 'keyword', foreground: '6c8cff', fontStyle: 'bold' },
      { token: 'string', foreground: '34d399' },
      { token: 'number', foreground: 'a78bfa' },
    ],
    colors: {
      'editor.background': '#0d0f18', 'editor.foreground': '#e2e8f0',
      'editor.lineHighlightBackground': '#141726', 'editorLineNumber.foreground': '#252b46',
      'editorLineNumber.activeForeground': '#6c8cff', 'editor.selectionBackground': '#252b46',
      'editorWidget.background': '#141726', 'editorWidget.border': '#252b46', 'input.background': '#1c2033',
    }
  });

  let activeTheme = 'hecos-dark';
  if (isNative) activeTheme = isDarkOS ? 'hecos-native-dark' : 'hecos-native-light';
  else if (isCorporate) activeTheme = 'hecos-corporate';
  else if (isSolar) activeTheme = 'hecos-solarpunk';
  else if (isLight) activeTheme = 'hecos-light';
  _activeEditorTheme = activeTheme;

  const emptyNotice = window.WORKSPACE_ROOT
    ? `// Monaco Workspace Explorer Ready\n// Root: ${window.WORKSPACE_ROOT}\n// Live Disk Sync is active: new folders and files appear automatically in the Explorer sidebar.\n// Click any file on the left to open and edit it.`
    : '// Click any file in the Explorer sidebar to open it.';

  editor = monaco.editor.create(document.getElementById('monaco-editor'), {
    value: window.FILE_PATH ? 'Loading file…' : emptyNotice,
    language: window.LANGUAGE || 'plaintext',
    theme: activeTheme,
    fontFamily: "'JetBrains Mono', 'Fira Code', 'Consolas', monospace",
    fontSize: 14,
    lineHeight: 22,
    minimap: { enabled: true, maxColumn: 80 },
    wordWrap: window.WORD_WRAP,
    automaticLayout: true,
    scrollBeyondLastLine: false,
    renderLineHighlight: 'all',
    cursorBlinking: 'smooth',
    cursorSmoothCaretAnimation: 'on',
    smoothScrolling: true,
    bracketPairColorization: { enabled: true },
    guides: { bracketPairs: true, indentation: true },
    renderWhitespace: 'trailing',
    tabSize: 4,
    insertSpaces: true,
    folding: true,
    foldingHighlight: true,
    showFoldingControls: 'always',
    glyphMargin: true,
    overviewRulerBorder: false,
    scrollbar: { vertical: 'auto', horizontal: 'auto', useShadows: false },
  });

  editor.onDidChangeCursorPosition(e => {
    const pos = e.position;
    document.getElementById('status-cursor').textContent = `Ln ${pos.lineNumber}, Col ${pos.column}`;
  });

  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, saveFile);
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyB, () => typeof toggleSidebar === 'function' && toggleSidebar());
  editor.addCommand(monaco.KeyMod.Alt | monaco.KeyCode.KeyD, () => typeof toggleDiffView === 'function' && toggleDiffView());
  editor.addCommand(monaco.KeyMod.Alt | monaco.KeyCode.BracketLeft, () => typeof gotoHunk === 'function' && gotoHunk(-1));
  editor.addCommand(monaco.KeyMod.Alt | monaco.KeyCode.BracketRight, () => typeof gotoHunk === 'function' && gotoHunk(1));
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyP, () => window.HecosIDEPanels?.openQuickOpen?.());
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyF, () => window.HecosIDEPanels?.focusSearch?.());
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Backquote, () => window.HecosIDEPanels?.toggleBottomPanel?.());

  document.getElementById('hunk-prev-btn')?.addEventListener('click', () => typeof gotoHunk === 'function' && gotoHunk(-1));
  document.getElementById('hunk-next-btn')?.addEventListener('click', () => typeof gotoHunk === 'function' && gotoHunk(1));
  document.getElementById('hunk-accept-btn')?.addEventListener('click', () => typeof acceptHunk === 'function' && acceptHunk());
  document.getElementById('hunk-revert-btn')?.addEventListener('click', () => typeof revertHunk === 'function' && revertHunk());

  if (window.SPELL_CHK) {
    const ta = editor.getDomNode()?.querySelector('textarea');
    if (ta) { ta.spellcheck = true; ta.lang = 'en'; }
  }

  if (window.HecosEditorMermaid && typeof window.HecosEditorMermaid.registerLanguage === 'function') {
    window.HecosEditorMermaid.registerLanguage(monaco);
  }

  if (window.FILE_PATH) {
    openFileTab(window.FILE_PATH);
  }
  if (!window.NO_SIDEBAR && typeof _initSidebarEvents === 'function') {
    _initSidebarEvents();
    const initRoot = _normPath(window.WORKSPACE_ROOT || _parentDir(window.FILE_PATH));
    if (initRoot && typeof loadTreeRoot === 'function') {
      loadTreeRoot(initRoot, window.FILE_PATH).then(() => typeof _pollDiskWatch === 'function' && _pollDiskWatch());
    }
  }
  if (typeof _initLiveSyncAndHistory === 'function') {
    _initLiveSyncAndHistory();
  }
  window.HecosIDEPanels?.init?.();
  window.HecosEditorMermaid?.init?.(window.HecosIDE, monaco);
});

// ── Live Diagnostics Helpers ─────────────────────────────────────────
function _setTabDiagnostics(tab, diagList) {
  if (!tab || !tab.model) return;
  tab.diagnostics = Array.isArray(diagList) ? diagList : [];
  if (typeof monaco !== 'undefined' && monaco.editor && typeof monaco.editor.setModelMarkers === 'function') {
    const sevMap = {
      error: monaco.MarkerSeverity.Error,
      warning: monaco.MarkerSeverity.Warning,
      info: monaco.MarkerSeverity.Info,
    };
    const markers = tab.diagnostics.map((d) => ({
      startLineNumber: Math.max(1, Number(d.line || 1)),
      startColumn: Math.max(1, Number(d.col || 1)),
      endLineNumber: Math.max(1, Number(d.end_line || d.line || 1)),
      endColumn: Math.max(1, Number(d.end_col || (Number(d.col || 1) + 8))),
      message: d.code ? `[${d.code}] ${d.message || ''}` : String(d.message || ''),
      source: d.source || 'hecos',
      severity: sevMap[d.severity] || monaco.MarkerSeverity.Warning,
    }));
    monaco.editor.setModelMarkers(tab.model, 'hecos-lint', markers);
  }
  window.HecosIDEPanels?.renderProblems?.();
}

async function _lintTabBuffer(tab) {
  if (!tab || !tab.path || !tab.model) return;
  const snapshotContent = tab.model.getValue();
  try {
    const resp = await fetch('/drive/api/editor/diagnostics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: tab.path, content: snapshotContent }),
    });
    const data = await resp.json();
    if (!data.ok || !openTabs.has(tab.path)) return;
    if (tab.model.getValue() !== snapshotContent) return;
    _setTabDiagnostics(tab, data.diagnostics || []);
  } catch (e) {}
}

// ── Multi-Tab & Model Management ─────────────────────────────────────
async function openFileAt(rawPath, line = 1, col = 1) {
  await openFileTab(rawPath);
  const norm = _normPath(rawPath);
  if (norm && activeFilePath === norm && editor) {
    if (typeof diffViewActive !== 'undefined' && diffViewActive && typeof toggleDiffView === 'function') {
      toggleDiffView(false);
    }
    const ln = Math.max(1, Number(line) || 1);
    const cl = Math.max(1, Number(col) || 1);
    editor.revealPositionInCenter({ lineNumber: ln, column: cl });
    editor.setPosition({ lineNumber: ln, column: cl });
    editor.focus();
  }
}

async function openFileTab(rawPath) {
  const norm = _normPath(rawPath);
  if (!norm || !editor) return;

  if (activeFilePath && openTabs.has(activeFilePath)) {
    openTabs.get(activeFilePath).viewState = editor.saveViewState();
  }

  if (openTabs.has(norm)) {
    _activateTab(norm);
    return;
  }

  setMsg('Loading…', 'saving');
  try {
    const resp = await fetch(`/drive/api/editor/read?path=${encodeURIComponent(norm)}`);
    const data = await resp.json();
    if (!data.ok) {
      showToast(data.error || 'Error loading file', true);
      setMsg('Load error', 'err');
      return;
    }

    const lang = data.language || 'plaintext';
    const model = monaco.editor.createModel(data.content, lang);
    const gStatus = data.git_status || (typeof _getFileGitStatus === 'function' ? _getFileGitStatus(norm) : '');
    const tab = {
      path: norm,
      name: _baseName(norm),
      language: lang,
      originalContent: data.content,
      baseContent: typeof data.base_content === 'string' ? data.base_content : null,
      baseLabel: data.base_label || '',
      sessionBaseContent: data.content,
      gitStatus: gStatus,
      diffDecoIds: [],
      diffHunks: [],
      activeHunkIdx: 0,
      diagnostics: [],
      lastMtimeNs: Number(data.mtime_ns || 0),
      hasDiskConflict: false,
      model,
      viewState: null,
      isModified: false,
    };

    model.onDidChangeContent(() => {
      const changed = model.getValue() !== tab.originalContent;
      if (changed !== tab.isModified) {
        tab.isModified = changed;
        renderTabs();
        if (activeFilePath === norm) {
          document.getElementById('save-btn').disabled = !changed;
          _syncTitleAndNav(tab);
        }
      }
      if (activeFilePath === norm) {
        if (typeof _diffDebounceTimer !== 'undefined') {
          clearTimeout(_diffDebounceTimer);
          _diffDebounceTimer = setTimeout(() => typeof _applyInlineDiffDecorations === 'function' && _applyInlineDiffDecorations(tab), 110);
        }
        clearTimeout(_diagDebounceTimer);
        _diagDebounceTimer = setTimeout(() => _lintTabBuffer(tab), 520);
      }
    });

    openTabs.set(norm, tab);
    tabOrder.push(norm);
    _setTabDiagnostics(tab, data.diagnostics || []);
    _activateTab(norm);
    setMsg('');
  } catch (err) {
    showToast(`Connection error: ${err}`, true);
    setMsg('Error', 'err');
  }
}

function _activateTab(norm) {
  const tab = openTabs.get(norm);
  if (!tab || !editor) return;

  activeFilePath = norm;
  editor.setModel(tab.model);
  if (tab.viewState) {
    editor.restoreViewState(tab.viewState);
  }
  if (typeof diffViewActive !== 'undefined' && diffViewActive && typeof _syncDiffEditorModels === 'function') {
    _syncDiffEditorModels(tab);
  } else {
    editor.focus();
  }

  document.getElementById('status-lang').textContent = tab.language;
  document.getElementById('save-btn').disabled = !tab.isModified;
  _syncTitleAndNav(tab);
  renderTabs();
  if (typeof _highlightSidebarFile === 'function') _highlightSidebarFile(norm);
  if (typeof _updateConflictBanner === 'function') _updateConflictBanner(tab);
  if (typeof _applyInlineDiffDecorations === 'function') _applyInlineDiffDecorations(tab);
  window.dispatchEvent(new CustomEvent('hecos-ide-tab-changed', { detail: tab }));
  if (window.parent && window.parent !== window) {
    try {
      window.parent.postMessage(
        { type: 'hecos-editor-active-file', path: tab.path, name: tab.name },
        window.location.origin
      );
    } catch (_) {}
  }
}

function _syncTitleAndNav(tab) {
  document.title = `${tab.isModified ? '● ' : ''}✏️ ${tab.name} — Hecos Editor`;
  const curRoot = (typeof treeRootPath !== 'undefined' && treeRootPath) || _normPath(window.WORKSPACE_ROOT || _parentDir(tab.path));
  const openFull = document.getElementById('open-full-tab-btn');
  if (openFull) {
    openFull.href = `/drive/editor?path=${encodeURIComponent(tab.path)}&workspace=${encodeURIComponent(curRoot)}`;
  }
  const driveBack = document.getElementById('drive-back-link');
  const logoBack = document.getElementById('back-btn');
  const backUrl = `/drive?root=${encodeURIComponent(curRoot)}`;
  if (driveBack) driveBack.href = backUrl;
  if (logoBack) logoBack.href = backUrl;
}

function _forceDropTab(norm) {
  const tab = openTabs.get(norm);
  if (!tab) return -1;
  if (typeof monaco !== 'undefined' && monaco.editor && typeof monaco.editor.setModelMarkers === 'function') {
    try { monaco.editor.setModelMarkers(tab.model, 'hecos-lint', []); } catch (e) {}
  }
  tab.model.dispose();
  openTabs.delete(norm);
  const idx = tabOrder.indexOf(norm);
  if (idx >= 0) tabOrder.splice(idx, 1);
  return idx;
}

function _selectFallbackTabAfterClose(removedNorm, removedIdx) {
  if (activeFilePath !== removedNorm) {
    renderTabs();
    return;
  }
  activeFilePath = null;
  if (tabOrder.length > 0) {
    const nextIdx = Math.min(Math.max(0, removedIdx), tabOrder.length - 1);
    _activateTab(tabOrder[nextIdx]);
  } else {
    if (typeof diffViewActive !== 'undefined' && diffViewActive && typeof toggleDiffView === 'function') {
      toggleDiffView(false);
    }
    editor.setValue('');
    document.getElementById('save-btn').disabled = true;
    document.getElementById('status-lang').textContent = 'plaintext';
    const pill = document.getElementById('diff-stats-pill');
    if (pill) pill.style.display = 'none';
    if (typeof _updateHunkToolbar === 'function') _updateHunkToolbar(null);
    window.dispatchEvent(new CustomEvent('hecos-ide-tab-changed', { detail: null }));
    renderTabs();
  }
}

function closeTab(norm, evt) {
  if (evt) evt.stopPropagation();
  const tab = openTabs.get(norm);
  if (!tab) return;
  if (tab.isModified && !confirm(`Discard unsaved changes to ${tab.name}?`)) {
    return;
  }

  const idx = _forceDropTab(norm);
  _selectFallbackTabAfterClose(norm, idx);
  window.HecosIDEPanels?.renderProblems?.();
}

function renderTabs() {
  const bar = document.getElementById('tab-bar');
  if (!bar) return;
  bar.innerHTML = '';
  tabOrder.forEach((norm) => {
    const tab = openTabs.get(norm);
    if (!tab) return;
    const gStatus = (typeof _getFileGitStatus === 'function' ? _getFileGitStatus(norm) : '') || tab.gitStatus || '';
    const el = document.createElement('div');
    el.className = 'tab' + (norm === activeFilePath ? ' active' : '') + (tab.isModified ? ' modified' : '');
    el.title = gStatus ? `${tab.path} [${gStatus}]` : tab.path;
    el.innerHTML = `
      <span class="dot"></span>
      <span class="tab-title"></span>
      ${gStatus ? `<span class="tab-git-badge git-${_esc(gStatus)}">${_esc(gStatus)}</span>` : ''}
      <span class="lang-badge"></span>
      <button type="button" class="tab-close" title="Close tab">&times;</button>
    `;
    const titleEl = el.querySelector('.tab-title');
    titleEl.textContent = tab.name;
    if (gStatus) titleEl.classList.add(`git-name-${gStatus}`);
    el.querySelector('.lang-badge').textContent = tab.language;
    el.onclick = () => openFileTab(norm);
    el.querySelector('.tab-close').onclick = (ev) => closeTab(norm, ev);
    bar.appendChild(el);
  });
}

// ── Save ──────────────────────────────────────────────────────────────
function saveFile() {
  if (!editor || !activeFilePath) return Promise.resolve(false);
  const tab = openTabs.get(activeFilePath);
  if (!tab || !tab.isModified) return Promise.resolve(false);

  const targetPath = tab.path;
  const content = tab.model.getValue();
  document.getElementById('save-btn').disabled = true;
  setMsg('Saving…', 'saving');

  return fetch('/drive/api/editor/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: targetPath, content })
  })
    .then(r => r.json())
    .then(data => {
      if (data.ok) {
        tab.originalContent = content;
        tab.isModified = false;
        tab.hasDiskConflict = false;
        if (data.mtime_ns) tab.lastMtimeNs = Number(data.mtime_ns);
        if (typeof _updateConflictBanner === 'function') _updateConflictBanner(tab);
        _setTabDiagnostics(tab, Array.isArray(data.diagnostics) ? data.diagnostics : []);
        renderTabs();
        if (activeFilePath === targetPath) _syncTitleAndNav(tab);
        if (typeof _refreshTabDiffBase === 'function') _refreshTabDiffBase(tab);
        if (typeof _pollDiskWatch === 'function') _pollDiskWatch();

        if (data.syntax_ok === false && data.syntax_message) {
          const firstErr = data.syntax_message.split('\n').slice(0, 2).join(' | ');
          showToast('Saved with syntax warning: ' + firstErr, true);
          setMsg('Saved (Syntax issue!)', 'err');
        } else {
          showToast('✓ File saved & verified.');
          setMsg('Saved ✓', 'ok');
          setTimeout(() => setMsg(''), 3000);
        }

        if (window.parent && window.parent !== window) {
          window.parent.postMessage(
            { type: 'hecos-editor-saved', path: targetPath, syntax_ok: data.syntax_ok !== false },
            window.location.origin
          );
        }
      } else {
        showToast(data.error || 'Save failed', true);
        setMsg('Save failed!', 'err');
        if (activeFilePath === targetPath) document.getElementById('save-btn').disabled = false;
      }
      return data;
    })
    .catch(e => {
      showToast('Network error: ' + e, true);
      setMsg('Error', 'err');
      if (activeFilePath === targetPath) document.getElementById('save-btn').disabled = false;
    });
}

document.getElementById('save-btn')?.addEventListener('click', () => saveFile());

document.getElementById('open-docreader-btn')?.addEventListener('click', () => {
  const target = activeFilePath || window.FILE_PATH || window.WORKSPACE_ROOT;
  if (!target) {
    showToast('Open a file or folder first.', true);
    return;
  }
  const activeTab = activeFilePath ? openTabs.get(activeFilePath) : null;
  if (activeTab && activeTab.isModified) {
    showToast('Tip: Save (Ctrl+S) to reflect your latest edits in Document Reader.');
  }
  window.open(`/document_reader?path=${encodeURIComponent(target)}`, '_blank', 'noopener');
});

// ── Drive Split-Pane postMessage Bridge ──────────────────────────────
window.addEventListener('message', (event) => {
  if (event.origin !== window.location.origin) return;
  const payload = event.data;
  if (payload && payload.type === 'hecos-open-file' && payload.path) {
    openFileTab(payload.path);
  }
});

window.addEventListener('beforeunload', e => {
  const anyDirty = Array.from(openTabs.values()).some(t => t.isModified);
  if (anyDirty) {
    e.preventDefault();
    e.returnValue = 'You have unsaved changes. Are you sure?';
  }
});

window.HecosIDE = {
  openFileTab,
  openFileAt,
  saveFile,
  getEditor: () => editor,
  gotoHunk: (delta) => typeof gotoHunk === 'function' && gotoHunk(delta),
  acceptHunk: (idx) => typeof acceptHunk === 'function' && acceptHunk(idx),
  revertHunk: (idx) => typeof revertHunk === 'function' && revertHunk(idx),
  refreshWorkspaceAfterGit: async () => {
    if (typeof _pollDiskWatch === 'function') await _pollDiskWatch();
    if (activeFilePath && openTabs.has(activeFilePath) && typeof _refreshTabDiffBase === 'function') {
      await _refreshTabDiffBase(openTabs.get(activeFilePath));
    }
    if (typeof _refreshExpandedTree === 'function') await _refreshExpandedTree();
  },
  getState: () => ({
    activeFilePath,
    treeRootPath: (typeof treeRootPath !== 'undefined' && treeRootPath) || _normPath(window.WORKSPACE_ROOT || _parentDir(activeFilePath || window.FILE_PATH)),
    openTabs,
    tabOrder,
    diffViewActive: typeof diffViewActive !== 'undefined' ? diffViewActive : false,
  }),
};
