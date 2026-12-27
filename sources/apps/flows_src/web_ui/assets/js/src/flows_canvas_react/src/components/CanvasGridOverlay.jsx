import React, { useMemo } from 'react';
import { useViewport } from '@xyflow/react';

/**
 * Engineering Rulers (X/Y) + Blueprint numeric grid markings + live cursor coordinate readout.
 * Reads live pan/zoom directly from React Flow via `useViewport()`.
 */
export default function CanvasGridOverlay({
  showRulers = false,
  gridStyle = 'dots',
  gridSize = 20,
  cursor = null,
}) {
  const { x: panX, y: panY, zoom } = useViewport();

  const stepWorld = useMemo(() => {
    const base = Math.max(10, Number(gridSize) || 20);
    const px = base * zoom;
    if (px >= 56) return base;
    if (px >= 28) return base * 2;
    if (px >= 14) return base * 5;
    if (px >= 6) return base * 10;
    return base * 20;
  }, [gridSize, zoom]);

  const xTicks = useMemo(() => {
    if (!showRulers) return [];
    const maxW = typeof window !== 'undefined' ? window.innerWidth : 1920;
    const startWorld = Math.floor((-panX) / (stepWorld * zoom)) * stepWorld;
    const endWorld = Math.ceil((maxW - panX) / (stepWorld * zoom)) * stepWorld;
    const list = [];
    for (let w = startWorld; w <= endWorld && list.length < 80; w += stepWorld) {
      const sx = w * zoom + panX;
      if (sx < 22 || sx > maxW) continue;
      list.push({ w, sx, major: (w % (stepWorld * 2) === 0) });
    }
    return list;
  }, [showRulers, panX, zoom, stepWorld]);

  const yTicks = useMemo(() => {
    if (!showRulers) return [];
    const maxH = typeof window !== 'undefined' ? window.innerHeight : 1080;
    const startWorld = Math.floor((-panY) / (stepWorld * zoom)) * stepWorld;
    const endWorld = Math.ceil((maxH - panY) / (stepWorld * zoom)) * stepWorld;
    const list = [];
    for (let w = startWorld; w <= endWorld && list.length < 60; w += stepWorld) {
      const sy = w * zoom + panY;
      if (sy < 20 || sy > maxH) continue;
      list.push({ w, sy, major: (w % (stepWorld * 2) === 0) });
    }
    return list;
  }, [showRulers, panY, zoom, stepWorld]);

  const worldCursor = useMemo(() => {
    if (!cursor) return null;
    return {
      wx: Math.round((cursor.x - panX) / zoom),
      wy: Math.round((cursor.y - panY) / zoom),
    };
  }, [cursor, panX, panY, zoom]);

  const majorStep = Math.max(10, Number(gridSize) || 20) * 5;
  const minorPx = Math.max(6, (Number(gridSize) || 20) * zoom);
  const majorPx = minorPx * 5;

  return (
    <>
      {/* Blueprint dual-layer technical grid strictly BEHIND nodes & edges */}
      {gridStyle === 'blueprint' && (
        <div
          className="hc-blueprint-layer"
          aria-hidden="true"
          style={{
            backgroundSize: `${majorPx}px ${majorPx}px, ${majorPx}px ${majorPx}px, ${minorPx}px ${minorPx}px, ${minorPx}px ${minorPx}px`,
            backgroundPosition: `${panX % majorPx}px ${panY % majorPx}px, ${panX % majorPx}px ${panY % majorPx}px, ${panX % minorPx}px ${panY % minorPx}px, ${panX % minorPx}px ${panY % minorPx}px`,
          }}
        />
      )}

      {/* Edge Rulers & Coord Pill (transparent center, zero veil over nodes) */}
      <div className="hc-eng-overlay" aria-hidden="true">

      {/* Horizontal X Ruler */}
      {showRulers && (
        <div className="hc-ruler hc-ruler-x">
          {xTicks.map(t => (
            <div
              key={t.w}
              className={`hc-rtick-x ${t.major ? 'is-major' : ''}`}
              style={{ left: `${t.sx}px` }}
            >
              {t.major && <span className="hc-rtick-lbl">{t.w}</span>}
            </div>
          ))}
          {cursor && (
            <div className="hc-ruler-marker-x" style={{ left: `${cursor.x}px` }} />
          )}
        </div>
      )}

      {/* Vertical Y Ruler */}
      {showRulers && (
        <div className="hc-ruler hc-ruler-y">
          {yTicks.map(t => (
            <div
              key={t.w}
              className={`hc-rtick-y ${t.major ? 'is-major' : ''}`}
              style={{ top: `${t.sy}px` }}
            >
              {t.major && <span className="hc-rtick-lbl-y">{t.w}</span>}
            </div>
          ))}
          {cursor && (
            <div className="hc-ruler-marker-y" style={{ top: `${cursor.y}px` }} />
          )}
        </div>
      )}

      {/* Ruler corner origin box */}
      {showRulers && (
        <div className="hc-ruler-corner" title={`Major grid: ${majorStep}px`}>
          px
        </div>
      )}

      {/* Live coordinate & zoom status pill */}
      {(showRulers || gridStyle === 'blueprint') && (
        <div className="hc-coord-pill">
          <span>X: <strong>{worldCursor ? worldCursor.wx : 0}</strong></span>
          <span>Y: <strong>{worldCursor ? worldCursor.wy : 0}</strong></span>
          <span className="hc-coord-sep">|</span>
          <span>{Math.round(zoom * 100)}%</span>
          <span className="hc-coord-sep">|</span>
          <span>{gridSize}px</span>
        </div>
      )}
      </div>
    </>
  );
}
