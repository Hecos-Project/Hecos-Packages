/**
 * flows_canvas_shim.js
 * ====================
 * Drop-in replacement for the old flows_canvas.js (LiteGraph-based).
 *
 * Exposes the SAME global function API that flows_api.js, flows_editor.js
 * and flows_logs.js already call — but internally delegates to the
 * ReactFlow bridge (window.HecosFlowsBridge) that is mounted by the
 * React bundle.
 *
 * Function parity with old flows_canvas.js:
 *   initCanvas()                 → no-op (React self-initialises)
 *   renderCanvasFromFlow(flow)   → bridge.renderCanvasFromFlow
 *   syncCanvasToYaml()           → bridge.exportFlowFromCanvas → js-yaml dump
 *   setNodeState(id, state)      → bridge.setNodeState
 *   setNodeAudioState(id, state) → bridge.setNodeAudioState
 *   resetNodeStates()            → bridge.resetNodeStates
 *   deleteSelectedNodes()        → bridge.deleteSelectedNodes
 *   resizeCanvas()               → no-op (React handles resize)
 */

// ── Wait for bridge to be ready (with visible diagnostic fallback) ────────────
let _bridgeMissingBannerShown = false;

function _showMissingBridgeFallback() {
  if (_bridgeMissingBannerShown) return;
  const root = document.getElementById('rf-canvas-root');
  if (!root || root.children.length > 0) return;
  _bridgeMissingBannerShown = true;
  root.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:center;height:100%;padding:24px;color:var(--flows-text,#e2e8f0);">
      <div style="max-width:520px;border:1px solid rgba(245,158,11,0.5);background:rgba(245,158,11,0.08);border-radius:12px;padding:18px 20px;line-height:1.5;font-size:13px;">
        <div style="font-weight:700;font-size:15px;color:#fbbf24;margin-bottom:8px;">
          <i class="fas fa-triangle-exclamation"></i> Flows Canvas Bundle Not Loaded
        </div>
        <div style="opacity:0.9;margin-bottom:10px;">
          The visual node renderer (<code>flows_canvas.bundle.js</code> / ReactFlow) did not initialize.
          You can still edit, validate, and run your Flows from the <strong>YAML</strong> tab.
        </div>
        <div id="flows-health-inline" style="font-family:monospace;font-size:11.5px;opacity:0.85;margin-bottom:12px;"></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="tb-btn" onclick="document.querySelector('.tab-btn[data-tab=yaml]')?.click()">
            <i class="fas fa-code"></i> Open YAML Tab
          </button>
          <button type="button" class="tb-btn" onclick="window.flowsCheckHealth()">
            <i class="fas fa-stethoscope"></i> Check Diagnostics
          </button>
        </div>
      </div>
    </div>`;
  window.flowsCheckHealth();
}

window.flowsCheckHealth = async function() {
  const el = document.getElementById('flows-health-inline');
  try {
    const res = await fetch('/api/flows/health', { cache: 'no-store' });
    const data = await res.json();
    const d = data.diagnostics || {};
    console.info('[FlowsShim] Diagnostics:', data);
    if (el) {
      const depsTxt = Object.entries(d.dependencies || {}).map(([k, v]) => `${k}:${v ? 'OK' : 'MISSING'}`).join(', ');
      el.textContent = `bundle_js=${d.bundle_js_exists ? d.bundle_js_bytes + 'B' : 'MISSING'} | bundle_css=${d.bundle_css_exists ? d.bundle_css_bytes + 'B' : 'MISSING'} | actions=${d.actions_count ?? '?'} | ${depsTxt}`;
    }
  } catch (err) {
    console.warn('[FlowsShim] /api/flows/health check failed:', err);
    if (el) el.textContent = 'Health endpoint unreachable: ' + err.message;
  }
};

function _withBridge(fn) {
  if (window.HecosFlowsBridge?._api) {
    fn(window.HecosFlowsBridge);
  } else {
    // Retry up to 4 s, React bundle may still be loading
    let tries = 0;
    const iv = setInterval(() => {
      if (window.HecosFlowsBridge?._api) {
        clearInterval(iv);
        fn(window.HecosFlowsBridge);
      } else if (++tries > 40) {
        clearInterval(iv);
        console.warn('[FlowsShim] ReactFlow bridge not ready after 4s — showing fallback diagnostics.');
        _showMissingBridgeFallback();
      }
    }, 100);
  }
}

// Run a passive startup check so empty canvas also reports missing bundle clearly
document.addEventListener('DOMContentLoaded', () => {
  setTimeout(() => {
    if (!window.HecosFlowsBridge?._api) {
      console.warn('[FlowsShim] window.HecosFlowsBridge._api missing on startup.');
      _showMissingBridgeFallback();
    } else {
      console.debug('[FlowsShim] ReactFlow bridge initialized OK.');
    }
  }, 2500);
});

// ── No-op stubs for functions that LiteGraph had but React handles internally ─
function initCanvas() {}
function resizeCanvas() {}

// ── Main API ──────────────────────────────────────────────────────────────────

function _normalizeBranchName(branch) {
  if (!branch) return branch;
  const b = String(branch).trim();
  if (b === 'else' || b === 'else_branch' || b === 'false') return 'false_branch';
  if (b === 'true') return 'true_branch';
  return branch;
}

function _normalizeFlowBranches(flowObj) {
  if (!flowObj || !Array.isArray(flowObj.pipeline)) return flowObj;
  const pipeline = flowObj.pipeline.map(step => {
    if (!step || !Array.isArray(step.depends_on)) return step;
    let changed = false;
    const depends_on = step.depends_on.map(dep => {
      if (dep && typeof dep === 'object' && dep.node && dep.branch) {
        const norm = _normalizeBranchName(dep.branch);
        if (norm !== dep.branch) {
          changed = true;
          return { ...dep, branch: norm };
        }
      }
      return dep;
    });
    return changed ? { ...step, depends_on } : step;
  });
  return { ...flowObj, pipeline };
}

function renderCanvasFromFlow(flowObj) {
  const normalized = _normalizeFlowBranches(flowObj);
  _withBridge(b => b.renderCanvasFromFlow(normalized));
  // Also render timeline (unchanged)
  if (typeof renderTimeline === 'function') renderTimeline(normalized);
}

function syncCanvasToYaml() {
  _withBridge(b => {
    const flowObj = _normalizeFlowBranches(b.exportFlowFromCanvas());
    if (!flowObj || !cmEditor || typeof jsyaml === 'undefined') return;

    // Preserve existing top-level YAML keys (name, id, trigger, variables, etc.)
    let existing = {};
    try { existing = jsyaml.load(cmEditor.getValue()) || {}; } catch(e) {}

    const merged = { ...existing, ...flowObj };

    // Ensure required top-level fields are never missing
    if (!merged.id && typeof currentFlowId !== 'undefined' && currentFlowId) merged.id = currentFlowId;
    if (!merged.name) merged.name = (typeof currentFlowId !== 'undefined' && currentFlowId) ? currentFlowId.replace(/_/g, ' ') : 'New Flow';
    if (!merged.trigger) merged.trigger = { type: 'manual' };

    const newYaml = jsyaml.dump(merged, { indent: 2, lineWidth: -1 });
    const scrollInfo = cmEditor.getScrollInfo();
    cmEditor.setValue(newYaml);
    cmEditor.scrollTo(scrollInfo.left, scrollInfo.top);
  });
}

window.setNodeState = function(stepId, state) {
  _withBridge(b => b.setNodeState(stepId, state));
};

window.setNodeAudioState = function(stepId, isPlaying) {
  _withBridge(b => {
    if (typeof b.setNodeAudioState === 'function') b.setNodeAudioState(stepId, isPlaying);
  });
};

window.resetNodeStates = function() {
  _withBridge(b => b.resetNodeStates());
};

window.deleteSelectedNodes = function() {
  _withBridge(b => b.deleteSelectedNodes());
};

// ── Wire YAML editor → canvas sync ───────────────────────────────────────────
// Called once the React bundle is ready; wires up onGraphChange
// so that canvas changes automatically update the YAML CodeMirror editor.
function _initBridgeSync() {
  if (!window.HecosFlowsBridge) return;
  window.HecosFlowsBridge.onGraphChange = (flowObj) => {
    if (!cmEditor || typeof jsyaml === 'undefined') return;
    let existing = {};
    try { existing = jsyaml.load(cmEditor.getValue()) || {}; } catch(e) {}
    const merged = { ...existing, ..._normalizeFlowBranches(flowObj) };

    // Guarantee required fields are never stripped
    if (!merged.id && typeof currentFlowId !== 'undefined' && currentFlowId) merged.id = currentFlowId;
    if (!merged.name) merged.name = (typeof currentFlowId !== 'undefined' && currentFlowId) ? currentFlowId.replace(/_/g, ' ') : 'New Flow';
    if (!merged.trigger) merged.trigger = { type: 'manual' };

    const newYaml = jsyaml.dump(merged, { indent: 2, lineWidth: -1 });
    const scrollInfo = cmEditor.getScrollInfo();
    cmEditor.setValue(newYaml);
    cmEditor.scrollTo(scrollInfo.left, scrollInfo.top);
    if (typeof validateYaml === 'function') validateYaml(newYaml);
  };
}

// Try immediately and on DOMContentLoaded
document.addEventListener('DOMContentLoaded', () => {
  // Give the React bundle a moment to mount
  setTimeout(_initBridgeSync, 500);
});

// ── Timeline ─────────────────────────────────────────────────────
// Shared state
let _tlRunStartTs    = null;
let _tlDurationTimer = null;
let _tlFlowName      = '';

/** Build a single node-card HTML string */
function _tlNodeCard(step, index, total) {
  const action = step.action || '';
  const method = action.split('__').slice(1).join('__') || action;
  const isLast = index === total - 1;

  let cat = 'action', icon = 'fa-bolt';
  if      (action.startsWith('TRIGGER__'))                          { cat='trigger'; icon='fa-clock'; }
  else if (action.startsWith('LOGIC__if'))                          { cat='logic';   icon='fa-code-branch'; }
  else if (action.startsWith('LOGIC__loop'))                        { cat='logic';   icon='fa-redo'; }
  else if (action.startsWith('LOGIC__delay'))                       { cat='logic';   icon='fa-hourglass-half'; }
  else if (action.startsWith('LOGIC__'))                            { cat='logic';   icon='fa-code-branch'; }
  else if (action.startsWith('AUDIO__')||action.startsWith('TTS__')||action.startsWith('ALARM__')) { cat='audio'; icon='fa-volume-up'; }
  else if (action.startsWith('HTTP__'))                             { cat='http';    icon='fa-globe'; }
  else if (action.startsWith('VAR__')||action.startsWith('LOGIC__set_var')) { cat='var'; icon='fa-database'; }
  else if (action.startsWith('USER__'))                             { cat='action';  icon='fa-user'; }
  else if (action.startsWith('AI__'))                               { cat='ai';      icon='fa-magic'; }

  const params = Object.entries(step.params || {}).slice(0,3)
    .map(([k,v]) => { 
      const val = typeof v === 'string' ? v : (JSON.stringify(v) || 'undefined'); 
      return `${k}: ${val.length > 18 ? val.slice(0,18)+'...' : val}`; 
    })
    .join('<br>');

  const outputLine = step.output_as ? `&rarr; ${step.output_as}` : '';
  const noteLine   = step.note      ? `&#x1F4DD; ${step.note}`   : '';
  const connector  = isLast ? '' : `<div class="tl-connector"><i class="fas fa-chevron-right"></i></div>`;

  return `<div class="tl-node-card" data-cat="${cat}" data-step-id="${step.id}" onclick="tlOpenNodeEditor('${step.id}')" title="${action}">
  <div class="tl-card-top">
    <div class="tl-card-icon"><i class="fas ${icon}"></i></div>
    <div class="tl-card-meta">
      <span class="tl-card-num">#${index+1}</span>
      <span class="tl-card-action">${method}</span>
      <span class="tl-card-id">${step.id}</span>
    </div>
  </div>
  ${params     ? `<div class="tl-card-params">${params}</div>` : ''}
  ${outputLine ? `<div class="tl-card-output">${outputLine}</div>` : ''}
  ${noteLine   ? `<div class="tl-card-note">${noteLine}</div>` : ''}
  <div class="tl-card-timing" id="tl-timing-${step.id}"></div>
</div>${connector}`;
}

/** Render both timelines (tab + canvas overlay) */
window.renderTimeline = function(flow) {
  const empty       = document.getElementById('timeline-empty');
  const stepsTab    = document.getElementById('timeline-steps');
  const stepsCanvas = document.getElementById('canvas-timeline-steps');
  const trackWrap   = document.getElementById('tl-tab-track-wrap');

  _tlFlowName = flow?.name || '';
  if (typeof _tlUpdateHeaders === 'function') _tlUpdateHeaders({ name: _tlFlowName, steps: flow?.pipeline?.length||0, status:'idle' });

  if (!flow || !flow.pipeline?.length) {
    if (empty)     empty.style.display = 'flex';
    if (trackWrap) trackWrap.style.display = 'none';
    if (stepsCanvas) stepsCanvas.innerHTML = '';
    if (stepsTab)    stepsTab.innerHTML = '';
    _tlBuildRuler(0);
    return;
  }

  if (empty)     empty.style.display = 'none';
  if (trackWrap) trackWrap.style.display = 'flex';

  const total = flow.pipeline.length;
  const html  = flow.pipeline.map((s,i) => _tlNodeCard(s, i, total)).join('');
  if (stepsTab)    stepsTab.innerHTML    = html;
  if (stepsCanvas) stepsCanvas.innerHTML = html;
  _tlBuildRuler(total);
};

/** Draw ruler ticks on both rulers */
function _tlBuildRuler(stepCount) {
  ['ttl-ruler','ctl-ruler'].forEach(id => {
    const ruler = document.getElementById(id);
    if (!ruler) return;
    ruler.querySelectorAll('.tl-ruler-tick').forEach(t => t.remove());
    if (stepCount <= 0) return;
    const ticks = Math.min(stepCount * 2, 40);
    for (let i=0; i<=ticks; i++) {
      const major = i % 4 === 0;
      const tick  = document.createElement('div');
      tick.className = `tl-ruler-tick tl-ruler-tick-${major?'major':'minor'}`;
      tick.style.left = `${(i/ticks)*100}%`;
      const line = document.createElement('div'); line.className='tl-ruler-line'; tick.appendChild(line);
      if (major) {
        const lbl = document.createElement('span'); lbl.className='tl-ruler-label';
        lbl.textContent = `${(i*0.5).toFixed(1)}s`; tick.appendChild(lbl);
      }
      ruler.appendChild(tick);
    }
  });
}

function _tlSetPlayhead(fraction) {
  ['ttl-playhead','ctl-playhead'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.left = `${Math.min(1,fraction)*100}%`;
  });
}

