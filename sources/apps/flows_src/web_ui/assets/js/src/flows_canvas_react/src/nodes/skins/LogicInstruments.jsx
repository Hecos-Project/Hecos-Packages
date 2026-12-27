import React, { useEffect, useState } from 'react';

function parseMinutes(raw, fallback) {
  const s = String(raw || '').trim();
  const m = s.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallback;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return fallback;
  return hh * 60 + mm;
}

export function TimeWindowInstrument({ data }) {
  const [nowMin, setNowMin] = useState(() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  });

  useEffect(() => {
    const id = setInterval(() => {
      const d = new Date();
      setNowMin(d.getHours() * 60 + d.getMinutes());
    }, 30000);
    return () => clearInterval(id);
  }, []);

  const startStr = String(data.params?.start_time || '08:00');
  const endStr = String(data.params?.end_time || '22:00');
  const startM = parseMinutes(startStr, 480);
  const endM = parseMinutes(endStr, 1320);

  const isAllDay = startM === endM;
  const inside = isAllDay
    ? true
    : startM < endM
      ? (nowMin >= startM && nowMin < endM)
      : (nowMin >= startM || nowMin < endM);

  const circ = 2 * Math.PI * 36;
  const spanM = isAllDay ? 1440 : ((endM - startM + 1440) % 1440);
  const arcLen = (spanM / 1440) * circ;
  const startDeg = (startM / 1440) * 360 - 90;
  const nowDeg = (nowMin / 1440) * 360;
  const hh = String(Math.floor(nowMin / 60)).padStart(2, '0');
  const mm = String(nowMin % 60).padStart(2, '0');

  return (
    <div className="hc-inst-row">
      <svg viewBox="0 0 100 100" className="hc-inst-svg-sm" aria-label="24-hour window">
        <circle cx="50" cy="50" r="36" fill="rgba(0,0,0,0.45)" stroke="rgba(255,255,255,0.12)" strokeWidth="8" />
        <circle
          cx="50" cy="50" r="36" fill="none"
          stroke={inside ? '#22c55e' : '#f59e0b'}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={`${arcLen} ${circ}`}
          transform={`rotate(${startDeg} 50 50)`}
        />
        <line
          x1="50" y1="50" x2="50" y2="18"
          stroke="#fde047" strokeWidth="2.2" strokeLinecap="round"
          transform={`rotate(${nowDeg} 50 50)`}
        />
        <circle cx="50" cy="50" r="3.5" fill="#fde047" />
        <text x="50" y="68" textAnchor="middle" fill="#e2e8f0" fontSize="11" fontFamily="monospace" fontWeight="700">
          {hh}:{mm}
        </text>
      </svg>
      <div className="hc-inst-meta">
        <div className={`hc-inst-pill ${inside ? 'is-ok' : 'is-warn'}`}>
          {inside ? 'INSIDE' : 'OUTSIDE'}
        </div>
        <div className="hc-inst-sub">{startStr} → {endStr}</div>
        {data.params?.days && (
          <div className="hc-inst-tag">{String(data.params.days).slice(0, 16)}</div>
        )}
      </div>
    </div>
  );
}

export function DebounceInstrument({ data }) {
  const mode = String(data.params?.mode || 'leading').toLowerCase();
  const win = data.params?.window_seconds ?? 5;
  const active = data.execState === 'running';
  const passed = data.execState === 'done';

  return (
    <div className="hc-inst-scope">
      <div className="hc-inst-sub-row">
        <span>IN (raw)</span>
        <span>{mode} · {win}s</span>
      </div>
      <svg viewBox="0 0 180 24" className="hc-inst-wave" aria-label="Debounce waveform">
        <line x1="0" y1="21" x2="180" y2="21" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
        <rect x="10" y="3" width="6" height="18" rx="1.5" fill="#38bdf8" />
        <rect x="24" y="10" width="5" height="11" rx="1.5" fill="#f59e0b" opacity="0.7" />
        <rect x="36" y="10" width="5" height="11" rx="1.5" fill="#f59e0b" opacity="0.6" />
        <rect x="48" y="10" width="5" height="11" rx="1.5" fill="#f59e0b" opacity="0.5" />
        <path d="M 74 12 L 96 12" stroke="rgba(255,255,255,0.28)" strokeWidth="1.5" strokeDasharray="3 2" />
        <rect
          x="108" y="3" width="12" height="18" rx="2"
          fill={passed || active ? '#22c55e' : 'rgba(34,197,94,0.45)'}
        />
        <line x1="128" y1="21" x2="174" y2="21" stroke="rgba(34,197,94,0.28)" strokeWidth="2" />
      </svg>
    </div>
  );
}

