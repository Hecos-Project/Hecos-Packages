/**
 * config_flows_hub.js
 * ===================
 * Central Hub controller for Flows: sub-tabs, health diagnostics, backup/restore,
 * default delivery channels, and global presets.
 * (All Saved Flows & custom macro-folders live in Flows Studio; proactive rules
 * live in Proactive Companion -> Granular Event Rule Matrix.)
 */
(function () {
  'use strict';

  function _esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  window._flwHubEsc = _esc;

  window.flowsSwitchHubTab = function (tabId) {
    document.querySelectorAll('.flw-tab-btn[data-flw-tab]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.flwTab === tabId);
    });
    document.querySelectorAll('.flw-pane').forEach((p) => {
      p.classList.toggle('is-active', p.id === 'flw-pane-' + tabId);
    });
  };

  function _syncFlowsSlider() {
    const input = document.getElementById('flows-temp');
    const range = document.getElementById('flows-temp-range');
    const val = document.getElementById('flows-temp-val');
    if (input && range && val) {
      const v = input.value !== '' ? parseFloat(input.value) : 0.1;
      const safe = Number.isFinite(v) ? v : 0.1;
      range.value = safe;
      val.textContent = safe;
    }
  }

  window.refreshFlowsHealth = async function () {
    try {
      const res = await fetch('/api/flows/health', { cache: 'no-store' });
      const data = await res.json();
      const d = (data && data.diagnostics) || {};
      const deps = d.dependencies || {};

      const setTile = (id, txt, cls) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.textContent = txt;
        el.className = 'flw-stat-val' + (cls ? ' ' + cls : '');
      };

      if (d.bundle_js_exists && d.bundle_css_exists) {
        setTile('flw-stat-canvas', `OK (${Math.round((d.bundle_js_bytes || 0) / 1024)} KB)`, 'is-ok');
      } else {
        setTile('flw-stat-canvas', 'MISSING', 'is-err');
      }
      setTile('flw-stat-actions', String(d.actions_count ?? 0), '');
      const syncTxt = d.companion_synced_count ? ` (${d.companion_synced_count} synced)` : '';
      setTile('flw-stat-flows', `${d.flows_count ?? 0}${syncTxt}`, '');
      setTile('flw-stat-packs', `${d.flow_packs_count ?? 0} (${d.pack_flows_count ?? 0} flows)`, '');

      if (!deps.apscheduler) setTile('flw-stat-sched', 'NO APScheduler', 'is-warn');
      else if (d.scheduler_enabled === false) setTile('flw-stat-sched', 'OFF (Manual)', 'is-warn');
      else setTile('flw-stat-sched', 'Active', 'is-ok');

      const missingDeps = Object.entries(deps).filter(([, ok]) => !ok).map(([k]) => k);
      setTile('flw-stat-deps', missingDeps.length ? `Missing: ${missingDeps.join(', ')}` : 'All OK', missingDeps.length ? 'is-warn' : 'is-ok');
    } catch (_) {}
  };

  window.refreshFlowsHub = function () {
    _syncFlowsSlider();
    window.refreshFlowsHealth();
    if (typeof window.refreshFlowsRadarSounds === 'function') window.refreshFlowsRadarSounds();
  };

  window.flowsBackup = async function () {
    try {
      if (window.showToast) showToast('Preparing flows backup...', 'info');
      const res = await fetch('/api/flows/backup');
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Backup failed');
      const payload = { type: 'hecos_flows_backup', exported_at: new Date().toISOString(), flows: data.flows };
      const filename = `hecos_flows_backup_${new Date().toISOString().split('T')[0]}.json`;
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (window.showToast) showToast(`Backup of ${data.count} flows completed`, 'success');
    } catch (err) {
      if (window.showToast) showToast(err.message, 'error');
      else if (window.flowsAlert) window.flowsAlert({ title: 'Backup Error', error: true, message: err.message });
    }
  };

  window.flowsRestoreFile = async function (event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    event.target.value = '';
    const mode = await (window.flowsChoice ? window.flowsChoice({
      title: 'Restore Flows',
      icon: 'fa-upload',
      message: 'Choose how to restore the selected backup file:',
      choices: [
        { id: 'merge', label: 'Merge (keep existing)', primary: true },
        { id: 'replace', label: 'Replace all', danger: true },
      ],
    }) : Promise.resolve(null));
    if (!mode) return;
    if (mode === 'replace') {
      const ok = await window.flowsConfirm({
        title: 'Delete All Existing Flows?',
        danger: true,
        message: 'ALL existing flows will be deleted before restoring the backup. Continue?',
        confirmLabel: 'Delete & Replace',
        cancelLabel: 'Cancel',
      });
      if (!ok) return;
    }
    try {
      const payload = JSON.parse(await file.text());
      const flows = payload.flows || payload;
      if (!Array.isArray(flows)) throw new Error('Invalid file: flows list missing.');
      const res = await fetch('/api/flows/restore', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flows, mode }),
      });
      const result = await res.json();
      if (!result.ok) throw new Error(result.error || 'Restore failed');
      if (window.showToast) showToast(`Restored ${result.imported} flows` + (result.skipped ? ` (${result.skipped} skipped)` : ''), 'success');
      window.refreshFlowsHub();
    } catch (err) {
      if (window.showToast) showToast(err.message, 'error');
      else if (window.flowsAlert) window.flowsAlert({ title: 'Restore Error', error: true, message: err.message });
    }
  };

  let _flowsAvailableChannels = [];

  function _parseDefaultChannelsVal(raw) {
    if (Array.isArray(raw)) return raw.map(x => String(x).trim()).filter(Boolean);
    if (typeof raw === 'string') return raw.split(',').map(x => x.trim()).filter(Boolean);
    return [];
  }

  function _renderFlowsDefaultChannels(selectedList) {
    const row = document.getElementById('flows-default-channels-row');
    if (!row) return;
    if (!_flowsAvailableChannels.length) {
      row.innerHTML = '<span style="font-size:11.5px;color:var(--muted);">No channels available.</span>';
      return;
    }
    const selSet = new Set(selectedList);
    row.innerHTML = _flowsAvailableChannels.map(ch => {
      const on = selSet.has(ch.id);
      return `<button type="button" class="flw-ch-pill${on ? ' is-active' : ''}" data-flw-ch="${_esc(ch.id)}" aria-pressed="${on ? 'true' : 'false'}" onclick="window.flowsToggleDefaultChannel('${_esc(ch.id)}')" title="${_esc(ch.id)}">
        <i class="fas ${_esc(ch.icon || 'fa-paper-plane')}"></i> ${_esc(ch.label)}
      </button>`;
    }).join('');
  }

  function _commitFlowsDefaultChannels(nextList) {
    const hid = document.getElementById('flows-default-channels');
    if (hid) hid.value = nextList.join(', ');
    _renderFlowsDefaultChannels(nextList);
    if (window.saveConfig) window.saveConfig(true);
  }

  window.flowsToggleDefaultChannel = function (cid) {
    const hid = document.getElementById('flows-default-channels');
    const cur = _parseDefaultChannelsVal(hid ? hid.value : '');
    const next = cur.includes(cid) ? cur.filter(x => x !== cid) : [...cur, cid];
    _commitFlowsDefaultChannels(next);
  };

  window.flowsSetAllDefaultChannels = function (enableAll) {
    const next = enableAll ? _flowsAvailableChannels.map(c => c.id) : [];
    _commitFlowsDefaultChannels(next);
  };

  window.refreshFlowsDefaultChannels = async function () {
    const hid = document.getElementById('flows-default-channels');
    try {
      const res = await fetch('/api/flows/channels', { cache: 'no-store' });
      const d = await res.json();
      if (!d.ok || !Array.isArray(d.channels)) return;
      _flowsAvailableChannels = d.channels;
      const cur = _parseDefaultChannelsVal(hid ? hid.value : '');
      _renderFlowsDefaultChannels(cur);
    } catch (_) {}
  };

  window.refreshFlowsGlobalPresets = async function () {
    window.refreshFlowsDefaultChannels();
    const sel = document.getElementById('flows-default-global-preset');
    if (!sel) return;
    const prevVal = sel.value || sel.getAttribute('data-saved-value') || '';
    try {
      const res = await fetch('/api/flows/global-presets', { cache: 'no-store' });
      const d = await res.json();
      if (!d.ok || !Array.isArray(d.presets)) return;
      sel.innerHTML = '<option value="">Use Active Global Preset (Default)</option>' +
        d.presets.map(p => {
          const hint = [p.tts_engine, p.tts_voice].filter(Boolean).join(' · ');
          const star = p.is_active ? '★ ' : '';
          return `<option value="${_esc(p.id)}">${star}${_esc(p.name)}${hint ? ` (${_esc(hint)})` : ''}</option>`;
        }).join('');
      if (prevVal) sel.value = prevVal;
    } catch (_) {}
  };

  setTimeout(() => {
    window.refreshFlowsHub();
    window.refreshFlowsGlobalPresets();
  }, 180);
})();
