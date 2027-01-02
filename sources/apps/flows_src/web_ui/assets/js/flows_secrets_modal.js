/**
 * flows_secrets_modal.js
 * ======================
 * Lightweight UI for the Hecos Flows Secrets Vault (/api/flows/secrets).
 * Plaintext secret values are never returned by the server — users can store,
 * rotate, delete keys, and copy `{{ secret.KEY }}` snippets into nodes.
 */
(function () {
  'use strict';

  function _esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function refreshFlowsSecrets() {
    const listEl = document.getElementById('fsv-list');
    if (!listEl) return;
    listEl.innerHTML = '<div style="opacity:.6;font-size:.78rem;padding:8px;">Loading secrets…</div>';
    try {
      const res = await fetch('/api/flows/secrets', { cache: 'no-store' });
      const d = await res.json();
      if (!d.ok) throw new Error(d.error || 'Failed to load secrets');
      const items = Array.isArray(d.secrets) ? d.secrets : [];
      if (!items.length) {
        listEl.innerHTML = '<div style="opacity:.55;font-size:.78rem;padding:10px;text-align:center;">No secrets stored yet. Add an API key or token above.</div>';
        return;
      }
      listEl.innerHTML = items.map(s => `
        <div style="display:flex;align-items:center;gap:8px;padding:7px 10px;border:1px solid var(--flows-border);border-radius:6px;background:rgba(255,255,255,.03);">
          <div style="flex:1;min-width:0;">
            <div style="font-family:'JetBrains Mono',monospace;font-size:.8rem;font-weight:600;color:#7dd3fc;">${_esc(s.key)}</div>
            <div style="font-size:.68rem;color:var(--flows-muted);">${_esc(s.description || '—')} · ${s.length || 0} chars</div>
          </div>
          <button type="button" class="tb-btn" style="padding:3px 8px;font-size:.68rem;" onclick="navigator.clipboard&&navigator.clipboard.writeText('{{ secret.${_esc(s.key)} }}');typeof toast==='function'&&toast('ok','Copied {{ secret.${_esc(s.key)} }}');" title="Copy template reference">
            <i class="fas fa-copy"></i> Copy
          </button>
          <button type="button" class="tb-btn danger" style="padding:3px 8px;font-size:.68rem;" onclick="deleteFlowSecret('${_esc(s.key)}')" title="Delete secret">
            <i class="fas fa-trash"></i>
          </button>
        </div>
      `).join('');
    } catch (e) {
      listEl.innerHTML = `<div style="color:#f87171;font-size:.78rem;padding:8px;">Error: ${_esc(e.message)}</div>`;
    }
  }

  async function saveFlowSecret() {
    const keyEl = document.getElementById('fsv-key');
    const valEl = document.getElementById('fsv-value');
    const descEl = document.getElementById('fsv-desc');
    const key = (keyEl?.value || '').trim();
    const value = valEl?.value ?? '';
    const description = (descEl?.value || '').trim();
    if (!key || !value) {
      if (typeof toast === 'function') toast('error', 'Key and Value are required.');
      return;
    }
    try {
      const res = await fetch('/api/flows/secrets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, value, description }),
      });
      const d = await res.json();
      if (!d.ok) throw new Error(d.error || 'Could not save secret');
      if (keyEl) keyEl.value = '';
      if (valEl) valEl.value = '';
      if (descEl) descEl.value = '';
      if (typeof toast === 'function') toast('ok', `Saved secret "${key}". Use {{ secret.${key} }}`);
      refreshFlowsSecrets();
    } catch (e) {
      if (typeof toast === 'function') toast('error', 'Save failed: ' + e.message);
    }
  }

  async function deleteFlowSecret(key) {
    try {
      const res = await fetch(`/api/flows/secrets/${encodeURIComponent(key)}`, { method: 'DELETE' });
      const d = await res.json();
      if (!d.ok) throw new Error(d.error || 'Delete failed');
      if (typeof toast === 'function') toast('info', `Deleted secret "${key}".`);
      refreshFlowsSecrets();
    } catch (e) {
      if (typeof toast === 'function') toast('error', 'Delete failed: ' + e.message);
    }
  }

  window.openSecretsModal = function () {
    const m = document.getElementById('modal-flows-secrets');
    if (m) {
      m.classList.add('open');
      refreshFlowsSecrets();
    }
  };
  window.closeSecretsModal = function () {
    const m = document.getElementById('modal-flows-secrets');
    if (m) m.classList.remove('open');
  };
  window.saveFlowSecret = saveFlowSecret;
  window.deleteFlowSecret = deleteFlowSecret;
  window.refreshFlowsSecrets = refreshFlowsSecrets;
})();
