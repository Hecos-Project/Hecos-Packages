// ─── Initialization ────────────────────────────────────────────────────────────

function initDropzone() {
  const zone = document.getElementById("dropzone");
  if (!zone) return;
  zone.addEventListener("dragover",  e => { e.preventDefault(); zone.classList.add("drag-over"); });
  zone.addEventListener("dragleave", ()  => zone.classList.remove("drag-over"));
  zone.addEventListener("drop", e => {
    e.preventDefault(); zone.classList.remove("drag-over");
    uploadFiles(e.dataTransfer.files);
  });
}

document.addEventListener("DOMContentLoaded", () => {
  initDropzone();
  const urlParams = new URLSearchParams(window.location.search);
  const startRoot = urlParams.get("root") || "";
  
  if (typeof loadDir === "function") {
    loadDir(startRoot); 
  }
  if (typeof loadDrives === "function") {
    loadDrives(); 
  }
  if (typeof loadQuickLinks === "function") {
    loadQuickLinks(); // Load quick links on startup
  }

  let _watchTimer = null;
  const _scheduleWatch = (delayMs) => {
    if (_watchTimer) clearTimeout(_watchTimer);
    _watchTimer = setTimeout(_runWatchTick, delayMs);
  };
  const _nextWatchDelay = () => {
    const isMobile = window.matchMedia && window.matchMedia("(max-width: 768px)").matches;
    const slow = typeof window._lastDriveListMs === "number" && window._lastDriveListMs > 800;
    if (slow) return 12000;
    return isMobile ? 6000 : 2500;
  };
  const _runWatchTick = async () => {
    if (document.visibilityState === "visible") {
      if (typeof checkDirSignatureAndSync === "function") {
        await checkDirSignatureAndSync();
      } else if (typeof silentRefreshCurrentDir === "function") {
        await silentRefreshCurrentDir();
      }
    }
    _scheduleWatch(_nextWatchDelay());
  };
  const _silentSync = () => {
    if (document.visibilityState !== "visible") return;
    if (typeof checkDirSignatureAndSync === "function") {
      checkDirSignatureAndSync();
    } else if (typeof silentRefreshCurrentDir === "function") {
      silentRefreshCurrentDir();
    }
  };
  _scheduleWatch(_nextWatchDelay());
  window.addEventListener("focus", _silentSync);
  document.addEventListener("visibilitychange", _silentSync);

  try {
    if (typeof BroadcastChannel !== "undefined") {
      const ch = new BroadcastChannel("hecos_workspace_bus");
      ch.onmessage = (ev) => {
        if (ev && ev.data && ev.data.type === "wr_files_changed" && typeof silentRefreshCurrentDir === "function") {
          silentRefreshCurrentDir();
        }
      };
    }
  } catch (e) {}
  window.addEventListener("storage", (ev) => {
    if (ev.key !== "hecos_workspace_bus_event" || !ev.newValue) return;
    try {
      const msg = JSON.parse(ev.newValue);
      if (msg && msg.type === "wr_files_changed" && typeof silentRefreshCurrentDir === "function") {
        silentRefreshCurrentDir();
      }
    } catch (e) {}
  });
});
