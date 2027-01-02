/**
 * flows_timeline_playhead.js
 * ==========================
 * Ruler ticks, scroll/resize sync, full-height NLE playhead positioning,
 * timeline header updates, and live stopwatch / run lifecycle helpers.
 */

let _tlRunStartTs        = null;
let _tlDurationTimer     = null;
let _tlFlowName          = '';
let _tlPlayheadTarget    = { mode: 'start', stepId: null, fraction: 0 };
let _tlScrollSyncBound   = false;
let _tlScrollClearTimer  = null;


/** Bind horizontal scroll & resize listeners so ruler + playhead stay locked to track cards */
function _tlBindTrackSync() {
  if (_tlScrollSyncBound) return;
  const wrap = document.getElementById('ctl-track-wrap') || document.querySelector('#canvas-timeline-panel .tl-track-wrap');
  const stage = document.getElementById('ctl-stage') || document.getElementById('canvas-timeline-panel');
  if (!wrap) return;
  _tlScrollSyncBound = true;

  const onSync = () => {
    const inner = document.getElementById('ctl-ruler-inner');
    if (inner) inner.style.transform = `translateX(${-wrap.scrollLeft}px)`;
    _tlUpdatePlayheadPosition({ instant: true, scrolling: true });
    clearTimeout(_tlScrollClearTimer);
    _tlScrollClearTimer = setTimeout(() => {
      const ph = document.getElementById('ctl-playhead');
      if (ph) ph.classList.remove('is-scrolling');
    }, 120);
  };
  wrap.addEventListener('scroll', onSync, { passive: true });
  window.addEventListener('resize', () => {
    requestAnimationFrame(() => {
      _tlBuildRuler(window._tlMaxDepth + 1);
      _tlUpdatePlayheadPosition({ instant: true });
    });
  });
  if (typeof ResizeObserver === 'function' && stage) {
    const ro = new ResizeObserver(() => {
      requestAnimationFrame(() => {
        _tlBuildRuler(window._tlMaxDepth + 1);
        _tlUpdatePlayheadPosition({ instant: true });
      });
    });
    ro.observe(stage);
  }
}

/** Draw ruler ticks aligned to the actual multi-track columns */
function _tlBuildRuler(colCount) {
  const wrap = document.getElementById('ctl-track-wrap') || document.querySelector('#canvas-timeline-panel .tl-track-wrap');
  const grid = document.querySelector('#canvas-timeline-steps .tl-multitrack');
  const inner = document.getElementById('ctl-ruler-inner');
  const ruler = document.getElementById('ctl-ruler');

  if (inner && ruler) {
    inner.querySelectorAll('.tl-ruler-tick').forEach(t => t.remove());
    if (colCount > 0 && grid && wrap) {
      const wrapRect = wrap.getBoundingClientRect();
      const gridLeftInContent = (grid.getBoundingClientRect().left - wrapRect.left) + wrap.scrollLeft;
      const totalWidth = Math.max(grid.scrollWidth + gridLeftInContent + 24, ruler.clientWidth);
      inner.style.width = `${totalWidth}px`;
      inner.style.transform = `translateX(${-wrap.scrollLeft}px)`;

      // Align one major tick to the center of each column + a minor tick in the gap between columns
      const cells = [];
      for (let d = 0; d < colCount; d++) {
        const cell = grid.querySelector(`.tl-lane-cell[data-depth="${d}"]`);
        if (cell) {
          const r = cell.getBoundingClientRect();
          cells.push({
            d,
            left: (r.left - wrapRect.left) + wrap.scrollLeft,
            center: (r.left - wrapRect.left) + wrap.scrollLeft + r.width / 2,
            right: (r.right - wrapRect.left) + wrap.scrollLeft,
          });
        }
      }
      cells.forEach((c, i) => {
        const tick = document.createElement('div');
        tick.className = 'tl-ruler-tick tl-ruler-tick-major';
        tick.style.left = `${c.center.toFixed(1)}px`;
        const line = document.createElement('div'); line.className = 'tl-ruler-line'; tick.appendChild(line);
        const lbl = document.createElement('span'); lbl.className = 'tl-ruler-label';
        lbl.textContent = `S${c.d + 1}`; tick.appendChild(lbl);
        inner.appendChild(tick);
        if (i < cells.length - 1) {
          const mid = (c.right + cells[i + 1].left) / 2;
          const mTick = document.createElement('div');
          mTick.className = 'tl-ruler-tick tl-ruler-tick-minor';
          mTick.style.left = `${mid.toFixed(1)}px`;
          const mLine = document.createElement('div'); mLine.className = 'tl-ruler-line'; mTick.appendChild(mLine);
          inner.appendChild(mTick);
        }
      });
    } else {
      inner.style.width = '100%';
      inner.style.transform = 'translateX(0px)';
    }
  }

  // Legacy tab ruler fallback (ttl-ruler)
  const ttlRuler = document.getElementById('ttl-ruler');
  if (ttlRuler) {
    ttlRuler.querySelectorAll('.tl-ruler-tick').forEach(t => t.remove());
    if (colCount > 0) {
      const ticks = Math.min(colCount * 2, 40);
      for (let i = 0; i <= ticks; i++) {
        const major = i % 4 === 0;
        const tick = document.createElement('div');
        tick.className = `tl-ruler-tick tl-ruler-tick-${major ? 'major' : 'minor'}`;
        tick.style.left = `${(i / ticks) * 100}%`;
        const line = document.createElement('div'); line.className = 'tl-ruler-line'; tick.appendChild(line);
        if (major) {
          const lbl = document.createElement('span'); lbl.className = 'tl-ruler-label';
          lbl.textContent = `${(i * 0.5).toFixed(1)}s`; tick.appendChild(lbl);
        }
        ttlRuler.appendChild(tick);
      }
    }
  }
}

