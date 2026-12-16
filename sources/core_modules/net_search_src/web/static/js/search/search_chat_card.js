/**
 * search_chat_card.js
 * Injected into Hecos Chat UI to transform [[HSEARCH:<id>]] and [[HMEDIA:<id>]] tokens
 * into interactive, media-rich Net Search cards.
 * Styles live in `/netsearch_static/css/search_chat_card.css` and media rendering/players
 * live in `search_chat_card_media.js` (`window.HSearchChatMedia`).
 */
(function () {
  'use strict';

  const HSEARCH_REGEX = /\[\[HSEARCH:([a-zA-Z0-9_-]+)\]\]/g;
  const HMEDIA_REGEX = /\[\[HMEDIA:([a-zA-Z0-9_-]+)\]\]/g;
  const sessionCache = new Map();

  function _media() {
    return window.HSearchChatMedia;
  }

  function escapeHtml(str) {
    const m = _media();
    if (m) return m.escapeHtml(str);
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatDuration(ms) {
    if (!ms && ms !== 0) return '';
    if (ms < 1000) return `${ms}ms`;
    return `${(ms / 1000).toFixed(1)}s`;
  }

  function ensureCardStylesheet() {
    if (document.getElementById('hsearch-chat-card-styles') ||
        document.querySelector('link[href*="search_chat_card.css"]')) {
      return;
    }
    const link = document.createElement('link');
    link.id = 'hsearch-chat-card-styles';
    link.rel = 'stylesheet';
    link.href = '/netsearch_static/css/search_chat_card.css?t=20261211_split1';
    document.head.appendChild(link);
  }

  // ── Render Shell ─────────────────────────────────────────────────────────────
  function renderSearchCard(sessionId, isMediaMode) {
    const cardId = `hsearch-card-${sessionId}`;
    return `
      <div class="hsearch-chat-card" id="${cardId}" data-session-id="${sessionId}" data-media-priority="${isMediaMode ? '1' : '0'}">
        <div class="hsearch-card-header">
          <div class="hsearch-card-title">
            <span class="hsearch-icon"><i class="fas fa-satellite-dish"></i></span>
            <span class="hsearch-title-text" id="${cardId}-title">Net Search</span>
            <span class="hsearch-badge-live" id="${cardId}-badge">Searching...</span>
          </div>
          <div class="hsearch-card-actions">
            <button class="hsearch-btn-toggle" onclick="window.toggleHSearchSources('${sessionId}')" title="Toggle sources">
              <i class="fas fa-list-ul"></i> <span id="${cardId}-toggle-lbl">Sources</span>
              <i class="fas fa-chevron-down" id="${cardId}-icon"></i>
            </button>
            <a href="/search?session=${sessionId}" target="_blank" class="hsearch-btn-open" title="Open in Net Search console">
              <i class="fas fa-external-link-alt"></i> Console
            </a>
          </div>
        </div>

        <div class="hsearch-media-section" id="${cardId}-media" style="display:none;"></div>

        <div class="hsearch-card-content" id="${cardId}-content" style="display:none;">
          <div class="hsearch-loading"><i class="fas fa-spinner fa-spin"></i> Loading source details...</div>
        </div>

        <div class="hsearch-card-footer" id="${cardId}-footer" style="display:none;">
          <div class="hsearch-footer-meta" id="${cardId}-footer-meta"></div>
          <button class="hsearch-btn-copy" onclick="window.copyHSearchReport('${sessionId}')" title="Copy report to clipboard">
            <i class="fas fa-copy"></i> Copy report
          </button>
        </div>
      </div>
    `;
  }

  // ── Session Data Fetcher ─────────────────────────────────────────────────────
  async function fetchSession(sessionId) {
    if (sessionCache.has(sessionId)) {
      return sessionCache.get(sessionId);
    }
    try {
      const res = await fetch(`/api/hsearch/sessions/${sessionId}`);
      const data = await res.json();
      if (data.ok && data.session) {
        sessionCache.set(sessionId, data.session);
        return data.session;
      }
    } catch (e) {
      console.warn(`[NetSearchChatCard] Failed to fetch session ${sessionId}:`, e);
    }
    return null;
  }

  // ── Populate Card with Session Data ──────────────────────────────────────────
  async function populateCard(sessionId) {
    const card = document.getElementById(`hsearch-card-${sessionId}`);
    if (!card || card.dataset.populated === 'true') return;

    const s = await fetchSession(sessionId);
    if (!s) {
      const badge = document.getElementById(`hsearch-card-${sessionId}-badge`);
      if (badge) badge.innerText = 'Sessione terminata';
      return;
    }

    card.dataset.populated = 'true';

    const titleEl = document.getElementById(`hsearch-card-${sessionId}-title`);
    const badgeEl = document.getElementById(`hsearch-card-${sessionId}-badge`);
    if (titleEl && s.query) {
      titleEl.innerText = s.query.length > 34 ? s.query.slice(0, 32) + '...' : s.query;
      titleEl.title = `Query: ${s.query}`;
    }
    if (badgeEl) {
      badgeEl.innerText = `${s.total_results} sources (${formatDuration(s.duration_ms)})`;
    }

    const mediaEl = document.getElementById(`hsearch-card-${sessionId}-media`);
    const mediaMod = _media();
    if (mediaEl && mediaMod && typeof mediaMod.buildMediaHtml === 'function') {
      const mediaHtml = mediaMod.buildMediaHtml(s, `hsearch-card-${sessionId}`);
      if (mediaHtml) {
        mediaEl.innerHTML = mediaHtml;
        mediaEl.style.display = 'block';
      }
    }

    const contentEl = document.getElementById(`hsearch-card-${sessionId}-content`);
    if (contentEl) {
      if (s.results && s.results.length > 0) {
        contentEl.innerHTML = s.results.map((r, i) => `
          <div class="hsearch-item-row">
            <span class="hsearch-num">[${i + 1}]</span>
            <div class="hsearch-item-text">
              <a href="${escapeHtml(r.url)}" target="_blank" class="hsearch-link">${escapeHtml(r.title || r.url)}</a>
              ${r.snippet ? `<div class="hsearch-snippet">${escapeHtml(r.snippet)}</div>` : ''}
              <div class="hsearch-sub">
                <span class="hsearch-eng">${escapeHtml(r.engine || 'web')}</span>
                <span class="hsearch-net">${r.network === 'tor' || (r.url && r.url.includes('.onion')) ? '🧅 Tor' : '🌐 Clear'}</span>
                <button type="button" class="hsearch-tor-btn" onclick="window.openHSearchWithTor && window.openHSearchWithTor('${escapeHtml(r.url)}')" title="Open with Tor" style="background:rgba(168,85,247,0.12); border:1px solid rgba(168,85,247,0.35); color:#c084fc; border-radius:4px; padding:1px 6px; font-size:10px; cursor:pointer; display:inline-flex; align-items:center; gap:4px;"><i class="fas fa-user-secret"></i> Open with Tor</button>
                <span class="hsearch-url">${escapeHtml(r.url)}</span>
              </div>
            </div>
          </div>
        `).join('');
      } else {
        contentEl.innerHTML = '<div style="padding:10px; font-size:12px; color:var(--muted);">No links saved for this session.</div>';
      }
    }

    const footerEl = document.getElementById(`hsearch-card-${sessionId}-footer`);
    const metaEl = document.getElementById(`hsearch-card-${sessionId}-footer-meta`);
    if (footerEl && metaEl) {
      const engines = [...new Set((s.results || []).map(r => r.engine).filter(Boolean))].slice(0, 4).join(', ');
      metaEl.innerText = engines ? `Engines: ${engines}` : '';
      footerEl.style.display = 'flex';
    }
  }

  // ── Global Window Interactivity Handlers ─────────────────────────────────────
  window.openHSearchWithTor = async function (url) {
    if (!url) return;
    let action = window.currentTorAction || '';
    if (!action) {
      try {
        const cfgRes = await fetch('/api/hsearch/config').then(r => r.json());
        action = (cfgRes && cfgRes.config && cfgRes.config.tor && cfgRes.config.tor.onion_action) || 'hecos_viewer';
      } catch (_) {
        action = 'hecos_viewer';
      }
    }
    if (action === 'tor_browser') {
      try {
        const res = await fetch('/api/hsearch/open_tor_browser', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url })
        }).then(r => r.json());
        if (!res.ok && typeof window.showToast === 'function') {
          window.showToast('Tor Browser error: ' + (res.error || res.message || 'Not found'), 4000, 'error');
        }
      } catch (e) {
        if (typeof window.showToast === 'function') window.showToast('Tor Browser launch error: ' + e.message, 4000, 'error');
      }
      return;
    }
    window.open(`/search/viewer?url=${encodeURIComponent(url)}`, '_blank', 'noopener');
  };

  window.toggleHSearchSources = function (sessionId) {
    const content = document.getElementById(`hsearch-card-${sessionId}-content`);
    const icon = document.getElementById(`hsearch-card-${sessionId}-icon`);
    const toggleLbl = document.getElementById(`hsearch-card-${sessionId}-toggle-lbl`);
    if (!content) return;

    if (content.style.display === 'none') {
      content.style.display = 'block';
      if (icon) icon.className = 'fas fa-chevron-up';
      if (toggleLbl) toggleLbl.innerText = 'Close';
      populateCard(sessionId);
    } else {
      content.style.display = 'none';
      if (icon) icon.className = 'fas fa-chevron-down';
      if (toggleLbl) toggleLbl.innerText = 'Sources';
    }
  };

  window.openHSearchLightbox = function (url) {
    const mediaMod = _media();
    if (mediaMod && typeof mediaMod.openHSearchLightbox === 'function') {
      mediaMod.openHSearchLightbox(url);
    }
  };

  window.playHSearchVideo = function (sessionId, idx) {
    const s = sessionCache.get(sessionId);
    const mediaMod = _media();
    if (mediaMod && typeof mediaMod.playHSearchVideo === 'function') {
      mediaMod.playHSearchVideo(s, idx);
    }
  };

  window.copyHSearchReport = function (sessionId) {
    const s = sessionCache.get(sessionId);
    if (!s) return;
    let md = `### 🔍 Net Search Results: "${s.query}"\n`;
    (s.results || []).forEach((r, i) => {
      md += `\n[${i + 1}] **${r.title}**\n- Link: ${r.url}\n- Engine: ${r.engine} (${r.network})\n`;
      if (r.snippet) md += `> ${r.snippet}\n`;
    });
    navigator.clipboard.writeText(md).then(() => {
      const btn = document.querySelector(`#hsearch-card-${sessionId} .hsearch-btn-copy`);
      if (btn) {
        const orig = btn.innerHTML;
        btn.innerHTML = '<i class="fas fa-check"></i> Copied!';
        setTimeout(() => { btn.innerHTML = orig; }, 2000);
      }
    });
  };

  // ── Process Chat Messages ───────────────────────────────────────────────────
  function processChatMessages() {
    const bubbles = document.querySelectorAll('.message-content, .msg-text, .bubble-content, .assistant-message, .chat-message');
    bubbles.forEach(bubble => {
      let content = bubble.innerHTML;
      let changed = false;

      if (content.includes('[[HSEARCH:')) {
        content = content.replace(HSEARCH_REGEX, (match, sid) => {
          setTimeout(() => populateCard(sid), 50);
          return renderSearchCard(sid, false);
        });
        changed = true;
      }

      if (content.includes('[[HMEDIA:')) {
        content = content.replace(HMEDIA_REGEX, (match, sid) => {
          if (content.includes(`data-session-id="${sid}"`)) {
            return '';
          }
          setTimeout(() => populateCard(sid), 50);
          return renderSearchCard(sid, true);
        });
        changed = true;
      }

      if (changed) {
        bubble.innerHTML = content;
      }
    });
  }

  ensureCardStylesheet();
  document.addEventListener('DOMContentLoaded', processChatMessages);
  const observer = new MutationObserver(processChatMessages);
  observer.observe(document.body, { childList: true, subtree: true });
})();
