import React, { useEffect, useState } from 'react';

const RING_CIRC = 2 * Math.PI * 36; // 226.19

function fmtDigital(sec) {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = Math.floor(s % 60);
  const tenths = Math.floor((s % 1) * 10);
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}.${tenths}`;
}

function parseTimerStatus(lastOutput) {
  const raw = String(lastOutput || '');
  const m = raw.match(/['"]status['"]\s*:\s*['"]([a-z_]+)['"]/i);
  return m ? m[1].toLowerCase() : '';
}

export function TimerInstrument({ data }) {
  const totalSec = Math.max(0.1, Number(data.params?.seconds ?? 10) || 10);
  const mode = data.uiSkin === 'digital' ? 'digital' : 'analog';
  const timerMode = String(data.params?.mode || 'wait').toLowerCase();
  const isRunning = data.execState === 'running';
  const outStatus = data.execState === 'done' ? parseTimerStatus(data.lastOutput) : '';
  const isBgArmed = data.execState === 'done' && (outStatus === 'armed' || outStatus === 'already_running');
  const isCancelled = data.execState === 'done' && (outStatus === 'cancelled' || outStatus === 'not_running');
  const isActiveCountdown = isRunning || isBgArmed;
  const [remaining, setRemaining] = useState(totalSec);

  useEffect(() => {
    if (isCancelled) {
      setRemaining(totalSec);
      return;
    }
    if (!isActiveCountdown) {
      setRemaining(data.execState === 'done' ? 0 : totalSec);
      return;
    }
    const startTs = data.execStartTs || Date.now();
    let id = null;
    const tick = () => {
      const elapsed = (Date.now() - startTs) / 1000;
      const next = Math.max(0, totalSec - elapsed);
      setRemaining(next);
      if (next <= 0 && !isRunning && id) {
        clearInterval(id);
        id = null;
      }
    };
    tick();
    id = setInterval(tick, 100);
    return () => { if (id) clearInterval(id); };
  }, [isActiveCountdown, isRunning, isCancelled, data.execState, data.execStartTs, totalSec]);

  const frac = Math.max(0, Math.min(1, remaining / totalSec));
  const strokeOffset = RING_CIRC * (1 - frac);
  const handDeg = (1 - frac) * 360;
  const statusLabel = isRunning
    ? 'COUNTING'
    : isCancelled
      ? 'CANCELLED'
      : isBgArmed && remaining > 0
        ? 'ARMED (BG)'
        : data.execState === 'done'
          ? 'ELAPSED'
          : 'READY';
  const ringColor = isRunning ? '#22c55e' : (isBgArmed && remaining > 0 ? '#f59e0b' : '#38bdf8');

  const switchSkin = (nextMode) => (e) => {
    e.stopPropagation();
    e.preventDefault();
    window.dispatchEvent(new CustomEvent('hecos-node-set-skin', {
      detail: { id: data.stepId, uiSkin: nextMode },
    }));
  };

  return (
    <div className="hc-inst-wrap">
      <div className="hc-inst-toggle nodrag nopan">
        <button
          type="button"
          className={mode === 'analog' ? 'is-active' : ''}
          onClick={switchSkin('analog')}
          title="Analog Clock View"
        >
          Analog
        </button>
        <button
          type="button"
          className={mode === 'digital' ? 'is-active' : ''}
          onClick={switchSkin('digital')}
          title="Digital LED View"
        >
          Digital
        </button>
      </div>

      {mode === 'analog' ? (
        <div className="hc-inst-row">
          <svg viewBox="0 0 100 100" className="hc-inst-svg-sm" aria-label="Analog timer">
            <circle cx="50" cy="50" r="44" fill="rgba(0,0,0,0.45)" stroke="rgba(255,255,255,0.14)" strokeWidth="2" />
            {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((deg) => {
              const rad = (deg * Math.PI) / 180;
              const major = deg % 90 === 0;
              const r1 = major ? 29 : 32;
              const r2 = 36;
              return (
                <line
                  key={deg}
                  x1={50 + r1 * Math.sin(rad)}
                  y1={50 - r1 * Math.cos(rad)}
                  x2={50 + r2 * Math.sin(rad)}
                  y2={50 - r2 * Math.cos(rad)}
                  stroke="rgba(255,255,255,0.35)"
                  strokeWidth={major ? '2' : '1'}
                />
              );
            })}
            <circle
              cx="50" cy="50" r="36"
              fill="none"
              stroke={ringColor}
              strokeWidth="5"
              strokeLinecap="round"
              strokeDasharray={RING_CIRC}
              strokeDashoffset={strokeOffset}
              transform="rotate(-90 50 50)"
            />
            <line
              x1="50" y1="50" x2="50" y2="21"
              stroke="#e2e8f0" strokeWidth="2.2" strokeLinecap="round"
              transform={`rotate(${handDeg} 50 50)`}
            />
            <circle cx="50" cy="50" r="3.5" fill={ringColor} />
          </svg>
          <div className="hc-inst-meta">
            <div className="hc-inst-val">{remaining.toFixed(1)}s</div>
            <div className="hc-inst-sub">{timerMode} · {totalSec}s</div>
            {statusLabel !== 'READY' && (
              <div className="hc-inst-sub" style={{ color: ringColor, fontWeight: 700, fontSize: '0.52rem', letterSpacing: '0.04em' }}>
                {statusLabel}
              </div>
            )}
            {data.params?.timer_id && (
              <div className="hc-inst-tag">{String(data.params.timer_id).slice(0, 14)}</div>
            )}
          </div>
        </div>
      ) : (
        <div className="hc-inst-digital">
          <div className={`hc-inst-led-num ${isActiveCountdown && remaining > 0 ? 'is-running' : ''}`} style={isBgArmed && remaining > 0 ? { color: '#fbbf24' } : undefined}>
            {fmtDigital(remaining)}
          </div>
          <div className="hc-inst-bar-bg">
            <div
              className={`hc-inst-bar-fill ${isActiveCountdown && remaining > 0 ? 'is-running' : ''}`}
              style={{ width: `${frac * 100}%`, ...(isBgArmed && remaining > 0 ? { background: '#f59e0b' } : {}) }}
            />
          </div>
          <div className="hc-inst-sub-row">
            <span>{timerMode}</span>
            <span>{statusLabel}</span>
          </div>
        </div>
      )}
    </div>
  );
}
