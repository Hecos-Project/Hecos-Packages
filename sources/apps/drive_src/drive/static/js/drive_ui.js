// ─── Drive UI — Rendering & Events ────────────────────────────────────────────
// All interaction is handled via data-* attributes + event delegation.
// This avoids HTML-inline JS string escaping issues entirely.

const IMG_EXTS   = new Set(['jpg','jpeg','png','gif','webp','bmp','svg']);
const VIDEO_EXTS = new Set(['mp4','webm','mov','avi','mkv']);
const MEDIA_EXTS = new Set([...IMG_EXTS, ...VIDEO_EXTS]);

// ── View Mode ────────────────────────────────────────────────────────────────
let currentDriveViewMode = localStorage.getItem('hecos_drive_view') || 'list';

function setViewMode(mode) {
  currentDriveViewMode = mode;
  localStorage.setItem('hecos_drive_view', mode);
  document.querySelectorAll('#view-mode-toggles .btn').forEach(b => b.classList.remove('active'));
  const btn = document.getElementById('vm-' + mode);
  if (btn) btn.classList.add('active');
  renderTable();
}

document.addEventListener('DOMContentLoaded', () => {
  // Set active button state on first load
  const btn = document.getElementById('vm-' + currentDriveViewMode);
  if (btn) btn.classList.add('active');
  // Restore hybrid code panel preference
  try {
    if (localStorage.getItem('hecos_drive_code_panel') === 'on') {
      toggleCodePanel(true);
    }
  } catch (e) {}
  _initCodeSplitResizer();
  // Install delegated event listeners on the main container
  _installDriveEvents();
  // Build the built-in slideshow modal
  _buildDriveSlideshow();
  // Sync sort button/menu indicator from persisted state
  _updateSortUI();
  _installSortMenuEvents();
});

// ── Helpers ──────────────────────────────────────────────────────────────────

function renderBreadcrumb(crumbs, rootLabel) {
  const bar = document.getElementById('path-bar');
  const rootDisplay = rootLabel || (window.t ? '🏠 ' + window.t('webui_drive_root_label') : '🏠 Drive');
  let html = `<span class="crumb" data-nav-path="" title="${rootDisplay}">${rootDisplay}</span>`;
  crumbs.forEach((c, i) => {
    html += `<span class="sep">/</span>`;
    html += (i === crumbs.length - 1)
      ? `<span class="crumb current">${esc(c.name)}</span>`
      : `<span class="crumb" data-nav-path="${esc(c.path)}" title="${esc(c.abs || c.path)}">${esc(c.name)}</span>`;
  });
  bar.innerHTML = html;
}

function updateLocationBar(path, entries, absPath, rootLabel) {
  const dispPath = absPath || (path ? '/' + path.replace(/\\/g, '/') : rootLabel || '/');
  document.getElementById('loc-path').textContent = dispPath;
  const dirs  = entries.filter(e => e.is_dir).length;
  const files = entries.filter(e => !e.is_dir).length;
  document.getElementById('loc-count').textContent =
    window.t ? window.t('webui_drive_dirs_files', {dirs, files}) : `${dirs} folders · ${files} files`;
  const dropzoneTpl = window.t ? window.t('webui_drive_upload_to') : 'Drop files here to upload to:';
  document.getElementById('dropzone').textContent = `⬆️  ${dropzoneTpl}  ${dispPath}`;
  if (typeof updateBookmarkIcon === 'function') updateBookmarkIcon();
}

const EDITABLE_EXTS = new Set([
  'py','js','mjs','cjs','ts','tsx','jsx','json','yaml','yml','toml',
  'html','htm','css','scss','sh','bat','cmd','ps1','md','mmd','mermaid','txt',
  'ini','cfg','conf','log','sql','xml','csv','env'
]);
function isEditable(name) { return EDITABLE_EXTS.has(String(name || '').split('.').pop().toLowerCase()); }

let _splitLoadedPath = '';
function isCodePanelOpen() {
  const pane = document.getElementById('code-split-pane');
  return Boolean(pane && !pane.classList.contains('collapsed'));
}

function toggleCodePanel(forceOpen) {
  const pane = document.getElementById('code-split-pane');
  const resizer = document.getElementById('code-split-resizer');
  const btn = document.getElementById('btn-code-panel');
  if (!pane) return;
  const shouldOpen = (typeof forceOpen === 'boolean') ? forceOpen : pane.classList.contains('collapsed');
  pane.classList.toggle('collapsed', !shouldOpen);
  if (resizer) resizer.classList.toggle('collapsed', !shouldOpen);
  if (btn) btn.classList.toggle('active', shouldOpen);
  try { localStorage.setItem('hecos_drive_code_panel', shouldOpen ? 'on' : 'off'); } catch (e) {}
}

