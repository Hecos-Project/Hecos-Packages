/**
 * HECOS Mail Module — Folder List, Preview, Actions, Sync & Lifecycle
 * Served at: /ext/mail/static/js/mail.js
 * Depends on: mail_core.js, mail_accounts.js, mail_compose.js
 */

// ── Initialization ────────────────────────────────────────────────────────────

function initMailPanel() {
    console.log('[MailApp] Initializing panel...');
    mailLoadAccounts().then(() => {
        mailLoadFolder('INBOX');
        const syncOnOpen = document.getElementById('plugins.MAIL.sync_on_open');
        if (syncOnOpen && syncOnOpen.checked) setTimeout(mailSyncCurrent, 500);
        mailSetupConfigSync();
    });
}

// ── Folder / List ─────────────────────────────────────────────────────────────

function mailSelectFolder(folder) {
    MailApp.currentFolder = folder;
    document.querySelectorAll('.mail-folder-item').forEach(el => el.classList.remove('active'));
    document.getElementById('mail-folder-' + folder)?.classList.add('active');
    mailSetFilter('all', false);
    mailLoadFolder(folder);
}

function mailSetFilter(filterType, reload = true) {
    MailApp.currentFilter = filterType;
    document.querySelectorAll('.mail-filter-btn').forEach(el => el.classList.remove('active'));
    document.getElementById('mail-filter-' + filterType)?.classList.add('active');
    if (reload) mailLoadFolder(MailApp.currentFolder);
}

function mailSearchDebounce(val) {
    clearTimeout(window.mailSearchTimer);
    window.mailSearchTimer = setTimeout(() => {
        MailApp.searchQuery = val.trim();
        mailLoadFolder(MailApp.currentFolder);
    }, 400);
}

async function mailLoadFolder(folder) {
    const listEl  = document.getElementById('mail-list');
    const titleEl = document.getElementById('mail-folder-title');
    const titles  = { INBOX: 'Inbox', SENT: 'Sent', DRAFTS: 'Drafts', TRASH: 'Trash', SPAM: 'Spam' };
    if (titleEl) titleEl.innerText = titles[folder] || folder;
    try {
        let ep = `/messages?folder=${folder}&limit=100`;
        if (MailApp.currentFilter === 'unread')  ep += '&unread=true';
        if (MailApp.currentFilter === 'starred') ep += '&starred=true';
        if (MailApp.searchQuery) ep += `&q=${encodeURIComponent(MailApp.searchQuery)}`;
        const res = await mailApiGet(ep);
        if (!res.ok) throw new Error(res.error);
        MailApp.messages = res.messages || [];
        mailRenderList(MailApp.messages);
        const stats = await mailApiGet('/stats');
        if (stats.ok) {
            const s = stats.stats;
            const badge = (id, val) => { const el = document.getElementById(id); if (el) el.innerText = val || ''; };
            badge('mail-badge-inbox', s.inbox_unread);
            badge('mail-badge-drafts', s.drafts);
            badge('mail-badge-starred', s.starred);
        }
    } catch (err) {
        if (listEl) listEl.innerHTML = `<div class="mail-empty text-danger"><i class="fas fa-exclamation-triangle"></i><div>Load error: ${err.message}</div></div>`;
    }
}

