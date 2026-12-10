/* ──────────────────────────────────────────────
   Contacts Module - Core
   Served at: /ext/contacts/static/js/contacts_core.js
   ────────────────────────────────────────────── */
(function () {
    'use strict';

    let savedView = 'grid';
    try {
        savedView = localStorage.getItem('hecos_contacts_view') || 'grid';
    } catch (_) {}

    // Initialize global namespace
    window.contactsUI = window.contactsUI || {};
    window.contactsUI._state = {
        searchTimeout: null,
        picker: null,
        photoFile: null,
        photoCleared: false,
        galleryPendingFiles: [],
        activeFilter: '',
        searchQuery: '',
        viewMode: savedView === 'list' ? 'list' : 'grid',
        contactsCache: [],
        selectedColor: ''
    };

    /* ── i18n helper ── */
    window.contactsUI.t = function(k) {
        return (window.t ? window.t(k) : k);
    };

    /* ── Utilities ── */
    window.contactsUI._esc = function(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    };

    window.contactsUI._primaryField = function(fields, type) {
        if (!fields) return '';
        return (
            fields.find(f => f.field_type === type && f.is_primary) ||
            fields.find(f => f.field_type === type) ||
            {}
        ).value || '';
    };

    window.contactsUI._notifyUpdated = function() {
        try {
            window.dispatchEvent(new CustomEvent('hecos:contacts-updated'));
        } catch (_) {}
    };

    /* ── Color helpers ── */
    window.contactsUI._getColor = function() {
        const state = window.contactsUI._state;
        if (state.picker) return state.picker.currentColor || '';
        const sel = document.getElementById('c-color-select');
        const nat = document.getElementById('c-color-native');
        if (sel) {
            if (sel.value === 'custom') {
                return nat ? (nat.value || '') : '';
            }
            return sel.value || '';
        }
        return state.selectedColor || '';
    };

    window.contactsUI._setColor = function(hex, fromNative = false) {
        const state = window.contactsUI._state;
        const sel = document.getElementById('c-color-select');
        const nat = document.getElementById('c-color-native');

        if (state.picker) {
            state.picker.currentColor = hex === 'custom' ? (nat ? nat.value : '') : (hex || '');
            state.picker.render();
            return;
        }

        if (hex === 'custom') {
            if (nat) {
                nat.style.display = 'block';
                state.selectedColor = nat.value || '#6366f1';
            }
            return;
        }

        if (fromNative) {
            state.selectedColor = hex || '';
            if (sel) sel.value = 'custom';
            if (nat) nat.style.display = 'block';
            return;
        }

        const val = (hex || '').trim();
        state.selectedColor = val;
        if (sel) {
            const hasOpt = Array.from(sel.options).some(o => o.value.toLowerCase() === val.toLowerCase());
            if (!val) {
                sel.value = '';
                if (nat) nat.style.display = 'none';
            } else if (hasOpt) {
                sel.value = Array.from(sel.options).find(o => o.value.toLowerCase() === val.toLowerCase()).value;
                if (nat) nat.style.display = 'none';
            } else {
                sel.value = 'custom';
                if (nat) {
                    nat.value = val;
                    nat.style.display = 'block';
                }
            }
        }
    };

    /* ── Modals ── */
    window.contactsUI.showConfirm = function(msg, onConfirm) {
        let overlay = document.getElementById('contacts-confirm-modal');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'contacts-confirm-modal';
            overlay.className = 'modal-overlay';
            overlay.style.zIndex = '9999';
            overlay.innerHTML = `
                <div class="card" style="max-width: 400px; text-align: center;">
                    <div class="card-title" style="justify-content: center; margin-bottom: 16px;">
                        <i class="fas fa-question-circle" style="font-size: 24px; color: var(--accent);"></i>
                    </div>
                    <p id="contacts-confirm-text" style="margin-bottom: 24px; font-size: 14px; color: var(--fg, var(--text));"></p>
                    <div style="display: flex; gap: 10px; justify-content: center;">
                        <button type="button" class="btn btn-secondary" id="contacts-confirm-no">${window.contactsUI.t('ext_contacts_btn_cancel') || 'Cancel'}</button>
                        <button type="button" class="btn btn-primary" id="contacts-confirm-yes">${window.contactsUI.t('ext_contacts_btn_save') || 'Confirm'}</button>
                    </div>
                </div>
            `;
            document.body.appendChild(overlay);
        }
        document.getElementById('contacts-confirm-text').innerHTML = msg;
        overlay.classList.add('open');

        const btnNo = document.getElementById('contacts-confirm-no');
        const btnYes = document.getElementById('contacts-confirm-yes');

        btnNo.onclick = () => { overlay.classList.remove('open'); };
        btnYes.onclick = () => { overlay.classList.remove('open'); if (onConfirm) onConfirm(); };
    };

    window.contactsUI.showAlert = function(msg) {
        let overlay = document.getElementById('contacts-alert-modal');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'contacts-alert-modal';
            overlay.className = 'modal-overlay';
            overlay.style.zIndex = '9999';
            overlay.innerHTML = `
                <div class="card" style="max-width: 400px; text-align: center;">
                    <div class="card-title" style="justify-content: center; margin-bottom: 16px;">
                        <i class="fas fa-exclamation-triangle" style="font-size: 24px; color: var(--red, #ef4444);"></i>
                    </div>
                    <p id="contacts-alert-text" style="margin-bottom: 24px; font-size: 14px; color: var(--fg, var(--text));"></p>
                    <div style="display: flex; justify-content: center;">
                        <button type="button" class="btn btn-primary" id="contacts-alert-ok">OK</button>
                    </div>
                </div>
            `;
            document.body.appendChild(overlay);
        }
        document.getElementById('contacts-alert-text').innerHTML = msg;
        overlay.classList.add('open');
        document.getElementById('contacts-alert-ok').onclick = () => { overlay.classList.remove('open'); };
    };

})();
