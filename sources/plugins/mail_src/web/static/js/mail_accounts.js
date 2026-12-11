/**
 * HECOS Mail Module — Accounts & Global Settings Management
 * Served at: /ext/mail/static/js/mail_accounts.js
 */

// ── Config Auto-Sync ──────────────────────────────────────────────────────────

async function mailSetupConfigSync() {
    try {
        const res = await mailApiGet('/config');
        if (res.ok && res.config) {
            const cfg = res.config;
            ['sync_on_open', 'auto_detect_provider', 'max_messages'].forEach(key => {
                const el = document.getElementById('plugins.MAIL.' + key);
                if (!el || cfg[key] === undefined) return;
                if (el.type === 'checkbox') el.checked = Boolean(cfg[key]);
                else el.value = cfg[key];
            });
        }
    } catch (e) { console.warn('[MailApp] Could not load mail config:', e); }
}

async function mailSaveGlobalConfig() {
    try {
        const payload = {
            sync_on_open:         document.getElementById('plugins.MAIL.sync_on_open')?.checked,
            auto_detect_provider: document.getElementById('plugins.MAIL.auto_detect_provider')?.checked,
            max_messages:         parseInt(document.getElementById('plugins.MAIL.max_messages')?.value) || 100
        };
        const res = await mailApiPut('/config', payload);
        if (res.ok) window.dispatchEvent(new CustomEvent('hecos.tooltip', { detail: 'Global settings saved!' }));
        else mailShowToast('Error: ' + res.error, 'error');
    } catch (e) { mailShowToast('Error: ' + e, 'error'); }
}

// ── Multi-Account ─────────────────────────────────────────────────────────────

let mailAccountsCache = [];
let mailActiveEditId  = null;

async function mailLoadAccounts() {
    try {
        const res = await mailApiGet('/config');
        if (!res.ok || !res.config) return;
        mailAccountsCache = res.config.accounts || [];
        const activeId = res.config.active_account_id;

        const switcher = document.getElementById('mail-account-switcher');
        if (switcher) {
            switcher.innerHTML = '';
            mailAccountsCache.forEach(acc => {
                const opt = document.createElement('option');
                opt.value = acc.id;
                opt.textContent = acc.name || acc.mail_address || 'Unnamed Account';
                if (acc.id === activeId) opt.selected = true;
                switcher.appendChild(opt);
            });
        }

        if (activeId) MailApp.headers = { 'X-Mail-Account': activeId };

        const list = document.getElementById('mail-accounts-list');
        if (list) {
            mailRenderAccountsList();
            if (mailAccountsCache.length > 0) mailEditAccount(activeId || mailAccountsCache[0].id);
            else {
                const ed = document.getElementById('mail-account-editor');
                if (ed) ed.style.display = 'none';
            }
        }
    } catch (e) { console.warn('[MailApp] Could not load config:', e); }
}

function mailRenderAccountsList() {
    const list = document.getElementById('mail-accounts-list');
    if (!list) return;
    list.innerHTML = '';
    mailAccountsCache.forEach(acc => {
        const div = document.createElement('div');
        div.style.cssText = 'padding:10px 14px;border-radius:8px;background:var(--bg3);border:1px solid var(--border);cursor:pointer;transition:background 0.2s;display:flex;flex-direction:column;margin-bottom:4px;';
        if (acc.id === mailActiveEditId) div.style.borderColor = 'var(--accent)';
        div.onclick = () => mailEditAccount(acc.id);
        div.innerHTML = `<div style="font-weight:600;color:var(--text);font-size:13px;">${hecosEscapeHtml(acc.name || 'Unnamed')}</div>
                         <div style="font-size:11px;color:var(--muted);margin-top:4px;">${hecosEscapeHtml(acc.mail_address || 'No email set')}</div>`;
        list.appendChild(div);
    });
}

function mailAddNewAccount() {
    const newAcc = {
        id: (crypto.randomUUID ? crypto.randomUUID() : 'acc_' + Date.now()),
        name: 'New Account', mail_address: '', mail_app_password: '',
        smtp_host: '', smtp_port: 587, smtp_security: 'STARTTLS',
        imap_host: '', imap_port: 993, imap_security: 'SSL'
    };
    mailAccountsCache.push(newAcc);
    mailRenderAccountsList();
    mailEditAccount(newAcc.id);
}

function mailEditAccount(id) {
    const acc = mailAccountsCache.find(a => a.id === id);
    if (!acc) return;
    mailActiveEditId = id;
    const ed = document.getElementById('mail-account-editor');
    if (!ed) return;
    ed.style.display = 'block';
    document.getElementById('mail_edit_header').innerText = `Edit: ${acc.name || 'Account'}`;
    document.getElementById('mail_edit_account_id').value     = acc.id || '';
    document.getElementById('mail_edit_name').value           = acc.name || '';
    document.getElementById('mail_edit_email').value          = acc.mail_address || '';
    document.getElementById('mail_edit_password').value       = acc.mail_app_password || '';
    document.getElementById('mail_edit_smtp_host').value      = acc.smtp_host || '';
    document.getElementById('mail_edit_smtp_port').value      = acc.smtp_port || 587;
    document.getElementById('mail_edit_smtp_security').value  = acc.smtp_security || 'STARTTLS';
    document.getElementById('mail_edit_imap_host').value      = acc.imap_host || '';
    document.getElementById('mail_edit_imap_port').value      = acc.imap_port || 993;
    document.getElementById('mail_edit_imap_security').value  = acc.imap_security || 'SSL';
    mailRenderAccountsList();

    const fields = [
        'mail_edit_name', 'mail_edit_email', 'mail_edit_password',
        'mail_edit_smtp_host', 'mail_edit_smtp_port', 'mail_edit_smtp_security',
        'mail_edit_imap_host', 'mail_edit_imap_port', 'mail_edit_imap_security'
    ];
    fields.forEach(fid => {
        const el = document.getElementById(fid);
        if (el) el.oninput = mailSyncAccountFromForm;
    });
}