function mailRenderList(msgs) {
    const listEl  = document.getElementById('mail-list');
    const countEl = document.getElementById('mail-count-label');
    if (countEl) countEl.innerText = `(${msgs.length})`;
    if (!msgs || msgs.length === 0) {
        let msg = 'No emails found';
        if (MailApp.currentFilter === 'unread') msg = 'No unread messages';
        if (MailApp.searchQuery) msg = 'No results for: ' + MailApp.searchQuery;
        listEl.innerHTML = `<div class="mail-empty"><i class="fas fa-envelope-open"></i><div class="mail-empty-title">${msg}</div></div>`;
        return;
    }
    const colors = ['#6c63ff', '#f59e0b', '#10b981', '#3b82f6', '#ec4899'];
    let html = '';
    msgs.forEach(m => {
        const color  = colors[m.from_addr.length % colors.length];
        const letter = (m.from_addr || '?')[0].toUpperCase();
        const d  = new Date(m.date);
        const df = (Date.now() - d.getTime() < 86400000)
            ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : d.toLocaleDateString([], { day: '2-digit', month: 'short' });
        html += `
        <div class="mail-msg-row ${m.read ? '' : 'unread'}" id="mail-row-${m.id}" onclick="mailOpenMessage('${m.id}')">
            <div class="mail-msg-avatar" style="background:${color}">${letter}</div>
            <div class="mail-msg-body">
                <div class="d-flex justify-content-between align-items-center">
                    <div class="mail-msg-from">${hecosEscapeHtml(m.from_addr)}</div>
                </div>
                <div class="mail-msg-subject">${hecosEscapeHtml(m.subject || '(No subject)')} ${m.has_attachments ? '<i class="fas fa-paperclip text-muted ms-1"></i>' : ''}</div>
                <div class="mail-msg-preview">${hecosEscapeHtml(m.preview)}</div>
            </div>
            <div class="mail-msg-meta">
                <div class="mail-msg-date">${df}</div>
                <div class="mail-msg-actions" onclick="event.stopPropagation()">
                    <button class="mail-msg-action-btn mail-star-btn ${m.starred ? 'starred' : ''}" onclick="mailToggleStar('${m.id}')">
                        <i class="${m.starred ? 'fas' : 'far'} fa-star"></i>
                    </button>
                    ${MailApp.currentFolder !== 'TRASH' ? `<button class="mail-msg-action-btn" onclick="mailDeleteMessage('${m.id}')"><i class="fas fa-trash"></i></button>` : ''}
                </div>
            </div>
        </div>`;
    });
    listEl.innerHTML = html;
}

// ── Preview ───────────────────────────────────────────────────────────────────

