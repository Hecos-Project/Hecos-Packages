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

  const _silentSync = () => {
    if (document.visibilityState === "visible" && typeof silentRefreshCurrentDir === "function") {
      silentRefreshCurrentDir();
    }
  };
  setInterval(_silentSync, 3000);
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