function openInCodePanel(path) {
  if (!path) return;
  toggleCodePanel(true);

  const frame = document.getElementById('drive-monaco-frame');
  const emptyEl = document.getElementById('code-split-empty');
  const titleEl = document.getElementById('code-split-filename');
  const ideLink = document.getElementById('code-split-open-ide');
  const norm = String(path).replace(/\\/g, '/');
  const fname = norm.split('/').pop() || norm;

  if (titleEl) {
    titleEl.textContent = fname;
    titleEl.title = norm;
  }
  if (ideLink) {
    const ws = (typeof currentAbsPath === 'string' && currentAbsPath) ? currentAbsPath : '';
    ideLink.href = `/drive/editor?path=${encodeURIComponent(norm)}` + (ws ? `&workspace=${encodeURIComponent(ws)}` : '');
    ideLink.style.display = 'inline-flex';
  }
  if (emptyEl) emptyEl.style.display = 'none';
  if (!frame) {
    window.open(`/drive/editor?path=${encodeURIComponent(norm)}`, '_blank');
    return;
  }
  frame.style.display = 'block';

  // Reuse single Monaco instance via postMessage after first load (instant file switch)
  if (_splitLoadedPath && frame.contentWindow && frame.src && frame.src.includes('/drive/editor')) {
    _splitLoadedPath = norm;
    frame.contentWindow.postMessage({ type: 'hecos-open-file', path: norm }, window.location.origin);
  } else {
    _splitLoadedPath = norm;
    frame.src = `/drive/editor?path=${encodeURIComponent(norm)}&embed=1&nosidebar=1`;
  }
}

function openEditor(path) {
  openInCodePanel(path);
}

function _initCodeSplitResizer() {
  const resizer = document.getElementById('code-split-resizer');
  const pane = document.getElementById('code-split-pane');
  const layout = document.getElementById('main-layout');
  const frame = document.getElementById('drive-monaco-frame');
  if (!resizer || !pane || !layout) return;

  let dragging = false;
  resizer.addEventListener('mousedown', (e) => {
    e.preventDefault();
    dragging = true;
    resizer.classList.add('dragging');
    if (frame) frame.style.pointerEvents = 'none';
  });
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const rect = layout.getBoundingClientRect();
    const newWidthPx = rect.right - e.clientX;
    const minW = 280;
    const maxW = Math.max(minW, rect.width - 260);
    const clamped = Math.min(maxW, Math.max(minW, newWidthPx));
    pane.style.width = `${clamped}px`;
  });
  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    resizer.classList.remove('dragging');
    if (frame) frame.style.pointerEvents = '';
  });
}

window.addEventListener('message', (event) => {
  if (event.origin !== window.location.origin) return;
  const payload = event.data;
  if (payload && payload.type === 'hecos-editor-saved') {
    if (typeof showMsg === 'function') {
      const msg = payload.syntax_ok === false ? '⚠️ Salvato con warning di sintassi' : '✓ File salvato da Monaco';
      showMsg(msg, payload.syntax_ok === false ? 'err' : 'ok');
    }
    if (typeof silentRefreshCurrentDir === 'function') silentRefreshCurrentDir();
  } else if (payload && payload.type === 'hecos-editor-active-file' && payload.path) {
    const norm = String(payload.path).replace(/\\/g, '/');
    const fname = payload.name || norm.split('/').pop() || norm;
    _splitLoadedPath = norm;
    const titleEl = document.getElementById('code-split-filename');
    if (titleEl) {
      titleEl.textContent = fname;
      titleEl.title = norm;
    }
    const ideLink = document.getElementById('code-split-open-ide');
    if (ideLink) {
      const ws = (typeof currentAbsPath === 'string' && currentAbsPath) ? currentAbsPath : '';
      ideLink.href = `/drive/editor?path=${encodeURIComponent(norm)}` + (ws ? `&workspace=${encodeURIComponent(ws)}` : '');
      ideLink.style.display = 'inline-flex';
    }
    // Highlight matching row in Drive file table if currently visible in this folder
    const normLow = norm.toLowerCase();
    const fnameLow = fname.toLowerCase();
    document.querySelectorAll('#file-scroll tr.selected, #file-scroll .grid-item.selected').forEach(r => r.classList.remove('selected'));
    const matchEl = Array.from(document.querySelectorAll('#file-scroll [data-drive-action="file"]')).find((el) => {
      const dp = String(el.dataset.path || '').replace(/\\/g, '/').toLowerCase();
      const dn = String(el.dataset.name || '').toLowerCase();
      return dp === normLow || normLow.endsWith('/' + dp) || dn === fnameLow;
    });
    if (matchEl) {
      const row = matchEl.closest('tr') || matchEl;
      if (row) row.classList.add('selected');
    }
  }
});

