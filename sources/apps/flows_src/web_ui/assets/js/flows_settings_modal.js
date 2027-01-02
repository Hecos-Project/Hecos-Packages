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

function _formatSubflowInputs(iface) {
  const list = Array.isArray(iface?.inputs) ? iface.inputs : [];
  return list.map(i => {
    if (typeof i === 'string') return i;
    const nm = (i?.name || '').trim();
    if (!nm) return '';
    return (i.default !== undefined && i.default !== '') ? `${nm}=${i.default}` : nm;
  }).filter(Boolean).join(', ');
}

function _formatSubflowOutputs(iface) {
  const list = Array.isArray(iface?.outputs) ? iface.outputs : [];
  return list.map(o => {
    if (typeof o === 'string') return o;
    const nm = (o?.name || '').trim();
    if (!nm) return '';
    const src = (o.from || '').trim();
    return (src && src !== nm) ? `${nm}=${src}` : nm;
  }).filter(Boolean).join(', ');
}

function _parseSubflowInputs(raw) {
  return String(raw || '').split(',').map(s => s.trim()).filter(Boolean).map(tok => {
    const idx = tok.indexOf('=');
    if (idx === -1) return { name: tok, type: 'string', default: '' };
    return { name: tok.slice(0, idx).trim(), type: 'string', default: tok.slice(idx + 1).trim() };
  }).filter(x => x.name);
}

