// ── Flows Mermaid Diagram Exporter (reuses HecosMermaid v11 offline) ────────
(function () {
  'use strict';

  function _cleanId(raw) {
    return 'N_' + String(raw || 'node').replace(/[^a-zA-Z0-9_]/g, '_');
  }

  function _cleanLabel(raw) {
    return String(raw || '')
      .replace(/["`\[\]{}()<>|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 42);
  }

  function _branchText(branch) {
    if (!branch) return '';
    const b = String(branch).trim().toLowerCase();
    if (b === 'true_branch' || b === 'true') return 'TRUE';
    if (b === 'false_branch' || b === 'false' || b === 'else' || b === 'else_branch') return 'FALSE';
    if (b === 'branch_0') return 'IF';
    if (b.startsWith('branch_')) return 'ELIF ' + b.slice(7);
    return b.replace('_branch', '').toUpperCase();
  }

  function _isDecisionAction(action) {
    const a = String(action || '');
    return [
      'LOGIC__if_else',
      'LOGIC__and_gate',
      'LOGIC__or_gate',
      'LOGIC__switch',
      'LOGIC__time_window',
      'LOGIC__debounce',
      'LOGIC__wait_until',
    ].includes(a);
  }

  function _nodeShape(id, label, action) {
    if (action === 'CONTROL__start' || String(action || '').startsWith('TRIGGER__')) {
      return `${id}(["${label}"])`;
    }
    if (_isDecisionAction(action)) {
      return `${id}{"${label}"}`;
    }
    return `${id}["${label}"]`;
  }

  window.flowsBuildMermaidCode = function (flow, opts) {
    const options = opts || {};
    const mode = options.mode === 'active' ? 'active' : 'full';
    const states = options.states || {};
    const pipeline = Array.isArray(flow?.pipeline) ? flow.pipeline : [];
    if (!pipeline.length) return 'flowchart LR\n  EMPTY["No nodes in flow"]';

    const lines = ['flowchart LR'];
    lines.push('  classDef st_done fill:#064e3b,stroke:#22c55e,stroke-width:2px,color:#ecfdf5;');
    lines.push('  classDef st_run fill:#0c4a6e,stroke:#38bdf8,stroke-width:2.5px,color:#e0f2fe;');
    lines.push('  classDef st_err fill:#7f1d1d,stroke:#ef4444,stroke-width:2.5px,color:#fee2e2;');
    lines.push('  classDef st_skip fill:#111827,stroke:#475569,stroke-dasharray:4 4,color:#64748b;');
    lines.push('  classDef st_idle fill:#0f172a,stroke:#38bdf8,stroke-width:1.4px,color:#e2e8f0;');

    const stepIds = new Set(pipeline.map(s => s.id));
    for (const s of pipeline) {
      const nid = _cleanId(s.id);
      const act = String(s.action || '');
      const method = act.includes('__') ? act.split('__')[1] : act;
      const lbl = _cleanLabel(`${s.id} - ${method}`);
      lines.push(`  ${_nodeShape(nid, lbl, act)}`);
    }

    const activeEdges = [];
    const skippedEdges = [];
    let edgeIdx = 0;

    for (const s of pipeline) {
      const tgtId = _cleanId(s.id);
      const tgtSt = states[s.id] || 'idle';
      const deps = Array.isArray(s.depends_on) ? s.depends_on : [];
      for (const dep of deps) {
        const srcRaw = typeof dep === 'string' ? dep : dep?.node;
        if (!srcRaw || !stepIds.has(srcRaw)) continue;
        const srcId = _cleanId(srcRaw);
        const srcSt = states[srcRaw] || 'idle';
        const br = typeof dep === 'object' ? _branchText(dep.branch) : '';

        const isActiveEdge = (mode === 'active') &&
          ['done', 'running', 'error'].includes(srcSt) &&
          ['done', 'running', 'error'].includes(tgtSt);
        const isSkippedEdge = (mode === 'active') && !isActiveEdge;

        if (isSkippedEdge) {
          lines.push(br ? `  ${srcId} -. "${br}" .-> ${tgtId}` : `  ${srcId} -.-> ${tgtId}`);
          skippedEdges.push(edgeIdx);
        } else {
          lines.push(br ? `  ${srcId} -- "${br}" --> ${tgtId}` : `  ${srcId} --> ${tgtId}`);
          if (isActiveEdge) activeEdges.push(edgeIdx);
        }
        edgeIdx++;
      }
    }

    for (const s of pipeline) {
      const nid = _cleanId(s.id);
      const st = states[s.id] || 'idle';
      if (mode === 'active') {
        if (st === 'done') lines.push(`  class ${nid} st_done;`);
        else if (st === 'running') lines.push(`  class ${nid} st_run;`);
        else if (st === 'error') lines.push(`  class ${nid} st_err;`);
        else lines.push(`  class ${nid} st_skip;`);
      } else {
        lines.push(`  class ${nid} st_idle;`);
      }
    }

    if (activeEdges.length) {
      lines.push(`  linkStyle ${activeEdges.join(',')} stroke:#22c55e,stroke-width:3px;`);
    }
    if (skippedEdges.length) {
      lines.push(`  linkStyle ${skippedEdges.join(',')} stroke:#475569,stroke-width:1.2px,stroke-dasharray:4 4;`);
    }

    return lines.join('\n');
  };

  function _downloadTextFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function _ensureDiagramModal() {
    let bg = document.getElementById('modal-flows-diagram');
    if (bg) return bg;
    bg = document.createElement('div');
    bg.id = 'modal-flows-diagram';
    bg.className = 'modal-bg';
    bg.style.zIndex = '10020';
    bg.innerHTML = `
      <div class="modal-content" style="max-width:92vw;width:1080px;height:82vh;display:flex;flex-direction:column;gap:10px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <h2 style="margin:0;display:flex;align-items:center;gap:8px;font-size:1rem;">
            <i class="fas fa-diagram-project" style="color:var(--flows-accent,#38bdf8);"></i>
            <span id="flw-diag-title">Flow Diagram</span>
          </h2>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            <button type="button" class="tb-btn" id="flw-diag-mode-full" onclick="window.flowsOpenDiagramModal('full')">
              <i class="fas fa-sitemap"></i> Full Graph
            </button>
            <button type="button" class="tb-btn" id="flw-diag-mode-active" onclick="window.flowsOpenDiagramModal('active')">
              <i class="fas fa-route"></i> Executed Path
            </button>
            <button type="button" class="tb-btn" id="flw-diag-dl-mmd">
              <i class="fas fa-file-code"></i> Export .mmd
            </button>
            <button type="button" class="tb-btn" title="Close (Esc)" onclick="document.getElementById('modal-flows-diagram').classList.remove('open')">
              <i class="fas fa-times"></i> Close
            </button>
          </div>
        </div>
        <div id="flw-diag-host" style="flex:1;min-height:0;overflow:auto;border:1px solid var(--flows-border,rgba(56,189,248,0.22));border-radius:10px;padding:12px;background:rgba(5,9,18,0.92);"></div>
      </div>`;
    bg.addEventListener('click', (e) => {
      if (e.target === bg) bg.classList.remove('open');
    });
    document.body.appendChild(bg);
    return bg;
  }

  window.flowsOpenDiagramModal = async function (mode) {
    const flow = (typeof currentFlowData !== 'undefined' && currentFlowData) ? currentFlowData : null;
    if (!flow || !Array.isArray(flow.pipeline) || !flow.pipeline.length) {
      if (typeof toast === 'function') toast('info', 'Select or create a flow first.');
      return;
    }
    const effMode = mode === 'active' ? 'active' : 'full';
    const states = (typeof window._tlStepStates === 'object' && window._tlStepStates) ? window._tlStepStates : {};
    const mmdCode = window.flowsBuildMermaidCode(flow, { mode: effMode, states });

    const modal = _ensureDiagramModal();
    const titleEl = document.getElementById('flw-diag-title');
    const host = document.getElementById('flw-diag-host');
    const btnFull = document.getElementById('flw-diag-mode-full');
    const btnAct = document.getElementById('flw-diag-mode-active');
    const dlMmd = document.getElementById('flw-diag-dl-mmd');

    const slug = String(flow.id || 'flow').replace(/[^a-z0-9_-]/gi, '_');
    const suffix = effMode === 'active' ? '_executed_path' : '_full_graph';

    if (titleEl) {
      titleEl.textContent = `${flow.name || flow.id} — ${effMode === 'active' ? 'Executed Active Path' : 'Full Branch Graph'}`;
    }
    if (btnFull) btnFull.style.borderColor = effMode === 'full' ? '#38bdf8' : '';
    if (btnAct) btnAct.style.borderColor = effMode === 'active' ? '#22c55e' : '';
    if (dlMmd) {
      dlMmd.onclick = () => _downloadTextFile(`${slug}${suffix}.mmd`, mmdCode, 'text/plain;charset=utf-8');
    }

    host.innerHTML = '<div style="padding:18px;color:var(--flows-muted,#94a3b8);font-size:12.5px;"><i class="fas fa-spinner fa-spin"></i> Rendering Mermaid diagram…</div>';
    modal.classList.add('open');

    try {
      if (window.HecosMermaid && typeof window.HecosMermaid.createInteractiveCard === 'function') {
        const ready = await window.HecosMermaid.ensureAssets();
        if (ready) {
          host.innerHTML = '';
          const card = window.HecosMermaid.createInteractiveCard(mmdCode, {
            title: `${slug}${suffix}`,
          });
          host.appendChild(card);
          if (typeof card._hecosRenderNow === 'function') {
            await card._hecosRenderNow(mmdCode);
          }
          return;
        }
      }
    } catch (err) {
      console.warn('[Flows.Diagram] Mermaid render error:', err);
    }

    // Graceful fallback if Mermaid package is disabled
    host.innerHTML = `
      <div style="margin-bottom:8px;font-size:12px;color:#fbbf24;">
        <i class="fas fa-info-circle"></i> Mermaid visual renderer unavailable — showing raw diagram source (use <strong>Export .mmd</strong>).
      </div>
      <pre style="margin:0;padding:12px;border-radius:8px;background:rgba(0,0,0,0.45);color:#cbd5e1;font-family:'JetBrains Mono',monospace;font-size:12px;overflow:auto;white-space:pre;">${mmdCode.replace(/&/g,'&amp;').replace(/</g,'&lt;')}</pre>`;
  };
})();
