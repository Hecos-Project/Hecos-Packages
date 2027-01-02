import React from 'react';
import { Handle, Position } from '@xyflow/react';

export default function GroupNode({ id, data, selected }) {
  const isCollapsed = data.collapsed !== false;
  const childCount = Array.isArray(data.children) ? data.children.length : 0;
  const label = data.label || 'Group';
  const color = data.color || '#0ea5e9';
  const groupId = id || data.id;

  const handleOpen = (e) => {
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent('hecos-open-group', { detail: { id: groupId } }));
  };

  const handleToggle = (e) => {
    e.stopPropagation();
    if (window.toggleGroup) window.toggleGroup(groupId);
    else if (data.onToggle) data.onToggle(groupId);
    else window.dispatchEvent(new CustomEvent('hecos-toggle-group', { detail: { id: groupId } }));
  };

  return (
    <div className={`hc-group-node ${selected ? 'selected' : ''}`} style={{ '--group-color': color }}>
      <Handle type="target" position={Position.Left} className="hc-handle in" />

      <div className="hc-group-header">
        <div className="hc-group-icon" style={{ backgroundColor: color }}>
          <i className="fas fa-layer-group" />
        </div>
        <div className="hc-group-title" title={label}>{label}</div>

        <button
          type="button"
          className="hc-group-toggle"
          onClick={handleOpen}
          title="Open & edit inside group (without ungrouping)"
        >
          <i className="fas fa-eye" />
        </button>
        <button
          type="button"
          className="hc-group-toggle"
          onClick={handleToggle}
          title={isCollapsed ? 'Expand inline on canvas' : 'Collapse group'}
        >
          <i className={`fas fa-chevron-${isCollapsed ? 'down' : 'up'}`} />
        </button>
      </div>

      {isCollapsed && (
        <div className="hc-group-body">
          <button type="button" className="hc-group-count hc-group-peek-btn" onClick={handleOpen} title="Double-click group or click here to peek & edit inside">
            <i className="fas fa-cubes" /> {childCount} node{childCount !== 1 ? 's' : ''}
            <i className="fas fa-up-right-from-square" style={{ fontSize: '0.58rem', opacity: 0.7 }} />
          </button>
        </div>
      )}

      <Handle type="source" position={Position.Right} className="hc-handle out" />
    </div>
  );
}
