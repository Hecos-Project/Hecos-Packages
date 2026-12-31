/**
 * crawler_ui.js
 * UI controller for Hecos Net Search "Deep Crawl" mode.
 * Connects to /api/hsearch/crawler/stream (SSE) and bridges discovered IPs/domains
 * directly into CyberMapBus (3D Globe / 2D Tactical Map).
 */
window.CrawlerUI = (function () {
  'use strict';

  let activeSource = null;
  let activeJobId = null;
  let isRunning = false;
  let currentSubfilter = 'all';
  let currentQuery = '';
  let hits = [];
  let capabilities = { tor_online: false, local_db: { available: false, domain_count: 0 } };

  const enabledSources = new Set(['crtsh', 'commoncrawl', 'urlscan', 'local_db', 'tor']);
  const options = {
    exact: false,
    include_junk: false,
    follow_external: true,
  };

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function highlightTerms(text, terms) {
    let html = escapeHtml(text || '');
    (terms || []).forEach(t => {
      const clean = String(t || '').trim();
      if (!clean || clean.length < 2) return;
      try {
        const re = new RegExp(`(${clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
        html = html.replace(re, '<mark>$1</mark>');
      } catch (_e) {}
    });
    return html;
  }

  function fetchCapabilities() {
    fetch('/api/hsearch/crawler/capabilities')
      .then(r => r.json())
      .then(data => {
        if (!data || !data.ok) return;
        capabilities = data;
        const torEl = document.getElementById('crw-stat-tor');
        if (torEl) {
          torEl.textContent = data.tor_online ? 'Tor: ONLINE' : 'Tor: offline';
          torEl.style.color = data.tor_online ? '#4ade80' : '#94a3b8';
        }
        const dbEl = document.getElementById('crw-localdb-count');
        if (dbEl && data.local_db && data.local_db.domain_count > 0) {
          dbEl.textContent = `(${data.local_db.domain_count.toLocaleString()})`;
        }
      })
      .catch(() => {});
  }

  function syncToolbarVisibility(mode) {
    const toolbar = document.getElementById('crawler-toolbar');
    const filterBar = document.getElementById('search-filter-bar');
    const streamLiveBar = document.getElementById('stream-live-bar');
    const infiniteFooter = document.getElementById('infinite-scroll-footer');
    const paginationFooter = document.getElementById('pagination-footer');
    const isCrawl = (mode === 'crawl');

    if (toolbar) toolbar.classList.toggle('is-visible', isCrawl);
    if (isCrawl) {
      if (filterBar) filterBar.style.display = '';
      if (streamLiveBar) streamLiveBar.style.display = 'none';
      if (infiniteFooter) infiniteFooter.style.display = 'none';
      if (paginationFooter) paginationFooter.style.display = 'none';
      if (window.SearchFilters && typeof window.SearchFilters.renderFilterTabsForMode === 'function') {
        window.SearchFilters.renderFilterTabsForMode('crawl', true);
      }
      fetchCapabilities();
      const extBtn = document.getElementById('crw-toggle-external');
      if (extBtn) extBtn.classList.toggle('active', options.follow_external);
      updateCounters();
      renderCurrentHits();
    } else if (filterBar) {
      filterBar.style.display = '';
    }
  }

  function toggleSource(src, btnEl) {
    if (enabledSources.has(src)) {
      enabledSources.delete(src);
      if (btnEl) btnEl.classList.remove('active');
    } else {
      enabledSources.add(src);
      if (btnEl) btnEl.classList.add('active');
    }
  }

  function toggleOption(key, btnEl) {
    options[key] = !options[key];
    if (btnEl) btnEl.classList.toggle('active', Boolean(options[key]));
  }

  function setSubfilter(sub, syncTopBar = true) {
    currentSubfilter = sub || 'all';
    document.querySelectorAll('#crw-subfilters .crw-subfilter-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.sub === currentSubfilter);
    });
    if (syncTopBar) {
      const topMap = { all: 'all', matched: 'crawl_matched', ip: 'crawl_ip', tor: 'crawl_tor', junk: 'crawl_junk' };
      const topId = topMap[currentSubfilter] || 'all';
      if (window.SearchState) window.SearchState.activeFilter = topId;
      document.querySelectorAll('.filter-tab').forEach(tab => {
        tab.classList.toggle('active', tab.dataset.filter === topId);
      });
    }
    renderCurrentHits();
  }

  function updateCounters(seedsCount, crawledCount, hitsCount, ipsCount) {
    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    if (seedsCount !== undefined) setText('crw-stat-seeds', `Seeds: ${seedsCount}`);
    if (crawledCount !== undefined) setText('crw-stat-crawled', `Crawled: ${crawledCount}`);
    if (hitsCount !== undefined) setText('crw-stat-hits', `Matches: ${hitsCount}`);
    if (ipsCount !== undefined) setText('crw-stat-ips', `IPs: ${ipsCount}`);

    const cAll = String(hits.length);
    const cMatched = String(hits.filter(h => (h.match_count || 0) > 0 && !h.is_junk).length);
    const cIp = String(hits.filter(h => Boolean(h.ip)).length);
    const cTor = String(hits.filter(h => h.network === 'tor' || String(h.url || '').includes('.onion')).length);
    const cJunk = String(hits.filter(h => Boolean(h.is_junk)).length);

    setText('crw-cnt-all', cAll);
    setText('crw-cnt-matched', cMatched);
    setText('crw-cnt-ip', cIp);
    setText('crw-cnt-tor', cTor);
    setText('crw-cnt-junk', cJunk);

    // Sync top category subtab counters
    setText('count-all', cAll);
    setText('count-crawl_matched', cMatched);
    setText('count-crawl_ip', cIp);
    setText('count-crawl_tor', cTor);
    setText('count-crawl_junk', cJunk);
  }

  function setStatus(html) {
    const el = document.getElementById('crw-status-text');
    if (el) el.innerHTML = html;
  }

  function getFilteredHits() {
    return hits.filter(h => {
      if (currentSubfilter === 'matched') return (h.match_count || 0) > 0 && !h.is_junk;
      if (currentSubfilter === 'ip') return Boolean(h.ip);
      if (currentSubfilter === 'tor') return h.network === 'tor' || String(h.url || '').includes('.onion');
      if (currentSubfilter === 'junk') return Boolean(h.is_junk);
      return true;
    });
  }

  function publishToCyberMap(type, payload) {
    if (window.CyberMapBus && typeof window.CyberMapBus.publish === 'function') {
      window.CyberMapBus.publish({ type, ...payload });
    } else {
      window.dispatchEvent(new CustomEvent('hecos:cybermap:event', { detail: { type, ...payload } }));
    }
  }

  function sendToCyberMap(openMap = false) {
    if (openMap && typeof window.toggleCyberMap === 'function') {
      const overlay = document.getElementById('cm-overlay');
      const isOpen = overlay && overlay.classList.contains('is-open');
      if (!isOpen) window.toggleCyberMap();
    }
    publishToCyberMap('SYNC_SNAPSHOT', {
      query: currentQuery,
      mode: 'crawl',
      sessionId: activeJobId,
      localOnly: false,
      results: hits.slice(0, 500),
      engineStats: {},
    });
  }

  function openInTorViewer(url) {
    const enc = encodeURIComponent(url);
    window.open(`/search/viewer?url=${enc}`, '_blank');
  }

  function escapeJsArg(str) {
    return escapeHtml(String(str || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, ' '));
  }

  function toggleBookmark(btnEl, idx) {
    const h = hits[idx];
    if (!h || !window.BookmarksManager) return;
    const isTor = h.network === 'tor' || String(h.url || '').includes('.onion');
    if (typeof window.BookmarksManager.toggle === 'function') {
      window.BookmarksManager.toggle({
        url: h.url,
        title: h.title || h.domain || h.url,
        snippet: h.snippet || '',
        engine: h.engine || 'crawler',
        network: isTor ? 'tor' : 'clearnet',
      }, btnEl);
    }
  }

  function renderCurrentHits() {
    const container = document.getElementById('results-list');
    if (!container) return;
    const list = getFilteredHits();

    if (!list.length) {
      container.className = 'results-list';
      container.innerHTML = isRunning
        ? `<div class="crw-empty"><i class="fas fa-spider fa-spin"></i><div>Discovering unindexed seeds and crawling pages for <b>${escapeHtml(currentQuery)}</b>...</div></div>`
        : `<div class="crw-empty"><i class="fas fa-spider"></i><div>No crawl hits yet. Enter 1–2 words, a number, or a date (e.g. <code>dog</code>, <code>2024</code>) and press Search.</div></div>`;
      return;
    }

    container.className = 'crw-results-wrap';
    container.innerHTML = list.map(h => {
      const hitIdx = hits.indexOf(h);
      const isTor = h.network === 'tor' || String(h.url || '').includes('.onion');
      const cls = `crw-card${isTor ? ' is-tor' : ''}${h.is_junk ? ' is-junk' : ''}`;
      const safeUrlAttr = escapeHtml(h.url);
      const jsUrl = escapeJsArg(h.url);
      const jsTitle = escapeJsArg(h.title || h.domain || h.url);
      const isBm = window.BookmarksManager && typeof window.BookmarksManager.isBookmarked === 'function'
        ? window.BookmarksManager.isBookmarked(h.url)
        : false;
      const ipBadge = h.ip
        ? `<span class="crw-badge is-ip" onclick="window.CrawlerUI.sendToCyberMap(true)" title="Click to plot IP on Cyber Map"><i class="fas fa-location-crosshairs"></i> ${escapeHtml(h.ip)}</span>`
        : '';
      const torBadge = isTor
        ? `<span class="crw-badge is-tor"><i class="fas fa-user-secret"></i> .onion</span>`
        : '';
      const matchBadge = (h.match_count || 0) > 0
        ? `<span class="crw-badge is-match">${h.match_count} match${h.match_count === 1 ? '' : 'es'}</span>`
        : '';
      const junkBadge = h.is_junk
        ? `<span class="crw-badge is-junk"><i class="fas fa-triangle-exclamation"></i> ${escapeHtml(h.junk_reason || 'junk')}</span>`
        : '';
      const statusBadge = h.status_code ? `<span class="crw-badge">HTTP ${h.status_code}</span>` : '';
      const depthBadge = `<span class="crw-badge">d${h.depth || 0}</span>`;
      const srcBadge = `<span class="crw-badge is-src">${escapeHtml(h.source || 'crawl')}</span>`;

      const titleHtml = isTor
        ? `<a class="crw-card-title" href="javascript:void(0)" onclick="SearchResults.handleTorClick('${jsUrl}', '${jsTitle}')">${highlightTerms(h.title || h.domain || h.url, h.matched_terms)}</a>`
        : `<a class="crw-card-title" href="${safeUrlAttr}" target="_blank" rel="noopener noreferrer">${highlightTerms(h.title || h.domain || h.url, h.matched_terms)}</a>`;

      const actionsHtml = `
        <div class="result-actions" style="margin-top:4px;">
          ${isTor ? `
            <button type="button" class="btn-result-action primary" onclick="SearchResults.openWithTor('${jsUrl}', '${jsTitle}')" title="Open with Tor (uses your configured Hecos Viewer or Tor Browser Standalone)">
              <i class="fas fa-user-secret"></i> Open with Tor
            </button>
          ` : `
            <a href="${safeUrlAttr}" target="_blank" rel="noopener noreferrer" class="btn-result-action primary" style="text-decoration:none;">
              <i class="fas fa-external-link-alt"></i> Open
            </a>
            <button type="button" class="btn-result-action btn-open-tor" onclick="SearchResults.openWithTor('${jsUrl}', '${jsTitle}')" title="Open with Tor (uses your configured Hecos Viewer or Tor Browser Standalone)">
              <i class="fas fa-user-secret" style="color:var(--accent-purple, #a855f7);"></i> Open with Tor
            </button>
          `}
          <button type="button" class="btn-result-action" onclick="SearchResults.copyLink('${jsUrl}')">
            <i class="fas fa-copy"></i> Copy Link
          </button>
          <button type="button" class="btn-result-action" onclick="SearchResults.sendToChat('${jsTitle}', '${jsUrl}')">
            <i class="fas fa-comment-dots"></i> Send to Chat
          </button>
          <button type="button" class="btn-result-action btn-bookmark-action ${isBm ? 'active' : ''}" onclick="window.CrawlerUI.toggleBookmark(this, ${hitIdx})" title="${isBm ? 'Remove Bookmark' : 'Save Bookmark'}">
            <i class="fa${isBm ? 's' : 'r'} fa-star" ${isBm ? 'style="color:#f59e0b;"' : ''}></i> ${isBm ? 'Saved' : 'Save'}
          </button>
        </div>
      `;

      return `
        <article class="${cls}">
          <div class="crw-card-head">
            ${titleHtml}
            <div class="crw-badges">
              ${srcBadge}${depthBadge}${statusBadge}${matchBadge}${torBadge}${ipBadge}${junkBadge}
            </div>
          </div>
          <div class="crw-card-url">${escapeHtml(h.url)}</div>
          <div class="crw-card-snippet">${highlightTerms(h.snippet || '', h.matched_terms)}</div>
          ${actionsHtml}
        </article>
      `;
    }).join('');
  }

  function stopCrawl() {
    if (activeSource) {
      try { activeSource.close(); } catch (_e) {}
      activeSource = null;
    }
    if (activeJobId) {
      fetch('/api/hsearch/crawler/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ job_id: activeJobId }),
      }).catch(() => {});
    }
    isRunning = false;
    const stopBtn = document.getElementById('search-stop');
    if (stopBtn) stopBtn.style.display = 'none';
    setStatus(`<i class="fas fa-circle-stop"></i> Crawl stopped — kept <b>${hits.length}</b> results.`);
    renderCurrentHits();
  }

  function executeCrawl(queryStr) {
    const customInput = document.getElementById('crw-custom-seeds');
    const customSeeds = customInput ? customInput.value.trim() : '';
    const q = (queryStr || '').trim();
    if (!q && !customSeeds) {
      setStatus('<i class="fas fa-triangle-exclamation"></i> Enter a keyword/number/date or at least one custom seed URL.');
      return;
    }

    stopCrawl();
    currentQuery = q || customSeeds;
    hits = [];
    currentSubfilter = 'all';
    if (window.SearchState) {
      window.SearchState.currentQuery = currentQuery;
      window.SearchState.currentMode = 'crawl';
      window.SearchState.results = [];
    }

    const depthEl = document.getElementById('crw-depth-select');
    const maxPagesEl = document.getElementById('crw-max-pages');
    const maxDepth = depthEl ? depthEl.value : '1';
    const maxPages = maxPagesEl ? maxPagesEl.value : '60';
    const sourcesList = Array.from(enabledSources).join(',');

    const params = new URLSearchParams({
      q,
      sources: sourcesList,
      custom_seeds: customSeeds,
      max_depth: maxDepth,
      max_pages: maxPages,
      exact: options.exact ? '1' : '0',
      include_junk: options.include_junk ? '1' : '0',
      follow_external: options.follow_external ? '1' : '0',
      use_tor: enabledSources.has('tor') ? '1' : '0',
    });

    isRunning = true;
    const stopBtn = document.getElementById('search-stop');
    if (stopBtn) stopBtn.style.display = 'inline-flex';
    const resultsCountEl = document.getElementById('results-count');
    if (resultsCountEl) resultsCountEl.textContent = 'Crawling...';

    updateCounters(0, 0, 0, 0);
    setStatus(`<i class="fas fa-spinner fa-spin"></i> Collecting unindexed seeds for <b>${escapeHtml(currentQuery)}</b>...`);
    renderCurrentHits();

    const pendingId = `pending_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    if (window.SearchHistory && typeof window.SearchHistory.createPendingTab === 'function') {
      window.SearchHistory.createPendingTab(currentQuery, 'crawl', pendingId);
    }

    publishToCyberMap('SEARCH_START', { query: currentQuery, mode: 'crawl', localOnly: false });

    const es = new EventSource(`/api/hsearch/crawler/stream?${params.toString()}`);
    activeSource = es;

    es.onmessage = (ev) => {
      let data;
      try { data = JSON.parse(ev.data); } catch (_e) { return; }

      if (data.type === 'start') {
        activeJobId = data.job_id || null;
        if (activeJobId && window.SearchHistory && typeof window.SearchHistory.bindLiveSessionId === 'function') {
          window.SearchHistory.bindLiveSessionId(pendingId, activeJobId);
        }
      } else if (data.type === 'seed_done') {
        setStatus(`<i class="fas fa-seedling"></i> Seed source <b>${escapeHtml(data.source)}</b>: +${data.count || 0} URLs`);
      } else if (data.type === 'seeds_ready') {
        updateCounters(data.total_seeds || 0, 0, 0, 0);
        setStatus(`<i class="fas fa-spider fa-spin"></i> Crawling <b>${data.total_seeds || 0}</b> seeds (depth ${maxDepth}, max ${maxPages})...`);
      } else if (data.type === 'hit' && data.hit) {
        hits.push(data.hit);
        hits.sort((a, b) => (b.score || 0) - (a.score || 0));
        if (window.SearchState) {
          window.SearchState.results = hits;
        }
        updateCounters(undefined, data.pages_crawled, data.hits_found, data.unique_ips);
        if (resultsCountEl) resultsCountEl.textContent = `${hits.length} crawl results`;
        renderCurrentHits();
        publishToCyberMap('RESULT_CHUNK', {
          query: currentQuery,
          mode: 'crawl',
          engine: data.hit.engine || 'crawler',
          results: [data.hit],
        });
      } else if (data.type === 'progress') {
        updateCounters(undefined, data.pages_crawled, data.hits_found, data.unique_ips);
        setStatus(`<i class="fas fa-spider fa-spin"></i> Crawled <b>${data.pages_crawled}/${data.max_pages}</b> pages (queue: ${data.queue_size})...`);
      } else if (data.type === 'done') {
        isRunning = false;
        activeSource = null;
        try { es.close(); } catch (_e) {}
        if (stopBtn) stopBtn.style.display = 'none';
        updateCounters(data.total_seeds, data.pages_crawled, data.hits_found, data.unique_ips);
        if (resultsCountEl) resultsCountEl.textContent = `${data.hits_found || hits.length} crawl results`;
        const durEl = document.getElementById('results-duration');
        if (durEl && data.duration_ms) durEl.textContent = `${(data.duration_ms / 1000).toFixed(1)}s`;
        const label = data.stopped ? 'Stopped' : 'Done';
        setStatus(`<i class="fas fa-check-circle" style="color:#4ade80;"></i> ${label}: <b>${data.pages_crawled}</b> pages crawled, <b>${data.hits_found}</b> matches, <b>${data.unique_ips}</b> unique IPs.`);
        renderCurrentHits();
        publishToCyberMap('SEARCH_DONE', { query: currentQuery, mode: 'crawl', total: hits.length });
        if (window.SearchHistory && typeof window.SearchHistory.loadHistory === 'function') {
          window.SearchHistory.loadHistory(true);
        }
      } else if (data.type === 'error') {
        isRunning = false;
        activeSource = null;
        try { es.close(); } catch (_e) {}
        if (stopBtn) stopBtn.style.display = 'none';
        setStatus(`<i class="fas fa-circle-xmark" style="color:#f87171;"></i> Error: ${escapeHtml(data.error || 'Unknown error')}`);
      }
    };

    es.onerror = () => {
      if (isRunning) {
        isRunning = false;
        activeSource = null;
        try { es.close(); } catch (_e) {}
        if (stopBtn) stopBtn.style.display = 'none';
        setStatus(`<i class="fas fa-circle-info"></i> Crawl stream closed — ${hits.length} results collected.`);
      }
    };
  }

  function loadSavedSession(session) {
    if (!session) return;
    stopCrawl();
    currentQuery = session.query || '';
    activeJobId = session.id || null;
    const raw = Array.isArray(session.results) ? session.results : [];
    hits = raw.map(r => {
      const m = r.metadata || {};
      return {
        id: r.id,
        url: r.url || '',
        domain: m.domain || '',
        title: r.title || r.url || '',
        snippet: r.snippet || '',
        ip: m.ip || '',
        status_code: m.status_code || 0,
        content_type: m.content_type || '',
        source: m.source || String(r.engine || 'crawler').replace(/^crawler:/, ''),
        engine: r.engine || 'crawler',
        engine_id: r.engine_id || 'targeted_crawler',
        network: r.network || (String(r.url || '').includes('.onion') ? 'tor' : 'clearnet'),
        depth: m.depth || 0,
        match_count: m.match_count || 0,
        matched_terms: m.matched_terms || [],
        links_discovered: m.links_discovered || 0,
        is_junk: Boolean(m.is_junk),
        junk_reason: m.junk_reason || '',
        score: r.score || 0,
        metadata: m,
      };
    });
    currentSubfilter = 'all';
    const uniqIps = new Set(hits.filter(h => h.ip).map(h => h.ip)).size;
    updateCounters(hits.length, hits.length, hits.length, uniqIps);
    setStatus(`<i class="fas fa-clock-rotate-left"></i> Loaded saved crawl: <b>${escapeHtml(currentQuery)}</b> (${hits.length} results).`);
    renderCurrentHits();
    sendToCyberMap(false);
  }

  return {
    syncToolbarVisibility,
    toggleSource,
    toggleOption,
    setSubfilter,
    executeCrawl,
    stopCrawl,
    renderCurrentHits,
    loadSavedSession,
    sendToCyberMap,
    openInTorViewer,
    toggleBookmark,
    fetchCapabilities,
    isRunning: () => isRunning,
  };
})();