function mailSyncAccountFromForm() {
    const id = document.getElementById('mail_edit_account_id')?.value;
    if (!id) return;
    const acc = mailAccountsCache.find(a => a.id === id);
    if (!acc) return;
    acc.name              = document.getElementById('mail_edit_name')?.value || '';
    acc.mail_address      = document.getElementById('mail_edit_email')?.value || '';
    acc.mail_app_password = document.getElementById('mail_edit_password')?.value || '';
    acc.smtp_host         = document.getElementById('mail_edit_smtp_host')?.value || '';
    acc.smtp_port         = parseInt(document.getElementById('mail_edit_smtp_port')?.value) || 587;
    acc.smtp_security     = document.getElementById('mail_edit_smtp_security')?.value || 'STARTTLS';
    acc.imap_host         = document.getElementById('mail_edit_imap_host')?.value || '';
    acc.imap_port         = parseInt(document.getElementById('mail_edit_imap_port')?.value) || 993;
    acc.imap_security     = document.getElementById('mail_edit_imap_security')?.value || 'SSL';
    mailRenderAccountsList();
    document.getElementById('mail_edit_header').innerText = `Edit: ${acc.name || 'Account'}`;
}

async function mailSaveAccount(silent = false) {
    mailSyncAccountFromForm();
    try {
        const globalPayload = {
            accounts:             mailAccountsCache,
            sync_on_open:         document.getElementById('plugins.MAIL.sync_on_open')?.checked,
            auto_detect_provider: document.getElementById('plugins.MAIL.auto_detect_provider')?.checked,
            max_messages:         parseInt(document.getElementById('plugins.MAIL.max_messages')?.value) || 100
        };
        const res = await mailApiPut('/config', globalPayload);
        if (res.ok) {
            if (!silent) {
                const ind = document.getElementById('mail-account-save-indicator');
                if (ind) { ind.style.display = 'inline'; setTimeout(() => ind.style.display = 'none', 2000); }
            }
        } else if (!silent) {
            mailShowToast('Error saving: ' + res.error, 'error');
        }
    } catch (e) { if (!silent) mailShowToast('Network error: ' + e, 'error'); }
}

async function mailDeleteCurrentAccount() {
    if (!mailActiveEditId) return;
    mailShowConfirm('Delete this account? Local email cache will be orphaned.', 'Delete', async () => {
        mailAccountsCache = mailAccountsCache.filter(a => a.id !== mailActiveEditId);
        try {
            const res = await mailApiPut('/config', { accounts: mailAccountsCache });
            if (res.ok) {
                window.dispatchEvent(new CustomEvent('hecos.tooltip', { detail: 'Account deleted.' }));
                await mailLoadAccounts();
            }
        } catch (e) { mailShowToast('Error: ' + e, 'error'); }
    });
}

async function mailTestAccount() {
    await mailSaveAccount();
    const saved = MailApp.headers;
    MailApp.headers = { ...saved, 'X-Mail-Account': mailActiveEditId };
    const btn = document.querySelector('#mail-account-editor button[onclick="mailTestAccount()"]');
    if (!btn) return;
    const old = btn.innerHTML;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Testing...';
    btn.disabled = true;
    try {
        const res = await mailApiPost('/test-account');
        if (res.ok) mailShowToast('Test passed! Server connection successful.', 'success');
        else {
            let info = res.error || '';
            if (res.smtp && !res.smtp.ok) info += '\nSMTP: ' + res.smtp.message;
            if (res.imap && !res.imap.ok) info += '\nIMAP: ' + res.imap.message;
            mailShowToast('Test failed: ' + info, 'error');
        }
    } catch (e) { mailShowToast('Fatal error: ' + e.message, 'error'); }
    finally { btn.innerHTML = old; btn.disabled = false; MailApp.headers = saved; }
}

async function mailSwitchAccount(accountId) {
    if (!accountId) return;
    try {
        const res = await mailApiPut('/config', { active_account_id: accountId });
        if (res.ok) {
            MailApp.headers = { 'X-Mail-Account': accountId };
            document.getElementById('mail-list').innerHTML = '<div class="mail-spinner active" style="margin:20px auto"></div>';
            mailLoadFolder('INBOX');
        }
    } catch (e) { console.warn('Failed to switch account:', e); }
}

function mailTogglePasswordVisibility() {
    const pwdEl = document.getElementById('mail_edit_password');
    const icon  = document.getElementById('mail-pwd-eye-icon');
    if (!pwdEl) return;
    pwdEl.type = (pwdEl.type === 'password') ? 'text' : 'password';
    icon.className = (pwdEl.type === 'text') ? 'fas fa-eye-slash' : 'fas fa-eye';
}

async function mailToggleConfig() {
    const shell  = document.querySelector('.mail-shell');
    const config = document.getElementById('mail-config-panel');
    if (shell.style.display === 'none') {
        shell.style.display  = '';
        config.style.display = 'none';
        mailLoadFolder(MailApp.currentFolder);
    } else {
        shell.style.display  = 'none';
        config.style.display = 'block';
        await mailLoadAccounts();
        await mailSetupConfigSync();
    }
}
