import React, { useState, useMemo, useRef, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  useNodesState,
  useEdgesState,
  addEdge,
  BackgroundVariant,
  MarkerType,
} from '@xyflow/react';
import { nodeTypes } from '../nodes/index.jsx';
import { buildDefaultParams } from '../utils/paramDefaults.js';
import { ACTION_TYPE_MAP } from '../nodes/nodeTypeMap.js';

const GROUP_EDGE_OPTS = {
  type: 'smoothstep',
  animated: false,
  markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: '#38bdf8' },
  style: { stroke: '#38bdf8', strokeWidth: 2 },
};

const COLOR_SWATCHES = ['#0ea5e9', '#0c4a6e', '#a855f7', '#22c55e', '#f59e0b', '#ef4444', '#14b8a6', '#6366f1'];

function GroupInnerCanvas({
  groupId,
  memberNodes,
  internalEdges,
  onSyncNodes,
  onSyncEdges,
  onEditNode,
  onAddNode,
  onDeleteNodes,
  allActions,
}) {
  const [nodes, setNodes, onNodesChange] = useNodesState(memberNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(internalEdges);
  const [rfInst, setRfInst] = useState(null);
  const [addQuery, setAddQuery] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);

  // Sync external updates (e.g. after editing a member node via NodeEditPanel)
  useEffect(() => {
    setNodes(prev => {
      const prevMap = new Map(prev.map(n => [n.id, n]));
      return memberNodes.map(mn => ({
        ...mn,
        hidden: false,
        selected: prevMap.get(mn.id)?.selected || false,
      }));
    });
  }, [memberNodes, setNodes]);

  useEffect(() => {
    setEdges(internalEdges);
  }, [internalEdges, setEdges]);

  const handleNodesChange = useCallback((changes) => {
    onNodesChange(changes);
    const hasPosDone = changes.some(c => c.type === 'position' && c.dragging === false);
    const hasRemove = changes.some(c => c.type === 'remove');
    if (hasRemove) {
      const removedIds = changes.filter(c => c.type === 'remove').map(c => c.id);
      if (removedIds.length && onDeleteNodes) onDeleteNodes(groupId, removedIds);
      return;
    }
    if (hasPosDone && onSyncNodes) {
      setNodes(cur => {
        onSyncNodes(groupId, cur);
        return cur;
      });
    }
  }, [onNodesChange, onSyncNodes, onDeleteNodes, groupId, setNodes]);

  const handleEdgesChange = useCallback((changes) => {
    onEdgesChange(changes);
    if (changes.some(c => c.type === 'remove') && onSyncEdges) {
      setEdges(cur => {
        onSyncEdges(groupId, cur);
        return cur;
      });
    }
  }, [onEdgesChange, onSyncEdges, groupId, setEdges]);

  const handleConnect = useCallback((conn) => {
    setEdges(eds => {
      const next = addEdge({ ...conn, ...GROUP_EDGE_OPTS }, eds);
      if (onSyncEdges) onSyncEdges(groupId, next);
      return next;
    });
  }, [setEdges, onSyncEdges, groupId]);

  const handleNodeDoubleClick = useCallback((_, node) => {
    if (onEditNode) onEditNode(node);
  }, [onEditNode]);

  const filteredActions = useMemo(() => {
    const q = addQuery.trim().toLowerCase();
    const list = allActions.filter(a => a.name !== 'CONTROL__start' || nodes.length === 0);
    if (!q) return list.slice(0, 40);
    return list.filter(a => a.name.toLowerCase().includes(q) || (a.description || '').toLowerCase().includes(q)).slice(0, 40);
  }, [allActions, addQuery, nodes.length]);

  const pickAction = (actionDef) => {
    const baseName = actionDef.name.replace(/[^a-z0-9_]/gi, '_').toLowerCase();
    const nodeType = ACTION_TYPE_MAP[actionDef.name.split('__')[0]] || 'actionNode';
    const maxX = nodes.length ? Math.max(...nodes.map(n => n.position.x)) : 80;
    const avgY = nodes.length ? nodes.reduce((a, n) => a + n.position.y, 0) / nodes.length : 120;
    const stepId = `${baseName}_g${Date.now().toString(36).slice(-4)}`;
    const newNode = {
      id: stepId,
      type: nodeType,
      position: { x: Math.round(maxX + 260), y: Math.round(avgY) },
      hidden: false,
      data: {
        stepId,
        action: actionDef.name,
        params: buildDefaultParams(actionDef, {}),
        outputAs: '',
        dependsOn: [],
        description: actionDef.description || '',
        icon: actionDef.icon || '⚡',
      },
    };
    setPickerOpen(false);
    setAddQuery('');
    if (onAddNode) onAddNode(groupId, newNode);
  };

  return (
    <div className="hc-gm-canvas-wrap">
      <div className="hc-gm-subbar">
        <div className="hc-gm-add-wrap">
          <button
            type="button"
            className="hc-gm-btn"
            onClick={() => setPickerOpen(p => !p)}
            title="Add a new node directly inside this group"
          >
            <i className="fas fa-plus" /> Add Node
          </button>
          {pickerOpen && (
            <div className="hc-gm-picker">
              <input
                type="text"
                autoFocus
                placeholder="Search action…"
                value={addQuery}
                onChange={e => setAddQuery(e.target.value)}
              />
              <div className="hc-gm-picker-list">
                {filteredActions.map(a => (
                  <button key={a.name} type="button" className="hc-gm-picker-item" onClick={() => pickAction(a)}>
                    <span className="hc-gm-picker-cat">{a.name.split('__')[0]}</span>
                    <span>{a.name.replace(/^[^_]+__/, '')}</span>
                  </button>
                ))}
                {filteredActions.length === 0 && <div className="hc-gm-picker-empty">No matching actions</div>}
              </div>
            </div>
          )}
        </div>
        <button
          type="button"
          className="hc-gm-btn"
          onClick={() => rfInst && rfInst.fitView({ padding: 0.25, duration: 220 })}
          title="Fit all group nodes in view"
        >
          <i className="fas fa-crosshairs" /> Fit
        </button>
        <span className="hc-gm-hint">Drag nodes · Wire handles · Double-click any node to edit · Changes sync live</span>
      </div>

      <div className="hc-gm-rf-host">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={handleNodesChange}
          onEdgesChange={handleEdgesChange}
          onConnect={handleConnect}
          onNodeDoubleClick={handleNodeDoubleClick}
          onInit={setRfInst}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={{ padding: 0.28 }}
          deleteKeyCode={['Delete', 'Backspace']}
          minZoom={0.25}
          maxZoom={2}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="rgba(148,163,184,0.18)" />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </div>
  );
}

