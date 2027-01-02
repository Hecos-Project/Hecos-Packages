// ── Flows Multi-Monitor Pop-Out Helper (Execution Logs & Timeline) ─────────
(function () {
  'use strict';

  const _popouts = {}; // panelId -> { win, observers: [], timer }

  function _collectStylesheetsHTML() {
    const links = [];
    document.querySelectorAll('link[rel="stylesheet"]').forEach(el => {
      try {
        const href = new URL(el.getAttribute('href'), location.origin).href;
        links.push(`<link rel="stylesheet" href="${href}">`);
      } catch (_) {}
    });
    return links.join('\n');
  }

  function _cleanupPopout(panelId, restorePanel) {
    const entry = _popouts[panelId];
    if (entry) {
      (entry.observers || []).forEach(obs => { try { obs.disconnect(); } catch (_) {} });
      if (entry.timer) clearInterval(entry.timer);
      if (entry.win && !entry.win.closed) {
        try { entry.win.close(); } catch (_) {}
      }
      delete _popouts[panelId];
    }
    const panel = document.getElementById(panelId);
    if (panel && restorePanel) {
      panel.classList.remove('is-popped-out', 'closed');
      if (panelId === 'canvas-timeline-panel' && typeof window.openTimelinePanel === 'function') {
        window.openTimelinePanel();
      } else if (panelId === 'canvas-log-panel' && typeof window.openLogPanel === 'function') {
        window.openLogPanel();
      }
      if (typeof window.resetOverlayPosition === 'function') {
        // Clear any leftover inline geometry without re-entering dock
        panel.classList.remove('compact');
        panel.style.left = '';
        panel.style.top = '';
        panel.style.right = '';
        panel.style.bottom = '';
        panel.style.width = '';
        panel.style.height = '';
      }
    }
  }

  window.isPanelPoppedOut = function (panelId) {
    const entry = _popouts[panelId];
    return Boolean(entry && entry.win && !entry.win.closed);
  };

  window.dockPopOutPanel = function (panelId) {
    if (_popouts[panelId]) {
      _cleanupPopout(panelId, true);
      if (typeof toast === 'function') toast('info', 'Panel docked back inside Flows.');
    }
  };

  function _openMirrorWindow(name, title, features, bodyHtml, extraCss) {
    const w = window.open('', name, features);
    if (!w) {
      if (typeof toast === 'function') {
        toast('error', 'Pop-up blocked! Allow pop-ups for Hecos to move panels to another monitor.');
      } else if (typeof window.flowsAlert === 'function') {
        window.flowsAlert({ title: 'Pop-up Blocked', error: true, message: 'Allow pop-ups for Hecos to move panels to another monitor.' });
      }
      return null;
    }
    const themeCls = document.documentElement.className || '';
    w.document.open();
    w.document.write(`<!DOCTYPE html>
<html class="${themeCls}">
<head>
  <meta charset="utf-8">
  <title>${title}</title>
  ${_collectStylesheetsHTML()}
  <style>
    html, body {
      margin: 0; padding: 0; width: 100%; height: 100%;
      overflow: hidden; background: var(--flows-bg, #0a0e1a); color: var(--flows-text, #e2e8f0);
      font-family: 'Inter', system-ui, sans-serif;
    }
    .popout-shell {
      display: flex; flex-direction: column; width: 100%; height: 100%; overflow: hidden;
    }
    .popout-panel {
      position: static !important; width: 100% !important; height: 100% !important;
      max-width: none !important; max-height: none !important;
      resize: none !important; border: none !important; border-radius: 0 !important;
      box-shadow: none !important; display: flex !important; flex-direction: column !important;
      background: var(--flows-panel, #101522) !important;
    }
    .overlay-header, .tl-header { cursor: default !important; }
    .popout-dock-btn {
      background: rgba(0, 212, 255, 0.14); border: 1px solid rgba(0, 212, 255, 0.4);
      color: #67e8f9; border-radius: 5px; padding: 2px 7px; font-size: 11px;
      cursor: pointer; margin-right: 6px; display: inline-flex; align-items: center; gap: 4px;
    }
    .popout-dock-btn:hover { background: rgba(0, 212, 255, 0.28); color: #fff; }
    ${extraCss || ''}
  </style>
</head>
<body>
  <div class="popout-shell">${bodyHtml}</div>
</body>
</html>`);
    w.document.close();
    return w;
  }

  // ── 1. Pop Out Execution Logs ─────────────────────────────────────────────
  window.popOutLogPanel = function () {
    const panelId = 'canvas-log-panel';
    if (window.isPanelPoppedOut(panelId)) {
      _popouts[panelId].win.focus();
      return;
    }
    const srcPanel = document.getElementById(panelId);
    const srcOut = document.getElementById('canvas-log-output');
    if (!srcPanel || !srcOut) return;

    const w = _openMirrorWindow(
      'hecos_flows_log_popout',
      'Hecos Flows — Execution Logs',
      'width=560,height=680,resizable=yes,scrollbars=yes',
      `<div class="canvas-overlay popout-panel">
         <div class="overlay-header">
           <span><i class="fas fa-terminal"></i> Execution Logs <span style="font-size:10px;opacity:.6;margin-left:4px;">(Detached)</span></span>
           <div style="display:flex;align-items:center;">
             <button type="button" class="popout-dock-btn" id="po-log-dock" title="Return to Flows window"><i class="fas fa-compress-arrows-alt"></i> Dock</button>
             <button type="button" class="overlay-close" id="po-log-clear" title="Clear Logs" style="margin-right:6px;"><i class="fas fa-eraser"></i></button>
             <button type="button" class="overlay-close" id="po-log-close" title="Close &amp; Dock Back"><i class="fas fa-times"></i></button>
           </div>
         </div>
         <div id="po-log-output" class="overlay-content" style="flex:1 1 auto;min-height:0;overflow-y:auto;"></div>
       </div>`
    );
    if (!w) return;

    const dstOut = w.document.getElementById('po-log-output');
    const syncLog = () => {
      if (!w || w.closed || !dstOut) return;
      const nearBottom = (dstOut.scrollHeight - dstOut.scrollTop - dstOut.clientHeight) < 80;
      dstOut.innerHTML = srcOut.innerHTML;
      if (nearBottom) dstOut.scrollTop = dstOut.scrollHeight;
    };
    syncLog();

    const obs = new MutationObserver(syncLog);
    obs.observe(srcOut, { childList: true, subtree: true, characterData: true });

    w.document.getElementById('po-log-clear').addEventListener('click', () => {
      if (typeof window.clearLog === 'function') window.clearLog();
    });
    w.document.getElementById('po-log-dock').addEventListener('click', () => window.dockPopOutPanel(panelId));
    w.document.getElementById('po-log-close').addEventListener('click', () => window.dockPopOutPanel(panelId));
    w.addEventListener('beforeunload', () => _cleanupPopout(panelId, true));

    const timer = setInterval(() => {
      if (w.closed) _cleanupPopout(panelId, true);
    }, 800);

    _popouts[panelId] = { win: w, observers: [obs], timer };
    srcPanel.classList.add('is-popped-out');
    if (typeof toast === 'function') toast('info', 'Execution Logs detached — drag to any monitor!');
  };

  // ── 2. Pop Out Flow Timeline ──────────────────────────────────────────────
  window.popOutTimelinePanel = function () {
    const panelId = 'canvas-timeline-panel';
    if (window.isPanelPoppedOut(panelId)) {
      _popouts[panelId].win.focus();
      return;
    }
    const srcPanel = document.getElementById(panelId);
    const srcSteps = document.getElementById('canvas-timeline-steps');
    const srcRuler = document.getElementById('ctl-ruler');
    if (!srcPanel || !srcSteps || !srcRuler) return;

    const w = _openMirrorWindow(
      'hecos_flows_timeline_popout',
      'Hecos Flows — Flow Timeline',
      'width=1040,height=260,resizable=yes,scrollbars=yes',
      `<div class="canvas-overlay bottom popout-panel">
         <div class="tl-header">
           <div class="tl-header-left">
             <i class="fas fa-film"></i>
             <span class="tl-header-title">Flow Timeline</span>
             <span class="tl-header-sep">|</span>
             <span class="tl-stat" id="po-tl-name">—</span>
             <span class="tl-header-sep">·</span>
             <span class="tl-stat"><i class="fas fa-layer-group"></i> <span id="po-tl-count">0</span> steps</span>
             <span class="tl-header-sep">·</span>
             <span class="tl-stat"><i class="fas fa-clock"></i> <span id="po-tl-dur">0.0s</span></span>
             <span class="tl-header-sep">·</span>
             <span class="tl-stat" id="po-tl-status">idle</span>
           </div>
           <div style="display:flex;align-items:center;">
             <button type="button" class="popout-dock-btn" id="po-tl-dock" title="Return to Flows window"><i class="fas fa-compress-arrows-alt"></i> Dock</button>
             <button type="button" class="overlay-close" id="po-tl-close" title="Close &amp; Dock Back"><i class="fas fa-times"></i></button>
           </div>
         </div>
         <div class="tl-stage" id="po-tl-stage">
           <div class="tl-ruler" id="po-tl-ruler"><div class="tl-ruler-inner" id="po-tl-ruler-inner"></div></div>
           <div class="tl-playhead" id="po-tl-playhead" aria-hidden="true"></div>
           <div class="tl-track-wrap" style="flex:1 1 auto;min-height:0;overflow-x:scroll;overflow-y:auto;">
             <div class="tl-track" id="po-tl-steps"></div>
           </div>
         </div>
       </div>`
    );
    if (!w) return;

    const dstSteps = w.document.getElementById('po-tl-steps');
    const dstRuler = w.document.getElementById('po-tl-ruler');
    const dstPlayhead = w.document.getElementById('po-tl-playhead');
    const dstName = w.document.getElementById('po-tl-name');
    const dstCnt = w.document.getElementById('po-tl-count');
    const dstDur = w.document.getElementById('po-tl-dur');
    const dstStatus = w.document.getElementById('po-tl-status');

    const syncTimeline = () => {
      if (!w || w.closed) return;
      const sn = document.getElementById('ctl-flow-name');
      const sc = document.getElementById('ctl-step-count');
      const sd = document.getElementById('ctl-duration');
      const ss = document.getElementById('ctl-status');
      const sp = document.getElementById('ctl-playhead');
      if (sn && dstName) dstName.textContent = sn.textContent;
      if (sc && dstCnt) dstCnt.textContent = sc.textContent;
      if (sd && dstDur) dstDur.textContent = sd.textContent;
      if (ss && dstStatus) dstStatus.innerHTML = ss.innerHTML;
      if (dstRuler) dstRuler.innerHTML = srcRuler.innerHTML;
      if (sp && dstPlayhead) {
        dstPlayhead.style.left = sp.style.left;
        dstPlayhead.className = sp.className;
      }
      if (dstSteps) {
        dstSteps.innerHTML = srcSteps.innerHTML;
        dstSteps.querySelectorAll('.tl-node-card[data-step-id]').forEach(card => {
          card.addEventListener('click', () => {
            if (typeof window.tlOpenNodeEditor === 'function') {
              window.tlOpenNodeEditor(card.dataset.stepId);
            }
            try { window.focus(); } catch (_) {}
          });
        });
      }
    };
    syncTimeline();

    const obs = new MutationObserver(syncTimeline);
    obs.observe(srcPanel, { childList: true, subtree: true, characterData: true, attributes: true });

    w.document.getElementById('po-tl-dock').addEventListener('click', () => window.dockPopOutPanel(panelId));
    w.document.getElementById('po-tl-close').addEventListener('click', () => window.dockPopOutPanel(panelId));
    w.addEventListener('beforeunload', () => _cleanupPopout(panelId, true));

    const timer = setInterval(() => {
      if (w.closed) _cleanupPopout(panelId, true);
    }, 800);

    _popouts[panelId] = { win: w, observers: [obs], timer };
    srcPanel.classList.add('is-popped-out');
    if (typeof toast === 'function') toast('info', 'Flow Timeline detached — drag to any monitor!');
  };

  window.addEventListener('beforeunload', () => {
    Object.keys(_popouts).forEach(pid => _cleanupPopout(pid, false));
  });
})();
