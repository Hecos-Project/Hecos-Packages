/**
 * lists_widget.js
 * Modular frontend controller for Lists Manager widget:
 * - Prominent full-width Add Item footer
 * - Compact New List inline creator inside left lists navigation
 * - Full-height flexible layout for Control Room Expand / Fullscreen
 */
(function (global) {
    'use strict';

    function tr(key, fallback) {
        return (global.LW_I18N && global.LW_I18N[key]) || (global.I18N && global.I18N[key]) || fallback;
    }

    function _lwEsc(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function _lwFmtDate(iso) {
        if (!iso) return '';
        try {
            const d = new Date(iso);
            return d.toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric' });
        } catch (_) {
            return String(iso).slice(0, 10);
        }
    }

    const LABELS_HEIGHT_KEY = 'hecos-lw-labels-height';

    let _lw_collapsed = localStorage.getItem('hecos-lw-collapsed') === '1';
    let _lw_lists = [];
    let _lw_activeId = localStorage.getItem('hecos-lw-active') || null;
    let _lw_items = [];
    let _lw_filter = 'all';
    let _lw_labels = [];
    let _lw_labelsOpen = false;

    function _lwApplyCollapsed(yes) {
        const body = document.getElementById('lw-body');
        const tog = document.getElementById('lw-toggle-icon');
        if (body && !document.getElementById('lists-widget')?.classList.contains('lw-in-room')) {
            body.style.display = yes ? 'none' : 'flex';
        }
        if (tog) tog.classList.toggle('collapsed', yes);
    }

    global._lwToggle = function () {
        _lw_collapsed = !_lw_collapsed;
        localStorage.setItem('hecos-lw-collapsed', _lw_collapsed ? '1' : '0');
        _lwApplyCollapsed(_lw_collapsed);
    };

    global._lwOpenFull = function () {
        if (typeof global.showTab === 'function') {
            global.showTab('lists');
        } else if (typeof global.hecosOpenConfig === 'function') {
            global.hecosOpenConfig('#lists');
        } else {
            global.open('/hecos/config/ui#lists', '_blank');
        }
    };

    global._lwToggleNewList = function (forceOpen) {
        const bar = document.getElementById('lw-new-list-bar');
        const btn = document.getElementById('lw-new-list-toggle');
        const inp = document.getElementById('lw-new-list-input');
        if (!bar) return;
        const open = (typeof forceOpen === 'boolean') ? forceOpen : !bar.classList.contains('open');
        bar.classList.toggle('open', open);
        if (btn) btn.style.display = open ? 'none' : 'flex';
        if (open && inp) setTimeout(() => inp.focus(), 20);
    };

    global._lwToggleLabels = function (forceOpen) {
        _lw_labelsOpen = (typeof forceOpen === 'boolean') ? forceOpen : !_lw_labelsOpen;
        const pills = document.getElementById('lw-labels-pills');
        const chev = document.getElementById('lw-labels-chev');
        if (pills) pills.classList.toggle('open', _lw_labelsOpen);
        if (chev) chev.className = _lw_labelsOpen ? 'fas fa-chevron-up' : 'fas fa-chevron-down';
    };

    function _lwSyncAddBarState() {
        const addInp = document.getElementById('lw-add-input');
        const addBtn = document.getElementById('lw-add-btn');
        const micBtn = document.getElementById('lw-mic-btn');
        const activeLst = _lw_lists.find(l => l.id === _lw_activeId);
        if (addInp) {
            if (activeLst) {
                addInp.disabled = false;
                addInp.placeholder = `${tr('lists_add_to_ph', 'Add item to')} "${activeLst.name}"...`;
            } else {
                addInp.disabled = true;
                addInp.placeholder = tr('lists_select_list_first', 'Select or create a list first...');
            }
        }
        if (addBtn) addBtn.disabled = !activeLst;
        if (micBtn) micBtn.disabled = !activeLst;
    }

    async function _lwFetchLists() {
        try {
            const res = await fetch('/api/lists');
            const data = await res.json();
            _lw_lists = (data.ok && data.lists) ? data.lists : [];
            _lwRenderNav();

            if (_lw_lists.length === 0) {
                _lw_activeId = null;
                _lwShowPlaceholder();
                global._lwToggleNewList(true);
            } else if (_lw_activeId && _lw_lists.find(l => l.id === _lw_activeId)) {
                await _lwFetchItems(_lw_activeId);
            } else {
                await global._lwSelectList(_lw_lists[0].id);
            }
            _lwSyncAddBarState();
        } catch (e) {
            console.error('[LW] fetch lists error:', e);
        }
    }

    function _lwRenderNav() {
        const nav = document.getElementById('lw-nav');
        if (!nav) return;
        if (_lw_lists.length === 0) {
            nav.innerHTML = `<div class="lw-nav-empty">${_lwEsc(tr('lists_empty_nav', 'No lists'))}</div>`;
            return;
        }
        nav.innerHTML = _lw_lists.map((lst, idx) => {
            const active = lst.id === _lw_activeId ? ' active' : '';
            const count = lst.pending_count || 0;
            const iconHtml = lst.icon || '<i class="fas fa-list-check"></i>';
            const dateStr = lst.created_at ? _lwFmtDate(lst.created_at) : '';
            const tip = dateStr ? `Created: ${dateStr}` : '';
            return `
            <div class="lw-nav-item${active}" onclick="_lwSelectList('${lst.id}')"
                 tabindex="0" data-id="${lst.id}" data-idx="${idx}"
                 title="${_lwEsc(lst.name)}${tip ? ' — ' + tip : ''}"
                 aria-label="${_lwEsc(lst.name)}" role="option"
                 onkeydown="_lwNavKeydown(event, '${lst.id}', ${idx})">
                <div class="lw-nav-icon">${iconHtml}</div>
                <div class="lw-nav-name" title="${_lwEsc(lst.name)}">${_lwEsc(lst.name)}</div>
                ${count > 0 ? `<div class="lw-nav-count">${count}</div>` : ''}
            </div>`;
        }).join('');
    }

    global._lwSelectList = async function (id) {
        _lw_activeId = id;
        localStorage.setItem('hecos-lw-active', id);
        _lwRenderNav();
        _lwSyncAddBarState();
        await _lwFetchItems(id);
    };

    async function _lwFetchItems(listId) {
        try {
            const url = _lw_filter === 'all'
                ? `/api/lists/${listId}/items`
                : `/api/lists/${listId}/items?status=${_lw_filter}`;
            const res = await fetch(url);
            const data = await res.json();
            _lw_items = (data.ok && data.items) ? data.items : [];
            _lwRenderItems();
        } catch (e) {
            console.error('[LW] fetch items error:', e);
        }
    }

    function _lwRenderItems() {
        const wrap = document.getElementById('lw-items-wrap');
        const placeholder = document.getElementById('lw-placeholder');
        const container = document.getElementById('lw-items');
        if (!wrap || !container) return;

        if (placeholder) placeholder.style.display = 'none';
        wrap.style.display = 'flex';

        if (_lw_items.length === 0) {
            const msg = _lw_filter === 'done'
                ? tr('lists_empty_done', 'No completed items')
                : (_lw_filter === 'pending' ? tr('lists_empty_pending', 'Nothing pending') : tr('lists_empty_all', 'Empty list'));
            container.innerHTML = `<div class="lw-items-empty"><i class="fas fa-check-circle" style="opacity:0.3;"></i><br>${_lwEsc(msg)}</div>`;
            return;
        }

        container.innerHTML = _lw_items.map((item, idx) => {
            const done = item.status === 'done';
            let badges = '';
            if (item.priority === 1) badges += '<span class="lw-badge lw-badge-p1">P1</span>';
            if (item.priority === 2) badges += '<span class="lw-badge lw-badge-p2">P2</span>';
            if (item.label) {
                badges += `<span class="lw-badge lw-badge-label" style="display:inline-flex; align-items:center; gap:3px;">
                              ${_lwEsc(item.label)}
                              <button type="button" onclick="event.stopPropagation(); _lwRemoveLabelFromItem('${item.id}')"
                                      style="background:none; border:none; color:inherit; opacity:0.65; cursor:pointer; padding:0; font-size:0.55rem; display:flex;">
                                  <i class="fas fa-times"></i>
                              </button>
                           </span>`;
            }
            const badgesHtml = badges ? `<div class="lw-row-badges">${badges}</div>` : '';
            const tipParts = [];
            if (item.created_at) tipParts.push(`Created: ${_lwFmtDate(item.created_at)}`);
            if (item.completed_at) tipParts.push(`Done: ${_lwFmtDate(item.completed_at)}`);

            return `
            <div class="lw-row${done ? ' done' : ''}" data-id="${item.id}" data-idx="${idx}"
                 tabindex="0" role="listitem" title="${_lwEsc(tipParts.join(' | '))}"
                 onkeydown="_lwItemKeydown(event, '${item.id}', ${idx})">
                <input type="checkbox" ${done ? 'checked' : ''}
                       onchange="_lwToggleItem('${item.id}', this.checked, this.closest('.lw-row'))">
                <div class="lw-row-body">
                    <span class="lw-row-text">${_lwEsc(item.text)}</span>
                    ${badgesHtml}
                </div>
                <button type="button" class="lw-row-del" onclick="event.stopPropagation(); _lwDelItem('${item.id}')" title="${_lwEsc(tr('lists_delete_btn', 'Delete'))}">
                    <i class="fas fa-trash"></i>
                </button>
            </div>`;
        }).join('');
    }

    global._lwSetFilter = function (f) {
        _lw_filter = f;
        document.querySelectorAll('#lw-filters .lw-filter').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.f === f);
        });
        if (_lw_activeId) _lwFetchItems(_lw_activeId);
    };

    function _lwShowPlaceholder() {
        const wrap = document.getElementById('lw-items-wrap');
        const placeholder = document.getElementById('lw-placeholder');
        if (wrap) wrap.style.display = 'none';
        if (placeholder) placeholder.style.display = '';
    }

    global._lwToggleItem = async function (itemId, checked, rowEl) {
        if (rowEl) rowEl.classList.toggle('done', checked);
        try {
            await fetch(`/api/lists/items/${itemId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status: checked ? 'done' : 'pending' })
            });
            await _lwFetchLists();
        } catch (e) { console.error('[LW] toggle error:', e); }
    };

    global._lwDelItem = async function (itemId) {
        if (!confirm(tr('lists_confirm_del_item', 'Delete item?'))) return;
        try {
            await fetch(`/api/lists/items/${itemId}`, { method: 'DELETE' });
            await _lwFetchItems(_lw_activeId);
            await _lwFetchLists();
        } catch (e) { console.error('[LW] delete item error:', e); }
    };

    global._lwRemoveLabelFromItem = async function (itemId) {
        try {
            await fetch(`/api/lists/items/${itemId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ label: '' })
            });
            await _lwFetchItems(_lw_activeId);
        } catch (e) { console.error('[LW] remove item label error:', e); }
    };

    global._lwAddItemsBatch = async function (texts) {
        if (!_lw_activeId || !Array.isArray(texts) || texts.length === 0) return false;
        const prioEl = document.getElementById('lw-add-priority');
        const labelEl = document.getElementById('lw-add-label');
        const prio = prioEl ? parseInt(prioEl.value, 10) : 0;
        const label = labelEl ? labelEl.value.trim().replace(/^#/, '') : '';
        let addedAny = false;
        for (const raw of texts) {
            const clean = String(raw || '').trim();
            if (!clean) continue;
            try {
                const res = await fetch(`/api/lists/${_lw_activeId}/items`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ text: clean, priority: prio, label: label || null })
                });
                const data = await res.json();
                if (data && data.ok) addedAny = true;
            } catch (e) { console.error('[LW] add batch item error:', e); }
        }
        if (addedAny) {
            if (prioEl) prioEl.value = '0';
            if (labelEl) labelEl.value = '';
            await _lwFetchItems(_lw_activeId);
            await _lwFetchLists();
            const scrollEl = document.getElementById('lw-items');
            if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
        }
        return addedAny;
    };

    global._lwAddItem = async function () {
        if (!_lw_activeId) return;
        const input = document.getElementById('lw-add-input');
        const text = input ? input.value.trim() : '';
        if (!text) return;
        input.value = '';
        const ok = await global._lwAddItemsBatch([text]);
        if (ok && input) input.focus();
    };

    global._lwCreateList = async function () {
        const input = document.getElementById('lw-new-list-input');
        const name = input ? input.value.trim() : '';
        if (!name) { if (input) input.focus(); return; }
        input.value = '';
        try {
            const res = await fetch('/api/lists', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name, icon: '<i class="fas fa-list-check"></i>' })
            });
            const data = await res.json();
            if (data.ok) {
                global._lwToggleNewList(false);
                await _lwFetchLists();
                await global._lwSelectList(data.list.id);
                const addInp = document.getElementById('lw-add-input');
                if (addInp) addInp.focus();
            }
        } catch (e) { console.error('[LW] create list error:', e); }
    };

    global._lwNavKeydown = function (e, listId, idx) {
        const nav = document.getElementById('lw-nav');
        const items = nav ? Array.from(nav.querySelectorAll('.lw-nav-item')) : [];
        if (e.key === 'ArrowDown' && idx + 1 < items.length) {
            e.preventDefault();
            items[idx + 1].focus();
        } else if (e.key === 'ArrowUp' && idx > 0) {
            e.preventDefault();
            items[idx - 1].focus();
        } else if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            global._lwSelectList(listId);
            setTimeout(() => document.querySelector('#lw-items .lw-row')?.focus(), 140);
        } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            setTimeout(() => document.querySelector('#lw-items .lw-row')?.focus(), 80);
        }
    };

    global._lwItemKeydown = function (e, itemId, idx) {
        const container = document.getElementById('lw-items');
        const rows = container ? Array.from(container.querySelectorAll('.lw-row')) : [];
        const row = rows[idx];
        if (e.key === 'ArrowDown' && idx + 1 < rows.length) {
            e.preventDefault();
            rows[idx + 1].focus();
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (idx > 0) rows[idx - 1].focus();
            else document.querySelector('#lw-nav .lw-nav-item.active')?.focus();
        } else if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            const cb = row ? row.querySelector('input[type="checkbox"]') : null;
            if (cb) { cb.checked = !cb.checked; global._lwToggleItem(itemId, cb.checked, row); }
        } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            document.querySelector('#lw-nav .lw-nav-item.active')?.focus();
        } else if ((e.key === 'Delete' || e.key === 'Backspace') && e.target.tagName !== 'INPUT') {
            e.preventDefault();
            global._lwDelItem(itemId);
        }
    };

    async function _lwFetchCategories() {
        try {
            const res = await fetch('/api/lists/categories');
            const data = await res.json();
            if (data.categories) {
                _lw_labels = data.categories;
                const dl = document.getElementById('lw-categories-datalist');
                if (dl) dl.innerHTML = _lw_labels.map(c => `<option value="${_lwEsc(c.name)}">`).join('');
                _lwRenderLabels();
            }
        } catch (e) { console.error('[LW] fetch cat error:', e); }
    }

    function _lwRenderLabels() {
        const pills = document.getElementById('lw-labels-pills');
        const cntEl = document.getElementById('lw-labels-count');
        if (cntEl) cntEl.textContent = String(_lw_labels.length);
        if (!pills) return;
        if (_lw_labels.length === 0) {
            pills.innerHTML = `<span class="lw-labels-empty">${_lwEsc(tr('lists_no_labels', 'No saved labels'))}</span>`;
            return;
        }
        pills.innerHTML = _lw_labels.map(c => `
            <span class="lw-label-pill">
                <i class="fas fa-tag" style="font-size:0.55rem;"></i>
                ${_lwEsc(c.name)}
                <button type="button" class="lw-label-pill-del"
                        onclick="_lwDeleteLabel('${c.id}', '${_lwEsc(c.name)}')"
                        title="${_lwEsc(tr('lists_delete_btn', 'Delete'))}">
                    <i class="fas fa-trash" style="font-size:0.58rem;"></i>
                </button>
            </span>`).join('');
    }

    global._lwDeleteLabel = async function (catId, name) {
        if (!confirm(`${tr('lists_delete_btn', 'Delete')} "${name}"?`)) return;
        try {
            await fetch(`/api/lists/categories/${catId}`, { method: 'DELETE' });
            await _lwFetchCategories();
        } catch (e) { console.error('[LW] delete label error:', e); }
    };

    function _lwInitLabelsResizer() {
        const resizer = document.getElementById('lw-labels-resizer');
        const pills = document.getElementById('lw-labels-pills');
        const content = document.getElementById('lw-content');
        if (!resizer || !pills) return;

        const savedH = parseInt(localStorage.getItem(LABELS_HEIGHT_KEY) || '', 10);
        if (Number.isFinite(savedH) && savedH >= 24) {
            pills.style.height = `${savedH}px`;
            pills.style.maxHeight = 'none';
            global._lwToggleLabels(true);
        }

        let dragging = false;
        let startY = 0;
        let startH = 0;

        resizer.addEventListener('mousedown', (e) => {
            dragging = true;
            startY = e.clientY;
            startH = pills.classList.contains('open') ? pills.getBoundingClientRect().height : 0;
            resizer.classList.add('active');
            document.body.style.cursor = 'ns-resize';
            document.body.style.userSelect = 'none';
            e.preventDefault();
        });

        document.addEventListener('mousemove', (e) => {
            if (!dragging) return;
            const deltaY = startY - e.clientY; // drag UP -> taller labels, drag DOWN -> smaller
            const maxAllowed = content ? Math.max(120, Math.floor(content.getBoundingClientRect().height * 0.5)) : 240;
            const nextH = Math.min(maxAllowed, startH + deltaY);
            if (nextH < 18) {
                pills.style.height = '';
                pills.style.maxHeight = '';
                global._lwToggleLabels(false);
            } else {
                global._lwToggleLabels(true);
                pills.style.maxHeight = 'none';
                pills.style.height = `${Math.round(nextH)}px`;
            }
        });

        document.addEventListener('mouseup', () => {
            if (!dragging) return;
            dragging = false;
            resizer.classList.remove('active');
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            if (pills.classList.contains('open')) {
                const h = Math.round(pills.getBoundingClientRect().height);
                if (h >= 24) localStorage.setItem(LABELS_HEIGHT_KEY, String(h));
            } else {
                localStorage.removeItem(LABELS_HEIGHT_KEY);
            }
        });

        resizer.addEventListener('dblclick', () => {
            localStorage.removeItem(LABELS_HEIGHT_KEY);
            pills.style.height = '';
            pills.style.maxHeight = '';
            global._lwToggleLabels(!_lw_labelsOpen);
        });
    }

    function _lwSyncPriorityOptionLabels() {
        const prioSel = document.getElementById('lw-add-priority');
        const root = document.getElementById('lists-widget');
        if (!prioSel) return;
        const w = root ? root.getBoundingClientRect().width : window.innerWidth;
        const isWide = (w >= 620) || (window.innerWidth >= 620);
        const labels = isWide
            ? [tr('lists_p0', 'P0 (Normal)'), tr('lists_p1', 'P1 (High)'), tr('lists_p2', 'P2 (Urgent)')]
            : ['P0', 'P1', 'P2'];
        Array.from(prioSel.options).forEach((opt, idx) => {
            if (labels[idx] && opt.textContent !== labels[idx]) {
                opt.textContent = labels[idx];
            }
        });
    }

    function _lwInit() {
        localStorage.removeItem('hecos-lw-items-height');
        _lwApplyCollapsed(_lw_collapsed);
        _lwSyncPriorityOptionLabels();
        window.addEventListener('resize', _lwSyncPriorityOptionLabels);
        if (typeof ResizeObserver !== 'undefined') {
            const root = document.getElementById('lists-widget');
            if (root) new ResizeObserver(_lwSyncPriorityOptionLabels).observe(root);
        }
        _lwInitLabelsResizer();
        _lwFetchLists();
        _lwFetchCategories();
        setInterval(_lwFetchLists, 60000);
    }

    global.hecosGetAutoFitHeight = function () {
        const root = document.getElementById('lists-widget');
        if (!root) return 0;
        let probe = document.getElementById('lw-autofit-probe-style');
        if (!probe && document.head) {
            probe = document.createElement('style');
            probe.id = 'lw-autofit-probe-style';
            probe.textContent = [
                'html, body { height: auto !important; min-height: 0 !important; overflow: visible !important; }',
                '#main-wrapper, #main-wrapper #lists-widget, #lists-widget.lw-in-room { height: auto !important; min-height: 0 !important; flex: 0 0 auto !important; }',
                '#lists-widget .lw-body, #lists-widget.lw-in-room .lw-body { flex: 0 0 auto !important; height: auto !important; }',
                '#lists-widget .lw-app, #lists-widget.lw-in-room .lw-app { flex: 0 0 auto !important; height: auto !important; min-height: 220px !important; overflow: visible !important; }',
                '#lists-widget .lw-nav-col, #lists-widget .lw-nav, #lists-widget .lw-content, #lists-widget #lw-items-wrap { flex: 0 0 auto !important; height: auto !important; max-height: none !important; overflow: visible !important; }',
                '#lists-widget .lw-items-scroll { flex: 0 0 auto !important; height: auto !important; max-height: 520px !important; overflow-y: visible !important; }'
            ].join('\n');
            document.head.appendChild(probe);
        }
        try {
            void root.offsetHeight;
            const measured = Math.ceil(root.getBoundingClientRect().height || root.scrollHeight || 0);
            return Math.max(320, measured);
        } finally {
            if (probe && probe.parentNode) probe.parentNode.removeChild(probe);
        }
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', _lwInit);
    } else {
        _lwInit();
    }
})(window);
