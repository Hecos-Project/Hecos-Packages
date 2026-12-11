/**
 * HECOS Mail Module — Core State, API Client, Modals & Focus Mode
 * Served at: /ext/mail/static/js/mail_core.js
 */

// ── State ─────────────────────────────────────────────────────────────────────

window.MailApp = {
    currentFolder: 'INBOX',
    currentFilter: 'all',
    searchQuery: '',
    messages: [],
    selectedId: null,
    isComposeOpen: false,
    focusMode: 0,  // 0=normal, 1=compact, 2=fullscreen
    headers: {}    // injected per-request (e.g. X-Mail-Account)
};

// ── API Helpers ───────────────────────────────────────────────────────────────

function mailGetHeaders() {
    return Object.assign({'Content-Type': 'application/json'}, MailApp.headers || {});
}
function mailApiGet(endpoint) {
    return fetch('/api/mail' + endpoint, { headers: mailGetHeaders() }).then(r => r.json());
}
function mailApiPost(endpoint, data = {}) {
    return fetch('/api/mail' + endpoint, {
        method: 'POST', body: JSON.stringify(data), headers: mailGetHeaders()
    }).then(r => r.json());
}
function mailApiPut(endpoint, data = {}) {
    return fetch('/api/mail' + endpoint, {
        method: 'PUT', body: JSON.stringify(data), headers: mailGetHeaders()
    }).then(r => r.json());
}
function mailApiDelete(endpoint) {
    return fetch('/api/mail' + endpoint, {
        method: 'DELETE', headers: mailGetHeaders()
    }).then(r => r.json());
}

// ── Utility ───────────────────────────────────────────────────────────────────

function hecosEscapeHtml(text) {
    if (!text) return '';
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

// ── Modals ────────────────────────────────────────────────────────────────────

function mailShowToast(msg, type = 'info') {
    let overlay = document.getElementById('mail-hecos-toast-modal');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'mail-hecos-toast-modal';
        overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.8);z-index:99999;display:flex;align-items:center;justify-content:center;opacity:0;transition:opacity 0.2s;';
        overlay.innerHTML = `
            <div style="background:var(--bg2,#1e1e1e);border:1px solid var(--border-color,#333);border-radius:12px;padding:24px;max-width:400px;text-align:center;box-shadow:0 10px 30px rgba(0,0,0,0.5);transform:translateY(20px);transition:transform 0.3s cubic-bezier(0.175,0.885,0.32,1.275);">
                <h2 style="margin-top:0;font-size:1.4em;color:var(--text);"><i id="mail-toast-icon" class="fas fa-info-circle" style="margin-right:8px;"></i><span id="mail-toast-title-text">Notice</span></h2>
                <p id="mail-toast-msg" style="margin:20px 0;color:var(--text);font-size:1.05em;"></p>
                <div style="display:flex;justify-content:center;margin-top:24px;">
                    <button type="button" class="btn btn-secondary" onclick="this.closest('div[id]').style.opacity='0';setTimeout(()=>this.closest('div[id]').style.display='none',200)">OK</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
    }
    document.getElementById('mail-toast-msg').innerHTML = msg;
    const title = document.getElementById('mail-toast-title-text');
    const icon  = document.getElementById('mail-toast-icon');
    if (type === 'error')        { title.textContent = 'Error';   icon.className = 'fas fa-exclamation-triangle'; icon.style.color = '#ff4a4a'; }
    else if (type === 'success') { title.textContent = 'Success'; icon.className = 'fas fa-check-circle';         icon.style.color = '#10b981'; }
    else                         { title.textContent = 'Notice';  icon.className = 'fas fa-info-circle';          icon.style.color = 'var(--accent,#3b82f6)'; }
    overlay.style.display = 'flex';
    setTimeout(() => { overlay.style.opacity = '1'; overlay.querySelector('div').style.transform = 'translateY(0)'; }, 10);
}

function mailShowConfirm(msg, btnText, onConfirm) {
    let overlay = document.getElementById('mail-hecos-confirm-modal');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'mail-hecos-confirm-modal';
        overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.8);z-index:99999;display:flex;align-items:center;justify-content:center;opacity:0;transition:opacity 0.2s;';
        overlay.innerHTML = `
            <div style="background:var(--bg2,#1e1e1e);border:1px solid var(--border-color,#333);border-radius:12px;padding:24px;max-width:400px;text-align:center;box-shadow:0 10px 30px rgba(0,0,0,0.5);transform:translateY(20px);transition:transform 0.3s;">
                <h2 style="margin-top:0;font-size:1.4em;color:var(--text);"><i class="fas fa-exclamation-triangle" style="color:#ff4a4a;margin-right:8px;"></i>Confirm</h2>
                <p id="mail-confirm-msg" style="margin:20px 0;color:var(--text);font-size:1.05em;"></p>
                <div style="display:flex;justify-content:center;gap:15px;margin-top:24px;">
                    <button type="button" class="btn btn-secondary" onclick="this.closest('div[id]').style.opacity='0';setTimeout(()=>this.closest('div[id]').style.display='none',200)">Cancel</button>
                    <button type="button" class="btn btn-danger" style="background:#ff4a4a;color:white;border:none;" id="mail-confirm-btn">Confirm</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
    }
    document.getElementById('mail-confirm-msg').innerHTML = msg;
    const obtn = document.getElementById('mail-confirm-btn');
    obtn.textContent = btnText || 'Confirm';
    obtn.onclick = () => {
        if (onConfirm) onConfirm();
        overlay.style.opacity = '0';
        setTimeout(() => overlay.style.display = 'none', 200);
    };
    overlay.style.display = 'flex';
    setTimeout(() => { overlay.style.opacity = '1'; overlay.querySelector('div').style.transform = 'translateY(0)'; }, 10);
}

