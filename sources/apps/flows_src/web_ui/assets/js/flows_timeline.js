/**
 * flows_timeline.js
 * =================
 * Multi-Track NLE Timeline rendering, cards, ruler, playhead,
 * interactive card actions, and live execution state/stopwatch.
 * Companion SVG arrow overlay lives in flows_timeline_arrows.js.
 */

// Shared timeline state
let _tlRunStartTs    = null;
let _tlDurationTimer = null;
let _tlFlowName      = '';

window._tlStepStates = {};
window._tlActiveOnly = false;
window._tlShowArrows = true;
window._tlMaxDepth = 0;
window._tlCurrentPipeline = [];

/** Build a single node-card HTML string */
function _tlNodeCard(step, index, total) {
  const action = step.action || '';
  const method = action.split('__').slice(1).join('__') || action;

  let cat = 'action', icon = 'fa-cube', iconColor = '#94a3b8';
  if      (action === 'CONTROL__start')                             { cat='trigger'; icon='fa-play';           iconColor='#34d399'; }
  else if (action === 'TRIGGER__event_bus')                         { cat='trigger'; icon='fa-satellite-dish'; iconColor='#c084fc'; }
  else if (action === 'TRIGGER__metric_watch')                      { cat='trigger'; icon='fa-chart-column';   iconColor='#34d399'; }
  else if (action === 'TRIGGER__cron')                              { cat='trigger'; icon='fa-clock';          iconColor='#fbbf24'; }
  else if (action === 'TRIGGER__interval')                          { cat='trigger'; icon='fa-rotate';         iconColor='#60a5fa'; }
  else if (action.startsWith('TRIGGER__'))                          { cat='trigger'; icon='fa-satellite-dish'; iconColor='#c084fc'; }
  else if (action.startsWith('LOGIC__if'))                          { cat='logic';   icon='fa-code-branch';    iconColor='#fbbf24'; }
  else if (action.startsWith('LOGIC__loop'))                        { cat='logic';   icon='fa-repeat';         iconColor='#60a5fa'; }
  else if (action.startsWith('LOGIC__delay')||action.startsWith('LOGIC__timer')) { cat='logic'; icon='fa-hourglass-half'; iconColor='#818cf8'; }
  else if (action.startsWith('LOGIC__'))                            { cat='logic';   icon='fa-code-branch';    iconColor='#fbbf24'; }
  else if (action === 'AUDIO__play_alarm')                          { cat='audio';   icon='fa-bell';           iconColor='#fbbf24'; }
  else if (action === 'AUDIO__record_clip')                         { cat='audio';   icon='fa-microphone';     iconColor='#34d399'; }
  else if (action === 'AUDIO__stop')                                { cat='audio';   icon='fa-stop';           iconColor='#f87171'; }
  else if (action.startsWith('AUDIO__')||action.startsWith('TTS__')||action.startsWith('ALARM__')) { cat='audio'; icon='fa-volume-up'; iconColor='#34d399'; }
  else if (action.startsWith('COMPANION'))                          { cat='action';  icon='fa-robot';          iconColor='#a78bfa'; }
  else if (action.startsWith('CODER__'))                            { cat='action';  icon='fa-laptop-code';    iconColor='#38bdf8'; }
  else if (action.startsWith('ACTION_PLANS__'))                     { cat='action';  icon='fa-list-check';     iconColor='#38bdf8'; }
  else if (action.startsWith('HTTP__'))                             { cat='http';    icon='fa-globe';          iconColor='#38bdf8'; }
  else if (action.startsWith('VAR__')||action.startsWith('LOGIC__set_var')) { cat='var'; icon='fa-tag';        iconColor='#fbbf24'; }
  else if (action.startsWith('USER__'))                             { cat='action';  icon='fa-microphone';     iconColor='#34d399'; }
  else if (action.startsWith('AI__'))                               { cat='ai';      icon='fa-brain';          iconColor='#a78bfa'; }
  else if (window.HecosIconMap && typeof window.HecosIconMap.colorFor === 'function') {
    const prefix = action.split('__')[0] || '';
    const mapByMod = {
      MAIL: 'fa-envelope', MESSENGER: 'fa-comments', REMINDER: 'fa-bell',
      CALENDAR: 'fa-calendar', LISTS: 'fa-list-check', CONTACTS: 'fa-address-book',
      MAP: 'fa-map-location-dot', MAPS: 'fa-map-location-dot', DRIVE: 'fa-folder-open',
      EXECUTOR: 'fa-terminal', BROWSER: 'fa-globe', NETSEARCH: 'fa-magnifying-glass',
      WEBCAM: 'fa-video', WEBCAM_PRO: 'fa-video', IMAGE_GEN: 'fa-images',
      MEDIA_PLAYER: 'fa-clapperboard', WEATHER_PRO: 'fa-cloud-sun',
      NOTIFICATIONS: 'fa-bell', SYS_NET: 'fa-network-wired',
      FLOWS: 'fa-diagram-project', SUBFLOW: 'fa-puzzle-piece', PACKAGE: 'fa-box-open',
    };
    if (mapByMod[prefix]) {
      icon = mapByMod[prefix];
      iconColor = window.HecosIconMap.colorFor(icon, '#38bdf8');
    }
  }

  const params = Object.entries(step.params || {}).slice(0,3)
    .map(([k,v]) => {
      const val = typeof v === 'string' ? v : (JSON.stringify(v) || 'undefined');
      return `${k}: ${val.length > 18 ? val.slice(0,18)+'...' : val}`;
    })
    .join('<br>');

  const outputLine = step.output_as ? `&rarr; ${step.output_as}` : '';
  const noteLine   = step.note      ? `&#x1F4DD; ${step.note}`   : '';

  const isDisabled = step.disabled === true;
  const isAudioStep = action.startsWith('AUDIO__') || action.startsWith('TTS__') || action.startsWith('ALARM__') || action === 'USER__ask_input';
  const isMuted = step.muted === true || String(step.muted || '').toLowerCase() === 'true' || step.params?.muted === true;
  const muteBtnHtml = isAudioStep
    ? `<button type="button" class="tl-card-action-btn tl-card-mute-btn${isMuted ? ' is-muted' : ''}" title="${isMuted ? 'Unmute audio' : 'Mute audio'}" onclick="event.stopPropagation(); window.tlToggleNodeMute('${step.id}', this);"><i class="fas ${isMuted ? 'fa-volume-mute' : 'fa-volume-up'}"></i></button>`
    : '';
  const brLabel = step._tlBranchLabel || '';
  const brCls = step._tlLane === 'false' ? 'is-false' : (step._tlLane === 'true' ? 'is-true' : (step._tlLane === 'alt' ? 'is-alt' : 'is-par'));
  const brBadgeHtml = brLabel ? `<span class="tl-branch-pill ${brCls}">↳ ${brLabel}</span>` : '';
  return `<div class="tl-node-card${isDisabled ? ' is-disabled' : ''}" data-cat="${cat}" data-lane="${step._tlLane || 'main'}" data-step-id="${step.id}" onclick="tlOpenNodeEditor('${step.id}')" title="${action} — Click to focus &amp; edit">
  <div class="tl-card-top">
    <div class="tl-card-icon" style="background:${iconColor}22;border:1px solid ${iconColor}55;"><i class="fas ${icon}" style="color:${iconColor};"></i></div>
    <div class="tl-card-meta">
      <span class="tl-card-num">#${index+1}</span>
      <span class="tl-card-action">${method}</span>
      <span class="tl-card-id">${step.id}</span>
    </div>
    <div class="tl-card-actions">
      <button type="button" class="tl-card-action-btn tl-card-run-btn" title="Run from this node" onclick="event.stopPropagation(); window.tlRunFromNode('${step.id}');"><i class="fas fa-play"></i></button>
      ${muteBtnHtml}
      <button type="button" class="tl-card-action-btn tl-card-bypass-btn" title="${isDisabled ? 'Enable node' : 'Bypass / Disable node'}" onclick="event.stopPropagation(); window.tlToggleNodeDisable('${step.id}', this);"><i class="fas fa-ban"></i></button>
    </div>
  </div>
  ${brBadgeHtml}
  ${params     ? `<div class="tl-card-params">${params}</div>` : ''}
  ${outputLine ? `<div class="tl-card-output">${outputLine}</div>` : ''}
  ${noteLine   ? `<div class="tl-card-note">${noteLine}</div>` : ''}
  <div class="tl-card-timing" id="tl-timing-${step.id}"></div>
</div>`;
}

