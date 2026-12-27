import React, { useState } from 'react';

function fmtDuration(ms) {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function summarizePayload(val) {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'string') return val;
  try {
    return JSON.stringify(val, null, 2);
  } catch {
    return String(val);
  }
}

export function NodeDebugBar({ data, alwaysShow = false }) {
  const [expanded, setExpanded] = useState(false);
  const state = data.execState || 'idle';
  const rawDetail = data.lastError || data.lastOutput || '';
  const hasDetail = Boolean(rawDetail);

  if (!alwaysShow && state === 'idle' && !hasDetail && !data.durationMs) {
    return null;
  }

  const stateLabel =
    state === 'running' ? 'RUN'
    : state === 'done' ? 'OK'
    : state === 'error' ? 'ERR'
    : state === 'skipped' ? 'SKIP'
    : 'IDLE';

  const previewText = data.lastError
    ? String(data.lastError).slice(0, 28)
    : data.lastOutput
      ? String(data.lastOutput).replace(/\s+/g, ' ').slice(0, 28)
      : state === 'running' ? 'executing…'
      : 'ready';

  return (
    <div className="hc-dbg-strip nodrag nopan" onClick={(e) => e.stopPropagation()}>
      <div className="hc-dbg-row">
        <span className={`hc-dbg-led hc-dbg-${state}`} />
        <span className={`hc-dbg-state hc-dbg-txt-${state}`}>{stateLabel}</span>
        <span className="hc-dbg-dur">{fmtDuration(data.durationMs)}</span>
        <span className="hc-dbg-preview" title={summarizePayload(rawDetail) || previewText}>
          {previewText}
        </span>
        {data.runCount > 0 && (
          <span className="hc-dbg-count" title="Execution count">×{data.runCount}</span>
        )}
        {hasDetail && (
          <button
            type="button"
            className="hc-dbg-toggle"
            title={expanded ? 'Hide output/error details' : 'Inspect full output/error'}
            onClick={() => setExpanded(v => !v)}
          >
            {expanded ? '×' : '{ }'}
          </button>
        )}
      </div>
      {data.lastBranch && (
        <div className="hc-dbg-branch-row">
          <span className={`hc-dbg-branch-pill ${String(data.lastBranch).includes('false') ? 'is-false' : 'is-true'}`}>
            ↳ {String(data.lastBranch).replace('_branch', '').toUpperCase()}
          </span>
        </div>
      )}
      {expanded && hasDetail && (
        <pre className={`hc-dbg-payload ${data.lastError ? 'is-err' : ''}`}>
          {summarizePayload(rawDetail)}
        </pre>
      )}
    </div>
  );
}
