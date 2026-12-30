import { useState, useCallback, useRef } from 'react';

const STORAGE_KEY = 'hecos_flows_edit_panel_width';
const DEFAULT_WIDTH = 320;
const MIN_WIDTH = 280;
const MAX_WIDTH = 780;

function clampWidth(w) {
  const maxAllowed = typeof window !== 'undefined'
    ? Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, window.innerWidth - 120))
    : MAX_WIDTH;
  const n = Number(w);
  if (!Number.isFinite(n)) return DEFAULT_WIDTH;
  return Math.max(MIN_WIDTH, Math.min(maxAllowed, Math.round(n)));
}

function readSavedWidth() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw !== null) return clampWidth(raw);
  } catch (_) {}
  return DEFAULT_WIDTH;
}

/**
 * Drag-to-resize hook for right-docked Flows Edit Panels.
 * Drag left edge to widen/narrow, double-click to reset to default width.
 */
export function useEditPanelResize() {
  const [width, setWidth] = useState(readSavedWidth);
  const [isResizing, setIsResizing] = useState(false);
  const widthRef = useRef(width);
  widthRef.current = width;

  const onResizePointerDown = useCallback((e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startW = widthRef.current;
    const handle = e.currentTarget;

    setIsResizing(true);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
    try { handle.setPointerCapture(e.pointerId); } catch (_) {}

    const onMove = (ev) => {
      // Docked on right: dragging left (negative dx) increases width
      const next = clampWidth(startW + (startX - ev.clientX));
      widthRef.current = next;
      setWidth(next);
    };

    const onUp = () => {
      setIsResizing(false);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      try { localStorage.setItem(STORAGE_KEY, String(widthRef.current)); } catch (_) {}
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }, []);

  const onResizeDoubleClick = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
    widthRef.current = DEFAULT_WIDTH;
    setWidth(DEFAULT_WIDTH);
    try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
  }, []);

  return { width, isResizing, onResizePointerDown, onResizeDoubleClick };
}
