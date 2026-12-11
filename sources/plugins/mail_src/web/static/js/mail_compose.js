/**
 * HECOS Mail Module — Compose, Templates, Reply/Forward, Send & Contacts Picker
 * Served at: /ext/mail/static/js/mail_compose.js
 */

// ── Compose / Reply / Forward ─────────────────────────────────────────────────

function mailCompose() {
    document.getElementById('mail-compose-title').innerText = 'New Message';
    ['mail-compose-to', 'mail-compose-cc', 'mail-compose-subject', 'mail-compose-body', 'mail-compose-in-reply-to', 'mail-compose-template']
        .forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    _mailResetTemplateBands();
    document.getElementById('mail-compose-modal').classList.add('active');
    setTimeout(() => document.getElementById('mail-compose-to')?.focus(), 100);
    _mailLoadTemplates();
    _mailLoadContactsData();
}

function _mailResetTemplateBands() {
    const hdr   = document.getElementById('mail-compose-header-preview');
    const ftr   = document.getElementById('mail-compose-footer-preview');
    const hdrIf = document.getElementById('mail-compose-header-iframe');
    const ftrIf = document.getElementById('mail-compose-footer-iframe');

    if (hdr) { hdr.textContent = 'No template selected'; hdr.classList.add('empty'); hdr.style.display = ''; }
    if (hdrIf) { hdrIf.srcdoc = ''; hdrIf.style.display = 'none'; }

    if (ftr) { ftr.textContent = 'No template selected'; ftr.classList.add('empty'); ftr.style.display = ''; }
    if (ftrIf) { ftrIf.srcdoc = ''; ftrIf.style.display = 'none'; }
}

let _mailTemplatesCache = [];
async function _mailLoadTemplates() {
    try {
        const res = await fetch('/api/templates/?channel=email').then(r => r.json());
        const templatesList = Array.isArray(res) ? res : (res.templates || []);
        if (templatesList.length >= 0) {
            _mailTemplatesCache = templatesList;
            const select = document.getElementById('mail-compose-template');
            if (select) {
                select.innerHTML = '<option value="">-- No Template --</option>';
                templatesList.forEach(t => {
                    const opt = document.createElement('option');
                    opt.value = t.id;
                    opt.textContent = t.name;
                    select.appendChild(opt);
                });
            }
        }
    } catch (e) { console.warn('Could not load templates', e); }
}

function _mailBindEditableIframe(iframeEl, docHtml, onReadyDoc = null) {
    if (!iframeEl) return;
    iframeEl.style.display = 'block';
    iframeEl.onload = () => {
        const iDoc = iframeEl.contentDocument;
        if (!iDoc) return;
        iDoc.body.setAttribute('contenteditable', 'true');
        iDoc.addEventListener('dblclick', function(e) {
            if (e.target.tagName === 'IMG') {
                mailShowPrompt('Enter new image URL:', e.target.src, 'Update', (newUrl) => {
                    if (newUrl) e.target.src = newUrl;
                });
            }
        });
        if (typeof onReadyDoc === 'function') onReadyDoc(iDoc);
    };
    iframeEl.srcdoc = docHtml;
}

function _mailApplyBandSlot(previewEl, iframeEl, content, styles, emptyLabel, allowHtml = true) {
    const isHtml = tag => tag && (tag.includes('<') || tag.includes('&'));
    if (allowHtml && content.trim() && isHtml(content)) {
        const doc = (styles ? styles + '\n' : '') + content;
        if (previewEl) previewEl.style.display = 'none';
        _mailBindEditableIframe(iframeEl, doc);
    } else if (content.trim()) {
        if (iframeEl) iframeEl.style.display = 'none';
        if (previewEl) {
            previewEl.style.display = '';
            previewEl.textContent = content.trim();
            previewEl.classList.remove('empty');
        }
    } else {
        if (iframeEl) iframeEl.style.display = 'none';
        if (previewEl) {
            previewEl.style.display = '';
            previewEl.textContent = emptyLabel;
            previewEl.classList.add('empty');
        }
    }
}

