/**
 * editor_mermaid.js
 * Monaco IDE integration facade for Hecos Mermaid Diagrams (.mmd / .mermaid & .md live preview):
 * Delegates language syntax to `editor_mermaid_lang.js`, link navigation to
 * `editor_mermaid_nav.js`, and SVG/Markdown preview rendering to `editor_mermaid_render.js`.
 */
(function () {
  'use strict';

  const LANG = window._HecosMermaidLang;
  const NAV = window._HecosMermaidNav;
  const RENDER = window._HecosMermaidRender;

  let _ide = null;
  let _monaco = null;
  let _previewOpen = false;
  let _userClosedPreview = false;
  let _activeExt = '';
  let _renderTimer = null;
  let _lastRenderedKey = '';
  let _initialized = false;

  const _renderState = {
    lastValidSvg: '',
    lastThemeOverride: 'auto',
    mdViewMode: 'diagram', // 'diagram' | 'markdown'
    selectedDiagramIdx: 0,
    autoStructureLayout: 'LR', // 'LR' | 'TD' | 'mindmap'
    currentMermaidCode: '',
    currentMermaidTitle: '',
    currentNodeLinks: {},
    currentLabelLinks: {},
    currentNodeDetails: {},
    currentLabelDetails: {},
    currentStatusKind: '',
    currentStatusText: '',
    activeRenderSeq: 0,
    needsReframe: true,
    panZoom: null,
  };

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
    return _getActiveFilePath().split('/').pop() || 'Document.md';
  }

  function _getActiveFileStem() {
    return _getActiveFileName().replace(/\.[^.]+$/, '') || 'diagram';
  }

  function _navCtx() {
    return {
      getIde: () => _ide,
      getActiveFilePath: _getActiveFilePath,
      getActiveCodeText: _getActiveCodeText,
    };
  }

  function _handleNodeLinkClick(linkInfo) {
    NAV?.handleNodeLinkClick(linkInfo, _navCtx());
  }

  function _renderCtx() {
    return {
      getActiveFileName: _getActiveFileName,
      getActiveFileStem: _getActiveFileStem,
      renderLivePreview,
      onNodeLinkClick: _handleNodeLinkClick,
      onGoToLine: (line) => {
        const path = _getActiveFilePath();
        if (path && line) _ide?.openFileAt?.(path, line, 1);
      },
      updateBackButtons: () => NAV?.updateBackButtons(),
      canGoBack: () => Boolean(NAV?.canGoBack()),
      onGoBack: () => NAV?.navigateBack(_ide),
    };
  }

  function registerLanguage(monaco) {
    LANG?.registerLanguage(monaco);
  }

  async function renderLivePreview(force = false) {
    if (!RENDER) return;
    const mm = window.HecosMermaid;
    const isFsOpen = Boolean(mm && typeof mm.isFullscreenOpen === 'function' && mm.isFullscreenOpen());
    if (!_previewOpen && !isFsOpen) return;
    const ext = _activeExt;
    if (!_isPreviewSupportedExt(ext)) return;

    const src = _getActiveCodeText();
    const activePath = _ide?.getState?.()?.activeFilePath || window.FILE_PATH || '';
    const renderKey = `${activePath}::${ext}::${_renderState.mdViewMode}::${isFsOpen ? 'fs1' : 'fs0'}::${_renderState.selectedDiagramIdx}::${_renderState.autoStructureLayout}::${_renderState.lastThemeOverride}::${src}`;
    if (!force && renderKey === _lastRenderedKey) return;
    _lastRenderedKey = renderKey;
    const renderSeq = ++_renderState.activeRenderSeq;

    const rCtx = _renderCtx();

    if (_isMermaidExt(ext)) {
      RENDER.syncModeSegButtons(_renderState, false);
      RENDER.hideSubbar();
      await RENDER.renderMermaidCodeInViewport(_renderState, rCtx, src, mm ? mm.detectDiagramType(src) : 'Mermaid Diagram', {
        emptyHtml: 'Start typing Mermaid syntax or pick a starter from <strong>+ Template</strong>.',
        renderSeq,
      });
      return;
    }

    const fileName = _getActiveFileName();
    const extracted = (mm && typeof mm.extractDiagramsFromMarkdown === 'function')
      ? mm.extractDiagramsFromMarkdown(src, _getActiveFileStem())
      : { hasExplicitMermaid: false, isPureMermaid: false, diagrams: [] };

    RENDER.syncModeSegButtons(_renderState, true);

    if (_renderState.mdViewMode === 'diagram' || isFsOpen) {
      if (!src.trim()) {
        RENDER.hideSubbar();
        await RENDER.renderMermaidCodeInViewport(_renderState, rCtx, '', `${fileName} — Diagram`, {
          emptyHtml: 'This Markdown file is currently empty.',
          renderSeq,
        });
        return;
      }

      if (extracted.hasExplicitMermaid && extracted.diagrams.length > 0) {
        if (_renderState.selectedDiagramIdx >= extracted.diagrams.length) {
          _renderState.selectedDiagramIdx = 0;
        }
        const activeDiag = extracted.diagrams[_renderState.selectedDiagramIdx];
        RENDER.renderSubbarForMultipleDiagrams(_renderState, extracted.diagrams, renderLivePreview);
        const badge = extracted.diagrams.length > 1
          ? `${activeDiag.kind} (${_renderState.selectedDiagramIdx + 1}/${extracted.diagrams.length})`
          : `${activeDiag.kind} — ${fileName}`;
        await RENDER.renderMermaidCodeInViewport(_renderState, rCtx, activeDiag.code, badge, { autoGenerated: false, renderSeq });
        return;
      }

      RENDER.renderSubbarForStructureDiagram(_renderState, renderLivePreview);
      const structDiag = (mm && typeof mm.buildMarkdownStructureDiagram === 'function')
        ? mm.buildMarkdownStructureDiagram(src, fileName, _renderState.autoStructureLayout)
        : { code: `flowchart LR\n    N0(["${fileName.replace(/"/g, "'")}"])`, kind: 'Flowchart', nodeLinks: {}, labelLinks: {} };
      await RENDER.renderMermaidCodeInViewport(_renderState, rCtx, structDiag.code, `${fileName} — Diagram`, {
        autoGenerated: true,
        renderSeq,
        nodeLinks: structDiag.nodeLinks || {},
        labelLinks: structDiag.labelLinks || {},
        nodeDetails: structDiag.nodeDetails || {},
        labelDetails: structDiag.labelDetails || {},
      });
      return;
    }

    await RENDER.renderMarkdownDocument(_renderState, rCtx, src, extracted, fileName);
  }

  function scheduleRender() {
    const isFsOpen = Boolean(window.HecosMermaid?.isFullscreenOpen?.());
    if (!_previewOpen && !isFsOpen) return;
    clearTimeout(_renderTimer);
    _renderTimer = setTimeout(() => renderLivePreview(false), 260);
  }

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
      _renderState.needsReframe = true;
      renderLivePreview(true);
    }
    _layoutMonacoSoon();
  }

  function togglePreview() {
    if (!_isPreviewSupportedExt(_activeExt)) return;
    if (!_previewOpen) {
      _renderState.mdViewMode = 'diagram';
      _renderState.needsReframe = true;
      setPreviewOpen(true, true);
      return;
    }
    if (!_isMermaidExt(_activeExt) && _renderState.mdViewMode !== 'diagram') {
      _renderState.mdViewMode = 'diagram';
      _renderState.needsReframe = true;
      renderLivePreview(true);
      return;
    }
    setPreviewOpen(false, true);
  }

  function _syncForTab(tab) {
    const ext = tab ? (NAV ? NAV.getExt(tab.path || tab.name) : '') : '';
    _activeExt = ext;
    const supported = _isPreviewSupportedExt(ext);
    const isMmdOnly = _isMermaidExt(ext);
    const previewBtn = document.getElementById('mermaid-preview-btn');
    const tplWrap = document.getElementById('mermaid-tpl-wrap');

    if (previewBtn) previewBtn.style.display = supported ? 'inline-flex' : 'none';
    if (tplWrap) tplWrap.style.display = isMmdOnly ? 'inline-flex' : 'none';

    if (!supported) {
      if (_previewOpen) setPreviewOpen(false, false);
      window.HecosMermaid?.closeFullscreen?.();
      return;
    }

    _renderState.selectedDiagramIdx = 0;
    _renderState.lastValidSvg = '';
    _lastRenderedKey = '';
    _renderState.currentMermaidCode = '';
    _renderState.currentMermaidTitle = '';
    _renderState.needsReframe = true;

    const isFsOpen = Boolean(window.HecosMermaid?.isFullscreenOpen?.());
    if (isMmdOnly && !_userClosedPreview && window.innerWidth >= 560) {
      setPreviewOpen(true, false);
    } else if (_previewOpen || isFsOpen) {
      renderLivePreview(true);
    }
  }

  function _insertTemplate(tplKey) {
    if (!_isMermaidExt(_activeExt)) return;
    const tpl = LANG?.TEMPLATES?.[tplKey];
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
    document.getElementById('epv-nav-back')?.addEventListener('click', () => NAV?.navigateBack(_ide));
    document.getElementById('epv-close-btn')?.addEventListener('click', () => setPreviewOpen(false, true));
    document.getElementById('epv-refresh-btn')?.addEventListener('click', () => {
      _renderState.needsReframe = true;
      renderLivePreview(true);
    });
    document.getElementById('epv-zoom-in')?.addEventListener('click', () => RENDER?.ensurePanZoom(_renderState)?.zoomIn());
    document.getElementById('epv-zoom-out')?.addEventListener('click', () => RENDER?.ensurePanZoom(_renderState)?.zoomOut());
    document.getElementById('epv-zoom-reset')?.addEventListener('click', () => RENDER?.ensurePanZoom(_renderState)?.resetTo100());
    document.getElementById('epv-zoom-fit')?.addEventListener('click', () => RENDER?.ensurePanZoom(_renderState)?.fitAll());

    const themeSel = document.getElementById('epv-theme-select');
    if (themeSel) {
      themeSel.addEventListener('change', () => {
        _renderState.lastThemeOverride = themeSel.value || 'auto';
        renderLivePreview(true);
      });
    }

    const modeSeg = document.getElementById('epv-mode-seg');
    if (modeSeg) {
      modeSeg.querySelectorAll('[data-epv-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextMode = btn.dataset.epvMode || 'diagram';
          if (_renderState.mdViewMode === nextMode) return;
          _renderState.mdViewMode = nextMode;
          if (nextMode === 'diagram') _renderState.needsReframe = true;
          RENDER?.syncModeSegButtons(_renderState, true);
          renderLivePreview(true);
        });
      });
    }

    document.getElementById('epv-copy-mmd')?.addEventListener('click', async (ev) => {
      const code = _renderState.currentMermaidCode || (_isMermaidExt(_activeExt) ? _getActiveCodeText() : '');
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
      const mmdSource = _renderState.currentMermaidCode || _getActiveCodeText();
      if (svgEl) window.HecosMermaid?.exportPng(mmdSource, svgEl, base);
    });
    document.getElementById('epv-fullscreen-btn')?.addEventListener('click', () => {
      const wrap = document.getElementById('epv-mmd-svg-wrap');
      const mmdSource = _renderState.currentMermaidCode || _getActiveCodeText();
      if (wrap && wrap.innerHTML && RENDER) {
        const title = _renderState.currentMermaidTitle || window.HecosMermaid?.detectDiagramType(mmdSource) || 'Diagram';
        window.HecosMermaid?.openFullscreen(mmdSource, wrap.innerHTML, title, RENDER.buildFullscreenOpts(_renderState, _renderCtx()));
      }
    });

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
