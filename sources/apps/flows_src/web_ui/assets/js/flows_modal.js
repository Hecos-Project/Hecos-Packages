/**
 * flows_modal.js
 * ==============
 * Self-contained native Hecos modal dialogs (Confirm / Alert / Choice) matching
 * the Package Manager dark glass style. Eliminates all browser alert()/confirm()/prompt().
 * Loaded in both flows.html and config_flows.html.
 */
(function () {
  'use strict';

  const MODAL_ID = 'flows-native-modal';

  function _esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function _ensureModal() {
    let overlay = document.getElementById(MODAL_ID);
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = MODAL_ID;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.style.cssText = [
      'display:none',
      'position:fixed',
      'inset:0',
      'width:100%',
      'height:100%',
      'background:rgba(0,0,0,0.78)',
      'backdrop-filter:blur(4px)',
      'z-index:10060',
      'align-items:center',
      'justify-content:center',
      'padding:16px',
      'box-sizing:border-box',
    ].join(';');

    overlay.innerHTML = `
      <div class="flows-nm-card" style="
        background:var(--bg2, var(--flows-bg-darker, #1a1d27));
        border:1px solid var(--border, var(--flows-border, rgba(255,255,255,0.14)));
        border-radius:14px;
        padding:22px;
        max-width:440px;
        width:100%;
        color:var(--text, var(--flows-text, #f1f5f9));
        box-shadow:0 20px 56px rgba(0,0,0,0.65);
        font-family:inherit;
      ">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;">
          <h3 id="flows-nm-title" style="margin:0;font-size:1.05rem;font-weight:700;display:flex;align-items:center;gap:8px;"></h3>
          <button type="button" id="flows-nm-close" title="Close" style="
            background:transparent;border:1px solid rgba(255,255,255,0.14);color:inherit;
            opacity:.7;border-radius:6px;width:28px;height:28px;cursor:pointer;font-size:1rem;line-height:1;
          ">&times;</button>
        </div>
        <div id="flows-nm-msg" style="font-size:0.88rem;line-height:1.5;opacity:0.9;white-space:pre-line;margin-bottom:18px;"></div>
        <div id="flows-nm-actions" style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;padding-top:12px;border-top:1px solid rgba(255,255,255,0.08);"></div>
      </div>`;

    document.body.appendChild(overlay);
    return overlay;
  }

  function _open({ title, icon, iconColor, message, buttons }) {
    return new Promise((resolve) => {
      const overlay = _ensureModal();
      const titleEl = overlay.querySelector('#flows-nm-title');
      const msgEl = overlay.querySelector('#flows-nm-msg');
      const actionsEl = overlay.querySelector('#flows-nm-actions');
      const closeBtn = overlay.querySelector('#flows-nm-close');

      const ic = icon || 'fa-circle-info';
      const icCol = iconColor || 'var(--accent, var(--flows-accent, #38bdf8))';
      titleEl.innerHTML = `<i class="fas ${ic}" style="color:${icCol};"></i><span>${_esc(title || 'Hecos Flows')}</span>`;
      msgEl.textContent = String(message || '');
      actionsEl.innerHTML = '';

      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        overlay.style.display = 'none';
        document.removeEventListener('keydown', onKey);
        overlay.onclick = null;
        closeBtn.onclick = null;
        resolve(value);
      };

      const onKey = (ev) => {
        if (ev.key === 'Escape') { ev.preventDefault(); finish(null); }
      };

      overlay.onclick = (ev) => { if (ev.target === overlay) finish(null); };
      closeBtn.onclick = () => finish(null);
      document.addEventListener('keydown', onKey);

      let primaryBtn = null;
      buttons.forEach((b) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.textContent = b.label;
        const base = 'padding:7px 14px;border-radius:8px;font-size:0.82rem;font-weight:600;cursor:pointer;border:1px solid transparent;transition:filter .15s ease;';
        if (b.variant === 'danger') {
          el.style.cssText = base + 'background:#ef4444;color:#fff;border-color:#dc2626;';
        } else if (b.variant === 'primary') {
          el.style.cssText = base + 'background:var(--accent, var(--flows-accent, #0ea5e9));color:#071321;border-color:rgba(56,189,248,0.6);';
        } else {
          el.style.cssText = base + 'background:rgba(255,255,255,0.06);color:var(--text, var(--flows-text, #e2e8f0));border-color:rgba(255,255,255,0.16);';
        }
        el.onmouseenter = () => { el.style.filter = 'brightness(1.12)'; };
        el.onmouseleave = () => { el.style.filter = ''; };
        el.onclick = () => finish(b.value);
        actionsEl.appendChild(el);
        if (b.primary) primaryBtn = el;
      });

      overlay.style.display = 'flex';
      if (primaryBtn) setTimeout(() => { try { primaryBtn.focus(); } catch (_) {} }, 20);
    });
  }

  window.flowsConfirm = function (optsOrMsg, opts = {}) {
    const o = (typeof optsOrMsg === 'string') ? { ...opts, message: optsOrMsg } : (optsOrMsg || {});
    const isDanger = Boolean(o.danger);
    return _open({
      title: o.title || (isDanger ? 'Confirm Action' : 'Confirm'),
      icon: o.icon || (isDanger ? 'fa-triangle-exclamation' : 'fa-circle-question'),
      iconColor: isDanger ? '#f87171' : undefined,
      message: o.message || '',
      buttons: [
        { label: o.cancelLabel || 'Cancel', value: false, variant: 'secondary' },
        { label: o.confirmLabel || 'Confirm', value: true, variant: isDanger ? 'danger' : 'primary', primary: true },
      ],
    }).then(Boolean);
  };

  window.flowsAlert = function (optsOrMsg, opts = {}) {
    const o = (typeof optsOrMsg === 'string') ? { ...opts, message: optsOrMsg } : (optsOrMsg || {});
    const isErr = Boolean(o.error);
    return _open({
      title: o.title || (isErr ? 'Error' : 'Notice'),
      icon: o.icon || (isErr ? 'fa-circle-exclamation' : 'fa-circle-info'),
      iconColor: isErr ? '#f87171' : undefined,
      message: o.message || '',
      buttons: [
        { label: o.okLabel || 'OK', value: true, variant: isErr ? 'danger' : 'primary', primary: true },
      ],
    });
  };

  window.flowsChoice = function (opts = {}) {
    const buttons = (opts.choices || []).map((c) => ({
      label: c.label,
      value: c.id,
      variant: c.danger ? 'danger' : (c.primary ? 'primary' : 'secondary'),
      primary: Boolean(c.primary),
    }));
    buttons.push({ label: opts.cancelLabel || 'Cancel', value: null, variant: 'secondary' });
    return _open({
      title: opts.title || 'Choose an option',
      icon: opts.icon || 'fa-circle-question',
      message: opts.message || '',
      buttons,
    });
  };

  window.flowsPrompt = function (opts = {}) {
    return new Promise((resolve) => {
      const overlay = _ensureModal();
      const titleEl = overlay.querySelector('#flows-nm-title');
      const msgEl = overlay.querySelector('#flows-nm-msg');
      const actionsEl = overlay.querySelector('#flows-nm-actions');
      const closeBtn = overlay.querySelector('#flows-nm-close');

      const ic = opts.icon || 'fa-folder-plus';
      const icCol = opts.iconColor || 'var(--accent, var(--flows-accent, #38bdf8))';
      titleEl.innerHTML = `<i class="fas ${ic}" style="color:${icCol};"></i><span>${_esc(opts.title || 'Enter value')}</span>`;

      msgEl.innerHTML = '';
      if (opts.message) {
        const p = document.createElement('div');
        p.style.cssText = 'margin-bottom:10px;';
        p.textContent = String(opts.message);
        msgEl.appendChild(p);
      }
      const input = document.createElement('input');
      input.type = 'text';
      input.value = String(opts.defaultValue || '');
      input.placeholder = String(opts.placeholder || '');
      input.maxLength = Number(opts.maxLength || 80);
      input.style.cssText = [
        'width:100%',
        'box-sizing:border-box',
        'padding:9px 11px',
        'border-radius:8px',
        'border:1px solid var(--border, var(--flows-border, rgba(255,255,255,0.18)))',
        'background:var(--bg3, var(--flows-bg, #0d121d))',
        'color:var(--text, var(--flows-text, #f1f5f9))',
        'font-family:inherit',
        'font-size:0.88rem',
        'outline:none',
      ].join(';');
      msgEl.appendChild(input);

      actionsEl.innerHTML = '';
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        overlay.style.display = 'none';
        document.removeEventListener('keydown', onKey);
        overlay.onclick = null;
        closeBtn.onclick = null;
        resolve(val);
      };

      const submit = () => {
        const v = input.value.trim();
        if (!v) {
          input.style.borderColor = '#ef4444';
          input.focus();
          return;
        }
        finish(v);
      };

      const onKey = (ev) => {
        if (ev.key === 'Escape') { ev.preventDefault(); finish(null); }
        else if (ev.key === 'Enter') { ev.preventDefault(); submit(); }
      };

      overlay.onclick = (ev) => { if (ev.target === overlay) finish(null); };
      closeBtn.onclick = () => finish(null);
      document.addEventListener('keydown', onKey);

      const base = 'padding:7px 14px;border-radius:8px;font-size:0.82rem;font-weight:600;cursor:pointer;border:1px solid transparent;transition:filter .15s ease;';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.textContent = opts.cancelLabel || 'Cancel';
      cancelBtn.style.cssText = base + 'background:rgba(255,255,255,0.06);color:var(--text, var(--flows-text, #e2e8f0));border-color:rgba(255,255,255,0.16);';
      cancelBtn.onclick = () => finish(null);

      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.textContent = opts.confirmLabel || 'Save';
      okBtn.style.cssText = base + 'background:var(--accent, var(--flows-accent, #0ea5e9));color:#071321;border-color:rgba(56,189,248,0.6);';
      okBtn.onclick = submit;

      actionsEl.appendChild(cancelBtn);
      actionsEl.appendChild(okBtn);
      overlay.style.display = 'flex';
      setTimeout(() => { try { input.focus(); input.select(); } catch (_) {} }, 25);
    });
  };
})();
