/**
 * Quick Links — Sidebar Widget Client Logic
 * Manages CRUD operations for user-pinned links in the chat sidebar.
 */
(function () {
    'use strict';

    const API = '/api/ext/quick_links';
    const COLLAPSED_KEY = 'hecos-ql-collapsed';

    // ── State ────────────────────────────────────────────────────────────────

    let _links = [];
    let _collapsed = localStorage.getItem(COLLAPSED_KEY) === '1';

    // ── Bootstrap ────────────────────────────────────────────────────────────

    function qlInit() {
        _applyCollapsed(_collapsed, false);
        _bindFormInputs();
        _fetchLinks();
        // Keep widget in sync when links are added/removed via AI tools or /links
        window.addEventListener('focus', () => { if (!_isFormOpen()) _fetchLinks(); });
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden && !_isFormOpen()) _fetchLinks();
        });
        window.qlRefresh = _fetchLinks;
    }

    function _isFormOpen() {
        const form = document.getElementById('ql-form');
        return Boolean(form && form.style.display !== 'none');
    }

    // ── API Calls ────────────────────────────────────────────────────────────

    async function _fetchLinks() {
        try {
            const r = await fetch(API);
            if (!r.ok) return;
            const data = await r.json();
            _links = data.links || [];
            _render();
        } catch (e) {
            console.warn('[QuickLinks] fetch error:', e);
        }
    }

    async function _addLink(label, url, icon, target) {
        try {
            const r = await fetch(API, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ label, url, icon, target })
            });
            const data = await r.json().catch(() => ({}));
            if (r.ok && data.ok) {
                _links.push(data.link);
                _render();
                return true;
            }
            _setFormError(data.error || `Save failed (HTTP ${r.status})`);
            return false;
        } catch (e) {
            _setFormError('Network error saving link');
            return false;
        }
    }

    async function _deleteLink(id) {
        const r = await fetch(`${API}/${id}`, { method: 'DELETE' });
        const data = await r.json();
        if (data.ok) {
            _links = _links.filter(l => l.id !== id);
            _render();
        }
    }

    // ── Render ───────────────────────────────────────────────────────────────

    const _DANGEROUS_RE = /^\s*(?:javascript|data|vbscript)\s*:/i;
    const _SAFE_SCHEME_RE = /^(?:https?|ftps?|mailto|tel|file):\/\/|^(?:mailto|tel):/i;
    const _LOCAL_HOST_RE = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(?::\d+)?(?:[/?#]|$)/i;

    function _normalizeUrl(raw) {
        const u = String(raw || '').trim();
        if (!u || _DANGEROUS_RE.test(u)) return '';
        if (/^(?:\/|\.\.?\/|#|\?)/.test(u)) {
            return u.startsWith('//') ? `https:${u}` : u;
        }
        if (_SAFE_SCHEME_RE.test(u)) return u;
        if (_LOCAL_HOST_RE.test(u)) return `http://${u}`;
        return `https://${u}`;
    }

    function _resolveTarget(href, rawTarget) {
        const wantsSelf = rawTarget === '_self';
        const inIframe = (() => {
            try { return window.self !== window.top; } catch (_) { return true; }
        })();
        if (!wantsSelf) return '_blank';
        if (!inIframe) return '_self';
        try {
            const parsed = new URL(href, window.location.href);
            // Inside Control Room iframe: external sites block framing via X-Frame-Options
            return parsed.origin === window.location.origin ? '_top' : '_blank';
        } catch (_) {
            return '_blank';
        }
    }

    const _LOOKS_LIKE_URL_RE = /^(?:https?:\/\/|www\.|[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[:/?#]|$)|localhost(?::\d+)?(?:[/?#]|$)|\/[a-z0-9_.-])/i;

    function _deriveLabel(url) {
        const norm = _normalizeUrl(url);
        if (!norm) return '';
        if (norm.startsWith('/')) {
            const seg = norm.split(/[?#]/)[0].split('/').filter(Boolean).pop();
            return (seg || norm).slice(0, 40);
        }
        try {
            const parsed = new URL(norm);
            return parsed.hostname.replace(/^www\./i, '').slice(0, 40) || norm.slice(0, 40);
        } catch (_) {
            return String(url).slice(0, 40);
        }
    }

    function _setFormError(msg) {
        const el = document.getElementById('ql-form-error');
        if (!el) return;
        if (!msg) {
            el.textContent = '';
            el.style.display = 'none';
            return;
        }
        el.textContent = msg;
        el.style.display = '';
    }

    function _updateUrlPreview() {
        const prev = document.getElementById('ql-url-preview');
        const urlEl = document.getElementById('ql-input-url');
        if (!prev || !urlEl) return;
        const raw = (urlEl.value || '').trim();
        if (!raw) {
            prev.innerHTML = '';
            prev.style.display = 'none';
            return;
        }
        const norm = _normalizeUrl(raw);
        if (!norm) {
            prev.textContent = 'Unsupported URL scheme';
            prev.style.display = '';
            return;
        }
        prev.innerHTML = `&rarr; <a href="${_esc(norm)}" target="_blank" rel="noopener noreferrer">${_esc(norm)}</a>`;
        prev.style.display = '';
    }

    function _bindFormInputs() {
        const urlEl = document.getElementById('ql-input-url');
        const lblEl = document.getElementById('ql-input-label');
        if (urlEl && !urlEl.dataset.qlBound) {
            urlEl.dataset.qlBound = '1';
            urlEl.addEventListener('input', () => {
                _setFormError('');
                _updateUrlPreview();
            });
            urlEl.addEventListener('paste', () => {
                setTimeout(() => {
                    _setFormError('');
                    _updateUrlPreview();
                    if (lblEl && !lblEl.value.trim()) {
                        const autoLbl = _deriveLabel(urlEl.value);
                        if (autoLbl) lblEl.value = autoLbl;
                    }
                }, 0);
            });
        }
        if (lblEl && !lblEl.dataset.qlBound) {
            lblEl.dataset.qlBound = '1';
            lblEl.addEventListener('input', () => _setFormError(''));
        }
    }

    function _render() {
        const list = document.getElementById('ql-list');
        if (!list) return;

        if (_links.length === 0) {
            list.innerHTML = '<li class="ql-empty">No links yet — add one below</li>';
            return;
        }

        list.innerHTML = _links.map(l => {
            const href = _normalizeUrl(l.url) || '#';
            const tgt = _resolveTarget(href, l.target);
            const openIco = tgt === '_blank' ? 'fa-up-right-from-square' : 'fa-arrow-right';
            return `
      <li class="ql-item" data-id="${_esc(l.id)}">
        <a class="ql-link"
           href="${_esc(href)}"
           target="${tgt}"
           rel="noopener noreferrer"
           title="${_esc(href)}">
          <span class="ql-link-icon">${_renderIcon(l.icon)}</span>
          <span class="ql-link-label">${_esc(l.label)}</span>
          <i class="fas ${openIco} ql-link-open-ico" aria-hidden="true"></i>
        </a>
        <button class="ql-delete-btn"
                onclick="qlDelete('${_esc(l.id)}')"
                title="Remove this link">✕</button>
      </li>
    `;
        }).join('');
    }

    function _renderIcon(raw) {
        if (window.qlIconPicker && typeof window.qlIconPicker.renderIconHtml === 'function') {
            return window.qlIconPicker.renderIconHtml(raw);
        }
        return _esc(raw || '🔗');
    }

    function _esc(str) {
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // ── Collapse / Expand ────────────────────────────────────────────────────

    function _applyCollapsed(yes, animate = true) {
        const body    = document.getElementById('ql-body');
        const chevron = document.getElementById('ql-chevron');
        if (!body || !chevron) return;

        if (yes) {
            body.style.display = 'none';
            chevron.classList.add('collapsed');
        } else {
            body.style.display = '';
            chevron.classList.remove('collapsed');
        }
    }

    // ── Form helpers ─────────────────────────────────────────────────────────

    function _clearForm() {
        const icon   = document.getElementById('ql-input-icon');
        const label  = document.getElementById('ql-input-label');
        const url    = document.getElementById('ql-input-url');
        const same   = document.getElementById('ql-input-same-tab');
        if (window.qlIconPicker && typeof window.qlIconPicker.reset === 'function') {
            window.qlIconPicker.reset();
        } else if (icon) {
            icon.value = 'fa:fas fa-link';
        }
        if (label) label.value  = '';
        if (url)   url.value    = '';
        if (same)  same.checked = false;
        _setFormError('');
        _updateUrlPreview();
    }

    // ── Public API (called from inline HTML onclick) ─────────────────────────

    window.qlToggle = function () {
        _collapsed = !_collapsed;
        localStorage.setItem(COLLAPSED_KEY, _collapsed ? '1' : '0');
        _applyCollapsed(_collapsed);
    };

    window.qlOpenForm = function () {
        const form = document.getElementById('ql-form');
        const btn  = document.getElementById('ql-add-btn');
        if (!form) return;
        _clearForm();
        _bindFormInputs();
        form.style.display = '';
        btn.style.display  = 'none';
        document.getElementById('ql-input-url')?.focus();
    };

    window.qlPasteUrl = async function () {
        const urlEl = document.getElementById('ql-input-url');
        const lblEl = document.getElementById('ql-input-label');
        if (!urlEl) return;
        _setFormError('');
        try {
            if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
                throw new Error('Clipboard API unavailable');
            }
            const clip = (await navigator.clipboard.readText() || '').trim();
            if (!clip) {
                _setFormError('Clipboard is empty.');
                urlEl.focus();
                return;
            }
            const norm = _normalizeUrl(clip);
            if (!norm) {
                _setFormError('Clipboard text is not a valid URL.');
                urlEl.focus();
                return;
            }
            urlEl.value = norm;
            if (lblEl && !lblEl.value.trim()) {
                lblEl.value = _deriveLabel(norm);
            }
            _updateUrlPreview();
            urlEl.focus();
        } catch (_) {
            _setFormError('Clipboard blocked by browser — press Ctrl+V in the URL field.');
            urlEl.focus();
        }
    };

    window.qlCloseForm = function () {
        if (window.qlIconPicker && typeof window.qlIconPicker.close === 'function') {
            window.qlIconPicker.close();
        }
        const form = document.getElementById('ql-form');
        const btn  = document.getElementById('ql-add-btn');
        if (form) form.style.display = 'none';
        if (btn)  btn.style.display  = '';
        _setFormError('');
    };

    window.qlSaveNew = async function () {
        const iconEl = document.getElementById('ql-input-icon');
        const lblEl  = document.getElementById('ql-input-label');
        const urlEl  = document.getElementById('ql-input-url');
        const icon   = (
            (window.qlIconPicker && typeof window.qlIconPicker.getValue === 'function'
                ? window.qlIconPicker.getValue()
                : iconEl?.value) || 'fa:fas fa-link'
        ).trim();
        let label  = (lblEl?.value || '').trim();
        let rawUrl = (urlEl?.value || '').trim();
        const same = document.getElementById('ql-input-same-tab')?.checked;

        // Smart UX: if user typed a URL into Label and left URL empty, promote it automatically
        if (!rawUrl && label && _LOOKS_LIKE_URL_RE.test(label)) {
            rawUrl = label;
            label = _deriveLabel(rawUrl);
        }
        // Smart UX: if user entered a URL and left Label blank, derive a short readable label
        if (rawUrl && !label) {
            label = _deriveLabel(rawUrl);
        }

        const url = _normalizeUrl(rawUrl);
        if (!rawUrl) {
            _setFormError('Enter or paste a URL (e.g. www.google.it).');
            urlEl?.focus();
            return;
        }
        if (!url) {
            _setFormError('Unsupported URL scheme.');
            urlEl?.focus();
            return;
        }
        if (!label) {
            _setFormError('Enter a short label for the link.');
            lblEl?.focus();
            return;
        }

        const ok = await _addLink(label, url, icon, same ? '_self' : '_blank');
        if (ok) qlCloseForm();
    };

    window.qlDelete = async function (id) {
        await _deleteLink(id);
    };

    // ── Allow Enter key in form ──────────────────────────────────────────────

    document.addEventListener('keydown', function (e) {
        const form = document.getElementById('ql-form');
        if (!form || form.style.display === 'none') return;
        if (window.qlIconPicker && typeof window.qlIconPicker.isOpen === 'function' && window.qlIconPicker.isOpen()) {
            if (e.key === 'Escape') {
                e.preventDefault();
                window.qlIconPicker.close();
            }
            return;
        }
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            window.qlSaveNew();
        }
        if (e.key === 'Escape') {
            window.qlCloseForm();
        }
    });

    // ── Init on DOM ready ────────────────────────────────────────────────────

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', qlInit);
    } else {
        qlInit();
    }

})();
