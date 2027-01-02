// ── State ────────────────────────────────────────────────────────
let currentFlowId = null;
let currentFlowData = null;
let compiledYaml = null;
let lgraph = null;
let lgcanvas = null;
let cmEditor = null;
let sseSource = null;
let mediaRecorder = null;
let isRecording = false;

// ── Shared Utils ──────────────────────────────────────────────────
function debounce(fn, ms) {
  let t; return (...args) => { clearTimeout(t); t=setTimeout(()=>fn(...args),ms); };
}

// ── Toast ─────────────────────────────────────────────────────────
function toast(type, msg) {
  const icon = type==='ok'?'fa-check-circle':type==='error'?'fa-times-circle':'fa-info-circle';
  const el = document.createElement('div');
  el.className=`toast-item ${type}`;
  el.innerHTML=`<i class="fas ${icon}"></i><span>${msg}</span>`;
  document.getElementById('flows-toast').appendChild(el);
  setTimeout(()=>el.remove(), 4000);
}

// ── Overlay Stacking Manager (shared across Log, Timeline, Palette) ──
window._flowsHighestZ = window._flowsHighestZ || 9000;
window.flowsBringToFront = function(el) {
  if (!el) return 0;
  window._flowsHighestZ = Math.min(9890, (window._flowsHighestZ || 9000) + 1);
  el.style.zIndex = String(window._flowsHighestZ);
  return window._flowsHighestZ;
};

// ── Overlay Panels (Canvas) ───────────────────────────────────────
window.toggleLogPanel = function() {
  const p = document.getElementById('canvas-log-panel');
  if (p) {
    p.classList.toggle('closed');
    const isOpen = !p.classList.contains('closed');
    if (isOpen) window.flowsBringToFront(p);
    const btn = document.getElementById('btn-toggle-log');
    if (btn) btn.style.background = isOpen ? 'rgba(255,255,255,0.15)' : '';
  }
};
window.openLogPanel = function() {
  const p = document.getElementById('canvas-log-panel');
  if (p) {
    p.classList.remove('closed');
    window.flowsBringToFront(p);
    const btn = document.getElementById('btn-toggle-log');
    if (btn) btn.style.background = 'rgba(255,255,255,0.15)';
  }
};

const _TIMELINE_STORAGE_KEY = 'hecos_flows_timeline_open';

function _applyTimelineState(isOpen, persist = true) {
  const p = document.getElementById('canvas-timeline-panel');
  if (p) {
    p.classList.toggle('closed', !isOpen);
    if (isOpen) window.flowsBringToFront(p);
  }
  const btn = document.getElementById('btn-toggle-timeline');
  if (btn) {
    btn.style.background = isOpen ? 'rgba(255,255,255,0.15)' : '';
    btn.setAttribute('aria-pressed', isOpen ? 'true' : 'false');
  }
  if (persist) {
    try { localStorage.setItem(_TIMELINE_STORAGE_KEY, isOpen ? 'true' : 'false'); } catch(e) {}
  }
}

function _restoreTimelineState() {
  let isOpen = true; // default: open
  try {
    const saved = localStorage.getItem(_TIMELINE_STORAGE_KEY);
    if (saved === 'false') isOpen = false;
    else if (saved === 'true') isOpen = true;
  } catch(e) {}
  _applyTimelineState(isOpen, false);
}

window.toggleTimelinePanel = function() {
  const p = document.getElementById('canvas-timeline-panel');
  if (!p) return;
  const nextOpen = p.classList.contains('closed');
  _applyTimelineState(nextOpen, true);
};
window.openTimelinePanel = function() {
  _applyTimelineState(true, true);
};

// Apply persisted timeline state immediately (default: open)
_restoreTimelineState();

