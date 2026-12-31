import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import SoundField from './node_fields/SoundField.jsx';
import FlowPickerField from './node_fields/FlowPickerField.jsx';
import ChannelPillsField from './node_fields/ChannelPillsField.jsx';
import GlobalPresetField from './node_fields/GlobalPresetField.jsx';
import LogicBuilderField from './node_fields/LogicBuilderField.jsx';
import EventBusTriggerField from './node_fields/EventBusTriggerField.jsx';
import { buildDefaultParams, resolveParamDefault } from '../utils/paramDefaults.js';
import { useEditPanelResize } from '../hooks/useEditPanelResize.js';
import { FlowIcon, getActionIconSpec } from '../utils/flowIcons.jsx';

/**
 * Node Edit Panel — slides in from right when a node is double-clicked.
 * Shows a dynamic form generated from the action's params definition in the catalog.
 */
export default function NodeEditPanel({ node, catalog, allNodeIds, allVariables, onSave, onClose }) {
  const data = node.data || {};
  const [stepId, setStepId] = useState(data.stepId || node.id || '');
  const [action, setAction] = useState(data.action || '');
  const [params, setParams] = useState(data.params || {});
  const [outputAs, setOutputAs] = useState(data.outputAs || '');
  const [dependsOn, setDependsOn] = useState((data.dependsOn || []).join(', '));
  const [disableMode, setDisableMode] = useState(data.disableMode || (action === 'CONTROL__start' ? 'stop' : 'skip'));
  const panelRef = useRef(null);
  const { width: panelWidth, isResizing, onResizePointerDown, onResizeDoubleClick } = useEditPanelResize();

  const bringToFront = () => {
    if (panelRef.current && typeof window.flowsBringToFront === 'function') {
      window.flowsBringToFront(panelRef.current);
    }
  };

  useEffect(() => {
    bringToFront();
  }, [node?.id]);

  // Flat list of all actions
  const allActions = useMemo(() =>
    Object.values(catalog).flat().sort((a, b) => a.name.localeCompare(b.name)),
    [catalog]
  );

  // Current action definition
  const actionDef = useMemo(() =>
    allActions.find(a => a.name === action),
    [allActions, action]
  );

  // When action or catalog definition changes, populate missing params from real defaults
  useEffect(() => {
    if (!actionDef) return;
    setParams(prev => buildDefaultParams(actionDef, prev));
  }, [action, actionDef]);

  const setParam = (key, value) => {
    setParams(p => ({ ...p, [key]: value }));
  };

  const handleSave = () => {
    const depsArray = dependsOn.split(',').map(s => s.trim()).filter(Boolean);
    const finalStepId = stepId.trim() || node.id;
    if (finalStepId !== node.id && allNodeIds.includes(finalStepId)) {
      if (window.toast) window.toast('error', `Step ID '${finalStepId}' is already in use.`);
      else if (window.flowsAlert) window.flowsAlert({ title: 'Duplicate Step ID', error: true, message: `Step ID '${finalStepId}' is already in use.` });
      return;
    }
    const normalizedParams = { ...params };
    if (actionDef?.params) {
      for (const [k, typeDesc] of Object.entries(actionDef.params)) {
        const tl = String(typeDesc || '').toLowerCase();
        if ((tl.includes('number') || tl.includes('integer') || tl.includes('seconds')) && normalizedParams[k] === '') {
          normalizedParams[k] = resolveParamDefault(k, typeDesc, actionDef.param_defaults);
        }
      }
    }
    onSave(node.id, {
      stepId: finalStepId,
      action,
      params: normalizedParams,
      outputAs: outputAs.trim(),
      dependsOn: depsArray,
      disableMode,
      icon: actionDef?.icon || data.icon || getActionIconSpec(action).cls,
      description: actionDef?.description || data.description || '',
    });
  };

  const renderVarPicker = (key) => {
    const hasVars = allVariables && allVariables.length > 0;
    return (
      <select
        style={{
          width: 'auto', padding: '2px 4px', fontSize: '0.6rem',
          background: 'rgba(255,255,255,0.08)', color: 'rgba(0,212,255,0.8)',
          border: 'none', borderRadius: '4px', outline: 'none',
          cursor: hasVars ? 'pointer' : 'not-allowed',
          opacity: hasVars ? 1 : 0.4
        }}
        value=""
        onChange={e => { if (e.target.value) { setParam(key, (params[key] || '') + `{{ ${e.target.value} }}`); } }}
        title="Insert Variable"
        disabled={!hasVars}
      >
        <option value="" disabled>+ {'{}'}</option>
        {hasVars ? (
          allVariables.map(v => <option key={v} value={v}>{v}</option>)
        ) : (
          <option value="" disabled>(No output_as nodes)</option>
        )}
      </select>
    );
  };

  const renderParamField = (key, typeDesc) => {
    const t = String(typeDesc).toLowerCase();
    const val = params[key];
    const fallbackVal = resolveParamDefault(key, typeDesc, actionDef?.param_defaults);
    const label = key.replace(/_/g, ' ');

    if (key === 'sound' || t.includes('sound file')) {
      return <SoundField key={key} label={label} value={val} onChange={(v) => setParam(key, v)} />;
    }

    if (action === 'FLOWS__run_flow' && key === 'flow_id') {
      return <FlowPickerField key={key} label={label} value={val} onChange={(v) => setParam(key, v)} />;
    }

    if (key === 'global_preset' || t.includes('global_preset')) {
      return <GlobalPresetField key={key} label="Global Preset (Soul / Voice / AI)" value={val} onChange={(v) => setParam(key, v)} />;
    }

    if (key === 'channels' || t.startsWith('channels')) {
      return <ChannelPillsField key={key} label="Delivery Channels" value={val} onChange={(v) => setParam(key, v)} />;
    }

    if (t.includes('select:')) {
      const optionsStr = t.split('select:')[1].split(' ')[0];
      const options = optionsStr.split('|');
      const currentVal = val ?? fallbackVal ?? options[0];
      return (
        <div className="hc-field" key={key}>
          <label>{label}</label>
          <select value={currentVal} onChange={e => setParam(key, e.target.value)}>
            {options.map(opt => <option key={opt || '__empty__'} value={opt}>{opt || 'Inherit Default'}</option>)}
          </select>
        </div>
      );
    }

    if (t.includes('bool')) {
      return (
        <div className="hc-field" key={key}>
          <label>{label}</label>
          <select value={String(val ?? fallbackVal)} onChange={e => setParam(key, e.target.value === 'true')}>
            <option value="true">true</option>
            <option value="false">false</option>
          </select>
        </div>
      );
    }
    if (t.includes('number') || t.includes('integer') || t.includes('seconds')) {
      return (
        <div className="hc-field" key={key}>
          <label>{label} <span style={{ opacity: 0.4, fontSize: '0.6rem' }}>{typeDesc}</span></label>
          <input
            type="number"
            step="any"
            value={val ?? fallbackVal}
            onChange={e => setParam(key, e.target.value === '' ? '' : Number(e.target.value))}
          />
        </div>
      );
    }
    if (t.includes('dict') || t.includes('object') || t.includes('list')) {
      return (
        <div className="hc-field" key={key}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
            <label style={{ marginBottom: 0 }}>{label} <span style={{ opacity: 0.4, fontSize: '0.6rem' }}>JSON</span></label>
            {renderVarPicker(key)}
          </div>
          <textarea
            rows={3}
            value={typeof val === 'object' ? JSON.stringify(val, null, 2) : val}
            onChange={e => {
              try { setParam(key, JSON.parse(e.target.value)); }
              catch { setParam(key, e.target.value); }
            }}
          />
        </div>
      );
    }
    const isLong = ['template', 'prompt', 'body', 'text', 'message', 'description'].includes(key);
    return (
      <div className="hc-field" key={key}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
          <label style={{ marginBottom: 0 }}>{label} <span style={{ opacity: 0.4, fontSize: '0.6rem' }}>{typeDesc.split(' ')[0]}</span></label>
          {renderVarPicker(key)}
        </div>
        {isLong
          ? <textarea rows={3} value={val ?? ''} onChange={e => setParam(key, e.target.value)} />
          : <input type="text" value={val ?? ''} onChange={e => setParam(key, e.target.value)} placeholder={typeDesc} />
        }
      </div>
    );
  };

  const panelEl = (
    <div
      ref={panelRef}
      className={`hc-edit-panel${isResizing ? ' is-resizing' : ''}`}
      style={{ width: `${panelWidth}px` }}
      onMouseDown={bringToFront}
    >
      <div
        className={`hc-edit-panel-resizer${isResizing ? ' is-resizing' : ''}`}
        role="separator"
        aria-orientation="vertical"
        title="Drag to resize Edit Node · Double-click to reset"
        onPointerDown={onResizePointerDown}
        onDoubleClick={onResizeDoubleClick}
      />
      <div className="hc-edit-panel-header">
        <h3 style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
          <FlowIcon action={action} icon={actionDef?.icon || data.icon} size="0.9rem" />
          <span>Edit Node</span>
        </h3>
        <button className="close-btn" onClick={onClose}>
          <i className="fas fa-times" />
        </button>
      </div>

      <div className="hc-edit-panel-body">
        {action.startsWith('SUBFLOW__') && (
          <div style={{
            display: 'flex', alignItems: 'center', gap: 6,
            padding: '6px 9px', borderRadius: 6, marginBottom: 4,
            background: 'rgba(14,165,233,0.12)', border: '1px solid rgba(14,165,233,0.35)',
            fontSize: '0.68rem', color: '#7dd3fc',
          }}>
            <i className="fas fa-puzzle-piece" />
            <span>Reusable Subflow: <strong>{action.slice(9)}</strong></span>
          </div>
        )}
        <div className="hc-field">
          <label>Step ID</label>
          <input
            type="text"
            value={stepId}
            onChange={e => setStepId(e.target.value)}
            placeholder="unique_step_id"
          />
        </div>

        <div className="hc-field">
          <label>Action</label>
          <div className="hc-action-select">
            <select value={action} onChange={e => setAction(e.target.value)}>
              <option value="">— select action —</option>
              {Object.entries(
                allActions.reduce((acc, a) => {
                  const cat = a.name.split('__')[0];
                  if (!acc[cat]) acc[cat] = [];
                  acc[cat].push(a);
                  return acc;
                }, {})
              ).sort().map(([cat, acts]) => (
                <optgroup key={cat} label={cat}>
                  {acts.map(a => (
                    <option key={a.name} value={a.name}>
                      {a.name.replace(/^[^_]+__/, '')}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          {actionDef?.description && (
            <span style={{ fontSize: '0.62rem', color: 'rgba(255,255,255,0.3)', marginTop: 2 }}>
              {actionDef.description.slice(0, 100)}
            </span>
          )}
        </div>

        {action === 'TRIGGER__event_bus' ? (
          <>
            <hr className="hc-divider" />
            <EventBusTriggerField params={params} setParam={setParam} />
          </>
        ) : action === 'LOGIC__if_else' ? (
          <>
            <hr className="hc-divider" />
            <div className="hc-field">
              <label>Branches (If / Elif)</label>
              {(Array.isArray(params.branches) ? params.branches : []).map((branchCond, i) => (
                <div key={i} style={{ border: '1px solid rgba(255,255,255,0.1)', padding: 10, borderRadius: 6, marginBottom: 10, background: 'rgba(0,0,0,0.2)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
                    <strong style={{ color: '#00d4ff', fontSize: '0.8rem' }}>{i === 0 ? 'IF' : `ELIF ${i}`}</strong>
                    <button type="button" onClick={() => {
                      const newBranches = [...(Array.isArray(params.branches) ? params.branches : [])];
                      newBranches.splice(i, 1);
                      setParam('branches', newBranches);
                    }} style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer' }}><i className="fas fa-trash"></i></button>
                  </div>
                  <LogicBuilderField
                    value={branchCond}
                    onChange={(v) => {
                      const newBranches = [...(Array.isArray(params.branches) ? params.branches : [])];
                      newBranches[i] = v;
                      setParam('branches', newBranches);
                    }}
                    allVariables={allVariables}
                  />
                </div>
              ))}
              <button type="button" className="hc-btn secondary" onClick={() => {
                const newBranches = [...(Array.isArray(params.branches) ? params.branches : [])];
                newBranches.push('');
                setParam('branches', newBranches);
              }} style={{ width: '100%' }}>
                <i className="fas fa-plus" style={{ marginRight: 5 }}></i> Add Branch
              </button>
            </div>
          </>
        ) : (
          actionDef && Object.keys(actionDef.params || {}).length > 0 && (
            <>
              <hr className="hc-divider" />
              {Object.entries(actionDef.params).map(([key, typeDesc]) =>
                renderParamField(key, typeDesc)
              )}
            </>
          )
        )}

        <hr className="hc-divider" />

        {action !== 'LOGIC__set_variable' && action !== 'CONTROL__start' && (
          <div className="hc-field">
            <label>Output As (variable)</label>
            <input
              type="text"
              value={outputAs}
              onChange={e => setOutputAs(e.target.value)}
              placeholder="e.g. result_var"
            />
          </div>
        )}

        <div className="hc-field">
          <label>Disable Mode (when node is disabled)</label>
          <select value={disableMode} onChange={e => setDisableMode(e.target.value)}>
            <option value="skip">Skip (Bypass node, run children)</option>
            <option value="stop">Stop (Halt execution of this branch)</option>
          </select>
        </div>

        <div className="hc-field">
          <label>Depends On (comma-separated IDs)</label>
          <input
            type="text"
            value={dependsOn}
            onChange={e => setDependsOn(e.target.value)}
            placeholder="step1, step2"
          />
          {allNodeIds.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 5 }}>
              {allNodeIds.map(id => (
                <span
                  key={id}
                  onClick={() => {
                    const current = dependsOn.split(',').map(s => s.trim()).filter(Boolean);
                    if (!current.includes(id)) {
                      setDependsOn([...current, id].join(', '));
                    }
                  }}
                  style={{
                    fontSize: '0.6rem',
                    padding: '2px 6px',
                    background: 'rgba(255,255,255,0.06)',
                    borderRadius: 4,
                    cursor: 'pointer',
                    color: 'rgba(255,255,255,0.45)',
                    border: '1px solid rgba(255,255,255,0.08)',
                  }}
                  title={`Add ${id} to depends_on`}
                >
                  {id}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="hc-edit-panel-footer">
        <button className="hc-btn secondary" onClick={onClose}>Cancel</button>
        <button className="hc-btn primary" onClick={handleSave}>
          <i className="fas fa-check" style={{ marginRight: 5 }} />Save Node
        </button>
      </div>
    </div>
  );

  const portalHost = (typeof document !== 'undefined' && document.getElementById('canvas-wrap')) || (typeof document !== 'undefined' ? document.body : null);
  return portalHost ? createPortal(panelEl, portalHost) : panelEl;
}