/** Open node editor from a timeline card click */
window.tlOpenNodeEditor = function(stepId) {
  if (typeof window._hcEditNode === 'function') { window._hcEditNode(stepId); return; }
  window.dispatchEvent(new CustomEvent('hecos-timeline-select-node', { detail: { id: stepId } }));
};

/** Update header info bars (both timelines) */
window._tlUpdateHeaders = function({ name, steps, status, currentStep, duration }) {
  const sets = [
    { name:'ttl-flow-name', count:'ttl-step-count', dur:'ttl-duration', stat:'ttl-status', cur:'ttl-current-step' },
    { name:'ctl-flow-name', count:'ctl-step-count', dur:'ctl-duration', stat:'ctl-status', cur:null },
  ];
  sets.forEach(s => {
    const n  = document.getElementById(s.name);
    const c  = document.getElementById(s.count);
    const d  = document.getElementById(s.dur);
    const st = document.getElementById(s.stat);
    const cu = s.cur ? document.getElementById(s.cur) : null;
    if (n  && name      !==undefined) n.textContent  = name||'—';
    if (c  && steps     !==undefined) c.textContent  = steps;
    if (d  && duration  !==undefined) d.textContent  = duration;
    if (cu && currentStep!==undefined) cu.innerHTML = currentStep ? `<i class="fas fa-bolt" style="color:var(--flows-accent);"></i> ${currentStep}` : '';
    if (st && status    !==undefined) {
      const m = { idle:{i:'fa-circle',c:'var(--flows-muted)',l:'idle'}, running:{i:'fa-spinner fa-spin',c:'var(--flows-accent)',l:'running'}, done:{i:'fa-check-circle',c:'var(--flows-success)',l:'done'}, error:{i:'fa-times-circle',c:'var(--flows-danger)',l:'error'} };
      const v = m[status]||m.idle;
      st.innerHTML = `<i class="fas ${v.i}" style="color:${v.c}"></i> ${v.l}`;
    }
  });
};

