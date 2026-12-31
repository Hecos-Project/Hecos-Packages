import React from 'react';
import { BaseNode } from './BaseNode.jsx';
import { useNodeSkin } from './skins/NodeSkinContext.jsx';
import { TimerInstrument } from './skins/TimerInstrument.jsx';
import {
  TimeWindowInstrument,
  DebounceInstrument,
  WaitUntilInstrument,
  GateInstrument,
  ActivityBarsInstrument,
} from './skins/LogicInstruments.jsx';

const CHANNEL_ICONS = {
  voice_tts:         { icon: 'fa-volume-high',    label: 'Voice TTS' },
  webui_toast:       { icon: 'fa-bell',           label: 'Toast' },
  webui_chat:        { icon: 'fa-comment-dots',   label: 'Chat' },
  presenter_feed:    { icon: 'fa-chalkboard-user', label: 'Presenter' },
  os_tray:           { icon: 'fa-desktop',        label: 'OS Tray' },
  notifications_ext: { icon: 'fa-paper-plane',    label: 'External' },
};

export function ActionNode({ data, selected }) {
  const isCompanion = data.action === 'COMPANION__announce';
  let chList = [];
  if (isCompanion) {
    const raw = data.params?.channels;
    if (Array.isArray(raw)) chList = raw.map(x => String(x).trim()).filter(Boolean);
    else if (typeof raw === 'string' && raw.trim()) chList = raw.split(',').map(x => x.trim()).filter(Boolean);
  }
  return (
    <BaseNode
      data={data}
      selected={selected}
      headerColor="#0c4a6e"
      showInputHandle={true}
      showOutputHandle={true}
    >
      {chList.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
          {chList.map(cid => {
            const meta = CHANNEL_ICONS[cid] || { icon: 'fa-paper-plane', label: cid };
            return (
              <span
                key={cid}
                title={meta.label}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 3,
                  padding: '2px 5px', borderRadius: 999,
                  fontSize: '0.55rem', fontWeight: 600,
                  background: 'rgba(56,189,248,0.16)',
                  border: '1px solid rgba(56,189,248,0.38)',
                  color: '#7dd3fc',
                }}
              >
                <i className={`fas ${meta.icon}`} />
              </span>
            );
          })}
        </div>
      )}
    </BaseNode>
  );
}

export function TriggerNode({ data, selected }) {
  const isControlStart = data.action === 'CONTROL__start';
  return (
    <BaseNode
      data={data}
      selected={selected}
      headerColor={isControlStart ? '#1e3a8a' : '#3b0764'}
      showInputHandle={!isControlStart}
      showOutputHandle={true}
    />
  );
}

export function LogicNode({ data, selected }) {
  const skin = useNodeSkin();
  const method = data.action?.split('__')[1] || '';

  if (method === 'if_else') {
    const branches = Array.isArray(data.params?.branches) ? data.params.branches : [];
    let customHandles = [];
    if (branches.length > 0) {
      customHandles = branches.map((_, i) => ({
        id: `branch_${i}`,
        label: i === 0 ? 'If' : `Elif ${i}`,
        color: '#22c55e'
      }));
      customHandles.push({ id: 'false', label: 'Else', color: '#ef4444' });
    } else {
      // Legacy: old schema with condition string
      customHandles = [
        { id: 'true', label: 'True', color: '#22c55e' },
        { id: 'false', label: 'False', color: '#ef4444' }
      ];
    }

    return (
      <BaseNode
        data={data}
        selected={selected}
        headerColor="#78350f"
        showInputHandle={true}
        showOutputHandle={false}
        customHandles={customHandles}
      />
    );
  }

  const hasBranches = ['switch', 'and_gate', 'or_gate', 'wait_until', 'time_window', 'debounce'].includes(method);
  let instChild = null;
  if (skin === 'instrument') {
    if (method === 'timer') instChild = <TimerInstrument data={data} />;
    else if (method === 'time_window') instChild = <TimeWindowInstrument data={data} />;
    else if (method === 'debounce') instChild = <DebounceInstrument data={data} />;
    else if (method === 'wait_until') instChild = <WaitUntilInstrument data={data} />;
    else if (method === 'and_gate') instChild = <GateInstrument data={data} isOr={false} />;
    else if (method === 'or_gate') instChild = <GateInstrument data={data} isOr={true} />;
  }

  return (
    <BaseNode
      data={data}
      selected={selected}
      headerColor="#78350f"
      showInputHandle={true}
      showOutputHandle={!hasBranches}
      showTrueOutput={hasBranches}
      showFalseOutput={hasBranches}
    >
      {instChild}
    </BaseNode>
  );
}

export function AINode({ data, selected }) {
  const skin = useNodeSkin();
  const promptPreview = data.params?.prompt
    ? String(data.params.prompt).slice(0, 40) + (data.params.prompt.length > 40 ? '…' : '')
    : null;
  return (
    <BaseNode
      data={data}
      selected={selected}
      headerColor="#581c87"
      showInputHandle={true}
      showOutputHandle={true}
    >
      {promptPreview && (
        <div style={{
          marginTop: 4,
          padding: '4px 6px',
          background: 'rgba(192,38,211,0.1)',
          borderRadius: 4,
          fontSize: '0.62rem',
          color: 'rgba(232,121,249,0.8)',
          fontStyle: 'italic',
        }}>
          "{promptPreview}"
        </div>
      )}
      {skin === 'instrument' && (
        <ActivityBarsInstrument
          active={data.execState === 'running'}
          color="#c084fc"
          label={data.execState === 'running' ? 'THINKING' : 'LLM READY'}
        />
      )}
    </BaseNode>
  );
}

export function HttpNode({ data, selected }) {
  const method = data.params?.method || 'GET';
  const url = data.params?.url ? String(data.params.url).slice(0, 30) : '';
  return (
    <BaseNode
      data={data}
      selected={selected}
      headerColor="#134e4a"
      showInputHandle={true}
      showOutputHandle={true}
    >
      {(method || url) && (
        <div style={{
          marginTop: 4,
          display: 'flex',
          gap: 6,
          alignItems: 'center',
          fontSize: '0.62rem',
        }}>
          <span style={{
            background: '#0e7490', color: '#fff',
            borderRadius: 3, padding: '1px 5px', fontWeight: 700, fontSize: '0.58rem',
          }}>{method}</span>
          <span style={{ color: 'rgba(20,184,166,0.7)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {url}
          </span>
        </div>
      )}
    </BaseNode>
  );
}

export function DelayNode({ data, selected }) {
  const skin = useNodeSkin();
  const secs = data.params?.seconds ?? '';
  return (
    <BaseNode
      data={data}
      selected={selected}
      headerColor="#1e1b4b"
      showInputHandle={true}
      showOutputHandle={true}
    >
      {skin === 'instrument' ? (
        <TimerInstrument data={data} />
      ) : (
        secs !== '' && (
          <div style={{ marginTop: 4, color: 'rgba(129,140,248,0.8)', fontSize: '0.68rem', fontWeight: 600 }}>
            {secs}s
          </div>
        )
      )}
    </BaseNode>
  );
}

export function VarNode({ data, selected }) {
  return (
    <BaseNode
      data={data}
      selected={selected}
      headerColor="#14532d"
      showInputHandle={true}
      showOutputHandle={true}
    />
  );
}
