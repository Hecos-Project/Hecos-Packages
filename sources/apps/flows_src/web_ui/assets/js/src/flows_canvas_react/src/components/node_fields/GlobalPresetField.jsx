import React, { useState, useEffect } from 'react';

export default function GlobalPresetField({ label, value, onChange }) {
  const [presets, setPresets] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/flows/global-presets')
      .then(r => r.json())
      .then(data => {
        if (data.ok && Array.isArray(data.presets)) setPresets(data.presets);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  return (
    <div className="hc-field">
      <label>{label}</label>
      <select value={value || ''} onChange={e => onChange(e.target.value)}>
        <option value="">Use Flow / Active Global Preset (Default)</option>
        {loading && <option disabled>Loading presets…</option>}
        {presets.map(p => {
          const hint = [p.tts_engine, p.tts_voice].filter(Boolean).join(' · ');
          const star = p.is_active ? '★ ' : '';
          return (
            <option key={p.id} value={p.id}>
              {star}{p.name}{hint ? ` (${hint})` : ''}
            </option>
          );
        })}
        {value && !presets.find(p => p.id === value) && (
          <option value={value}>{value} (Not found)</option>
        )}
      </select>
    </div>
  );
}
