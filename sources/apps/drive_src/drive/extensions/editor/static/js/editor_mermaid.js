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
  let _lastRenderedKey = '';
  let _lastThemeOverride = 'auto';
  let _mdViewMode = 'diagram'; // 'diagram' | 'markdown'
  let _selectedDiagramIdx = 0;
  let _autoStructureLayout = 'LR'; // 'LR' | 'TD' | 'mindmap'
  let _currentMermaidCode = '';
  let _currentMermaidTitle = '';
  let _currentNodeLinks = {};
  let _currentLabelLinks = {};
  let _currentStatusKind = '';
  let _currentStatusText = '';
  let _activeRenderSeq = 0;
  let _needsReframe = true;
  const _navHistory = [];
  let _isNavigatingBack = false;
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

  // ── 2. Pan/Zoom Helper for Single Diagram Viewport (Intrinsic 1:1 Scale + Smart Readable Fit) ──
  function _ensurePanZoom() {
    if (_panZoom) return _panZoom;
    const vp = document.getElementById('epv-mmd-viewport');
    const stage = document.getElementById('epv-mmd-stage');
    const zLbl = document.getElementById('epv-zoom-reset');
    if (!vp || !stage) return null;

    if (window.HecosMermaid && typeof window.HecosMermaid.createPanZoomController === 'function') {
      const ctrl = window.HecosMermaid.createPanZoomController(vp, stage, zLbl, {
        alwaysWheel: true,
        minScale: 0.1,
        maxScale: 8.0,
      });
      _panZoom = {
        zoomIn: ctrl.zoomIn,
        zoomOut: ctrl.zoomOut,
        fitAll: ctrl.fitAll,
        fitReadable: ctrl.fitReadable,
        reset: ctrl.resetTo100,
        resetTo100: ctrl.resetTo100,
        getState: ctrl.getState,
      };
      return _panZoom;
    }

    const st = { scale: 1, tx: 20, ty: 20 };
    _panZoom = {
      zoomIn: () => { st.scale = Math.min(8, st.scale * 1.25); stage.style.transform = `translate(${st.tx}px,${st.ty}px) scale(${st.scale})`; },
      zoomOut: () => { st.scale = Math.max(0.1, st.scale / 1.25); stage.style.transform = `translate(${st.tx}px,${st.ty}px) scale(${st.scale})`; },
      fitAll: () => { st.scale = 1; stage.style.transform = 'translate(20px,20px) scale(1)'; },
      fitReadable: () => { st.scale = 1; stage.style.transform = 'translate(20px,20px) scale(1)'; },
      reset: () => { st.scale = 1; stage.style.transform = 'translate(20px,20px) scale(1)'; },
      resetTo100: () => { st.scale = 1; stage.style.transform = 'translate(20px,20px) scale(1)'; },
      getState: () => ({ ...st }),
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

  function _getActiveFilePath() {
    const st = _ide?.getState?.();
    return String(st?.activeFilePath || window.FILE_PATH || '').replace(/\\/g, '/');
  }

  function _getActiveFileName() {
    const raw = _getActiveFilePath();
    return raw.split('/').pop() || 'Document.md';
  }

  function _getActiveFileStem() {
    return _getActiveFileName().replace(/\.[^.]+$/, '') || 'diagram';
  }

  function _getParentDirPath(filePath) {
    const norm = String(filePath || '').replace(/\\/g, '/');
    const idx = norm.lastIndexOf('/');
    if (idx < 0) return '';
    const head = norm.slice(0, idx);
    return /^[A-Za-z]:$/.test(head) ? `${head}/` : head;
  }

  function _resolveLinkedPath(rawHref) {
    let p = String(rawHref || '').trim();
    let hash = '';
    const hashIdx = p.indexOf('#');
    if (hashIdx >= 0) {
      hash = p.slice(hashIdx + 1);
      p = p.slice(0, hashIdx);
    }
    p = p.split('?')[0];
    try { p = decodeURIComponent(p); } catch (_) {}
    p = p.replace(/\\/g, '/').trim();

    if (!p) {
      return { path: '', hash, isAnchorOnly: Boolean(hash) };
    }

    if (/^file:\/\/\//i.test(p)) {
      p = p.slice(8);
    } else if (/^file:\/\//i.test(p)) {
      p = p.slice(7);
    } else if (!/^[A-Za-z]:\//.test(p) && !p.startsWith('/')) {
      const baseDir = _getParentDirPath(_getActiveFilePath());
      p = baseDir ? `${baseDir.replace(/\/+$/, '')}/${p}` : p;
    }

    const parts = p.split('/');
    const stack = [];
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      if (seg === '' && i === 0) {
        stack.push('');
        continue;
      }
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        if (stack.length > 1 || (stack.length === 1 && !/^[A-Za-z]:$/i.test(stack[0]) && stack[0] !== '')) {
          stack.pop();
        }
      } else {
        stack.push(seg);
      }
    }
    return { path: stack.join('/'), hash, isAnchorOnly: false };
  }

  function _updateBackButtons() {
    const canBack = _navHistory.length > 0;
    const btn = document.getElementById('epv-nav-back');
    if (btn) {
      btn.style.display = canBack ? 'inline-flex' : 'none';
      if (canBack) {
        const prevName = _navHistory[_navHistory.length - 1].split('/').pop() || 'previous';
        btn.title = `Back to ${prevName}`;
      }
    }
  }

  function _navigateBack() {
    if (!_navHistory.length) return;
    const prevPath = _navHistory.pop();
    _updateBackButtons();
    if (!prevPath) return;
    _isNavigatingBack = true;
    const opener = _ide?.openFileTab || (typeof openFileTab === 'function' ? openFileTab : null);
    if (opener) {
      Promise.resolve(opener(prevPath)).finally(() => {
        _isNavigatingBack = false;
      });
    } else {
      _isNavigatingBack = false;
    }
  }

  function _isEditableTarget(filePath) {
    const ext = _getExt(filePath);
    if (!ext) return false;
    if (Array.isArray(window.EDITABLE_EXTS) && window.EDITABLE_EXTS.length) {
      return window.EDITABLE_EXTS.includes(ext);
    }
    return ['md', 'markdown', 'mmd', 'mermaid', 'txt', 'py', 'js', 'ts', 'json', 'yaml', 'yml', 'toml', 'html', 'css', 'sh', 'ps1', 'sql', 'xml', 'csv'].includes(ext);
  }

  function _handleNodeLinkClick(linkInfo) {
    if (!linkInfo || !linkInfo.href) return;
    const href = String(linkInfo.href).trim();
    if (!href) return;

    if (linkInfo.isExternal || /^(?:https?:|mailto:|tel:)/i.test(href)) {
      window.open(href, '_blank', 'noopener,noreferrer');
      return;
    }

    const resolved = _resolveLinkedPath(href);
    const curPath = _getActiveFilePath();

    // Same-file #anchor link -> jump to matching heading line in Monaco
    if (resolved.isAnchorOnly && resolved.hash) {
      const slugTarget = resolved.hash.toLowerCase().replace(/[^a-z0-9à-ÿ_-]+/g, '-');
      const lines = _getActiveCodeText().split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const hm = lines[i].match(/^#{1,6}\s+(.+)$/);
        if (hm) {
          const slug = hm[1].toLowerCase().replace(/[^\w\sà-ÿ-]/g, '').trim().replace(/\s+/g, '-');
          if (slug === slugTarget || slug.includes(slugTarget)) {
            _ide?.openFileAt?.(curPath, i + 1, 1);
            return;
          }
        }
      }
      return;
    }

    if (!resolved.path) return;

    // Non-editable files (PDF, images, etc.) -> open via Drive view endpoint
    if (!_isEditableTarget(resolved.path)) {
      window.open(`/drive/api/view?path=${encodeURIComponent(resolved.path)}`, '_blank', 'noopener,noreferrer');
      return;
    }

    if (curPath && curPath.toLowerCase() !== resolved.path.toLowerCase() && !_isNavigatingBack) {
      if (_navHistory[_navHistory.length - 1] !== curPath) {
        _navHistory.push(curPath);
        if (_navHistory.length > 30) _navHistory.shift();
      }
      _updateBackButtons();
    }

    const lineMatch = resolved.hash ? resolved.hash.match(/^L(\d+)/i) : null;
    if (lineMatch && _ide?.openFileAt) {
      _ide.openFileAt(resolved.path, parseInt(lineMatch[1], 10) || 1, 1);
      return;
    }

    const opener = _ide?.openFileTab || (typeof openFileTab === 'function' ? openFileTab : null);
    if (opener) {
      opener(resolved.path);
    }
  }

  function _setStatusBar(kind, text) {
    _currentStatusKind = kind || '';
    _currentStatusText = text || '';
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

  function _wireSubbarControls(containerEl) {
    if (!containerEl) return;
    containerEl.querySelectorAll('[data-epv-diag-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        _selectedDiagramIdx = parseInt(btn.dataset.epvDiagIdx || '0', 10) || 0;
        _needsReframe = true;
        renderLivePreview(true);
      });
    });
    containerEl.querySelectorAll('[data-epv-struct-layout]').forEach((btn) => {
      btn.addEventListener('click', () => {
        _autoStructureLayout = btn.dataset.epvStructLayout || 'LR';
        _needsReframe = true;
        renderLivePreview(true);
      });
    });
  }

  function _getSubbarHtmlForFullscreen() {
    const subbar = document.getElementById('epv-subbar');
    if (!subbar || subbar.style.display === 'none') return '';
    return subbar.innerHTML || '';
  }

  function _buildFullscreenOpts(extra = {}) {
    return {
      fileStem: _getActiveFileStem(),
      subbarHtml: _getSubbarHtmlForFullscreen(),
      onMountSubbar: _wireSubbarControls,
      statusKind: extra.statusKind !== undefined ? extra.statusKind : _currentStatusKind,
      statusText: extra.statusText !== undefined ? extra.statusText : _currentStatusText,
      emptyHtml: extra.emptyHtml || '',
      reframe: extra.reframe !== false,
      nodeLinks: _currentNodeLinks,
      labelLinks: _currentLabelLinks,
      onNodeLinkClick: _handleNodeLinkClick,
      canGoBack: _navHistory.length > 0,
      onGoBack: _navigateBack,
    };
  }

  function _renderSubbarForMultipleDiagrams(diagrams) {
    const subbar = document.getElementById('epv-subbar');
    if (!subbar) return;
    if (!Array.isArray(diagrams) || diagrams.length <= 1) {
      subbar.style.display = 'none';
      subbar.innerHTML = '';
      return;
    }
    subbar.style.display = 'flex';
    const pillsHtml = diagrams.map((d, idx) => {
      const activeCls = idx === _selectedDiagramIdx ? ' is-active' : '';
      const label = _escHtml(d.title || `${d.kind || 'Diagram'} #${idx + 1}`);
      return `<button type="button" class="hecos-mm-btn${activeCls}" data-epv-diag-idx="${idx}" title="${label}">${idx + 1}. ${label}</button>`;
    }).join('');
    subbar.innerHTML = `
      <span class="epv-subbar-hint"><i class="fas fa-layer-group"></i> ${diagrams.length} diagrams in file</span>
      <div class="epv-subbar-pills">${pillsHtml}</div>
    `;
    _wireSubbarControls(subbar);
  }

  function _renderSubbarForStructureDiagram() {
    const subbar = document.getElementById('epv-subbar');
    if (!subbar) return;
    subbar.style.display = 'flex';
    const layouts = [
      { id: 'LR', label: 'Flow LR', icon: 'fa-arrow-right' },
      { id: 'TD', label: 'Flow TD', icon: 'fa-arrow-down' },
      { id: 'mindmap', label: 'Mindmap', icon: 'fa-sitemap' },
    ];
    const pillsHtml = layouts.map((l) => {
      const activeCls = _autoStructureLayout === l.id ? ' is-active' : '';
      return `<button type="button" class="hecos-mm-btn${activeCls}" data-epv-struct-layout="${l.id}"><i class="fas ${l.icon}"></i> ${l.label}</button>`;
    }).join('');
    subbar.innerHTML = `
      <span class="epv-subbar-hint" title="Generated automatically in memory from headings &amp; checklists — original .md file is untouched"><i class="fas fa-diagram-project"></i> File structure diagram (read-only)</span>
      <div class="epv-subbar-pills">${pillsHtml}</div>
    `;
    _wireSubbarControls(subbar);
  }

  function _hideSubbar() {
    const subbar = document.getElementById('epv-subbar');
    if (subbar) {
      subbar.style.display = 'none';
      subbar.innerHTML = '';
    }
  }

  function _syncModeSegButtons(visible) {
    const seg = document.getElementById('epv-mode-seg');
    if (!seg) return;
    seg.style.display = visible ? 'inline-flex' : 'none';
    if (!visible) return;
    seg.querySelectorAll('[data-epv-mode]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.epvMode === _mdViewMode);
    });
  }

  async function _renderMermaidCodeInViewport(mermaidCode, badgeLabel, opts = {}) {
    const mySeq = opts.renderSeq;
    const mmdVp = document.getElementById('epv-mmd-viewport');
    const mdWrap = document.getElementById('epv-md-container');
    const svgWrap = document.getElementById('epv-mmd-svg-wrap');
    const kindLbl = document.getElementById('epv-kind-badge');
    const zoomControls = document.getElementById('epv-zoom-controls');
    const mm = window.HecosMermaid;

    if (mmdVp) mmdVp.style.display = 'flex';
    if (mdWrap) mdWrap.style.display = 'none';
    if (zoomControls) zoomControls.style.display = 'inline-flex';
    _ensurePanZoom();

    const cleanCode = String(mermaidCode || '').trim();
    const detectedKind = mm ? mm.detectDiagramType(cleanCode) : 'Diagram';
    const displayLabel = badgeLabel || detectedKind;
    if (kindLbl) kindLbl.textContent = displayLabel;

    _currentMermaidCode = cleanCode;
    _currentMermaidTitle = displayLabel;
    const explicitLinks = (mm && typeof mm.extractExplicitNodeLinks === 'function')
      ? mm.extractExplicitNodeLinks(cleanCode)
      : {};
    _currentNodeLinks = Object.assign({}, explicitLinks, opts.nodeLinks || {});
    _currentLabelLinks = Object.assign({}, opts.labelLinks || {});
    _updateBackButtons();

    if (!cleanCode) {
      const emptyHtml = opts.emptyHtml || 'Empty file — write Markdown or Mermaid content to visualize its diagram.';
      if (svgWrap) {
        svgWrap.innerHTML = `<div class="epv-empty">${emptyHtml}</div>`;
      }
      _setStatusBar('', '');
      mm?.updateFullscreenIfOpen?.('', '', displayLabel, _buildFullscreenOpts({ emptyHtml }));
      return;
    }

    if (!mm || typeof mm.renderSvg !== 'function') {
      _setStatusBar('warn', 'Mermaid runtime not loaded');
      return;
    }

    try {
      const res = await mm.renderSvg(cleanCode, { theme: _lastThemeOverride });
      if (mySeq !== undefined && mySeq !== _activeRenderSeq) return;
      _lastValidSvg = res.svg;
      if (res.healed && res.healedCode) {
        _currentMermaidCode = res.healedCode;
      }
      const shouldReframe = Boolean(_needsReframe);
      let linkedCount = 0;
      if (svgWrap) {
        svgWrap.innerHTML = res.svg;
        if (typeof mm.normalizeSvgElement === 'function') {
          mm.normalizeSvgElement(svgWrap);
        } else {
          const svgEl = svgWrap.querySelector('svg');
          if (svgEl) {
            svgEl.style.maxWidth = 'none';
            svgEl.style.display = 'block';
          }
        }
        if (typeof mm.attachNodeLinkHandlers === 'function') {
          linkedCount = mm.attachNodeLinkHandlers(svgWrap, _currentNodeLinks, _handleNodeLinkClick, _currentLabelLinks);
        }
        if (shouldReframe) {
          _needsReframe = false;
          requestAnimationFrame(() => _ensurePanZoom()?.fitReadable());
        }
      }
      const linkSuffix = linkedCount > 0 ? ` · ${linkedCount} clickable link${linkedCount === 1 ? '' : 's'}` : '';
      if (opts.autoGenerated) {
        _setStatusBar('ok', `Diagram of ${_getActiveFileName()} (${detectedKind})${linkSuffix}`);
      } else if (res.healed) {
        _setStatusBar('ok', `Rendered (${detectedKind}) · auto-adjusted minor bracket syntax in preview${linkSuffix}`);
      } else {
        _setStatusBar('ok', `Rendered (${detectedKind})${linkSuffix}`);
      }
      mm?.updateFullscreenIfOpen?.(
        _currentMermaidCode,
        svgWrap ? svgWrap.innerHTML : res.svg,
        displayLabel,
        _buildFullscreenOpts({ reframe: shouldReframe })
      );
    } catch (err) {
      if (mySeq !== undefined && mySeq !== _activeRenderSeq) return;
      const errMsg = err?.message || 'Mermaid syntax error — showing last valid diagram';
      if (_lastValidSvg && svgWrap && !svgWrap.querySelector('svg')) {
        svgWrap.innerHTML = _lastValidSvg;
      }
      _setStatusBar('warn', errMsg);
      mm?.updateFullscreenIfOpen?.(
        cleanCode,
        '',
        displayLabel,
        _buildFullscreenOpts({
          statusKind: 'warn',
          statusText: errMsg,
          emptyHtml: _escHtml(errMsg),
        })
      );
    }
  }

  async function renderLivePreview(force = false) {
    const mm = window.HecosMermaid;
    const isFsOpen = Boolean(mm && typeof mm.isFullscreenOpen === 'function' && mm.isFullscreenOpen());
    if (!_previewOpen && !isFsOpen) return;
    const ext = _activeExt;
    if (!_isPreviewSupportedExt(ext)) return;

    const src = _getActiveCodeText();
    const activePath = _ide?.getState?.()?.activeFilePath || window.FILE_PATH || '';
    const renderKey = `${activePath}::${ext}::${_mdViewMode}::${isFsOpen ? 'fs1' : 'fs0'}::${_selectedDiagramIdx}::${_autoStructureLayout}::${_lastThemeOverride}::${src}`;
    if (!force && renderKey === _lastRenderedKey) return;
    _lastRenderedKey = renderKey;
    const renderSeq = ++_activeRenderSeq;

    // 1. Standalone .mmd / .mermaid files
    if (_isMermaidExt(ext)) {
      _syncModeSegButtons(false);
      _hideSubbar();
      await _renderMermaidCodeInViewport(src, mm ? mm.detectDiagramType(src) : 'Mermaid Diagram', {
        emptyHtml: 'Start typing Mermaid syntax or pick a starter from <strong>+ Template</strong>.',
        renderSeq,
      });
      return;
    }

    // 2. Markdown (.md / .markdown) files — extract explicit/raw Mermaid OR synthesize read-only structure diagram
    const fileName = _getActiveFileName();
    const extracted = (mm && typeof mm.extractDiagramsFromMarkdown === 'function')
      ? mm.extractDiagramsFromMarkdown(src, _getActiveFileStem())
      : { hasExplicitMermaid: false, isPureMermaid: false, diagrams: [] };

    _syncModeSegButtons(true);

    if (_mdViewMode === 'diagram' || isFsOpen) {
      if (!src.trim()) {
        _hideSubbar();
        await _renderMermaidCodeInViewport('', `${fileName} — Diagram`, {
          emptyHtml: 'This Markdown file is currently empty.',
          renderSeq,
        });
        return;
      }

      if (extracted.hasExplicitMermaid && extracted.diagrams.length > 0) {
        if (_selectedDiagramIdx >= extracted.diagrams.length) {
          _selectedDiagramIdx = 0;
        }
        const activeDiag = extracted.diagrams[_selectedDiagramIdx];
        _renderSubbarForMultipleDiagrams(extracted.diagrams);
        const badge = extracted.diagrams.length > 1
          ? `${activeDiag.kind} (${_selectedDiagramIdx + 1}/${extracted.diagrams.length})`
          : `${activeDiag.kind} — ${fileName}`;
        await _renderMermaidCodeInViewport(activeDiag.code, badge, { autoGenerated: false, renderSeq });
        return;
      }

      // Regular Markdown file without explicit Mermaid blocks -> synthesize read-only structure diagram of the file!
      _renderSubbarForStructureDiagram();
      const structDiag = (mm && typeof mm.buildMarkdownStructureDiagram === 'function')
        ? mm.buildMarkdownStructureDiagram(src, fileName, _autoStructureLayout)
        : { code: `flowchart LR\n    N0(["${fileName.replace(/"/g, "'")}"])`, kind: 'Flowchart', nodeLinks: {}, labelLinks: {} };
      await _renderMermaidCodeInViewport(structDiag.code, `${fileName} — Diagram`, {
        autoGenerated: true,
        renderSeq,
        nodeLinks: structDiag.nodeLinks || {},
        labelLinks: structDiag.labelLinks || {},
      });
      return;
    }

    // 3. Markdown Document + Inline Mermaid View (_mdViewMode === 'markdown')
    _hideSubbar();
    const mmdVp = document.getElementById('epv-mmd-viewport');
    const mdWrap = document.getElementById('epv-md-container');
    const kindLbl = document.getElementById('epv-kind-badge');
    const zoomControls = document.getElementById('epv-zoom-controls');

    if (mmdVp) mmdVp.style.display = 'none';
    if (mdWrap) mdWrap.style.display = 'block';
    if (zoomControls) zoomControls.style.display = 'none';
    if (kindLbl) kindLbl.textContent = `${fileName} — Markdown`;
    _setStatusBar('', '');

    if (!mdWrap) return;
    const prevScroll = mdWrap.scrollTop;
    const mdSourceForParse = (extracted.isPureMermaid && !/(?:```|~~~)(?:mermaid|mmd)/i.test(src) && extracted.diagrams[0])
      ? `\`\`\`mermaid\n${extracted.diagrams[0].code}\n\`\`\``
      : src;

    let html = '';
    if (window.marked && typeof window.marked.parse === 'function') {
      html = window.marked.parse(mdSourceForParse, { gfm: true, breaks: false });
    } else {
      html = `<pre style="white-space:pre-wrap;">${_escHtml(src)}</pre>`;
    }
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    doc.querySelectorAll('script').forEach((s) => s.remove());
    mdWrap.innerHTML = doc.body ? doc.body.innerHTML : html;
    mdWrap.querySelectorAll('a[href]').forEach((a) => {
      const href = (a.getAttribute('href') || '').trim();
      if (!href || /^javascript:/i.test(href)) return;
      if (/^(?:https?:|mailto:|tel:)/i.test(href)) {
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener noreferrer');
        return;
      }
      a.addEventListener('click', (ev) => {
        ev.preventDefault();
        _handleNodeLinkClick({ href, label: a.textContent || href, isExternal: false });
      });
    });
    if (mm && typeof mm.renderInContainer === 'function') {
      await mm.renderInContainer(mdWrap, {
        streaming: false,
        theme: _lastThemeOverride,
      });
    }
    mdWrap.scrollTop = prevScroll;
  }

  function scheduleRender() {
    const isFsOpen = Boolean(window.HecosMermaid?.isFullscreenOpen?.());
    if (!_previewOpen && !isFsOpen) return;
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
        if (Number.isFinite(savedW) && savedW >= 300 && savedW <= window.innerWidth * 0.82) {
          pane.style.width = `${savedW}px`;
        }
      } catch (_) {}
      _lastRenderedKey = '';
      _needsReframe = true;
      renderLivePreview(true);
    }
    _layoutMonacoSoon();
  }

  function togglePreview() {
    if (!_isPreviewSupportedExt(_activeExt)) return;
    if (!_previewOpen) {
      _mdViewMode = 'diagram';
      _needsReframe = true;
      setPreviewOpen(true, true);
      return;
    }
    if (!_isMermaidExt(_activeExt) && _mdViewMode !== 'diagram') {
      _mdViewMode = 'diagram';
      _needsReframe = true;
      renderLivePreview(true);
      return;
    }
    setPreviewOpen(false, true);
  }

  function _syncForTab(tab) {
    const ext = tab ? _getExt(tab.path || tab.name) : '';
    _activeExt = ext;
    const supported = _isPreviewSupportedExt(ext);
    const isMmdOnly = _isMermaidExt(ext);
    const previewBtn = document.getElementById('mermaid-preview-btn');
    const tplWrap = document.getElementById('mermaid-tpl-wrap');

    if (previewBtn) previewBtn.style.display = supported ? 'inline-flex' : 'none';
    // Never show template inserter on .md files so original Markdown documents cannot be accidentally altered
    if (tplWrap) tplWrap.style.display = isMmdOnly ? 'inline-flex' : 'none';

    if (!supported) {
      if (_previewOpen) setPreviewOpen(false, false);
      window.HecosMermaid?.closeFullscreen?.();
      return;
    }

    _selectedDiagramIdx = 0;
    _lastValidSvg = '';
    _lastRenderedKey = '';
    _currentMermaidCode = '';
    _currentMermaidTitle = '';
    _needsReframe = true;

    const isFsOpen = Boolean(window.HecosMermaid?.isFullscreenOpen?.());
    if (isMmdOnly && !_userClosedPreview && window.innerWidth >= 560) {
      setPreviewOpen(true, false);
    } else if (_previewOpen || isFsOpen) {
      renderLivePreview(true);
    }
  }

  function _insertTemplate(tplKey) {
    // Strictly allow starter templates only in standalone .mmd / .mermaid files, never in .md documents
    if (!_isMermaidExt(_activeExt)) return;
    const tpl = TEMPLATES[tplKey];
    const ed = _ide?.getEditor?.() || (typeof editor !== 'undefined' ? editor : null);
    if (!tpl || !ed) return;
    const sel = ed.getSelection();
    if (sel) {
      ed.executeEdits('hecos-mermaid-template', [{ range: sel, text: tpl, forceMoveMarkers: true }]);
    } else {
      ed.setValue((ed.getValue() ? ed.getValue() + '\n' : '') + tpl);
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
      const clamped = Math.max(300, Math.min(Math.round(rect.width * 0.82), width));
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
    document.getElementById('epv-nav-back')?.addEventListener('click', _navigateBack);
    document.getElementById('epv-close-btn')?.addEventListener('click', () => setPreviewOpen(false, true));
    document.getElementById('epv-refresh-btn')?.addEventListener('click', () => {
      _needsReframe = true;
      renderLivePreview(true);
    });
    document.getElementById('epv-zoom-in')?.addEventListener('click', () => _ensurePanZoom()?.zoomIn());
    document.getElementById('epv-zoom-out')?.addEventListener('click', () => _ensurePanZoom()?.zoomOut());
    document.getElementById('epv-zoom-reset')?.addEventListener('click', () => _ensurePanZoom()?.resetTo100());
    document.getElementById('epv-zoom-fit')?.addEventListener('click', () => _ensurePanZoom()?.fitAll());

    const themeSel = document.getElementById('epv-theme-select');
    if (themeSel) {
      themeSel.addEventListener('change', () => {
        _lastThemeOverride = themeSel.value || 'auto';
        renderLivePreview(true);
      });
    }

    const modeSeg = document.getElementById('epv-mode-seg');
    if (modeSeg) {
      modeSeg.querySelectorAll('[data-epv-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextMode = btn.dataset.epvMode || 'diagram';
          if (_mdViewMode === nextMode) return;
          _mdViewMode = nextMode;
          if (nextMode === 'diagram') _needsReframe = true;
          _syncModeSegButtons(true);
          renderLivePreview(true);
        });
      });
    }

    document.getElementById('epv-copy-mmd')?.addEventListener('click', async (ev) => {
      const code = _currentMermaidCode || (_isMermaidExt(_activeExt) ? _getActiveCodeText() : '');
      if (!code) return;
      const btn = ev.currentTarget;
      const prev = btn ? btn.innerHTML : '';
      try {
        await navigator.clipboard.writeText(code);
      } catch (_) {
        const ta = document.createElement('textarea');
        ta.value = code;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); } catch (__) {}
        ta.remove();
      }
      if (btn) {
        btn.innerHTML = '<i class="fas fa-check"></i>';
        setTimeout(() => { btn.innerHTML = prev; }, 1300);
      }
    });

    document.getElementById('epv-export-svg')?.addEventListener('click', () => {
      const svgEl = document.querySelector('#epv-mmd-svg-wrap svg');
      const base = _getActiveFileStem();
      if (svgEl) window.HecosMermaid?.exportSvg(svgEl, base);
    });
    document.getElementById('epv-export-png')?.addEventListener('click', () => {
      const svgEl = document.querySelector('#epv-mmd-svg-wrap svg');
      const base = _getActiveFileStem();
      const mmdSource = _currentMermaidCode || _getActiveCodeText();
      if (svgEl) window.HecosMermaid?.exportPng(mmdSource, svgEl, base);
    });
    document.getElementById('epv-fullscreen-btn')?.addEventListener('click', () => {
      const wrap = document.getElementById('epv-mmd-svg-wrap');
      const mmdSource = _currentMermaidCode || _getActiveCodeText();
      if (wrap && wrap.innerHTML) {
        const title = _currentMermaidTitle || window.HecosMermaid?.detectDiagramType(mmdSource) || 'Diagram';
        window.HecosMermaid?.openFullscreen(mmdSource, wrap.innerHTML, title, _buildFullscreenOpts());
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
