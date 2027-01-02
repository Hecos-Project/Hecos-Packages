import { useCallback, useRef } from 'react';
import { buildDefaultParams } from '../utils/paramDefaults.js';
import { ACTION_TYPE_MAP } from '../nodes/nodeTypeMap.js';

/**
 * Node insertion hook (shared by drag-and-drop and click-to-insert from Palette).
 * Preserves Opzione A: automatically inserts & wires CONTROL__start before any TRIGGER__* node.
 */
export function useNodeInsertion({
  catalog,
  rfInstance,
  reactFlowWrapper,
  nodesRef,
  edgesRef,
  setNodes,
  setEdges,
  notifyChange,
  pushHistory,
  defaultEdgeOptions,
}) {
  const addCountRef = useRef(0);

  const insertActionNode = useCallback((actionName, position) => {
    if (!actionName) return;
    const nodeType = ACTION_TYPE_MAP[actionName.split('__')[0]] || 'actionNode';
    const baseName = actionName.replace(/[^a-z0-9_]/gi, '_').toLowerCase();
    const existingCount = nodesRef.current.filter(n => n.data?.stepId?.startsWith(baseName)).length;
    const stepId = `${baseName}_${existingCount + 1}`;

    const catEntry = Object.values(catalog).flat().find(a => a.name === actionName);
    const defaultParams = buildDefaultParams(catEntry, {});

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
      const additions = [newNode];
      let nextEdges = edgesRef.current;

      if (actionName.startsWith('TRIGGER__')) {
        const startCount = nds.filter(n => n.data?.action === 'CONTROL__start').length;
        const startId = `start_${startCount + 1}`;
        const existingPrios = nds
          .filter(n => n.data?.action === 'CONTROL__start')
          .map(n => Number(n.data?.params?.priority ?? 0));
        const nextPrio = existingPrios.length ? Math.max(...existingPrios) + 1 : 0;
        const startNode = {
          id: startId,
          type: 'triggerNode',
          position: { x: position.x - 260, y: position.y },
          data: {
            stepId: startId,
            action: 'CONTROL__start',
            params: { priority: nextPrio },
            outputAs: '',
            dependsOn: [],
            disableMode: 'stop',
            description: 'Required entry point gatekeeper (priority controls multi-trigger order).',
            icon: '▶️',
          },
        };
        additions.unshift(startNode);
        const autoEdge = {
          id: `${startId}→${stepId}`,
          source: startId,
          sourceHandle: 'out',
          target: stepId,
          targetHandle: 'in',
          ...defaultEdgeOptions,
        };
        nextEdges = [...nextEdges, autoEdge];
        setEdges(nextEdges);
      }

      const updated = [...nds, ...additions];
      notifyChange(updated, nextEdges);
      pushHistory(updated, nextEdges);
      return updated;
    });
  }, [catalog, nodesRef, edgesRef, setNodes, setEdges, notifyChange, pushHistory, defaultEdgeOptions]);

  const onAddNodeFromPalette = useCallback((actionName) => {
    let pos = { x: 460, y: 180 };
    const step = addCountRef.current % 6;
    addCountRef.current += 1;
    if (rfInstance && reactFlowWrapper.current) {
      const rect = reactFlowWrapper.current.getBoundingClientRect();
      const center = rfInstance.screenToFlowPosition({
        x: rect.left + rect.width * 0.45,
        y: rect.top + rect.height * 0.36,
      });
      pos = { x: Math.round(center.x + step * 34), y: Math.round(center.y + step * 28) };
    }
    insertActionNode(actionName, pos);
  }, [rfInstance, reactFlowWrapper, insertActionNode]);

  const onDrop = useCallback((event) => {
    event.preventDefault();
    if (!rfInstance || !reactFlowWrapper.current) return;
    const actionName = event.dataTransfer.getData('application/hecos-action');
    if (!actionName) return;

    const position = rfInstance.screenToFlowPosition({
      x: event.clientX,
      y: event.clientY,
    });
    insertActionNode(actionName, position);
  }, [rfInstance, reactFlowWrapper, insertActionNode]);

  return { insertActionNode, onAddNodeFromPalette, onDrop };
}