function _tlClassifyBranch(dep) {
  if (!dep || typeof dep !== 'object' || !dep.branch) return { lane: 'main', label: '' };
  const b = String(dep.branch).trim().toLowerCase();
  if (b === 'true_branch' || b === 'true') return { lane: 'true', label: 'TRUE' };
  if (b === 'false_branch' || b === 'false' || b === 'else' || b === 'else_branch') return { lane: 'false', label: 'FALSE' };
  if (b === 'branch_0') return { lane: 'true', label: 'IF' };
  if (b.startsWith('branch_')) return { lane: 'alt', label: 'ELIF ' + b.slice(7) };
  return { lane: 'alt', label: b.replace('_branch', '').toUpperCase() };
}

function _tlBuildMultiTrackHtml(pipeline) {
  const byId = new Map(pipeline.map(s => [s.id, s]));
  const depthMap = new Map();
  const visiting = new Set();

  function getDepth(id) {
    if (depthMap.has(id)) return depthMap.get(id);
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const s = byId.get(id);
    let d = 0;
    if (s && Array.isArray(s.depends_on) && s.depends_on.length > 0) {
      for (const dep of s.depends_on) {
        const pid = typeof dep === 'string' ? dep : dep?.node;
        if (pid && byId.has(pid)) d = Math.max(d, getDepth(pid) + 1);
      }
    }
    visiting.delete(id);
    depthMap.set(id, d);
    return d;
  }

  let maxDepth = 0;
  for (const s of pipeline) {
    maxDepth = Math.max(maxDepth, getDepth(s.id));
  }
  window._tlMaxDepth = maxDepth;

  const perDepth = new Map();
  for (const s of pipeline) {
    const d = depthMap.get(s.id) || 0;
    if (!perDepth.has(d)) perDepth.set(d, []);
    perDepth.get(d).push(s);
  }

  const laneMeta = new Map();
  function assignLane(s) {
    if (laneMeta.has(s.id)) return laneMeta.get(s.id);
    const deps = Array.isArray(s.depends_on) ? s.depends_on : [];
    const branched = deps.find(d => typeof d === 'object' && d.branch);
    let res;
    if (branched) {
      res = _tlClassifyBranch(branched);
    } else if (deps.length > 1) {
      res = { lane: 'main', label: 'JOIN' };
    } else if (deps.length === 1) {
      const pid = typeof deps[0] === 'string' ? deps[0] : deps[0]?.node;
      const parentStep = pid ? byId.get(pid) : null;
      const pInfo = parentStep ? assignLane(parentStep) : { lane: 'main', label: '' };
      const siblings = perDepth.get(depthMap.get(s.id) || 0) || [];
      res = (pInfo.lane !== 'main')
        ? { lane: pInfo.lane, label: '' }
        : (siblings.length > 1 ? { lane: 'par', label: 'PAR' } : { lane: 'main', label: '' });
    } else {
      res = { lane: 'main', label: '' };
    }
    laneMeta.set(s.id, res);
    return res;
  }

  const LANES = [
    { key: 'main',  label: 'V1 MAIN',    icon: 'fa-stream',      color: '#38bdf8' },
    { key: 'true',  label: 'TRUE / IF',  icon: 'fa-check',       color: '#22c55e' },
    { key: 'alt',   label: 'ELIF / ALT', icon: 'fa-code-branch', color: '#f59e0b' },
    { key: 'false', label: 'FALSE',      icon: 'fa-times',       color: '#ef4444' },
    { key: 'par',   label: 'PARALLEL',   icon: 'fa-layer-group', color: '#a855f7' },
  ];

  const buckets = {};
  LANES.forEach(l => { buckets[l.key] = Array.from({ length: maxDepth + 1 }, () => []); });

  pipeline.forEach((s, idx) => {
    const lm = assignLane(s);
    const enriched = Object.assign({}, s, { _tlLane: lm.lane, _tlBranchLabel: lm.label });
    const d = depthMap.get(s.id) || 0;
    buckets[lm.lane][d].push({ step: enriched, idx });
  });

  const activeLanes = LANES.filter(l => buckets[l.key].some(col => col.length > 0));
  const cols = maxDepth + 1;
  const gridCols = `98px repeat(${cols}, minmax(168px, 168px))`;

  let html = `<div class="tl-multitrack" style="grid-template-columns:${gridCols};">`;
  for (const lane of activeLanes) {
    html += `<div class="tl-lane-label" data-lane="${lane.key}" style="--lane-color:${lane.color};">
      <i class="fas ${lane.icon}"></i>
      <span>${lane.label}</span>
    </div>`;
    for (let d = 0; d < cols; d++) {
      const items = buckets[lane.key][d];
      if (!items.length) {
        html += `<div class="tl-lane-cell is-empty" data-lane="${lane.key}" data-depth="${d}"></div>`;
      } else {
        const inner = items.map(it => _tlNodeCard(it.step, it.idx, pipeline.length)).join('');
        html += `<div class="tl-lane-cell" data-lane="${lane.key}" data-depth="${d}">${inner}</div>`;
      }
    }
  }
  html += `</div>`;
  return html;
}

