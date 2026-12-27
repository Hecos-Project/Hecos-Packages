import React from 'react';
import { Panel } from '@xyflow/react';

/**
 * Floating top-left Undo/Redo + Node Skin switcher toolbar,
 * plus optional top-center Nuke-style pending wire HUD badge.
 */
export default function FlowsTopToolbar({
  showRulers,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  nodeSkin,
  onChangeSkin,
  pendingWire,
}) {
  return (
    <>
      <Panel
        position="top-left"
        style={{
          display: 'flex',
          gap: '4px',
          marginTop: showRulers ? '26px' : '6px',
          marginLeft: showRulers ? '30px' : '6px',
        }}
      >
        <button
          id="flows-undo-btn"
          onClick={onUndo}
          disabled={!canUndo}
          title="Undo (Ctrl+Z)"
          style={{
            background: canUndo ? 'rgba(0,212,255,0.12)' : 'rgba(255,255,255,0.04)',
            border: `1px solid ${canUndo ? 'rgba(0,212,255,0.35)' : 'rgba(255,255,255,0.08)'}`,
            color: canUndo ? 'rgba(0,212,255,0.9)' : 'rgba(255,255,255,0.2)',
            borderRadius: '6px',
            padding: '5px 10px',
            cursor: canUndo ? 'pointer' : 'not-allowed',
            fontSize: '0.75rem',
            display: 'flex',
            alignItems: 'center',
            gap: '5px',
            transition: 'all 0.15s',
          }}
        >
          <i className="fas fa-undo" style={{ fontSize: '0.7rem' }} /> Undo
        </button>
        <button
          id="flows-redo-btn"
          onClick={onRedo}
          disabled={!canRedo}
          title="Redo (Ctrl+Y)"
          style={{
            background: canRedo ? 'rgba(0,212,255,0.12)' : 'rgba(255,255,255,0.04)',
            border: `1px solid ${canRedo ? 'rgba(0,212,255,0.35)' : 'rgba(255,255,255,0.08)'}`,
            color: canRedo ? 'rgba(0,212,255,0.9)' : 'rgba(255,255,255,0.2)',
            borderRadius: '6px',
            padding: '5px 10px',
            cursor: canRedo ? 'pointer' : 'not-allowed',
            fontSize: '0.75rem',
            display: 'flex',
            alignItems: 'center',
            gap: '5px',
            transition: 'all 0.15s',
          }}
        >
          <i className="fas fa-redo" style={{ fontSize: '0.7rem' }} /> Redo
        </button>

        <button
          id="flows-reset-states-btn"
          type="button"
          onClick={() => window.resetFlowVisualStates && window.resetFlowVisualStates()}
          title="Reset all nodes, skipped branches, arrows, and Timeline back to normal (idle)"
          style={{
            background: 'rgba(148,163,184,0.12)',
            border: '1px solid rgba(148,163,184,0.32)',
            color: '#e2e8f0',
            borderRadius: '6px',
            padding: '5px 10px',
            cursor: 'pointer',
            fontSize: '0.75rem',
            display: 'flex',
            alignItems: 'center',
            gap: '5px',
            transition: 'all 0.15s',
          }}
        >
          <i className="fas fa-rotate-left" style={{ fontSize: '0.7rem' }} /> Reset
        </button>

        <div className="hc-skin-switcher" role="group" aria-label="Node display skin" title="Switch node visualization style">
          <button type="button" className={nodeSkin === 'compact' ? 'is-active' : ''} onClick={() => onChangeSkin('compact')} title="Lightweight compact cards">
            Compact
          </button>
          <button type="button" className={nodeSkin === 'debug' ? 'is-active' : ''} onClick={() => onChangeSkin('debug')} title="Compact cards + inline debug telemetry bar">
            Debug
          </button>
          <button type="button" className={nodeSkin === 'instrument' ? 'is-active' : ''} onClick={() => onChangeSkin('instrument')} title="Animated SVG instruments (clocks, radar, oscilloscope, circuits) + inline debug">
            Instrument
          </button>
        </div>
      </Panel>

      {pendingWire && (
        <Panel position="top-center" style={{ marginTop: showRulers ? '26px' : '8px' }}>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '5px 12px',
              borderRadius: '999px',
              background: 'rgba(8,14,28,0.95)',
              border: '1px solid #38bdf8',
              color: '#e2e8f0',
              fontSize: '0.72rem',
              fontFamily: 'JetBrains Mono, monospace',
              boxShadow: '0 0 18px rgba(56,189,248,0.35)',
            }}
          >
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: pendingWire.handleId === 'false' ? '#ef4444' : '#22c55e' }} />
            <span>
              Link <strong>{pendingWire.sourceId}</strong> [{pendingWire.label}] → click target node
            </span>
            <span style={{ opacity: 0.55 }}>(Esc)</span>
          </div>
        </Panel>
      )}
    </>
  );
}
