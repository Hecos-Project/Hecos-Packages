/**
 * flows_timeline_arrows.js
 * ========================
 * SVG cubic Bézier branch arrows overlay for the Multi-Track NLE Timeline.
 * Reads shared state initialized by flows_timeline.js:
 *   window._tlCurrentPipeline, window._tlStepStates,
 *   window._tlShowArrows, window._tlActiveOnly
 */

function _tlBranchColor(branch) {
  if (!branch) return '#38bdf8';
  const b = String(branch).trim().toLowerCase();
  if (b === 'true_branch' || b === 'true' || b === 'branch_0') return '#22c55e';
  if (b === 'false_branch' || b === 'false' || b === 'else' || b === 'else_branch') return '#ef4444';
  if (b.startsWith('branch_')) return '#f59e0b';
  return '#38bdf8';
}

window.drawTimelineArrows = function() {
  const pipeline = Array.isArray(window._tlCurrentPipeline) ? window._tlCurrentPipeline : [];
  const states = window._tlStepStates || {};
  const show = window._tlShowArrows !== false;
  const activeOnly = Boolean(window._tlActiveOnly);

  ['canvas-timeline-steps', 'timeline-steps'].forEach(cid => {
    const host = document.getElementById(cid);
    if (!host) return;
    const grid = host.querySelector('.tl-multitrack');
    if (!grid) return;

    let svg = grid.querySelector(':scope > svg.tl-wires-svg');
    if (!show || !pipeline.length) {
      if (svg) svg.remove();
      return;
    }
    if (!svg) {
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'tl-wires-svg');
      svg.setAttribute('aria-hidden', 'true');
      grid.insertBefore(svg, grid.firstChild);
    }

    const w = Math.max(grid.scrollWidth, grid.clientWidth, 1);
    const h = Math.max(grid.scrollHeight, grid.clientHeight, 1);
    svg.setAttribute('width', String(w));
    svg.setAttribute('height', String(h));
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);

    const gridRect = grid.getBoundingClientRect();
    const defs = `
      <defs>
        <marker id="tl-arr-cyan-${cid}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#38bdf8"/>
        </marker>
        <marker id="tl-arr-green-${cid}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#22c55e"/>
        </marker>
        <marker id="tl-arr-red-${cid}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#ef4444"/>
        </marker>
        <marker id="tl-arr-amber-${cid}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#f59e0b"/>
        </marker>
        <marker id="tl-arr-dim-${cid}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto">
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#475569"/>
        </marker>
      </defs>`;

    const hasAnyRunState = Object.keys(states).length > 0;
    const paths = [];

    for (const s of pipeline) {
      const tgtEl = grid.querySelector(`.tl-node-card[data-step-id="${CSS.escape(s.id)}"]`);
      if (!tgtEl || tgtEl.offsetParent === null) continue;
      const tRect = tgtEl.getBoundingClientRect();
      const x2 = tRect.left - gridRect.left - 1;
      const y2 = tRect.top - gridRect.top + tRect.height / 2;
      const tgtSt = states[s.id] || 'idle';

      const deps = Array.isArray(s.depends_on) ? s.depends_on : [];
      for (const dep of deps) {
        const srcId = typeof dep === 'string' ? dep : dep?.node;
        const branch = typeof dep === 'object' ? dep?.branch : '';
        if (!srcId) continue;
        const srcEl = grid.querySelector(`.tl-node-card[data-step-id="${CSS.escape(srcId)}"]`);
        if (!srcEl || srcEl.offsetParent === null) continue;

        const srcSt = states[srcId] || 'idle';
        const isTaken = hasAnyRunState && ['done', 'running', 'error', 'skipped'].includes(srcSt) && ['done', 'running', 'error'].includes(tgtSt);
        const isSkipped = hasAnyRunState && !isTaken;

        if (activeOnly && isSkipped) continue;

        const sRect = srcEl.getBoundingClientRect();
        const x1 = sRect.right - gridRect.left;
        const y1 = sRect.top - gridRect.top + sRect.height / 2;
        const dx = Math.max(26, Math.abs(x2 - x1) * 0.48);
        const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;

        const baseColor = _tlBranchColor(branch);
        let stroke = baseColor;
        let marker = `tl-arr-cyan-${cid}`;
        if (baseColor === '#22c55e') marker = `tl-arr-green-${cid}`;
        else if (baseColor === '#ef4444') marker = `tl-arr-red-${cid}`;
        else if (baseColor === '#f59e0b') marker = `tl-arr-amber-${cid}`;

        let cls = 'tl-wire';
        if (isSkipped) {
          stroke = '#475569';
          marker = `tl-arr-dim-${cid}`;
          cls += ' is-skipped';
        } else if (isTaken) {
          cls += tgtSt === 'running' ? ' is-running' : ' is-taken';
          if (tgtSt === 'error') {
            stroke = '#ef4444';
            marker = `tl-arr-red-${cid}`;
          }
        }
        paths.push(`<path d="${d}" class="${cls}" stroke="${stroke}" marker-end="url(#${marker})" />`);
      }
    }

    svg.innerHTML = defs + paths.join('');
  });
};

window.toggleTimelineArrows = function() {
  window._tlShowArrows = !window._tlShowArrows;
  const btn = document.getElementById('btn-tl-arrows');
  if (btn) {
    btn.classList.toggle('is-active', window._tlShowArrows);
    btn.setAttribute('aria-pressed', window._tlShowArrows ? 'true' : 'false');
  }
  window.drawTimelineArrows();
};

if (!window._tlArrowResizeBound) {
  window._tlArrowResizeBound = true;
  window.addEventListener('resize', () => requestAnimationFrame(() => window.drawTimelineArrows && window.drawTimelineArrows()));
}