window.toggleTimelineActiveOnly = function () {
  window._tlActiveOnly = !window._tlActiveOnly;
  const btn = document.getElementById('btn-tl-active-only');
  if (btn) {
    btn.classList.toggle('is-active', window._tlActiveOnly);
    btn.setAttribute('aria-pressed', window._tlActiveOnly ? 'true' : 'false');
  }
  ['canvas-timeline-panel', 'timeline-wrap'].forEach(pid => {
    const p = document.getElementById(pid);
    if (p) p.classList.toggle('tl-active-only', window._tlActiveOnly);
  });
  requestAnimationFrame(() => window.drawTimelineArrows && window.drawTimelineArrows());
};

/** Render both timelines (tab + canvas overlay) as multi-track NLE lanes */
window.renderTimeline = function(flow) {
  const empty       = document.getElementById('timeline-empty');
  const stepsTab    = document.getElementById('timeline-steps');
  const stepsCanvas = document.getElementById('canvas-timeline-steps');
  const trackWrap   = document.getElementById('tl-tab-track-wrap');

  _tlFlowName = flow?.name || '';
  window._tlCurrentPipeline = Array.isArray(flow?.pipeline) ? flow.pipeline : [];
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

  const html = _tlBuildMultiTrackHtml(flow.pipeline);
  if (stepsTab)    stepsTab.innerHTML    = html;
  if (stepsCanvas) stepsCanvas.innerHTML = html;
  _tlBuildRuler(window._tlMaxDepth + 1);
  requestAnimationFrame(() => window.drawTimelineArrows && window.drawTimelineArrows());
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

/** Open node editor, highlight timeline card, and center camera on the canvas */
window.tlOpenNodeEditor = function(stepId) {
  document.querySelectorAll('.tl-node-card.is-selected').forEach(c => c.classList.remove('is-selected'));
  document.querySelectorAll(`.tl-node-card[data-step-id="${stepId}"]`).forEach(c => c.classList.add('is-selected'));
  if (typeof window._hcEditNode === 'function') { window._hcEditNode(stepId); return; }
  window.dispatchEvent(new CustomEvent('hecos-timeline-select-node', { detail: { id: stepId } }));
};

/** Toggle node bypassed/disabled directly from a timeline card */
window.tlToggleNodeDisable = function(stepId, btn) {
  const cards = document.querySelectorAll(`.tl-node-card[data-step-id="${stepId}"]`);
  const nextDisabled = btn?.closest('.tl-node-card') ? !btn.closest('.tl-node-card').classList.contains('is-disabled') : false;
  cards.forEach(c => c.classList.toggle('is-disabled', nextDisabled));
  window.dispatchEvent(new CustomEvent('hecos-timeline-toggle-disable', { detail: { id: stepId } }));
};

/** Toggle audio mute directly from a timeline card (syncs with React node) */
window.tlToggleNodeMute = function(stepId, btn) {
  const nextMuted = btn ? !btn.classList.contains('is-muted') : false;
  document.querySelectorAll(`.tl-node-card[data-step-id="${stepId}"] .tl-card-mute-btn`).forEach(el => {
    el.classList.toggle('is-muted', nextMuted);
    el.title = nextMuted ? 'Unmute audio' : 'Mute audio';
    const ic = el.querySelector('i');
    if (ic) ic.className = `fas ${nextMuted ? 'fa-volume-mute' : 'fa-volume-up'}`;
  });
  window.dispatchEvent(new CustomEvent('hecos-node-toggle-mute', { detail: { id: stepId } }));
};

/** Run the active flow starting from a specific node downstream */
window.tlRunFromNode = async function(stepId) {
  if (typeof currentFlowId === 'undefined' || !currentFlowId) return;
  try {
    const res = await fetch(`/api/flows/${encodeURIComponent(currentFlowId)}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ start_from_step_id: stepId }),
    });
    const d = await res.json();
    if (!d.ok) {
      if (typeof toast === 'function') toast('error', d.error || 'Could not start from node');
      return;
    }
    if (typeof toast === 'function') toast('info', `▶ Running from "${stepId}" (run: ${d.run_id})`);
    if (typeof setRunningState === 'function') setRunningState(true, d.run_id);
    if (typeof window.openLogPanel === 'function') window.openLogPanel();
    if (typeof startLogStream === 'function') startLogStream(d.run_id, () => {
      if (typeof setRunningState === 'function') setRunningState(false);
    });
  } catch (err) {
    if (typeof toast === 'function') toast('error', 'Run from node failed: ' + err.message);
  }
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
    if (n  && name       !==undefined) n.textContent  = name||'—';
    if (c  && steps      !==undefined) c.textContent  = steps;
    if (d  && duration   !==undefined) d.textContent  = duration;
    if (cu && currentStep!==undefined) cu.innerHTML = currentStep ? `<i class="fas fa-bolt" style="color:var(--flows-accent);"></i> ${currentStep}` : '';
    if (st && status     !==undefined) {
      const m = { idle:{i:'fa-circle',c:'var(--flows-muted)',l:'idle'}, running:{i:'fa-spinner fa-spin',c:'var(--flows-accent)',l:'running'}, done:{i:'fa-check-circle',c:'var(--flows-success)',l:'done'}, error:{i:'fa-times-circle',c:'var(--flows-danger)',l:'error'} };
      const v = m[status]||m.idle;
      st.innerHTML = `<i class="fas ${v.i}" style="color:${v.c}"></i> ${v.l}`;
    }
  });
};

function _tlMovePlayheadToCard(stepId) {
  const cont = document.getElementById('canvas-timeline-steps') || document.getElementById('timeline-steps');
  if (!cont) return;
  const card = cont.querySelector(`.tl-node-card[data-step-id="${stepId}"]`);
  if (!card) return;
  const cell = card.closest('.tl-lane-cell');
  if (cell && cell.dataset.depth !== undefined) {
    const d = Number(cell.dataset.depth) || 0;
    const maxD = Math.max(1, window._tlMaxDepth || 1);
    _tlSetPlayhead(d / maxD);
    return;
  }
  const cards = Array.from(cont.querySelectorAll('.tl-node-card'));
  const idx = cards.findIndex(c => c.dataset.stepId === stepId);
  if (idx === -1) return;
  _tlSetPlayhead(cards.length === 1 ? 0.5 : (idx / (cards.length - 1)));
}

/** Highlight a node in both timelines, sync playhead to it, and scroll to center */
window.setTimelineNodeState = function(stepId, state) {
  if (!window._tlStepStates) window._tlStepStates = {};
  if (state) window._tlStepStates[stepId] = state;
  ['timeline-steps','canvas-timeline-steps'].forEach(cid => {
    const cont = document.getElementById(cid);
    if (!cont) return;
    const card = cont.querySelector(`.tl-node-card[data-step-id="${stepId}"]`);
    if (!card) return;
    card.classList.remove('running','done','error','skipped');
    if (state) card.classList.add(state);
    if (state==='running') card.scrollIntoView({ behavior:'smooth', block:'nearest', inline:'center' });
  });

  if (state === 'running' || state === 'error') {
    _tlMovePlayheadToCard(stepId);
  }
  requestAnimationFrame(() => window.drawTimelineArrows && window.drawTimelineArrows());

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
  window._tlStepStates = {};
  document.querySelectorAll('.tl-node-card').forEach(c => c.classList.remove('running','done','error','skipped'));
  requestAnimationFrame(() => window.drawTimelineArrows && window.drawTimelineArrows());
  document.querySelectorAll('.tl-card-timing').forEach(el => { el.textContent=''; el.className='tl-card-timing'; });
  _tlSetPlayhead(0);
  if (typeof _tlUpdateHeaders === 'function') _tlUpdateHeaders({ status:'idle', currentStep:'', duration:'0.0s' });
  if (_tlDurationTimer) { clearInterval(_tlDurationTimer); _tlDurationTimer=null; }
  _tlRunStartTs=null;
};

/** Start live stopwatch (playhead follows the REAL active node) */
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
  if (status === 'done') _tlSetPlayhead(1);
};