// ── Focus Mode ────────────────────────────────────────────────────────────────

function mailCycleFocusMode() {
    MailApp.focusMode = (MailApp.focusMode + 1) % 3;
    mailApplyFocusMode();
}

function mailApplyFocusMode() {
    const shell = document.querySelector('.mail-shell');
    const btn   = document.getElementById('mail-focus-btn');
    const icon  = document.getElementById('mail-focus-icon');
    const label = document.getElementById('mail-focus-label');
    if (!shell || !btn) return;
    shell.classList.remove('focus-compact');
    document.getElementById('mail-fullscreen-overlay')?.classList.remove('active');
    btn.classList.remove('compact', 'fullscreen');
    if (MailApp.focusMode === 0) {
        icon.className = 'fas fa-compress-alt'; label.textContent = 'Focus'; btn.title = 'Switch to Compact mode';
    } else if (MailApp.focusMode === 1) {
        shell.classList.add('focus-compact'); btn.classList.add('compact');
        icon.className = 'fas fa-columns'; label.textContent = 'Compact'; btn.title = 'Switch to Fullscreen mode';
    } else {
        document.getElementById('mail-fs-subject').innerHTML = document.getElementById('mail-preview-subject')?.innerHTML || '';
        document.getElementById('mail-fs-meta').innerHTML    = document.getElementById('mail-preview-meta')?.innerHTML || '';
        document.getElementById('mail-fs-body').innerHTML    = document.getElementById('mail-preview-body')?.innerHTML || '';
        const srcActions = document.querySelector('#mail-preview-header .mail-preview-actions');
        const dstActions = document.getElementById('mail-fs-actions');
        if (srcActions && dstActions) dstActions.innerHTML = srcActions.innerHTML;
        document.getElementById('mail-fullscreen-overlay').classList.add('active');
        btn.classList.add('fullscreen'); icon.className = 'fas fa-expand'; label.textContent = 'Fullscreen'; btn.title = 'Back to Normal mode';
    }
}

function mailExitFullscreen() { MailApp.focusMode = 0; mailApplyFocusMode(); }

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && MailApp.focusMode === 2) mailExitFullscreen();
});
