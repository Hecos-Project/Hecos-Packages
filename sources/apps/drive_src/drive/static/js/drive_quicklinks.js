// ─── Quick Links, Bookmarks & Recent Folders (Privacy-aware) ────────────────

const _DRIVE_RECENTS_KEY = 'hecos_drive_recent_folders';
const _DRIVE_RECENTS_OPEN_KEY = 'hecos_drive_recents_open';
const _DRIVE_QL_HEIGHT_KEY = 'hecos_drive_ql_height';
const _DRIVE_RECENTS_MAX = 12;

function getRecentFolders() {
  try {
    const raw = JSON.parse(localStorage.getItem(_DRIVE_RECENTS_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch (e) {
    return [];
  }
}

function isRecentsOpen() {
  try {
    // Privacy-first default: collapsed until the user explicitly opens it
    return localStorage.getItem(_DRIVE_RECENTS_OPEN_KEY) === 'true';
  } catch (e) {
    return false;
  }
}

function setRecentsOpen(open) {
  try {
    localStorage.setItem(_DRIVE_RECENTS_OPEN_KEY, open ? 'true' : 'false');
  } catch (e) {}
  loadQuickLinks();
}

function toggleRecentsSection() {
  setRecentsOpen(!isRecentsOpen());
}

function recordRecentFolder(relPath, absPath, rootLabel) {
  const normAbs = String(absPath || '').replace(/\\/g, '/').replace(/\/+$/, '');
  if (!normAbs) return;
  const parts = normAbs.split('/').filter(Boolean);
  let name = parts.length > 0 ? parts[parts.length - 1] : (rootLabel || normAbs);
  if (/^[a-zA-Z]:$/.test(name)) name = name + '/';
  const navPath = normAbs.includes(':/') ? (normAbs.endsWith(':') ? normAbs + '/' : normAbs) : (relPath || '');
  const list = getRecentFolders().filter(item => {
    const k = String(item.abs_path || item.path || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    return k !== normAbs.toLowerCase();
  });
  list.unshift({
    name,
    path: navPath,
    abs_path: normAbs,
    ts: Date.now(),
  });
  if (list.length > _DRIVE_RECENTS_MAX) list.length = _DRIVE_RECENTS_MAX;
  try {
    localStorage.setItem(_DRIVE_RECENTS_KEY, JSON.stringify(list));
  } catch (e) {}
  loadQuickLinks();
}

function removeRecentFolder(pathOrAbs) {
  const norm = String(pathOrAbs || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  if (!norm) return;
  const next = getRecentFolders().filter(item => {
    const a = String(item.abs_path || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    const p = String(item.path || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    return a !== norm && p !== norm;
  });
  try {
    localStorage.setItem(_DRIVE_RECENTS_KEY, JSON.stringify(next));
  } catch (e) {}
  loadQuickLinks();
}

function clearRecentFolders() {
  try {
    localStorage.removeItem(_DRIVE_RECENTS_KEY);
  } catch (e) {}
  loadQuickLinks();
}

function _renderRecentsItemsHtml(recents) {
  if (!recents.length) {
    return `<div class="sb-empty">No recent folders yet.</div>`;
  }
  return recents.map(item => `
    <div class="ql-item" data-ql-path="${esc(item.path || item.abs_path)}" data-ql-recent="1" title="${esc(item.abs_path || item.path)}">
      <i class="fas fa-folder ql-icon" style="color:#fbbf24"></i>
      <span class="ql-name">${esc(item.name || item.path)}</span>
      <button type="button" class="ql-remove-btn" data-ql-remove-recent="${esc(item.abs_path || item.path)}" title="Remove"><i class="fas fa-times"></i></button>
    </div>
  `).join('');
}

function _syncMobileRecentsDrawer(recents, open) {
  const drawer = document.getElementById('mobile-recents-drawer');
  const btn = document.getElementById('btn-recents-mobile');
  if (btn) {
    btn.classList.toggle('active', open);
    btn.title = open ? 'Hide recent folders' : 'Show recent folders';
  }
  if (!drawer) return;
  if (!open) {
    drawer.style.display = 'none';
    drawer.innerHTML = '';
    return;
  }
  const clearBtn = recents.length
    ? `<button type="button" class="ql-hdr-action" data-ql-clear-recents="1" title="Clear recent folders"><i class="fas fa-trash"></i></button>`
    : '';
  drawer.innerHTML = `
    <div class="mobile-recents-header">
      <span class="mobile-recents-title"><i class="fas fa-clock-rotate-left" style="color:#fbbf24"></i> Recent Folders (${recents.length})</span>
      <div class="mobile-recents-actions">
        ${clearBtn}
        <button type="button" class="ql-hdr-action" data-ql-toggle-recents="1" title="Collapse"><i class="fas fa-chevron-up"></i></button>
      </div>
    </div>
    <div class="mobile-recents-list">
      ${_renderRecentsItemsHtml(recents)}
    </div>
  `;
  drawer.style.display = '';
}

async function loadQuickLinks() {
  const body = document.getElementById('quick-links-body');
  const recents = getRecentFolders();
  const recentsOpen = isRecentsOpen();

  _syncMobileRecentsDrawer(recents, recentsOpen);

  if (!body) return;
  try {
    const bookmarks = getBookmarks();
    let html = '';

    // ── Bookmarks / Shortcuts ──
    html += `<div class="ql-group">
      <div class="ql-group-title"><i class="fas fa-star" style="color:#fbbf24"></i> Bookmarks</div>`;
    if (bookmarks.length > 0) {
      html += bookmarks.map(item => `
        <div class="ql-item" data-ql-path="${esc(item.path)}" title="${esc(item.path)}">
          <i class="fas fa-thumbtack ql-icon" style="color:var(--accent)"></i>
          <span class="ql-name">${esc(item.name)}</span>
          <button type="button" class="ql-remove-btn" data-ql-remove-bm="${esc(item.path)}" title="Remove"><i class="fas fa-times"></i></button>
        </div>
      `).join('');
    } else {
      const noLinksMsg = window.t ? window.t('webui_drive_no_links') : 'No bookmarks saved yet.';
      html += `<div class="sb-empty">${noLinksMsg}</div>`;
    }
    html += `</div>`;

    // ── Recent Folders (collapsible & persisted for privacy) ──
    const chevron = recentsOpen ? 'fa-chevron-down' : 'fa-chevron-right';
    const clearBtn = (recentsOpen && recents.length)
      ? `<button type="button" class="ql-hdr-action" data-ql-clear-recents="1" title="Clear recent folders"><i class="fas fa-trash"></i></button>`
      : '';
    html += `<div class="ql-group ql-recents-group">
      <div class="ql-section-bar">
        <button type="button" class="ql-toggle-btn" data-ql-toggle-recents="1" aria-expanded="${recentsOpen ? 'true' : 'false'}">
          <i class="fas ${chevron} ql-chevron"></i>
          <i class="fas fa-clock-rotate-left" style="color:#fbbf24"></i>
          <span>Recent Folders</span>
          <span class="ql-count">${recents.length}</span>
        </button>
        ${clearBtn}
      </div>
      ${recentsOpen ? `<div class="ql-recents-list">${_renderRecentsItemsHtml(recents)}</div>` : ''}
    </div>`;

    body.innerHTML = html;
  } catch (e) {
    console.error('[Drive] Bookmarks/recents error:', e);
    body.innerHTML = `<div class="sb-empty" style="color:var(--danger)">Errore caricamento.</div>`;
  }
}

function openQuickLink(path, isFile, fromRecent = false) {
  if (isFile) {
    if (typeof isEditable === 'function' && isEditable(path)) {
      openEditor(path);
    } else {
      showMsg("⚠️ Estensione non supportata dall'editor.", "err");
    }
  } else {
    navigateTo(path, fromRecent ? { fromRecent: true } : undefined);
  }
}

function getBookmarks() {
  try { return JSON.parse(localStorage.getItem('hecos_drive_bookmarks')) || []; }
  catch (e) { return []; }
}

function saveBookmarks(b) {
  localStorage.setItem('hecos_drive_bookmarks', JSON.stringify(b));
  loadQuickLinks();
}

function updateBookmarkIcon() {
  const btn = document.getElementById('btn-bookmark');
  if (!btn) return;
  if (!currentAbsPath) { btn.style.visibility = 'hidden'; return; }
  btn.style.visibility = 'visible';
  const bookmarks = getBookmarks();
  const isBookmarked = bookmarks.some(b => b.path === currentAbsPath);
  btn.innerHTML = isBookmarked ? '<i class="fas fa-star" style="color:#fbbf24"></i>' : '<i class="far fa-star"></i>';
}

function toggleBookmark() {
  if (!currentAbsPath) return;
  const bookmarks = getBookmarks();
  const idx = bookmarks.findIndex(b => b.path === currentAbsPath);
  if (idx >= 0) {
    bookmarks.splice(idx, 1);
  } else {
    const parts = currentAbsPath.replace(/\\/g, '/').split('/').filter(Boolean);
    const name = parts.length > 0 ? parts[parts.length - 1] : 'Root';
    bookmarks.push({ name: name, path: currentAbsPath });
  }
  saveBookmarks(bookmarks);
  updateBookmarkIcon();
}

function removeBookmark(path) {
  const bookmarks = getBookmarks();
  const newB = bookmarks.filter(b => b.path !== path);
  saveBookmarks(newB);
  updateBookmarkIcon();
}

// ─── Delegated clicks + Sidebar Resizer (persisted height) ───────────────────
document.addEventListener('DOMContentLoaded', () => {
  const handleQlClick = (e) => {
    const clearBtn = e.target.closest('[data-ql-clear-recents]');
    if (clearBtn) {
      e.stopPropagation();
      clearRecentFolders();
      return;
    }
    const toggleBtn = e.target.closest('[data-ql-toggle-recents]');
    if (toggleBtn) {
      e.stopPropagation();
      toggleRecentsSection();
      return;
    }
    const remBm = e.target.closest('[data-ql-remove-bm]');
    if (remBm) {
      e.stopPropagation();
      removeBookmark(remBm.dataset.qlRemoveBm);
      return;
    }
    const remRec = e.target.closest('[data-ql-remove-recent]');
    if (remRec) {
      e.stopPropagation();
      removeRecentFolder(remRec.dataset.qlRemoveRecent);
      return;
    }
    const item = e.target.closest('[data-ql-path]');
    if (item) {
      openQuickLink(item.dataset.qlPath, false, item.dataset.qlRecent === '1');
    }
  };

  const qlBody = document.getElementById('quick-links-body');
  if (qlBody) qlBody.addEventListener('click', handleQlClick);
  const mobileDrawer = document.getElementById('mobile-recents-drawer');
  if (mobileDrawer) mobileDrawer.addEventListener('click', handleQlClick);

  const resizer = document.getElementById('sidebar-resizer');
  const quickLinksSection = document.getElementById('quick-links-section');
  const sidebar = document.getElementById('sidebar');
  if (!resizer || !quickLinksSection || !sidebar) return;

  // Restore saved height
  try {
    const savedH = parseInt(localStorage.getItem(_DRIVE_QL_HEIGHT_KEY) || '', 10);
    if (!Number.isNaN(savedH) && savedH >= 80) {
      quickLinksSection.style.height = `${savedH}px`;
    }
  } catch (e) {}

  let isResizing = false;
  resizer.addEventListener('mousedown', (e) => {
    isResizing = true;
    resizer.classList.add('resizing');
    document.body.style.cursor = 'row-resize';
    e.preventDefault();
  });

  document.addEventListener('mousemove', (e) => {
    if (!isResizing) return;
    const sidebarRect = sidebar.getBoundingClientRect();
    const newHeight = sidebarRect.bottom - e.clientY;
    if (newHeight >= 60 && newHeight <= sidebarRect.height - 100) {
      quickLinksSection.style.height = `${Math.round(newHeight)}px`;
    }
  });

  document.addEventListener('mouseup', () => {
    if (isResizing) {
      isResizing = false;
      resizer.classList.remove('resizing');
      document.body.style.cursor = '';
      try {
        const h = parseInt(quickLinksSection.style.height, 10);
        if (!Number.isNaN(h) && h >= 60) {
          localStorage.setItem(_DRIVE_QL_HEIGHT_KEY, String(h));
        }
      } catch (e) {}
    }
  });
});
