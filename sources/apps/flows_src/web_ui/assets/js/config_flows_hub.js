/**
 * config_flows_hub.js
 * ===================
 * Central Hub controller for Flows: tabs, health diagnostics, grouped flow
 * list, backup/restore, default delivery channels, and global presets.
 * Sound slot controls live in config_flows_sounds.js.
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

  let _cachedHubFlows = [];
  const _HUB_GRP_KEY = 'hecos_flows_hub_collapsed_groups';
  const _HUB_CAT_KEY = 'hecos_flows_hub_cat_filter';
  const _HUB_SRC_KEY = 'hecos_flows_hub_source_filter';
  const _HUB_ST_KEY  = 'hecos_flows_hub_status_filter';

  function _readLS(k, fb = '') {
    try { const v = localStorage.getItem(k); return v === null ? fb : v; } catch (_) { return fb; }
  }
  function _writeLS(k, v) {
    try { localStorage.setItem(k, String(v || '')); } catch (_) {}
  }

  let _catFilter = _readLS(_HUB_CAT_KEY, '');
  let _srcFilter = _readLS(_HUB_SRC_KEY, '');
  let _statusFilter = _readLS(_HUB_ST_KEY, 'all'); // 'all' | 'active' | 'disabled'

  function _isCompanionFlow(f) {
    return (f.group === 'Proactive Companion')
      || String(f.group || '').startsWith('Companion ·')
      || (Array.isArray(f.tags) && f.tags.includes('proactive'));
  }

  function _matchesSource(f, src) {
    if (!src) return true;
    if (src === 'companion') return _isCompanionFlow(f);
    if (src === 'pack') return Boolean(f.is_pack_flow && !(f.is_core_builtin && !f.is_overridden_pack));
    if (src === 'core') return Boolean(f.is_core_builtin && !f.is_overridden_pack);
    if (src === 'custom') return !f.is_pack_flow && !f.is_core_builtin;
    return true;
  }

  function _syncFilterControls(baseFlows) {
    // 1. Category dropdown (many choices -> <select>)
    const catSel = document.getElementById('flows-hub-cat-select');
    if (catSel) {
      const counts = new Map();
      baseFlows.forEach((f) => {
        const g = String(f.group || 'General').trim() || 'General';
        counts.set(g, (counts.get(g) || 0) + 1);
      });
      if (_catFilter && !counts.has(_catFilter)) {
        _catFilter = '';
        _writeLS(_HUB_CAT_KEY, '');
      }
      const opts = [`<option value="">All Categories (${baseFlows.length})</option>`];
      Array.from(counts.keys()).sort((a, b) => a.localeCompare(b)).forEach((g) => {
        const sel = g === _catFilter ? ' selected' : '';
        opts.push(`<option value="${_esc(g)}"${sel}>${_esc(g)} (${counts.get(g)})</option>`);
      });
      catSel.innerHTML = opts.join('');
    }

    // 2. Source dropdown (many choices -> <select>)
    const srcSel = document.getElementById('flows-hub-source-select');
    if (srcSel) srcSel.value = _srcFilter;

    // 3. Status button chips (3 choices -> rectangular Hecos .type-filter-chip buttons)
    const chipsEl = document.getElementById('flows-hub-status-chips');
    if (chipsEl) {
      const activeCnt = baseFlows.filter((f) => f.enabled !== false).length;
      const disabledCnt = baseFlows.length - activeCnt;
      const qVal = (document.getElementById('flows-hub-search')?.value || '').trim();
      const hasAnyFilter = Boolean(_catFilter || _srcFilter || (_statusFilter && _statusFilter !== 'all') || qVal);
      chipsEl.innerHTML = [
        `<button type="button" class="type-filter-chip ${_statusFilter === 'all' ? 'active' : ''}" onclick="window.setFlowsHubStatus('all')">All (${baseFlows.length})</button>`,
        `<button type="button" class="type-filter-chip ${_statusFilter === 'active' ? 'active' : ''}" onclick="window.setFlowsHubStatus('active')"><i class="fas fa-circle" style="font-size:6px;color:#22c55e;"></i> Active (${activeCnt})</button>`,
        `<button type="button" class="type-filter-chip ${_statusFilter === 'disabled' ? 'active' : ''}" onclick="window.setFlowsHubStatus('disabled')"><i class="fas fa-circle" style="font-size:6px;color:#64748b;"></i> Disabled (${disabledCnt})</button>`,
        hasAnyFilter
          ? `<button type="button" class="btn btn-sm btn-secondary" style="margin-left:auto;padding:3px 9px;font-size:11px;" onclick="window.resetFlowsHubFilters()"><i class="fas fa-rotate-left"></i> Reset Filters</button>`
          : '',
      ].join('');
    }
  }

  window.setFlowsHubCategory = function (cat) {
    _catFilter = String(cat || '');
    _writeLS(_HUB_CAT_KEY, _catFilter);
    window.renderFlowsHubGroups();
  };

  window.setFlowsHubSource = function (src) {
    _srcFilter = String(src || '');
    _writeLS(_HUB_SRC_KEY, _srcFilter);
    window.renderFlowsHubGroups();
  };

  window.setFlowsHubStatus = function (st) {
    _statusFilter = (st === 'active' || st === 'disabled') ? st : 'all';
    _writeLS(_HUB_ST_KEY, _statusFilter);
    window.renderFlowsHubGroups();
  };

  window.resetFlowsHubFilters = function () {
    _catFilter = '';
    _srcFilter = '';
    _statusFilter = 'all';
    _writeLS(_HUB_CAT_KEY, '');
    _writeLS(_HUB_SRC_KEY, '');
    _writeLS(_HUB_ST_KEY, 'all');
    const inp = document.getElementById('flows-hub-search');
    if (inp) inp.value = '';
    window.renderFlowsHubGroups();
  };

  function _getCollapsedHubGroups() {
    try { return new Set(JSON.parse(localStorage.getItem(_HUB_GRP_KEY) || '[]')); }
    catch (_) { return new Set(); }
  }
  function _saveCollapsedHubGroups(setObj) {
    try { localStorage.setItem(_HUB_GRP_KEY, JSON.stringify(Array.from(setObj))); } catch (_) {}
  }

  window.toggleFlowsHubGroup = function (groupName) {
    const col = _getCollapsedHubGroups();
    if (col.has(groupName)) col.delete(groupName);
    else col.add(groupName);
    _saveCollapsedHubGroups(col);
    const el = document.querySelector(`.flw-grp-card[data-flw-grp="${CSS.escape(groupName)}"]`);
    if (el) el.classList.toggle('is-collapsed', col.has(groupName));
  };

  window.toggleAllFlowsHubGroups = function (expand) {
    const cards = Array.from(document.querySelectorAll('.flw-grp-card[data-flw-grp]'));
    const col = expand ? new Set() : new Set(cards.map(c => c.getAttribute('data-flw-grp')));
    _saveCollapsedHubGroups(col);
    cards.forEach(c => c.classList.toggle('is-collapsed', !expand));
  };

  window.renderFlowsHubGroups = function () {
    const list = document.getElementById('flows-config-list');
    if (!list) return;
    if (!_cachedHubFlows.length) {
      _syncFilterControls([]);
      list.innerHTML = '<p style="color:var(--muted);font-size:13px;margin:6px 0;">No flows saved yet. <a href="/flows" target="_blank">Create your first flow →</a></p>';
      return;
    }

    const q = (document.getElementById('flows-hub-search')?.value || '').trim().toLowerCase();
    // Apply source + search first so category & status counts stay accurate
    const baseFlows = _cachedHubFlows.filter((f) => {
      if (!_matchesSource(f, _srcFilter)) return false;
      if (!q) return true;
      const hay = `${f.name || ''} ${f.id || ''} ${f.group || ''} ${f.trigger_type || ''}`.toLowerCase();
      return hay.includes(q);
    });
    _syncFilterControls(baseFlows);

    const filtered = baseFlows.filter((f) => {
      const g = String(f.group || 'General').trim() || 'General';
      if (_catFilter && g !== _catFilter) return false;
      if (_statusFilter === 'active' && f.enabled === false) return false;
      if (_statusFilter === 'disabled' && f.enabled !== false) return false;
      return true;
    });

    if (!filtered.length) {
      list.innerHTML = `<p style="color:var(--muted);font-size:12.5px;margin:6px 0;">No flows match the active filters${q ? ` ("${_esc(q)}")` : ''}.</p>`;
      return;
    }

    const byGroup = new Map();
    for (const f of filtered) {
      const g = String(f.group || 'General').trim() || 'General';
      if (!byGroup.has(g)) byGroup.set(g, []);
      byGroup.get(g).push(f);
    }

    const groupNames = Array.from(byGroup.keys()).sort((a, b) => a.localeCompare(b));
    const collapsedSet = _getCollapsedHubGroups();

    list.innerHTML = '<div style="display:flex; flex-direction:column; gap:9px;">' + groupNames.map((gName) => {
      const items = byGroup.get(gName).sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)));
      const enabledCount = items.filter(x => x.enabled !== false).length;
      const isCollapsed = !q && !_catFilter && collapsedSet.has(gName);
      const rowsHtml = items.map((f) => {
        const dotColor = f.enabled ? '#22c55e' : '#64748b';
        const trigger = `${f.trigger_type || 'manual'}${f.trigger_expr ? ` (${f.trigger_expr})` : ''}`;
        const isComp = (f.group === 'Proactive Companion') || String(f.group || '').startsWith('Companion ·') || (Array.isArray(f.tags) && f.tags.includes('proactive'));
        const syncBadge = isComp ? '<span class="flw-badge is-sync"><i class="fas fa-diagram-project"></i> Companion</span>' : '';
        const packBadge = f.is_pack_flow
          ? (f.is_core_builtin && !f.is_overridden_pack
              ? '<span class="flw-badge" style="border-color:rgba(168,85,247,0.45);color:#c084fc;" title="Built-in Core Companion rule"><i class="fas fa-microchip"></i> Core</span>'
              : `<span class="flw-badge" title="${_esc(f.source_pack_name || f.source_pack_id)}"><i class="fas fa-box-open"></i> ${_esc(f.is_overridden_pack ? 'Edited' : 'Pack')}</span>`)
          : '';
        return `
          <div class="flw-list-row">
            <div style="min-width:0;">
              <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap;">
                <span style="width:8px;height:8px;border-radius:50%;background:${dotColor};display:inline-block;"></span>
                <strong style="font-size:13px;">${_esc(f.name || f.id)}</strong>
                ${packBadge}
                ${syncBadge}
              </div>
              <div style="color:var(--muted);font-size:11px;margin-top:2px;">
                <code>${_esc(f.id)}</code> &middot; ${_esc(trigger)} &middot; ${Number(f.step_count || 0)} steps
                ${f.last_run ? ' &middot; last: ' + _esc(String(f.last_run).slice(0, 19)) : ''}
              </div>
            </div>
            <div style="display:flex; gap:6px; align-items:center;">
              <a href="/flows?open=${encodeURIComponent(f.id)}" target="_blank" class="btn btn-sm btn-secondary" style="text-decoration:none;" title="Open in visual node editor">
                <i class="fas fa-diagram-project"></i> Open
              </a>
              <button type="button" class="btn btn-sm btn-secondary" onclick="window.toggleFlow('${_esc(f.id)}', ${!f.enabled})" title="${f.enabled ? 'Disable flow' : 'Enable flow'}">
                <i class="fas fa-${f.enabled ? 'pause' : 'play'}"></i>
              </button>
            </div>
          </div>`;
      }).join('');

      const icon = gName.toLowerCase().includes('companion') ? 'fa-diagram-project' : (gName.toLowerCase().includes('test') ? 'fa-flask' : 'fa-folder');
      return `
        <div class="flw-grp-card${isCollapsed ? ' is-collapsed' : ''}" data-flw-grp="${_esc(gName)}">
          <button type="button" class="flw-grp-head" onclick="window.toggleFlowsHubGroup('${_esc(gName).replace(/'/g, "\\'")}')">
            <i class="fas fa-chevron-down flw-grp-chev"></i>
            <i class="fas ${icon}" style="color:var(--accent);"></i>
            <span>${_esc(gName)}</span>
            <span class="flw-grp-count">${enabledCount} / ${items.length}</span>
          </button>
          <div class="flw-grp-body">${rowsHtml}</div>
        </div>`;
    }).join('') + '</div>';
  };

  window.refreshFlowsList = function () {
    const list = document.getElementById('flows-config-list');
    if (!list) return;
    fetch('/api/flows/list', { cache: 'no-store' })
      .then((r) => r.json())
      .then((data) => {
        _cachedHubFlows = (data && data.ok && Array.isArray(data.flows)) ? data.flows : [];
        window.renderFlowsHubGroups();
      })
      .catch(() => {
        list.innerHTML = '<p style="color:#ef4444;font-size:13px;">Error loading flows.</p>';
      });
  };

  window.refreshFlowsHub = function () {
    _syncFlowsSlider();
    window.refreshFlowsHealth();
    window.refreshFlowsList();
    if (typeof window.refreshFlowsRadarSounds === 'function') window.refreshFlowsRadarSounds();
  };

  window.toggleFlow = function (flowId, enable) {
    fetch(`/api/flows/${encodeURIComponent(flowId)}/${enable ? 'enable' : 'disable'}`, { method: 'POST' })
      .then((r) => r.json())
      .then(() => window.refreshFlowsHub())
      .catch((e) => console.error('Toggle flow error:', e));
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
