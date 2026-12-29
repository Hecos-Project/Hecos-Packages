/**
 * editor_mermaid_render.js
 * Pan/zoom controller, subbar pills, SVG/Markdown live preview rendering & fullscreen opts.
 */
(function (global) {
  'use strict';

  function escHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function ensurePanZoom(state) {
    if (state.panZoom) return state.panZoom;
    const vp = document.getElementById('epv-mmd-viewport');
    const stage = document.getElementById('epv-mmd-stage');
    const zLbl = document.getElementById('epv-zoom-reset');
    if (!vp || !stage) return null;

    if (global.HecosMermaid && typeof global.HecosMermaid.createPanZoomController === 'function') {
      const ctrl = global.HecosMermaid.createPanZoomController(vp, stage, zLbl, {
        alwaysWheel: true,
        minScale: 0.1,
        maxScale: 8.0,
      });
      state.panZoom = {
        zoomIn: ctrl.zoomIn,
        zoomOut: ctrl.zoomOut,
        fitAll: ctrl.fitAll,
        fitReadable: ctrl.fitReadable,
        reset: ctrl.resetTo100,
        resetTo100: ctrl.resetTo100,
        getState: ctrl.getState,
      };
      return state.panZoom;
    }

    const st = { scale: 1, tx: 20, ty: 20 };
    state.panZoom = {
      zoomIn: () => { st.scale = Math.min(8, st.scale * 1.25); stage.style.transform = `translate(${st.tx}px,${st.ty}px) scale(${st.scale})`; },
      zoomOut: () => { st.scale = Math.max(0.1, st.scale / 1.25); stage.style.transform = `translate(${st.tx}px,${st.ty}px) scale(${st.scale})`; },
      fitAll: () => { st.scale = 1; stage.style.transform = 'translate(20px,20px) scale(1)'; },
      fitReadable: () => { st.scale = 1; stage.style.transform = 'translate(20px,20px) scale(1)'; },
      reset: () => { st.scale = 1; stage.style.transform = 'translate(20px,20px) scale(1)'; },
      resetTo100: () => { st.scale = 1; stage.style.transform = 'translate(20px,20px) scale(1)'; },
      getState: () => ({ ...st }),
    };
    return state.panZoom;
  }

  function setStatusBar(state, kind, text) {
    state.currentStatusKind = kind || '';
    state.currentStatusText = text || '';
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
      ? `<i class="fas fa-exclamation-triangle"></i> <span>${escHtml(text)}</span>`
      : `<i class="fas fa-check-circle"></i> <span>${escHtml(text)}</span>`;
  }

  function wireSubbarControls(state, containerEl, onRenderLivePreview) {
    if (!containerEl) return;
    containerEl.querySelectorAll('[data-epv-diag-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedDiagramIdx = parseInt(btn.dataset.epvDiagIdx || '0', 10) || 0;
        state.needsReframe = true;
        onRenderLivePreview(true);
      });
    });
    containerEl.querySelectorAll('[data-epv-struct-layout]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.autoStructureLayout = btn.dataset.epvStructLayout || 'LR';
        state.needsReframe = true;
        onRenderLivePreview(true);
      });
    });
  }

  function _getSubbarHtmlForFullscreen() {
    const subbar = document.getElementById('epv-subbar');
    if (!subbar || subbar.style.display === 'none') return '';
    return subbar.innerHTML || '';
  }

  function buildFullscreenOpts(state, ctx, extra = {}) {
    return {
      fileStem: ctx.getActiveFileStem(),
      subbarHtml: _getSubbarHtmlForFullscreen(),
      onMountSubbar: (el) => wireSubbarControls(state, el, ctx.renderLivePreview),
      statusKind: extra.statusKind !== undefined ? extra.statusKind : state.currentStatusKind,
      statusText: extra.statusText !== undefined ? extra.statusText : state.currentStatusText,
      emptyHtml: extra.emptyHtml || '',
      reframe: extra.reframe !== false,
      nodeLinks: state.currentNodeLinks,
      labelLinks: state.currentLabelLinks,
      nodeDetails: state.currentNodeDetails,
      labelDetails: state.currentLabelDetails,
      onNodeLinkClick: ctx.onNodeLinkClick,
      onGoToLine: ctx.onGoToLine,
      canGoBack: ctx.canGoBack(),
      onGoBack: ctx.onGoBack,
    };
  }

  function renderSubbarForMultipleDiagrams(state, diagrams, onRenderLivePreview) {
    const subbar = document.getElementById('epv-subbar');
    if (!subbar) return;
    if (!Array.isArray(diagrams) || diagrams.length <= 1) {
      subbar.style.display = 'none';
      subbar.innerHTML = '';
      return;
    }
    subbar.style.display = 'flex';
    const pillsHtml = diagrams.map((d, idx) => {
      const activeCls = idx === state.selectedDiagramIdx ? ' is-active' : '';
      const label = escHtml(d.title || `${d.kind || 'Diagram'} #${idx + 1}`);
      return `<button type="button" class="hecos-mm-btn${activeCls}" data-epv-diag-idx="${idx}" title="${label}">${idx + 1}. ${label}</button>`;
    }).join('');
    subbar.innerHTML = `
      <span class="epv-subbar-hint"><i class="fas fa-layer-group"></i> ${diagrams.length} diagrams in file</span>
      <div class="epv-subbar-pills">${pillsHtml}</div>
    `;
    wireSubbarControls(state, subbar, onRenderLivePreview);
  }

  function renderSubbarForStructureDiagram(state, onRenderLivePreview) {
    const subbar = document.getElementById('epv-subbar');
    if (!subbar) return;
    subbar.style.display = 'flex';
    const layouts = [
      { id: 'LR', label: 'Flow LR', icon: 'fa-arrow-right' },
      { id: 'TD', label: 'Flow TD', icon: 'fa-arrow-down' },
      { id: 'mindmap', label: 'Mindmap', icon: 'fa-sitemap' },
    ];
    const pillsHtml = layouts.map((l) => {
      const activeCls = state.autoStructureLayout === l.id ? ' is-active' : '';
      return `<button type="button" class="hecos-mm-btn${activeCls}" data-epv-struct-layout="${l.id}"><i class="fas ${l.icon}"></i> ${l.label}</button>`;
    }).join('');
    subbar.innerHTML = `
      <span class="epv-subbar-hint" title="Generated automatically in memory from headings &amp; checklists — original .md file is untouched"><i class="fas fa-diagram-project"></i> File structure diagram (read-only)</span>
      <div class="epv-subbar-pills">${pillsHtml}</div>
    `;
    wireSubbarControls(state, subbar, onRenderLivePreview);
  }

  function hideSubbar() {
    const subbar = document.getElementById('epv-subbar');
    if (subbar) {
      subbar.style.display = 'none';
      subbar.innerHTML = '';
    }
  }

  function syncModeSegButtons(state, visible) {
    const seg = document.getElementById('epv-mode-seg');
    if (!seg) return;
    seg.style.display = visible ? 'inline-flex' : 'none';
    if (!visible) return;
    seg.querySelectorAll('[data-epv-mode]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.epvMode === state.mdViewMode);
    });
  }

  async function renderMermaidCodeInViewport(state, ctx, mermaidCode, badgeLabel, opts = {}) {
    const mySeq = opts.renderSeq;
    const mmdVp = document.getElementById('epv-mmd-viewport');
    const mdWrap = document.getElementById('epv-md-container');
    const svgWrap = document.getElementById('epv-mmd-svg-wrap');
    const kindLbl = document.getElementById('epv-kind-badge');
    const zoomControls = document.getElementById('epv-zoom-controls');
    const mm = global.HecosMermaid;

    if (mmdVp) mmdVp.style.display = 'flex';
    if (mdWrap) mdWrap.style.display = 'none';
    if (zoomControls) zoomControls.style.display = 'inline-flex';
    ensurePanZoom(state);

    const cleanCode = String(mermaidCode || '').trim();
    const detectedKind = mm ? mm.detectDiagramType(cleanCode) : 'Diagram';
    const displayLabel = badgeLabel || detectedKind;
    if (kindLbl) kindLbl.textContent = displayLabel;

    state.currentMermaidCode = cleanCode;
    state.currentMermaidTitle = displayLabel;
    const explicitLinks = (mm && typeof mm.extractExplicitNodeLinks === 'function')
      ? mm.extractExplicitNodeLinks(cleanCode)
      : {};
    state.currentNodeLinks = Object.assign({}, explicitLinks, opts.nodeLinks || {});
    state.currentLabelLinks = Object.assign({}, opts.labelLinks || {});
    state.currentNodeDetails = Object.assign({}, opts.nodeDetails || {});
    state.currentLabelDetails = Object.assign({}, opts.labelDetails || {});
    ctx.updateBackButtons();

    if (!cleanCode) {
      const emptyHtml = opts.emptyHtml || 'Empty file — write Markdown or Mermaid content to visualize its diagram.';
      if (svgWrap) svgWrap.innerHTML = `<div class="epv-empty">${emptyHtml}</div>`;
      setStatusBar(state, '', '');
      mm?.updateFullscreenIfOpen?.('', '', displayLabel, buildFullscreenOpts(state, ctx, { emptyHtml }));
      return;
    }

    if (!mm || typeof mm.renderSvg !== 'function') {
      setStatusBar(state, 'warn', 'Mermaid runtime not loaded');
      return;
    }

    try {
      const res = await mm.renderSvg(cleanCode, { theme: state.lastThemeOverride });
      if (mySeq !== undefined && mySeq !== state.activeRenderSeq) return;
      state.lastValidSvg = res.svg;
      if (res.healed && res.healedCode) {
        state.currentMermaidCode = res.healedCode;
      }
      const shouldReframe = Boolean(state.needsReframe);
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
          linkedCount = mm.attachNodeLinkHandlers(svgWrap, state.currentNodeLinks, ctx.onNodeLinkClick, state.currentLabelLinks);
        }
        if (typeof mm.attachNodeDetailsHandlers === 'function') {
          mm.attachNodeDetailsHandlers(svgWrap, state.currentNodeDetails, state.currentLabelDetails, {
            onNodeLinkClick: ctx.onNodeLinkClick,
            onGoToLine: ctx.onGoToLine,
          });
        }
        if (shouldReframe) {
          state.needsReframe = false;
          requestAnimationFrame(() => ensurePanZoom(state)?.fitReadable());
        }
      }
      const linkSuffix = linkedCount > 0 ? ` · ${linkedCount} clickable link${linkedCount === 1 ? '' : 's'}` : '';
      if (opts.autoGenerated) {
        setStatusBar(state, 'ok', `Diagram of ${ctx.getActiveFileName()} (${detectedKind})${linkSuffix}`);
      } else if (res.healed) {
        setStatusBar(state, 'ok', `Rendered (${detectedKind}) · auto-adjusted minor bracket syntax in preview${linkSuffix}`);
      } else {
        setStatusBar(state, 'ok', `Rendered (${detectedKind})${linkSuffix}`);
      }
      mm?.updateFullscreenIfOpen?.(
        state.currentMermaidCode,
        svgWrap ? svgWrap.innerHTML : res.svg,
        displayLabel,
        buildFullscreenOpts(state, ctx, { reframe: shouldReframe })
      );
    } catch (err) {
      if (mySeq !== undefined && mySeq !== state.activeRenderSeq) return;
      const errMsg = err?.message || 'Mermaid syntax error — showing last valid diagram';
      if (state.lastValidSvg && svgWrap && !svgWrap.querySelector('svg')) {
        svgWrap.innerHTML = state.lastValidSvg;
      }
      setStatusBar(state, 'warn', errMsg);
      mm?.updateFullscreenIfOpen?.(
        cleanCode,
        '',
        displayLabel,
        buildFullscreenOpts(state, ctx, {
          statusKind: 'warn',
          statusText: errMsg,
          emptyHtml: escHtml(errMsg),
        })
      );
    }
  }

  async function renderMarkdownDocument(state, ctx, src, extracted, fileName) {
    hideSubbar();
    const mmdVp = document.getElementById('epv-mmd-viewport');
    const mdWrap = document.getElementById('epv-md-container');
    const kindLbl = document.getElementById('epv-kind-badge');
    const zoomControls = document.getElementById('epv-zoom-controls');

    if (mmdVp) mmdVp.style.display = 'none';
    if (mdWrap) mdWrap.style.display = 'block';
    if (zoomControls) zoomControls.style.display = 'none';
    if (kindLbl) kindLbl.textContent = `${fileName} — Markdown`;
    setStatusBar(state, '', '');

    if (!mdWrap) return;
    const prevScroll = mdWrap.scrollTop;
    const mdSourceForParse = (extracted.isPureMermaid && !/(?:```|~~~)(?:mermaid|mmd)/i.test(src) && extracted.diagrams[0])
      ? `\`\`\`mermaid\n${extracted.diagrams[0].code}\n\`\`\``
      : src;

    const html = (global.marked && typeof global.marked.parse === 'function')
      ? global.marked.parse(mdSourceForParse, { gfm: true, breaks: false })
      : `<pre style="white-space:pre-wrap;">${escHtml(src)}</pre>`;

    const doc = new DOMParser().parseFromString(html, 'text/html');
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
        ctx.onNodeLinkClick({ href, label: a.textContent || href, isExternal: false });
      });
    });

    const mm = global.HecosMermaid;
    if (mm && typeof mm.renderInContainer === 'function') {
      await mm.renderInContainer(mdWrap, {
        streaming: false,
        theme: state.lastThemeOverride,
      });
    }
    mdWrap.scrollTop = prevScroll;
  }

  global._HecosMermaidRender = {
    escHtml,
    ensurePanZoom,
    buildFullscreenOpts,
    renderSubbarForMultipleDiagrams,
    renderSubbarForStructureDiagram,
    hideSubbar,
    syncModeSegButtons,
    renderMermaidCodeInViewport,
    renderMarkdownDocument,
  };
})(window);