function mailApplyTemplate(templateId) {
    if (!templateId) {
        _mailResetTemplateBands();
        return;
    }
    const tpl = _mailTemplatesCache.find(t => t.id === templateId);
    if (!tpl) return;

    const hdr   = document.getElementById('mail-compose-header-preview');
    const ftr   = document.getElementById('mail-compose-footer-preview');
    const hdrIf = document.getElementById('mail-compose-header-iframe');
    const ftrIf = document.getElementById('mail-compose-footer-iframe');
    const bdyTa = document.getElementById('mail-compose-body');
    const bdyIf = document.getElementById('mail-compose-body-iframe');

    const styleMatch = (tpl.body_html || '').match(/<style[^>]*>[\s\S]*?<\/style>/gi);
    let styles = styleMatch ? styleMatch.join('\n') : '';
    if (tpl.body_text) styles += '\n<style>' + tpl.body_text + '</style>';

    if (tpl.channel === 'email') {
        _mailApplyBandSlot(hdr, hdrIf, tpl.header || '', styles, '(no header in this template)');

        if (tpl.body_html) {
            const subjInput = document.getElementById('mail-compose-subject');
            const currentSubj = subjInput ? subjInput.value.trim() : '';
            let doc = (styles ? styles + '\n' : '') + tpl.body_html;
            doc = doc.replace(/\{\{\s*subject\s*\}\}/g, currentSubj || '{{ subject }}');
            if (bdyTa) bdyTa.style.display = 'none';
            _mailBindEditableIframe(bdyIf, doc, (iDoc) => {
                if (!subjInput) return;
                if (subjInput._mailSubjListener) {
                    subjInput.removeEventListener('input', subjInput._mailSubjListener);
                }
                subjInput._mailSubjListener = function() {
                    const val = this.value.trim() || '{{ subject }}';
                    const docNow = bdyIf.contentDocument;
                    if (!docNow) return;
                    docNow.querySelectorAll('[data-var-subject]').forEach(el => { el.textContent = val; });
                };
                iDoc.querySelectorAll('span, div').forEach(el => {
                    if (el.children.length === 0 && el.textContent === (currentSubj || '{{ subject }}')) {
                        el.setAttribute('data-var-subject', '1');
                    }
                });
                subjInput.addEventListener('input', subjInput._mailSubjListener);
            });
        } else {
            if (bdyIf) bdyIf.style.display = 'none';
            if (bdyTa) bdyTa.style.display = 'block';
        }

        _mailApplyBandSlot(ftr, ftrIf, tpl.footer || '', styles, '(no footer in this template)');
    } else {
        if (bdyIf) bdyIf.style.display = 'none';
        if (bdyTa) bdyTa.style.display = 'block';
        _mailApplyBandSlot(hdr, hdrIf, tpl.header || '', '', '(no header in this template)', false);
        _mailApplyBandSlot(ftr, ftrIf, tpl.footer || '', '', '(no footer in this template)', false);
    }

    if (tpl.subject) {
        const subj = document.getElementById('mail-compose-subject');
        const isPlaceholder = /^\{\{\s*\w+\s*\}\}$/.test((tpl.subject || '').trim());
        if (subj && !subj.value && !isPlaceholder) subj.value = tpl.subject;
    }
}

function mailCloseComposeModal() {
    document.getElementById('mail-compose-modal').classList.remove('active');
}

async function mailReplyActive() {
    if (!MailApp.selectedId) return;
    try { const res = await mailApiGet(`/messages/${MailApp.selectedId}`); if (res.ok) _openReplyModal(res.message, false); } catch (e) {}
}

async function mailReplyAllActive() {
    if (!MailApp.selectedId) return;
    try { const res = await mailApiGet(`/messages/${MailApp.selectedId}`); if (res.ok) _openReplyModal(res.message, true); } catch (e) {}
}

function _openReplyModal(m, replyAll) {
    document.getElementById('mail-compose-title').innerText = replyAll ? 'Reply All' : 'Reply';
    document.getElementById('mail-compose-to').value = m.from_addr;
    document.getElementById('mail-compose-cc').value = replyAll ? m.to_addrs : '';
    document.getElementById('mail-compose-in-reply-to').value = m.id;
    let subj = m.subject || '';
    if (!subj.toLowerCase().startsWith('re:')) subj = 'Re: ' + subj;
    document.getElementById('mail-compose-subject').value = subj;
    const quote = `\n\n\n--- On ${new Date(m.date).toLocaleString()}, ${m.from_addr} wrote ---\n> ${(m.body_text || '').replace(/\n/g, '\n> ')}`;
    document.getElementById('mail-compose-body').value = quote;
    document.getElementById('mail-compose-modal').classList.add('active');
    setTimeout(() => document.getElementById('mail-compose-body')?.focus(), 100);
    _mailLoadTemplates();
}

