import { useCallback } from 'react';
import { autoLayoutNodes } from '../utils/conversion.js';

/**
 * Context menu & toolbar graph action dispatcher (node/edge CRUD, area, layout, groups).
 */
export function useContextMenuActions({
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
}) {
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
    } else if (action === 'OPEN_GROUP') {
      if (payload?.id) setOpenGroupId(payload.id);
    } else if (action === 'UNGROUP') {
      if (!payload || payload.type !== 'groupNode') return;
      const childrenIds = payload.data.children || [];
      const groupId = payload.id;
      setOpenGroupId(cur => (cur === groupId ? null : cur));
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

  return { handleContextMenuAction };
}
