import { useCallback, useEffect } from 'react';

/**
 * Live state synchronization helpers for the Group Inspector sub-canvas modal.
 */
export function useGroupActions({
  nodesRef,
  edgesRef,
  setNodes,
  setEdges,
  setOpenGroupId,
  notifyChange,
  pushHistory,
  handleContextMenuAction,
}) {
  useEffect(() => {
    const onOpenEv = (e) => { if (e.detail?.id) setOpenGroupId(e.detail.id); };
    const onToggleEv = (e) => {
      if (e.detail?.id) handleContextMenuAction('TOGGLE_GROUP', { id: e.detail.id });
    };
    window.addEventListener('hecos-open-group', onOpenEv);
    window.addEventListener('hecos-toggle-group', onToggleEv);
    return () => {
      window.removeEventListener('hecos-open-group', onOpenEv);
      window.removeEventListener('hecos-toggle-group', onToggleEv);
    };
  }, [setOpenGroupId, handleContextMenuAction]);

  const onUpdateGroupMeta = useCallback((groupId, patch) => {
    setNodes(nds => {
      const up = nds.map(n => (n.id === groupId ? { ...n, data: { ...n.data, ...patch } } : n));
      notifyChange(up, undefined);
      return up;
    });
  }, [setNodes, notifyChange]);

  const onSyncGroupNodes = useCallback((groupId, innerNodes) => {
    const byId = new Map(innerNodes.map(n => [n.id, n]));
    setNodes(nds => {
      const grp = nds.find(n => n.id === groupId);
      const isCollapsed = grp ? (grp.data?.collapsed !== false) : true;
      const up = nds.map(n => {
        const upd = byId.get(n.id);
        return upd ? { ...n, position: upd.position, hidden: isCollapsed } : n;
      });
      notifyChange(up, undefined);
      pushHistory(up, edgesRef.current);
      return up;
    });
  }, [setNodes, edgesRef, notifyChange, pushHistory]);

  const onSyncGroupEdges = useCallback((groupId, innerEdges) => {
    const grp = nodesRef.current.find(n => n.id === groupId);
    const cSet = new Set(grp?.data?.children || []);
    setEdges(eds => {
      const kept = eds.filter(e => {
        const rs = e.data?.originalSource || e.source;
        const rt = e.data?.originalTarget || e.target;
        return !(cSet.has(rs) && cSet.has(rt));
      });
      const upEdges = [...kept, ...innerEdges];
      notifyChange(nodesRef.current, upEdges);
      pushHistory(nodesRef.current, upEdges);
      return upEdges;
    });
  }, [nodesRef, setEdges, notifyChange, pushHistory]);

  const onAddNodeToGroup = useCallback((groupId, newNode) => {
    setNodes(nds => {
      const grp = nds.find(n => n.id === groupId);
      if (!grp) return nds;
      const isCollapsed = grp.data?.collapsed !== false;
      const nextChildren = [...(grp.data?.children || []), newNode.id];
      const up = nds.map(n => (n.id === groupId ? { ...n, data: { ...n.data, children: nextChildren } } : n));
      up.push({ ...newNode, hidden: isCollapsed });
      notifyChange(up, undefined);
      pushHistory(up, edgesRef.current);
      return up;
    });
  }, [setNodes, edgesRef, notifyChange, pushHistory]);

  const onDeleteNodesFromGroup = useCallback((groupId, removedIds) => {
    const rSet = new Set(removedIds);
    const upNodes = nodesRef.current
      .filter(n => !rSet.has(n.id))
      .map(n => (n.id === groupId ? { ...n, data: { ...n.data, children: (n.data?.children || []).filter(cid => !rSet.has(cid)) } } : n));
    const upEdges = edgesRef.current.filter(e => {
      const rs = e.data?.originalSource || e.source;
      const rt = e.data?.originalTarget || e.target;
      return !rSet.has(rs) && !rSet.has(rt);
    });
    setNodes(upNodes);
    setEdges(upEdges);
    notifyChange(upNodes, upEdges);
    pushHistory(upNodes, upEdges);
  }, [nodesRef, edgesRef, setNodes, setEdges, notifyChange, pushHistory]);

  return {
    onUpdateGroupMeta,
    onSyncGroupNodes,
    onSyncGroupEdges,
    onAddNodeToGroup,
    onDeleteNodesFromGroup,
  };
}
