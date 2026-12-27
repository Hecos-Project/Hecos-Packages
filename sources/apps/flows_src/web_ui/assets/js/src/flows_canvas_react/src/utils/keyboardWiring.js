/**
 * Nuke-style keyboard node wiring helpers for Hecos Flows.
 */

export function getOutputHandlesForNode(node) {
  if (!node) return ['out'];
  const action = node.data?.action || '';
  const [prefix, method = ''] = action.split('__');
  if (prefix === 'LOGIC') {
    if (method === 'if_else') {
      const branches = Array.isArray(node.data?.params?.branches) ? node.data.params.branches : [];
      if (branches.length > 0) {
        return [...branches.map((_, i) => `branch_${i}`), 'false'];
      }
      return ['true', 'false'];
    }
    if (['switch', 'and_gate', 'or_gate', 'wait_until', 'time_window', 'debounce'].includes(method)) {
      return ['true', 'false'];
    }
  }
  return ['out'];
}

export function formatHandleLabel(handleId) {
  if (!handleId || handleId === 'out') return 'Out';
  if (handleId === 'true') return 'True';
  if (handleId === 'false') return 'False';
  if (handleId === 'branch_0') return 'If';
  if (handleId.startsWith('branch_')) return `Elif ${handleId.slice(7)}`;
  return handleId;
}

export function createEdgeBetween(sourceId, targetId, sourceHandle, edgeDefaults) {
  const handle = sourceHandle || 'out';
  return {
    id: handle === 'out' ? `${sourceId}→${targetId}` : `${sourceId}:${handle}→${targetId}`,
    source: sourceId,
    sourceHandle: handle,
    target: targetId,
    targetHandle: 'in',
    ...edgeDefaults,
  };
}

export function connectNodesWithHandle(edges, sourceId, targetId, sourceHandle, edgeDefaults) {
  if (!sourceId || !targetId || sourceId === targetId) return { edges, added: false };
  const handle = sourceHandle || 'out';
  const exists = edges.some(
    e => e.source === sourceId && e.target === targetId && (e.sourceHandle || 'out') === handle
  );
  if (exists) return { edges, added: false };
  return {
    edges: [...edges, createEdgeBetween(sourceId, targetId, handle, edgeDefaults)],
    added: true,
  };
}

export function chainNodesInOrder(edges, orderedNodes, edgeDefaults) {
  if (!orderedNodes || orderedNodes.length < 2) return { edges, addedCount: 0 };
  let next = [...edges];
  let addedCount = 0;
  for (let i = 0; i < orderedNodes.length - 1; i++) {
    const src = orderedNodes[i];
    const tgt = orderedNodes[i + 1];
    const handles = getOutputHandlesForNode(src);
    const res = connectNodesWithHandle(next, src.id, tgt.id, handles[0] || 'out', edgeDefaults);
    if (res.added) {
      next = res.edges;
      addedCount++;
    }
  }
  return { edges: next, addedCount };
}

export function unlinkSelection(edges, selectedNodeIds, extractAll = false) {
  const idSet = new Set(selectedNodeIds || []);
  const selectedEdges = edges.filter(e => e.selected);
  if (!extractAll && selectedEdges.length > 0 && idSet.size === 0) {
    const next = edges.filter(e => !e.selected);
    return { edges: next, removedCount: edges.length - next.length };
  }
  if (!extractAll && idSet.size === 2) {
    const [a, b] = Array.from(idSet);
    const next = edges.filter(e => !((e.source === a && e.target === b) || (e.source === b && e.target === a)));
    if (next.length !== edges.length) {
      return { edges: next, removedCount: edges.length - next.length };
    }
  }
  if (idSet.size > 0) {
    const next = edges.filter(e => !idSet.has(e.source) && !idSet.has(e.target));
    return { edges: next, removedCount: edges.length - next.length };
  }
  if (selectedEdges.length > 0) {
    const next = edges.filter(e => !e.selected);
    return { edges: next, removedCount: edges.length - next.length };
  }
  return { edges, removedCount: 0 };
}

export function reverseSelectedEdges(edges, nodesById, selectedNodeIds, edgeDefaults) {
  const idSet = new Set(selectedNodeIds || []);
  let flipped = 0;
  const next = edges.map(e => {
    const shouldFlip = e.selected || (idSet.size === 2 && idSet.has(e.source) && idSet.has(e.target));
    if (!shouldFlip) return e;
    flipped++;
    const newSource = e.target;
    const newTarget = e.source;
    const srcNode = nodesById.get(newSource);
    const handles = getOutputHandlesForNode(srcNode);
    const newHandle = handles[0] || 'out';
    return {
      ...createEdgeBetween(newSource, newTarget, newHandle, edgeDefaults),
      selected: e.selected,
    };
  });
  return { edges: next, flipped };
}
