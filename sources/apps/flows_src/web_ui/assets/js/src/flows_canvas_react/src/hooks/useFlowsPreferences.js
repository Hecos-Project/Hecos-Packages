import { useCallback, useEffect, useState } from 'react';

const VALID_SKINS = ['compact', 'debug', 'instrument'];
const VALID_GRIDS = ['dots', 'lines', 'cross', 'blueprint', 'none'];
const VALID_SIZES = [16, 20, 32, 50];

/**
 * Persists and exposes Flows canvas display preferences:
 * node skin (Compact/Debug/Instrument) and engineering grid/rulers/snap.
 */
export function useFlowsPreferences() {
  const [nodeSkin, setNodeSkin] = useState(() => {
    try {
      const saved = localStorage.getItem('hecos_flows_node_skin');
      if (VALID_SKINS.includes(saved)) return saved;
    } catch {}
    return 'instrument';
  });

  const [gridPrefs, setGridPrefs] = useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('hecos_flows_grid_prefs') || '{}');
      return {
        style: VALID_GRIDS.includes(raw.style) ? raw.style : 'dots',
        size: VALID_SIZES.includes(Number(raw.size)) ? Number(raw.size) : 20,
        rulers: Boolean(raw.rulers),
        snap: Boolean(raw.snap),
      };
    } catch {}
    return { style: 'dots', size: 20, rulers: false, snap: false };
  });

  const updateGridPrefs = useCallback((patch) => {
    setGridPrefs(prev => {
      const next = { ...prev, ...patch };
      try { localStorage.setItem('hecos_flows_grid_prefs', JSON.stringify(next)); } catch {}
      window._flowsGridPrefs = next;
      return next;
    });
  }, []);

  useEffect(() => { window._flowsGridPrefs = gridPrefs; }, [gridPrefs]);

  const updateNodeSkin = useCallback((nextSkin) => {
    if (!VALID_SKINS.includes(nextSkin)) return;
    setNodeSkin(nextSkin);
    try { localStorage.setItem('hecos_flows_node_skin', nextSkin); } catch {}
  }, []);

  const toggleRulers = useCallback(() => {
    setGridPrefs(prev => {
      const next = { ...prev, rulers: !prev.rulers };
      try { localStorage.setItem('hecos_flows_grid_prefs', JSON.stringify(next)); } catch {}
      window._flowsGridPrefs = next;
      return next;
    });
  }, []);

  const toggleSnap = useCallback(() => {
    setGridPrefs(prev => {
      const next = { ...prev, snap: !prev.snap };
      try { localStorage.setItem('hecos_flows_grid_prefs', JSON.stringify(next)); } catch {}
      window._flowsGridPrefs = next;
      return next;
    });
  }, []);

  return {
    nodeSkin,
    updateNodeSkin,
    gridPrefs,
    updateGridPrefs,
    toggleRulers,
    toggleSnap,
  };
}
