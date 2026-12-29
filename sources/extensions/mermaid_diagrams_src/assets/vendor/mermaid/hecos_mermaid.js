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
    link.href = `${href}?v=20261229_mm7`;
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

  const _DARK_MINDMAP_PALETTE = {
    titleColor: '#f8fafc',
    cScale0: '#304996', cScalePeer0: '#7c9bff', cScaleInv0: '#7c9bff', cScaleLabel0: '#f8fafc',
    cScale1: '#186885', cScalePeer1: '#38bdf8', cScaleInv1: '#38bdf8', cScaleLabel1: '#f8fafc',
    cScale2: '#5c3391', cScalePeer2: '#a78bfa', cScaleInv2: '#a78bfa', cScaleLabel2: '#f8fafc',
    cScale3: '#186b58', cScalePeer3: '#34d399', cScaleInv3: '#34d399', cScaleLabel3: '#f8fafc',
    cScale4: '#825219', cScalePeer4: '#fbbf24', cScaleInv4: '#fbbf24', cScaleLabel4: '#f8fafc',
    cScale5: '#852b54', cScalePeer5: '#fb7185', cScaleInv5: '#fb7185', cScaleLabel5: '#f8fafc',
    cScale6: '#235894', cScalePeer6: '#60a5fa', cScaleInv6: '#60a5fa', cScaleLabel6: '#f8fafc',
    cScale7: '#2d6b38', cScalePeer7: '#4ade80', cScaleInv7: '#4ade80', cScaleLabel7: '#f8fafc',
    cScale8: '#6b3d85', cScalePeer8: '#c084fc', cScaleInv8: '#c084fc', cScaleLabel8: '#f8fafc',
    cScale9: '#1b6d7d', cScalePeer9: '#22d3ee', cScaleInv9: '#22d3ee', cScaleLabel9: '#f8fafc',
    cScale10: '#824622', cScalePeer10: '#fb923c', cScaleInv10: '#fb923c', cScaleLabel10: '#f8fafc',
    cScale11: '#3e4e94', cScalePeer11: '#818cf8', cScaleInv11: '#818cf8', cScaleLabel11: '#f8fafc',
  };

  const _DARK_MINDMAP_CSS = `
    .mindmap-node.section-root rect,
    .mindmap-node.section-root path,
    .mindmap-node.section-root circle,
    .mindmap-node.section-root polygon,
    .mindmap-node.section--1 rect,
    .mindmap-node.section--1 path,
    .mindmap-node.section--1 circle,
    .mindmap-node.section--1 polygon {
      fill: #304996 !important;
      stroke: #8ca8ff !important;
      stroke-width: 2px !important;
    }
    .mindmap-node.section-root text,
    .mindmap-node.section-root tspan,
    .mindmap-node.section-root span,
    .mindmap-node.section-root p,
    .mindmap-node.section--1 text,
    .mindmap-node.section--1 tspan,
    .mindmap-node.section--1 span,
    .mindmap-node.section--1 p,
    .mindmap-node text,
    .mindmap-node tspan,
    .mindmap-node span,
    .mindmap-node p {
      color: #f8fafc !important;
      fill: #f8fafc !important;
    }
    .mindmap-node .node-bkg {
      stroke: rgba(248, 250, 252, 0.28) !important;
      stroke-width: 1.4px !important;
    }
    .mindmap-node line {
      stroke: rgba(248, 250, 252, 0.4) !important;
    }
    .edge.section-edge--1 {
      stroke: #7c9bff !important;
    }
  `;

  function resolveThemeConfig(overrideTheme) {
    const cls = document.body ? document.body.classList : null;
    if (overrideTheme && overrideTheme !== 'auto') {
      if (overrideTheme === 'dark') {
        return {
          theme: 'dark',
          themeCSS: _DARK_MINDMAP_CSS,
          themeVariables: {
            darkMode: true,
            background: 'transparent',
            primaryTextColor: '#f8fafc',
            textColor: '#f8fafc',
            lineColor: '#7c9bff',
            fontFamily: 'Inter, Segoe UI, sans-serif',
            ..._DARK_MINDMAP_PALETTE,
          },
        };
      }
      return { theme: overrideTheme, themeVariables: undefined, themeCSS: '' };
    }
    if (cls && cls.contains('theme-solarpunk')) {
      return {
        theme: 'forest',
        themeVariables: { fontFamily: 'Inter, Segoe UI, sans-serif' },
        themeCSS: '',
      };
    }
    if (cls && cls.contains('theme-corporate')) {
      return {
        theme: 'neutral',
        themeVariables: { fontFamily: 'Inter, Segoe UI, sans-serif' },
        themeCSS: '',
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
        themeCSS: '',
      };
    }
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#6c8cff';
    const bg2 = getComputedStyle(document.documentElement).getPropertyValue('--bg2').trim() || '#141726';
    const bg3 = getComputedStyle(document.documentElement).getPropertyValue('--bg3').trim() || '#1c2033';
    const textCol = getComputedStyle(document.documentElement).getPropertyValue('--text').trim() || '#e2e8f0';
    return {
      theme: 'dark',
      themeCSS: _DARK_MINDMAP_CSS,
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
        ..._DARK_MINDMAP_PALETTE,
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
      'packet-beta': 'Packet',
      packet: 'Packet',
      'architecture-beta': 'Architecture',
      architecture: 'Architecture',
      kanban: 'Kanban',
    };
    return map[kw] || 'Mermaid Diagram';
  }

  // ── Non-Destructive LLM Mermaid Syntax Healer (Fallback Only) ────────
  const _FLOW_SHAPES = [
    { open: '(((', close: ')))' },
    { open: '((', close: '))' },
    { open: '([', close: '])' },
    { open: '[(', close: ')]' },
    { open: '[[', close: ']]' },
    { open: '{{', close: '}}' },
    { open: '[/', close: '/]' },
    { open: '[\\', close: '\\]' },
    { open: '>', close: ']' },
    { open: '[', close: ']' },
    { open: '(', close: ')' },
    { open: '{', close: '}' },
  ];

  function _stripUnmatchedTrailingClosers(str) {
    let s = String(str || '').trim();
    const pairs = { ')': '(', ']': '[', '}': '{' };
    while (s.length > 0) {
      const last = s[s.length - 1];
      const openCh = pairs[last];
      if (!openCh) break;
      let depth = 0;
      let inQuote = false;
      for (let i = 0; i < s.length - 1; i++) {
        const ch = s[i];
        if (ch === '"' && s[i - 1] !== '\\') inQuote = !inQuote;
        if (inQuote) continue;
        if (ch === openCh) depth++;
        else if (ch === last) depth = Math.max(0, depth - 1);
      }
      if (depth === 0 && !inQuote) {
        s = s.slice(0, -1).trimEnd();
      } else {
        break;
      }
    }
    return s;
  }

  function _healFlowchartNodeSegment(segment) {
    const raw = String(segment || '');
    const m = raw.match(/^(\s*)([A-Za-z_][A-Za-z0-9_.-]*)([\s\S]*?)(\s*(?::::[A-Za-z0-9_-]+)?\s*;?\s*)$/);
    if (!m) return raw;
    const [, lead, nodeId, bodyRaw, tail] = m;
    const body = bodyRaw.trim();
    if (!body) return raw;

    const kwLow = nodeId.toLowerCase();
    if (['subgraph', 'end', 'direction', 'style', 'classdef', 'class', 'click', 'linkstyle'].includes(kwLow)) {
      return raw;
    }

    const shape = _FLOW_SHAPES.find((sh) => body.startsWith(sh.open));
    if (!shape) return raw;

    let rest = body.slice(shape.open.length).trim();
    // Strip trailing unmatched closers outside the expected shape.close (e.g. `{text})` -> `{text}`)
    while (rest.length > shape.close.length && !rest.endsWith(shape.close)) {
      const lastCh = rest[rest.length - 1];
      if (lastCh === ')' || lastCh === ']' || lastCh === '}') {
        rest = rest.slice(0, -1).trimEnd();
      } else {
        break;
      }
    }
    if (rest.endsWith(shape.close)) {
      rest = rest.slice(0, rest.length - shape.close.length).trim();
    }
    // Strip extra duplicate closers leaked inside (e.g. `[(text))]` -> inner `text)` -> `text`)
    rest = _stripUnmatchedTrailingClosers(rest);

    if ((rest.startsWith('"') && rest.endsWith('"') && rest.length >= 2) ||
        (rest.startsWith('`') && rest.endsWith('`') && rest.length >= 2)) {
      return `${lead}${nodeId}${shape.open}${rest}${shape.close}${tail}`;
    }

    const safeLabel = rest.replace(/"/g, "'");
    return `${lead}${nodeId}${shape.open}"${safeLabel}"${shape.close}${tail}`;
  }

  function healMermaidSyntax(rawCode) {
    let code = String(rawCode || '').trim();
    if (!code) return '';

    const fenceMatch = code.match(/^```(?:mermaid|mmd)?[ \t]*\r?\n([\s\S]*?)\r?\n```\s*$/i);
    if (fenceMatch) code = fenceMatch[1].trim();

    code = code
      .replace(/\u00a0/g, ' ')
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'");

    const lines = code.split(/\r?\n/);
    const firstActive = lines.find((l) => l.trim() && !l.trim().startsWith('%%')) || '';
    const isFlow = /^(?:flowchart|graph)\b/i.test(firstActive.trim());
    if (!isFlow) return code;

    const linkSplitRe = /(\s*(?:<-->|o--o|x--x|-->\|[^|]*\||---\|[^|]*\||-\.->\|[^|]*\||==>\|[^|]*\||--\s+[^-\n]+?\s+-->|-\.\s+[^.\n]+?\s+\.->|==\s+[^=\n]+?\s+==>|--[>ox]|---|-\.->|-\.-|==>|===|~~~)\s*)/g;

    return lines.map((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('%%')) return line;
      if (/^(?:flowchart|graph|subgraph|end|direction|style|classDef|class|click|linkStyle)\b/i.test(trimmed)) {
        return line;
      }
      const parts = line.split(linkSplitRe);
      return parts.map((part, idx) => (idx % 2 === 1 ? part : _healFlowchartNodeSegment(part))).join('');
    }).join('\n');
  }

  // ── Raw & Fenced Mermaid Extraction + Markdown Structure Diagram ─────
  function _stripYamlFrontmatter(text) {
    const raw = String(text || '');
    let metaTitle = '';
    const fm = raw.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
    if (!fm) return { body: raw, frontmatterTitle: '' };
    const tMatch = fm[1].match(/^\s*title\s*:\s*(.+?)\s*$/im);
    if (tMatch) {
      metaTitle = tMatch[1].replace(/^['"]|['"]$/g, '').trim();
    }
    return { body: raw.slice(fm[0].length), frontmatterTitle: metaTitle };
  }

  function extractRawMermaidDocument(rawText) {
    const { body, frontmatterTitle } = _stripYamlFrontmatter(rawText);
    let working = body.trim();
    if (!working) return null;

    let headingTitle = frontmatterTitle;
    const leadHeading = working.match(/^#\s+([^\r\n]+)\r?\n+([\s\S]+)$/);
    if (leadHeading) {
      headingTitle = headingTitle || leadHeading[1].trim();
      working = leadHeading[2].trim();
    }

    const activeLines = working
      .replace(/%%\{[\s\S]*?\}%%/g, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('%%'));

    if (!activeLines.length) return null;
    const first = activeLines[0];
    const restJoined = activeLines.slice(1).join('\n');

    const unambiguousRe = /^(?:sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gitGraph|quadrantChart|requirementDiagram|xychart-beta|sankey-beta|block-beta|architecture-beta|packet-beta|radar-beta|treemap-beta|C4Context|C4Container|C4Component|C4Dynamic|C4Deployment|zenuml)\b/i;
    const flowHeaderRe = /^(?:flowchart|graph)(?:\s+(?:TB|TD|BT|RL|LR))?\s*;?\s*$/i;
    const flowInlineRe = /^(?:flowchart|graph)\s+(?:TB|TD|BT|RL|LR)\s+.+/i;
    const blockKwRe = /^(?:mindmap|gantt|timeline|journey|kanban|architecture|packet)\s*$/i;
    const pieRe = /^pie(?:\s+showData)?(?:\s+title\s+.+)?\s*$/i;

    let matched = false;
    if (unambiguousRe.test(first) || flowInlineRe.test(first)) {
      matched = true;
    } else if (flowHeaderRe.test(first)) {
      matched = /(-->|---|-\.->|==>|--[ox]|subgraph\b|\[\(|\(\(|\{\{)/i.test(restJoined) || activeLines.length >= 2;
    } else if (blockKwRe.test(first) && activeLines.length >= 2) {
      matched = true;
    } else if (pieRe.test(first) && /"[^"]+"\s*:\s*\d/.test(restJoined)) {
      matched = true;
    }

    if (!matched) return null;
    // Reject if later lines clearly look like multi-heading Markdown prose
    const mdHeadingsInside = working.split(/\r?\n/).filter((l) => /^#{1,4}\s+\S/.test(l)).length;
    if (mdHeadingsInside >= 2) return null;

    return {
      title: headingTitle || detectDiagramType(working),
      code: working,
      kind: detectDiagramType(working),
      sourceType: 'raw-mermaid',
    };
  }

  function extractDiagramsFromMarkdown(markdownText, fallbackTitle = '') {
    const raw = String(markdownText || '');
    const diagrams = [];
    const fenceRe = /(?:```|~~~)(?:mermaid|mmd)[ \t]*\r?\n([\s\S]*?)(?:```|~~~)/gi;
    let match;

    while ((match = fenceRe.exec(raw)) !== null) {
      const code = (match[1] || '').trim();
      if (!code) continue;
      // Find closest preceding Markdown heading or bold caption for tab title
      const before = raw.slice(0, match.index);
      const beforeLines = before.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      let label = '';
      for (let i = beforeLines.length - 1; i >= Math.max(0, beforeLines.length - 6); i--) {
        const ln = beforeLines[i];
        const hm = ln.match(/^#{1,6}\s+(.+)$/);
        if (hm) {
          label = hm[1].replace(/[*_`~]/g, '').trim();
          break;
        }
        const bm = ln.match(/^\*\*(.+?)\*\*:?$/);
        if (bm) {
          label = bm[1].trim();
          break;
        }
      }
      const kind = detectDiagramType(code);
      diagrams.push({
        title: label || (fallbackTitle && diagrams.length === 0 ? fallbackTitle : `${kind} #${diagrams.length + 1}`),
        code,
        kind,
        sourceType: 'fenced',
        autoGenerated: false,
      });
    }

    if (diagrams.length > 0) {
      const strippedRest = raw.replace(fenceRe, '').trim();
      return {
        hasExplicitMermaid: true,
        isPureMermaid: strippedRest.length === 0,
        diagrams,
      };
    }

    const rawDoc = extractRawMermaidDocument(raw);
    if (rawDoc) {
      return {
        hasExplicitMermaid: true,
        isPureMermaid: true,
        diagrams: [{
          title: rawDoc.title || fallbackTitle || rawDoc.kind,
          code: rawDoc.code,
          kind: rawDoc.kind,
          sourceType: 'raw-mermaid',
          autoGenerated: false,
        }],
      };
    }

    return {
      hasExplicitMermaid: false,
      isPureMermaid: false,
      diagrams: [],
    };
  }

  function _extractFirstMarkdownLink(rawLine) {
    const line = String(rawLine || '');
    // Match standard [label](href) links (skipping images ![alt](src))
    const mdRe = /(?<!!)\[([^\]]+)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/;
    const m = line.match(mdRe);
    if (m) {
      const href = m[2].replace(/^<|>$/g, '').trim();
      if (href && !/^javascript:/i.test(href)) {
        return {
          label: m[1].trim(),
          href,
          isExternal: /^(?:https?:|mailto:|tel:)/i.test(href),
        };
      }
    }
    // Also support Obsidian-style [[target]] or [[target|alias]] wikilinks
    const wikiRe = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/;
    const wm = line.match(wikiRe);
    if (wm) {
      const rawTarget = wm[1].trim();
      const alias = (wm[2] || rawTarget).trim();
      if (rawTarget) {
        const href = /\.[a-z0-9]{1,8}(?:#.*)?$/i.test(rawTarget) ? rawTarget : `${rawTarget}.md`;
        return { label: alias, href, isExternal: false };
      }
    }
    return null;
  }

  function extractExplicitNodeLinks(mermaidCode) {
    const links = {};
    const lines = String(mermaidCode || '').split(/\r?\n/);
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith('%%')) continue;
      // Mermaid syntax: click NodeId "url" ["tooltip"] [_blank]  OR  click NodeId href "url"
      const cm = trimmed.match(/^click\s+([A-Za-z_][A-Za-z0-9_.-]*)\s+(?:href\s+)?["']([^"']+)["'](?:\s+["']([^"']*)["'])?/i);
      if (cm) {
        const nodeId = cm[1];
        const href = cm[2].trim();
        if (href && !/^javascript:/i.test(href)) {
          links[nodeId] = {
            href,
            label: (cm[3] || href).trim(),
            isExternal: /^(?:https?:|mailto:|tel:)/i.test(href),
          };
        }
      }
    }
    return links;
  }

  function _cleanFullText(raw) {
    return String(raw || '')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, t, a) => a || t)
      .replace(/<[^>]+>/g, ' ')
      .replace(/[*`~]/g, '')
      .replace(/(^|\s)_([^_\n]+?)_(?=\s|$|[.,;:!?])/g, '$1$2')
      .replace(/"/g, "'")
      .replace(/[|\\]/g, '/')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function _cleanLabelText(raw, maxLen = 62) {
    let s = _cleanFullText(raw);
    if (!s) return '';
    if (s.length > maxLen) {
      s = s.slice(0, maxLen - 1).trimEnd() + '…';
    }
    return s;
  }

  function _cleanMindmapText(raw, maxLen = 52) {
    return _cleanLabelText(raw, maxLen)
      .replace(/[()[\]{}:;#]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function _decorateLinkLabel(label, linkInfo) {
    if (!linkInfo) return label;
    const prefix = linkInfo.isExternal ? '🔗 ' : '📄 ';
    if (/^(?:📄|🔗|📝|📁|🌐|🗺️|📚)/.test(label)) return label;
    return `${prefix}${label}`;
  }

  function buildMarkdownStructureDiagram(markdownText, fileName = 'Document', layout = 'TD') {
    const rawStr = String(markdownText || '');
    const { body, frontmatterTitle } = _stripYamlFrontmatter(rawStr);
    const fmLineOffset = rawStr.slice(0, rawStr.length - body.length).split(/\r?\n/).length - 1;
    // Replace fenced code blocks with equal newlines so line numbers match the original file
    const withoutFences = body.replace(/(?:```|~~~)[\s\S]*?(?:```|~~~)/g, (m) => '\n'.repeat((m.match(/\n/g) || []).length));
    const lines = withoutFences.split(/\r?\n/);

    const fallbackFull = _cleanFullText(
      frontmatterTitle || String(fileName || 'Document').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ')
    ) || 'Document';
    const fallbackRoot = _cleanLabelText(fallbackFull, 60) || 'Document';

    const headings = [];
    const topItems = [];
    let currentHeading = null;

    const pushItem = (entry) => {
      if (currentHeading) currentHeading.items.push(entry);
      else topItems.push(entry);
    };

    for (let li = 0; li < lines.length; li++) {
      const rawLine = lines[li];
      const lineNumber = fmLineOffset + li + 1;
      const hm = rawLine.match(/^(#{1,4})\s+(.+?)\s*#*\s*$/);
      if (hm) {
        const level = hm[1].length;
        const link = _extractFirstMarkdownLink(hm[2]);
        const fullText = _cleanFullText(hm[2]);
        const text = _cleanLabelText(fullText, 62);
        if (!text) continue;
        currentHeading = { level, text, fullText, lineNumber, link, items: [] };
        headings.push(currentHeading);
        continue;
      }

      const taskMatch = rawLine.match(/^\s*[-*+]\s+\[([ xX])\]\s+(.+)$/);
      if (taskMatch) {
        const done = taskMatch[1].toLowerCase() === 'x';
        const link = _extractFirstMarkdownLink(taskMatch[2]);
        const fullText = _cleanFullText(taskMatch[2]);
        const itemLbl = _cleanLabelText(fullText, 58);
        if (itemLbl) {
          pushItem({
            kind: 'task',
            done,
            link,
            lineNumber,
            fullText: `${done ? '[x]' : '[ ]'} ${fullText}`,
            text: `${done ? '✅' : '⬜'} ${itemLbl}`,
          });
        }
        continue;
      }

      const bulletMatch = rawLine.match(/^(?: {0,3})[-*+]\s+(.+)$/) || rawLine.match(/^(?: {0,3})(\d+)\.\s+(.+)$/);
      if (bulletMatch) {
        const rawContent = bulletMatch[2] !== undefined ? bulletMatch[2] : bulletMatch[1];
        const link = _extractFirstMarkdownLink(rawContent);
        const rawItem = bulletMatch[2] !== undefined ? `${bulletMatch[1]}. ${rawContent}` : rawContent;
        const fullText = _cleanFullText(rawItem);
        const itemLbl = _cleanLabelText(link ? link.label : fullText, 58);
        if (itemLbl) {
          pushItem({ kind: link ? 'link' : 'bullet', link, lineNumber, fullText, text: itemLbl });
        }
        continue;
      }

      // Markdown table row containing a link (skip separator rows like |---|---|)
      if (/^\s*\|.+\|\s*$/.test(rawLine) && !/^\s*\|[\s:-]+\|\s*$/.test(rawLine)) {
        const link = _extractFirstMarkdownLink(rawLine);
        if (link) {
          const fullText = _cleanFullText(rawLine.replace(/^\s*\|/, '').replace(/\|\s*$/, '').replace(/\|/g, ' · '));
          const itemLbl = _cleanLabelText(link.label, 58);
          if (itemLbl) {
            pushItem({ kind: 'link', link, lineNumber, fullText: fullText || _cleanFullText(link.label), text: itemLbl });
          }
        }
        continue;
      }

      // Standalone paragraph line containing a document link (avoid duplicating links already captured)
      if (rawLine.includes('](') || rawLine.includes('[[')) {
        const link = _extractFirstMarkdownLink(rawLine);
        if (link && !link.isExternal) {
          const fullText = _cleanFullText(rawLine);
          const itemLbl = _cleanLabelText(link.label, 58);
          const list = currentHeading ? currentHeading.items : topItems;
          const dup = list.some((it) => it.link && it.link.href === link.href);
          if (itemLbl && !dup) {
            pushItem({ kind: 'link', link, lineNumber, fullText, text: itemLbl });
          }
        }
      }
    }

    // Determine single document root + child sections
    let rootTitle = fallbackRoot;
    let rootFullText = fallbackFull;
    let rootLine = frontmatterTitle ? 1 : null;
    let sectionNodes = headings;
    const h1List = headings.filter((h) => h.level === 1);
    if (!frontmatterTitle && h1List.length === 1 && headings[0] === h1List[0]) {
      rootTitle = h1List[0].text;
      rootFullText = h1List[0].fullText;
      rootLine = h1List[0].lineNumber;
      if (h1List[0].items.length && headings.length === 1) {
        topItems.push(...h1List[0].items);
      }
      sectionNodes = headings.slice(1);
    }

    // Fallback when Markdown has only plain paragraphs (no headings and no bullets)
    if (sectionNodes.length === 0 && topItems.length === 0) {
      const paras = withoutFences
        .split(/\r?\n\s*\r?\n/)
        .map((p) => {
          const fullText = _cleanFullText(p);
          return fullText ? { kind: 'para', text: _cleanLabelText(fullText, 64), fullText, lineNumber: null, link: null } : null;
        })
        .filter(Boolean)
        .slice(0, 8);
      paras.forEach((p) => topItems.push(p));
    }

    const nodeLinks = {};
    const labelLinks = {};
    const nodeDetails = {};
    const labelDetails = {};

    const registerLink = (nodeId, labelText, linkInfo) => {
      if (!linkInfo || !linkInfo.href) return;
      const entry = {
        href: linkInfo.href,
        label: linkInfo.label || labelText,
        isExternal: Boolean(linkInfo.isExternal),
      };
      if (nodeId) nodeLinks[nodeId] = entry;
      const normLbl = String(labelText || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (normLbl) labelLinks[normLbl] = entry;
    };

    const registerDetail = (nodeId, labelText, detail) => {
      const fullText = String(detail.fullText || labelText || '').trim();
      if (!fullText && !(detail.items && detail.items.length)) return;
      const shownClean = String(labelText || '').replace(/^(?:📄|🔗|✅|⬜)\s*/, '').trim();
      const truncated = Boolean(detail.truncated || shownClean.endsWith('…') || (fullText.length > shownClean.length + 2));
      const entry = {
        kind: detail.kind || 'node',
        title: detail.title || '',
        fullText,
        lineNumber: detail.lineNumber || null,
        link: detail.link || null,
        truncated,
        items: Array.isArray(detail.items) ? detail.items : null,
      };
      if (nodeId) nodeDetails[nodeId] = entry;
      const normLbl = String(labelText || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (normLbl) labelDetails[normLbl] = entry;
    };

    if (layout === 'mindmap') {
      const mmRoot = _cleanMindmapText(rootTitle, 54) || 'Document';
      const mmLines = ['mindmap', `  root((${mmRoot}))`];
      registerDetail('', mmRoot, { kind: 'root', fullText: rootFullText, lineNumber: rootLine });
      let count = 0;
      const MAX_MM = 36;

      if (sectionNodes.length > 0) {
        const minLvl = Math.min(...sectionNodes.map((s) => s.level));
        for (const sec of sectionNodes) {
          if (count >= MAX_MM) break;
          const depth = Math.min(3, Math.max(0, sec.level - minLvl));
          const indent = '  '.repeat(depth + 2);
          const lbl = _cleanMindmapText(_decorateLinkLabel(sec.text, sec.link), 50);
          if (!lbl) continue;
          mmLines.push(`${indent}${lbl}`);
          if (sec.link) registerLink('', lbl, sec.link);
          registerDetail('', lbl, {
            kind: 'section',
            fullText: sec.fullText,
            lineNumber: sec.lineNumber,
            link: sec.link,
          });
          count++;
          const linkedItems = sec.items.filter((i) => i.link);
          const maxSub = linkedItems.length > 0 ? 10 : (sec.items.some((i) => i.kind === 'task') ? 5 : 3);
          const chosen = linkedItems.length > 0 ? linkedItems.slice(0, maxSub) : sec.items.slice(0, maxSub);
          for (const it of chosen) {
            if (count >= MAX_MM) break;
            const itLbl = _cleanMindmapText(_decorateLinkLabel(it.text, it.link), 48);
            if (itLbl) {
              mmLines.push(`${indent}  ${itLbl}`);
              if (it.link) registerLink('', itLbl, it.link);
              registerDetail('', itLbl, {
                kind: it.kind,
                fullText: it.fullText || it.text,
                lineNumber: it.lineNumber,
                link: it.link,
              });
              count++;
            }
          }
        }
      } else {
        for (const it of topItems.slice(0, 16)) {
          const itLbl = _cleanMindmapText(_decorateLinkLabel(it.text, it.link), 50);
          if (itLbl) {
            mmLines.push(`    ${itLbl}`);
            if (it.link) registerLink('', itLbl, it.link);
            registerDetail('', itLbl, {
              kind: it.kind,
              fullText: it.fullText || it.text,
              lineNumber: it.lineNumber,
              link: it.link,
            });
          }
        }
      }
      if (mmLines.length === 2) {
        mmLines.push('    Empty Document');
      }
      return {
        title: `${rootTitle} (Mindmap)`,
        code: mmLines.join('\n'),
        kind: 'Mindmap',
        autoGenerated: true,
        layout: 'mindmap',
        nodeLinks,
        labelLinks,
        nodeDetails,
        labelDetails,
      };
    }

    const dir = layout === 'LR' ? 'LR' : 'TD';
    const out = [`flowchart ${dir}`];
    let seq = 0;
    const rootId = `N${seq++}`;
    out.push(`    ${rootId}(["${rootTitle}"])`);
    out.push(`    class ${rootId} mmRoot`);
    registerDetail(rootId, rootTitle, { kind: 'root', fullText: rootFullText, lineNumber: rootLine });

    const totalLinkedItems = sectionNodes.reduce((acc, s) => acc + s.items.filter((i) => i.link).length, 0)
      + topItems.filter((i) => i.link).length;
    const MAX_NODES = totalLinkedItems > 0 ? 44 : 28;
    let emitted = 1;

    if (sectionNodes.length > 0) {
      const minLvl = Math.min(...sectionNodes.map((s) => s.level));
      const stack = [{ level: minLvl - 1, id: rootId }];
      const hasSubheadings = new Set();
      for (let i = 0; i < sectionNodes.length - 1; i++) {
        if (sectionNodes[i + 1].level > sectionNodes[i].level) {
          hasSubheadings.add(i);
        }
      }

      for (let i = 0; i < sectionNodes.length; i++) {
        if (emitted >= MAX_NODES) {
          const moreId = `N${seq++}`;
          const hiddenSecs = sectionNodes.slice(i);
          const rem = hiddenSecs.length;
          const moreLbl = `+${rem} more section${rem === 1 ? '' : 's'}…`;
          out.push(`    ${rootId} -.-> ${moreId}["${moreLbl}"]`);
          registerDetail(moreId, moreLbl, {
            kind: 'summary',
            title: `${rem} additional section${rem === 1 ? '' : 's'}`,
            fullText: hiddenSecs.map((s) => `${'#'.repeat(s.level)} ${s.fullText}`).join('\n'),
            truncated: true,
            items: hiddenSecs.map((s) => ({ text: s.fullText, lineNumber: s.lineNumber, link: s.link })),
          });
          break;
        }
        const sec = sectionNodes[i];
        while (stack.length > 1 && stack[stack.length - 1].level >= sec.level) {
          stack.pop();
        }
        const parentId = stack[stack.length - 1].id;
        const secId = `N${seq++}`;
        emitted++;
        const secLabel = _decorateLinkLabel(sec.text, sec.link);
        out.push(`    ${parentId} --> ${secId}["${secLabel}"]`);
        out.push(`    class ${secId} ${sec.link ? 'mmLink' : 'mmSec'}`);
        if (sec.link) registerLink(secId, secLabel, sec.link);
        registerDetail(secId, secLabel, {
          kind: 'section',
          fullText: sec.fullText,
          lineNumber: sec.lineNumber,
          link: sec.link,
        });
        stack.push({ level: sec.level, id: secId });

        const linked = sec.items.filter((it) => it.link);
        const tasks = sec.items.filter((it) => it.kind === 'task');
        let itemsToRender = [];
        if (linked.length > 0) {
          itemsToRender = linked.slice(0, 12);
        } else if (tasks.length > 0) {
          itemsToRender = tasks.slice(0, 6);
        } else if (!hasSubheadings.has(i)) {
          itemsToRender = sec.items.slice(0, 3);
        }

        let prevTaskId = null;
        for (const it of itemsToRender) {
          if (emitted >= MAX_NODES) break;
          const itId = `N${seq++}`;
          emitted++;
          const itLabel = _decorateLinkLabel(it.text, it.link);
          if (it.kind === 'task' && !it.link) {
            out.push(`    ${prevTaskId || secId} --> ${itId}("${itLabel}")`);
            out.push(`    class ${itId} ${it.done ? 'mmDone' : 'mmItem'}`);
            prevTaskId = itId;
          } else if (it.link) {
            out.push(`    ${secId} --> ${itId}(["${itLabel}"])`);
            out.push(`    class ${itId} mmLink`);
            registerLink(itId, itLabel, it.link);
          } else {
            out.push(`    ${secId} --> ${itId}("${itLabel}")`);
            out.push(`    class ${itId} mmItem`);
          }
          registerDetail(itId, itLabel, {
            kind: it.kind,
            fullText: it.fullText || it.text,
            lineNumber: it.lineNumber,
            link: it.link,
          });
        }
        if (linked.length > 12 && emitted < MAX_NODES) {
          const extraId = `N${seq++}`;
          emitted++;
          const hidden = linked.slice(12);
          const extraLbl = `+${hidden.length} more links…`;
          out.push(`    ${secId} -.-> ${extraId}("${extraLbl}")`);
          registerDetail(extraId, extraLbl, {
            kind: 'summary',
            title: `${hidden.length} additional links`,
            fullText: hidden.map((h) => h.fullText || h.text).join('\n'),
            truncated: true,
            items: hidden.map((h) => ({ text: h.fullText || h.text, lineNumber: h.lineNumber, link: h.link })),
          });
        } else if (linked.length === 0 && tasks.length > 6 && emitted < MAX_NODES) {
          const extraId = `N${seq++}`;
          emitted++;
          const hidden = tasks.slice(6);
          const extraLbl = `+${hidden.length} more steps…`;
          out.push(`    ${prevTaskId || secId} -.-> ${extraId}("${extraLbl}")`);
          registerDetail(extraId, extraLbl, {
            kind: 'summary',
            title: `${hidden.length} additional steps`,
            fullText: hidden.map((h) => h.fullText || h.text).join('\n'),
            truncated: true,
            items: hidden.map((h) => ({ text: h.fullText || h.text, lineNumber: h.lineNumber, link: h.link })),
          });
        } else if (linked.length === 0 && tasks.length === 0 && !hasSubheadings.has(i) && sec.items.length > 3 && emitted < MAX_NODES) {
          const extraId = `N${seq++}`;
          emitted++;
          const hidden = sec.items.slice(3);
          const extraLbl = `+${hidden.length} more items…`;
          out.push(`    ${secId} -.-> ${extraId}("${extraLbl}")`);
          registerDetail(extraId, extraLbl, {
            kind: 'summary',
            title: `${hidden.length} additional items`,
            fullText: hidden.map((h) => h.fullText || h.text).join('\n'),
            truncated: true,
            items: hidden.map((h) => ({ text: h.fullText || h.text, lineNumber: h.lineNumber, link: h.link })),
          });
        }
      }
    } else if (topItems.length > 0) {
      let prevTaskId = null;
      const allTasks = topItems.every((it) => it.kind === 'task' && !it.link);
      for (const it of topItems.slice(0, 18)) {
        const itId = `N${seq++}`;
        const itLabel = _decorateLinkLabel(it.text, it.link);
        if (allTasks) {
          out.push(`    ${prevTaskId || rootId} --> ${itId}("${itLabel}")`);
          prevTaskId = itId;
        } else if (it.link) {
          out.push(`    ${rootId} --> ${itId}(["${itLabel}"])`);
          registerLink(itId, itLabel, it.link);
        } else {
          out.push(`    ${rootId} --> ${itId}("${itLabel}")`);
        }
        out.push(`    class ${itId} ${it.link ? 'mmLink' : (it.done ? 'mmDone' : 'mmItem')}`);
        registerDetail(itId, itLabel, {
          kind: it.kind,
          fullText: it.fullText || it.text,
          lineNumber: it.lineNumber,
          link: it.link,
        });
      }
    } else {
      const emptyId = `N${seq++}`;
      out.push(`    ${rootId} --> ${emptyId}("Empty Markdown file")`);
    }

    out.push('    classDef mmRoot stroke-width:2.5px,font-weight:bold');
    out.push('    classDef mmSec stroke-width:1.5px');
    out.push('    classDef mmDone stroke:#10b981,stroke-width:1.5px');
    out.push('    classDef mmLink stroke:#38bdf8,stroke-width:2px');
    out.push('    classDef mmItem stroke-dasharray: 0');

    return {
      title: `${rootTitle} (Structure)`,
      code: out.join('\n'),
      kind: `Flowchart (${dir})`,
      autoGenerated: true,
      layout: dir,
      nodeLinks,
      labelLinks,
      nodeDetails,
      labelDetails,
    };
  }

  function attachNodeLinkHandlers(containerEl, linkMap, onNavigate, labelLinkMap = null) {
    if (!containerEl || typeof onNavigate !== 'function') return 0;
    const svgEl = containerEl.tagName && containerEl.tagName.toLowerCase() === 'svg'
      ? containerEl
      : containerEl.querySelector('svg');
    if (!svgEl) return 0;

    const byId = linkMap && typeof linkMap === 'object' ? linkMap : {};
    const byLabel = labelLinkMap && typeof labelLinkMap === 'object' ? labelLinkMap : {};
    const hasIds = Object.keys(byId).length > 0;
    const hasLabels = Object.keys(byLabel).length > 0;
    if (!hasIds && !hasLabels) return 0;

    const vp = containerEl.closest('.epv-mmd-viewport, .hecos-mmlb-viewport, .hecos-mermaid-viewport');
    let bound = 0;

    const nodes = svgEl.querySelectorAll('g.node, g.mindmap-node');
    nodes.forEach((g) => {
      if (g._hecosLinkBound) {
        bound++;
        return;
      }
      let matched = null;
      const existingHref = g.getAttribute('data-hecos-href') || '';
      if (existingHref && !/^javascript:/i.test(existingHref)) {
        matched = {
          href: existingHref,
          label: existingHref,
          isExternal: /^(?:https?:|mailto:|tel:)/i.test(existingHref),
        };
      }
      if (!matched) {
        const dataId = g.getAttribute('data-id') || '';
        if (dataId && byId[dataId]) {
          matched = byId[dataId];
        }
      }
      if (!matched && g.id) {
        // Mermaid v11 flowchart SVG IDs look like "hecos_mm_1_xxx-flowchart-N3-6" or "flowchart-N3-6"
        const idMatch = g.id.match(/(?:^|-)flowchart-([A-Za-z_][A-Za-z0-9_.-]*)-\d+$/);
        if (idMatch && byId[idMatch[1]]) {
          matched = byId[idMatch[1]];
        } else if (byId[g.id]) {
          matched = byId[g.id];
        }
      }
      if (!matched && hasLabels) {
        const lblEl = g.querySelector('.nodeLabel, foreignObject, text');
        const rawTxt = lblEl ? (lblEl.textContent || '') : (g.textContent || '');
        const txt = rawTxt.replace(/\s+/g, ' ').trim().toLowerCase();
        if (txt && byLabel[txt]) {
          matched = byLabel[txt];
        }
      }
      if (!matched) return;

      bound++;
      g._hecosLinkBound = true;
      g.classList.add('hecos-mm-link-node');
      g.setAttribute('data-hecos-href', matched.href);
      g.setAttribute('role', 'link');
      g.setAttribute('tabindex', '0');

      const existingTitle = g.querySelector('title');
      if (existingTitle) existingTitle.remove();
      const titleEl = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      titleEl.textContent = `${matched.isExternal ? 'Open URL' : 'Open document'}: ${matched.href}`;
      g.insertBefore(titleEl, g.firstChild);

      g.addEventListener('click', (ev) => {
        if (vp && vp._hecosJustDraggedAt && (Date.now() - vp._hecosJustDraggedAt < 220)) {
          return;
        }
        if ((ev.shiftKey || ev.altKey || ev.ctrlKey || ev.metaKey) && g._hecosDetail) {
          ev.preventDefault();
          ev.stopPropagation();
          _openNodePopover(g._hecosDetail, g._hecosDetailOpts || {});
          return;
        }
        ev.preventDefault();
        ev.stopPropagation();
        onNavigate(matched, ev);
      });
      g.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          ev.stopPropagation();
          onNavigate(matched, ev);
        }
      });
    });

    return bound;
  }

  // ── Interactive Node Tooltip & Click-to-Inspect Popover ──────────────
  let _tooltipEl = null;
  let _popoverEl = null;
  let _globalPopoverEscBound = false;

  const _KIND_META = {
    root: { label: 'Root', icon: 'fa-sitemap', color: '#60a5fa' },
    section: { label: 'Section', icon: 'fa-heading', color: '#a78bfa' },
    task: { label: 'Task', icon: 'fa-list-check', color: '#34d399' },
    bullet: { label: 'Item', icon: 'fa-circle-dot', color: '#cbd5e1' },
    link: { label: 'Link', icon: 'fa-link', color: '#38bdf8' },
    para: { label: 'Text', icon: 'fa-align-left', color: '#cbd5e1' },
    summary: { label: 'More Items', icon: 'fa-layer-group', color: '#fbbf24' },
    node: { label: 'Node', icon: 'fa-diagram-project', color: '#a78bfa' },
  };

  function _ensureTooltip() {
    if (_tooltipEl && _tooltipEl.isConnected) return _tooltipEl;
    _tooltipEl = document.createElement('div');
    _tooltipEl.id = 'hecos-mm-tooltip';
    _tooltipEl.className = 'hecos-mm-tooltip';
    _tooltipEl.setAttribute('role', 'tooltip');
    document.body.appendChild(_tooltipEl);
    return _tooltipEl;
  }

  function _hideTooltip() {
    if (_tooltipEl) _tooltipEl.classList.remove('is-visible');
  }

  function _positionTooltip(clientX, clientY) {
    if (!_tooltipEl || !_tooltipEl.classList.contains('is-visible')) return;
    const pad = 12;
    const rect = _tooltipEl.getBoundingClientRect();
    let x = clientX + 14;
    let y = clientY + 14;
    if (x + rect.width + pad > window.innerWidth) {
      x = Math.max(pad, clientX - rect.width - 14);
    }
    if (y + rect.height + pad > window.innerHeight) {
      y = Math.max(pad, clientY - rect.height - 14);
    }
    _tooltipEl.style.left = `${Math.round(x)}px`;
    _tooltipEl.style.top = `${Math.round(y)}px`;
  }

  function _showTooltip(detail, clientX, clientY) {
    const tip = _ensureTooltip();
    const meta = _KIND_META[detail.kind] || _KIND_META.node;
    const lineBadge = detail.lineNumber ? `<span class="hecos-mm-tt-line">Line ${detail.lineNumber}</span>` : '';
    const extraCount = (detail.items && detail.items.length)
      ? `<span class="hecos-mm-tt-extra">${detail.items.length} hidden items</span>`
      : '';
    const previewTxt = String(detail.fullText || '').slice(0, 420) + (String(detail.fullText || '').length > 420 ? '…' : '');
    const hint = detail.link
      ? 'Click: open link · Shift+Click: full details'
      : 'Click node to inspect full text';
    tip.innerHTML = `
      <div class="hecos-mm-tt-head">
        <span class="hecos-mm-tt-kind"><i class="fas ${meta.icon}" style="color:${meta.color}"></i> ${meta.label}</span>
        ${lineBadge}${extraCount}
      </div>
      <div class="hecos-mm-tt-body">${_escHtml(previewTxt)}</div>
      <div class="hecos-mm-tt-hint">${hint}</div>
    `;
    tip.classList.add('is-visible');
    _positionTooltip(clientX, clientY);
  }

  function _closeNodePopover() {
    if (_popoverEl) _popoverEl.classList.remove('is-open');
  }

  function _ensurePopover() {
    if (_popoverEl && _popoverEl.isConnected) return _popoverEl;
    _popoverEl = document.createElement('div');
    _popoverEl.id = 'hecos-mm-node-popover';
    _popoverEl.className = 'hecos-mm-popover-backdrop';
    _popoverEl.innerHTML = `
      <div class="hecos-mm-popover-card" role="dialog" aria-modal="true" aria-label="Node details">
        <div class="hecos-mm-pop-head">
          <div class="hecos-mm-pop-title" id="hecos-mm-pop-title"></div>
          <button type="button" class="hecos-mm-btn" id="hecos-mm-pop-close" title="Close (Esc)"><i class="fas fa-times"></i></button>
        </div>
        <div class="hecos-mm-pop-body" id="hecos-mm-pop-body"></div>
        <div class="hecos-mm-pop-actions" id="hecos-mm-pop-actions"></div>
      </div>
    `;
    document.body.appendChild(_popoverEl);
    _popoverEl.addEventListener('click', (ev) => {
      if (ev.target === _popoverEl) _closeNodePopover();
    });
    _popoverEl.querySelector('#hecos-mm-pop-close').onclick = _closeNodePopover;
    if (!_globalPopoverEscBound) {
      _globalPopoverEscBound = true;
      document.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape' && _popoverEl && _popoverEl.classList.contains('is-open')) {
          ev.stopPropagation();
          _closeNodePopover();
        }
      }, true);
    }
    return _popoverEl;
  }

  function _openNodePopover(detail, opts = {}) {
    _hideTooltip();
    const pop = _ensurePopover();
    const meta = _KIND_META[detail.kind] || _KIND_META.node;
    const titleEl = pop.querySelector('#hecos-mm-pop-title');
    const bodyEl = pop.querySelector('#hecos-mm-pop-body');
    const actEl = pop.querySelector('#hecos-mm-pop-actions');

    const titleText = detail.title || meta.label;
    const lineHtml = detail.lineNumber ? `<span class="hecos-mm-pop-line">Line ${detail.lineNumber}</span>` : '';
    titleEl.innerHTML = `<i class="fas ${meta.icon}" style="color:${meta.color}"></i> <span>${_escHtml(titleText)}</span> ${lineHtml}`;

    if (Array.isArray(detail.items) && detail.items.length > 0) {
      bodyEl.innerHTML = `<ul class="hecos-mm-pop-list">${detail.items.map((it, idx) => {
        const lTag = it.lineNumber ? `<span class="hecos-mm-pop-line">L${it.lineNumber}</span>` : '';
        const actBtn = (it.link && typeof opts.onNodeLinkClick === 'function')
          ? `<button type="button" class="hecos-mm-btn" data-pop-item-link="${idx}" title="Open link"><i class="fas fa-external-link-alt"></i></button>`
          : (it.lineNumber && typeof opts.onGoToLine === 'function'
            ? `<button type="button" class="hecos-mm-btn" data-pop-item-line="${it.lineNumber}" title="Go to line"><i class="fas fa-location-arrow"></i></button>`
            : '');
        return `<li><span class="hecos-mm-pop-item-txt">${_escHtml(it.text || '')}</span>${lTag}${actBtn}</li>`;
      }).join('')}</ul>`;
      bodyEl.querySelectorAll('[data-pop-item-link]').forEach((btn) => {
        btn.onclick = () => {
          const item = detail.items[parseInt(btn.dataset.popItemLink, 10)];
          if (item && item.link) {
            _closeNodePopover();
            opts.onNodeLinkClick(item.link);
          }
        };
      });
      bodyEl.querySelectorAll('[data-pop-item-line]').forEach((btn) => {
        btn.onclick = () => {
          const ln = parseInt(btn.dataset.popItemLine, 10);
          if (ln) {
            _closeNodePopover();
            opts.onGoToLine(ln);
          }
        };
      });
    } else {
      bodyEl.innerHTML = `<div class="hecos-mm-pop-text">${_escHtml(detail.fullText || '')}</div>`;
      if (detail.link && detail.link.href) {
        bodyEl.innerHTML += `<div class="hecos-mm-pop-link-meta"><i class="fas fa-link" style="color:#38bdf8"></i> <span>${_escHtml(detail.link.href)}</span></div>`;
      }
    }

    actEl.innerHTML = '';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'hecos-mm-btn';
    copyBtn.innerHTML = '<i class="fas fa-copy"></i> Copy';
    copyBtn.onclick = () => _copyText(detail.fullText || '', copyBtn);
    actEl.appendChild(copyBtn);

    if (detail.lineNumber && typeof opts.onGoToLine === 'function') {
      const goBtn = document.createElement('button');
      goBtn.type = 'button';
      goBtn.className = 'hecos-mm-btn is-active';
      goBtn.innerHTML = `<i class="fas fa-location-arrow"></i> Go to line ${detail.lineNumber}`;
      goBtn.onclick = () => {
        _closeNodePopover();
        opts.onGoToLine(detail.lineNumber);
      };
      actEl.appendChild(goBtn);
    }

    if (detail.link && detail.link.href && typeof opts.onNodeLinkClick === 'function') {
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'hecos-mm-btn is-active';
      openBtn.innerHTML = `<i class="fas fa-external-link-alt"></i> ${detail.link.isExternal ? 'Open URL' : 'Open file'}`;
      openBtn.onclick = () => {
        _closeNodePopover();
        opts.onNodeLinkClick(detail.link);
      };
      actEl.appendChild(openBtn);
    }

    pop.classList.add('is-open');
  }

  function _resolveNodeIdFromG(g) {
    const dataId = g.getAttribute('data-id') || '';
    if (dataId) return dataId;
    if (g.id) {
      const idMatch = g.id.match(/(?:^|-)flowchart-([A-Za-z_][A-Za-z0-9_.-]*)-\d+$/);
      if (idMatch) return idMatch[1];
      return g.id;
    }
    return '';
  }

  function attachNodeDetailsHandlers(containerEl, detailMap, labelDetailMap = null, opts = {}) {
    if (!containerEl) return 0;
    const svgEl = containerEl.tagName && containerEl.tagName.toLowerCase() === 'svg'
      ? containerEl
      : containerEl.querySelector('svg');
    if (!svgEl) return 0;

    const byId = detailMap && typeof detailMap === 'object' ? detailMap : {};
    const byLabel = labelDetailMap && typeof labelDetailMap === 'object' ? labelDetailMap : {};
    const vp = containerEl.closest('.epv-mmd-viewport, .hecos-mmlb-viewport, .hecos-mermaid-viewport');

    if (vp && !vp._hecosTooltipScrollBound) {
      vp._hecosTooltipScrollBound = true;
      vp.addEventListener('pointerdown', _hideTooltip);
      vp.addEventListener('wheel', _hideTooltip, { passive: true });
      vp.addEventListener('pointerleave', _hideTooltip);
    }

    let bound = 0;
    const nodes = svgEl.querySelectorAll('g.node, g.mindmap-node');
    nodes.forEach((g) => {
      if (g._hecosDetailBound) {
        bound++;
        return;
      }
      const nodeId = _resolveNodeIdFromG(g);
      const lblEl = g.querySelector('.nodeLabel, foreignObject, text');
      const rawTxt = lblEl ? (lblEl.textContent || '') : (g.textContent || '');
      const normTxt = rawTxt.replace(/\s+/g, ' ').trim().toLowerCase();

      let detail = (nodeId && byId[nodeId]) ? byId[nodeId] : null;
      if (!detail && normTxt && byLabel[normTxt]) {
        detail = byLabel[normTxt];
      }
      // Fallback: make every node in raw/custom Mermaid diagrams inspectable on click/hover
      if (!detail) {
        const cleanRaw = rawTxt.replace(/\s+/g, ' ').trim();
        if (!cleanRaw || cleanRaw.length < 3) return;
        detail = {
          kind: g.classList.contains('mindmap-node') ? 'node' : 'node',
          fullText: cleanRaw,
          lineNumber: null,
          link: g.getAttribute('data-hecos-href') ? { href: g.getAttribute('data-hecos-href'), isExternal: /^(?:https?:|mailto:|tel:)/i.test(g.getAttribute('data-hecos-href')) } : null,
          truncated: cleanRaw.endsWith('…') || cleanRaw.endsWith('...'),
          items: null,
        };
      }

      bound++;
      g._hecosDetailBound = true;
      g._hecosDetail = detail;
      g._hecosDetailOpts = opts;
      g.classList.add('hecos-mm-detail-node');
      if (detail.truncated) g.classList.add('hecos-mm-truncated-node');
      if (!g.getAttribute('tabindex')) g.setAttribute('tabindex', '0');

      // Remove native slow SVG <title> so our themed floating tooltip is crisp & instant
      const nativeTitle = g.querySelector('title');
      if (nativeTitle && !g._hecosLinkBound) nativeTitle.remove();
      else if (nativeTitle) nativeTitle.remove();

      g.addEventListener('pointerenter', (ev) => _showTooltip(detail, ev.clientX, ev.clientY));
      g.addEventListener('pointermove', (ev) => _positionTooltip(ev.clientX, ev.clientY));
      g.addEventListener('pointerleave', _hideTooltip);

      // Link nodes already handle click -> open URL (and Shift+Click -> popover inside attachNodeLinkHandlers)
      if (!g._hecosLinkBound) {
        g.addEventListener('click', (ev) => {
          if (vp && vp._hecosJustDraggedAt && (Date.now() - vp._hecosJustDraggedAt < 220)) {
            return;
          }
          ev.preventDefault();
          ev.stopPropagation();
          _openNodePopover(detail, opts);
        });
        g.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            ev.stopPropagation();
            _openNodePopover(detail, opts);
          }
        });
      }
    });

    return bound;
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
            themeCSS: themeCfg.themeCSS || '',
            flowchart: { htmlLabels, useMaxWidth: false, nodeSpacing: 36, rankSpacing: 48, padding: 14 },
            sequence: { useMaxWidth: false },
            gantt: { useMaxWidth: false },
            er: { useMaxWidth: false },
            class: { useMaxWidth: false },
            state: { useMaxWidth: false },
            journey: { useMaxWidth: false },
            mindmap: { useMaxWidth: false, padding: 16 },
            fontSize: 15,
            fontFamily: 'Inter, Segoe UI, sans-serif',
          });
          await window.mermaid.parse(code);
          const rendered = await window.mermaid.render(id, code);
          const svg = rendered && rendered.svg ? rendered.svg : '';
          if (!svg) throw new Error('Mermaid returned empty SVG.');
          if (!opts.noCache) _cacheSet(cacheKey, svg);
          resolve({ svg, theme: themeCfg.theme, healed: false });
        } catch (err) {
          // Non-destructive fallback: try auto-healing common LLM bracket typos without altering source file
          if (opts.allowHeal !== false) {
            const healedCode = healMermaidSyntax(code);
            if (healedCode && healedCode !== code) {
              try {
                const id2 = `hecos_mm_${++_renderSeq}_${Date.now().toString(36)}`;
                await window.mermaid.parse(healedCode);
                const rendered2 = await window.mermaid.render(id2, healedCode);
                const svg2 = rendered2 && rendered2.svg ? rendered2.svg : '';
                if (svg2) {
                  if (!opts.noCache) _cacheSet(cacheKey, svg2);
                  resolve({ svg: svg2, theme: themeCfg.theme, healed: true, healedCode });
                  return;
                }
              } catch (_) {}
            }
          }
          reject(err);
        }
      });
    });
  }

  function normalizeSvgElement(wrapEl) {
    const svgEl = wrapEl ? wrapEl.querySelector('svg') : null;
    if (!svgEl) return null;
    const dims = _extractSvgDimensions(svgEl);
    const w = Math.max(120, Math.ceil(dims.width));
    const h = Math.max(80, Math.ceil(dims.height));
    svgEl.removeAttribute('style');
    svgEl.setAttribute('width', String(w));
    svgEl.setAttribute('height', String(h));
    svgEl.style.width = `${w}px`;
    svgEl.style.height = `${h}px`;
    svgEl.style.maxWidth = 'none';
    svgEl.style.maxHeight = 'none';
    svgEl.style.display = 'block';
    svgEl.dataset.intrinsicW = String(w);
    svgEl.dataset.intrinsicH = String(h);
    return svgEl;
  }

  function _normalizeSvgElement(wrapEl) {
    return normalizeSvgElement(wrapEl);
  }

  function _getStageContentSize(stageEl) {
    const svgEl = stageEl ? stageEl.querySelector('svg') : null;
    if (svgEl) {
      const iw = parseFloat(svgEl.dataset.intrinsicW || '') || 0;
      const ih = parseFloat(svgEl.dataset.intrinsicH || '') || 0;
      if (iw > 0 && ih > 0) return { width: iw, height: ih };
      const dims = _extractSvgDimensions(svgEl);
      if (dims.width > 0 && dims.height > 0) return dims;
    }
    return {
      width: Math.max(200, stageEl ? stageEl.scrollWidth : 400),
      height: Math.max(120, stageEl ? stageEl.scrollHeight : 300),
    };
  }

  function createPanZoomController(viewportEl, stageEl, zoomLabelEl, opts = {}) {
    const MIN_SCALE = opts.minScale || 0.1;
    const MAX_SCALE = opts.maxScale || 8.0;
    const st = { scale: 1, tx: 20, ty: 20, pointerDown: false, dragging: false, downX: 0, downY: 0, startX: 0, startY: 0 };

    function _clampScale(v) {
      return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number(v.toFixed(3))));
    }

    function applyTransform(instant = false) {
      if (instant) {
        const prev = stageEl.style.transition;
        stageEl.style.transition = 'none';
        stageEl.style.transform = `translate(${Math.round(st.tx)}px, ${Math.round(st.ty)}px) scale(${st.scale})`;
        void stageEl.offsetWidth;
        stageEl.style.transition = prev;
      } else {
        stageEl.style.transform = `translate(${Math.round(st.tx)}px, ${Math.round(st.ty)}px) scale(${st.scale})`;
      }
      if (zoomLabelEl) zoomLabelEl.textContent = `${Math.round(st.scale * 100)}%`;
    }

    function zoomAt(nextScale, pivotX, pivotY) {
      const clamped = _clampScale(nextScale);
      const vpW = viewportEl.clientWidth || 600;
      const vpH = viewportEl.clientHeight || 400;
      const px = typeof pivotX === 'number' ? pivotX : vpW / 2;
      const py = typeof pivotY === 'number' ? pivotY : vpH / 2;
      const ratio = clamped / st.scale;
      st.tx = px - (px - st.tx) * ratio;
      st.ty = py - (py - st.ty) * ratio;
      st.scale = clamped;
      applyTransform(false);
    }

    function _getFirstNodeRelCenter(content) {
      try {
        const svgEl = stageEl.querySelector('svg');
        const firstNode = svgEl ? svgEl.querySelector('.node') : null;
        if (!svgEl || !firstNode || typeof firstNode.getBBox !== 'function') return null;
        const vb = (svgEl.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
        const vbX = (vb.length === 4 && Number.isFinite(vb[0])) ? vb[0] : 0;
        const vbY = (vb.length === 4 && Number.isFinite(vb[1])) ? vb[1] : 0;
        const ctm = firstNode.getCTM && svgEl.getCTM ? svgEl.getCTM().inverse().multiply(firstNode.getCTM()) : null;
        const bb = firstNode.getBBox();
        const cx = ctm ? (ctm.a * (bb.x + bb.width / 2) + ctm.c * (bb.y + bb.height / 2) + ctm.e) : (bb.x + bb.width / 2);
        const cy = ctm ? (ctm.b * (bb.x + bb.width / 2) + ctm.d * (bb.y + bb.height / 2) + ctm.f) : (bb.y + bb.height / 2);
        const relX = (cx - vbX) / Math.max(1, content.width);
        const relY = (cy - vbY) / Math.max(1, content.height);
        if (Number.isFinite(relX) && Number.isFinite(relY)) {
          return { x: cx - vbX, y: cy - vbY, relX, relY };
        }
      } catch (_) {}
      return null;
    }

    function _positionForScale(scale, preferStartNode, instant = true) {
      const vpW = viewportEl.clientWidth || 600;
      const vpH = viewportEl.clientHeight || 400;
      const content = _getStageContentSize(stageEl);
      const scaledW = content.width * scale;
      const scaledH = content.height * scale;
      const pad = 24;
      st.scale = _clampScale(scale);

      if (scaledW + pad * 2 <= vpW) {
        st.tx = (vpW - scaledW) / 2;
      } else {
        st.tx = pad;
      }

      if (scaledH + pad * 2 <= vpH) {
        st.ty = (vpH - scaledH) / 2;
      } else if (preferStartNode) {
        const first = _getFirstNodeRelCenter(content);
        if (first && first.relY > 0.28 && first.relY < 0.72) {
          // Left-to-Right tree: center viewport vertically on the Root node!
          st.ty = vpH / 2 - first.y * st.scale;
        } else {
          st.ty = pad;
        }
      } else {
        st.ty = Math.min(pad, (vpH - scaledH) / 2);
      }
      applyTransform(instant);
    }

    function fitAll() {
      const vpW = viewportEl.clientWidth || 0;
      const vpH = viewportEl.clientHeight || 0;
      if (vpW < 40 || vpH < 40) {
        _positionForScale(1, true, true);
        return;
      }
      const content = _getStageContentSize(stageEl);
      const pad = 28;
      const fitScale = Math.min((vpW - pad * 2) / content.width, (vpH - pad * 2) / content.height);
      const targetScale = _clampScale(Math.min(1.25, fitScale));
      _positionForScale(targetScale, false, true);
    }

    function fitReadable() {
      const vpW = viewportEl.clientWidth || 0;
      const vpH = viewportEl.clientHeight || 0;
      if (vpW < 40 || vpH < 40) {
        _positionForScale(1, true, true);
        return;
      }
      const content = _getStageContentSize(stageEl);
      const pad = 24;
      const availW = Math.max(120, vpW - pad * 2);
      const availH = Math.max(120, vpH - pad * 2);
      const fitScale = Math.min(availW / content.width, availH / content.height);

      // Entire diagram fits comfortably at readable size -> center cleanly
      if (fitScale >= 0.85) {
        const target = _clampScale(Math.min(1.25, fitScale));
        _positionForScale(target, false, true);
        return;
      }

      // Tall narrow diagram (e.g. vertical flowchart): scale up to readable width & anchor top
      if (content.width <= availW) {
        const target = _clampScale(Math.min(1.25, availW / content.width));
        _positionForScale(target, true, true);
        return;
      }

      // Wide or large diagram: open at crisp 100% native scale anchored on the Root/Start node
      const heightFit = availH / content.height;
      const readableScale = _clampScale(Math.max(1.0, Math.min(1.15, heightFit)));
      _positionForScale(readableScale, true, true);
    }

    function resetTo100() {
      _positionForScale(1.0, true, true);
    }

    viewportEl.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || ev.target.closest('button, a')) return;
      st.pointerDown = true;
      st.dragging = false;
      st.downX = ev.clientX;
      st.downY = ev.clientY;
      st.startX = ev.clientX - st.tx;
      st.startY = ev.clientY - st.ty;
    });

    viewportEl.addEventListener('pointermove', (ev) => {
      if (!st.pointerDown) return;
      if (!st.dragging) {
        if (Math.hypot(ev.clientX - st.downX, ev.clientY - st.downY) < 5) return;
        st.dragging = true;
        viewportEl.classList.add('is-dragging');
        stageEl.classList.add('is-dragging');
        try { viewportEl.setPointerCapture(ev.pointerId); } catch (_) {}
      }
      st.tx = ev.clientX - st.startX;
      st.ty = ev.clientY - st.startY;
      applyTransform(false);
    });

    function endDrag(ev) {
      if (!st.pointerDown) return;
      const wasDragging = st.dragging;
      st.pointerDown = false;
      st.dragging = false;
      if (wasDragging) {
        viewportEl._hecosJustDraggedAt = Date.now();
        viewportEl.classList.remove('is-dragging');
        stageEl.classList.remove('is-dragging');
        try { viewportEl.releasePointerCapture(ev.pointerId); } catch (_) {}
      }
    }

    viewportEl.addEventListener('pointerup', endDrag);
    viewportEl.addEventListener('pointercancel', endDrag);
    viewportEl.addEventListener('dblclick', (ev) => {
      if (ev.target && ev.target.closest && ev.target.closest('.hecos-mm-link-node')) return;
      resetTo100();
    });

    viewportEl.addEventListener('wheel', (ev) => {
      if (!opts.alwaysWheel && !ev.ctrlKey && !ev.metaKey) return;
      ev.preventDefault();
      if (opts.alwaysWheel && ev.shiftKey) {
        st.tx -= ev.deltaY;
        applyTransform();
        return;
      }
      const rect = viewportEl.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;
      const factor = ev.deltaY < 0 ? 1.16 : (1 / 1.16);
      zoomAt(st.scale * factor, mx, my);
    }, { passive: false });

    return {
      zoomIn: () => zoomAt(st.scale * 1.25),
      zoomOut: () => zoomAt(st.scale / 1.25),
      fitAll,
      fitReadable,
      resetView: resetTo100,
      resetTo100,
      getState: () => ({ ...st }),
    };
  }

  function _bindPanZoom(viewportEl, stageEl, zoomLabelEl, opts = {}) {
    return createPanZoomController(viewportEl, stageEl, zoomLabelEl, opts);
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
          <button type="button" class="hecos-mm-btn" id="hecos-mmlb-back" style="display:none;" title="Go back to previous document"><i class="fas fa-arrow-left"></i> Back</button>
          <span class="hecos-mermaid-badge"><i class="fas fa-project-diagram"></i> <span id="hecos-mmlb-kind">Mermaid Diagram</span></span>
        </div>
        <div class="hecos-mermaid-controls">
          <button type="button" class="hecos-mm-btn" id="hecos-mmlb-zout" title="Zoom out"><i class="fas fa-minus"></i></button>
          <button type="button" class="hecos-mm-btn hecos-mm-zoom-label" id="hecos-mmlb-zreset" title="Reset to crisp 100% (1:1)">100%</button>
          <button type="button" class="hecos-mm-btn" id="hecos-mmlb-zin" title="Zoom in (up to 800%)"><i class="fas fa-plus"></i></button>
          <button type="button" class="hecos-mm-btn" id="hecos-mmlb-fit" title="Fit entire diagram in screen"><i class="fas fa-compress-arrows-alt"></i> Fit</button>
          <button type="button" class="hecos-mm-btn" id="hecos-mmlb-copy" title="Copy Mermaid code"><i class="fas fa-copy"></i></button>
          <button type="button" class="hecos-mm-btn" id="hecos-mmlb-svg" title="Download SVG"><i class="fas fa-download"></i> SVG</button>
          <button type="button" class="hecos-mm-btn" id="hecos-mmlb-png" title="Download PNG"><i class="fas fa-image"></i> PNG</button>
          <button type="button" class="hecos-mm-btn" id="hecos-mmlb-close" title="Close Full View (Esc)"><i class="fas fa-times"></i></button>
        </div>
      </div>
      <div class="hecos-mmlb-subbar" id="hecos-mmlb-subbar" style="display:none;"></div>
      <div class="hecos-mmlb-viewport" id="hecos-mmlb-viewport">
        <div class="hecos-mmlb-stage" id="hecos-mmlb-stage"></div>
      </div>
      <div class="hecos-mmlb-status" id="hecos-mmlb-status" style="display:none;"></div>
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
      fileStem: 'hecos-diagram',
    };

    document.getElementById('hecos-mmlb-zout').onclick = () => panZoom.zoomOut();
    document.getElementById('hecos-mmlb-zreset').onclick = () => panZoom.resetTo100();
    document.getElementById('hecos-mmlb-zin').onclick = () => panZoom.zoomIn();
    document.getElementById('hecos-mmlb-fit').onclick = () => panZoom.fitAll();
    document.getElementById('hecos-mmlb-copy').onclick = (ev) => {
      if (_lightboxState.source) _copyText(_lightboxState.source, ev.currentTarget);
    };
    document.getElementById('hecos-mmlb-svg').onclick = () => exportSvg(stage.querySelector('svg'), _lightboxState.fileStem || 'hecos-diagram');
    document.getElementById('hecos-mmlb-png').onclick = () => exportPng(_lightboxState.source, stage.querySelector('svg'), _lightboxState.fileStem || 'hecos-diagram');
    document.getElementById('hecos-mmlb-close').onclick = () => lb.classList.remove('is-open');
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && lb.classList.contains('is-open')) {
        lb.classList.remove('is-open');
      }
    });
    return lb;
  }

  function _applyLightboxContent(source, svgHtml, kindLabel, opts = {}) {
    const lb = _ensureLightbox();
    _lightboxState.source = source || '';
    _lightboxState.fileStem = opts.fileStem || 'hecos-diagram';

    const kindEl = document.getElementById('hecos-mmlb-kind');
    if (kindEl) kindEl.textContent = kindLabel || 'Mermaid Diagram';

    const subbarEl = document.getElementById('hecos-mmlb-subbar');
    if (subbarEl) {
      if (opts.subbarHtml) {
        subbarEl.innerHTML = opts.subbarHtml;
        subbarEl.style.display = 'flex';
        if (typeof opts.onMountSubbar === 'function') {
          opts.onMountSubbar(subbarEl);
        }
      } else {
        subbarEl.innerHTML = '';
        subbarEl.style.display = 'none';
      }
    }

    const statusEl = document.getElementById('hecos-mmlb-status');
    if (statusEl) {
      if (opts.statusText) {
        statusEl.style.display = 'flex';
        statusEl.className = `hecos-mmlb-status is-${opts.statusKind || 'ok'}`;
        statusEl.innerHTML = opts.statusKind === 'warn'
          ? `<i class="fas fa-exclamation-triangle"></i> <span>${_escHtml(opts.statusText)}</span>`
          : `<i class="fas fa-check-circle"></i> <span>${_escHtml(opts.statusText)}</span>`;
      } else {
        statusEl.style.display = 'none';
        statusEl.textContent = '';
      }
    }

    const backBtn = document.getElementById('hecos-mmlb-back');
    if (backBtn) {
      if (opts.canGoBack && typeof opts.onGoBack === 'function') {
        backBtn.style.display = 'inline-flex';
        backBtn.onclick = () => opts.onGoBack();
      } else {
        backBtn.style.display = 'none';
        backBtn.onclick = null;
      }
    }

    if (svgHtml) {
      _lightboxState.stage.innerHTML = svgHtml;
      normalizeSvgElement(_lightboxState.stage);
      if ((opts.nodeLinks || opts.labelLinks) && typeof opts.onNodeLinkClick === 'function') {
        attachNodeLinkHandlers(_lightboxState.stage, opts.nodeLinks, opts.onNodeLinkClick, opts.labelLinks);
      }
      attachNodeDetailsHandlers(_lightboxState.stage, opts.nodeDetails, opts.labelDetails, {
        onNodeLinkClick: opts.onNodeLinkClick,
        onGoToLine: opts.onGoToLine,
      });
    } else {
      _lightboxState.stage.innerHTML = `<div class="hecos-mmlb-empty">${opts.emptyHtml || 'No diagram content to display.'}</div>`;
    }
    return lb;
  }

  function isFullscreenOpen() {
    const lb = document.getElementById('hecos-mermaid-lightbox');
    return Boolean(lb && lb.classList.contains('is-open'));
  }

  function closeFullscreen() {
    const lb = document.getElementById('hecos-mermaid-lightbox');
    if (lb) lb.classList.remove('is-open');
  }

  function openFullscreen(source, svgHtml, kindLabel, opts = {}) {
    const lb = _applyLightboxContent(source, svgHtml, kindLabel, opts);
    lb.classList.add('is-open');
    requestAnimationFrame(() => _lightboxState.panZoom.fitReadable());
  }

  function updateFullscreenIfOpen(source, svgHtml, kindLabel, opts = {}) {
    if (!isFullscreenOpen()) return false;
    _applyLightboxContent(source, svgHtml, kindLabel, opts);
    if (opts.reframe !== false) {
      requestAnimationFrame(() => _lightboxState.panZoom.fitReadable());
    }
    return true;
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
          <button type="button" class="hecos-mm-btn hecos-mm-zoom-label" data-mm-act="zreset" title="Reset to crisp 100% (Ctrl+Wheel to zoom, drag to pan)">100%</button>
          <button type="button" class="hecos-mm-btn" data-mm-act="zin" title="Zoom in (up to 800%)"><i class="fas fa-plus"></i></button>
          <button type="button" class="hecos-mm-btn" data-mm-act="fit" title="Fit entire diagram"><i class="fas fa-compress-arrows-alt"></i></button>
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
    card.querySelector('[data-mm-act="zreset"]').onclick = () => panZoom.resetTo100();
    card.querySelector('[data-mm-act="zin"]').onclick = () => panZoom.zoomIn();
    card.querySelector('[data-mm-act="fit"]').onclick = () => panZoom.fitAll();
    card.querySelector('[data-mm-act="copy"]').onclick = (e) => _copyText(card._hecosMermaidSource, e.currentTarget);
    card.querySelector('[data-mm-act="svg"]').onclick = () => exportSvg(svgWrap.querySelector('svg'), 'mermaid-diagram');
    card.querySelector('[data-mm-act="png"]').onclick = () => exportPng(card._hecosMermaidSource, svgWrap.querySelector('svg'), 'mermaid-diagram');
    card.querySelector('[data-mm-act="expand"]').onclick = () => openFullscreen(card._hecosMermaidSource, svgWrap.innerHTML, kindLabel);

    function _sizeCardViewport(svgEl) {
      if (!svgEl || !vp) return;
      const ih = parseFloat(svgEl.dataset.intrinsicH || '') || 320;
      const targetH = Math.max(220, Math.min(520, Math.ceil(ih + 56)));
      vp.style.height = `${targetH}px`;
      requestAnimationFrame(() => panZoom.fitReadable());
    }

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
        const svgEl = _normalizeSvgElement(svgWrap);
        _sizeCardViewport(svgEl);
        statusEl.className = 'hecos-mermaid-status';
        statusEl.textContent = '';
        if (svgEl) {
          attachNodeDetailsHandlers(svgWrap, null, null, {});
        }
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
        const svgEl = _normalizeSvgElement(svgWrap);
        _sizeCardViewport(svgEl);
        statusEl.className = 'hecos-mermaid-status';
        statusEl.textContent = '';
        if (svgEl) {
          attachNodeDetailsHandlers(svgWrap, null, null, {});
        }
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
    healMermaidSyntax,
    extractRawMermaidDocument,
    extractDiagramsFromMarkdown,
    extractExplicitNodeLinks,
    buildMarkdownStructureDiagram,
    attachNodeLinkHandlers,
    attachNodeDetailsHandlers,
    normalizeSvgElement,
    createPanZoomController,
    renderSvg,
    createInteractiveCard,
    renderInContainer,
    openFullscreen,
    updateFullscreenIfOpen,
    isFullscreenOpen,
    closeFullscreen,
    exportSvg,
    exportPng,
    observeThemeChanges,
  };
})();
