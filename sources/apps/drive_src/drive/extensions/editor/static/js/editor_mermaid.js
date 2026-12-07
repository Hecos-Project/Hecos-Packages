/**
 * editor_mermaid.js
 * Monaco IDE integration for Hecos Mermaid Diagrams (.mmd / .mermaid & .md live preview):
 * - Registers Monaco 'mermaid' Monarch syntax highlighting & IntelliSense snippets
 * - Side-by-side resizable Live Diagram / Markdown+Mermaid preview pane
 * - Debounced live compilation that preserves last valid SVG on temporary typing errors
 * - Theme switcher, interactive pan/zoom/fullscreen, SVG/PNG export, and diagram templates
 */
(function () {
  'use strict';

  let _ide = null;
  let _monaco = null;
  let _langRegistered = false;
  let _previewOpen = false;
  let _userClosedPreview = false;
  let _activeExt = '';
  let _renderTimer = null;
  let _lastValidSvg = '';
  let _lastRenderedSource = '';
  let _lastThemeOverride = 'auto';
  let _panZoom = null;
  let _initialized = false;

  const TEMPLATES = {
    flowchart: `flowchart TD\n    A([Start]) --> B{Condition?}\n    B -->|Yes| C[Process Task]\n    B -->|No| D[Alternative Path]\n    C --> E([Done])\n    D --> E`,
    sequence: `sequenceDiagram\n    autonumber\n    actor User\n    participant UI as Hecos WebUI\n    participant API as Core Backend\n    User->>UI: Send prompt\n    UI->>API: POST /api/chat\n    API-->>UI: Stream response\n    UI-->>User: Render Mermaid diagram`,
    class: `classDiagram\n    class HecosPlugin {\n        +String tag\n        +String version\n        +status() dict\n    }\n    class MermaidExtension {\n        +renderSvg(source) str\n        +exportPng() blob\n    }\n    HecosPlugin <|-- MermaidExtension`,
    state: `stateDiagram-v2\n    [*] --> Idle\n    Idle --> Editing: Open .mmd file\n    Editing --> Rendered: Valid syntax\n    Editing --> Warning: Syntax incomplete\n    Warning --> Rendered: Fixed\n    Rendered --> [*]`,
    er: `erDiagram\n    PACKAGE ||--o{ INSTALLED_FILE : tracks\n    PACKAGE {\n        string id PK\n        string version\n        string status\n    }\n    INSTALLED_FILE {\n        int id PK\n        string pkg_id FK\n        string filepath\n    }`,
    gantt: `gantt\n    title Project Roadmap\n    dateFormat YYYY-MM-DD\n    section Architecture\n    Core Extension     :done, a1, 2026-12-01, 2d\n    Monaco Integration :active, a2, after a1, 3d\n    section Verification\n    End-to-End Tests   :a3, after a2, 2d`,
    mindmap: `mindmap\n  root((Hecos Mermaid))\n    Chat AI\n      Streaming Cache\n      SVG / PNG Export\n    Document Reader\n      Markdown Preview\n      Standalone .mmd\n    Monaco IDE\n      Syntax Highlight\n      Live Split Preview`,
  };

  function _escHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function _getExt(path) {
    const clean = String(path || '').split('?')[0];
    const m = clean.match(/\.([a-z0-9]+)$/i);
    return m ? m[1].toLowerCase() : '';
  }

  function _isMermaidExt(ext) {
    return ext === 'mmd' || ext === 'mermaid';
  }

  function _isPreviewSupportedExt(ext) {
    return _isMermaidExt(ext) || ext === 'md' || ext === 'markdown';
  }

  function _layoutMonacoSoon() {
    requestAnimationFrame(() => {
      try {
        const ed = _ide?.getEditor?.() || (typeof editor !== 'undefined' ? editor : null);
        ed?.layout?.();
        if (typeof diffEditor !== 'undefined' && diffEditor && typeof diffEditor.layout === 'function') {
          diffEditor.layout();
        }
      } catch (_) {}
    });
  }

  // ── 1. Monaco Language & Completion Registration ─────────────────────
  function registerLanguage(monaco) {
    if (_langRegistered || !monaco || !monaco.languages) return;
    _langRegistered = true;

    const existing = (monaco.languages.getLanguages?.() || []).some((l) => l.id === 'mermaid');
    if (!existing) {
      monaco.languages.register({
        id: 'mermaid',
        extensions: ['.mmd', '.mermaid'],
        aliases: ['Mermaid', 'mermaid'],
      });
    }

    monaco.languages.setLanguageConfiguration('mermaid', {
      comments: { lineComment: '%%' },
      brackets: [
        ['{', '}'],
        ['[', ']'],
        ['(', ')'],
      ],
      autoClosingPairs: [
        { open: '{', close: '}' },
        { open: '[', close: ']' },
        { open: '(', close: ')' },
        { open: '"', close: '"' },
        { open: "'", close: "'" },
      ],
      surroundingPairs: [
        { open: '{', close: '}' },
        { open: '[', close: ']' },
        { open: '(', close: ')' },
        { open: '"', close: '"' },
        { open: "'", close: "'" },
      ],
    });

    monaco.languages.setMonarchTokensProvider('mermaid', {
      defaultToken: '',
      tokenPostfix: '.mermaid',
      keywords: [
        'flowchart', 'graph', 'sequenceDiagram', 'classDiagram', 'stateDiagram', 'stateDiagram-v2',
        'erDiagram', 'gantt', 'pie', 'gitGraph', 'mindmap', 'timeline', 'journey',
        'quadrantChart', 'requirementDiagram', 'xychart-beta', 'sankey-beta', 'block-beta',
        'architecture-beta', 'kanban', 'packet-beta',
        'TD', 'TB', 'BT', 'LR', 'RL',
        'subgraph', 'end', 'direction', 'participant', 'actor', 'activate', 'deactivate',
        'loop', 'alt', 'else', 'opt', 'par', 'and', 'critical', 'option', 'break', 'rect',
        'note', 'over', 'right of', 'left of', 'section', 'title', 'dateFormat', 'axisFormat',
        'excludes', 'includes', 'todayMarker', 'class', 'classDef', 'style', 'linkStyle', 'click',
        'state', 'autonumber', 'box', 'link', 'callback', 'accTitle', 'accDescr',
        'commit', 'branch', 'checkout', 'merge', 'cherry-pick', 'tag',
        'done', 'active', 'crit', 'milestone', 'after',
      ],
      tokenizer: {
        root: [
          [/%%\{[\s\S]*?\}%%/, 'comment'],
          [/%%.*$/, 'comment'],
          [/"([^"\\]|\\.)*"/, 'string'],
          [/'([^'\\]|\\.)*'/, 'string'],
          [/`[^`]*`/, 'string'],
          [/(\-\-\>|\-\.\-\>|\=\=\>|\-\-[ox]|<<?\-\->>?|\-\->>?|\|\|\-\-o\{|\}o\-\-\|\||\|o\-\-o\|)/, 'operator'],
          [/(\-\-\-|\=\=\=|\-\.\-|\:\:\:|-->)/, 'operator'],
          [/[\[\]{}()]/, '@brackets'],
          [/\b\d+(\.\d+)?\b/, 'number'],
          [/[A-Za-z_][A-Za-z0-9_-]*/, {
            cases: {
              '@keywords': 'keyword',
              '@default': 'identifier',
            },
          }],
        ],
      },
    });

    monaco.languages.registerCompletionItemProvider('mermaid', {
      provideCompletionItems: (model, position) => {
        const word = model.getWordUntilPosition(position);
        const range = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        };
        const items = Object.entries(TEMPLATES).map(([k, snippet]) => ({
          label: `mermaid:${k}`,
          kind: monaco.languages.CompletionItemKind.Snippet,
          documentation: `Insert ${k} Mermaid diagram template`,
          insertText: snippet,
          range,
        }));
        ['flowchart TD', 'sequenceDiagram', 'classDiagram', 'stateDiagram-v2', 'erDiagram', 'gantt', 'mindmap', 'subgraph ', 'classDef '].forEach((kw) => {
          items.push({
            label: kw,
            kind: monaco.languages.CompletionItemKind.Keyword,
            insertText: kw,
            range,
          });
        });
        return { suggestions: items };
      },
    });
  }

  // ── 2. Pan/Zoom Helper for .mmd Single Diagram Viewport ──────────────
  function _ensurePanZoom() {
    if (_panZoom) return _panZoom;
    const vp = document.getElementById('epv-mmd-viewport');
    const stage = document.getElementById('epv-mmd-stage');
    const zLbl = document.getElementById('epv-zoom-reset');
    if (!vp || !stage) return null;

    const st = { scale: 1, tx: 0, ty: 0, dragging: false, startX: 0, startY: 0 };
    function apply() {
      stage.style.transform = `translate(${st.tx}px, ${st.ty}px) scale(${st.scale})`;
      if (zLbl) zLbl.textContent = `${Math.round(st.scale * 100)}%`;
    }
    function setZoom(next) {
      st.scale = Math.min(4, Math.max(0.25, Number(next.toFixed(2))));
      apply();
    }
    function reset() {
      st.scale = 1;
      st.tx = 0;
      st.ty = 0;
      apply();
    }

    vp.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || ev.target.closest('button, a')) return;
      st.dragging = true;
      st.startX = ev.clientX - st.tx;
      st.startY = ev.clientY - st.ty;
      vp.classList.add('is-dragging');
      try { vp.setPointerCapture(ev.pointerId); } catch (_) {}
    });
    vp.addEventListener('pointermove', (ev) => {
      if (!st.dragging) return;
      st.tx = ev.clientX - st.startX;
      st.ty = ev.clientY - st.startY;
      apply();
    });
    const endDrag = (ev) => {
      if (!st.dragging) return;
      st.dragging = false;
      vp.classList.remove('is-dragging');
      try { vp.releasePointerCapture(ev.pointerId); } catch (_) {}
    };
    vp.addEventListener('pointerup', endDrag);
    vp.addEventListener('pointercancel', endDrag);
    vp.addEventListener('dblclick', reset);
    vp.addEventListener('wheel', (ev) => {
      if (!ev.ctrlKey && !ev.metaKey) return;
      ev.preventDefault();
      setZoom(st.scale + (ev.deltaY < 0 ? 0.12 : -0.12));
    }, { passive: false });

    _panZoom = {
      zoomIn: () => setZoom(st.scale + 0.15),
      zoomOut: () => setZoom(st.scale - 0.15),
      reset,
    };
    return _panZoom;
  }

  // ── 3. Preview Rendering ─────────────────────────────────────────────
  function _getActiveCodeText() {
    const st = _ide?.getState?.();
    const tab = st?.activeFilePath ? st.openTabs?.get?.(st.activeFilePath) : null;
    if (tab && tab.model) return tab.model.getValue();
    const ed = _ide?.getEditor?.() || (typeof editor !== 'undefined' ? editor : null);
    return ed ? ed.getValue() : '';
  }

  function _setStatusBar(kind, text) {
    const bar = document.getElementById('epv-status-bar');
    if (!bar) return;
    if (!text) {
      bar.style.display = 'none';
      bar.className = 'epv-status-bar';
      bar.textContent = '';
      return;
    }
    bar.style.display = 'flex';
    bar.className = `epv-status-bar is-${kind || 'info'}`;
    bar.innerHTML = kind === 'warn'
      ? `<i class="fas fa-exclamation-triangle"></i> <span>${_escHtml(text)}</span>`
      : `<i class="fas fa-check-circle"></i> <span>${_escHtml(text)}</span>`;
  }

  async function renderLivePreview(force = false) {
    if (!_previewOpen) return;
    const ext = _activeExt;
    if (!_isPreviewSupportedExt(ext)) return;

    const src = _getActiveCodeText();
    if (!force && src === _lastRenderedSource) return;
    _lastRenderedSource = src;

    const mmdVp = document.getElementById('epv-mmd-viewport');
    const mdWrap = document.getElementById('epv-md-container');
    const svgWrap = document.getElementById('epv-mmd-svg-wrap');
    const kindLbl = document.getElementById('epv-kind-badge');
    const zoomControls = document.getElementById('epv-zoom-controls');

    if (_isMermaidExt(ext)) {
      if (mmdVp) mmdVp.style.display = 'flex';
      if (mdWrap) mdWrap.style.display = 'none';
      if (zoomControls) zoomControls.style.display = 'inline-flex';
      _ensurePanZoom();

      const mm = window.HecosMermaid;
      if (kindLbl && mm) kindLbl.textContent = mm.detectDiagramType(src);

      if (!src.trim()) {
        if (svgWrap) svgWrap.innerHTML = '<div class="epv-empty">Start typing Mermaid syntax or pick a template from <strong>+ Diagram</strong>.</div>';
        _setStatusBar('', '');
        return;
      }

      try {
        const res = await mm.renderSvg(src, { theme: _lastThemeOverride });
        _lastValidSvg = res.svg;
        if (svgWrap) {
          svgWrap.innerHTML = res.svg;
          const svgEl = svgWrap.querySelector('svg');
          if (svgEl) {
            svgEl.removeAttribute('style');
            svgEl.style.maxWidth = '100%';
            svgEl.style.height = 'auto';
            svgEl.style.display = 'block';
          }
        }
        _setStatusBar('ok', `Rendered (${mm.detectDiagramType(src)})`);
      } catch (err) {
        if (_lastValidSvg && svgWrap && !svgWrap.querySelector('svg')) {
          svgWrap.innerHTML = _lastValidSvg;
        }
        _setStatusBar('warn', err?.message || 'Syntax error — showing last valid diagram');
      }
      return;
    }

    // Markdown + Mermaid Live Preview (.md / .markdown)
    if (mmdVp) mmdVp.style.display = 'none';
    if (mdWrap) mdWrap.style.display = 'block';
    if (zoomControls) zoomControls.style.display = 'none';
    if (kindLbl) kindLbl.textContent = 'Markdown + Mermaid';
    _setStatusBar('', '');

    if (!mdWrap) return;
    const prevScroll = mdWrap.scrollTop;
    let html = '';
    if (window.marked && typeof window.marked.parse === 'function') {
      html = window.marked.parse(src, { gfm: true, breaks: false });
    } else {
      html = `<pre style="white-space:pre-wrap;">${_escHtml(src)}</pre>`;
    }
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    doc.querySelectorAll('script').forEach((s) => s.remove());
    mdWrap.innerHTML = doc.body ? doc.body.innerHTML : html;
    if (window.HecosMermaid && typeof window.HecosMermaid.renderInContainer === 'function') {
      await window.HecosMermaid.renderInContainer(mdWrap, {
        streaming: false,
        theme: _lastThemeOverride,
      });
    }
    mdWrap.scrollTop = prevScroll;
  }

  function scheduleRender() {
    if (!_previewOpen) return;
    clearTimeout(_renderTimer);
    _renderTimer = setTimeout(() => renderLivePreview(false), 260);
  }

  // ── 4. Split Pane Toggle & Resizer ───────────────────────────────────
  function setPreviewOpen(shouldOpen, explicitUserAction = false) {
    const pane = document.getElementById('editor-live-preview');
    const resizer = document.getElementById('editor-preview-resizer');
    const btn = document.getElementById('mermaid-preview-btn');
    if (!pane) return;

    if (explicitUserAction && !shouldOpen && _isMermaidExt(_activeExt)) {
      _userClosedPreview = true;
    }
    if (explicitUserAction && shouldOpen) {
      _userClosedPreview = false;
    }

    _previewOpen = Boolean(shouldOpen);
    pane.style.display = _previewOpen ? 'flex' : 'none';
    if (resizer) resizer.style.display = _previewOpen ? 'block' : 'none';
    if (btn) btn.classList.toggle('is-active', _previewOpen);

    if (_previewOpen) {
      try {
        const savedW = parseInt(localStorage.getItem('hecos_editor_mermaid_preview_w') || '', 10);
        if (Number.isFinite(savedW) && savedW >= 260 && savedW <= window.innerWidth * 0.72) {
          pane.style.width = `${savedW}px`;
        }
      } catch (_) {}
      _lastRenderedSource = '';
      renderLivePreview(true);
    }
    _layoutMonacoSoon();
  }

  function togglePreview() {
    if (!_isPreviewSupportedExt(_activeExt)) return;
    setPreviewOpen(!_previewOpen, true);
  }

  function _syncForTab(tab) {
    const ext = tab ? _getExt(tab.path || tab.name) : '';
    _activeExt = ext;
    const supported = _isPreviewSupportedExt(ext);
    const previewBtn = document.getElementById('mermaid-preview-btn');
    const tplWrap = document.getElementById('mermaid-tpl-wrap');

    if (previewBtn) previewBtn.style.display = supported ? 'inline-flex' : 'none';
    if (tplWrap) tplWrap.style.display = supported ? 'inline-flex' : 'none';

    if (!supported) {
      if (_previewOpen) setPreviewOpen(false, false);
      return;
    }

    _lastValidSvg = '';
    _lastRenderedSource = '';
    if (_isMermaidExt(ext) && !_userClosedPreview && window.innerWidth >= 560) {
      setPreviewOpen(true, false);
    } else if (_previewOpen) {
      renderLivePreview(true);
    }
  }

  function _insertTemplate(tplKey) {
    const tpl = TEMPLATES[tplKey];
    const ed = _ide?.getEditor?.() || (typeof editor !== 'undefined' ? editor : null);
    if (!tpl || !ed) return;
    const isMd = _activeExt === 'md' || _activeExt === 'markdown';
    const textToInsert = isMd ? `\n\`\`\`mermaid\n${tpl}\n\`\`\`\n` : tpl;
    const sel = ed.getSelection();
    if (sel) {
      ed.executeEdits('hecos-mermaid-template', [{ range: sel, text: textToInsert, forceMoveMarkers: true }]);
    } else {
      ed.setValue((ed.getValue() ? ed.getValue() + '\n' : '') + textToInsert);
    }
    ed.focus();
    if (!_previewOpen) setPreviewOpen(true, true);
    scheduleRender();
  }

  function _initResizer() {
    const resizer = document.getElementById('editor-preview-resizer');
    const pane = document.getElementById('editor-live-preview');
    const stage = document.getElementById('editor-stage');
    if (!resizer || !pane || !stage) return;

    let dragging = false;
    resizer.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      dragging = true;
      resizer.classList.add('is-dragging');
      document.body.style.userSelect = 'none';
      try { resizer.setPointerCapture(ev.pointerId); } catch (_) {}
    });
    resizer.addEventListener('pointermove', (ev) => {
      if (!dragging) return;
      const rect = stage.getBoundingClientRect();
      const width = Math.round(rect.right - ev.clientX);
      const clamped = Math.max(260, Math.min(Math.round(rect.width * 0.72), width));
      pane.style.width = `${clamped}px`;
      _layoutMonacoSoon();
    });
    const end = (ev) => {
      if (!dragging) return;
      dragging = false;
      resizer.classList.remove('is-dragging');
      document.body.style.userSelect = '';
      try { resizer.releasePointerCapture(ev.pointerId); } catch (_) {}
      try {
        const w = parseInt(pane.style.width || '', 10);
        if (Number.isFinite(w)) localStorage.setItem('hecos_editor_mermaid_preview_w', String(w));
      } catch (_) {}
      _layoutMonacoSoon();
    };
    resizer.addEventListener('pointerup', end);
    resizer.addEventListener('pointercancel', end);
  }

  function _bindControls() {
    document.getElementById('mermaid-preview-btn')?.addEventListener('click', togglePreview);
    document.getElementById('epv-close-btn')?.addEventListener('click', () => setPreviewOpen(false, true));
    document.getElementById('epv-refresh-btn')?.addEventListener('click', () => renderLivePreview(true));
    document.getElementById('epv-zoom-in')?.addEventListener('click', () => _ensurePanZoom()?.zoomIn());
    document.getElementById('epv-zoom-out')?.addEventListener('click', () => _ensurePanZoom()?.zoomOut());
    document.getElementById('epv-zoom-reset')?.addEventListener('click', () => _ensurePanZoom()?.reset());

    const themeSel = document.getElementById('epv-theme-select');
    if (themeSel) {
      themeSel.addEventListener('change', () => {
        _lastThemeOverride = themeSel.value || 'auto';
        renderLivePreview(true);
      });
    }

    document.getElementById('epv-export-svg')?.addEventListener('click', () => {
      const svgEl = document.querySelector('#epv-mmd-svg-wrap svg');
      const st = _ide?.getState?.();
      const base = (st?.activeFilePath || 'diagram').split('/').pop().replace(/\.[^.]+$/, '') || 'diagram';
      if (svgEl) window.HecosMermaid?.exportSvg(svgEl, base);
    });
    document.getElementById('epv-export-png')?.addEventListener('click', () => {
      const svgEl = document.querySelector('#epv-mmd-svg-wrap svg');
      const st = _ide?.getState?.();
      const base = (st?.activeFilePath || 'diagram').split('/').pop().replace(/\.[^.]+$/, '') || 'diagram';
      if (svgEl) window.HecosMermaid?.exportPng(_getActiveCodeText(), svgEl, base);
    });
    document.getElementById('epv-fullscreen-btn')?.addEventListener('click', () => {
      const wrap = document.getElementById('epv-mmd-svg-wrap');
      if (wrap && wrap.innerHTML) {
        window.HecosMermaid?.openFullscreen(_getActiveCodeText(), wrap.innerHTML, window.HecosMermaid.detectDiagramType(_getActiveCodeText()));
      }
    });

    // Template dropdown toggle & menu items
    const tplBtn = document.getElementById('mermaid-tpl-btn');
    const tplMenu = document.getElementById('mermaid-tpl-menu');
    if (tplBtn && tplMenu) {
      tplBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        tplMenu.classList.toggle('is-open');
      });
      tplMenu.querySelectorAll('[data-mm-tpl]').forEach((item) => {
        item.addEventListener('click', () => {
          tplMenu.classList.remove('is-open');
          _insertTemplate(item.dataset.mmTpl);
        });
      });
      document.addEventListener('click', () => tplMenu.classList.remove('is-open'));
    }

    _initResizer();
  }

  function init(ide, monaco) {
    if (_initialized) return;
    _initialized = true;
    _ide = ide || window.HecosIDE || null;
    _monaco = monaco || window.monaco || null;

    if (_monaco) registerLanguage(_monaco);
    _bindControls();

    const ed = _ide?.getEditor?.() || (typeof editor !== 'undefined' ? editor : null);
    if (ed) {
      if (_monaco && _monaco.KeyMod && _monaco.KeyCode) {
        ed.addCommand(_monaco.KeyMod.Alt | _monaco.KeyCode.KeyM, togglePreview);
      }
      ed.onDidChangeModelContent(() => {
        if (_isPreviewSupportedExt(_activeExt)) scheduleRender();
      });
    }

    window.addEventListener('hecos-ide-tab-changed', (ev) => {
      _syncForTab(ev?.detail || null);
    });

    const curPath = _ide?.getState?.()?.activeFilePath;
    if (curPath) {
      _syncForTab({ path: curPath, name: curPath.split('/').pop() });
    }
  }

  window.HecosEditorMermaid = {
    registerLanguage,
    init,
    togglePreview,
    setPreviewOpen,
    renderLivePreview,
  };
})();
