/**
 * config_flows_sounds.js
 * ======================
 * Central Hub controller for Live Radar Sci-Fi sound slots:
 * load, save, browse filesystem, preview, reset, and cross-tab sync.
 */
(function () {
  'use strict';

  function _esc(s) {
    if (typeof window._flwHubEsc === 'function') return window._flwHubEsc(s);
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  let _radarSoundsDir = '';

  function _notifyRadarSoundsUpdated() {
    try {
      if (window.HecosLiveRadarSFX && typeof window.HecosLiveRadarSFX.reload === 'function') {
        window.HecosLiveRadarSFX.reload();
      }
      if (typeof BroadcastChannel !== 'undefined') {
        const ch = new BroadcastChannel('hecos_radar_sounds_sync');
        ch.postMessage({ type: 'sounds_updated', ts: Date.now() });
        ch.close();
      }
    } catch (_) {}
  }

  function _renderRadarSounds(sounds) {
    const list = document.getElementById('flw-radar-sounds-list');
    if (!list) return;
    const entries = Object.values(sounds || {});
    if (!entries.length) {
      list.innerHTML = '<div style="color:var(--muted);font-size:12.5px;">No sound slots available.</div>';
      return;
    }
    list.innerHTML = entries.map(s => {
      const pct = Math.round(Number(s.vol ?? 0.22) * 100);
      const isEnabled = s.enabled !== false;
      const statusBadge = !s.exists
        ? '<span class="flw-badge" style="border-color:rgba(239,68,68,.55);color:#f87171;"><i class="fas fa-triangle-exclamation"></i> Missing</span>'
        : (!isEnabled
            ? '<span class="flw-badge" style="border-color:rgba(148,163,184,.45);color:#94a3b8;"><i class="fas fa-volume-xmark"></i> Muted</span>'
            : (s.is_custom ? '<span class="flw-badge is-sync"><i class="fas fa-check"></i> Custom</span>' : '<span class="flw-badge">Default</span>'));
      return `
        <div class="flw-list-row${isEnabled ? '' : ' is-disabled'}" style="gap:10px;" data-sound-key="${_esc(s.key)}">
          <div style="display:flex; align-items:center; gap:10px; min-width:210px; flex:0 0 235px;">
            <label class="switch is-small" style="flex-shrink:0;" title="${isEnabled ? 'Disable this sound' : 'Enable this sound'}">
              <input type="checkbox" class="flw-snd-enabled" ${isEnabled ? 'checked' : ''}
                     onchange="window.saveFlowsRadarSound('${_esc(s.key)}', null, null, this.checked)">
              <span class="slider"></span>
            </label>
            <div style="min-width:0;">
              <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                <strong style="font-size:12.5px;">${_esc(s.label)}</strong>
                ${statusBadge}
              </div>
              <div style="font-size:10.5px; color:var(--muted); margin-top:2px;"><code>${_esc(s.key)}</code> · default: <code>${_esc(s.default_file)}</code></div>
            </div>
          </div>
          <div style="display:flex; gap:6px; align-items:center; flex:1 1 250px; min-width:220px;">
            <input type="text" class="flw-snd-path" value="${_esc(s.file)}"
                   style="flex:1; min-width:120px;"
                   placeholder="${_esc(s.default_file)}"
                   onchange="window.saveFlowsRadarSound('${_esc(s.key)}', this.value, null, null)">
            <button type="button" class="btn btn-sm btn-secondary"
                    onclick="window.browseFlowsRadarSound('${_esc(s.key)}')"
                    title="Browse filesystem for any audio file">
              <i class="fas fa-folder-open"></i>
            </button>
            <button type="button" class="btn btn-sm btn-secondary"
                    onclick="window.previewFlowsRadarSound('${_esc(s.key)}')"
                    title="Play preview of this sound">
              <i class="fas fa-play"></i>
            </button>
            <button type="button" class="btn btn-sm btn-secondary"
                    onclick="window.resetFlowsRadarSound('${_esc(s.key)}')"
                    title="Restore default (${_esc(s.default_file)})">
              <i class="fas fa-rotate-left"></i>
            </button>
          </div>
          <div style="display:flex; align-items:center; gap:6px; min-width:125px;">
            <i class="fas fa-volume-low" style="font-size:11px;color:var(--muted);"></i>
            <input type="range" min="0" max="100" step="2" value="${pct}" class="flw-snd-vol" style="width:74px;"
                   oninput="this.nextElementSibling.textContent=this.value+'%'"
                   onchange="window.saveFlowsRadarSound('${_esc(s.key)}', null, this.value / 100, null)">
            <span style="font-size:11px; min-width:30px; text-align:right;">${pct}%</span>
          </div>
        </div>`;
    }).join('');
  }

  window.refreshFlowsRadarSounds = async function () {
    try {
      const res = await fetch('/api/flows/radar-sounds', { cache: 'no-store' });
      const d = await res.json();
      if (!d.ok) return;
      _radarSoundsDir = d.sounds_dir || '';
      _renderRadarSounds(d.sounds);
    } catch (_) {}
  };

  window.saveFlowsRadarSound = async function (key, filePath, volVal, enabledVal) {
    const row = document.querySelector(`.flw-list-row[data-sound-key="${CSS.escape(key)}"]`);
    const file = filePath !== null ? filePath : (row?.querySelector('.flw-snd-path')?.value || '');
    const vol = volVal !== null ? volVal : ((Number(row?.querySelector('.flw-snd-vol')?.value || 22)) / 100);
    const enabled = (typeof enabledVal === 'boolean') ? enabledVal : Boolean(row?.querySelector('.flw-snd-enabled')?.checked !== false);
    try {
      const res = await fetch('/api/flows/radar-sounds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sounds: { [key]: { file: String(file).trim(), vol: Number(vol), enabled } } }),
      });
      const d = await res.json();
      if (!d.ok) throw new Error(d.error || 'Could not save sound');
      _renderRadarSounds(d.sounds);
      _notifyRadarSoundsUpdated();
      if (window.showToast) showToast(`Saved sound for '${key}'`, 'success');
    } catch (err) {
      if (window.showToast) showToast(err.message, 'error');
      else if (window.flowsAlert) window.flowsAlert({ title: 'Sound Save Error', error: true, message: err.message });
    }
  };

  window.browseFlowsRadarSound = function (key) {
    if (!window.HecosFilePicker) {
      if (window.flowsAlert) window.flowsAlert({ title: 'File Picker Unavailable', error: true, message: 'The Hecos File Picker is not available right now.' });
      return;
    }
    window.HecosFilePicker.open({
      title: `Select Audio File for "${key}"`,
      mode: 'file',
      initialPath: _radarSoundsDir || 'C:\\',
      onSelect: (selectedPath) => {
        if (!selectedPath) return;
        window.saveFlowsRadarSound(key, selectedPath, null);
      },
    });
  };

  window.previewFlowsRadarSound = function (key) {
    const row = document.querySelector(`.flw-list-row[data-sound-key="${CSS.escape(key)}"]`);
    const file = row?.querySelector('.flw-snd-path')?.value || '';
    const vol = Math.max(0, Math.min(1, Number(row?.querySelector('.flw-snd-vol')?.value || 25) / 100));
    if (!file) return;
    try {
      const a = new Audio(`/api/flows/radar-sounds/preview?path=${encodeURIComponent(file)}&t=${Date.now()}`);
      a.volume = vol;
      a.play().catch(err => {
        if (window.showToast) showToast('Preview failed: ' + err.message, 'error');
      });
    } catch (err) {
      if (window.showToast) showToast('Preview error: ' + err.message, 'error');
    }
  };

  window.resetFlowsRadarSound = async function (key) {
    if (!key) {
      const ok = await window.flowsConfirm({
        title: 'Reset All Radar Sounds',
        icon: 'fa-rotate-left',
        danger: true,
        message: 'Restore ALL Live Radar sounds back to factory defaults?',
        confirmLabel: 'Reset All',
        cancelLabel: 'Cancel',
      });
      if (!ok) return;
    }
    try {
      const res = await fetch('/api/flows/radar-sounds/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(key ? { key } : {}),
      });
      const d = await res.json();
      if (!d.ok) throw new Error(d.error || 'Reset failed');
      _renderRadarSounds(d.sounds);
      _notifyRadarSoundsUpdated();
      if (window.showToast) showToast(key ? `Reset '${key}' to default` : 'All Radar sounds reset to defaults', 'success');
    } catch (err) {
      if (window.showToast) showToast(err.message, 'error');
    }
  };
})();