function _fileSortExt(name) {
  const s = String(name || '');
  const idx = s.lastIndexOf('.');
  if (idx <= 0 || idx === s.length - 1) return '';
  return s.slice(idx + 1).toLowerCase();
}

function _isItalianUi() {
  return Boolean(window.t && window.t('webui_sysnet_proxy_port') === 'Porta');
}

function _trDrive(key, fallbackEn, fallbackIt) {
  if (window.t && window.I18N && Object.prototype.hasOwnProperty.call(window.I18N, key) && window.I18N[key]) {
    return window.I18N[key];
  }
  return _isItalianUi() ? (fallbackIt || fallbackEn) : fallbackEn;
}

function _persistSortState() {
  try {
    localStorage.setItem('hecos_drive_sort_key', sortKey);
    localStorage.setItem('hecos_drive_sort_asc', String(Boolean(sortAsc)));
  } catch (_) {}
}

function _updateSortUI() {
  const btn = document.getElementById('btn-drive-sort');
  const icon = document.getElementById('drive-sort-btn-icon');
  const label = document.getElementById('drive-sort-btn-label');

  const isDefault = (sortKey === 'name' && sortAsc === true);
  if (btn) btn.classList.toggle('is-sorted', !isDefault);

  let iconClass = 'fas fa-arrow-down-a-z';
  let shortLabel = _trDrive('webui_drive_sort_name', 'Name', 'Nome');
  let fullDesc = `${shortLabel} (${sortAsc ? 'A→Z' : 'Z→A'})`;

  if (sortKey === 'modified') {
    if (sortAsc) {
      iconClass = 'fas fa-clock-rotate-left';
      shortLabel = _trDrive('webui_drive_sort_oldest_short', 'Oldest', 'Più vecchi');
      fullDesc = _trDrive('webui_drive_sort_oldest', 'Oldest first', 'Più vecchio');
    } else {
      iconClass = 'fas fa-clock';
      shortLabel = _trDrive('webui_drive_sort_newest_short', 'Newest', 'Più nuovi');
      fullDesc = _trDrive('webui_drive_sort_newest', 'Newest first', 'Più nuovo');
    }
  } else if (sortKey === 'type') {
    iconClass = 'fas fa-layer-group';
    shortLabel = _trDrive('webui_drive_sort_type', 'Type', 'Tipo');
    fullDesc = `${shortLabel} (${sortAsc ? 'A→Z' : 'Z→A'})`;
  } else if (sortKey === 'size') {
    iconClass = sortAsc ? 'fas fa-arrow-up-short-wide' : 'fas fa-arrow-down-wide-short';
    shortLabel = _trDrive('webui_drive_sort_size', 'Size', 'Dimensione');
    fullDesc = `${shortLabel} (${sortAsc ? '↑' : '↓'})`;
  } else {
    iconClass = sortAsc ? 'fas fa-arrow-down-a-z' : 'fas fa-arrow-up-z-a';
    shortLabel = _trDrive('webui_drive_sort_name', 'Name', 'Nome');
    fullDesc = `${shortLabel} (${sortAsc ? 'A→Z' : 'Z→A'})`;
  }

  if (icon) icon.className = iconClass;
  if (label) label.textContent = shortLabel;
  if (btn) btn.title = `${_trDrive('webui_drive_sort_by', 'Sort by', 'Ordina per')}: ${fullDesc}`;

  const menu = document.getElementById('drive-sort-menu');
  if (!menu) return;
  menu.querySelectorAll('.drive-sort-opt').forEach(opt => {
    const preset = opt.dataset.sortPreset;
    const key = opt.dataset.sortKey;
    const stateEl = opt.querySelector('.sort-opt-state');
    let active = false;
    let badge = '';

    if (preset === 'newest') {
      active = (sortKey === 'modified' && !sortAsc);
      if (active) badge = '<i class="fas fa-check"></i>';
    } else if (preset === 'oldest') {
      active = (sortKey === 'modified' && sortAsc);
      if (active) badge = '<i class="fas fa-check"></i>';
    } else if (key === 'type' || key === 'name') {
      active = (sortKey === key);
      if (active) badge = `${sortAsc ? 'A→Z' : 'Z→A'} <i class="fas fa-check"></i>`;
    } else if (key === 'size') {
      active = (sortKey === 'size');
      if (active) badge = `${sortAsc ? '↑' : '↓'} <i class="fas fa-check"></i>`;
    }

    opt.classList.toggle('active', active);
    opt.setAttribute('aria-checked', active ? 'true' : 'false');
    if (stateEl) stateEl.innerHTML = badge;
  });
}

function closeSortMenu() {
  const menu = document.getElementById('drive-sort-menu');
  const btn = document.getElementById('btn-drive-sort');
  if (menu) menu.classList.add('hidden');
  if (btn) {
    btn.classList.remove('menu-open');
    btn.setAttribute('aria-expanded', 'false');
  }
}

