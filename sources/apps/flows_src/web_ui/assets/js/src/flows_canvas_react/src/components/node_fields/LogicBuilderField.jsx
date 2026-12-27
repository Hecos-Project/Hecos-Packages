import React, { useState } from 'react';

export default function LogicBuilderField({ value, onChange, allVariables }) {
  const [v1, setV1] = useState('');
  const [op, setOp] = useState('==');
  const [v2, setV2] = useState('');

  const handleUpdate = (newV1, newOp, newV2) => {
    setV1(newV1); setOp(newOp); setV2(newV2);
    if (!newV1) return;

    let formattedV2 = newV2;
    if (newV2 && isNaN(Number(newV2))) {
      formattedV2 = `'${newV2}'`;
    }

    onChange(`{{ ${newV1} }} ${newOp} ${formattedV2}`);
  };

  return (
    <div className="hc-field" style={{ marginBottom: 15 }}>
      <label style={{ color: 'var(--accent)', fontWeight: 'bold' }}>
        <i className="fas fa-magic" style={{ marginRight: 6 }}></i> Logic Builder
      </label>
      <div style={{ display: 'flex', gap: '6px', padding: '12px', background: 'rgba(0, 212, 255, 0.05)', border: '1px solid rgba(0, 212, 255, 0.2)', borderRadius: '6px', marginBottom: '8px' }}>
        <select style={{ flex: 2, minWidth: '80px' }} value={v1} onChange={e => handleUpdate(e.target.value, op, v2)}>
          <option value="">— Variable —</option>
          {allVariables.map(v => <option key={v} value={v}>{v}</option>)}
        </select>
        <select style={{ flex: 1, minWidth: '45px' }} value={op} onChange={e => handleUpdate(v1, e.target.value, v2)}>
          <option value="==">==</option>
          <option value="!=">!=</option>
          <option value=">">&gt;</option>
          <option value="<">&lt;</option>
          <option value=">=">&gt;=</option>
          <option value="<=">&lt;=</option>
        </select>
        <input type="text" style={{ flex: 2, minWidth: '70px' }} value={v2} onChange={e => handleUpdate(v1, op, e.target.value)} placeholder="Value..." />
      </div>
      <label style={{ fontSize: '0.75rem', opacity: 0.8 }}>Generated Expression (Editable)</label>
      <input type="text" value={value ?? ''} onChange={e => onChange(e.target.value)} placeholder="e.g. {{ var }} > 5" style={{ fontFamily: 'monospace' }} />
    </div>
  );
}