/** Position the full-height NLE playhead inside #ctl-stage synced with scrollable grid */
function _tlUpdatePlayheadPosition({ instant = false, scrolling = false } = {}) {
  const ph = document.getElementById('ctl-playhead');
  const stage = document.getElementById('ctl-stage');
  const grid = document.querySelector('#canvas-timeline-steps .tl-multitrack');
  if (!ph || !stage) return;

  if (scrolling) ph.classList.add('is-scrolling');
  else if (instant) {
    ph.classList.add('is-scrolling');
    requestAnimationFrame(() => ph.classList.remove('is-scrolling'));
  }

  if (!grid) {
    ph.style.left = '14px';
    ph.classList.remove('is-hidden-clipped');
    return;
  }

  const stageRect = stage.getBoundingClientRect();
  if (stageRect.width <= 0) return;

  const firstLabel = grid.querySelector('.tl-lane-label');
  const labelRight = firstLabel ? (firstLabel.getBoundingClientRect().right - stageRect.left) : 0;

  let x = labelRight + 20;
  const target = _tlPlayheadTarget || { mode: 'start' };

  if (target.mode === 'step' && target.stepId) {
    const card = grid.querySelector(`.tl-node-card[data-step-id="${CSS.escape(target.stepId)}"]`);
    if (card) {
      const r = card.getBoundingClientRect();
      x = (r.left - stageRect.left) + (r.width / 2);
    }
  } else if (target.mode === 'end') {
    const maxD = window._tlMaxDepth || 0;
    const lastCell = grid.querySelector(`.tl-lane-cell[data-depth="${maxD}"]`);
    if (lastCell) {
      const r = lastCell.getBoundingClientRect();
      x = (r.right - stageRect.left) + 2;
    } else {
      x = grid.getBoundingClientRect().right - stageRect.left;
    }
  } else if (target.mode === 'start') {
    const firstCell = grid.querySelector('.tl-lane-cell[data-depth="0"]');
    if (firstCell) {
      const r = firstCell.getBoundingClientRect();
      x = (r.left - stageRect.left) - 4;
    } else {
      x = labelRight + 14;
    }
  } else {
    const firstCell = grid.querySelector('.tl-lane-cell[data-depth="0"]');
    const maxD = window._tlMaxDepth || 0;
    const lastCell = grid.querySelector(`.tl-lane-cell[data-depth="${maxD}"]`);
    if (firstCell && lastCell) {
      const startX = firstCell.getBoundingClientRect().left - stageRect.left;
      const endX = lastCell.getBoundingClientRect().right - stageRect.left;
      x = startX + Math.max(0, Math.min(1, target.fraction || 0)) * (endX - startX);
    }
  }

  // Hide cleanly if scrolled behind the sticky lane labels or past the right viewport edge
  const minVisible = Math.max(2, labelRight - 1);
  const maxVisible = stageRect.width - 2;
  if (x < minVisible || x > maxVisible) {
    ph.classList.add('is-hidden-clipped');
  } else {
    ph.classList.remove('is-hidden-clipped');
  }
  ph.style.left = `${x.toFixed(1)}px`;
  ph.dataset.tlX = `${x.toFixed(1)}`;
}

function _tlSetPlayhead(fraction) {
  const f = Math.max(0, Math.min(1, fraction));
  if (f <= 0) _tlPlayheadTarget = { mode: 'start', stepId: null, fraction: 0 };
  else if (f >= 1) _tlPlayheadTarget = { mode: 'end', stepId: null, fraction: 1 };
  else _tlPlayheadTarget = { mode: 'fraction', stepId: null, fraction: f };
  _tlUpdatePlayheadPosition();

  // Legacy tab playhead fallback
  const ttlPh = document.getElementById('ttl-playhead');
  if (ttlPh) ttlPh.style.left = `${f * 100}%`;
}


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
  const card = cont.querySelector(`.tl-node-card[data-step-id="${CSS.escape(stepId)}"]`);
  if (!card) return;
  _tlPlayheadTarget = { mode: 'step', stepId, fraction: 0 };
  _tlUpdatePlayheadPosition();

  // Keep legacy ttl-playhead roughly aligned if present
  const ttlPh = document.getElementById('ttl-playhead');
  if (ttlPh) {
    const cell = card.closest('.tl-lane-cell');
    if (cell && cell.dataset.depth !== undefined) {
      const d = Number(cell.dataset.depth) || 0;
      const maxD = Math.max(1, window._tlMaxDepth || 1);
      ttlPh.style.left = `${(d / maxD) * 100}%`;
    }
  }
}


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