export function WaitUntilInstrument({ data }) {
  const isRunning = data.execState === 'running';
  const matched = data.execState === 'done';
  const waitType = String(data.params?.wait_type || 'event').toLowerCase();
  const target = waitType === 'time'
    ? (data.params?.until_time || 'HH:MM')
    : (data.params?.topic || 'event.topic');

  return (
    <div className="hc-inst-row">
      <svg viewBox="0 0 100 100" className="hc-inst-svg-sm" aria-label="Wait until radar">
        <circle cx="50" cy="50" r="42" fill="rgba(0,0,0,0.45)" stroke="rgba(255,255,255,0.14)" strokeWidth="1.5" />
        <circle cx="50" cy="50" r="28" fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="1" strokeDasharray="3 3" />
        <circle cx="50" cy="50" r="14" fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="1" />
        <circle
          cx="50" cy="50" r="38" fill="none"
          stroke={isRunning ? '#a855f7' : '#38bdf8'} strokeWidth="1.5"
          className={isRunning ? 'hc-radar-pulse' : ''}
        />
        <g className={`hc-radar-sweep ${isRunning ? 'is-fast' : ''}`}>
          <path d="M50 50 L50 10 A40 40 0 0 1 78 22 Z" fill={isRunning ? 'rgba(168,85,247,0.3)' : 'rgba(56,189,248,0.16)'} />
          <line x1="50" y1="50" x2="50" y2="10" stroke={isRunning ? '#c084fc' : '#38bdf8'} strokeWidth="1.8" />
        </g>
        <circle cx="68" cy="34" r="4" fill="#22c55e" opacity={matched ? 1 : 0.35} />
      </svg>
      <div className="hc-inst-meta">
        <div className="hc-inst-val" style={{ fontSize: '0.68rem' }}>
          {isRunning ? 'SCANNING' : matched ? 'MATCHED' : 'ARMED'}
        </div>
        <div className="hc-inst-sub" title={target}>{String(target).slice(0, 16)}</div>
        <div className="hc-inst-tag">max {data.params?.timeout_seconds ?? 60}s</div>
      </div>
    </div>
  );
}

export function GateInstrument({ data, isOr = false }) {
  const conds = Array.isArray(data.params?.conditions) ? data.params.conditions : [];
  const lastBranch = String(data.lastBranch || '');
  const isTrue = lastBranch.includes('true');
  const isFalse = lastBranch.includes('false');

  return (
    <div className="hc-inst-scope">
      <svg viewBox="0 0 180 56" className="hc-inst-wave" style={{ height: 48 }} aria-label="Logic gate circuit">
        <line x1="8" y1="18" x2="62" y2="18" stroke="rgba(255,255,255,0.35)" strokeWidth="2" />
        <line x1="8" y1="38" x2="62" y2="38" stroke="rgba(255,255,255,0.35)" strokeWidth="2" />
        <rect x="62" y="10" width="44" height="36" rx="8" fill="rgba(0,0,0,0.5)" stroke="#f59e0b" strokeWidth="1.8" />
        <text x="84" y="33" textAnchor="middle" fill="#fcd34d" fontSize="13" fontWeight="700" fontFamily="monospace">
          {isOr ? '≥1' : '&'}
        </text>
        <path d="M 106 21 L 166 14" stroke={isTrue ? '#22c55e' : 'rgba(255,255,255,0.18)'} strokeWidth={isTrue ? '3' : '1.8'} fill="none" />
        <path d="M 106 35 L 166 42" stroke={isFalse ? '#ef4444' : 'rgba(255,255,255,0.18)'} strokeWidth={isFalse ? '3' : '1.8'} fill="none" />
        <circle cx="170" cy="14" r="3.5" fill={isTrue ? '#22c55e' : 'rgba(255,255,255,0.2)'} />
        <circle cx="170" cy="42" r="3.5" fill={isFalse ? '#ef4444' : 'rgba(255,255,255,0.2)'} />
      </svg>
      <div className="hc-inst-sub-row">
        <span>{conds.length} condition{conds.length === 1 ? '' : 's'}</span>
        <span>{isTrue ? 'TRUE' : isFalse ? 'FALSE' : 'READY'}</span>
      </div>
    </div>
  );
}

export function ActivityBarsInstrument({ active = false, color = '#c084fc', label = 'READY' }) {
  return (
    <div className={`hc-inst-bars ${active ? 'is-live' : ''}`}>
      {[0, 1, 2, 3, 4].map(i => (
        <span key={i} className="hc-inst-bar" style={{ background: color, animationDelay: `${i * 0.12}s` }} />
      ))}
      <span className="hc-inst-bars-lbl">{label}</span>
    </div>
  );
}