function _tlMovePlayheadToCard(stepId) {
  const cont = document.getElementById('canvas-timeline-steps') || document.getElementById('timeline-steps');
  if (!cont) return;
  const cards = Array.from(cont.querySelectorAll('.tl-node-card'));
  if (!cards.length) return;
  const idx = cards.findIndex(c => c.dataset.stepId === stepId);
  if (idx === -1) return;
  const frac = cards.length === 1 ? 0.5 : (idx / (cards.length - 1));
  _tlSetPlayhead(frac);
}

/** Highlight a node in both timelines, sync playhead to it, and scroll to center */
window.setTimelineNodeState = function(stepId, state) {
  ['timeline-steps','canvas-timeline-steps'].forEach(cid => {
    const cont = document.getElementById(cid);
    if (!cont) return;
    const card = cont.querySelector(`.tl-node-card[data-step-id="${stepId}"]`);
    if (!card) return;
    card.classList.remove('running','done','error');
    if (state) card.classList.add(state);
    if (state==='running') card.scrollIntoView({ behavior:'smooth', block:'nearest', inline:'center' });
  });

  if (state === 'running' || state === 'error') {
    _tlMovePlayheadToCard(stepId);
  }

  if (state==='running') {
    const start = Date.now();
    const ticker = setInterval(() => {
      const ms = Date.now()-start;
      document.querySelectorAll(`#tl-timing-${stepId}`).forEach(el => {
        el.textContent = `${(ms/1000).toFixed(2)}s`;
        el.className='tl-card-timing active';
      });
      if (!document.querySelector(`.tl-node-card[data-step-id="${stepId}"].running`)) clearInterval(ticker);
    }, 80);
  } else if (state==='done'||state==='error') {
    document.querySelectorAll(`#tl-timing-${stepId}`).forEach(el => { el.className='tl-card-timing'; });
  }
};

