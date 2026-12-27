import React, { useState, useEffect } from 'react';

export default function FlowPickerField({ label, value, onChange }) {
  const [flows, setFlows] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/flows/list')
      .then(r => r.json())
      .then(data => {
        if (data.ok && data.flows) {
          setFlows(data.flows.sort((a, b) => a.name.localeCompare(b.name)));
        }
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  return (
    <div className="hc-field">
      <label>{label}</label>
      <select value={value || ''} onChange={e => onChange(e.target.value)}>
        <option value="">-- Select a flow --</option>
        {loading && <option disabled>Loading...</option>}
        {flows.map(f => <option key={f.id} value={f.id}>{f.name} ({f.id})</option>)}
        {value && !flows.find(f => f.id === value) && <option value={value}>{value} (Not found)</option>}
      </select>
    </div>
  );
}
