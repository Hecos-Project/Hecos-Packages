// ── Single Flow Settings Modal ───────────────────────────────────────────────

function _getActiveFlowMeta() {
  let flow = (typeof _allFlows !== 'undefined' && currentFlowId)
    ? _allFlows.find(f => f.id === currentFlowId)
    : null;
  if (!flow && typeof currentFlowData !== 'undefined' && currentFlowData && typeof currentFlowData === 'object') {
    flow = currentFlowData;
  }
  if (!flow && typeof cmEditor !== 'undefined' && cmEditor && typeof jsyaml !== 'undefined') {
    try {
      const parsed = jsyaml.load(cmEditor.getValue());
      if (parsed && typeof parsed === 'object') flow = parsed;
    } catch (_) {}
  }
  return flow || null;
}

function openFlowSettings() {
  const modal = document.getElementById('modal-flow-settings');
  if (!modal) {
    if (typeof toast === 'function') toast('error', 'Flow Settings modal not found.');
    return;
  }
  const flow = _getActiveFlowMeta();
  if (!flow && !currentFlowId) {
    if (typeof toast === 'function') toast('info', 'Select or create a flow first.');
    return;
  }
  const meta = flow || {};
  const tags = Array.isArray(meta.tags) ? meta.tags : (meta.tags ? [String(meta.tags)] : []);
  document.getElementById('fs-name').value = meta.name || currentFlowId || '';
  document.getElementById('fs-group').value = meta.group || '';
  document.getElementById('fs-tags').value = tags.join(', ');
  document.getElementById('fs-description').value = meta.description || '';
  const gpSel = document.getElementById('fs-global-preset');
  if (gpSel) {
    const curGp = (typeof currentFlowData !== 'undefined' && currentFlowData && currentFlowData.default_global_preset) || meta.default_global_preset || '';
    gpSel.value = curGp;
    fetch('/api/flows/global-presets', { cache: 'no-store' })
      .then(r => r.json())
      .then(data => {
        if (!data.ok || !Array.isArray(data.presets)) return;
        gpSel.innerHTML = '<option value="">Use Active Global Preset (Default)</option>' +
          data.presets.map(p => {
            const hint = [p.tts_engine, p.tts_voice].filter(Boolean).join(' · ');
            const star = p.is_active ? '★ ' : '';
            const safeId = String(p.id).replace(/"/g, '&quot;');
            const safeName = String(p.name).replace(/</g, '&lt;');
            return `<option value="${safeId}">${star}${safeName}${hint ? ` (${hint})` : ''}</option>`;
          }).join('');
        gpSel.value = curGp;
      })
      .catch(() => {});
  }
  modal.classList.add('open');
}

function closeFlowSettings() {
  const modal = document.getElementById('modal-flow-settings');
  if (modal) modal.classList.remove('open');
}

function saveFlowSettings() {
  if (!currentFlowId && (!cmEditor || !cmEditor.getValue().trim())) return;
  const newName = document.getElementById('fs-name').value.trim();
  const newGroup = document.getElementById('fs-group').value.trim();
  const newTags = document.getElementById('fs-tags').value.split(',').map(t => t.trim()).filter(t => t);
  const newDesc = document.getElementById('fs-description').value.trim();
  const newGlobalPreset = (document.getElementById('fs-global-preset')?.value || '').trim();

  if (typeof syncCanvasToYaml === 'function') syncCanvasToYaml();
  if (!cmEditor) { toast('error', 'Editor not ready.'); return; }

  let yamlStr = cmEditor.getValue();
  try {
    const flowObj = jsyaml.load(yamlStr) || {};
    if (newName) flowObj.name = newName;
    if (newGroup) flowObj.group = newGroup; else delete flowObj.group;
    if (newTags.length > 0) flowObj.tags = newTags; else delete flowObj.tags;
    if (newDesc) flowObj.description = newDesc; else delete flowObj.description;
    if (newGlobalPreset) flowObj.default_global_preset = newGlobalPreset; else delete flowObj.default_global_preset;
    yamlStr = jsyaml.dump(flowObj, { indent: 2, lineWidth: -1 });
    cmEditor.setValue(yamlStr);

    if (typeof currentFlowData !== 'undefined' && currentFlowData && typeof currentFlowData === 'object') {
      if (newName) currentFlowData.name = newName;
      if (newGroup) currentFlowData.group = newGroup; else delete currentFlowData.group;
      if (newTags.length > 0) currentFlowData.tags = newTags; else delete currentFlowData.tags;
      if (newDesc) currentFlowData.description = newDesc; else delete currentFlowData.description;
      if (newGlobalPreset) currentFlowData.default_global_preset = newGlobalPreset; else delete currentFlowData.default_global_preset;
    }
    const tlInput = document.getElementById('flow-title');
    if (tlInput && newName) tlInput.value = newName;
    if (typeof _allFlows !== 'undefined' && currentFlowId) {
      const idx = _allFlows.findIndex(f => f.id === currentFlowId);
      if (idx !== -1) {
        if (newName) _allFlows[idx].name = newName;
        _allFlows[idx].group = newGroup || 'General';
        _allFlows[idx].tags = newTags;
        _allFlows[idx].description = newDesc;
      }
    }

    closeFlowSettings();
    saveCurrentFlow(false);
  } catch(e) {
    toast('error', 'Could not apply settings: ' + e.message);
  }
}

window.openFlowSettings = openFlowSettings;
window.closeFlowSettings = closeFlowSettings;
window.saveFlowSettings = saveFlowSettings;
