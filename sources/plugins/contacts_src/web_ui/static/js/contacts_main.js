/* ──────────────────────────────────────────────
   Contacts Module - Main / Init
   Served at: /ext/contacts/static/js/contacts_main.js
   ────────────────────────────────────────────── */
(function () {
    'use strict';

    window.contactsUI = window.contactsUI || {};

    /* ══════════════════════════════════════════
       DELETE
       ══════════════════════════════════════════ */
    window.contactsUI.del = function(id, name) {
        window.contactsUI.showConfirm(`${window.contactsUI.t('chat_confirm_delete') || 'Delete'} ${name}?`, async () => {
            try {
                const res = await fetch(`/api/contacts/${id}`, { method: 'DELETE' });
                const data = await res.json();
                if (!data.ok) throw new Error(data.error);
                window.contactsUI._notifyUpdated();
                window.contactsUI.load();
                if (window.showToast) window.showToast('Contact deleted', 'success');
            } catch (e) {
                window.contactsUI.showAlert(`${window.contactsUI.t('ext_calendar_msg_error') || 'Error'}: ${e.message}`);
            }
        });
    };

    /* ══════════════════════════════════════════
       INIT
       ══════════════════════════════════════════ */
    window.contactsUI._bindSearch = function() {
        const inp = document.getElementById('contacts-searchbar') || document.getElementById('contacts-search-input');
        const clearBtn = document.getElementById('contacts-search-clear');
        if (!inp) return;

        const syncClearBtn = () => {
            if (clearBtn) clearBtn.style.display = inp.value.trim() ? 'block' : 'none';
        };

        inp.addEventListener('input', e => {
            syncClearBtn();
            clearTimeout(window.contactsUI._state.searchTimeout);
            window.contactsUI._state.searchTimeout = setTimeout(() => {
                if (window.contactsUI.load) window.contactsUI.load(e.target.value.trim());
            }, 220);
        });

        inp.addEventListener('keydown', e => {
            if (e.key === 'Escape' && inp.value) {
                inp.value = '';
                syncClearBtn();
                if (window.contactsUI.load) window.contactsUI.load('');
            }
        });

        if (clearBtn) {
            clearBtn.addEventListener('click', () => {
                inp.value = '';
                syncClearBtn();
                inp.focus();
                if (window.contactsUI.load) window.contactsUI.load('');
            });
        }
        syncClearBtn();
    };

    window.contactsUI._loadEmergencyPackOptions = async function() {
        const sel = document.getElementById('contacts-epack-select');
        const clrBtn = document.getElementById('contacts-epack-clear-btn');
        if (!sel) return;
        try {
            const res = await fetch('/api/contacts/emergency-packs');
            const data = await res.json();
            if (!data.ok || !Array.isArray(data.packs) || !data.packs.length) return;
            const rec = data.recommended_country || 'IT';
            const opts = [
                '<option value="">Emergency Pack: None</option>',
                `<option value="AUTO">🌐 Auto (${window.contactsUI._esc(rec)})</option>`,
            ].concat(
                data.packs.map(p => {
                    const code = p.country || p.code || '';
                    const flag = p.flag ? p.flag + ' ' : '';
                    const customTag = p.is_custom ? ' [Custom]' : '';
                    return `<option value="${window.contactsUI._esc(code)}">${flag}${window.contactsUI._esc(p.name || p.label || code)} (${p.count})${customTag}</option>`;
                })
            );
            sel.innerHTML = opts.join('');
            const activeCode = String(data.active_country || '').toUpperCase();
            sel.value = data.packs.some(p => (p.country || p.code) === activeCode) ? activeCode : '';
            if (clrBtn) {
                clrBtn.style.display = (Number(data.active_count || 0) > 0) ? 'inline-flex' : 'none';
            }
        } catch (_) {
            // Keep static HTML options
        }
    };

    window.contactsUI.init = function() {
        window.contactsUI._bindSearch();
        if (window.contactsUI._syncViewButtons) window.contactsUI._syncViewButtons();
        window.contactsUI._loadEmergencyPackOptions();
        if (window.contactsUI.loadRelationships) window.contactsUI.loadRelationships('');

        // Color Picker Init (optional custom widget; falls back to #c-color-select + #c-color-native)
        if (typeof window.ColorPicker !== 'undefined') {
            const pickerWrap = document.getElementById('c-color-picker');
            if (pickerWrap) {
                pickerWrap.style.display = 'block';
                const sel = document.getElementById('c-color-select');
                if (sel) sel.style.display = 'none';
                window.contactsUI._state.picker = new window.ColorPicker({
                    el: pickerWrap,
                    colors: ['#ef4444','#f97316','#f59e0b','#84cc16','#22c55e','#06b6d4','#3b82f6','#6366f1','#8b5cf6','#d946ef','#f43f5e','#94a3b8'],
                    defaultColor: '#6366f1'
                });
            }
        }

        // Escape key closes lightbox or edit modal
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                const lb = document.getElementById('contact-photo-lightbox');
                if (lb && lb.classList.contains('active')) {
                    lb.classList.remove('active');
                } else if (document.getElementById('contact-modal')?.classList.contains('open')) {
                    if (window.contactsUI.closeForm) window.contactsUI.closeForm();
                }
            }
        });
    };

    /* ══════════════════════════════════════════
       AUTO-START
       ══════════════════════════════════════════ */
    window.contactsUI.init();

    // Observe tab changes if contacts is in a tab
    const obs = new MutationObserver(m => {
        m.forEach(rec => {
            if (rec.target.id === 'tab-contacts' && rec.target.classList.contains('active')) {
                if (window.contactsUI._loadEmergencyPackOptions) window.contactsUI._loadEmergencyPackOptions();
                if (window.contactsUI.load) window.contactsUI.load();
            }
        });
    });
    const tb = document.getElementById('tab-contacts');
    if (tb) obs.observe(tb, { attributes: true, attributeFilter: ['class'] });

    // Initial load if already active
    if (tb && tb.classList.contains('active')) {
        if (window.contactsUI.load) window.contactsUI.load();
    }

})();
