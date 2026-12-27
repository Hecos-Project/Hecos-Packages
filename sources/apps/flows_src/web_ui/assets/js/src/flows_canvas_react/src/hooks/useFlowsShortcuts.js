import { useCallback, useEffect } from 'react';
import {
  getOutputHandlesForNode,
  formatHandleLabel,
  connectNodesWithHandle,
  chainNodesInOrder,
  unlinkSelection,
  reverseSelectedEdges,
} from '../utils/keyboardWiring.js';

/**
 * Keyboard shortcuts, Nuke-style numeric/chain wiring, timeline custom events,
 * and wrapper contextmenu fallback for FlowsApp.
 */
export function useFlowsShortcuts({
  nodesRef,
  edgesRef,
  selOrderRef,
  reactFlowWrapper,
  rfInstance,
  defaultEdgeOptions,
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
}) {
  const showWireToast = useCallback((type, msg) => {
    if (typeof window.toast === 'function') window.toast(type, msg);
  }, []);

  const getOrderedSelectedNodes = useCallback(() => {
    const selected = nodesRef.current.filter(n => n.selected && n.type !== 'areaNode');
    const byId = new Map(selected.map(n => [n.id, n]));
    const ordered = [];
    for (const id of selOrderRef.current) {
      if (byId.has(id)) { ordered.push(byId.get(id)); byId.delete(id); }
    }
    for (const n of byId.values()) ordered.push(n);
    return ordered;
  }, [nodesRef, selOrderRef]);

  const wireBySlot = useCallback((slotNum) => {
    const ordered = getOrderedSelectedNodes();
    if (!ordered.length) return;
    const src = ordered[0];
    const handles = getOutputHandlesForNode(src);
    const idx = Math.max(0, Math.min(handles.length - 1, slotNum - 1));
    const handleId = handles[idx] || 'out';
    const handleLbl = formatHandleLabel(handleId);

    if (ordered.length >= 2) {
      const tgt = ordered[1];
      setEdges(eds => {
        const res = connectNodesWithHandle(eds, src.id, tgt.id, handleId, defaultEdgeOptions);
        if (res.added) {
          notifyChange(undefined, res.edges);
          pushHistory(nodesRef.current, res.edges);
          showWireToast('ok', `Connected ${src.id} [${handleLbl}] → ${tgt.id}`);
        } else {
          showWireToast('info', `${src.id} [${handleLbl}] → ${tgt.id} already linked`);
        }
        return res.edges;
      });
      setPendingWire(null);
    } else {
      setPendingWire({ sourceId: src.id, handleId, label: handleLbl });
    }
  }, [getOrderedSelectedNodes, setEdges, setPendingWire, defaultEdgeOptions, notifyChange, pushHistory, nodesRef, showWireToast]);

  const chainSelected = useCallback(() => {
    const ordered = getOrderedSelectedNodes();
    if (ordered.length < 2) {
      showWireToast('info', 'Select 2 or more nodes (Shift+click in order) then press C or Y.');
      return;
    }
    setEdges(eds => {
      const res = chainNodesInOrder(eds, ordered, defaultEdgeOptions);
      if (res.addedCount > 0) {
        notifyChange(undefined, res.edges);
        pushHistory(nodesRef.current, res.edges);
        showWireToast('ok', `Chained ${ordered.map(n => n.id).join(' → ')}`);
      }
      return res.edges;
    });
  }, [getOrderedSelectedNodes, setEdges, defaultEdgeOptions, notifyChange, pushHistory, nodesRef, showWireToast]);

  const unlinkSelected = useCallback((extractAll = false) => {
    const selIds = getOrderedSelectedNodes().map(n => n.id);
    setEdges(eds => {
      const res = unlinkSelection(eds, selIds, extractAll);
      if (res.removedCount > 0) {
        notifyChange(undefined, res.edges);
        pushHistory(nodesRef.current, res.edges);
        showWireToast('ok', `Removed ${res.removedCount} link(s)`);
      }
      return res.edges;
    });
  }, [getOrderedSelectedNodes, setEdges, notifyChange, pushHistory, nodesRef, showWireToast]);

  const reverseSelected = useCallback(() => {
    const selIds = getOrderedSelectedNodes().map(n => n.id);
    const nodesById = new Map(nodesRef.current.map(n => [n.id, n]));
    setEdges(eds => {
      const res = reverseSelectedEdges(eds, nodesById, selIds, defaultEdgeOptions);
      if (res.flipped > 0) {
        notifyChange(undefined, res.edges);
        pushHistory(nodesRef.current, res.edges);
        showWireToast('ok', `Reversed ${res.flipped} link(s)`);
      }
      return res.edges;
    });
  }, [getOrderedSelectedNodes, setEdges, defaultEdgeOptions, notifyChange, pushHistory, nodesRef, showWireToast]);

  useEffect(() => {
    const handler = (e) => {
      if (e.key === 'Escape') {
        setMenu(null);
        setPendingWire(null);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        performUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) {
        e.preventDefault();
        performRedo();
        return;
      }

      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (document.activeElement?.closest('.CodeMirror')) return;

      if (!e.ctrlKey && !e.metaKey && !e.altKey && /^[1-9]$/.test(e.key)) {
        e.preventDefault();
        wireBySlot(Number(e.key));
        return;
      }

      const k = e.key.toLowerCase();
      if (!e.ctrlKey && !e.metaKey && !e.altKey && (k === 'c' || k === 'y')) {
        e.preventDefault();
        chainSelected();
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && k === 'u') {
        e.preventDefault();
        unlinkSelected(Boolean(e.shiftKey));
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && k === 'r') {
        e.preventDefault();
        reverseSelected();
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        deleteSelected();
      } else if (k === 'x' || k === 'd') {
        setNodes(nds => {
          const selectedNodes = nds.filter(n => n.selected);
          if (!selectedNodes.length) return nds;
          const anyEnabled = selectedNodes.some(n => !n.data.disabled);
          const up = nds.map(n => n.selected ? { ...n, data: { ...n.data, disabled: anyEnabled } } : n);
          notifyChange(up, undefined);
          pushHistory(up, edgesRef.current);
          return up;
        });
      }
    };

    const handleToggleMute = (e) => {
      const stepId = e.detail?.id;
      if (!stepId) return;
      setNodes(nds => {
        const up = nds.map(n => n.id === stepId ? { ...n, data: { ...n.data, muted: !n.data.muted } } : n);
        notifyChange(up, undefined);
        pushHistory(up, edgesRef.current);
        return up;
      });
    };

    const handleSetSkin = (e) => {
      const stepId = e.detail?.id;
      const uiSkin = e.detail?.uiSkin || '';
      if (!stepId) return;
      setNodes(nds => {
        const up = nds.map(n => n.id === stepId ? { ...n, data: { ...n.data, uiSkin } } : n);
        notifyChange(up, undefined);
        pushHistory(up, edgesRef.current);
        return up;
      });
    };

    const handleTimelineSelect = (e) => {
      const stepId = e.detail?.id;
      if (!stepId) return;
      const target = nodesRef.current.find(n => n.id === stepId);
      if (!target) return;
      setNodes(nds => nds.map(n => ({ ...n, selected: n.id === stepId })));
      if (rfInstance && typeof rfInstance.setCenter === 'function') {
        rfInstance.setCenter(
          target.position.x + 110,
          target.position.y + 60,
          { zoom: Math.max(0.85, Math.min(1.15, rfInstance.getZoom?.() || 1)), duration: 350 }
        );
      }
      setEditNode(target);
      requestAnimationFrame(() => {
        if (typeof window.flowsBringToFront === 'function') {
          const ep = document.querySelector('#canvas-wrap .hc-edit-panel');
          if (ep) window.flowsBringToFront(ep);
        }
      });
    };

    const handleTimelineToggleDisable = (e) => {
      const stepId = e.detail?.id;
      if (!stepId) return;
      setNodes(nds => {
        const up = nds.map(n => n.id === stepId ? { ...n, data: { ...n.data, disabled: !n.data.disabled } } : n);
        notifyChange(up, undefined);
        pushHistory(up, edgesRef.current);
        return up;
      });
    };

    window.addEventListener('keydown', handler);
    window.addEventListener('hecos-node-toggle-mute', handleToggleMute);
    window.addEventListener('hecos-node-set-skin', handleSetSkin);
    window.addEventListener('hecos-timeline-select-node', handleTimelineSelect);
    window.addEventListener('hecos-timeline-toggle-disable', handleTimelineToggleDisable);

    const wrapperEl = reactFlowWrapper.current;
    const handleWrapperContextMenu = (e) => {
      const isOnNode = e.target.closest('.react-flow__node');
      const isOnEdge = e.target.closest('.react-flow__edge');
      const isOnMenu = e.target.closest('[class*="hc-cm"]');
      if (isOnNode || isOnEdge || isOnMenu) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = wrapperEl.getBoundingClientRect();
      const selectedCount = nodesRef.current.filter(n => n.selected && n.type !== 'areaNode').length;
      setMenu({
        type: 'pane',
        top: e.clientY - rect.top,
        left: e.clientX - rect.left,
        selectedCount,
      });
    };
    if (wrapperEl) wrapperEl.addEventListener('contextmenu', handleWrapperContextMenu);

    return () => {
      window.removeEventListener('keydown', handler);
      window.removeEventListener('hecos-node-toggle-mute', handleToggleMute);
      window.removeEventListener('hecos-node-set-skin', handleSetSkin);
      window.removeEventListener('hecos-timeline-select-node', handleTimelineSelect);
      window.removeEventListener('hecos-timeline-toggle-disable', handleTimelineToggleDisable);
      if (wrapperEl) wrapperEl.removeEventListener('contextmenu', handleWrapperContextMenu);
    };
  }, [
    deleteSelected, setNodes, setMenu, setPendingWire, setEditNode,
    notifyChange, performUndo, performRedo, pushHistory,
    reactFlowWrapper, rfInstance, nodesRef, edgesRef,
    wireBySlot, chainSelected, unlinkSelected, reverseSelected,
  ]);

  return {
    showWireToast,
    wireBySlot,
    chainSelected,
    unlinkSelected,
    reverseSelected,
  };
}
