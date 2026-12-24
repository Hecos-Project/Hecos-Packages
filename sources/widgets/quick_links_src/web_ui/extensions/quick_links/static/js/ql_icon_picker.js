/**
 * Quick Links — Modular 3-Mode Icon Picker (Icons · Emoji · Text)
 * Zero external dependencies; uses vendored Font Awesome 6 + Unicode Emoji + custom badge text.
 * Value format (backwards-compatible with quick_links.json):
 *   - Font Awesome: "fa:fas fa-globe" (validated by strict allowlist regex before rendering)
 *   - Emoji / Text: raw UTF-8 string (e.g. "🔗", "🚀", "YT", "AI")
 */
(function () {
    'use strict';

    const FA_PREFIX_RE = /^fa:(fa[sbr])\s+(fa-[a-z0-9-]+)$/i;
    const DEFAULT_ICON = 'fa:fas fa-link';

    const FA_ICONS = [
        'fas fa-link', 'fas fa-globe', 'fas fa-house', 'fas fa-folder',
        'fas fa-folder-open', 'fas fa-file-lines', 'fas fa-bookmark', 'fas fa-star',
        'fas fa-heart', 'fas fa-bolt', 'fas fa-robot', 'fas fa-brain',
        'fas fa-microchip', 'fas fa-terminal', 'fas fa-code', 'fas fa-laptop-code',
        'fas fa-server', 'fas fa-database', 'fas fa-cloud', 'fas fa-network-wired',
        'fas fa-wifi', 'fas fa-shield-halved', 'fas fa-lock', 'fas fa-key',
        'fas fa-gear', 'fas fa-sliders', 'fas fa-wrench', 'fas fa-toolbox',
        'fas fa-video', 'fas fa-camera', 'fas fa-microphone', 'fas fa-headphones',
        'fas fa-music', 'fas fa-play', 'fas fa-film', 'fas fa-tv',
        'fas fa-image', 'fas fa-palette', 'fas fa-gamepad', 'fas fa-radio',
        'fas fa-magnifying-glass', 'fas fa-compass', 'fas fa-map-location-dot', 'fas fa-chart-line',
        'fas fa-gauge-high', 'fas fa-envelope', 'fas fa-comments', 'fas fa-bell',
        'fas fa-calendar-days', 'fas fa-clock', 'fas fa-book', 'fas fa-newspaper',
        'fas fa-cart-shopping', 'fas fa-wallet', 'fas fa-credit-card', 'fas fa-users',
        'fas fa-user', 'fas fa-lightbulb', 'fas fa-fire', 'fas fa-rocket',
        'fas fa-download', 'fas fa-upload', 'fas fa-share-nodes', 'fas fa-cube',
        'fas fa-layer-group', 'fas fa-eye', 'fas fa-moon', 'fas fa-sun',
        'fas fa-leaf', 'fas fa-mug-hot', 'fas fa-car', 'fas fa-plane',
    ];

    const EMOJIS = [
        '🔗', '🌐', '🏠', '📁', '📂', '📄', '🔖', '⭐',
        '❤️', '⚡', '🤖', '🧠', '💻', '🖥️', '📱', '⌨️',
        '🗄️', '☁️', '🔒', '🔑', '⚙️', '🛠️', '🔧', '🚀',
        '🎥', '📸', '🎙️', '🎧', '🎵', '▶️', '🎬', '📺',
        '🖼️', '🎨', '🎮', '📡', '🔍', '🧭', '🗺️', '📈',
        '✉️', '💬', '🔔', '📅', '⏰', '📚', '📰', '🛒',
        '💰', '👤', '👥', '💡', '🔥', '✨', '🎯', '📌',
        '🧪', '🧩', '📦', '🛡️', '🌙', '☀️', '☕', '✈️',
    ];

    let _open = false;
    let _tab = 'icon'; // 'icon' | 'emoji' | 'text'
    let _filter = '';
    let _currentVal = DEFAULT_ICON;
    let _onChange = null;

    function _esc(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function renderIconHtml(raw) {
        const val = String(raw || '').trim() || DEFAULT_ICON;
        const m = val.match(FA_PREFIX_RE);
        if (m) {
            return `<i class="${m[1].toLowerCase()} ${m[2].toLowerCase()}" aria-hidden="true"></i>`;
        }
        // Short plain text badge (ASCII letters/digits) gets crisp monospace styling
        const isTextBadge = val.length >= 2 && val.length <= 4 && /^[\w\-+.&]+$/.test(val);
        if (isTextBadge) {
            return `<span class="ql-text-badge">${_esc(val)}</span>`;
        }
        return _esc(val);
    }

    function _popover() {
        return document.getElementById('ql-icon-popover');
    }

    function _syncTrigger() {
        const btn = document.getElementById('ql-icon-picker-btn');
        const hidden = document.getElementById('ql-input-icon');
        if (hidden) hidden.value = _currentVal;
        if (btn) {
            const preview = btn.querySelector('.ql-picker-preview');
            if (preview) preview.innerHTML = renderIconHtml(_currentVal);
            btn.setAttribute('aria-expanded', _open ? 'true' : 'false');
        }
    }

    function _renderPopover() {
        const pop = _popover();
        if (!pop) return;

        const q = _filter.trim().toLowerCase();
        let bodyHtml = '';

        if (_tab === 'icon') {
            const filtered = q
                ? FA_ICONS.filter(c => c.toLowerCase().includes(q))
                : FA_ICONS;
            const tiles = filtered.map(cls => {
                const val = `fa:${cls}`;
                const sel = _currentVal === val ? ' is-selected' : '';
                const name = cls.replace(/^fa[sbr]\s+fa-/, '');
                return `<button type="button" class="ql-pk-cell${sel}" data-val="${_esc(val)}" title="${_esc(name)}">
                    <i class="${_esc(cls)}"></i>
                </button>`;
            }).join('');
            bodyHtml = `
                <input type="text" class="ql-input ql-pk-search" id="ql-pk-search"
                       placeholder="Filter icons (e.g. video, code, home)..." value="${_esc(_filter)}"
                       autocomplete="off">
                <div class="ql-pk-grid">${tiles || '<div class="ql-pk-empty">No matching icons</div>'}</div>
            `;
        } else if (_tab === 'emoji') {
            const tiles = EMOJIS.map(em => {
                const sel = _currentVal === em ? ' is-selected' : '';
                return `<button type="button" class="ql-pk-cell ql-pk-emoji${sel}" data-val="${_esc(em)}" title="${_esc(em)}">${_esc(em)}</button>`;
            }).join('');
            bodyHtml = `<div class="ql-pk-grid">${tiles}</div>`;
        } else {
            const txtVal = FA_PREFIX_RE.test(_currentVal) ? '' : _currentVal;
            bodyHtml = `
                <div class="ql-pk-text-pane">
                    <label class="ql-pk-text-lbl" for="ql-pk-text-input">Short text or initials (1–4 chars):</label>
                    <div class="ql-pk-text-row">
                        <input type="text" class="ql-input ql-pk-text-input" id="ql-pk-text-input"
                               maxlength="4" placeholder="e.g. YT, AI, DB" value="${_esc(txtVal)}" autocomplete="off">
                        <button type="button" class="ql-btn-save" id="ql-pk-text-apply">Use</button>
                    </div>
                    <div class="ql-pk-text-hint">Tip: You can also paste any custom emoji or symbol here.</div>
                </div>
            `;
        }

        pop.innerHTML = `
            <div class="ql-pk-tabs" role="tablist">
                <button type="button" class="ql-pk-tab${_tab === 'icon' ? ' is-active' : ''}" data-tab="icon" role="tab" aria-selected="${_tab === 'icon'}">
                    <i class="fas fa-icons"></i> Icons
                </button>
                <button type="button" class="ql-pk-tab${_tab === 'emoji' ? ' is-active' : ''}" data-tab="emoji" role="tab" aria-selected="${_tab === 'emoji'}">
                    <i class="far fa-face-smile"></i> Emoji
                </button>
                <button type="button" class="ql-pk-tab${_tab === 'text' ? ' is-active' : ''}" data-tab="text" role="tab" aria-selected="${_tab === 'text'}">
                    <i class="fas fa-font"></i> Text
                </button>
            </div>
            <div class="ql-pk-body">${bodyHtml}</div>
        `;

        pop.querySelectorAll('.ql-pk-tab').forEach(btn => {
            btn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                _tab = btn.getAttribute('data-tab') || 'icon';
                _filter = '';
                _renderPopover();
                if (_tab === 'text') document.getElementById('ql-pk-text-input')?.focus();
                if (_tab === 'icon') document.getElementById('ql-pk-search')?.focus();
            });
        });

        pop.querySelectorAll('.ql-pk-cell').forEach(btn => {
            btn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                select(btn.getAttribute('data-val') || DEFAULT_ICON);
            });
        });

        const searchEl = document.getElementById('ql-pk-search');
        if (searchEl) {
            searchEl.addEventListener('input', () => {
                const pos = searchEl.selectionStart;
                _filter = searchEl.value;
                _renderPopover();
                const next = document.getElementById('ql-pk-search');
                if (next) {
                    next.focus();
                    try { next.setSelectionRange(pos, pos); } catch (_) {}
                }
            });
            searchEl.addEventListener('keydown', (ev) => {
                if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); }
                if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); close(); }
            });
        }

        const txtEl = document.getElementById('ql-pk-text-input');
        const applyBtn = document.getElementById('ql-pk-text-apply');
        const applyText = () => {
            const v = (txtEl?.value || '').trim();
            select(v || DEFAULT_ICON);
        };
        if (applyBtn) {
            applyBtn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                applyText();
            });
        }
        if (txtEl) {
            txtEl.addEventListener('keydown', (ev) => {
                if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); applyText(); }
                if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); close(); }
            });
        }
    }

    function open() {
        const pop = _popover();
        if (!pop) return;
        _open = true;
        pop.style.display = 'flex';
        _renderPopover();
        _syncTrigger();
        if (_tab === 'text') document.getElementById('ql-pk-text-input')?.focus();
    }

    function close() {
        const pop = _popover();
        _open = false;
        if (pop) pop.style.display = 'none';
        _syncTrigger();
    }

    function toggle(ev) {
        if (ev) ev.stopPropagation();
        if (_open) close();
        else open();
    }

    function select(val) {
        _currentVal = String(val || '').trim() || DEFAULT_ICON;
        if (typeof _onChange === 'function') _onChange(_currentVal);
        close();
    }

    function reset(val) {
        _currentVal = String(val || '').trim() || DEFAULT_ICON;
        _filter = '';
        close();
        _syncTrigger();
    }

    function getValue() {
        return _currentVal || DEFAULT_ICON;
    }

    function isOpen() {
        return _open;
    }

    document.addEventListener('click', (ev) => {
        if (!_open) return;
        const pop = _popover();
        const btn = document.getElementById('ql-icon-picker-btn');
        if (pop && pop.contains(ev.target)) return;
        if (btn && btn.contains(ev.target)) return;
        close();
    });

    window.qlIconPicker = {
        DEFAULT_ICON,
        renderIconHtml,
        open,
        close,
        toggle,
        select,
        reset,
        getValue,
        isOpen,
        setOnChange(fn) { _onChange = fn; },
    };
})();
