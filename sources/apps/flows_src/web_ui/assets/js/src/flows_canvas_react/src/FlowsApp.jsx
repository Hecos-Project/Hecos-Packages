import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  addEdge,
  useNodesState,
  useEdgesState,
  BackgroundVariant,
  Panel,
  MarkerType,
  SelectionMode,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './styles/canvas_core.css';
import './styles/nodes.css';
import './styles/audio_controls.css';
import './styles/palette.css';
import './styles/edit_panel.css';
import './styles/node_skins.css';
import './styles/grid_overlay.css';

import bridge from './bridge.js';
import { nodeTypes } from './nodes/index.jsx';
import { NodeSkinContext } from './nodes/skins/NodeSkinContext.jsx';
import CanvasGridOverlay from './components/CanvasGridOverlay.jsx';
import FlowsTopToolbar from './components/FlowsTopToolbar.jsx';
import NodePalette from './components/NodePalette.jsx';
import NodeEditPanel from './components/NodeEditPanel.jsx';
import AreaEditPanel from './components/AreaEditPanel.jsx';
import GroupInspectorModal from './components/GroupInspectorModal.jsx';
import ContextMenu from './components/ContextMenu.jsx';
import { rfNodesToFlow } from './utils/conversion.js';
import { useUndoHistory } from './utils/useUndoHistory.js';
import { connectNodesWithHandle } from './utils/keyboardWiring.js';
import { useFlowsPreferences } from './hooks/useFlowsPreferences.js';
import { useFlowsShortcuts } from './hooks/useFlowsShortcuts.js';
import { useFlowsBridge } from './hooks/useFlowsBridge.js';
import { useNodeInsertion } from './hooks/useNodeInsertion.js';
import { useGroupActions } from './hooks/useGroupActions.js';
import { useContextMenuActions } from './hooks/useContextMenuActions.js';

const DEFAULT_EDGE_OPTIONS = {
  type: 'smoothstep',
  animated: false,
  style: { stroke: 'rgba(0,212,255,0.35)', strokeWidth: 2 },
  markerEnd: { type: MarkerType.ArrowClosed, color: 'rgba(0,212,255,0.5)' },
};