async function mailForwardActive() {
    if (!MailApp.selectedId) return;
    try {
        const res = await mailApiGet(`/messages/${MailApp.selectedId}`);
        if (!res.ok) return;
        const m = res.message;
        document.getElementById('mail-compose-title').innerText = 'Forward';
        document.getElementById('mail-compose-to').value = '';
        document.getElementById('mail-compose-cc').value = '';
        document.getElementById('mail-compose-in-reply-to').value = m.id;
        let subj = m.subject || '';
        if (!subj.toLowerCase().startsWith('fwd:')) subj = 'Fwd: ' + subj;
        document.getElementById('mail-compose-subject').value = subj;
        document.getElementById('mail-compose-body').value = `\n\n\n--- Forwarded Message ---\nFrom: ${m.from_addr}\nDate: ${m.date}\nSubject: ${m.subject}\n\n${m.body_text || ''}`;
        document.getElementById('mail-compose-modal').classList.add('active');
        setTimeout(() => document.getElementById('mail-compose-to')?.focus(), 100);
        _mailLoadTemplates();
    } catch (e) {}
}

function _assembleHtmlEmailBody(subj, body, bodyIsIframe, bdyIf) {
    const hdrIf = document.getElementById('mail-compose-header-iframe');
    const ftrIf = document.getElementById('mail-compose-footer-iframe');
    const editedHeader = hdrIf && hdrIf.contentDocument && hdrIf.style.display !== 'none'
        ? hdrIf.contentDocument.body.innerHTML : '';
    let editedBody = bodyIsIframe
        ? bdyIf.contentDocument.body.innerHTML : body.replace(/\n/g, '<br>');
    editedBody = editedBody.replace(/\{\{\s*subject\s*\}\}/g, subj);
    const editedFooter = ftrIf && ftrIf.contentDocument && ftrIf.style.display !== 'none'
        ? ftrIf.contentDocument.body.innerHTML : '';

    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  body { margin:0; padding:0; background-color:#0d1117; font-family:'Inter','Helvetica Neue',Helvetica,Arial,sans-serif; }
  table { border-collapse:collapse; }
  @media screen and (max-width:600px) { .mobile-padding { padding:16px !important; } }
</style>
</head>
<body style="margin:0;padding:0;background-color:#0d1117;">
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#0d1117;">
  <tr><td align="center" style="padding:24px 16px;">
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:680px;width:100%;background-color:#161b22;border-radius:16px;overflow:hidden;">
      <tr><td>
        ${editedHeader}
        ${editedBody}
        ${editedFooter}
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
}

async function mailSend() {
    const to         = document.getElementById('mail-compose-to').value.trim();
    const cc         = document.getElementById('mail-compose-cc').value.trim();
    const subj       = document.getElementById('mail-compose-subject').value.trim();
    const replyId    = document.getElementById('mail-compose-in-reply-to').value;
    const title      = document.getElementById('mail-compose-title').innerText;
    const templateId = document.getElementById('mail-compose-template')?.value;

    const bdyIf = document.getElementById('mail-compose-body-iframe');
    const bdyTa = document.getElementById('mail-compose-body');
    const bodyIsIframe = bdyIf && bdyIf.style.display !== 'none' && bdyIf.contentDocument;
    const body = bodyIsIframe ? '' : (bdyTa ? bdyTa.value.trim() : '');

    if (!to) { mailShowToast('Please insert a recipient (To:)', 'warning'); return; }

    const btn = document.getElementById('mail-send-btn');
    const old = btn.innerHTML;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Sending...';
    btn.disabled = true;

    try {
        let res;
        const payload = { to, cc, subject: subj, body, is_html: false };

        if (templateId) {
            const tpl = _mailTemplatesCache.find(t => t.id === templateId);
            if (tpl && tpl.channel === 'email') {
                payload.body = _assembleHtmlEmailBody(subj, body, bodyIsIframe, bdyIf);
                payload.is_html = true;
            } else {
                payload.template_id = templateId;
                payload.template_vars = { body, message: body };
            }
        }

        if (replyId && title.includes('Reply')) {
            payload.reply_all = !!cc;
            res = await mailApiPost(`/reply/${replyId}`, payload);
        } else if (replyId && (title.includes('Fwd') || title.includes('Forward'))) {
            payload.body = payload.body.split('--- Forwarded')[0];
            res = await mailApiPost(`/forward/${replyId}`, payload);
        } else {
            res = await mailApiPost('/send', payload);
        }

        if (res.ok) {
            window.dispatchEvent(new CustomEvent('hecos.tooltip', { detail: 'Message sent!' }));
            mailCloseComposeModal();
            if (MailApp.currentFolder === 'SENT') mailLoadFolder('SENT');
        } else {
            throw new Error(res.error);
        }
    } catch (e) {
        mailShowToast('Error sending email: ' + e.message, 'error');
    } finally {
        btn.innerHTML = old;
        btn.disabled = false;
    }
}

async function mailSaveDraft() {
    const data = {
        to:      document.getElementById('mail-compose-to').value,
        cc:      document.getElementById('mail-compose-cc').value,
        subject: document.getElementById('mail-compose-subject').value,
        body:    document.getElementById('mail-compose-body').value
    };
    try {
        const res = await mailApiPost('/drafts', data);
        if (res.ok) {
            window.dispatchEvent(new CustomEvent('hecos.tooltip', { detail: 'Draft saved.' }));
            mailCloseComposeModal();
            if (MailApp.currentFolder === 'DRAFTS') mailLoadFolder('DRAFTS');
        }
    } catch (e) { console.error('Draft error', e); }
}

// ── Contacts Autocomplete & Group Picker ──────────────────────────────────────

let _mailContactsData = [];
let _mailContactsTags = [];

async function _mailLoadContactsData() {
    try {
        const res = await fetch('/api/contacts/emails').then(r => r.json());
        if (res.ok) _mailContactsData = res.emails || [];
        const resTags = await fetch('/api/contacts/tags').then(r => r.json());
        if (resTags.ok) _mailContactsTags = resTags.tags || [];

        const select = document.getElementById('mail-group-picker');
        if (select) {
            select.innerHTML = '<option value="" style="background-color:var(--bg2,#1e1e1e); color:var(--text,#fff);">-- Select a tag/group --</option>';
            _mailContactsTags.forEach(t => {
                const opt = document.createElement('option');
                opt.value = t;
                opt.textContent = t;
                opt.style.cssText = 'background-color:var(--bg2,#1e1e1e); color:var(--text,#fff);';
                select.appendChild(opt);
            });
        }
    } catch (e) { console.warn('Could not load contacts data', e); }
}

function _mailContactsAutocomplete(query) {
    const dropdown = document.getElementById('mail-contacts-dropdown');
    if (!dropdown) return;

    const terms = query.split(',');
    const currentTerm = terms[terms.length - 1].trim().toLowerCase();

    if (currentTerm.length < 2) {
        dropdown.style.display = 'none';
        return;
    }

    const matches = _mailContactsData.filter(c =>
        (c.display_name || '').toLowerCase().includes(currentTerm) ||
        (c.email || '').toLowerCase().includes(currentTerm)
    ).slice(0, 8);

    if (matches.length === 0) {
        dropdown.style.display = 'none';
        return;
    }

    dropdown.innerHTML = '';
    matches.forEach(c => {
        const li = document.createElement('li');
        li.style.cssText = 'padding:8px 12px; cursor:pointer; display:flex; flex-direction:column; border-bottom:1px solid var(--border,#333);';
        li.innerHTML = `
            <span style="font-weight:bold; font-size:0.9rem;">${hecosEscapeHtml(c.display_name)}</span>
            <span style="font-size:0.8rem; opacity:0.7;">${hecosEscapeHtml(c.email)}</span>
        `;
        li.onmouseenter = () => li.style.background = 'var(--bg3,#2a2a2a)';
        li.onmouseleave = () => li.style.background = 'transparent';
        li.onclick = () => {
            terms[terms.length - 1] = ' ' + (c.display_name ? `"${c.display_name}" <${c.email}>` : c.email);
            const input = document.getElementById('mail-compose-to');
            input.value = terms.join(',').trim() + ', ';
            dropdown.style.display = 'none';
            input.focus();
        };
        dropdown.appendChild(li);
    });
    dropdown.style.display = 'block';
}

function _mailToggleGroupPicker() {
    const row = document.getElementById('mail-group-picker-row');
    if (row) row.style.display = row.style.display === 'none' ? 'flex' : 'none';
}

function _mailApplyGroup(tag) {
    const countEl = document.getElementById('mail-group-count');
    if (!tag) {
        if (countEl) countEl.textContent = '';
        return;
    }

    const matches = _mailContactsData.filter(c => {
        const tags = (c.tags || '').split(',').map(t => t.trim().toLowerCase());
        return tags.includes(tag.toLowerCase());
    });

    if (countEl) {
        countEl.textContent = matches.length > 0 ? `(${matches.length} recipients)` : '(0 recipients)';
    }

    if (matches.length > 0) {
        const input = document.getElementById('mail-compose-to');
        let current = input.value.trim();
        if (current && !current.endsWith(',')) current += ', ';

        const emails = matches.map(c => c.display_name ? `"${c.display_name}" <${c.email}>` : c.email).join(', ');
        input.value = current + emails + ', ';
    }
}

document.addEventListener('click', (e) => {
    const dropdown = document.getElementById('mail-contacts-dropdown');
    if (dropdown && !e.target.closest('#mail-compose-to') && !e.target.closest('#mail-contacts-dropdown')) {
        dropdown.style.display = 'none';
    }
});