export default function GroupInspectorModal({
  groupNode,
  allNodes,
  allEdges,
  catalog,
  onClose,
  onUngroup,
  onUpdateGroupMeta,
  onSyncNodes,
  onSyncEdges,
  onEditNode,
  onAddNode,
  onDeleteNodes,
}) {
  const [expanded, setExpanded] = useState(false);
  const [pos, setPos] = useState({ x: 80, y: 50 });
  const dragRef = useRef(null);
  const modalRef = useRef(null);

  const bringToFront = () => {
    if (modalRef.current && typeof window.flowsBringToFront === 'function') {
      window.flowsBringToFront(modalRef.current);
    }
  };

  useEffect(() => {
    bringToFront();
  }, [groupNode?.id]);

  const groupId = groupNode?.id;
  const childrenIds = useMemo(() => new Set(groupNode?.data?.children || []), [groupNode]);
  const color = groupNode?.data?.color || '#0ea5e9';
  const label = groupNode?.data?.label || 'Group';

  const memberNodes = useMemo(
    () => allNodes.filter(n => childrenIds.has(n.id)).map(n => ({ ...n, hidden: false })),
    [allNodes, childrenIds]
  );

  const internalEdges = useMemo(
    () =>
      allEdges
        .filter(e => {
          const rs = e.data?.originalSource || e.source;
          const rt = e.data?.originalTarget || e.target;
          return childrenIds.has(rs) && childrenIds.has(rt);
        })
        .map(e => ({
          ...e,
          source: e.data?.originalSource || e.source,
          target: e.data?.originalTarget || e.target,
        })),
    [allEdges, childrenIds]
  );

  const inboundIds = useMemo(
    () =>
      Array.from(
        new Set(
          allEdges
            .filter(e => {
              const rs = e.data?.originalSource || e.source;
              const rt = e.data?.originalTarget || e.target;
              return !childrenIds.has(rs) && childrenIds.has(rt);
            })
            .map(e => e.data?.originalSource || e.source)
        )
      ),
    [allEdges, childrenIds]
  );

  const outboundIds = useMemo(
    () =>
      Array.from(
        new Set(
          allEdges
            .filter(e => {
              const rs = e.data?.originalSource || e.source;
              const rt = e.data?.originalTarget || e.target;
              return childrenIds.has(rs) && !childrenIds.has(rt);
            })
            .map(e => e.data?.originalTarget || e.target)
        )
      ),
    [allEdges, childrenIds]
  );

  const allActions = useMemo(
    () => Object.values(catalog || {}).flat().sort((a, b) => a.name.localeCompare(b.name)),
    [catalog]
  );

  const onHeaderDown = (e) => {
    bringToFront();
    if (expanded) return;
    if (e.target.closest('button, input')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startX: e.clientX, startY: e.clientY, ox: pos.x, oy: pos.y };
  };
  const onHeaderMove = (e) => {
    if (!dragRef.current) return;
    setPos({
      x: Math.max(8, dragRef.current.ox + (e.clientX - dragRef.current.startX)),
      y: Math.max(8, dragRef.current.oy + (e.clientY - dragRef.current.startY)),
    });
  };
  const onHeaderUp = (e) => {
    if (dragRef.current) {
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (_) {}
      dragRef.current = null;
    }
  };

  if (!groupNode) return null;

  const modalStyle = expanded
    ? { inset: '12px', width: 'auto', height: 'auto', '--group-color': color }
    : { left: `${pos.x}px`, top: `${pos.y}px`, '--group-color': color };

  const el = (
    <div
      ref={modalRef}
      className={`hc-group-modal${expanded ? ' is-expanded' : ''}`}
      style={modalStyle}
      onMouseDown={bringToFront}
    >
      <div
        className="hc-gm-header"
        onPointerDown={onHeaderDown}
        onPointerMove={onHeaderMove}
        onPointerUp={onHeaderUp}
        onPointerCancel={onHeaderUp}
      >
        <div className="hc-group-icon" style={{ backgroundColor: color }}>
          <i className="fas fa-layer-group" />
        </div>
        <input
          type="text"
          className="hc-gm-title-input"
          value={label}
          onChange={e => onUpdateGroupMeta && onUpdateGroupMeta(groupId, { label: e.target.value })}
          placeholder="Group name"
          title="Rename group"
        />
        <div className="hc-gm-swatches" title="Group color">
          {COLOR_SWATCHES.map(c => (
            <button
              key={c}
              type="button"
              className={`hc-gm-swatch${c === color ? ' is-active' : ''}`}
              style={{ backgroundColor: c }}
              onClick={() => onUpdateGroupMeta && onUpdateGroupMeta(groupId, { color: c })}
            />
          ))}
        </div>
        <span className="hc-gm-count">{memberNodes.length} node{memberNodes.length !== 1 ? 's' : ''}</span>
        <button
          type="button"
          className="hc-gm-icon-btn"
          onClick={() => onUngroup && onUngroup(groupNode)}
          title="Ungroup (dissolve group onto main canvas)"
        >
          <i className="fas fa-object-ungroup" />
        </button>
        <button
          type="button"
          className="hc-gm-icon-btn"
          onClick={() => setExpanded(x => !x)}
          title={expanded ? 'Restore window size' : 'Maximize group editor'}
        >
          <i className={`fas fa-${expanded ? 'compress' : 'expand'}`} />
        </button>
        <button
          type="button"
          className="hc-gm-icon-btn is-close"
          onClick={onClose}
          title="Close group view (group stays intact)"
        >
          <i className="fas fa-times" />
        </button>
      </div>

      {(inboundIds.length > 0 || outboundIds.length > 0) && (
        <div className="hc-gm-io-bar">
          {inboundIds.length > 0 && (
            <span className="hc-gm-io-pill is-in">
              <i className="fas fa-arrow-right-to-bracket" /> In: {inboundIds.join(', ')}
            </span>
          )}
          {outboundIds.length > 0 && (
            <span className="hc-gm-io-pill is-out">
              <i className="fas fa-arrow-right-from-bracket" /> Out: {outboundIds.join(', ')}
            </span>
          )}
        </div>
      )}

      <ReactFlowProvider>
        <GroupInnerCanvas
          groupId={groupId}
          memberNodes={memberNodes}
          internalEdges={internalEdges}
          onSyncNodes={onSyncNodes}
          onSyncEdges={onSyncEdges}
          onEditNode={onEditNode}
          onAddNode={onAddNode}
          onDeleteNodes={onDeleteNodes}
          allActions={allActions}
        />
      </ReactFlowProvider>
    </div>
  );

  const portalHost = (typeof document !== 'undefined' && document.getElementById('canvas-wrap')) || (typeof document !== 'undefined' ? document.body : null);
  return portalHost ? createPortal(el, portalHost) : el;
}
