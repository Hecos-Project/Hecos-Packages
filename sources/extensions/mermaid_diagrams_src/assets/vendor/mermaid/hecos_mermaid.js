/**
 * hecos_mermaid.js
 * Universal offline Mermaid v11 renderer & interactive controller for Hecos WebUI,
 * Document Reader, Action Plan Viewer, and Drive Monaco IDE.
 */
(function () {
  'use strict';

  if (window.HecosMermaid && window.HecosMermaid.__initialized) return;

  const ASSET_BASE = '/assets/vendor/mermaid';
  const MAX_CACHE = 150;
  const _svgCache = new Map();
  let _renderSeq = 0;
  let _queue = Promise.resolve();
  let _assetPromise = null;
  let _statusChecked = false;
  let _enabledFlag = null;
  let _themeObserverStarted = false;
  let _lightboxState = null;

  function _escHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function _cacheGet(key) {
    if (!_svgCache.has(key)) return null;
    const val = _svgCache.get(key);
    _svgCache.delete(key);
    _svgCache.set(key, val);
    return val;
  }

  function _cacheSet(key, val) {
    if (_svgCache.has(key)) _svgCache.delete(key);
    _svgCache.set(key, val);
    if (_svgCache.size > MAX_CACHE) {
      const oldest = _svgCache.keys().next().value;
      _svgCache.delete(oldest);
    }
  }

  function ensureCssLoaded() {
    if (document.querySelector('link[data-hecos-mermaid-css="1"]')) return;
    const href = `${ASSET_BASE}/hecos_mermaid.css`;
    const existing = Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
      .find((l) => (l.getAttribute('href') || '').includes('hecos_mermaid.css'));
    if (existing) {
      existing.setAttribute('data-hecos-mermaid-css', '1');
      return;
    }
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = `${href}?v=1`;
    link.setAttribute('data-hecos-mermaid-css', '1');
    document.head.appendChild(link);
  }

  async function isPackageEnabled() {
    if (typeof window.HECOS_MERMAID_AVAILABLE === 'boolean') {
      return window.HECOS_MERMAID_AVAILABLE;
    }
    if (_statusChecked && _enabledFlag !== null) {
      return _enabledFlag;
    }
    try {
      const resp = await fetch('/api/mermaid/status', { credentials: 'same-origin' });
      if (resp.ok) {
        const data = await resp.json();
        _enabledFlag = Boolean(data && data.enabled);
        _statusChecked = true;
        window.HECOS_MERMAID_AVAILABLE = _enabledFlag;
        return _enabledFlag;
      }
    } catch (_) {}
    _enabledFlag = Boolean(window.mermaid);
    _statusChecked = true;
    return _enabledFlag;
  }

  function _loadScriptWithoutAmd(src) {
    return new Promise((resolve) => {
      if (window.mermaid) return resolve(true);
      const savedAmd = (typeof window.define === 'function' && window.define.amd) ? window.define.amd : null;
      if (savedAmd) {
        try { window.define.amd = null; } catch (_) {}
      }
      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.onload = () => {
        if (savedAmd && typeof window.define === 'function') {
          try { window.define.amd = savedAmd; } catch (_) {}
        }
        resolve(Boolean(window.mermaid));
      };
      script.onerror = () => {
        if (savedAmd && typeof window.define === 'function') {
          try { window.define.amd = savedAmd; } catch (_) {}
        }
        resolve(false);
      };
      document.head.appendChild(script);
    });
  }

  async function ensureAssets() {
    const enabled = await isPackageEnabled();
    if (!enabled) return false;
    ensureCssLoaded();
    if (window.mermaid) return true;
    if (!_assetPromise) {
      _assetPromise = _loadScriptWithoutAmd(`${ASSET_BASE}/mermaid.min.js?v=11.17.2`);
    }
    return _assetPromise;
  }

  function isLightMode() {
    const cls = document.body ? document.body.classList : null;
    if (!cls) return false;
    if (cls.contains('theme-light') || cls.contains('theme-solarpunk') || cls.contains('theme-corporate')) {
      return true;
    }
    if (cls.contains('theme-native') && window.matchMedia) {
      return !window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    return false;
  }

  function resolveThemeConfig(overrideTheme) {
    const cls = document.body ? document.body.classList : null;
    if (overrideTheme && overrideTheme !== 'auto') {
      return { theme: overrideTheme, themeVariables: undefined };
    }
    if (cls && cls.contains('theme-solarpunk')) {
      return {
        theme: 'forest',
        themeVariables: { fontFamily: 'Inter, Segoe UI, sans-serif' },
      };
    }
    if (cls && cls.contains('theme-corporate')) {
      return {
        theme: 'neutral',
        themeVariables: { fontFamily: 'Inter, Segoe UI, sans-serif' },
      };
    }
    if (isLightMode()) {
      return {
        theme: 'default',
        themeVariables: {
          primaryColor: '#e0e7ff',
          primaryTextColor: '#1e1b4b',
          primaryBorderColor: '#6366f1',
          lineColor: '#475569',
          fontFamily: 'Inter, Segoe UI, sans-serif',
        },
      };
    }
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#6c8cff';
    const bg2 = getComputedStyle(document.documentElement).getPropertyValue('--bg2').trim() || '#141726';
    const bg3 = getComputedStyle(document.documentElement).getPropertyValue('--bg3').trim() || '#1c2033';
    const textCol = getComputedStyle(document.documentElement).getPropertyValue('--text').trim() || '#e2e8f0';
    return {
      theme: 'dark',
      themeVariables: {
        darkMode: true,
        background: 'transparent',
        primaryColor: bg3,
        primaryTextColor: textCol,
        primaryBorderColor: accent,
        secondaryColor: bg2,
        tertiaryColor: '#252b46',
        lineColor: accent,
        textColor: textCol,
        mainBkg: bg3,
        nodeBorder: accent,
        clusterBkg: 'rgba(108, 140, 255, 0.08)',
        clusterBorder: accent,
        actorBkg: bg3,
        actorBorder: accent,
        actorTextColor: textCol,
        signalColor: textCol,
        noteBkgColor: '#1e243d',
        noteTextColor: textCol,
        fontFamily: 'Inter, Segoe UI, sans-serif',
      },
    };
  }

  function detectDiagramType(source) {
    const cleaned = String(source || '')
      .replace(/%%\{[\s\S]*?\}%%/g, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('%%'))
      .join(' ');
    const m = cleaned.match(/^([a-zA-Z][a-zA-Z0-9_-]*)/);
    const kw = m ? m[1].toLowerCase() : '';
    const map = {
      flowchart: 'Flowchart',
      graph: 'Flowchart',
      sequencediagram: 'Sequence',
      classdiagram: 'Class Diagram',
      statediagram: 'State Diagram',
      'statediagram-v2': 'State Diagram',
      erdiagram: 'ER Diagram',
      gantt: 'Gantt',
      pie: 'Pie Chart',
      gitgraph: 'Git Graph',
      mindmap: 'Mindmap',
      timeline: 'Timeline',
      journey: 'User Journey',
      quadrantchart: 'Quadrant',
      requirementdiagram: 'Requirement',
      'xychart-beta': 'XY Chart',
      'sankey-beta': 'Sankey',
      'block-beta': 'Block Diagram',
      packet: 'Packet',
      architecture: 'Architecture',
      kanban: 'Kanban',
    };
    return map[kw] || 'Mermaid Diagram';
  }

  async function renderSvg(source, opts = {}) {
    const ready = await ensureAssets();
    if (!ready || !window.mermaid) {
      throw new Error('Mermaid runtime is not available.');
    }
    const code = String(source || '').trim();
    if (!code) {
      throw new Error('Empty Mermaid source.');
    }
    const themeCfg = resolveThemeConfig(opts.theme);
    const htmlLabels = opts.htmlLabels !== false;
    const cacheKey = `${themeCfg.theme}::${htmlLabels ? 'h1' : 'h0'}::${code}`;
    if (!opts.noCache) {
      const hit = _cacheGet(cacheKey);
      if (hit) return { svg: hit, theme: themeCfg.theme };
    }

    return new Promise((resolve, reject) => {
      _queue = _queue.then(async () => {
        try {
          const id = `hecos_mm_${++_renderSeq}_${Date.now().toString(36)}`;
          window.mermaid.initialize({
            startOnLoad: false,
            securityLevel: 'strict',
            suppressErrorRendering: true,
            theme: themeCfg.theme,
            themeVariables: themeCfg.themeVariables,
            flowchart: { htmlLabels, useMaxWidth: true },
            sequence: { useMaxWidth: true },
            fontFamily: 'Inter, Segoe UI, sans-serif',
          });
          await window.mermaid.parse(code);
          const rendered = await window.mermaid.render(id, code);
          const svg = rendered && rendered.svg ? rendered.svg : '';
          if (!svg) throw new Error('Mermaid returned empty SVG.');
          if (!opts.noCache) _cacheSet(cacheKey, svg);
          resolve({ svg, theme: themeCfg.theme });
        } catch (err) {
          reject(err);
        }
      });
    });
  }

  function _normalizeSvgElement(wrapEl) {
    const svgEl = wrapEl ? wrapEl.querySelector('svg') : null;
    if (!svgEl) return null;
    svgEl.removeAttribute('style');
    svgEl.style.maxWidth = '100%';
    svgEl.style.height = 'auto';
    svgEl.style.display = 'block';
    return svgEl;
  }

  function _bindPanZoom(viewportEl, stageEl, zoomLabelEl, opts = {}) {
    const st = { scale: 1, tx: 0, ty: 0, dragging: false, startX: 0, startY: 0 };

    function applyTransform() {
      stageEl.style.transform = `translate(${st.tx}px, ${st.ty}px) scale(${st.scale})`;
      if (zoomLabelEl) zoomLabelEl.textContent = `${Math.round(st.scale * 100)}%`;
    }

    function setZoom(next) {
      st.scale = Math.min(4, Math.max(0.25, Number(next.toFixed(2))));
      applyTransform();
    }

    function resetView() {
      st.scale = 1;
      st.tx = 0;
      st.ty = 0;
      applyTransform();
    }

    viewportEl.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || ev.target.closest('button, a')) return;
      st.dragging = true;
      st.startX = ev.clientX - st.tx;
      st.startY = ev.clientY - st.ty;
      viewportEl.classList.add('is-dragging');
      stageEl.classList.add('is-dragging');
      try { viewportEl.setPointerCapture(ev.pointerId); } catch (_) {}
    });

    viewportEl.addEventListener('pointermove', (ev) => {
      if (!st.dragging) return;
      st.tx = ev.clientX - st.startX;
      st.ty = ev.clientY - st.startY;
      applyTransform();
    });

    function endDrag(ev) {
      if (!st.dragging) return;
      st.dragging = false;
      viewportEl.classList.remove('is-dragging');
      stageEl.classList.remove('is-dragging');
      try { viewportEl.releasePointerCapture(ev.pointerId); } catch (_) {}
    }

    viewportEl.addEventListener('pointerup', endDrag);
    viewportEl.addEventListener('pointercancel', endDrag);
    viewportEl.addEventListener('dblclick', () => resetView());

    viewportEl.addEventListener('wheel', (ev) => {
      if (!opts.alwaysWheel && !ev.ctrlKey && !ev.metaKey) return;
      ev.preventDefault();
      const delta = ev.deltaY < 0 ? 0.12 : -0.12;
      setZoom(st.scale + delta);
    }, { passive: false });

    return {
      zoomIn: () => setZoom(st.scale + 0.15),
      zoomOut: () => setZoom(st.scale - 0.15),
      resetView,
      getState: () => ({ ...st }),
    };
  }

  function _extractSvgDimensions(svgEl) {
    const vb = (svgEl.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    if (vb.length === 4 && Number.isFinite(vb[2]) && vb[2] > 0 && Number.isFinite(vb[3]) && vb[3] > 0) {
      return { width: vb[2], height: vb[3] };
    }
    const rect = svgEl.getBoundingClientRect();
    return {
      width: Math.max(320, Math.round(rect.width || parseFloat(svgEl.getAttribute('width')) || 800)),
      height: Math.max(200, Math.round(rect.height || parseFloat(svgEl.getAttribute('height')) || 500)),
    };
  }

  function _triggerDownload(url, filename) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function exportSvg(svgEl, baseName = 'diagram') {
    if (!svgEl) return;
    const clone = svgEl.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.removeAttribute('style');
    const serialized = '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(clone);
    const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    _triggerDownload(url, `${baseName}.svg`);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async function _svgStringToPngBlob(svgEl, bgColor) {
    const dims = _extractSvgDimensions(svgEl);
    const scale = 2;
    const clone = svgEl.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
    clone.setAttribute('width', String(Math.round(dims.width)));
    clone.setAttribute('height', String(Math.round(dims.height)));
    clone.removeAttribute('style');

    const serialized = new XMLSerializer().serializeToString(clone);
    const b64 = btoa(unescape(encodeURIComponent(serialized)));
    const dataUrl = `data:image/svg+xml;base64,${b64}`;

    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = (e) => reject(e);
      i.src = dataUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(dims.width * scale);
    canvas.height = Math.round(dims.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = bgColor || (isLightMode() ? '#ffffff' : '#0d0f18');
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    return new Promise((resolve, reject) => {
      try {
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Canvas toBlob returned null.'));
        }, 'image/png');
      } catch (err) {
        reject(err);
      }
    });
  }

  async function exportPng(mermaidSource, svgEl, baseName = 'diagram') {
    if (!svgEl) return;
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || (isLightMode() ? '#ffffff' : '#0d0f18');
    try {
      const blob = await _svgStringToPngBlob(svgEl, bg);
      const url = URL.createObjectURL(blob);
      _triggerDownload(url, `${baseName}.png`);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (_) {
      // Fallback: re-render with htmlLabels=false (pure SVG) to avoid foreignObject canvas tainting
      try {
        const res = await renderSvg(mermaidSource, { htmlLabels: false, noCache: true });
        const tmp = document.createElement('div');
        tmp.innerHTML = res.svg;
        const pureSvg = tmp.querySelector('svg');
        if (!pureSvg) throw new Error('Missing fallback SVG');
        const blob = await _svgStringToPngBlob(pureSvg, bg);
        const url = URL.createObjectURL(blob);
        _triggerDownload(url, `${baseName}.png`);
        setTimeout(() => URL.revokeObjectURL(url), 1500);
      } catch (err2) {
        exportSvg(svgEl, baseName);
        console.warn('[HecosMermaid] PNG export fell back to SVG:', err2);
      }
    }
  }

  function _ensureLightbox() {
    let lb = document.getElementById('hecos-mermaid-lightbox');
    if (lb) return lb;
    lb = document.createElement('div');
    lb.id = 'hecos-mermaid-lightbox';
    lb.innerHTML = `
      <div class="hecos-mmlb-topbar">
        <div class="hecos-mermaid-title-group">
          <span class="hecos-mermaid-badge"><i class="fas fa-project-diagram"></i> <span id="hecos-mmlb-kind">Mermaid Diagram</span></span>
        </div>
        <div class="hecos-mermaid-controls">
          <button type="button" class="hecos-mm-btn" id="hecos-mmlb-zout" title="Zoom out"><i class="fas fa-minus"></i></button>
          <button type="button" class="hecos-mm-btn hecos-mm-zoom-label" id="hecos-mmlb-zreset" title="Reset view (100%)">100%</button>
          <button type="button" class="hecos-mm-btn" id="hecos-mmlb-zin" title="Zoom in"><i class="fas fa-plus"></i></button>
          <button type="button" class="hecos-mm-btn" id="hecos-mmlb-svg" title="Download SVG"><i class="fas fa-download"></i> SVG</button>
          <button type="button" class="hecos-mm-btn" id="hecos-mmlb-png" title="Download PNG"><i class="fas fa-image"></i> PNG</button>
          <button type="button" class="hecos-mm-btn" id="hecos-mmlb-close" title="Close (Esc)"><i class="fas fa-times"></i></button>
        </div>
      </div>
      <div class="hecos-mmlb-viewport" id="hecos-mmlb-viewport">
        <div class="hecos-mmlb-stage" id="hecos-mmlb-stage"></div>
      </div>
    `;
    document.body.appendChild(lb);

    const vp = document.getElementById('hecos-mmlb-viewport');
    const stage = document.getElementById('hecos-mmlb-stage');
    const lbl = document.getElementById('hecos-mmlb-zreset');
    const panZoom = _bindPanZoom(vp, stage, lbl, { alwaysWheel: true });

    _lightboxState = {
      lb,
      stage,
      panZoom,
      source: '',
    };

    document.getElementById('hecos-mmlb-zout').onclick = () => panZoom.zoomOut();
    document.getElementById('hecos-mmlb-zreset').onclick = () => panZoom.resetView();
    document.getElementById('hecos-mmlb-zin').onclick = () => panZoom.zoomIn();
    document.getElementById('hecos-mmlb-svg').onclick = () => exportSvg(stage.querySelector('svg'), 'hecos-diagram');
    document.getElementById('hecos-mmlb-png').onclick = () => exportPng(_lightboxState.source, stage.querySelector('svg'), 'hecos-diagram');
    document.getElementById('hecos-mmlb-close').onclick = () => lb.classList.remove('is-open');
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && lb.classList.contains('is-open')) {
        lb.classList.remove('is-open');
      }
    });
    return lb;
  }

  function openFullscreen(source, svgHtml, kindLabel) {
    const lb = _ensureLightbox();
    _lightboxState.source = source || '';
    const kindEl = document.getElementById('hecos-mmlb-kind');
    if (kindEl) kindEl.textContent = kindLabel || 'Mermaid Diagram';
    _lightboxState.stage.innerHTML = svgHtml || '';
    _lightboxState.panZoom.resetView();
    lb.classList.add('is-open');
  }

  async function _copyText(text, btn) {
    const okLabel = '<i class="fas fa-check"></i>';
    const prev = btn ? btn.innerHTML : '';
    const finish = () => {
      if (!btn) return;
      btn.innerHTML = okLabel;
      setTimeout(() => { btn.innerHTML = prev; }, 1400);
    };
    try {
      await navigator.clipboard.writeText(text);
      finish();
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); finish(); } catch (__) {}
      ta.remove();
    }
  }

  function createInteractiveCard(sourceText, opts = {}) {
    const code = String(sourceText || '').trim();
    const kindLabel = detectDiagramType(code);
    const card = document.createElement('div');
    card.className = 'hecos-mermaid-card';
    card.dataset.mermaidRendered = '1';
    card._hecosMermaidSource = code;

    card.innerHTML = `
      <div class="hecos-mermaid-header">
        <div class="hecos-mermaid-title-group">
          <span class="hecos-mermaid-badge"><i class="fas fa-project-diagram"></i> Mermaid</span>
          <span class="hecos-mermaid-kind">${_escHtml(kindLabel)}</span>
        </div>
        <div class="hecos-mermaid-controls">
          <div class="hecos-mm-seg" role="group" aria-label="View mode">
            <button type="button" class="hecos-mm-btn is-active" data-mm-mode="diagram">Diagram</button>
            <button type="button" class="hecos-mm-btn" data-mm-mode="code">Code</button>
          </div>
          <button type="button" class="hecos-mm-btn" data-mm-act="zout" title="Zoom out"><i class="fas fa-minus"></i></button>
          <button type="button" class="hecos-mm-btn hecos-mm-zoom-label" data-mm-act="zreset" title="Reset zoom (Ctrl+Wheel to zoom, drag to pan)">100%</button>
          <button type="button" class="hecos-mm-btn" data-mm-act="zin" title="Zoom in"><i class="fas fa-plus"></i></button>
          <button type="button" class="hecos-mm-btn" data-mm-act="expand" title="Fullscreen"><i class="fas fa-expand-alt"></i></button>
          <button type="button" class="hecos-mm-btn" data-mm-act="svg" title="Download SVG"><i class="fas fa-download"></i> SVG</button>
          <button type="button" class="hecos-mm-btn" data-mm-act="png" title="Download PNG"><i class="fas fa-image"></i> PNG</button>
          <button type="button" class="hecos-mm-btn" data-mm-act="copy" title="Copy Mermaid code"><i class="fas fa-copy"></i></button>
        </div>
      </div>
      <div class="hecos-mermaid-viewport">
        <div class="hecos-mermaid-stage">
          <div class="hecos-mermaid-svg-wrap"></div>
        </div>
      </div>
      <div class="hecos-mermaid-code-wrap"><pre><code class="language-mermaid">${_escHtml(code)}</code></pre></div>
      <div class="hecos-mermaid-status"></div>
    `;

    const vp = card.querySelector('.hecos-mermaid-viewport');
    const stage = card.querySelector('.hecos-mermaid-stage');
    const svgWrap = card.querySelector('.hecos-mermaid-svg-wrap');
    const statusEl = card.querySelector('.hecos-mermaid-status');
    const zLbl = card.querySelector('[data-mm-act="zreset"]');
    const panZoom = _bindPanZoom(vp, stage, zLbl);

    card.querySelectorAll('[data-mm-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const isCode = btn.dataset.mmMode === 'code';
        card.classList.toggle('is-code-mode', isCode);
        card.querySelectorAll('[data-mm-mode]').forEach((b) => b.classList.toggle('is-active', b === btn));
      });
    });

    card.querySelector('[data-mm-act="zout"]').onclick = () => panZoom.zoomOut();
    card.querySelector('[data-mm-act="zreset"]').onclick = () => panZoom.resetView();
    card.querySelector('[data-mm-act="zin"]').onclick = () => panZoom.zoomIn();
    card.querySelector('[data-mm-act="copy"]').onclick = (e) => _copyText(card._hecosMermaidSource, e.currentTarget);
    card.querySelector('[data-mm-act="svg"]').onclick = () => exportSvg(svgWrap.querySelector('svg'), 'mermaid-diagram');
    card.querySelector('[data-mm-act="png"]').onclick = () => exportPng(card._hecosMermaidSource, svgWrap.querySelector('svg'), 'mermaid-diagram');
    card.querySelector('[data-mm-act="expand"]').onclick = () => openFullscreen(card._hecosMermaidSource, svgWrap.innerHTML, kindLabel);

    card._hecosRenderNow = async (overrideCode, renderOpts = {}) => {
      const nextCode = overrideCode !== undefined ? String(overrideCode || '').trim() : card._hecosMermaidSource;
      card._hecosMermaidSource = nextCode;
      card.querySelector('.hecos-mermaid-kind').textContent = detectDiagramType(nextCode);
      const codeNode = card.querySelector('.hecos-mermaid-code-wrap code');
      if (codeNode) codeNode.textContent = nextCode;

      if (renderOpts.streamingPending) {
        card.classList.add('is-code-mode');
        card.querySelector('[data-mm-mode="code"]')?.classList.add('is-active');
        card.querySelector('[data-mm-mode="diagram"]')?.classList.remove('is-active');
        statusEl.className = 'hecos-mermaid-status is-visible is-streaming';
        statusEl.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> <span>Streaming Mermaid diagram…</span>';
        return;
      }

      // Synchronous cache hit restores diagram without flicker during stream re-renders
      const themeCfg = resolveThemeConfig(renderOpts.theme || opts.theme);
      const cachedSvg = (!renderOpts.noCache && nextCode)
        ? _cacheGet(`${themeCfg.theme}::h1::${nextCode}`)
        : null;
      if (cachedSvg) {
        svgWrap.innerHTML = cachedSvg;
        _normalizeSvgElement(svgWrap);
        statusEl.className = 'hecos-mermaid-status';
        statusEl.textContent = '';
        if (!renderOpts.keepMode) {
          card.classList.remove('is-code-mode');
          card.querySelector('[data-mm-mode="diagram"]')?.classList.add('is-active');
          card.querySelector('[data-mm-mode="code"]')?.classList.remove('is-active');
        }
        return;
      }

      try {
        const res = await renderSvg(nextCode, { theme: renderOpts.theme || opts.theme, noCache: renderOpts.noCache });
        if (!card.isConnected) return;
        svgWrap.innerHTML = res.svg;
        _normalizeSvgElement(svgWrap);
        statusEl.className = 'hecos-mermaid-status';
        statusEl.textContent = '';
        if (!renderOpts.keepMode) {
          card.classList.remove('is-code-mode');
          card.querySelector('[data-mm-mode="diagram"]')?.classList.add('is-active');
          card.querySelector('[data-mm-mode="code"]')?.classList.remove('is-active');
        }
      } catch (err) {
        if (!card.isConnected) return;
        if (renderOpts.keepLastValidOnError && svgWrap.querySelector('svg')) {
          statusEl.className = 'hecos-mermaid-status is-visible';
          statusEl.innerHTML = `<i class="fas fa-exclamation-triangle"></i> <span>Syntax issue: ${_escHtml(err?.message || 'Invalid Mermaid syntax')}</span>`;
        } else {
          card.classList.add('is-code-mode');
          card.querySelector('[data-mm-mode="code"]')?.classList.add('is-active');
          card.querySelector('[data-mm-mode="diagram"]')?.classList.remove('is-active');
          statusEl.className = 'hecos-mermaid-status is-visible';
          statusEl.innerHTML = `<i class="fas fa-exclamation-triangle"></i> <span>Mermaid syntax error: ${_escHtml(err?.message || 'Invalid syntax')}</span>`;
        }
      }
    };

    return card;
  }

  function renderInContainer(rootEl, opts = {}) {
    if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return Promise.resolve(0);

    const findTargets = () => Array.from(rootEl.querySelectorAll('pre > code')).filter((codeEl) => {
      if (codeEl.closest('.hecos-mermaid-card')) return false;
      const cls = codeEl.className || '';
      return /\b(?:language|lang)-(?:mermaid|mmd)\b/i.test(cls) || cls.trim().toLowerCase() === 'mermaid';
    });

    const initialTargets = findTargets();
    if (initialTargets.length === 0) return Promise.resolve(0);

    const runPass = () => {
      const codeNodes = findTargets();
      if (codeNodes.length === 0) return 0;
      observeThemeChanges();
      const pending = [];
      for (let i = 0; i < codeNodes.length; i++) {
        const codeEl = codeNodes[i];
        const rawCode = codeEl.textContent || '';
        const outerEl = codeEl.closest('.hecos-code-block, .docreader-fenced-code') || codeEl.closest('pre');
        if (!outerEl || !outerEl.parentNode) continue;

        const isTrailingStreamBlock = Boolean(opts.streaming && i === codeNodes.length - 1 && !outerEl.nextElementSibling);
        const card = createInteractiveCard(rawCode, opts);
        outerEl.parentNode.replaceChild(card, outerEl);
        pending.push(card._hecosRenderNow(rawCode, { streamingPending: isTrailingStreamBlock }));
      }
      return Promise.all(pending).then(() => codeNodes.length);
    };

    if (window.mermaid && window.HECOS_MERMAID_AVAILABLE !== false) {
      ensureCssLoaded();
      return Promise.resolve(runPass());
    }

    return ensureAssets().then((ready) => (ready ? runPass() : 0));
  }

  function observeThemeChanges() {
    if (_themeObserverStarted || !document.body || typeof MutationObserver === 'undefined') return;
    _themeObserverStarted = true;
    let lastTheme = resolveThemeConfig().theme;
    const obs = new MutationObserver(() => {
      const nextTheme = resolveThemeConfig().theme;
      if (nextTheme === lastTheme) return;
      lastTheme = nextTheme;
      document.querySelectorAll('.hecos-mermaid-card').forEach((card) => {
        if (typeof card._hecosRenderNow === 'function' && card._hecosMermaidSource) {
          card._hecosRenderNow(card._hecosMermaidSource, { keepMode: true });
        }
      });
    });
    obs.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  window.HecosMermaid = {
    __initialized: true,
    isPackageEnabled,
    ensureAssets,
    resolveThemeConfig,
    detectDiagramType,
    renderSvg,
    createInteractiveCard,
    renderInContainer,
    openFullscreen,
    exportSvg,
    exportPng,
    observeThemeChanges,
  };
})();
