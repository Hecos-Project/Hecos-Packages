// ─── API & Core Actions ──────────────────────────────────────────────────────

let _loadDirAbort = null;
let _currentDirSig = "";
window._lastDriveListMs = 0;

function _parentPathOf(p) {
  const clean = String(p || "").replace(/\\/g, "/");
  if (!clean || clean === "/" || /^[a-zA-Z]:\/?$/.test(clean)) return "";
  const parts = clean.split("/").filter(Boolean);
  parts.pop();
  if (clean.includes(":/")) {
    return parts.length === 1 ? parts[0] + "/" : parts.join("/");
  }
  return parts.join("/");
}

async function loadDir(path, opts) {
  const _opts = opts || {};
  currentPath = path;
  if (typeof closeSortMenu === "function") closeSortMenu();
  if (_loadDirAbort) {
    try { _loadDirAbort.abort(); } catch (_) {}
  }
  _loadDirAbort = new AbortController();
  const signal = _loadDirAbort.signal;
  // Show loading state that works in both list and grid modes
  const msgLoading = window.t ? window.t('webui_conf_msg_loading') : 'Loading...';
  document.getElementById('file-scroll').innerHTML =
    `<table><tbody><tr class="empty-row"><td colspan="5"><i class="fas fa-spinner fa-spin" style="margin-right:6px;"></i>${msgLoading}</td></tr></tbody></table>`;

  const t0 = performance.now();
  try {
    const res  = await fetch(`/drive/api/list?path=${encodeURIComponent(path)}`, { signal });
    const data = await res.json();
    window._lastDriveListMs = Math.round(performance.now() - t0);

    if (!data.ok) {
      if (res.status === 404 && _opts.fromRecent && typeof removeRecentFolder === "function") {
        removeRecentFolder(path);
      }
      showMsg(data.error || "Error", "err");
      if (res.status === 404 && path) {
        const parent = _parentPathOf(path);
        if (parent !== path) loadDir(parent);
      }
      return;
    }

    allEntries = data.entries;
    _currentDirSig = "";

    // Store absolute path context
    currentAbsPath   = data.abs_path   || "";
    currentRootLabel = data.root_label || "";

    // Track in Recent Folders
    if (typeof recordRecentFolder === "function" && currentAbsPath) {
      recordRecentFolder(path, currentAbsPath, currentRootLabel);
    }

    // Store dirs in tree cache for this path
    treeData[path] = data.entries.filter(e => e.is_dir);

    renderBreadcrumb(data.breadcrumb || [], data.root_label || "");
    renderTable();
    updateLocationBar(path, data.entries, data.abs_path, data.root_label);

    // Sync drive-select dropdown if it exists
    const sel = document.getElementById("drive-select");
    if (sel && currentRootLabel) {
      const curRoot = currentRootLabel.replace(/\\/g, "/").toLowerCase();
      for (const opt of sel.options) {
        const optRoot = opt.value.replace(/\\/g, "/").toLowerCase();
        if (curRoot.startsWith(optRoot.substring(0, 3)) || optRoot.startsWith(curRoot.substring(0, 3))) {
          opt.selected = true;
          break;
        }
      }
    }

    // Rebuild the entire tree from what we know
    renderTree();

    if (window.searchUpdateScope) window.searchUpdateScope();

  } catch (e) {
    if (e && e.name === 'AbortError') return;
    showMsg("Errore di rete: " + e, "err");
    setTbody(`<tr class="empty-row"><td colspan="5">${e}</td></tr>`);
  }
}

let _isSilentRefreshingDrive = false;
let _isCheckingDriveSig = false;

function _computeEntriesSig(entries) {
  if (!Array.isArray(entries)) return '';
  return entries
    .map((e) => `${e.name}|${e.is_dir ? 1 : 0}|${e.size ?? ''}|${e.modified ?? ''}`)
    .sort()
    .join('\n');
}

