import { useEffect } from 'react';
import bridge from '../bridge.js';
import { flowToRFNodes } from '../utils/conversion.js';

/**
 * Wires window.HecosFlowsBridge._api (live execution telemetry, branch edge
 * animations, render/export) and global window.* toolbar/menubar helpers.
 */
export function useFlowsBridge({
  nodesRef,
  execStateRef,
  execStartTsRef,
  rfInstance,
  defaultEdgeOptions,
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
}) {
  useEffect(() => {
    bridge._api = {
      renderCanvasFromFlow(flowObj) {
        const { nodes: rNodes, edges: rEdges } = flowToRFNodes(flowObj);
        setNodes(rNodes);
        setEdges(rEdges);
        execStateRef.current = {};
        setTimeout(() => {
          if (rfInstance) rfInstance.fitView({ padding: 0.15, duration: 300 });
        }, 80);
      },
      exportFlowFromCanvas: exportFlow,
      setNodeState(stepId, state, meta) {
        execStateRef.current[stepId] = state;
        const now = Date.now();
        let durationMs;
        let execStartTs;
        if (state === 'running') {
          execStartTsRef.current[stepId] = now;
          execStartTs = now;
        } else if (state === 'done' || state === 'error') {
          const started = execStartTsRef.current[stepId];
          if (started) durationMs = Math.max(1, now - started);
        }

        let detectedBranch;
        if (state === 'done' && meta?.output) {
          const rawOut = String(meta.output);
          if (/['"]in_window['"]\s*:\s*True/i.test(rawOut) || /['"]passed['"]\s*:\s*True/i.test(rawOut) || /['"]matched['"]\s*:\s*True/i.test(rawOut) || rawOut.trim() === 'True') {
            detectedBranch = 'true_branch';
          } else if (/['"]in_window['"]\s*:\s*False/i.test(rawOut) || /['"]passed['"]\s*:\s*False/i.test(rawOut) || /['"]matched['"]\s*:\s*False/i.test(rawOut) || rawOut.trim() === 'False') {
            detectedBranch = 'false_branch';
          }
        }

        setNodes(nds => nds.map(n => {
          if (n.id !== stepId) return n;
          const nextData = {
            ...n.data,
            execState: state,
            ...(execStartTs !== undefined ? { execStartTs } : {}),
            ...(durationMs !== undefined ? { durationMs } : {}),
            ...(state === 'running' ? { lastError: '', runCount: (n.data.runCount || 0) + 1 } : {}),
            ...(state === 'done' && meta?.output !== undefined ? { lastOutput: meta.output, lastError: '' } : {}),
            ...(state === 'error' && meta?.error !== undefined ? { lastError: meta.error } : {}),
            ...(detectedBranch !== undefined ? { lastBranch: detectedBranch } : {}),
          };
          return { ...n, data: nextData };
        }));

        if (state === 'running' || state === 'done' || state === 'error' || state === 'skipped') {
          setEdges(eds => eds.map(e => {
            if (e.target === stepId) {
              const stroke = state === 'error'
                ? '#ef4444'
                : state === 'running'
                  ? '#22c55e'
                  : state === 'skipped'
                    ? '#64748b'
                    : '#38bdf8';
              return {
                ...e,
                animated: state === 'running',
                style: { ...e.style, stroke, strokeWidth: state === 'running' ? 3 : 2.2 },
              };
            }
            if (state === 'done' && e.source === stepId && detectedBranch) {
              const expectedHandle = detectedBranch.replace('_branch', '');
              const match = e.sourceHandle === expectedHandle;
              return match
                ? { ...e, animated: false, style: { ...e.style, stroke: expectedHandle === 'false' ? '#ef4444' : '#22c55e', strokeWidth: 2.5 } }
                : e;
            }
            return e;
          }));
        }
      },
      finalizeRunStates() {
        Object.keys(execStateRef.current).forEach(k => {
          if (execStateRef.current[k] === 'running') execStateRef.current[k] = 'skipped';
        });
        setNodes(nds => nds.map(n => n.data?.execState === 'running'
          ? { ...n, data: { ...n.data, execState: 'skipped' } }
          : n
        ));
        setEdges(eds => eds.map(e => e.animated ? { ...e, animated: false } : e));
      },
      setNodeAudioState(stepId, isPlaying) {
        setNodes(nds => nds.map(n => n.id === stepId
          ? { ...n, data: { ...n.data, audioPlaying: isPlaying } }
          : n
        ));
      },
      resetNodeStates() {
        execStateRef.current = {};
        execStartTsRef.current = {};
        setNodes(nds => nds.map(n => ({
          ...n,
          data: {
            ...n.data,
            execState: null,
            execStartTs: null,
            durationMs: null,
            lastOutput: '',
            lastError: '',
            lastBranch: '',
          },
        })));
        setEdges(eds => eds.map(e => ({
          ...e,
          animated: false,
          style: { ...defaultEdgeOptions.style },
        })));
      },
      deleteSelectedNodes: deleteSelected,
      undo: performUndo,
      redo: performRedo,
      setInteractionMode(mode) {
        setInteractionMode(mode);
      },
    };

    window.togglePalette = () => setPaletteOpen(p => !p);
    window.chainSelectedFlowNodes = chainSelected;
    window.unlinkSelectedFlowNodes = unlinkSelected;
    window.reverseSelectedFlowEdges = reverseSelected;
    window.addFlowArea = () => handleContextMenuAction('ADD_AREA');
    window.rearrangeFlowNodes = () => handleContextMenuAction('REARRANGE_NODES');
    window.setFlowsNodeSkin = (skin) => updateNodeSkin(skin);
    window.setFlowsGridStyle = (style) => {
      if (['dots', 'lines', 'cross', 'blueprint', 'none'].includes(style)) updateGridPrefs({ style });
    };
    window.setFlowsGridSize = (size) => {
      const n = Number(size);
      if ([16, 20, 32, 50].includes(n)) updateGridPrefs({ size: n });
    };
    window.toggleFlowsRulers = toggleRulers;
    window.toggleFlowsSnap = toggleSnap;
    window.toggleGroup = (id) => handleContextMenuAction('TOGGLE_GROUP', { id });
    window.groupSelected = () => handleContextMenuAction('GROUP_SELECTED');
    window.ungroupSelected = (id) => {
      const nds = nodesRef.current;
      const groupNode = id ? nds.find(n => n.id === id) : nds.find(n => n.selected && n.type === 'groupNode');
      if (groupNode) handleContextMenuAction('UNGROUP', groupNode);
    };

    return () => { bridge._api = null; };
  }, [
    setNodes, setEdges, setPaletteOpen, setInteractionMode,
    exportFlow, deleteSelected, rfInstance, performUndo, performRedo,
    execStateRef, execStartTsRef, nodesRef, defaultEdgeOptions,
    chainSelected, unlinkSelected, reverseSelected, handleContextMenuAction,
    updateNodeSkin, updateGridPrefs, toggleRulers, toggleSnap,
  ]);
}
