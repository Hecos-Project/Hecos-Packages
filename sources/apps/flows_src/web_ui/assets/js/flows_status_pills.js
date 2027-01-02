// ── Flows Header Status Pills (mirrored from Chat topbar) ─────────
// Polls /hecos/status for Hecos Server & active AI Backend reachability.
(function () {
  'use strict';

  const POLL_MS = 5000;
  let _lastServerOnline = null;
  let _lastBackendOnline = null;
  let _offlineCount = 0;
  let _originalTitle = '';
  let _timer = null;

  function _notify(type, msg) {
    if (typeof window.toast === 'function') {
      window.toast(type, msg);
    }
  }

  async function _checkStatus() {
    const serverPill = document.getElementById('tb-server-pill');
    const tbDot = document.getElementById('tb-status-dot');
    const backendPill = document.getElementById('tb-backend-pill');
    const backendDot = document.getElementById('tb-backend-dot');
    const backendIcon = document.getElementById('tb-backend-icon');
    if (!serverPill && !backendPill) return;

    try {
      const res = await fetch('/hecos/status', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = await res.json();

      // Restore title on reconnect
      if (_offlineCount > 0 && _originalTitle) {
        document.title = _originalTitle;
      }
      _offlineCount = 0;

      if (_lastServerOnline === false) {
        let durLabel = '';
        try {
          const ts = Number(sessionStorage.getItem('hecos_was_offline_ts') || 0);
          if (ts > 0) {
            const sec = Math.max(1, Math.round((Date.now() - ts) / 1000));
            durLabel = ` (after ${sec}s)`;
            sessionStorage.removeItem('hecos_was_offline_ts');
          }
        } catch (_) {}
        _notify('ok', `Hecos Server is back Online${durLabel}.`);
      }
      _lastServerOnline = true;

      if (serverPill) {
        serverPill.classList.remove('is-online', 'is-offline', 'is-unknown');
        serverPill.classList.add('is-online');
        serverPill.title = `Hecos Server: Online\nLast config save: ${d.config || '—'}`;
      }
      if (tbDot) {
        tbDot.className = 'tb-status-dot pulsing';
      }

      // Pill 2: Active AI Backend reachability
      const bh = d.backend_health || null;
      if (backendPill) {
        backendPill.classList.remove('is-online', 'is-offline', 'is-unknown');
        if (bh && typeof bh.online === 'boolean') {
          backendPill.classList.add(bh.online ? 'is-online' : 'is-offline');
          if (backendDot) {
            backendDot.className = bh.online ? 'tb-status-dot pulsing' : 'tb-status-dot';
          }
          if (backendIcon) {
            backendIcon.className = (bh.backend_mode === 'cloud')
              ? 'fas fa-cloud tb-status-icon'
              : 'fas fa-microchip tb-status-icon';
          }
          const bLabel = bh.label || d.backend_label || d.backend || 'Unknown';
          const bState = bh.online ? 'Online' : 'Offline';
          const lines = [`AI Backend: ${bLabel} — ${bState}`];
          if (bh.model && bh.model !== '?') lines.push(`Model: ${bh.model}`);
          if (bh.endpoint) lines.push(`Endpoint: ${bh.endpoint}`);
          if (bh.detail) lines.push(`Status: ${bh.detail}`);
          backendPill.title = lines.join('\n');

          if (typeof _lastBackendOnline === 'boolean' && _lastBackendOnline !== bh.online) {
            _notify(
              bh.online ? 'ok' : 'error',
              bh.online
                ? `AI Backend online: ${bLabel}${bh.model ? ' · ' + bh.model : ''}`
                : `AI Backend offline: ${bLabel} — ${bh.detail || 'Unreachable'}`
            );
          }
          _lastBackendOnline = bh.online;
        } else {
          const hasModel = Boolean(d.model && d.model !== '?');
          backendPill.classList.add(hasModel ? 'is-unknown' : 'is-offline');
          if (backendDot) backendDot.className = 'tb-status-dot';
          backendPill.title = `AI Backend: ${d.backend_label || d.backend || 'Unknown'}\nStatus: Checking...`;
        }
      }
    } catch (_) {
      _offlineCount += 1;
      if (!_originalTitle) _originalTitle = document.title;
      document.title = `(${_offlineCount}) Restarting... | ${_originalTitle.replace(/^\(\d+\) Restarting\.\.\. \| /, '')}`;

      if (_lastServerOnline !== false) {
        try {
          if (!sessionStorage.getItem('hecos_was_offline_ts')) {
            sessionStorage.setItem('hecos_was_offline_ts', String(Date.now()));
          }
        } catch (_) {}
        _notify('error', 'Hecos Server offline or restarting — retrying...');
      }
      _lastServerOnline = false;

      if (serverPill) {
        serverPill.classList.remove('is-online', 'is-unknown');
        serverPill.classList.add('is-offline');
        serverPill.title = 'Hecos Server: Offline (reconnecting...)';
      }
      if (tbDot) tbDot.className = 'tb-status-dot';

      if (backendPill) {
        backendPill.classList.remove('is-online', 'is-offline');
        backendPill.classList.add('is-unknown');
        backendPill.title = 'AI Backend: Unknown (Hecos Server offline)';
      }
      if (backendDot) backendDot.className = 'tb-status-dot';
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    _checkStatus();
    if (!_timer) _timer = setInterval(_checkStatus, POLL_MS);
  });
})();