window.setInteractionMode = function(mode) {
  const btnSelect = document.getElementById('btn-mode-select');
  const btnHand = document.getElementById('btn-mode-hand');
  if (mode === 'select') {
    if (btnSelect) { btnSelect.classList.add('active'); btnSelect.style.color = 'var(--flows-accent)'; }
    if (btnHand) { btnHand.classList.remove('active'); btnHand.style.color = ''; }
  } else {
    if (btnHand) { btnHand.classList.add('active'); btnHand.style.color = 'var(--flows-accent)'; }
    if (btnSelect) { btnSelect.classList.remove('active'); btnSelect.style.color = ''; }
  }
  
  // Call React bridge
  if (window.HecosFlowsBridge && typeof window.HecosFlowsBridge.setInteractionMode === 'function') {
    window.HecosFlowsBridge.setInteractionMode(mode);
  }
};

window.resetOverlayPosition = function(id) {
  if (typeof window.isPanelPoppedOut === 'function' && window.isPanelPoppedOut(id)) {
    window.dockPopOutPanel(id);
    return;
  }
  const p = document.getElementById(id);
  if (p) {
    p.classList.remove('compact', 'is-popped-out');
    p.style.left = '';
    p.style.top = '';
    p.style.right = '';
    p.style.bottom = '';
    p.style.width = '';
    p.style.height = '';
  }
};

window.toggleCompactLogPanel = function() {
  const p = document.getElementById('canvas-log-panel');
  if (!p) return;
  const wrap = p.parentElement;
  const enteringCompact = !p.classList.contains('compact');
  if (enteringCompact) {
    p.classList.add('compact');
    const w = Math.min(360, (wrap ? wrap.clientWidth - 24 : 360));
    const h = Math.min(220, (wrap ? wrap.clientHeight - 24 : 220));
    p.style.bottom = 'auto';
    p.style.width = w + 'px';
    p.style.height = h + 'px';
    p.style.right = '15px';
    p.style.left = 'auto';
    p.style.top = '15px';
  } else {
    window.resetOverlayPosition('canvas-log-panel');
  }
};

// ── Overlay Dragging & Z-Index ────────────────────────────────────
function initOverlaysInteraction() {
  document.querySelectorAll('.canvas-overlay').forEach(panel => {
    // Bring to front when clicked anywhere
    panel.addEventListener('mousedown', () => {
      window.flowsBringToFront(panel);
    });

    const header = panel.querySelector('.overlay-header, .tl-header');
    if (header) {
      header.style.cursor = 'move';
      let isDragging = false;
      let startX, startY, startLeft, startTop;

      header.addEventListener('mousedown', (e) => {
        if (e.target.closest('button')) return; // Ignore buttons
        isDragging = true;
        startX = e.clientX;
        startY = e.clientY;
        
        // Compute current offset & lock explicit size so removing bottom/right
        // NEVER lets the overlay expand past the viewport or lose its scrollbar!
        const rect = panel.getBoundingClientRect();
        const parentRect = panel.parentElement.getBoundingClientRect();
        
        startLeft = rect.left - parentRect.left;
        startTop = rect.top - parentRect.top;
        const lockedW = Math.min(rect.width, Math.max(240, parentRect.width - 16));
        const lockedH = Math.min(rect.height, Math.max(140, parentRect.height - 16));
        
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
        panel.style.width = lockedW + 'px';
        panel.style.height = lockedH + 'px';
        panel.style.left = startLeft + 'px';
        panel.style.top = startTop + 'px';
      });

      document.addEventListener('mousemove', (e) => {
        if (!isDragging) return;
        const parentRect = panel.parentElement.getBoundingClientRect();
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        
        const maxLeft = Math.max(0, parentRect.width - 80);
        const maxTop = Math.max(0, parentRect.height - 44);
        const newLeft = Math.max(0, Math.min(startLeft + dx, maxLeft));
        const newTop = Math.max(0, Math.min(startTop + dy, maxTop));
        
        panel.style.left = newLeft + 'px';
        panel.style.top = newTop + 'px';
      });

      document.addEventListener('mouseup', () => {
        isDragging = false;
      });
    }
  });
}

