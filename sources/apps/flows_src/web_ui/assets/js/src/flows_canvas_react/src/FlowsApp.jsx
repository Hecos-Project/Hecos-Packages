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
import ContextMenu from './components/ContextMenu.jsx';
import { rfNodesToFlow, autoLayoutNodes } from './utils/conversion.js';
import { ACTION_TYPE_MAP } from './nodes/nodeTypeMap.js';
import { useUndoHistory } from './utils/useUndoHistory.js';
import { connectNodesWithHandle } from './utils/keyboardWiring.js';
import { useFlowsPreferences } from './hooks/useFlowsPreferences.js';
import { useFlowsShortcuts } from './hooks/useFlowsShortcuts.js';
import { useFlowsBridge } from './hooks/useFlowsBridge.js';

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

  const onDrop = useCallback((event) => {
    event.preventDefault();
    if (!rfInstance || !reactFlowWrapper.current) return;
    const actionName = event.dataTransfer.getData('application/hecos-action');
    if (!actionName) return;

    const rect = reactFlowWrapper.current.getBoundingClientRect();
    const position = rfInstance.screenToFlowPosition({
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    });

    const nodeType = ACTION_TYPE_MAP[actionName.split('__')[0]] || 'actionNode';
    const baseName = actionName.replace(/[^a-z0-9_]/gi, '_').toLowerCase();
    const existingCount = nodesRef.current.filter(n => n.data.stepId?.startsWith(baseName)).length;
    const stepId = `${baseName}_${existingCount + 1}`;

    const defaultParams = {};
    const catEntry = Object.values(catalog).flat().find(a => a.name === actionName);
    if (catEntry?.params) {
      for (const [key, typeDesc] of Object.entries(catEntry.params)) {
        const t = String(typeDesc).toLowerCase();
        if (t.includes('number') || t.includes('integer') || t.includes('seconds')) defaultParams[key] = 0;
        else if (t.includes('bool')) defaultParams[key] = true;
        else if (t.includes('dict') || t.includes('object')) defaultParams[key] = {};
        else if (t.includes('list')) defaultParams[key] = [];
        else defaultParams[key] = '';
      }
    }

    const newNode = {
      id: stepId,
      type: nodeType,
      position,
      data: {
        stepId,
        action: actionName,
        params: defaultParams,
        outputAs: '',
        dependsOn: [],
        description: catEntry?.description || '',
        icon: catEntry?.icon || '⚡',
      },
    };

    setNodes(nds => {
      const updated = [...nds, newNode];
      notifyChange(updated, undefined);
      pushHistory(updated, edgesRef.current);
      return updated;
    });
  }, [rfInstance, reactFlowWrapper, catalog, setNodes, notifyChange, pushHistory]);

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

  const handleContextMenuAction = useCallback((action, payload) => {
    if (action === 'EDIT') {
      setEditNode(payload);
    } else if (action === 'DELETE') {
      setNodes(nds => {
        const up = nds.filter(n => n.id !== payload.id);
        setEdges(eds => {
          const upEdges = eds.filter(e => e.source !== payload.id && e.target !== payload.id);
          notifyChange(up, upEdges);
          pushHistory(up, upEdges);
          return upEdges;
        });
        return up;
      });
    } else if (action === 'DELETE_EDGE') {
      setEdges(eds => {
        const up = eds.filter(e => e.id !== payload.id);
        notifyChange(undefined, up);
        pushHistory(nodesRef.current, up);
        return up;
      });
    } else if (action === 'TOGGLE_DISABLE') {
      setNodes(nds => {
        const up = nds.map(n => n.id === payload.id
          ? { ...n, data: { ...n.data, disabled: !n.data.disabled } }
          : n
        );
        notifyChange(up, undefined);
        pushHistory(up, edgesRef.current);
        return up;
      });
    } else if (action === 'DUPLICATE') {
      const dupId = payload.id + '_copy' + Math.floor(Math.random() * 1000);
      const dupNode = {
        ...payload,
        id: dupId,
        position: { x: payload.position.x + 50, y: payload.position.y + 50 },
        data: { ...payload.data, stepId: dupId },
        selected: false
      };
      setNodes(nds => {
        const up = [...nds, dupNode];
        notifyChange(up, undefined);
        pushHistory(up, edgesRef.current);
        return up;
      });
    } else if (action === 'SHOW_PALETTE' || action === 'NEW_NODE') {
      setPaletteOpen(true);
    } else if (action === 'ADD_AREA') {
      const areaId = 'area_' + Math.floor(Math.random() * 10000);
      let pos = { x: 60, y: 60 };
      if (rfInstance) {
        if (payload?.left !== undefined && payload?.top !== undefined) {
          pos = rfInstance.screenToFlowPosition({ x: payload.left, y: payload.top });
        } else if (reactFlowWrapper.current) {
          const rect = reactFlowWrapper.current.getBoundingClientRect();
          const c = rfInstance.screenToFlowPosition({
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
          });
          pos = { x: c.x - 200, y: c.y - 200 };
        }
      }
      const newArea = {
        id: areaId,
        type: 'areaNode',
        position: pos,
        data: { areaId, title: 'New Area', description: '', color: '#1a1a2e', width: 400, height: 400 },
        style: { width: 400, height: 400, zIndex: -1 }
      };
      setNodes(nds => {
        const up = [...nds, newArea];
        notifyChange(up, undefined);
        pushHistory(up, edgesRef.current);
        return up;
      });
    } else if (action === 'REARRANGE_NODES') {
      setNodes(nds => {
        const up = autoLayoutNodes(nds);
        notifyChange(up, undefined);
        pushHistory(up, edgesRef.current);
        return up;
      });
    } else if (action === 'GROUP_SELECTED') {
      setNodes(nds => {
        const selectedNodes = nds.filter(n => n.selected && n.type !== 'areaNode' && n.type !== 'groupNode');
        if (selectedNodes.length < 2) return nds;
        const childrenIds = selectedNodes.map(n => n.id);
        const minX = Math.min(...selectedNodes.map(n => n.position.x));
        const minY = Math.min(...selectedNodes.map(n => n.position.y));
        const maxX = Math.max(...selectedNodes.map(n => n.position.x + (n.width || 250)));
        const maxY = Math.max(...selectedNodes.map(n => n.position.y + (n.height || 100)));
        const groupId = 'group_' + Math.random().toString(36).substr(2, 9);
        const groupNode = {
          id: groupId,
          type: 'groupNode',
          position: { x: minX + (maxX - minX) / 2 - 125, y: minY + (maxY - minY) / 2 - 40 },
          data: { label: 'New Group', color: '#0c4a6e', collapsed: true, children: childrenIds }
        };
        const upNodes = nds.map(n => childrenIds.includes(n.id) ? { ...n, hidden: true, selected: false } : n);
        upNodes.push(groupNode);
        setEdges(eds => {
          const upEdges = eds.map(e => {
            const sIn = childrenIds.includes(e.source);
            const tIn = childrenIds.includes(e.target);
            if (sIn && !tIn) return { ...e, source: groupId, data: { ...e.data, originalSource: e.source } };
            if (!sIn && tIn) return { ...e, target: groupId, data: { ...e.data, originalTarget: e.target } };
            return e;
          });
          notifyChange(upNodes, upEdges);
          pushHistory(upNodes, upEdges);
          return upEdges;
        });
        return upNodes;
      });
    } else if (action === 'UNGROUP') {
      if (!payload || payload.type !== 'groupNode') return;
      const childrenIds = payload.data.children || [];
      const groupId = payload.id;
      setNodes(nds => {
        const upNodes = nds.filter(n => n.id !== groupId).map(n =>
          childrenIds.includes(n.id) ? { ...n, hidden: false, selected: true } : n
        );
        setEdges(eds => {
          const upEdges = eds.map(e => {
            if (e.source === groupId && e.data?.originalSource) return { ...e, source: e.data.originalSource };
            if (e.target === groupId && e.data?.originalTarget) return { ...e, target: e.data.originalTarget };
            return e;
          });
          notifyChange(upNodes, upEdges);
          pushHistory(upNodes, upEdges);
          return upEdges;
        });
        return upNodes;
      });
    } else if (action === 'TOGGLE_GROUP') {
      const groupId = payload.id;
      setNodes(nds => {
        const groupNode = nds.find(n => n.id === groupId);
        if (!groupNode) return nds;
        const newCollapsed = !(groupNode.data.collapsed !== false);
        const childrenIds = groupNode.data.children || [];
        const upNodes = nds.map(n => {
          if (n.id === groupId) return { ...n, data: { ...n.data, collapsed: newCollapsed } };
          if (childrenIds.includes(n.id)) return { ...n, hidden: newCollapsed };
          return n;
        });
        setEdges(eds => {
          const upEdges = eds.map(e => {
            if (childrenIds.includes(e.source) && !childrenIds.includes(e.target)) {
              if (newCollapsed) return { ...e, source: groupId, data: { ...e.data, originalSource: e.source } };
              else if (e.data?.originalSource) return { ...e, source: e.data.originalSource };
            }
            if (!childrenIds.includes(e.source) && childrenIds.includes(e.target)) {
              if (newCollapsed) return { ...e, target: groupId, data: { ...e.data, originalTarget: e.target } };
              else if (e.data?.originalTarget) return { ...e, target: e.data.originalTarget };
            }
            if (!newCollapsed) {
              if (e.source === groupId && e.data?.originalSource) return { ...e, source: e.data.originalSource };
              if (e.target === groupId && e.data?.originalTarget) return { ...e, target: e.data.originalTarget };
            }
            return e;
          });
          notifyChange(upNodes, upEdges);
          pushHistory(upNodes, upEdges);
          return upEdges;
        });
        return upNodes;
      });
    }
    setMenu(null);
  }, [setNodes, setEdges, notifyChange, rfInstance, pushHistory]);

  const onSaveNode = useCallback((nodeId, updatedData) => {
    setNodes(nds => {
      const updatedNodes = nds.map(n =>
        n.id === nodeId ? { ...n, id: updatedData.stepId, data: updatedData } : n
      );
      setEdges(eds => {
        const updatedEdges = nodeId !== updatedData.stepId
          ? eds.map(e => ({
              ...e,
              source: e.source === nodeId ? updatedData.stepId : e.source,
              target: e.target === nodeId ? updatedData.stepId : e.target,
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
          <NodePalette catalog={catalog} onClose={() => setPaletteOpen(false)} />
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

        <ContextMenu menu={menu} onClose={() => setMenu(null)} onAction={handleContextMenuAction} />
      </div>
    </NodeSkinContext.Provider>
  );
}
