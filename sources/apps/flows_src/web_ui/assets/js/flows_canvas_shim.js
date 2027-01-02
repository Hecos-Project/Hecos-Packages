/**
 * flows_canvas_shim.js
 * ====================
 * Drop-in replacement for the old flows_canvas.js (LiteGraph-based).
 * Delegates global Flows canvas calls to window.HecosFlowsBridge (ReactFlow).
 * Timeline logic now lives in flows_timeline.js & flows_timeline_arrows.js.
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
      const ts = new Date().toLocaleTimeString();
      el.textContent = `[${ts}] bundle_js=${d.bundle_js_exists ? d.bundle_js_bytes + 'B' : 'MISSING'} | bundle_css=${d.bundle_css_exists ? d.bundle_css_bytes + 'B' : 'MISSING'} | actions=${d.actions_count ?? '?'} | ${depsTxt}`;
    }
    if (typeof window.toast === 'function') {
      window.toast(data.ok ? 'info' : 'error', `Diagnostics refreshed — open Browser Console (F12) for runtime errors.`);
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

// ── No-op stubs for LiteGraph parity ──────────────────────────────────────────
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

let _suppressDirtyUntil = 0;

function renderCanvasFromFlow(flowObj) {
  _suppressDirtyUntil = Date.now() + 350;
  if (typeof window.setFlowDirty === 'function') window.setFlowDirty(false);
  const normalized = _normalizeFlowBranches(flowObj);
  _lastTlSignature = _timelineSignature(normalized);
  _withBridge(b => b.renderCanvasFromFlow(normalized));
  if (typeof renderTimeline === 'function') renderTimeline(normalized);
}

function syncCanvasToYaml() {
  _withBridge(b => {
    const flowObj = _normalizeFlowBranches(b.exportFlowFromCanvas());
    if (!flowObj || !cmEditor || typeof jsyaml === 'undefined') return;

    let existing = {};
    try { existing = jsyaml.load(cmEditor.getValue()) || {}; } catch(e) {}

    const merged = { ...existing, ...flowObj };
    if (!merged.id && typeof currentFlowId !== 'undefined' && currentFlowId) merged.id = currentFlowId;
    if (!merged.name) merged.name = (typeof currentFlowId !== 'undefined' && currentFlowId) ? currentFlowId.replace(/_/g, ' ') : 'New Flow';
    if (!merged.trigger) merged.trigger = { type: 'manual' };

    const newYaml = jsyaml.dump(merged, { indent: 2, lineWidth: -1 });
    const scrollInfo = cmEditor.getScrollInfo();
    cmEditor.setValue(newYaml);
    cmEditor.scrollTo(scrollInfo.left, scrollInfo.top);
  });
}

window.setNodeState = function(stepId, state, meta) {
  _withBridge(b => b.setNodeState(stepId, state, meta));
};

window.setNodeAudioState = function(stepId, isPlaying) {
  _withBridge(b => {
    if (typeof b.setNodeAudioState === 'function') b.setNodeAudioState(stepId, isPlaying);
  });
};

window.resetNodeStates = function() {
  _withBridge(b => b.resetNodeStates());
};

window.resetFlowVisualStates = function() {
  if (typeof window.resetNodeStates === 'function') window.resetNodeStates();
  if (typeof window.resetTimelineNodeStates === 'function') window.resetTimelineNodeStates();
  if (window._tlActiveOnly && typeof window.toggleTimelineActiveOnly === 'function') {
    window.toggleTimelineActiveOnly();
  }
  const pill = document.getElementById('flow-live-pill');
  const pillTxt = document.getElementById('flow-live-pill-text');
  if (pill && !pill.classList.contains('is-running')) {
    pill.classList.remove('is-done', 'is-error', 'is-paused');
    pill.classList.add('is-idle');
    if (pillTxt) pillTxt.textContent = 'Idle';
  }
  if (typeof window.toast === 'function') {
    window.toast('info', 'Node states reset to idle.');
  }
};

window.deleteSelectedNodes = function() {
  _withBridge(b => b.deleteSelectedNodes());
};

let _tlRefreshTimer = null;
let _lastTlSignature = '';

function _timelineSignature(flowObj) {
  const pipe = Array.isArray(flowObj?.pipeline) ? flowObj.pipeline : [];
  return JSON.stringify({
    name: flowObj?.name || '',
    steps: pipe.map(s => ({
      id: s.id,
      action: s.action,
      deps: s.depends_on || [],
      disabled: Boolean(s.disabled),
      muted: Boolean(s.muted),
      params: s.params || {},
      output_as: s.output_as || '',
    })),
  });
}

// ── Wire YAML editor → canvas sync ───────────────────────────────────────────
function _initBridgeSync() {
  if (!window.HecosFlowsBridge) return;
  window.HecosFlowsBridge.onGraphChange = (flowObj) => {
    if (!cmEditor || typeof jsyaml === 'undefined') return;
    let existing = {};
    try { existing = jsyaml.load(cmEditor.getValue()) || {}; } catch(e) {}
    const merged = { ...existing, ..._normalizeFlowBranches(flowObj) };

    if (!merged.id && typeof currentFlowId !== 'undefined' && currentFlowId) merged.id = currentFlowId;
    if (!merged.name) merged.name = (typeof currentFlowId !== 'undefined' && currentFlowId) ? currentFlowId.replace(/_/g, ' ') : 'New Flow';
    if (!merged.trigger) merged.trigger = { type: 'manual' };

    if (typeof currentFlowData !== 'undefined') currentFlowData = merged;

    const newYaml = jsyaml.dump(merged, { indent: 2, lineWidth: -1 });
    const scrollInfo = cmEditor.getScrollInfo();
    cmEditor.setValue(newYaml);
    cmEditor.scrollTo(scrollInfo.left, scrollInfo.top);
    if (typeof validateYaml === 'function') validateYaml(newYaml);

    // Live-refresh Timeline whenever structure/params/wiring change (ignore pure X/Y drags)
    const sig = _timelineSignature(merged);
    if (sig !== _lastTlSignature && typeof renderTimeline === 'function') {
      _lastTlSignature = sig;
      clearTimeout(_tlRefreshTimer);
      _tlRefreshTimer = setTimeout(() => {
        renderTimeline(merged);
      }, 60);
    }

    if (Date.now() > _suppressDirtyUntil && typeof window.setFlowDirty === 'function') {
      window.setFlowDirty(true);
    }
  };
}

document.addEventListener('DOMContentLoaded', () => {
  setTimeout(_initBridgeSync, 500);
});