function toggleSortMenu(event) {
  if (event) event.stopPropagation();
  const menu = document.getElementById('drive-sort-menu');
  const btn = document.getElementById('btn-drive-sort');
  if (!menu || !btn) return;
  const willOpen = menu.classList.contains('hidden');
  if (willOpen) {
    _updateSortUI();
    menu.classList.remove('hidden');
    btn.classList.add('menu-open');
    btn.setAttribute('aria-expanded', 'true');
  } else {
    closeSortMenu();
  }
}

function applySortPreset(key, asc) {
  sortKey = key;
  sortAsc = Boolean(asc);
  _persistSortState();
  _updateSortUI();
  closeSortMenu();
  renderTable();
}

function selectSortMenuKey(key) {
  if (sortKey === key) {
    sortAsc = !sortAsc;
  } else {
    sortKey = key;
    sortAsc = (key === 'name' || key === 'type');
  }
  _persistSortState();
  _updateSortUI();
  closeSortMenu();
  renderTable();
}

function _installSortMenuEvents() {
  document.addEventListener('click', (e) => {
    const wrap = document.getElementById('drive-sort-wrap');
    if (!wrap || !wrap.contains(e.target)) {
      closeSortMenu();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeSortMenu();
  });
}

function sortBy(key) {
  if (sortKey === key) {
    sortAsc = !sortAsc;
  } else {
    sortKey = key;
    sortAsc = (key === 'name' || key === 'type');
  }
  _persistSortState();
  _updateSortUI();
  renderTable();
}

function _compareDriveEntries(a, b) {
  if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
  const dir = sortAsc ? 1 : -1;
  const nameCmp = String(a.name || '').localeCompare(String(b.name || ''), undefined, { numeric: true, sensitivity: 'base' });

  if (sortKey === 'modified') {
    const ma = Number(a.modified) || 0;
    const mb = Number(b.modified) || 0;
    if (ma !== mb) return (ma < mb ? -1 : 1) * dir;
    return nameCmp;
  }
  if (sortKey === 'size') {
    const sa = Number(a.size) || 0;
    const sb = Number(b.size) || 0;
    if (sa !== sb) return (sa < sb ? -1 : 1) * dir;
    return nameCmp;
  }
  if (sortKey === 'type') {
    const ta = _fileSortExt(a.name);
    const tb = _fileSortExt(b.name);
    if (ta !== tb) return ta.localeCompare(tb, undefined, { sensitivity: 'base' }) * dir;
    return nameCmp;
  }
  return nameCmp * dir;
}

// ── Render (progressive chunking for smooth mobile scrolling on huge folders) ──
const DRIVE_RENDER_STEP = 120;
let _driveRenderLimit = DRIVE_RENDER_STEP;
let _driveLastSortSig = '';

window.driveShowMore = function () {
  _driveRenderLimit += DRIVE_RENDER_STEP;
  renderTable(true);
};

function renderTable(keepLimit) {
  const sig = `${currentPath}|${sortKey}|${sortAsc}|${currentDriveViewMode}`;
  if (!keepLimit && sig !== _driveLastSortSig) {
    _driveRenderLimit = DRIVE_RENDER_STEP;
    _driveLastSortSig = sig;
  }

  const entries = [...allEntries].sort(_compareDriveEntries);

  if (!entries.length) {
    const msg = window.t ? window.t('webui_drive_empty') : 'Folder empty';
    document.getElementById('file-scroll').innerHTML =
      `<table><tbody><tr class="empty-row"><td colspan="5"><i class="fas fa-folder-open" style="color:#fbbf24;margin-right:6px;"></i>${msg}</td></tr></tbody></table>`;
    updateStatusBar();
    return;
  }

  const slice = entries.slice(0, _driveRenderLimit);
  const remaining = entries.length - slice.length;

  if (currentDriveViewMode !== 'list') {
    _renderGrid(slice, remaining);
  } else {
    _renderList(slice, remaining);
  }

  updateStatusBar();
}

function _fileExt(name) { return name.split('.').pop().toLowerCase(); }

function _moreButtonHtml(remaining) {
  if (remaining <= 0) return '';
  return `<div style="display:flex;justify-content:center;padding:14px;">
    <button type="button" class="btn btn-sm" onclick="window.driveShowMore()" style="min-width:200px;">
      <i class="fas fa-chevron-down" style="margin-right:6px;"></i>Show ${Math.min(DRIVE_RENDER_STEP, remaining)} more (${remaining} remaining)
    </button>
  </div>`;
}

function _renderGrid(entries, remaining = 0) {
  const isLg = currentDriveViewMode === 'grid-lg';
  const gridClass = isLg ? 'drive-grid-lg' : 'drive-grid-sm';
  const thumbSize = isLg ? 320 : 180;

  const html = '<div class="' + gridClass + '">' + entries.map(e => {
    const ext = _fileExt(e.name);
    let preview = '';
    if (e.is_dir) {
      preview = '<div class="grid-icon"><i class="fas fa-folder" style="color:#fbbf24;"></i></div>';
    } else if (IMG_EXTS.has(ext)) {
      preview = `<img src="/drive/api/thumb?path=${encodeURIComponent(e.path)}&size=${thumbSize}" loading="lazy" decoding="async" style="width:100%;height:100%;object-fit:cover;" onerror="this.parentElement.innerHTML='<div class=grid-icon>${fileIcon(e.name)}</div>'" />`;
    } else if (VIDEO_EXTS.has(ext)) {
      preview = `<div class="grid-icon"><i class="fas fa-file-video" style="color:#f472b6;"></i></div><div class="play-overlay"><i class="fas fa-play"></i></div>`;
    } else {
      preview = `<div class="grid-icon">${fileIcon(e.name)}</div>`;
    }

    const isMedia = MEDIA_EXTS.has(ext);
    const type = e.is_dir ? 'dir' : (isMedia ? 'media' : 'file');

    return `<div class="grid-item"
        data-drive-action="${type}"
        data-path="${esc(e.path)}"
        data-name="${esc(e.name)}"
        title="${esc(e.name)}\n${e.is_dir ? '' : formatSize(e.size)}">
      <div class="grid-thumb">${preview}</div>
      <div class="grid-label">${esc(e.name)}</div>
      <div class="grid-actions">
        ${e.is_dir ? `<button class="drive-btn-open" data-path="${esc(e.path)}" title="${window.t ? window.t('webui_drive_root_hint') : 'Open'}"><i class="fas fa-folder-open" style="color:#fbbf24;"></i></button>` : ''}
        ${!e.is_dir ? `<button class="drive-btn-dl" data-path="${esc(e.path)}" data-name="${esc(e.name)}" title="Download"><i class="fas fa-download" style="color:#38bdf8;"></i></button>` : ''}
        ${!e.is_dir && isEditable(e.name) ? `<button class="drive-btn-edit" data-path="${esc(e.path)}" title="${window.t ? window.t('webui_drive_edit') : 'Edit'}" style="color:var(--accent)"><i class="fas fa-pen"></i></button>` : ''}
        <button class="drive-btn-del" data-path="${esc(e.path)}" data-name="${esc(e.name)}" title="${window.t ? window.t('webui_conf_logs_delete') : 'Delete'}"><i class="fas fa-trash" style="color:#f87171;"></i></button>
      </div>
    </div>`;
  }).join('') + '</div>' + _moreButtonHtml(remaining);

  document.getElementById('file-scroll').innerHTML = html;
}

function _sortHeaderArrow(key) {
  if (sortKey !== key) return '<span class="sort-ind">↕</span>';
  return `<span class="sort-ind active">${sortAsc ? '↑' : '↓'}</span>`;
}

function _renderList(entries, remaining = 0) {
  const colName = window.t ? window.t('webui_chat_name') : 'Name';
  const colType = _trDrive('webui_drive_sort_type', 'Type', 'Tipo');
  const colSize = _trDrive('webui_drive_sort_size', 'Size', 'Dimensione');
  const colMod  = _isItalianUi() ? 'Modificato' : 'Modified';
  const colAct  = window.t ? window.t('webui_conf_logs_actions') : 'Actions';

  let html = `<table><thead><tr>
    <th onclick="sortBy('name')" class="${sortKey === 'name' ? 'sort-active' : ''}">${colName} ${_sortHeaderArrow('name')}</th>
    <th onclick="sortBy('type')" class="${sortKey === 'type' ? 'sort-active' : ''}">${colType} ${_sortHeaderArrow('type')}</th>
    <th onclick="sortBy('size')" class="${sortKey === 'size' ? 'sort-active' : ''}">${colSize} ${_sortHeaderArrow('size')}</th>
    <th onclick="sortBy('modified')" class="${sortKey === 'modified' ? 'sort-active' : ''}">${colMod} ${_sortHeaderArrow('modified')}</th>
    <th>${colAct}</th>
  </tr></thead><tbody>`;

  html += entries.map(e => {
    const ext = _fileExt(e.name);
    const sortExt = e.is_dir ? '' : _fileSortExt(e.name);
    const typeLabel = e.is_dir ? '—' : (sortExt ? sortExt.toUpperCase() : 'FILE');
    const isMedia = MEDIA_EXTS.has(ext);
    const type = e.is_dir ? 'dir' : (isMedia ? 'media' : 'file');

    return `<tr>
      <td class="name-cell" style="cursor:pointer;"
          data-drive-action="${type}"
          data-path="${esc(e.path)}"
          data-name="${esc(e.name)}">
        <span class="icon">${e.is_dir ? '<i class="fas fa-folder" style="color:#fbbf24;"></i>' : fileIcon(e.name)}</span>
        <span class="fname" title="${esc(e.name)}">${esc(e.name)}</span>
        ${e.is_dir ? '<span style="font-size:10px;color:var(--muted);margin-left:6px;"><i class="fas fa-chevron-right"></i></span>' : ''}
      </td>
      <td class="type-cell">${e.is_dir ? '—' : `<span class="type-badge">${esc(typeLabel)}</span>`}</td>
      <td class="size-cell">${e.is_dir ? '—' : formatSize(e.size)}</td>
      <td class="date-cell">${e.modified ? new Date(e.modified * 1000).toLocaleString() : '—'}</td>
      <td class="actions-cell">
        ${e.is_dir
          ? `<button class="drive-btn-open" data-path="${esc(e.path)}" title="Open"><i class="fas fa-folder-open" style="color:#fbbf24;"></i></button>`
          : `<button class="drive-btn-dl" data-path="${esc(e.path)}" data-name="${esc(e.name)}" title="Download"><i class="fas fa-download" style="color:#38bdf8;"></i></button>`}
        ${!e.is_dir && isEditable(e.name)
          ? `<button class="drive-btn-edit" data-path="${esc(e.path)}" title="${window.t ? window.t('webui_drive_edit') : 'Edit'}" style="color:var(--accent)"><i class="fas fa-pen"></i></button>`
          : ''}
        <button class="drive-btn-del" data-path="${esc(e.path)}" data-name="${esc(e.name)}" title="Delete"><i class="fas fa-trash" style="color:#f87171;"></i></button>
      </td>
    </tr>`;
  }).join('');

  html += '</tbody></table>' + _moreButtonHtml(remaining);
  document.getElementById('file-scroll').innerHTML = html;
}

function setTbody(html) {
  document.getElementById('file-tbody').innerHTML = html;
}

function updateStatusBar() {
  const dirs  = allEntries.filter(e => e.is_dir).length;
  const files = allEntries.filter(e => !e.is_dir).length;
  document.getElementById('sb-info').textContent =
    window.t ? window.t('webui_drive_dirs_files', {dirs, files}) : `${dirs} folders · ${files} files`;
}

// ── Event Delegation ─────────────────────────────────────────────────────────
// One listener on file-scroll handles ALL clicks/dblclicks via data-* attributes.
// Avoids ALL inline-JS escaping issues.

let _lastClickTime = 0;
let _lastClickPath = '';

function _installDriveEvents() {
  const scroll = document.getElementById('file-scroll');
  if (!scroll) return;

  // Use 'click' with manual double-click detection (more reliable than 'dblclick' in innerHTML)
  scroll.addEventListener('click', e => {
    // Action buttons (download, edit, delete, open-folder) — stop propagation
    const btnOpen = e.target.closest('.drive-btn-open');
    if (btnOpen) { navigateTo(btnOpen.dataset.path); return; }

    const btnDl = e.target.closest('.drive-btn-dl');
    if (btnDl) { downloadFile(btnDl.dataset.path); return; }

    const btnEdit = e.target.closest('.drive-btn-edit');
    if (btnEdit) { openEditor(btnEdit.dataset.path); return; }

    const btnDel = e.target.closest('.drive-btn-del');
    if (btnDel) { deleteItem(btnDel.dataset.path, btnDel.dataset.name); return; }

    // Item click — manual dblclick detection (300ms window)
    const item = e.target.closest('[data-drive-action]');
    if (!item) return;

    const now = Date.now();
    const path = item.dataset.path;
    const action = item.dataset.driveAction;

    if (now - _lastClickTime < 300 && _lastClickPath === path) {
      // DOUBLE CLICK
      _lastClickTime = 0;
      _lastClickPath = '';
      if (action === 'dir') {
        navigateTo(path);
      } else if (action === 'media') {
        _driveOpenSlideshow(path);
      } else {
        downloadFile(path);
      }
    } else {
      // SINGLE CLICK — preview code immediately when hybrid Code Panel is active
      _lastClickTime = now;
      _lastClickPath = path;
      const fname = item.dataset.name || path;
      if (action === 'file' && isCodePanelOpen() && isEditable(fname)) {
        document.querySelectorAll('#file-scroll tr.selected').forEach(r => r.classList.remove('selected'));
        const row = item.closest('tr') || item;
        if (row) row.classList.add('selected');
        openInCodePanel(path);
      }
    }
  });

  // Also handle breadcrumb nav clicks via delegation on path-bar
  const pathBar = document.getElementById('path-bar');
  if (pathBar) {
    pathBar.addEventListener('click', e => {
      const crumb = e.target.closest('[data-nav-path]');
      if (crumb) navigateTo(crumb.dataset.navPath);
    });
  }
}

// ── Built-in Drive Slideshow ─────────────────────────────────────────────────
// Lightweight viewer: keyboard arrows, filmstrip, download button, ESC to close.

function _buildDriveSlideshow() {
  if (document.getElementById('drive-slideshow')) return;

  const style = document.createElement('style');
  style.textContent = `
    #drive-slideshow {
      display: none; position: fixed; inset: 0; z-index: 10000;
      background: rgba(0,0,0,0.93);
      flex-direction: column; align-items: center; justify-content: center;
      animation: dss-fadein .2s ease;
    }
    #drive-slideshow.open { display: flex; }
    @keyframes dss-fadein { from{opacity:0} to{opacity:1} }

    #dss-main {
      position: relative; display: flex; align-items: center; justify-content: center;
      width: 100%; flex: 1; min-height: 0;
    }
    #dss-img {
      max-width: 90vw; max-height: 72vh; border-radius: 10px;
      object-fit: contain; box-shadow: 0 8px 60px #000c;
      transition: opacity .15s;
    }
    #dss-vid {
      max-width: 90vw; max-height: 72vh; border-radius: 10px;
      box-shadow: 0 8px 60px #000c; outline: none;
    }
    #dss-prev, #dss-next {
      position: absolute; top: 50%; transform: translateY(-50%);
      background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.15);
      color: #fff; font-size: 24px; padding: 10px 18px; border-radius: 10px;
      cursor: pointer; transition: background .2s; backdrop-filter: blur(4px); user-select: none;
    }
    #dss-prev:hover, #dss-next:hover { background: rgba(255,255,255,0.18); }
    #dss-prev { left: 18px; }
    #dss-next { right: 18px; }
    #dss-close {
      position: absolute; top: 14px; right: 18px;
      background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.15);
      color: #fff; font-size: 18px; padding: 5px 13px; border-radius: 8px; cursor: pointer;
    }
    #dss-close:hover { background: rgba(255,60,60,0.35); }
    #dss-counter {
      position: absolute; top: 14px; left: 50%; transform: translateX(-50%);
      color: rgba(255,255,255,0.7); font-size: 13px;
      background: rgba(0,0,0,0.4); padding: 4px 14px; border-radius: 20px;
    }
    #dss-name {
      color: rgba(255,255,255,0.55); font-size: 12px; margin-top: 8px;
      max-width: 80vw; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    #dss-strip {
      display: flex; gap: 8px; padding: 10px 16px; overflow-x: auto;
      max-width: 92vw; margin-top: 4px;
    }
    #dss-strip img {
      width: 56px; height: 56px; border-radius: 6px; object-fit: cover;
      cursor: pointer; opacity: .45; border: 2px solid transparent;
      transition: opacity .15s, border-color .15s; flex-shrink: 0;
    }
    #dss-strip img.active { opacity: 1; border-color: #fff; }
    #dss-strip img:hover { opacity: .8; }
    #dss-actions { display: flex; gap: 10px; margin-top: 6px; margin-bottom: 8px; }
    .dss-act-btn {
      background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.15);
      color: #fff; padding: 6px 16px; border-radius: 8px; cursor: pointer;
      font-size: 12px; transition: background .2s;
    }
    .dss-act-btn:hover { background: rgba(255,255,255,0.2); }
  `;
  document.head.appendChild(style);

  const modal = document.createElement('div');
  modal.id = 'drive-slideshow';
  modal.innerHTML = `
    <div id="dss-main">
      <button id="dss-close">✕</button>
      <div id="dss-counter"></div>
      <button id="dss-prev">‹</button>
      <img id="dss-img" src="" alt="" />
      <video id="dss-vid" controls autoplay style="display:none;"></video>
      <button id="dss-next">›</button>
    </div>
    <div id="dss-name"></div>
    <div id="dss-actions">
      <button class="dss-act-btn" id="dss-dl">⬇ Download</button>
    </div>
    <div id="dss-strip"></div>
  `;
  document.body.appendChild(modal);

  let _items = [], _idx = 0;

  function _dssShow(index) {
    if (!_items.length) return;
    _idx = (index + _items.length) % _items.length;
    const item = _items[_idx];
    const img = document.getElementById('dss-img');
    const vid = document.getElementById('dss-vid');
    const isVid = VIDEO_EXTS.has(_fileExt(item.name));
    if (isVid) {
      img.style.display = 'none'; img.src = '';
      vid.style.display = ''; vid.src = item.url; vid.play().catch(() => {});
    } else {
      vid.style.display = 'none'; vid.pause(); vid.src = '';
      img.style.display = ''; img.style.opacity = '0';
      img.src = item.url;
      img.onload = () => { img.style.opacity = '1'; };
    }
    document.getElementById('dss-name').textContent = item.name;
    document.getElementById('dss-counter').textContent = `${_idx + 1} / ${_items.length}`;
    document.querySelectorAll('#dss-strip img').forEach((t, i) => {
      t.classList.toggle('active', i === _idx);
      if (i === _idx) t.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    });
  }

  window._driveOpenSlideshow = function(startPath) {
    const mediaEntries = allEntries.filter(e => !e.is_dir && MEDIA_EXTS.has(_fileExt(e.name)));
    if (!mediaEntries.length) return;
    _items = mediaEntries.map(e => ({
      name: e.name,
      path: e.path,
      url: `/drive/api/view?path=${encodeURIComponent(e.path)}`
    }));
    const strip = document.getElementById('dss-strip');
    strip.innerHTML = '';
    _items.forEach((item, i) => {
      const th = document.createElement('img');
      th.src = item.url;
      th.title = item.name;
      th.onerror = () => { th.style.display = 'none'; };
      th.onclick = () => _dssShow(i);
      strip.appendChild(th);
    });
    const startIdx = _items.findIndex(it => it.path === startPath);
    _dssShow(startIdx >= 0 ? startIdx : 0);
    modal.classList.add('open');
  };

  document.getElementById('dss-close').onclick = () => {
    modal.classList.remove('open');
    document.getElementById('dss-vid').pause();
  };
  document.getElementById('dss-prev').onclick = () => _dssShow(_idx - 1);
  document.getElementById('dss-next').onclick = () => _dssShow(_idx + 1);
  modal.addEventListener('click', e => {
    if (e.target === modal) { modal.classList.remove('open'); document.getElementById('dss-vid').pause(); }
  });
  document.getElementById('dss-dl').onclick = () => {
    if (!_items[_idx]) return;
    downloadFile(_items[_idx].path);
  };
  document.addEventListener('keydown', e => {
    if (!modal.classList.contains('open')) return;
    if (e.key === 'ArrowLeft')  _dssShow(_idx - 1);
    if (e.key === 'ArrowRight') _dssShow(_idx + 1);
    if (e.key === 'Escape') { modal.classList.remove('open'); document.getElementById('dss-vid').pause(); }
  });
}

// ── Tree ─────────────────────────────────────────────────────────────────────

function renderTree() {
  const root = document.getElementById('tree-root');
  let treeBase = '';
  if (Object.keys(treeData).length > 0) {
    treeBase = Object.keys(treeData).reduce((a, b) => a.length <= b.length ? a : b);
  }
  root.innerHTML = buildTreeHTML(treeBase, 0);
  const el = document.getElementById('tn-' + pathId(currentPath));
  if (el) { el.classList.add('active'); el.scrollIntoView({ block: 'nearest' }); }
}

function buildTreeHTML(path, depth) {
  const dirs = treeData[path] || [];
  if (!dirs.length && path !== '' && !Object.prototype.hasOwnProperty.call(treeData, path)) return '';
  let html = '';
  dirs.forEach(d => {
    const id       = 'tn-' + pathId(d.path);
    const isLoaded = Object.prototype.hasOwnProperty.call(treeData, d.path);
    const hasKids  = isLoaded ? treeData[d.path].length > 0 : true;
    const toggle   = hasKids ? (isLoaded ? '▾' : '▸') : '·';
    html += `
      <div class="tree-node" id="${id}" style="--depth:${depth}"
           data-nav-path="${esc(d.path)}" onclick="treeNodeClick(event, '${esc(d.path)}')">
        <span class="toggle">${toggle}</span>
        <span class="icon">📁</span>
        <span class="label" title="${esc(d.name)}">${esc(d.name)}</span>
      </div>`;
    if (isLoaded && treeData[d.path].length > 0) {
      html += `<div class="tree-children">${buildTreeHTML(d.path, depth + 1)}</div>`;
    }
  });
  return html;
}

async function treeNodeClick(event, path) {
  event.stopPropagation();
  if (Object.prototype.hasOwnProperty.call(treeData, path)) { navigateTo(path); return; }
  await loadDir(path);
}

function showMkdirModal() {
  const dest = currentPath ? `/${currentPath.replace(/\\/g, '/')}` : '/  (root)';
  document.getElementById('mkdir-path-hint').textContent = dest;
  document.getElementById('mkdir-name').value = '';
  document.getElementById('mkdir-modal').classList.add('show');
  setTimeout(() => document.getElementById('mkdir-name').focus(), 50);
}
function closeMkdirModal() { document.getElementById('mkdir-modal').classList.remove('show'); }