async function checkDirSignatureAndSync() {
  if (_isCheckingDriveSig || _isSilentRefreshingDrive) return;
  const searchPanel = document.getElementById('search-results-panel');
  if (searchPanel && !searchPanel.classList.contains('hidden')) return;
  _isCheckingDriveSig = true;
  const watchedPath = currentPath;
  const t0 = performance.now();
  try {
    const res = await fetch(`/drive/api/sig?path=${encodeURIComponent(watchedPath)}`, { cache: 'no-store' });
    window._lastDriveListMs = Math.round(performance.now() - t0);
    if (watchedPath !== currentPath) return;

    if (res.status === 404) {
      showMsg("Folder moved or deleted externally — returning to parent.", "err");
      if (typeof removeRecentFolder === "function") removeRecentFolder(currentAbsPath || watchedPath);
      const parent = _parentPathOf(watchedPath);
      loadDir(parent);
      return;
    }
    if (!res.ok) return;
    const data = await res.json();
    if (!data || !data.ok || !data.sig) return;
    if (!_currentDirSig) {
      _currentDirSig = data.sig;
      return;
    }
    if (data.sig !== _currentDirSig) {
      _currentDirSig = data.sig;
      await silentRefreshCurrentDir();
    }
  } catch (e) {
  } finally {
    _isCheckingDriveSig = false;
  }
}

async function manualRefreshDrive() {
  const btn = document.getElementById("btn-drive-refresh");
  const icon = btn ? btn.querySelector("i") : null;
  if (icon) icon.classList.add("fa-spin");
  try {
    _currentDirSig = "";
    await silentRefreshCurrentDir(true);
    await checkDirSignatureAndSync();
  } finally {
    if (icon) setTimeout(() => icon.classList.remove("fa-spin"), 280);
  }
}

async function silentRefreshCurrentDir(force = false) {
  if (_isSilentRefreshingDrive) return;
  const searchPanel = document.getElementById('search-results-panel');
  if (searchPanel && !searchPanel.classList.contains('hidden')) return;
  _isSilentRefreshingDrive = true;
  const watchedPath = currentPath;
  try {
    const res = await fetch(`/drive/api/list?path=${encodeURIComponent(watchedPath)}`, { cache: 'no-store' });
    if (watchedPath !== currentPath) return;
    if (res.status === 404) {
      showMsg("Folder moved or deleted externally — returning to parent.", "err");
      loadDir(_parentPathOf(watchedPath));
      return;
    }
    if (!res.ok) return;
    const data = await res.json();
    if (!data || !data.ok || !Array.isArray(data.entries)) return;
    if (!force && _computeEntriesSig(data.entries) === _computeEntriesSig(allEntries)) return;

    allEntries = data.entries;
    currentAbsPath = data.abs_path || currentAbsPath;
    currentRootLabel = data.root_label || currentRootLabel;
    treeData[watchedPath] = data.entries.filter((e) => e.is_dir);

    renderBreadcrumb(data.breadcrumb || [], data.root_label || "");
    renderTable();
    updateLocationBar(watchedPath, data.entries, data.abs_path, data.root_label);
    renderTree();
  } catch (e) {
  } finally {
    _isSilentRefreshingDrive = false;
  }
}

function navigateTo(path, opts) { loadDir(path, opts); }

function goUp() {
  if (!currentPath) return; // already at default root
  if (currentPath.match(/^[a-zA-Z]:\/?$/) || currentPath === "/") return; // already at absolute root

  const parts = currentPath.replace(/\\/g, "/").split("/").filter(Boolean);
  if (currentPath.includes(":/")) {
    parts.pop();
    loadDir(parts.length === 1 ? parts[0] + "/" : parts.join("/"));
  } else {
    parts.pop();
    loadDir(parts.join("/"));
  }
}

function goRoot() {
  let base = "";
  if (currentPath && currentPath.includes(":/")) {
    base = currentPath.split("/")[0] + "/";
  } else if (currentPath && currentPath.startsWith("/")) {
    base = "/";
  }
  loadDir(base);
}

async function loadDrives() {
  try {
    const res  = await fetch("/drive/api/drives");
    const data = await res.json();
    if (!data.ok || !data.drives || !data.drives.length) return;

    const tool = document.getElementById("toolbar");
    let sel    = document.getElementById("drive-select");
    if (!sel) {
      sel = document.createElement("select");
      sel.id = "drive-select";
      tool.insertBefore(sel, tool.children[2]); // after ⬆ button
    } else {
      sel.innerHTML = ""; // Clear existing options
    }
    sel.title  = window.t ? window.t('webui_drive_drive_sel_hint') : "Change drive";
    sel.style.cssText = `
      background: var(--bg2);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 5px;
      padding: 3px 8px;
      font-family: inherit;
      font-size: 12px;
      cursor: pointer;
      margin-right: 6px;
      outline: none;
    `;

    data.drives.forEach(d => {
      const opt   = document.createElement("option");
      opt.value   = d.path;
      opt.textContent = `💾 ${d.letter}: — ${d.label}  (${d.free_gb} GB liberi)`;
      sel.appendChild(opt);
    });

    sel.addEventListener('change', async () => {
      treeData = {};  // reset tree cache when switching drive
      window.location.href = `/drive?root=${encodeURIComponent(sel.value)}`;
    });

    // Pre-select current drive if we know it
    if (currentRootLabel) {
      const curRoot = currentRootLabel.replace(/\\/g, "/").toLowerCase();
      for (const opt of sel.options) {
        const optRoot = opt.value.replace(/\\/g, "/").toLowerCase();
        if (curRoot.startsWith(optRoot.substring(0, 3)) || optRoot.startsWith(curRoot.substring(0, 3))) {
          opt.selected = true;
          break;
        }
      }
    }
  } catch (e) {
    console.warn("[Drive] Could not load drive list:", e);
  }
}

