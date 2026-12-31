/**
 * flows_trigger_sync.js
 * =====================
 * Modular shared controller used by BOTH Flows Studio (/flows) and Central Hub
 * (Saved Flows panel) to provide:
 *  1. Unified auto-restart / loop trigger classification & icon/badge rendering
 *     (fa-arrows-spin for event / cron / interval / metric_watch / webhook).
 *  2. Flows Tab Bar right-side status pill + compact Disarm/Arm button.
 *  3. Conflict-free real-time synchronization across Flows Sidebar, Tab Bar,
 *     Central Hub Saved Flows, and Quick Controls Panic Freeze via BroadcastChannel
 *     (with localStorage fallback and per-flow in-flight lock).
 */
(function () {
  'use strict';

  if (window.HecosFlowsSync) return;

  const SYNC_CHANNEL = 'hecos_flows_state_sync';
  const SYNC_LS_KEY = 'hecos_flows_state_sync_ping';
  const QUICK_CHANNEL = 'hecos_quick_controls';
  const SENDER_ID = 'flw_' + Math.random().toString(36).slice(2, 10);

  const AUTO_TRIGGER_TYPES = new Set([
    'event',
    'cron',
    'interval',
    'metric_watch',
    'webhook',
  ]);

  let _bc = null;
  let _qcBc = null;
  let _isFrozen = false;
  const _inFlight = new Set(); // flow_id currently toggling in this tab
  const _listeners = new Set();

  function _esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function _extractTrigger(flowObj) {
    if (!flowObj || typeof flowObj !== 'object') {
      return { type: 'manual', expr: '' };
    }
    // Supports both full flow YAML object ({ trigger: { type, topic, expression, ... } })
    // and list summary object ({ trigger_type, trigger_expr, topic }).
    const trig = (flowObj.trigger && typeof flowObj.trigger === 'object') ? flowObj.trigger : null;
    const rawType = (trig && trig.type) || flowObj.trigger_type || 'manual';
    const type = String(rawType).trim().toLowerCase() || 'manual';
    const oneShot = Boolean((trig && trig.one_shot) || flowObj.one_shot);

    let expr = '';
    if (trig) {
      expr = trig.topic || trig.expression || trig.cron || trig.metric || trig.path || '';
      if (!expr && trig.seconds) expr = `every ${trig.seconds}s`;
      else if (!expr && trig.minutes) expr = `every ${trig.minutes}m`;
      else if (!expr && trig.hours) expr = `every ${trig.hours}h`;
      else if (!expr && trig.every) expr = `every ${trig.every}`;
    }
    if (!expr) {
      expr = flowObj.trigger_expr || (type === 'event' ? (flowObj.topic || '') : '') || '';
    }
    return { type, expr: String(expr || '').trim(), oneShot };
  }

  function _shortExpr(expr, maxLen = 28) {
    const s = String(expr || '').trim();
    if (!s) return '';
    return s.length > maxLen ? s.slice(0, maxLen - 1) + '…' : s;
  }

  /**
   * Classify a flow's trigger and return normalized UI metadata.
   */
  function describeTrigger(flowObj) {
    const { type, expr, oneShot } = _extractTrigger(flowObj);
    const isAuto = AUTO_TRIGGER_TYPES.has(type);
    const enabled = flowObj ? (flowObj.enabled !== false) : false;

    if (!isAuto) {
      return {
        isAuto: false,
        oneShot,
        type,
        expr,
        enabled,
        kindLabel: 'Manual',
        shortLabel: 'Manual',
        iconClass: 'fa-hand-pointer',
        tooltip: 'Manual trigger — runs only when you start it or another flow calls it.',
      };
    }

    let kindLabel = oneShot ? 'One-Shot' : 'Auto-Loop';
    let descPhrase = oneShot ? 'Runs once automatically, then disarms' : 'Auto-restarts automatically';
    if (type === 'event') {
      kindLabel = oneShot ? 'One-Shot' : 'Auto-Loop';
      descPhrase = expr
        ? (oneShot ? `One-Shot on Event Bus: ${expr} (disarms after 1 run)` : `Auto-restarts on Event Bus: ${expr}`)
        : (oneShot ? 'One-Shot on Event Bus signal (disarms after 1 run)' : 'Auto-restarts on Event Bus signal');
    } else if (type === 'interval') {
      kindLabel = oneShot ? 'One-Shot' : 'Loop';
      descPhrase = expr ? (oneShot ? `Runs once (${expr}), then disarms` : `Repeats automatically (${expr})`) : (oneShot ? 'Runs once, then disarms' : 'Repeats on interval schedule');
    } else if (type === 'cron') {
      kindLabel = oneShot ? 'One-Shot' : 'Loop';
      descPhrase = expr ? (oneShot ? `Scheduled once (${expr}), then disarms` : `Scheduled automatically (${expr})`) : (oneShot ? 'Scheduled once, then disarms' : 'Repeats on cron schedule');
    } else if (type === 'metric_watch') {
      kindLabel = oneShot ? 'One-Shot' : 'Auto-Watch';
      descPhrase = expr ? (oneShot ? `Watches metric (${expr}) once, then disarms` : `Monitors system metric (${expr}) and auto-triggers`) : 'Monitors system metric and auto-triggers';
    } else if (type === 'webhook') {
      kindLabel = oneShot ? 'One-Shot' : 'Auto-Loop';
      descPhrase = expr ? (oneShot ? `Triggers once on webhook (${expr}), then disarms` : `Auto-triggers on webhook (${expr})`) : 'Auto-triggers on incoming webhook';
    }

    const detail = _shortExpr(expr, 30);
    const shortLabel = detail ? `${kindLabel} · ${detail}` : `${kindLabel} · ${type}`;
    const stateNote = _isFrozen
      ? 'FROZEN by Panic Stop (will not trigger until Resumed)'
      : (enabled
          ? (oneShot ? 'ARMED (One-Shot — will auto-disarm after 1 trigger)' : 'ARMED (re-triggers automatically until Disarmed or Panic Stop)')
          : 'DISARMED / OFF (will not trigger automatically)');

    return {
      isAuto: true,
      oneShot,
      type,
      expr,
      enabled,
      kindLabel,
      shortLabel,
      iconClass: oneShot ? 'fa-crosshairs' : 'fa-arrows-spin',
      tooltip: `${descPhrase}\nStatus: ${stateNote}`,
    };
  }

  /**
   * Compact inline auto-loop / one-shot icon HTML for Sidebar rows.
   * Returns empty string for manual flows so only auto-triggered flows carry the symbol.
   */
  function buildAutoLoopIconHtml(flowObj, opts = {}) {
    const info = describeTrigger(flowObj);
    if (!info.isAuto) return '';
    const frozen = (typeof opts.frozen === 'boolean') ? opts.frozen : _isFrozen;
    const stateCls = frozen ? 'is-frozen' : (info.enabled ? (info.oneShot ? 'is-oneshot' : 'is-armed') : 'is-off');
    const icon = frozen ? 'fa-snowflake' : info.iconClass;
    const extraCls = opts.className ? ' ' + opts.className : '';
    const labelHtml = opts.showLabel
      ? `<span class="flw-loop-lbl">${_esc(frozen ? 'Frozen' : (info.enabled ? info.kindLabel : (info.oneShot ? 'One-Shot Off' : 'Loop Off')))}</span>`
      : '';
    return `<span class="flw-loop-ind ${stateCls}${extraCls}" data-flw-loop="${_esc(flowObj && flowObj.id || '')}" title="${_esc(info.tooltip)}"><i class="fas ${icon}"></i>${labelHtml}</span>`;
  }

  function isCompanionExposed(flowObj, opts = {}) {
    if (!flowObj || typeof flowObj !== 'object') return false;
    if (flowObj.is_core_builtin || (opts && opts.isCoreBuiltin)) return true;
    const rawCmp = flowObj.companion;
    if (rawCmp === false) return false;
    if (rawCmp && typeof rawCmp === 'object') {
      return rawCmp.enabled !== false;
    }
    if (flowObj.topic || (opts && opts.topic)) return true;
    const { type } = _extractTrigger(flowObj);
    return type === 'event' || type === 'metric_watch';
  }

  function _buildScopeBadgeHtml(flowObj, opts = {}) {
    const pills = [];
    const isCmp = isCompanionExposed(flowObj, opts);
    if (isCmp) {
      const cat = (flowObj && flowObj.companion && typeof flowObj.companion === 'object' && flowObj.companion.category)
        ? ` · ${flowObj.companion.category}`
        : '';
      const tip = `Exposed in Proactive Companion${cat} — channels, cooldown, styles & presets are managed in Companion. Change via Flow Settings (⚙).`;
      pills.push(`<span class="flw-tab-scope-pill is-companion" title="${_esc(tip)}"><i class="fas fa-brain"></i><span>Companion</span></span>`);
    } else {
      const tip = 'Pure / Stealth Flow — runs in Hecos Flows only (not listed in Proactive Companion). Change via Flow Settings (⚙).';
      pills.push(`<span class="flw-tab-scope-pill is-pure" title="${_esc(tip)}"><i class="fas fa-diagram-project"></i><span>Pure Flow</span></span>`);
    }

    if (flowObj && flowObj.reusable) {
      const iface = flowObj.interface || {};
      const inCnt = Array.isArray(iface.inputs) ? iface.inputs.length : 0;
      const outCnt = Array.isArray(iface.outputs) ? iface.outputs.length : 0;
      const ioTxt = (inCnt || outCnt) ? ` (${inCnt} in / ${outCnt} out)` : '';
      const subTip = `Reusable Subflow${ioTxt} — available inside the SUBFLOWS category of the Node Palette. Change via Flow Settings (⚙).`;
      pills.push(`<span class="flw-tab-scope-pill is-subflow" title="${_esc(subTip)}"><i class="fas fa-cubes"></i><span>Subflow</span></span>`);
    }

    const trigInfo = describeTrigger(flowObj);
    if (trigInfo.oneShot && !trigInfo.isAuto) {
      const osTip = 'One-Shot flag is ON in Flow Settings (⚙). Switch trigger from Manual to event/cron/interval/metric_watch to auto-fire once and disarm.';
      pills.push(`<span class="flw-tab-scope-pill is-oneshot" title="${_esc(osTip)}"><i class="fas fa-crosshairs"></i><span>One-Shot</span></span>`);
    }

    return pills.join('');
  }

  /**
   * Render the active flow's scope pill (Companion vs Pure Flow), trigger status pill,
   * and compact Disarm/Arm button inside `#flows-tab-trigger-area` (right side of `#flows-tabs`).
   */
  function renderTabTriggerBar(flowObj, opts = {}) {
    const host = document.getElementById('flows-tab-trigger-area');
    if (!host) return;
    if (!flowObj || (!flowObj.id && !opts.flowId)) {
      host.style.display = 'none';
      host.innerHTML = '';
      return;
    }

    const fid = flowObj.id || opts.flowId;
    const frozen = (typeof opts.frozen === 'boolean') ? opts.frozen : _isFrozen;
    const info = describeTrigger(flowObj);
    const scopeHtml = _buildScopeBadgeHtml(flowObj, opts);

    host.style.display = 'flex';
    host.dataset.flowId = fid;

    if (!info.isAuto) {
      host.innerHTML = `
        ${scopeHtml}
        <span class="flw-tab-trig-pill is-manual" title="${_esc(info.tooltip)}">
          <i class="fas fa-hand-pointer"></i>
          <span>Manual</span>
        </span>
      `;
      return;
    }

    const pillCls = frozen ? 'is-frozen' : (info.enabled ? (info.oneShot ? 'is-oneshot' : 'is-armed') : 'is-off');
    const pillIcon = frozen ? 'fa-snowflake' : info.iconClass;
    const pillText = frozen
      ? `${info.kindLabel} · Frozen`
      : (info.enabled ? info.shortLabel : `${info.kindLabel} · Off`);

    const busy = _inFlight.has(fid);
    const btnCls = info.enabled ? 'is-disarm' : 'is-arm';
    const btnIcon = info.enabled ? 'fa-shield-halved' : 'fa-arrows-spin';
    const btnLabel = info.enabled ? 'Disarm' : 'Arm';
    const btnTitle = info.enabled
      ? 'Disable auto-restart for this flow (synced with Sidebar & Central Hub)'
      : 'Re-arm auto-restart for this flow (synced with Sidebar & Central Hub)';

    host.innerHTML = `
      ${scopeHtml}
      <span class="flw-tab-trig-pill ${pillCls}" title="${_esc(info.tooltip)}">
        <i class="fas ${pillIcon}"></i>
        <span class="flw-tab-trig-txt">${_esc(pillText)}</span>
      </span>
      <button type="button"
              class="flw-tab-arm-btn ${btnCls}"
              data-flow-id="${_esc(fid)}"
              data-target-enabled="${info.enabled ? 'false' : 'true'}"
              title="${_esc(btnTitle)}"
              ${busy ? 'disabled' : ''}>
        <i class="fas ${busy ? 'fa-spinner fa-spin' : btnIcon}"></i>
        <span>${btnLabel}</span>
      </button>
    `;

    const btn = host.querySelector('.flw-tab-arm-btn');
    if (btn) {
      btn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const nextEn = btn.dataset.targetEnabled === 'true';
        btn.disabled = true;
        const ic = btn.querySelector('i');
        if (ic) ic.className = 'fas fa-spinner fa-spin';
        const res = await setFlowEnabled(fid, nextEn, { source: 'flows_tab' });
        if (!res || !res.ok) {
          // Restore button if request failed or was skipped
          renderTabTriggerBar(flowObj, opts);
        }
      });
    }
  }

  function _notifyListeners(msg) {
    _listeners.forEach((fn) => {
      try { fn(msg); } catch (err) { console.error('[HecosFlowsSync] listener error:', err); }
    });
  }

  function broadcastFlowState(payload) {
    const msg = Object.assign({ sender: SENDER_ID, ts: Date.now() }, payload || {});
    try {
      if (_bc) _bc.postMessage(msg);
    } catch (_) {}
    try {
      localStorage.setItem(SYNC_LS_KEY, JSON.stringify(msg));
    } catch (_) {}
  }

  function _notifyCompanionIfNeeded(companionSyncedCount) {
    if (!companionSyncedCount || companionSyncedCount <= 0) return;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const ch = new BroadcastChannel('hecos_companion_sync');
        ch.postMessage({ type: 'rules_changed', source: 'flows', ts: Date.now() });
        ch.close();
      }
    } catch (_) {}
  }

  /**
   * Unified, conflict-free flow enable/disable action used by Flows Tab Bar,
   * Flows Sidebar, and Central Hub Saved Flows.
   */
  async function setFlowEnabled(flowId, targetEnabled, opts = {}) {
    if (!flowId) return { ok: false, error: 'Missing flowId' };
    if (_inFlight.has(flowId)) return { ok: false, skipped: true };

    _inFlight.add(flowId);
    const enableBool = Boolean(targetEnabled);
    const action = enableBool ? 'enable' : 'disable';

    try {
      const res = await fetch(`/api/flows/${encodeURIComponent(flowId)}/${action}`, {
        method: 'POST',
      });
      const d = await res.json();
      if (!res.ok || !d.ok) throw new Error(d.error || `Could not ${action} flow`);

      const msg = {
        type: 'flow_toggle',
        flow_id: flowId,
        enabled: enableBool,
        source: opts.source || 'ui',
        companion_synced: Number(d.companion_synced || 0),
        sender: SENDER_ID,
        ts: Date.now(),
      };

      // Release in-flight lock BEFORE notifying listeners so UI re-renders unlocked
      _inFlight.delete(flowId);

      // Update local page first, then broadcast to all other open tabs/windows
      _notifyListeners(msg);
      broadcastFlowState(msg);
      _notifyCompanionIfNeeded(msg.companion_synced);

      if (!opts.silent) {
        const label = enableBool ? 'armed (ON)' : 'disarmed (OFF)';
        if (typeof window.toast === 'function') {
          window.toast('ok', `Flow ${label}.`);
        } else if (typeof window.showToast === 'function') {
          window.showToast(`Flow ${label}.`, 'success');
        }
      }
      return { ok: true, enabled: enableBool, data: d };
    } catch (err) {
      if (!opts.silent) {
        if (typeof window.toast === 'function') {
          window.toast('error', 'Could not toggle flow: ' + err.message);
        } else if (typeof window.showToast === 'function') {
          window.showToast('Could not toggle flow: ' + err.message, 'error');
        }
      }
      return { ok: false, error: err.message };
    } finally {
      _inFlight.delete(flowId);
    }
  }

  function setFrozenState(frozen, fromRemote = false) {
    const next = Boolean(frozen);
    if (next === _isFrozen) return;
    _isFrozen = next;
    _notifyListeners({
      type: 'freeze_changed',
      frozen: _isFrozen,
      fromRemote,
      sender: fromRemote ? 'remote' : SENDER_ID,
      ts: Date.now(),
    });
  }

  function isFrozen() {
    return _isFrozen;
  }

  function onSync(fn) {
    if (typeof fn === 'function') _listeners.add(fn);
    return () => _listeners.delete(fn);
  }

  // ── Init Cross-Tab Channels ────────────────────────────────────────────────
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      _bc = new BroadcastChannel(SYNC_CHANNEL);
      _bc.onmessage = (ev) => {
        const msg = ev && ev.data;
        if (!msg || msg.sender === SENDER_ID) return;
        _notifyListeners(Object.assign({ fromRemote: true }, msg));
      };
    }
  } catch (_) {}

  window.addEventListener('storage', (ev) => {
    if (ev.key !== SYNC_LS_KEY || !ev.newValue) return;
    try {
      const msg = JSON.parse(ev.newValue);
      if (!msg || msg.sender === SENDER_ID) return;
      _notifyListeners(Object.assign({ fromRemote: true }, msg));
    } catch (_) {}
  });

  // Listen to Quick Controls Panic Freeze channel
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      _qcBc = new BroadcastChannel(QUICK_CHANNEL);
      _qcBc.onmessage = (ev) => {
        const msg = ev && ev.data;
        if (msg && msg.type === 'panic_changed' && typeof msg.frozen === 'boolean') {
          setFrozenState(msg.frozen, true);
        }
      };
    }
  } catch (_) {}

  // Seed initial frozen state once (lightweight)
  fetch('/api/system/panic_status', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (d && d.ok && typeof d.frozen === 'boolean') {
        setFrozenState(d.frozen, true);
      }
    })
    .catch(() => {});

  window.HecosFlowsSync = {
    AUTO_TRIGGER_TYPES,
    describeTrigger,
    isCompanionExposed,
    buildAutoLoopIconHtml,
    renderTabTriggerBar,
    setFlowEnabled,
    broadcastFlowState,
    setFrozenState,
    isFrozen,
    onSync,
  };
})();
