/* ──────────────────────────────────────────────
   Contacts Module - UI Rendering (Grid & A-Z List)
   Served at: /ext/contacts/static/js/contacts_ui.js
   ────────────────────────────────────────────── */
(function () {
    'use strict';

    window.contactsUI = window.contactsUI || {};

    /* ══════════════════════════════════════════
       HTML Templates
       ══════════════════════════════════════════ */
    window.contactsUI._spinnerHtml = function() {
        return `<div class="contacts-empty-state"><i class="fas fa-spinner fa-spin"></i><p>${window.contactsUI.t('ext_contacts_loading')}</p></div>`;
    };

    window.contactsUI._emptyStateHtml = function() {
        const filter = window.contactsUI._state.activeFilter || '';
        if (filter === 'emergency') {
            return `<div class="contacts-empty-state">
                <i class="fas fa-kit-medical" style="color:var(--red, #ef4444);"></i>
                <h3>No Personal ICE Contacts Yet</h3>
                <p>Add a family member, caregiver, or personal doctor and mark them as <strong>ICE</strong> so Proactive Companion displays them first in emergencies.</p>
                <div style="margin-top:14px; display:flex; gap:8px; justify-content:center; flex-wrap:wrap;">
                    <button type="button" class="btn btn-primary" onclick="contactsUI.openNew()">
                        <i class="fas fa-user-plus"></i> Add Personal ICE Contact
                    </button>
                </div>
            </div>`;
        }
        if (filter === 'public') {
            const info = window.contactsUI._state.emergencyPackInfo || {};
            if (!info.library_installed && !info.packs_count) {
                return `<div class="contacts-empty-state">
                    <i class="fas fa-cubes" style="color:var(--accent);"></i>
                    <h3>Emergency Numbers Library Not Installed</h3>
                    <p>Install the modular <strong>Emergency Numbers Pack</strong> HPM Library (includes IT, EU, US, UK, FR, DE, ES, JP, CN, BR) or import/add your local public numbers manually.</p>
                    <div style="margin-top:14px; display:flex; gap:8px; justify-content:center; flex-wrap:wrap;">
                        <button type="button" class="btn btn-primary" onclick="contactsUI.installEmergencyLibrary(this)">
                            <i class="fas fa-download"></i> Install Library from Store
                        </button>
                        <button type="button" class="btn btn-secondary" onclick="if(typeof showPanel==='function') showPanel('packages')">
                            <i class="fas fa-store"></i> Open Module Manager
                        </button>
                        <button type="button" class="btn btn-secondary" onclick="contactsUI.openNew()">
                            <i class="fas fa-plus"></i> Add Manually
                        </button>
                    </div>
                </div>`;
            }
            return `<div class="contacts-empty-state">
                <i class="fas fa-landmark" style="color:var(--accent);"></i>
                <h3>No Public Emergency Numbers Loaded</h3>
                <p>Select your country in the <strong>Emergency Pack</strong> dropdown above (or choose <strong>Auto</strong>) to populate national helplines.</p>
                <div style="margin-top:14px; display:flex; gap:8px; justify-content:center; flex-wrap:wrap;">
                    <button type="button" class="btn btn-primary" onclick="contactsUI.seedEmergencyPack('AUTO')">
                        <i class="fas fa-kit-medical"></i> Load Regional Pack (Auto)
                    </button>
                </div>
            </div>`;
        }
        if (filter) {
            return `<div class="contacts-empty-state">
                <i class="fas fa-filter" style="font-size:36px; opacity:0.45;"></i>
                <h3>No contacts in this category</h3>
                <p style="margin-top:6px;">Try another filter or add tags / flags to your contacts.</p>
                <div style="margin-top:12px;">
                    <button type="button" class="btn btn-sm btn-secondary" onclick="contactsUI.setFilter('')">Show All Contacts</button>
                </div>
            </div>`;
        }
        return `<div class="contacts-empty-state">
            <i class="fas fa-address-book"></i>
            <h3>${window.contactsUI.t('ext_contacts_empty_title')}</h3>
            <p>${window.contactsUI.t('ext_contacts_empty_sub')}</p>
        </div>`;
    };

    window.contactsUI._searchEmptyHtml = function() {
        return `<div class="contacts-empty-state">
            <i class="fas fa-search" style="font-size:36px; opacity:0.4;"></i>
            <p style="margin-top:12px;">${window.contactsUI.t('ext_contacts_search_empty')}</p>
        </div>`;
    };

    /* ══════════════════════════════════════════
       FILTER & VIEW MODE
       ══════════════════════════════════════════ */
    window.contactsUI.setFilter = function(filterKey) {
        const state = window.contactsUI._state;
        state.activeFilter = filterKey || '';
        document.querySelectorAll('#contacts-filter-bar .contacts-filter-btn').forEach(btn => {
            btn.classList.toggle('active', (btn.dataset.filter || '') === state.activeFilter);
        });
        window.contactsUI.load();
    };

    window.contactsUI.setViewMode = function(mode) {
        const state = window.contactsUI._state;
        state.viewMode = (mode === 'list') ? 'list' : 'grid';
        try {
            localStorage.setItem('hecos_contacts_view', state.viewMode);
        } catch (_) {}
        window.contactsUI._syncViewButtons();
        window.contactsUI._renderContacts();
    };

    window.contactsUI._syncViewButtons = function() {
        const mode = window.contactsUI._state.viewMode || 'grid';
        const btnGrid = document.getElementById('contacts-view-grid');
        const btnList = document.getElementById('contacts-view-list');
        if (btnGrid) btnGrid.classList.toggle('active', mode === 'grid');
        if (btnList) btnList.classList.toggle('active', mode === 'list');
    };

    /* ══════════════════════════════════════════
       LOAD & RENDER
       ══════════════════════════════════════════ */
    window.contactsUI.load = async function(queryOverride) {
        const grid = document.getElementById('contacts-grid');
        if (!grid) return;

        const state = window.contactsUI._state;
        if (typeof queryOverride === 'string') {
            state.searchQuery = queryOverride;
        } else {
            const sb = document.getElementById('contacts-searchbar') || document.getElementById('contacts-search-input');
            state.searchQuery = sb ? sb.value.trim() : (state.searchQuery || '');
        }

        grid.className = 'contacts-grid-layout';
        grid.innerHTML = window.contactsUI._spinnerHtml();

        try {
            const params = new URLSearchParams();
            if (state.searchQuery) params.set('q', state.searchQuery);
            if (state.activeFilter) params.set('filter', state.activeFilter);

            const res  = await fetch(`/api/contacts?${params.toString()}`);
            const data = await res.json();
            if (!data.ok) throw new Error(data.error || 'Failed to load contacts');

            state.contactsCache = data.contacts || [];
            window.contactsUI._updateCategoryCounts(data.counts, data.total_count);
            window.contactsUI._renderContacts();
        } catch (e) {
            grid.innerHTML = `<div style="color:var(--red);padding:20px;">${window.contactsUI.t('ext_calendar_msg_error') || 'Error'}: ${window.contactsUI._esc(e.message)}</div>`;
        }
    };

    window.contactsUI._updateCategoryCounts = function(counts, totalFallback) {
        const c = (counts && typeof counts === 'object') ? counts : null;
        const total = c && typeof c.all === 'number'
            ? c.all
            : (typeof totalFallback === 'number' ? totalFallback : (window.contactsUI._state.contactsCache || []).length);

        const countPill = document.getElementById('contacts-count-pill');
        if (countPill) {
            countPill.textContent = String(total);
        }

        if (!c) return;
        document.querySelectorAll('#contacts-filter-bar .contacts-filter-count[data-count-key]').forEach(el => {
            const key = el.dataset.countKey;
            const val = Number(c[key] || 0);
            el.textContent = String(val);
            el.classList.toggle('is-zero', val === 0);
        });
    };

    window.contactsUI._renderContacts = function() {
        const grid = document.getElementById('contacts-grid');
        if (!grid) return;
        const state = window.contactsUI._state;
        const contacts = state.contactsCache || [];

        if (!contacts.length) {
            grid.className = 'contacts-grid-layout';
            grid.innerHTML = state.searchQuery
                ? window.contactsUI._searchEmptyHtml()
                : window.contactsUI._emptyStateHtml();
            return;
        }

        if (state.viewMode === 'list') {
            grid.className = 'contacts-list-layout';
            window.contactsUI._renderListView(contacts, grid);
        } else {
            grid.className = 'contacts-grid-layout';
            grid.innerHTML = '';
            contacts.forEach(c => grid.appendChild(window.contactsUI._buildCard(c)));
        }
    };

    /* ── Helper: build subtitle & status pills ── */
    window.contactsUI._contactSubtitle = function(c) {
        const parts = [];
        if (c.relationship) parts.push(c.relationship);
        if (c.role && c.role.toLowerCase() !== (c.relationship || '').toLowerCase()) parts.push(c.role);
        if (c.company) parts.push(c.company);
        return parts.join(' · ');
    };

    window.contactsUI._statusBadgesHtml = function(c, maxTags = 4) {
        const _esc = window.contactsUI._esc;
        const badges = [];
        if (c.is_public_service) {
            badges.push(`<span class="contact-badge contact-badge-public" title="Official Public Emergency Service">Public</span>`);
        } else if (c.is_emergency) {
            badges.push(`<span class="contact-badge contact-badge-ice" title="Personal Emergency / ICE Contact">ICE</span>`);
        }
        if (c.tags) {
            c.tags.split(',')
                .map(t => t.trim())
                .filter(t => {
                    const low = t.toLowerCase();
                    if (!low || low === 'emergency_pack' || low.startsWith('pack:')) return false;
                    if (c.is_public_service && (low === 'public' || low === 'emergency')) return false;
                    return true;
                })
                .slice(0, maxTags)
                .forEach(t => {
                    badges.push(`<span class="contact-badge">${_esc(t)}</span>`);
                });
        }
        return badges.join('');
    };

    /* ══════════════════════════════════════════
       CARD VIEW
       ══════════════════════════════════════════ */
    window.contactsUI._buildCard = function(c) {
        const _esc = window.contactsUI._esc;
        const dname    = c.display_name || `${c.first_name || ''} ${c.last_name || ''}`.trim() || 'Unnamed';
        const ribbon   = c.label_color  || (c.is_emergency ? '#ef4444' : 'var(--accent)');
        const phone    = window.contactsUI._primaryField(c.fields, 'phone');
        const email    = window.contactsUI._primaryField(c.fields, 'email');
        const initials = dname.split(/\s+/).slice(0, 2).map(s => s[0] || '').join('') || '?';
        const subtitle = window.contactsUI._contactSubtitle(c);
        const safeNameJs = _esc(dname).replace(/'/g, "\\'");
        const safePhoneJs = _esc(phone).replace(/'/g, "\\'");

        // Avatar
        let avatarHtml;
        if (c.photo_url) {
            avatarHtml = `<div class="contact-card-avatar" onclick="event.stopPropagation(); window.contactsUI.zoomPhoto('${_esc(c.photo_url)}')" title="Zoom photo">
                <img src="${_esc(c.photo_url)}" alt="${_esc(dname)}" loading="lazy">
                <div class="avatar-zoom-icon"><i class="fas fa-search-plus"></i></div>
            </div>`;
        } else {
            avatarHtml = `<div class="contact-card-avatar-placeholder">${_esc(initials)}</div>`;
        }

        const badgesHtml = window.contactsUI._statusBadgesHtml(c, 4);
        const favActive = c.is_favorite ? 'active' : '';
        const iceActive = c.is_emergency ? 'active' : '';

        const el = document.createElement('div');
        el.className = 'contact-card' + (c.is_emergency ? ' contact-card-ice' : '');
        el.innerHTML = `
            <div class="contact-card-ribbon" style="background:${ribbon};"></div>
            <div class="contact-card-top">
                <div class="contact-card-head-left">
                    ${avatarHtml}
                    <div class="contact-card-titles">
                        <h4 class="contact-card-name" title="${_esc(dname)}">${_esc(dname)}</h4>
                        ${subtitle ? `<div class="contact-card-company" style="color:${ribbon};" title="${_esc(subtitle)}">${_esc(subtitle)}</div>` : ''}
                    </div>
                </div>
                <div class="contact-card-actions">
                    <button type="button" class="contact-qact-btn contact-qact-fav ${favActive}"
                            title="${c.is_favorite ? 'Remove from Favorites' : 'Pin as Favorite'}"
                            onclick="event.stopPropagation(); window.contactsUI.toggleFlag('${c.id}', 'is_favorite', ${!c.is_favorite})">
                        <i class="fas fa-star"></i>
                    </button>
                    <button type="button" class="contact-qact-btn contact-qact-ice ${iceActive}"
                            title="${c.is_emergency ? 'Remove Emergency (ICE) flag' : 'Mark as Emergency (ICE)'}"
                            onclick="event.stopPropagation(); window.contactsUI.toggleFlag('${c.id}', 'is_emergency', ${!c.is_emergency})">
                        <i class="fas fa-kit-medical"></i>
                    </button>
                    <button type="button" class="contact-qact-btn contact-qact-del"
                            title="${window.contactsUI.t('chat_btn_delete') || 'Delete'}"
                            onclick="event.stopPropagation(); window.contactsUI.del('${c.id}', '${safeNameJs}')">
                        <i class="fas fa-trash"></i>
                    </button>
                </div>
            </div>
            <div class="contact-card-info">
                ${phone ? `
                    <div class="contact-card-info-row">
                        <i class="fas fa-phone"></i>
                        <span class="contact-phone-val">${_esc(phone)}</span>
                        <button type="button" class="contact-copy-btn" title="Copy phone number"
                                onclick="event.stopPropagation(); window.contactsUI.copyPhone('${safePhoneJs}')">
                            <i class="fas fa-copy"></i>
                        </button>
                    </div>` : ''}
                ${email ? `<div class="contact-card-info-row"><i class="fas fa-envelope"></i><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${_esc(email)}</span></div>` : ''}
            </div>
            ${badgesHtml ? `<div class="contact-card-tags">${badgesHtml}</div>` : ''}
        `;
        el.onclick = () => window.contactsUI.openEdit(c);
        return el;
    };

    /* ══════════════════════════════════════════
       COMPACT A-Z LIST VIEW
       ══════════════════════════════════════════ */
    window.contactsUI._renderListView = function(contacts, container) {
        const _esc = window.contactsUI._esc;
        const activeFilter = window.contactsUI._state.activeFilter || '';
        container.innerHTML = '';

        // Group into Pinned (Favorites / ICE when viewing All) + A-Z letters
        const groups = new Map();
        const addToGroup = (key, item) => {
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(item);
        };

        contacts.forEach(c => {
            const dname = (c.display_name || `${c.first_name || ''} ${c.last_name || ''}`.trim() || '#');
            if (!activeFilter && (c.is_favorite || c.is_emergency)) {
                addToGroup('PINNED_ICE', c);
            } else {
                const first = dname.charAt(0).toUpperCase();
                const letter = /[A-Z]/.test(first) ? first : '#';
                addToGroup(letter, c);
            }
        });

        // Sort group keys: Pinned first, then A-Z, then #
        const keys = Array.from(groups.keys()).sort((a, b) => {
            if (a === 'PINNED_ICE') return -1;
            if (b === 'PINNED_ICE') return 1;
            if (a === '#') return 1;
            if (b === '#') return -1;
            return a.localeCompare(b);
        });

        keys.forEach(key => {
            const list = groups.get(key);
            const section = document.createElement('div');
            section.className = 'contacts-alpha-group';

            const header = document.createElement('div');
            header.className = 'contacts-alpha-header';
            const hdrHtml = key === 'PINNED_ICE'
                ? '<span><i class="fas fa-star" style="color:#fbbf24;margin-right:6px;"></i>Pinned &amp; Emergency (ICE)</span>'
                : `<span>${_esc(key)}</span>`;
            header.innerHTML = `${hdrHtml}<span class="badge-pill">${list.length}</span>`;
            section.appendChild(header);

            list.forEach(c => {
                const dname = c.display_name || `${c.first_name || ''} ${c.last_name || ''}`.trim() || 'Unnamed';
                const ribbon = c.label_color || (c.is_emergency ? '#ef4444' : 'var(--accent)');
                const phone = window.contactsUI._primaryField(c.fields, 'phone');
                const email = window.contactsUI._primaryField(c.fields, 'email');
                const initials = dname.split(/\s+/).slice(0, 2).map(s => s[0] || '').join('') || '?';
                const subtitle = window.contactsUI._contactSubtitle(c);
                const badgesHtml = window.contactsUI._statusBadgesHtml(c, 3);
                const safeNameJs = _esc(dname).replace(/'/g, "\\'");
                const safePhoneJs = _esc(phone).replace(/'/g, "\\'");

                const avatarHtml = c.photo_url
                    ? `<img class="contacts-list-avatar" src="${_esc(c.photo_url)}" alt="${_esc(dname)}" loading="lazy" onclick="event.stopPropagation(); window.contactsUI.zoomPhoto('${_esc(c.photo_url)}')">`
                    : `<div class="contacts-list-avatar-ph" style="border-color:${ribbon};">${_esc(initials)}</div>`;

                const row = document.createElement('div');
                row.className = 'contacts-list-row' + (c.is_emergency ? ' contacts-list-row-ice' : '');
                row.innerHTML = `
                    <div class="contacts-list-main">
                        ${avatarHtml}
                        <div class="contacts-list-ident">
                            <div class="contacts-list-name" title="${_esc(dname)}">${_esc(dname)}</div>
                            ${subtitle ? `<div class="contacts-list-sub" style="color:${ribbon};" title="${_esc(subtitle)}">${_esc(subtitle)}</div>` : ''}
                        </div>
                    </div>
                    <div class="contacts-list-phone">
                        ${phone ? `<span class="contact-phone-val">${_esc(phone)}</span>
                            <button type="button" class="contact-copy-btn" title="Copy phone"
                                onclick="event.stopPropagation(); window.contactsUI.copyPhone('${safePhoneJs}')">
                                <i class="fas fa-copy"></i>
                            </button>` : '<span style="opacity:0.4;">—</span>'}
                    </div>
                    <div class="contacts-list-email" title="${_esc(email)}">${email ? _esc(email) : '<span style="opacity:0.4;">—</span>'}</div>
                    <div class="contacts-list-badges">${badgesHtml}</div>
                    <div class="contacts-list-actions">
                        <button type="button" class="contact-qact-btn contact-qact-fav ${c.is_favorite ? 'active' : ''}"
                                title="${c.is_favorite ? 'Remove from Favorites' : 'Pin as Favorite'}"
                                onclick="event.stopPropagation(); window.contactsUI.toggleFlag('${c.id}', 'is_favorite', ${!c.is_favorite})">
                            <i class="fas fa-star"></i>
                        </button>
                        <button type="button" class="contact-qact-btn contact-qact-ice ${c.is_emergency ? 'active' : ''}"
                                title="${c.is_emergency ? 'Remove ICE flag' : 'Mark as Emergency (ICE)'}"
                                onclick="event.stopPropagation(); window.contactsUI.toggleFlag('${c.id}', 'is_emergency', ${!c.is_emergency})">
                            <i class="fas fa-kit-medical"></i>
                        </button>
                        <button type="button" class="contact-qact-btn contact-qact-del"
                                title="${window.contactsUI.t('chat_btn_delete') || 'Delete'}"
                                onclick="event.stopPropagation(); window.contactsUI.del('${c.id}', '${safeNameJs}')">
                            <i class="fas fa-trash"></i>
                        </button>
                    </div>
                `;
                row.onclick = () => window.contactsUI.openEdit(c);
                section.appendChild(row);
            });

            container.appendChild(section);
        });
    };

    /* ══════════════════════════════════════════
       QUICK ACTIONS (FLAGS, COPY, EMERGENCY PACK)
       ══════════════════════════════════════════ */
    window.contactsUI.toggleFlag = async function(id, field, newVal) {
        try {
            const res = await fetch(`/api/contacts/${id}/flags`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ [field]: !!newVal })
            });
            const data = await res.json();
            if (!data.ok) throw new Error(data.error || 'Failed to update contact');

            if (window.showToast) {
                const label = field === 'is_emergency'
                    ? (newVal ? 'Marked as Emergency (ICE)' : 'Removed Emergency (ICE) flag')
                    : (newVal ? 'Pinned to Favorites' : 'Removed from Favorites');
                window.showToast(label, 'success');
            }
            window.contactsUI._notifyUpdated();
            await window.contactsUI.load();
        } catch (e) {
            if (window.showToast) window.showToast(e.message, 'error');
            else window.contactsUI.showAlert(e.message);
        }
    };

    window.contactsUI.copyPhone = async function(phone) {
        if (!phone) return;
        try {
            await navigator.clipboard.writeText(phone);
            if (window.showToast) window.showToast(`Copied: ${phone}`, 'success');
        } catch (_) {
            if (window.showToast) window.showToast(phone, 'info');
        }
    };

    window.contactsUI.seedEmergencyPack = async function(explicitCountry) {
        const sel = document.getElementById('contacts-epack-select');
        const rawVal = (typeof explicitCountry === 'string') ? explicitCountry : (sel ? sel.value : '');
        const country = String(rawVal || '').trim().toUpperCase();

        if (!country || country === 'NONE') {
            return window.contactsUI.clearEmergencyPack();
        }

        try {
            if (window.showToast) window.showToast(`Switching Emergency Pack to ${country}...`, 'info');
            const res = await fetch('/api/contacts/emergency-packs/seed', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ country, replace: true })
            });
            const data = await res.json();
            if (!data.ok) throw new Error(data.error || 'Failed to load emergency pack');

            const parts = [];
            if (data.added > 0) parts.push(`${data.added} added`);
            if (data.removed > 0) parts.push(`${data.removed} old pack removed`);
            if (data.skipped > 0 && !data.added && !data.removed) parts.push(`${data.skipped} already active`);
            const msg = `${data.pack_name || country}: ${parts.join(', ') || 'up to date'}`;
            if (window.showToast) window.showToast(msg, (data.added > 0 || data.removed > 0) ? 'success' : 'info');
            window.contactsUI._notifyUpdated();
            if (window.contactsUI._loadEmergencyPackOptions) await window.contactsUI._loadEmergencyPackOptions();
            await window.contactsUI.load();
        } catch (e) {
            if (window.showToast) window.showToast(e.message, 'error');
            else window.contactsUI.showAlert(e.message);
        }
    };

    window.contactsUI.clearEmergencyPack = async function() {
        try {
            const res = await fetch('/api/contacts/emergency-packs', { method: 'DELETE' });
            const data = await res.json();
            if (!data.ok) throw new Error(data.error || 'Failed to clear emergency pack');

            const removed = Number(data.removed || 0);
            const msg = removed > 0
                ? `Public Emergency Pack removed (${removed} contacts cleared; personal contacts untouched)`
                : 'No Public Emergency Pack currently loaded';
            if (window.showToast) window.showToast(msg, removed > 0 ? 'success' : 'info');
            window.contactsUI._notifyUpdated();
            if (window.contactsUI._loadEmergencyPackOptions) await window.contactsUI._loadEmergencyPackOptions();
            await window.contactsUI.load();
        } catch (e) {
            if (window.showToast) window.showToast(e.message, 'error');
            else window.contactsUI.showAlert(e.message);
        }
    };

    window.contactsUI.installEmergencyLibrary = async function(btnEl) {
        const origHtml = btnEl ? btnEl.innerHTML : '';
        if (btnEl) {
            btnEl.disabled = true;
            btnEl.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Installing...';
        }
        try {
            if (window.showToast) window.showToast('Installing Emergency Numbers Pack library from Store...', 'info');
            const res = await fetch('/api/contacts/emergency-packs/install-library', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({})
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || 'Library not found in Store');

            if (window.showToast) window.showToast('Emergency Numbers Pack library installed! Select your country above.', 'success');
            if (window.contactsUI._loadEmergencyPackOptions) await window.contactsUI._loadEmergencyPackOptions();
            window.contactsUI._notifyUpdated();
            await window.contactsUI.load();
        } catch (e) {
            const msg = `${e.message} (You can also install "Emergency Numbers Pack" manually from Module Manager -> Store.)`;
            if (window.showToast) window.showToast(msg, 'error');
            else window.contactsUI.showAlert(msg);
        } finally {
            if (btnEl) {
                btnEl.disabled = false;
                btnEl.innerHTML = origHtml;
            }
        }
    };

    window.contactsUI.exportEmergencyPack = async function() {
        const sel = document.getElementById('contacts-epack-select');
        const country = (sel && sel.value && sel.value !== 'AUTO') ? sel.value : '';
        try {
            const url = country
                ? `/api/contacts/emergency-packs/export?country=${encodeURIComponent(country)}`
                : '/api/contacts/emergency-packs/export';
            const res = await fetch(url);
            const data = await res.json();
            if (!data.ok || !data.pack) throw new Error(data.error || 'Export failed');
            if (!data.pack.contacts || !data.pack.contacts.length) {
                if (window.showToast) window.showToast('No Public Emergency contacts to export. Add numbers marked "Public Service" first.', 'info');
                return;
            }
            const filename = data.filename || 'emergency_pack_custom.json';
            const content = JSON.stringify(data.pack, null, 2);
            if (window.contactsUI._downloadJson) {
                await window.contactsUI._downloadJson(filename, content);
            }
            if (window.showToast) window.showToast(`Exported ${data.pack.code} (${data.pack.contacts.length} numbers)`, 'success');
        } catch (e) {
            if (window.showToast) window.showToast(e.message, 'error');
            else window.contactsUI.showAlert(e.message);
        }
    };

    window.contactsUI.importEmergencyPackFile = async function(event) {
        const file = event && event.target && event.target.files && event.target.files[0];
        if (!file) return;
        event.target.value = '';
        try {
            const fd = new FormData();
            fd.append('file', file);
            const res = await fetch('/api/contacts/emergency-packs/import?apply=1', {
                method: 'POST',
                body: fd
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || 'Invalid Emergency Pack JSON');

            const code = (data.pack && data.pack.code) || 'CUSTOM';
            if (window.showToast) window.showToast(`Imported & activated Emergency Pack: ${code}`, 'success');
            window.contactsUI._notifyUpdated();
            if (window.contactsUI._loadEmergencyPackOptions) await window.contactsUI._loadEmergencyPackOptions();
            await window.contactsUI.load();
        } catch (e) {
            if (window.showToast) window.showToast(e.message, 'error');
            else window.contactsUI.showAlert(e.message);
        }
    };

})();