export default function FlowsApp() {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [editNode, setEditNode] = useState(null);
  const [catalog, setCatalog] = useState({});
  const reactFlowWrapper = useRef(null);
  const [rfInstance, setRfInstance] = useState(null);
  const [menu, setMenu] = useState(null);
  const [interactionMode, setInteractionMode] = useState('hand');
  const [cursorPos, setCursorPos] = useState(null);
  const [pendingWire, setPendingWire] = useState(null);
  const [openGroupId, setOpenGroupId] = useState(null);
  const execStateRef = useRef({});
  const execStartTsRef = useRef({});
  const selOrderRef = useRef([]);

  const { nodeSkin, updateNodeSkin, gridPrefs, updateGridPrefs, toggleRulers, toggleSnap } = useFlowsPreferences();
  const { pushHistory, undo, redo, canUndo, canRedo } = useUndoHistory();

  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  useEffect(() => { nodesRef.current = nodes; }, [nodes]);
  useEffect(() => { edgesRef.current = edges; }, [edges]);

  useEffect(() => {
    const loadCatalog = () => {
      fetch('/api/flows/actions/catalog', { cache: 'no-store' })
        .then(r => r.json())
        .then(d => { if (d.ok) setCatalog(d.catalog); })
        .catch(() => {});
    };
    loadCatalog();
    window.addEventListener('hecos-catalog-refresh', loadCatalog);
    return () => window.removeEventListener('hecos-catalog-refresh', loadCatalog);
  }, []);

  const exportFlow = useCallback(() => {
    return rfNodesToFlow(nodesRef.current, edgesRef.current);
  }, []);

  const notifyTimeoutRef = useRef(null);
  const notifyChange = useCallback((newNodes, newEdges) => {
    if (notifyTimeoutRef.current) clearTimeout(notifyTimeoutRef.current);
    notifyTimeoutRef.current = setTimeout(() => {
      const n = newNodes !== undefined ? newNodes : nodesRef.current;
      const e = newEdges !== undefined ? newEdges : edgesRef.current;
      bridge._notifyGraphChange(rfNodesToFlow(n, e));
    }, 300);
  }, []);

  const deleteSelected = useCallback(() => {
    setNodes(nds => {
      const selectedIds = new Set(nds.filter(n => n.selected).map(n => n.id));
      if (selectedIds.size === 0) return nds;
      const updatedNodes = nds.filter(n => !selectedIds.has(n.id));
      setEdges(eds => {
        const remainingEdges = eds.filter(e =>
          !e.selected && !selectedIds.has(e.source) && !selectedIds.has(e.target)
        );
        notifyChange(updatedNodes, remainingEdges);
        pushHistory(updatedNodes, remainingEdges);
        return remainingEdges;
      });
      return updatedNodes;
    });
  }, [setNodes, setEdges, notifyChange, pushHistory]);

  const performUndo = useCallback(() => {
    const snapshot = undo();
    if (!snapshot) return;
    setNodes(snapshot.nodes);
    setEdges(snapshot.edges);
    notifyChange(snapshot.nodes, snapshot.edges);
  }, [undo, setNodes, setEdges, notifyChange]);

  const performRedo = useCallback(() => {
    const snapshot = redo();
    if (!snapshot) return;
    setNodes(snapshot.nodes);
    setEdges(snapshot.edges);
    notifyChange(snapshot.nodes, snapshot.edges);
  }, [redo, setNodes, setEdges, notifyChange]);

  const { showWireToast, chainSelected, unlinkSelected, reverseSelected } = useFlowsShortcuts({
    nodesRef,
    edgesRef,
    selOrderRef,
    reactFlowWrapper,
    rfInstance,
    defaultEdgeOptions: DEFAULT_EDGE_OPTIONS,
    setNodes,
    setEdges,
    setMenu,
    setPendingWire,
    setEditNode,
    notifyChange,
    pushHistory,
    deleteSelected,
    performUndo,
    performRedo,
  });

  const handleNodesChange = useCallback((changes) => onNodesChange(changes), [onNodesChange]);
  const handleEdgesChange = useCallback((changes) => onEdgesChange(changes), [onEdgesChange]);

  const onNodeDragStop = useCallback(() => {
    notifyChange(undefined, undefined);
    pushHistory(nodesRef.current, edgesRef.current);
  }, [notifyChange, pushHistory]);

  const onConnect = useCallback((params) => {
    setEdges(eds => {
      const newEdges = addEdge({ ...params, ...DEFAULT_EDGE_OPTIONS }, eds);
      notifyChange(undefined, newEdges);
      pushHistory(nodesRef.current, newEdges);
      return newEdges;
    });
  }, [setEdges, notifyChange, pushHistory]);

  const { onAddNodeFromPalette, onDrop } = useNodeInsertion({
    catalog,
    rfInstance,
    reactFlowWrapper,
    nodesRef,
    edgesRef,
    setNodes,
    setEdges,
    notifyChange,
    pushHistory,
    defaultEdgeOptions: DEFAULT_EDGE_OPTIONS,
  });

  const onDragOver = useCallback((e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }, []);

  const onNodeClick = useCallback((event, node) => {
    if (pendingWire) {
      if (node.id !== pendingWire.sourceId && node.type !== 'areaNode') {
        setEdges(eds => {
          const res = connectNodesWithHandle(eds, pendingWire.sourceId, node.id, pendingWire.handleId, DEFAULT_EDGE_OPTIONS);
          if (res.added) {
            notifyChange(undefined, res.edges);
            pushHistory(nodesRef.current, res.edges);
            showWireToast('ok', `Connected ${pendingWire.sourceId} [${pendingWire.label}] → ${node.id}`);
          }
          return res.edges;
        });
      }
      setPendingWire(null);
      return;
    }

    if (event.shiftKey || event.ctrlKey || event.metaKey) {
      if (!selOrderRef.current.includes(node.id)) selOrderRef.current.push(node.id);
    } else {
      selOrderRef.current = [node.id];
    }

    if (editNode) {
      if (editNode.id !== node.id) {
        setEditNode(node);
      } else if (typeof window.flowsBringToFront === 'function') {
        const ep = document.querySelector('#canvas-wrap .hc-edit-panel');
        if (ep) window.flowsBringToFront(ep);
      }
    }
  }, [editNode, pendingWire, setEdges, notifyChange, pushHistory, showWireToast]);

  const onNodeDoubleClick = useCallback((_, node) => {
    if (node?.type === 'groupNode') {
      setOpenGroupId(node.id);
      return;
    }
    setEditNode(node);
    if (typeof window.flowsBringToFront === 'function') {
      requestAnimationFrame(() => {
        const ep = document.querySelector('#canvas-wrap .hc-edit-panel');
        if (ep) window.flowsBringToFront(ep);
      });
    }
  }, []);

  const onNodeContextMenu = useCallback((event, node) => {
    event.preventDefault();
    event.stopPropagation();
    const rect = reactFlowWrapper.current.getBoundingClientRect();
    const selectedCount = nodesRef.current.filter(n => n.selected && n.type !== 'areaNode').length;
    setMenu({ node, type: 'node', top: event.clientY - rect.top, left: event.clientX - rect.left, selectedCount });
  }, [reactFlowWrapper]);

  const onEdgeContextMenu = useCallback((event, edge) => {
    event.preventDefault();
    const rect = reactFlowWrapper.current.getBoundingClientRect();
    setMenu({ edge, type: 'edge', top: event.clientY - rect.top, left: event.clientX - rect.left });
  }, [reactFlowWrapper]);

  const onPaneContextMenu = useCallback((event) => {
    event.preventDefault();
    event.stopPropagation();
    const rect = reactFlowWrapper.current.getBoundingClientRect();
    const selectedCount = nodesRef.current.filter(n => n.selected && n.type !== 'areaNode').length;
    setMenu({ type: 'pane', top: event.clientY - rect.top, left: event.clientX - rect.left, selectedCount });
  }, [reactFlowWrapper]);

  const { handleContextMenuAction } = useContextMenuActions({
    rfInstance,
    reactFlowWrapper,
    edgesRef,
    setNodes,
    setEdges,
    setEditNode,
    setPaletteOpen,
    setOpenGroupId,
    setMenu,
    notifyChange,
    pushHistory,
  });

  const onSaveNode = useCallback((nodeId, updatedData) => {
    const newId = updatedData.stepId;
    setNodes(nds => {
      const updatedNodes = nds.map(n => {
        if (n.id === nodeId) return { ...n, id: newId, data: updatedData };
        if (n.type === 'groupNode' && nodeId !== newId && Array.isArray(n.data?.children) && n.data.children.includes(nodeId)) {
          return { ...n, data: { ...n.data, children: n.data.children.map(cid => (cid === nodeId ? newId : cid)) } };
        }
        return n;
      });
      setEdges(eds => {
        const updatedEdges = nodeId !== newId
          ? eds.map(e => ({
              ...e,
              source: e.source === nodeId ? newId : e.source,
              target: e.target === nodeId ? newId : e.target,
              data: e.data ? {
                ...e.data,
                ...(e.data.originalSource === nodeId ? { originalSource: newId } : {}),
                ...(e.data.originalTarget === nodeId ? { originalTarget: newId } : {}),
              } : e.data,
            }))
          : eds;
        notifyChange(updatedNodes, updatedEdges);
        pushHistory(updatedNodes, updatedEdges);
        return updatedEdges;
      });
      return updatedNodes;
    });
    setEditNode(null);
  }, [setNodes, setEdges, notifyChange, pushHistory]);

  const {
    onUpdateGroupMeta,
    onSyncGroupNodes,
    onSyncGroupEdges,
    onAddNodeToGroup,
    onDeleteNodesFromGroup,
  } = useGroupActions({
    nodesRef,
    edgesRef,
    setNodes,
    setEdges,
    setOpenGroupId,
    notifyChange,
    pushHistory,
    handleContextMenuAction,
  });

  const onPreviewArea = useCallback((nodeId, previewData) => {
    setNodes(nds => nds.map(n => (n.id === nodeId ? { ...n, data: previewData } : n)));
  }, [setNodes]);

  const onSaveArea = useCallback((nodeId, updatedData) => {
    setNodes(nds => {
      const updatedNodes = nds.map(n =>
        n.id === nodeId ? { ...n, id: updatedData.areaId, data: updatedData } : n
      );
      notifyChange(updatedNodes, undefined);
      pushHistory(updatedNodes, edgesRef.current);
      return updatedNodes;
    });
    setEditNode(null);
  }, [setNodes, notifyChange, pushHistory]);

  useFlowsBridge({
    nodesRef,
    execStateRef,
    execStartTsRef,
    rfInstance,
    defaultEdgeOptions: DEFAULT_EDGE_OPTIONS,
    setNodes,
    setEdges,
    setPaletteOpen,
    setInteractionMode,
    exportFlow,
    deleteSelected,
    performUndo,
    performRedo,
    chainSelected,
    unlinkSelected,
    reverseSelected,
    handleContextMenuAction,
    updateNodeSkin,
    updateGridPrefs,
    toggleRulers,
    toggleSnap,
  });

  return (
    <NodeSkinContext.Provider value={nodeSkin}>
      <div
        ref={reactFlowWrapper}
        style={{ width: '100%', height: '100%', position: 'relative' }}
        onPointerMove={(e) => {
          if (!gridPrefs.rulers && gridPrefs.style !== 'blueprint') return;
          const r = reactFlowWrapper.current?.getBoundingClientRect();
          if (r) setCursorPos({ x: e.clientX - r.left, y: e.clientY - r.top });
        }}
        onPointerLeave={() => setCursorPos(null)}
      >
        <ReactFlow
          className={interactionMode === 'select' ? 'rf-mode-select' : 'rf-mode-hand'}
          nodes={nodes}
          edges={edges}
          onNodesChange={handleNodesChange}
          onEdgesChange={handleEdgesChange}
          onConnect={onConnect}
          onInit={setRfInstance}
          onDrop={onDrop}
          onDragOver={onDragOver}
          onNodeDragStop={onNodeDragStop}
          onNodeClick={onNodeClick}
          onNodeDoubleClick={onNodeDoubleClick}
          onNodeContextMenu={onNodeContextMenu}
          onEdgeContextMenu={onEdgeContextMenu}
          onPaneContextMenu={onPaneContextMenu}
          onPaneClick={() => setMenu(null)}
          nodeTypes={nodeTypes}
          defaultEdgeOptions={DEFAULT_EDGE_OPTIONS}
          snapToGrid={gridPrefs.snap}
          snapGrid={[gridPrefs.size, gridPrefs.size]}
          fitView
          proOptions={{ hideAttribution: true }}
          deleteKeyCode={null}
          panOnDrag={interactionMode === 'hand'}
          selectionOnDrag={interactionMode === 'select'}
          selectionMode={SelectionMode.Partial}
        >
          {gridPrefs.style !== 'none' && gridPrefs.style !== 'blueprint' && (
            <Background
              variant={
                gridPrefs.style === 'lines' ? BackgroundVariant.Lines
                : gridPrefs.style === 'cross' ? BackgroundVariant.Cross
                : BackgroundVariant.Dots
              }
              gap={gridPrefs.size}
              size={gridPrefs.style === 'cross' ? 6 : 1}
              color={
                gridPrefs.style === 'lines' ? 'rgba(56,189,248,0.08)'
                : gridPrefs.style === 'cross' ? 'rgba(56,189,248,0.2)'
                : '#1f2937'
              }
            />
          )}
          <CanvasGridOverlay
            showRulers={gridPrefs.rulers}
            gridStyle={gridPrefs.style}
            gridSize={gridPrefs.size}
            cursor={cursorPos}
          />
          <Controls showInteractive={false} />

          <FlowsTopToolbar
            showRulers={gridPrefs.rulers}
            canUndo={canUndo}
            canRedo={canRedo}
            onUndo={performUndo}
            onRedo={performRedo}
            nodeSkin={nodeSkin}
            onChangeSkin={updateNodeSkin}
            pendingWire={pendingWire}
          />

          <MiniMap
            pannable
            zoomable
            nodeColor={(n) => {
              const t = n.type || '';
              if (t === 'triggerNode') return '#7c3aed';
              if (t === 'aiNode') return '#c026d3';
              if (t === 'logicNode') return '#f59e0b';
              if (t === 'httpNode') return '#14b8a6';
              if (t === 'delayNode') return '#818cf8';
              if (t === 'varNode') return '#22c55e';
              return '#0ea5e9';
            }}
            maskColor="rgba(0,0,0,0.4)"
            style={{ bottom: 50, right: 12 }}
          />

          {nodes.length === 0 && (
            <Panel position="center" style={{ pointerEvents: 'none', minWidth: '300px', marginTop: '60px' }}>
              <div className="rf-empty-hint">
                <i className="fas fa-project-diagram" />
                <p>Select a flow from the sidebar<br />or drag a node from the Palette to start</p>
              </div>
            </Panel>
          )}
        </ReactFlow>

        {paletteOpen && (
          <NodePalette
            catalog={catalog}
            onAddNode={onAddNodeFromPalette}
            onClose={() => setPaletteOpen(false)}
          />
        )}

        {editNode && (() => {
          if (editNode.type === 'areaNode') {
            return (
              <AreaEditPanel
                key={editNode.id}
                node={editNode}
                allNodeIds={nodes.map(n => n.id).filter(id => id !== editNode.id)}
                onPreview={onPreviewArea}
                onSave={onSaveArea}
                onClose={() => setEditNode(null)}
              />
            );
          }

          const allVariables = Array.from(new Set([
            ...nodes.map(n => n.data?.outputAs).filter(Boolean),
            ...nodes.filter(n => n.data?.action === 'LOGIC__set_variable').map(n => n.data?.params?.name).filter(Boolean)
          ])).sort();
          return (
            <NodeEditPanel
              key={editNode.id}
              node={editNode}
              catalog={catalog}
              allNodeIds={nodes.map(n => n.id).filter(id => id !== editNode.id)}
              allVariables={allVariables}
              onSave={onSaveNode}
              onClose={() => setEditNode(null)}
            />
          );
        })()}

        {openGroupId && (() => {
          const grpNode = nodes.find(n => n.id === openGroupId && n.type === 'groupNode');
          if (!grpNode) return null;
          return (
            <GroupInspectorModal
              groupNode={grpNode}
              allNodes={nodes}
              allEdges={edges}
              catalog={catalog}
              onClose={() => setOpenGroupId(null)}
              onUngroup={(gn) => handleContextMenuAction('UNGROUP', gn)}
              onUpdateGroupMeta={onUpdateGroupMeta}
              onSyncNodes={onSyncGroupNodes}
              onSyncEdges={onSyncGroupEdges}
              onEditNode={(n) => setEditNode(n)}
              onAddNode={onAddNodeToGroup}
              onDeleteNodes={onDeleteNodesFromGroup}
            />
          );
        })()}

        <ContextMenu menu={menu} onClose={() => setMenu(null)} onAction={handleContextMenuAction} />
      </div>
    </NodeSkinContext.Provider>
  );
}