function _parseSubflowOutputs(raw) {
  return String(raw || '').split(',').map(s => s.trim()).filter(Boolean).map(tok => {
    const idx = tok.indexOf('=');
    if (idx === -1) return { name: tok, from: tok };
    const nm = tok.slice(0, idx).trim();
    const src = tok.slice(idx + 1).trim() || nm;
    return { name: nm, from: src };
  }).filter(x => x.name);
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
  const fullData = (typeof currentFlowData !== 'undefined' && currentFlowData && typeof currentFlowData === 'object') ? currentFlowData : meta;
  const emEl = document.getElementById('fs-execution-mode');
  const mpEl = document.getElementById('fs-max-parallel');
  if (emEl) emEl.value = String(fullData.execution_mode || meta.execution_mode || 'single').toLowerCase();
  if (mpEl) mpEl.value = Number(fullData.max_parallel || 4);
  const rEl = document.getElementById('fs-reusable');
  const iEl = document.getElementById('fs-inputs');
  const oEl = document.getElementById('fs-outputs');
  if (rEl) rEl.checked = Boolean(fullData.reusable);
  if (iEl) iEl.value = _formatSubflowInputs(fullData.interface);
  if (oEl) oEl.value = _formatSubflowOutputs(fullData.interface);

  const oneShotCb = document.getElementById('fs-one-shot');
  if (oneShotCb) {
    oneShotCb.checked = Boolean(fullData.trigger && fullData.trigger.one_shot);
  }
  const cmpCb = document.getElementById('fs-companion-expose');
  const cmpRow = document.getElementById('fs-companion-cat-row');
  const cmpCat = document.getElementById('fs-companion-category');
  if (cmpCb) {
    const isCoreBuiltin = Boolean(meta.is_core_builtin);
    const rawCmp = fullData.companion;
    const isExposed = (window.HecosFlowsSync && typeof window.HecosFlowsSync.isCompanionExposed === 'function')
      ? window.HecosFlowsSync.isCompanionExposed(fullData, { isCoreBuiltin, topic: meta.topic })
      : (isCoreBuiltin
          ? true
          : (rawCmp === false
              ? false
              : (Boolean(rawCmp && typeof rawCmp === 'object' && rawCmp.enabled !== false) || Boolean(meta.topic))));
    cmpCb.checked = isExposed;
    cmpCb.disabled = isCoreBuiltin;
    cmpCb.title = isCoreBuiltin ? 'Built-in Core Companion rule (disable it via toggle instead of detaching)' : '';
    if (cmpRow) cmpRow.style.display = isExposed ? 'block' : 'none';
    if (cmpCat) {
      const existingCat = (rawCmp && typeof rawCmp === 'object' && rawCmp.category) ? String(rawCmp.category) : 'flows';
      cmpCat.value = existingCat;
      if (cmpCat.value !== existingCat) cmpCat.value = 'flows';
      cmpCat.disabled = isCoreBuiltin;
    }
  }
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
  const newExecMode = (document.getElementById('fs-execution-mode')?.value || 'single').trim().toLowerCase();
  const newMaxParallel = Math.max(1, Math.min(16, Number(document.getElementById('fs-max-parallel')?.value || 4)));
  const newGlobalPreset = (document.getElementById('fs-global-preset')?.value || '').trim();
  const isReusable = Boolean(document.getElementById('fs-reusable')?.checked);
  const parsedInputs = _parseSubflowInputs(document.getElementById('fs-inputs')?.value || '');
  const parsedOutputs = _parseSubflowOutputs(document.getElementById('fs-outputs')?.value || '');
  const oneShotCb = document.getElementById('fs-one-shot');
  const isOneShot = oneShotCb ? Boolean(oneShotCb.checked) : null;
  const cmpCb = document.getElementById('fs-companion-expose');
  const cmpCat = (document.getElementById('fs-companion-category')?.value || 'flows').trim();
  const cmpExplicit = cmpCb && !cmpCb.disabled ? Boolean(cmpCb.checked) : null;

  if (typeof syncCanvasToYaml === 'function') syncCanvasToYaml();
  if (!cmEditor) { toast('error', 'Editor not ready.'); return; }

  let yamlStr = cmEditor.getValue();
  try {
    const flowObj = jsyaml.load(yamlStr) || {};
    if (newName) flowObj.name = newName;
    if (newGroup) flowObj.group = newGroup; else delete flowObj.group;
    if (newTags.length > 0) flowObj.tags = newTags; else delete flowObj.tags;
    if (newDesc) flowObj.description = newDesc; else delete flowObj.description;
    if (newExecMode && newExecMode !== 'single') flowObj.execution_mode = newExecMode; else delete flowObj.execution_mode;
    if (newExecMode === 'parallel') flowObj.max_parallel = newMaxParallel; else delete flowObj.max_parallel;
    if (newGlobalPreset) flowObj.default_global_preset = newGlobalPreset; else delete flowObj.default_global_preset;
    if (isReusable) flowObj.reusable = true; else delete flowObj.reusable;
    if (parsedInputs.length || parsedOutputs.length) {
      flowObj.interface = {};
      if (parsedInputs.length) flowObj.interface.inputs = parsedInputs;
      if (parsedOutputs.length) flowObj.interface.outputs = parsedOutputs;
    } else {
      delete flowObj.interface;
    }
    if (isOneShot !== null) {
      flowObj.trigger = (flowObj.trigger && typeof flowObj.trigger === 'object') ? { ...flowObj.trigger } : { type: 'manual' };
      if (isOneShot) flowObj.trigger.one_shot = true;
      else delete flowObj.trigger.one_shot;
    }
    if (cmpExplicit === true) {
      const prevCmp = (flowObj.companion && typeof flowObj.companion === 'object') ? { ...flowObj.companion } : {};
      delete prevCmp.enabled;
      const fid = String(flowObj.id || currentFlowId || 'flow').trim();
      flowObj.companion = {
        ...prevCmp,
        managed_by: prevCmp.managed_by || 'flows',
        topic: prevCmp.topic || `custom.${fid}`,
        category: cmpCat || 'flows',
      };
    } else if (cmpExplicit === false) {
      flowObj.companion = false;
    }
    yamlStr = jsyaml.dump(flowObj, { indent: 2, lineWidth: -1 });
    cmEditor.setValue(yamlStr);

    if (typeof currentFlowData !== 'undefined' && currentFlowData && typeof currentFlowData === 'object') {
      if (newName) currentFlowData.name = newName;
      if (newGroup) currentFlowData.group = newGroup; else delete currentFlowData.group;
      if (newTags.length > 0) currentFlowData.tags = newTags; else delete currentFlowData.tags;
      if (newDesc) currentFlowData.description = newDesc; else delete currentFlowData.description;
      if (newGlobalPreset) currentFlowData.default_global_preset = newGlobalPreset; else delete currentFlowData.default_global_preset;
      if (isReusable) currentFlowData.reusable = true; else delete currentFlowData.reusable;
      if (flowObj.interface) currentFlowData.interface = flowObj.interface; else delete currentFlowData.interface;
      if (isOneShot !== null) currentFlowData.trigger = flowObj.trigger;
      if (cmpExplicit !== null) currentFlowData.companion = flowObj.companion;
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
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('hecos-catalog-refresh'));
    }, 450);
  } catch(e) {
    toast('error', 'Could not apply settings: ' + e.message);
  }
}

window.openFlowSettings = openFlowSettings;
window.closeFlowSettings = closeFlowSettings;
window.saveFlowSettings = saveFlowSettings;
