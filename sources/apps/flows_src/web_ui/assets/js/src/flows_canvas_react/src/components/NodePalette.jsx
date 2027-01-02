import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { FlowIcon, getCategoryIconSpec } from '../utils/flowIcons.jsx';

const PALETTE_EXPANDED_KEY = 'hecos_flows_palette_expanded';

export default function NodePalette({ catalog, onAddNode, onClose }) {
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(() => {
    try { return JSON.parse(localStorage.getItem(PALETTE_EXPANDED_KEY) || '{}') || {}; }
    catch { return {}; }
  });
  const [pos, setPos] = useState({ top: 50, right: 12 });
  const dragInfo = React.useRef(null);
  const paletteRef = React.useRef(null);

  const saveExpanded = (next) => {
    setExpanded(next);
    try { localStorage.setItem(PALETTE_EXPANDED_KEY, JSON.stringify(next)); } catch {}
  };

  const bringToFront = () => {
    if (paletteRef.current && typeof window.flowsBringToFront === 'function') {
      window.flowsBringToFront(paletteRef.current);
    }
  };

  useEffect(() => {
    bringToFront();
  }, []);

  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim();
    if (!q) return catalog;
    const result = {};
    for (const [cat, actions] of Object.entries(catalog)) {
      const matching = actions.filter(a =>
        a.name.toLowerCase().includes(q) || (a.description || '').toLowerCase().includes(q)
      );
      if (matching.length) result[cat] = matching;
    }
    return result;
  }, [catalog, query]);

  const onDragStart = (e, actionName) => {
    e.dataTransfer.setData('application/hecos-action', actionName);
    e.dataTransfer.effectAllowed = 'copy';
  };

  const toggleCat = (cat) => saveExpanded({ ...expanded, [cat]: !expanded[cat] });

  const expandAll = () => {
    const all = {};
    for (const cat of Object.keys(catalog)) all[cat] = true;
    saveExpanded(all);
  };

  const collapseAll = () => saveExpanded({});

  const sorted = Object.entries(filtered).sort(([a], [b]) => a.localeCompare(b));

  const onPointerDown = (e) => {
    bringToFront();
    if (e.target.closest('.close-btn')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    
    let startLeft = pos.left;
    if (startLeft === undefined && paletteRef.current) {
      const rect = paletteRef.current.getBoundingClientRect();
      const parentRect = paletteRef.current.parentElement.getBoundingClientRect();
      startLeft = rect.left - parentRect.left;
    }

    dragInfo.current = {
      startX: e.clientX,
      startY: e.clientY,
      startTop: pos.top,
      startLeft: startLeft !== undefined ? startLeft : 0
    };
  };

  const onPointerMove = (e) => {
    if (!dragInfo.current) return;
    const dx = e.clientX - dragInfo.current.startX;
    const dy = e.clientY - dragInfo.current.startY;
    setPos({
      top: dragInfo.current.startTop + dy,
      left: dragInfo.current.startLeft + dx,
      right: 'auto' // Switch to left-based positioning
    });
  };

  const onPointerUp = (e) => {
    if (dragInfo.current) {
      e.currentTarget.releasePointerCapture(e.pointerId);
      dragInfo.current = null;
    }
  };

  const paletteEl = (
    <div
      key="palette"
      ref={paletteRef}
      className="hc-palette"
      onMouseDown={bringToFront}
      style={{ position: 'absolute', top: pos.top, right: pos.right, left: pos.left }}
    >
      <div 
        className="hc-palette-header" 
        onPointerDown={onPointerDown} 
        onPointerMove={onPointerMove} 
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <span style={{ pointerEvents: 'none' }}><i className="fas fa-toolbox" style={{ marginRight: 6 }} />Node Palette</span>
        <button className="close-btn" onClick={onClose} title="Close">
          <i className="fas fa-times" />
        </button>
      </div>

      <div className="hc-palette-search" style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
        <input
          type="text"
          placeholder="Search actions…"
          value={query}
          onChange={e => setQuery(e.target.value)}
          style={{ flex: 1, minWidth: 0 }}
          autoFocus
        />
        <button
          type="button"
          onClick={expandAll}
          title="Expand all categories"
          style={{
            flexShrink: 0, width: 24, height: 24, padding: 0,
            borderRadius: 5, cursor: 'pointer', fontSize: '0.68rem',
            background: 'rgba(255,255,255,0.06)',
            border: '1px solid rgba(255,255,255,0.14)',
            color: 'rgba(226,232,240,0.85)',
          }}
        >
          <i className="fas fa-plus" />
        </button>
        <button
          type="button"
          onClick={collapseAll}
          title="Collapse all categories"
          style={{
            flexShrink: 0, width: 24, height: 24, padding: 0,
            borderRadius: 5, cursor: 'pointer', fontSize: '0.68rem',
            background: 'rgba(255,255,255,0.06)',
            border: '1px solid rgba(255,255,255,0.14)',
            color: 'rgba(226,232,240,0.85)',
          }}
        >
          <i className="fas fa-minus" />
        </button>
      </div>

      <div className="hc-palette-body">
        {sorted.length === 0 && (
          <div style={{ padding: '12px', fontSize: '0.7rem', color: 'rgba(255,255,255,0.3)', textAlign: 'center' }}>
            No actions found
          </div>
        )}
        {sorted.map(([cat, actions]) => {
          const catIcon = getCategoryIconSpec(cat);
          const isSearching = query.trim().length > 0;
          const isCollapsed = !isSearching && !expanded[cat];
          return (
            <div key={cat}>
              <div className="hc-pal-category" onClick={() => toggleCat(cat)}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <i className={catIcon.cls} style={{ color: catIcon.color, width: '1.15em', textAlign: 'center', fontSize: '0.72rem' }} aria-hidden="true" />
                  <span>{cat}</span>
                  <span style={{ opacity: 0.45, fontSize: '0.6rem', fontWeight: 400 }}>({actions.length})</span>
                </span>
                <i className={`fas fa-chevron-${isCollapsed ? 'right' : 'down'}`}
                   style={{ fontSize: '0.55rem', opacity: 0.5 }} />
              </div>
              {!isCollapsed && (
                <div className="hc-pal-items">
                  {actions.map(action => (
                    <div
                      key={action.name}
                      className="hc-pal-item"
                      role="button"
                      tabIndex={0}
                      draggable
                      onDragStart={e => onDragStart(e, action.name)}
                      onClick={() => onAddNode && onAddNode(action.name)}
                      onKeyDown={e => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          if (onAddNode) onAddNode(action.name);
                        }
                      }}
                      title={`${action.description || action.name} — Click to insert or drag onto canvas`}
                    >
                      <span className="pal-icon" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 16 }}>
                        <FlowIcon action={action.name} icon={action.icon} category={cat} size="0.78rem" />
                      </span>
                      <span className="pal-name">
                        {action.name.replace(/^[^_]+__/, '')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );

  const portalHost = (typeof document !== 'undefined' && document.getElementById('canvas-wrap')) || (typeof document !== 'undefined' ? document.body : null);
  return portalHost ? createPortal(paletteEl, portalHost) : paletteEl;
}
