import React from 'react';
import LogicBuilderField from './LogicBuilderField.jsx';

export function SwitchBranchEditor({ params, setParam, renderVarPicker }) {
  const rawB = params.branches;
  const keys = Array.isArray(rawB)
    ? rawB.map(x => String(x))
    : (rawB && typeof rawB === 'object' ? Object.keys(rawB) : []);

  return (
    <>
      <hr className="hc-divider" />
      <div className="hc-field">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
          <label style={{ marginBottom: 0 }}>Expression to Match</label>
          {renderVarPicker('expression')}
        </div>
        <input
          type="text"
          value={params.expression ?? ''}
          onChange={e => setParam('expression', e.target.value)}
          placeholder="e.g. {{ mode }} or {{ trigger.payload.label }}"
          style={{ fontFamily: 'monospace' }}
        />
      </div>
      <div className="hc-field">
        <label>Cases (dynamic output pins + Default)</label>
        {keys.map((caseKey, i) => (
          <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 6, alignItems: 'center' }}>
            <input
              type="text"
              value={caseKey}
              placeholder={`case_${i + 1}`}
              onChange={e => {
                const newKey = e.target.value;
                const nextMap = {};
                keys.forEach((k, idx) => {
                  const rk = idx === i ? newKey : k;
                  if (rk) nextMap[rk] = (rawB && typeof rawB === 'object' && !Array.isArray(rawB)) ? (rawB[k] ?? null) : null;
                });
                setParam('branches', nextMap);
              }}
              style={{ flex: 1, fontFamily: 'monospace' }}
            />
            <button
              type="button"
              onClick={() => {
                const nextMap = {};
                keys.forEach((k, idx) => {
                  if (idx !== i) nextMap[k] = (rawB && typeof rawB === 'object' && !Array.isArray(rawB)) ? (rawB[k] ?? null) : null;
                });
                setParam('branches', nextMap);
              }}
              style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer' }}
            ><i className="fas fa-trash" /></button>
          </div>
        ))}
        <button
          type="button"
          className="hc-btn secondary"
          onClick={() => {
            const nextMap = (rawB && typeof rawB === 'object' && !Array.isArray(rawB)) ? { ...rawB } : {};
            let n = keys.length + 1;
            while (`case_${n}` in nextMap) n++;
            nextMap[`case_${n}`] = null;
            setParam('branches', nextMap);
          }}
          style={{ width: '100%' }}
        ><i className="fas fa-plus" style={{ marginRight: 5 }} /> Add Case</button>
      </div>
    </>
  );
}

export function IfElseBranchEditor({ params, setParam, allVariables }) {
  const branches = Array.isArray(params.branches) ? params.branches : [];
  return (
    <>
      <hr className="hc-divider" />
      <div className="hc-field">
        <label>Branches (If / Elif)</label>
        {branches.map((branchCond, i) => (
          <div key={i} style={{ border: '1px solid rgba(255,255,255,0.1)', padding: 10, borderRadius: 6, marginBottom: 10, background: 'rgba(0,0,0,0.2)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
              <strong style={{ color: '#00d4ff', fontSize: '0.8rem' }}>{i === 0 ? 'IF' : `ELIF ${i}`}</strong>
              <button
                type="button"
                onClick={() => {
                  const next = [...branches];
                  next.splice(i, 1);
                  setParam('branches', next);
                }}
                style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer' }}
              ><i className="fas fa-trash" /></button>
            </div>
            <LogicBuilderField
              value={branchCond}
              onChange={(v) => {
                const next = [...branches];
                next[i] = v;
                setParam('branches', next);
              }}
              allVariables={allVariables}
            />
          </div>
        ))}
        <button
          type="button"
          className="hc-btn secondary"
          onClick={() => setParam('branches', [...branches, ''])}
          style={{ width: '100%' }}
        >
          <i className="fas fa-plus" style={{ marginRight: 5 }} /> Add Branch
        </button>
      </div>
    </>
  );
}