async function mailOpenMessage(id) {
    MailApp.selectedId = id;
    document.querySelectorAll('.mail-msg-row').forEach(el => el.classList.remove('active'));
    const row = document.getElementById('mail-row-' + id);
    if (row) { row.classList.add('active'); row.classList.remove('unread'); }
    document.getElementById('mail-content').classList.add('with-preview');
    const previewEl = document.getElementById('mail-preview');
    previewEl.style.display = 'flex';
    document.getElementById('mail-preview-body').innerHTML = '<div class="mail-preview-empty"><div class="mail-spinner active" style="width:24px;height:24px"></div></div>';
    try {
        const res = await mailApiGet(`/messages/${id}`);
        if (!res.ok) throw new Error(res.error);
        const m = res.message;
        document.getElementById('mail-preview-subject').innerText = m.subject || '(No subject)';
        const df = new Date(m.date).toLocaleString([], { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
        document.getElementById('mail-preview-meta').innerHTML = `
            <div><strong>From:</strong> ${hecosEscapeHtml(m.from_addr)}</div>
            <div><strong>To:</strong> ${hecosEscapeHtml(m.to_addrs)}</div>
            ${m.cc ? `<div><strong>Cc:</strong> ${hecosEscapeHtml(m.cc)}</div>` : ''}
            <div><strong>Date:</strong> ${df}</div>`;
        let bodyHtml = '';
        if (m.body_html) {
            const styleInject = '<style>body{margin:0;font-family:sans-serif;background:#fff;}img{max-width:100%;height:auto;}</style>';
            const safeHtml = hecosEscapeHtml(styleInject + m.body_html).replace(/"/g, '&quot;');
            bodyHtml = `<iframe srcdoc="${safeHtml}" sandbox="allow-same-origin allow-popups" style="width:100%;height:65vh;border:none;background:#fff;border-radius:8px;"></iframe>`;
        } else {
            bodyHtml = `<div class="mail-preview-body-text">${hecosEscapeHtml(m.body_text)}</div>`;
        }
        if (m.attachments && m.attachments.length > 0) {
            bodyHtml += `<div class="mt-4 pt-3 border-top border-secondary"><h6 class="text-muted"><i class="fas fa-paperclip"></i> Attachments (${m.attachments.length})</h6><div class="d-flex flex-wrap gap-2">`;
            m.attachments.forEach(att => {
                bodyHtml += `<div class="badge bg-dark border border-secondary p-2"><i class="far fa-file"></i> ${hecosEscapeHtml(att.filename)} (${Math.round(att.size / 1024)} KB)</div>`;
            });
            bodyHtml += '</div></div>';
        }
        document.getElementById('mail-preview-body').innerHTML = bodyHtml;
        if (!m.read) {
            const s = await mailApiGet('/stats');
            if (s.ok) { const el = document.getElementById('mail-badge-inbox'); if (el) el.innerText = s.stats.inbox_unread || ''; }
        }
    } catch (err) {
        document.getElementById('mail-preview-body').innerHTML = `<div class="mail-preview-empty text-danger"><i class="fas fa-exclamation-triangle"></i><div>Cannot load message: ${err.message}</div></div>`;
    }
}

function mailClosePreview() {
    document.getElementById('mail-content').classList.remove('with-preview');
    document.getElementById('mail-preview').style.display = 'none';
    MailApp.selectedId = null;
    document.querySelectorAll('.mail-msg-row').forEach(el => el.classList.remove('active'));
}

// ── Message Actions & Sync ────────────────────────────────────────────────────

async function mailToggleStar(id) {
    const m = MailApp.messages.find(x => x.id === id);
    const current = m ? m.starred : false;
    const row = document.getElementById('mail-row-' + id);
    if (row) {
        const btn  = row.querySelector('.mail-star-btn');
        const icon = btn?.querySelector('i');
        if (current) { btn?.classList.remove('starred'); if (icon) icon.className = 'far fa-star'; }
        else         { btn?.classList.add('starred');    if (icon) icon.className = 'fas fa-star'; }
    }
    if (m) m.starred = !current;
    await mailApiPut(`/messages/${id}`, { starred: !current });
}

async function mailDeleteMessage(id) {
    const doDelete = async (permanent) => {
        await mailApiDelete(`/messages/${id}` + (permanent ? '?permanent=true' : ''));
        document.getElementById('mail-row-' + id)?.remove();
        MailApp.messages = MailApp.messages.filter(x => x.id !== id);
        if (MailApp.selectedId === id) mailClosePreview();
    };
    if (MailApp.currentFolder === 'TRASH') {
        mailShowConfirm('Delete message permanently?', 'Delete', () => doDelete(true));
    } else {
        doDelete(false);
    }
}

function mailDeleteActive() { if (MailApp.selectedId) mailDeleteMessage(MailApp.selectedId); }

async function mailSyncCurrent() {
    const spinner = document.getElementById('mail-sync-spinner');
    const btn     = document.getElementById('mail-sync-btn');
    if (spinner?.classList.contains('active')) return;
    spinner?.classList.add('active');
    if (btn) btn.disabled = true;
    window.dispatchEvent(new CustomEvent('hecos.tooltip', { detail: 'Syncing...' }));
    try {
        const res = await mailApiPost('/sync-all', {});
        if (res.ok) {
            const details = Object.entries(res.per_folder || {}).filter(([, v]) => v > 0).map(([k, v]) => `${k}: +${v}`).join(', ');
            const msg = res.synced > 0
                ? `Sync complete: ${res.synced} new messages${details ? ' (' + details + ')' : ''}.`
                : 'Sync complete. No new messages.';
            window.dispatchEvent(new CustomEvent('hecos.tooltip', { detail: msg }));
            if (res.stats) {
                const b = (id, v) => { const el = document.getElementById(id); if (el) el.innerText = v || ''; };
                b('mail-badge-inbox', res.stats.inbox_unread);
                b('mail-badge-drafts', res.stats.drafts);
            }
            mailLoadFolder(MailApp.currentFolder);
        } else { throw new Error(res.error); }
    } catch (err) { mailShowToast('Sync error: ' + err.message, 'error'); }
    finally { spinner?.classList.remove('active'); if (btn) btn.disabled = false; }
}

// ── Auto-init & Global Save Hook ──────────────────────────────────────────────

document.addEventListener('panelActivated', function(e) {
    if (e.detail && e.detail.panelId === 'mail') {
        initMailPanel();
    }
});
const mailPanel = document.getElementById('tab-mail');
if (mailPanel && mailPanel.classList.contains('active')) {
    initMailPanel();
}

(function() {
    const _origSaveConfig = window.saveConfig;
    window.saveConfig = async function(silent) {
        try { await mailSaveAccount(true); } catch (e) { console.warn('[MailApp] auto-save failed:', e); }
        if (typeof _origSaveConfig === 'function') return _origSaveConfig.call(this, silent);
    };
})();