// ── Tab switching ─────────────────────────────────────────────────
function initTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
      if (btn.dataset.tab === 'canvas' && lgcanvas) lgcanvas.draw(true, true);
      if (btn.dataset.tab === 'yaml' && cmEditor) cmEditor.refresh();
    });
  });
}

// ── Boot ──────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  initTabs();
  initOverlaysInteraction();
  if (typeof window.initFlowsSidebarState === 'function') window.initFlowsSidebarState();
  if (typeof initEditor === 'function') initEditor();
  if (typeof initCanvas === 'function') initCanvas();
  if (typeof loadFlowsList === 'function') {
    Promise.resolve(loadFlowsList()).then(() => {
      try {
        const openId = new URLSearchParams(window.location.search).get('open');
        if (openId && typeof selectFlow === 'function') {
          selectFlow(openId);
        } else if (!currentFlowId && typeof newEmptyCanvas === 'function') {
          newEmptyCanvas({ initial: true });
        }
      } catch (_) {}
    });
  }

  // ── Keyboard Shortcuts ───────────────────────────────────────────
  document.addEventListener('keydown', e => {
    const inInput = e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.closest('.CodeMirror');
    const ctrl    = e.ctrlKey || e.metaKey;

    // Ctrl+S — Save
    if (ctrl && e.key === 's') {
      e.preventDefault();
      if (typeof saveCurrentFlow === 'function') saveCurrentFlow();
      return;
    }
    // Ctrl+N — New flow
    if (ctrl && e.key === 'n') {
      e.preventDefault();
      if (typeof openNlpModal === 'function') openNlpModal();
      return;
    }
    // Ctrl+E — Export
    if (ctrl && e.key === 'e') {
      e.preventDefault();
      if (typeof exportCurrentFlow === 'function') exportCurrentFlow();
      return;
    }
    // Ctrl+Delete — Delete selected flow
    if (ctrl && (e.key === 'Delete' || e.key === 'Backspace')) {
      e.preventDefault();
      if (typeof deleteCurrentFlow === 'function') deleteCurrentFlow();
      return;
    }
    // Ctrl+G — Group selected nodes
    if (ctrl && e.key.toLowerCase() === 'g' && !e.shiftKey) {
      e.preventDefault();
      if (typeof window.groupSelected === 'function') window.groupSelected();
      return;
    }
    // Ctrl+Shift+G — Ungroup selected nodes
    if (ctrl && e.key.toLowerCase() === 'g' && e.shiftKey) {
      e.preventDefault();
      if (typeof window.ungroupSelected === 'function') window.ungroupSelected();
      return;
    }
    // Shift+Esc — Global PANIC STOP ALL running flows & audio
    if (e.key === 'Escape' && e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (typeof window.stopAllFlows === 'function') window.stopAllFlows();
      return;
    }
    // Ctrl+B — Toggle Sidebar (VS Code convention)
    if (ctrl && e.key.toLowerCase() === 'b' && !e.shiftKey) {
      e.preventDefault();
      if (typeof window.toggleFlowsSidebar === 'function') window.toggleFlowsSidebar();
      return;
    }
    // Escape — Close open menu bar dropdown, modals, or overlay panels
    if (e.key === 'Escape') {
      if (document.querySelector('#flows-menubar .mb-menu.is-open')) {
        if (typeof window.closeFlowsMenus === 'function') window.closeFlowsMenus();
        return;
      }
      const shModal  = document.getElementById('modal-flows-shortcuts');
      const fsModal  = document.getElementById('modal-flow-settings');
      const nlpModal = document.getElementById('nlp-modal-bg');
      const logPanel = document.getElementById('canvas-log-panel');
      const tlPanel  = document.getElementById('canvas-timeline-panel');
      const modal    = document.getElementById('confirm-modal-bg');
      if (shModal  && shModal.classList.contains('open'))  { shModal.classList.remove('open'); return; }
      if (fsModal  && fsModal.classList.contains('open'))  { fsModal.classList.remove('open'); return; }
      if (nlpModal && nlpModal.classList.contains('open')) { nlpModal.classList.remove('open'); return; }
      if (modal    && modal.style.display  !== 'none')     { modal.style.display = 'none'; return; }
      if (logPanel && !logPanel.classList.contains('closed')) { window.toggleLogPanel?.(); return; }
      if (tlPanel  && !tlPanel.classList.contains('closed'))  { window.toggleTimelinePanel?.(); return; }
      return;
    }

    // Single-key shortcuts — block when in text fields
    if (inInput) return;

    // F5 — Run / Stop toggle
    if (e.key === 'F5') {
      e.preventDefault();
      if (typeof runCurrentFlow === 'function') runCurrentFlow();
      return;
    }
    // L — Log panel
    if (e.key.toLowerCase() === 'l' && !ctrl) {
      if (typeof window.toggleLogPanel === 'function') window.toggleLogPanel();
      return;
    }
    // T — Timeline panel
    if (e.key.toLowerCase() === 't' && !ctrl) {
      if (typeof window.toggleTimelinePanel === 'function') window.toggleTimelinePanel();
      return;
    }
    // A — Select Mode
    if (e.key.toLowerCase() === 'a' && !ctrl) {
      if (typeof window.setInteractionMode === 'function') window.setInteractionMode('select');
      return;
    }
    // ? — Keyboard Shortcuts cheatsheet
    if (e.key === '?' && !ctrl) {
      if (typeof window.toggleShortcutsModal === 'function') window.toggleShortcutsModal();
      return;
    }
    // B — Hand/Pan Mode
    if (e.key.toLowerCase() === 'b' && !ctrl) {
      if (typeof window.setInteractionMode === 'function') window.setInteractionMode('hand');
      return;
    }
    // Tab — Node Palette (single authoritative handler; stopPropagation prevents double-toggle)
    if (e.key === 'Tab' && !ctrl) {
      e.preventDefault();
      e.stopPropagation();
      if (typeof window.togglePalette === 'function') window.togglePalette();
      return;
    }
    // Delete / Backspace — Delete selected canvas node
    if ((e.key === 'Delete' || e.key === 'Backspace') && !ctrl) {
      if (typeof deleteSelectedNodes === 'function') deleteSelectedNodes();
      return;
    }
  }, { capture: true });

  // ── Prevent Browser Scroll on Hidden Overflow ────────────────────
  // When pressing Tab, the browser may try to scroll the hidden container
  // to bring a focused element into view. This resets it immediately.
  const canvasWrap = document.getElementById('canvas-wrap');
  if (canvasWrap) {
    canvasWrap.addEventListener('scroll', () => {
      if (canvasWrap.scrollTop !== 0) canvasWrap.scrollTop = 0;
      if (canvasWrap.scrollLeft !== 0) canvasWrap.scrollLeft = 0;
    });
  }
  const tabPane = document.getElementById('tab-canvas');
  if (tabPane) {
    tabPane.addEventListener('scroll', () => {
      if (tabPane.scrollTop !== 0) tabPane.scrollTop = 0;
      if (tabPane.scrollLeft !== 0) tabPane.scrollLeft = 0;
    });
  }

  // Flow title rename: sync new name back to YAML on blur or Enter
  const _titleInput = document.getElementById('flow-title');
  if (_titleInput) {
    const _applyRename = () => {
      const newName = _titleInput.value.trim();
      if (!newName || !cmEditor) return;
      const yaml = cmEditor.getValue();
      const updated = yaml.replace(/^name:.*$/m, `name: ${newName}`);
      if (updated !== yaml) cmEditor.setValue(updated);
    };
    _titleInput.addEventListener('blur', _applyRename);
    _titleInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); _applyRename(); _titleInput.blur(); }
    });
  }
});
