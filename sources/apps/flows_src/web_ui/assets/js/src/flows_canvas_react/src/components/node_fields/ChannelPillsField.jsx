import React, { useState, useEffect, useMemo } from 'react';

export default function ChannelPillsField({ label, value, onChange, options, emptyHint }) {
  const [available, setAvailable] = useState(Array.isArray(options) ? options : []);
  const [loading, setLoading] = useState(!Array.isArray(options));

  useEffect(() => {
    if (Array.isArray(options)) {
      setAvailable(options);
      setLoading(false);
      return;
    }
    fetch('/api/flows/channels')
      .then(r => r.json())
      .then(data => {
        if (data.ok && Array.isArray(data.channels)) setAvailable(data.channels);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [options]);

  const selected = useMemo(() => {
    if (Array.isArray(value)) return value.map(v => String(v).trim()).filter(Boolean);
    if (typeof value === 'string') return value.split(',').map(v => v.trim()).filter(Boolean);
    return [];
  }, [value]);

  const toggle = (cid) => {
    const next = selected.includes(cid)
      ? selected.filter(x => x !== cid)
      : [...selected, cid];
    onChange(next.join(', '));
  };

  return (
    <div className="hc-field">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
        <label style={{ marginBottom: 0 }}>{label}</label>
        {available.length > 0 && (
          <button
            type="button"
            style={{
              border: 'none', background: 'transparent', color: 'rgba(56,189,248,0.85)',
              fontSize: '0.6rem', cursor: 'pointer', padding: 0,
            }}
            onClick={() => onChange(selected.length === available.length ? '' : available.map(c => c.id).join(', '))}
          >
            {selected.length === available.length ? 'Clear' : 'All'}
          </button>
        )}
      </div>
      {loading ? (
        <div style={{ fontSize: '0.65rem', opacity: 0.5 }}>Loading channels…</div>
      ) : (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
          {available.map(ch => {
            const on = selected.includes(ch.id);
            return (
              <button
                key={ch.id}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(ch.id)}
                title={ch.id}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                  padding: '4px 8px', borderRadius: 999,
                  fontSize: '0.64rem', fontWeight: 600, cursor: 'pointer',
                  border: `1px solid ${on ? '#38bdf8' : 'rgba(255,255,255,0.14)'}`,
                  background: on ? 'rgba(56,189,248,0.2)' : 'rgba(255,255,255,0.04)',
                  color: on ? '#e0f2fe' : 'rgba(255,255,255,0.55)',
                  transition: 'all 0.14s ease',
                }}
              >
                <i className={`fas ${ch.icon || 'fa-paper-plane'}`} style={{ fontSize: '0.6rem' }} />
                <span>{ch.label}</span>
              </button>
            );
          })}
        </div>
      )}
      {selected.length === 0 && !loading && (
        <div style={{ fontSize: '0.58rem', opacity: 0.5, marginTop: 4 }}>
          {emptyHint || 'No channel selected — defaults to Companion rule default.'}
        </div>
      )}
    </div>
  );
}