async function uploadFiles(files) {
  if (!files || !files.length) return;

  const progWrap = document.getElementById("upload-progress");
  const bar      = document.getElementById("upload-bar");
  const label    = document.getElementById("upload-label");
  progWrap.style.display = "block";
  bar.value = 0;

  const dest = currentPath ? `/${currentPath.replace(/\\/g, "/")}` : "/";
  const loadingMsg = window.t ? window.t('webui_conf_msg_loading') : 'Loading...';
  label.textContent = `${loadingMsg} ${dest} ...`;

  const fd = new FormData();
  fd.append("path", currentPath);
  Array.from(files).forEach(f => fd.append("files[]", f));

  try {
    await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/drive/api/upload");
      xhr.upload.onprogress = e => {
        if (e.lengthComputable) {
          const pct = Math.round(e.loaded / e.total * 100);
          bar.value = pct;
          label.textContent = `${pct}%  —  ${formatSize(e.loaded)} / ${formatSize(e.total)}  →  ${dest}`;
        }
      };
      xhr.onload  = () => { const d = JSON.parse(xhr.responseText); d.ok ? resolve(d) : reject(new Error(d.error)); };
      xhr.onerror = () => reject(new Error("Errore di rete."));
      xhr.send(fd);
    });

    bar.value = 100;
    const okMsg = window.t ? window.t('webui_drive_upload_ok') : 'Upload completed!';
    label.textContent = `✅ ${okMsg}`;
    showMsg(`✅ ${files.length} ${window.t ? window.t('webui_chat_files') : 'files'} ${window.t ? window.t('webui_drive_upload_ok') : 'uploaded'} ${dest}`, "ok");
    setTimeout(() => { progWrap.style.display = "none"; }, 2500);
    loadDir(currentPath);
  } catch (e) {
    showMsg("❌ " + e.message, "err");
    progWrap.style.display = "none";
  }
  document.getElementById("file-input").value = "";
}

function downloadFile(path) {
  const a = document.createElement("a");
  a.href = `/drive/api/download?path=${encodeURIComponent(path)}`;
  a.download = "";
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
}

async function deleteItem(path, name) {
  const confirmMsg = window.t ? window.t('webui_drive_delete_confirm', {name}) : `Delete ${name}?`;
  if (!confirm(confirmMsg)) return;
  try {
    const res  = await fetch(`/drive/api/delete?path=${encodeURIComponent(path)}`, { method: "DELETE" });
    const data = await res.json();
    if (data.ok) {
      showMsg(`🗑️ "${name}" eliminato.`, "ok");
      // Invalidate tree cache of parent + current
      const parent = path.replace(/\\/g, "/").split("/").slice(0, -1).join("/");
      delete treeData[parent];
      delete treeData[path];
      loadDir(currentPath);
    } else { showMsg("❌ " + data.error, "err"); }
  } catch (e) { showMsg("Errore di rete: " + e, "err"); }
}

async function confirmMkdir() {
  const name = document.getElementById("mkdir-name").value.trim();
  if (!name) return;
  closeMkdirModal();
  try {
    const res  = await fetch("/drive/api/mkdir", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: currentPath, name })
    });
    const data = await res.json();
    if (data.ok) {
      const successMsg = window.t ? window.t('webui_drive_mkdir_success', {name, path: currentPath || "/"}) : `Folder created`;
      showMsg(`📁 ${successMsg}`, "ok");
      delete treeData[currentPath]; // invalidate cache → tree will expand on next load
      loadDir(currentPath);
    } else { showMsg("❌ " + data.error, "err"); }
  } catch (e) { showMsg("Errore di rete: " + e, "err"); }
}