/** Reset all cards to neutral */
window.resetTimelineNodeStates = function() {
  document.querySelectorAll('.tl-node-card').forEach(c => c.classList.remove('running','done','error'));
  document.querySelectorAll('.tl-card-timing').forEach(el => { el.textContent=''; el.className='tl-card-timing'; });
  _tlSetPlayhead(0);
  if (typeof _tlUpdateHeaders === 'function') _tlUpdateHeaders({ status:'idle', currentStep:'', duration:'0.0s' });
  if (_tlDurationTimer) { clearInterval(_tlDurationTimer); _tlDurationTimer=null; }
  _tlRunStartTs=null;
};

/** Start live stopwatch (playhead now follows the REAL active node, NOT a fake timer!) */
window.startTimelineRun = function(flowName, stepCount) {
  _tlRunStartTs=Date.now();
  _tlSetPlayhead(0);
  if (typeof _tlUpdateHeaders === 'function') _tlUpdateHeaders({ name:flowName||_tlFlowName, steps:stepCount, status:'running', currentStep:'', duration:'0.0s' });
  if (_tlDurationTimer) clearInterval(_tlDurationTimer);
  _tlDurationTimer=setInterval(() => {
    const ms=Date.now()-_tlRunStartTs;
    if (typeof _tlUpdateHeaders === 'function') _tlUpdateHeaders({ duration:`${(ms/1000).toFixed(1)}s` });
  }, 100);
};

/** Finish run */
window.finishTimelineRun = function(status) {
  if (_tlDurationTimer) { clearInterval(_tlDurationTimer); _tlDurationTimer=null; }
  const ms=_tlRunStartTs?Date.now()-_tlRunStartTs:0;
  if (typeof _tlUpdateHeaders === 'function') _tlUpdateHeaders({ status, currentStep:'', duration:ms>0?`${(ms/1000).toFixed(2)}s`:'—' });
  // Advance playhead to 100% ONLY when the flow genuinely finished OK; keep on active/error node otherwise!
  if (status === 'done') _tlSetPlayhead(1);
};
