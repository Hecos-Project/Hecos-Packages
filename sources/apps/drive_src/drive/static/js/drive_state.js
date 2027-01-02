// ─── Global State ────────────────────────────────────────────────────────────

let currentPath = "";        // currently visible directory (relative to drive root)
let allEntries  = [];        // all entries for the current directory
const _DRIVE_VALID_SORT_KEYS = new Set(["name", "size", "modified", "type"]);
let sortKey     = "name";
let sortAsc     = true;
try {
  const _savedSortKey = localStorage.getItem("hecos_drive_sort_key");
  const _savedSortAsc = localStorage.getItem("hecos_drive_sort_asc");
  if (_savedSortKey && _DRIVE_VALID_SORT_KEYS.has(_savedSortKey)) {
    sortKey = _savedSortKey;
  }
  if (_savedSortAsc === "true" || _savedSortAsc === "false") {
    sortAsc = _savedSortAsc === "true";
  }
} catch (_) {}
let treeData    = {};        // path → [dir entries], lazy cache

let currentRootLabel = "";   // e.g. "C:/"  – set from API response
let currentAbsPath   = "";   // full absolute path of current dir
