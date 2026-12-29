"""
Hecos Document Reader — Main Plugin Entry Point (main.py)
Provides LLM tools and HDCS Direct Slash Commands for opening any document, Markdown file,
source code file, or arbitrary text in the browser Document Reader & Floating Mini-Player.

LLM Tools & Direct Slash Commands:
  - /read [file_or_query]     -> read_document(path)
  - /read_text <text>         -> read_text(text)
  - /stop_reading             -> stop_reading()
  - /read_list                -> list_documents(folder)
"""

import os
import sys
import re
from typing import Optional, List, Tuple

try:
    from hecos.core.logging import logger
except ImportError:
    class _L:
        def info(self, *a): print("[DOCUMENT_READER]", *a)
        def error(self, *a): print("[DOCUMENT_READER ERR]", *a)
        def debug(self, *a, **kw): pass
        def warning(self, *a): print("[DOCUMENT_READER WARN]", *a)
    logger = _L()


TAG = "DOCUMENT_READER"

SUPPORTED_EXTS = (
    ".pdf", ".txt", ".md", ".markdown", ".mdx", ".html", ".htm", ".docx",
    ".py", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx",
    ".json", ".jsonc", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf",
    ".css", ".scss", ".sh", ".bat", ".cmd", ".ps1", ".sql", ".xml", ".csv", ".log",
    ".c", ".h", ".cpp", ".hpp", ".cs", ".go", ".rs", ".java", ".kt", ".rb", ".php", ".lua",
)

BINARY_BLOCK_EXTS = {
    ".exe", ".dll", ".so", ".dylib", ".bin", ".dat", ".db", ".sqlite", ".sqlite3",
    ".pyc", ".pyo", ".pyd", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico",
    ".mp3", ".wav", ".ogg", ".flac", ".mp4", ".mkv", ".avi", ".mov", ".webm",
    ".zip", ".rar", ".7z", ".tar", ".gz", ".hpkg", ".onnx", ".pt", ".safetensors", ".gguf",
}


class DocumentReaderTools:
    tag      = TAG
    desc     = "Universal document, Markdown, code, and text reader with TTS, floating mini-player, and global selection hotkey."
    icon     = "📖"
    category = "DOCUMENTS"

    def __new__(cls, *args, **kwargs):
        if not hasattr(sys, "_hecos_docreader_tools"):
            instance = super(DocumentReaderTools, cls).__new__(cls)
            instance._is_initialized = False
            setattr(sys, "_hecos_docreader_tools", instance)
        return getattr(sys, "_hecos_docreader_tools")

    def __init__(self, config=None):
        if getattr(self, "_is_initialized", False):
            if config:
                self._cfg.update(config)
            return
        self._is_initialized = True
        self._cfg = config or {}

        # ── HDCS Direct Slash Commands ──────────────────────────────────────
        self.slash_commands = [
            {
                "id": "read",
                "aliases": ["/read", "/leggi", "/reader", "/docreader", "/leggi_documento"],
                "description": "Apre e legge un documento, Markdown o codice nel Document Reader",
                "usage": "/read [percorso o nome file]",
                "example": "/read README.md",
                "icon": "📖",
                "category": "DOCUMENTS",
                "method": "read_document",
                "requires_args": False,
            },
            {
                "id": "read_text",
                "aliases": ["/read_text", "/speak_text", "/leggi_testo"],
                "description": "Legge ad alta voce un testo qualsiasi tramite il TTS del Document Reader / Mini-Player",
                "usage": "/read_text <testo da leggere>",
                "example": "/read_text Benvenuto nel nuovo lettore universale di Hecos.",
                "icon": "🎧",
                "category": "DOCUMENTS",
                "method": "read_text",
                "requires_args": True,
            },
            {
                "id": "stop_reading",
                "aliases": ["/stop_reading", "/ferma_lettura", "/stop_doc", "/stop_reader"],
                "description": "Interrompe la lettura vocale attiva nel Document Reader o Mini-Player",
                "usage": "/stop_reading",
                "example": "/stop_reading",
                "icon": "⏹️",
                "category": "DOCUMENTS",
                "method": "stop_reading",
                "requires_args": False,
            },
            {
                "id": "read_list",
                "aliases": ["/read_list", "/doc_list", "/lista_lettura"],
                "description": "Elenca i documenti disponibili da leggere con il Document Reader",
                "usage": "/read_list",
                "example": "/read_list",
                "icon": "📑",
                "category": "DOCUMENTS",
                "method": "list_documents",
                "requires_args": False,
            },
        ]

    def __call__(self):
        return self

    # ── Folder & Path Discovery ──────────────────────────────────────────────
    def _get_candidate_folders(self) -> List[str]:
        """Returns standard directories where readable documents or code might be stored."""
        candidates = []
        seen = set()

        def _add(p):
            if not p:
                return
            norm = os.path.normcase(os.path.abspath(p))
            if norm not in seen and os.path.isdir(norm):
                seen.add(norm)
                candidates.append(p)

        _add(self._cfg.get("last_folder"))
        _add(self._cfg.get("documents_dir"))

        base_hecos = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".."))
        _add(os.path.join(base_hecos, "hecos", "media", "documents"))
        _add(os.path.join(base_hecos, "hecos", "media", "action_plans"))
        _add(os.path.join(base_hecos, "hecos", "media", "workspace"))
        _add(os.path.join(base_hecos, "documents"))
        _add(r"C:\Hecos\hecos\media\documents")

        ag_brain = os.path.expanduser(os.path.join("~", ".gemini", "antigravity", "brain"))
        if os.path.isdir(ag_brain):
            try:
                conv_dirs = sorted(
                    (
                        os.path.join(ag_brain, d)
                        for d in os.listdir(ag_brain)
                        if os.path.isdir(os.path.join(ag_brain, d)) and not d.startswith(".")
                    ),
                    key=lambda p: os.path.getmtime(p),
                    reverse=True,
                )
                for cd in conv_dirs[:3]:
                    _add(cd)
            except Exception:
                pass

        return candidates

    def _is_readable_file(self, filepath: str) -> bool:
        if not os.path.isfile(filepath):
            return False
        ext = os.path.splitext(filepath)[1].lower()
        if ext in BINARY_BLOCK_EXTS:
            return False
        if ext in SUPPORTED_EXTS:
            return True
        # Allow extensionless or unfamiliar text files if non-binary
        try:
            with open(filepath, "rb") as f:
                sample = f.read(4096)
            if sample.startswith((b"\xff\xfe", b"\xfe\xff")):
                return True
            return b"\x00" not in sample
        except Exception:
            return False

    def _resolve_document_path(self, query: str = "") -> Tuple[Optional[str], List[str]]:
        query = (query or "").strip()
        all_files = []
        folders = self._get_candidate_folders()

        seen_fnames = set()
        for folder in folders:
            if not os.path.isdir(folder):
                continue
            try:
                entries = os.listdir(folder)
            except Exception:
                continue
            for fname in entries:
                full_cand = os.path.join(folder, fname)
                if not os.path.isfile(full_cand):
                    continue
                f_lower = fname.lower()
                if f_lower in seen_fnames:
                    continue
                if any(f_lower.endswith(ext) for ext in SUPPORTED_EXTS):
                    seen_fnames.add(f_lower)
                    all_files.append((folder, fname))

        if not query:
            return None, [fname for _, fname in all_files]

        clean_q = query.strip("\"' ")
        if os.path.isfile(clean_q):
            return os.path.abspath(clean_q), [fname for _, fname in all_files]

        for folder, fname in all_files:
            if fname.lower() == clean_q.lower():
                return os.path.join(folder, fname), [fn for _, fn in all_files]

        q_lower = clean_q.lower()
        for folder, fname in all_files:
            if q_lower in fname.lower():
                return os.path.join(folder, fname), [fn for _, fn in all_files]

        stop_words = {
            "il", "lo", "la", "i", "gli", "le", "un", "uno", "una",
            "di", "a", "da", "in", "con", "su", "per", "tra", "fra",
            "del", "dello", "della", "dei", "degli", "delle",
            "numero", "n", "num", "leggi", "leggimi", "apri", "entra",
            "cartella", "documento", "file", "read", "open", "the", "and", "in",
        }
        tokens = [t for t in re.split(r"[\s_\-\.]+", q_lower) if t and t not in stop_words]

        scored = []
        for folder, fname in all_files:
            f_norm = fname.lower()
            score = sum(10 for t in tokens if t in f_norm)
            if score > 0:
                scored.append((score, os.path.join(folder, fname)))

        if scored:
            scored.sort(key=lambda x: x[0], reverse=True)
            return scored[0][1], [fn for _, fn in all_files]

        return None, [fn for _, fn in all_files]

    # ── LLM Tool / Slash Command: list_documents ─────────────────────────────
    def list_documents(self, folder: str = "") -> str:
        """
        List readable documents and code files available in the documents library or specified folder.
        """
        folders = [folder] if folder and os.path.isdir(folder) else self._get_candidate_folders()[:3]
        all_found = []

        seen_paths = set()
        for fld in folders:
            if not os.path.isdir(fld):
                continue
            try:
                entries = os.listdir(fld)
            except Exception:
                continue
            for fname in entries:
                full_p = os.path.join(fld, fname)
                if not os.path.isfile(full_p):
                    continue
                norm_p = os.path.normcase(os.path.abspath(full_p))
                if norm_p in seen_paths:
                    continue
                f_lower = fname.lower()
                if any(f_lower.endswith(ext) for ext in SUPPORTED_EXTS):
                    seen_paths.add(norm_p)
                    try:
                        sz = os.path.getsize(full_p)
                        sz_str = f"{sz / 1024:.1f} KB" if sz < 1048576 else f"{sz / 1048576:.1f} MB"
                    except Exception:
                        sz_str = "N/A"
                    ext = os.path.splitext(fname)[1].upper().replace(".", "") or "TXT"
                    all_found.append((fname, ext, sz_str, full_p))

        if not all_found:
            return "📁 No readable documents found in the library (`hecos/media/documents`)."

        lines = [
            "### 📁 Available Documents for Reading\n",
            "| Document | Format | Size |",
            "| :--- | :---: | :---: |",
        ]
        for fname, ext, sz_str, _ in sorted(all_found, key=lambda x: x[0].lower())[:40]:
            lines.append(f"| **{fname}** | `{ext}` | {sz_str} |")

        lines.append("\n💡 *Use `/read <name_or_path>` to open any document, Markdown, or source code file.*")
        return "\n".join(lines)

    # ── LLM Tool / Slash Command: read_document ──────────────────────────────
    def read_document(self, path: str = "") -> str:
        """
        Open any document (PDF, Markdown, DOCX, HTML, source code, or plain text) in the Document Reader with TTS.
        If path is omitted, opens the Document Reader home & file selector.
        """
        query = (path or "").strip()

        if not query:
            listing = self.list_documents()
            return f"{listing}\n\n<docreader-picker></docreader-picker>"

        resolved_path, _ = self._resolve_document_path(query)
        if not resolved_path:
            listing = self.list_documents()
            return f"❌ File not found for query: **\"{query}\"**.\n\n{listing}"

        if not self._is_readable_file(resolved_path):
            ext = os.path.splitext(resolved_path)[1].lower()
            return f"❌ Binary or unsupported file format: `{ext or 'binary'}`."

        filename = os.path.basename(resolved_path)
        safe_path = resolved_path.replace("\\", "/")

        try:
            from hecos.core.events import bus as event_bus
            event_bus.emit(
                "document_reader.read",
                payload={
                    "title": str(filename),
                    "filename": str(filename),
                    "path": str(safe_path),
                },
                source="HPM_DOCUMENT_READER",
                severity="info",
                offline_safe=False,
            )
        except Exception:
            pass

        return (
            f"📖 Opening **{filename}** in Document Reader.\n\n"
            f"<docreader-open path=\"{safe_path}\"></docreader-open>\n"
            f"[DOCREADER:open:{safe_path}]"
        )

    # ── LLM Tool / Slash Command: read_text ──────────────────────────────────
    def read_text(self, text: str = "") -> str:
        """
        Read arbitrary text aloud using Document Reader's configured TTS voice and Floating Mini-Player.
        """
        cleaned = (text or "").strip()
        if not cleaned:
            return "❌ Please provide text to read aloud."

        try:
            from hecos.modules.web_ui.server import get_state_manager
            sm = get_state_manager()
            if sm is not None:
                sm.add_event("docreader_speak", {"text": cleaned, "source": "command"})
        except Exception as exc:
            logger.debug(f"[DocReader] read_text SSE broadcast skipped: {exc}")

        preview = cleaned[:100] + ("…" if len(cleaned) > 100 else "")
        return f"🎧 Reading text aloud: *\"{preview}\"*"

    # ── LLM Tool / Slash Command: stop_reading ───────────────────────────────
    def stop_reading(self) -> str:
        """Stop the current TTS reading session in Document Reader and Mini-Player."""
        try:
            from hecos.modules.web_ui.server import get_state_manager
            sm = get_state_manager()
            if sm is not None:
                sm.add_event("docreader_stop", {"source": "command"})
        except Exception:
            pass
        return (
            "⏹️ Document Reader playback stopped.\n\n"
            "<docreader-stop></docreader-stop>\n"
            "[DOCREADER:stop]"
        )


# ── Module-level exports required by Hecos plugin loader ────────────────────

_instance = None


def get_plugin():
    global _instance
    if _instance is None:
        _instance = DocumentReaderTools()
    return _instance


tools = get_plugin()


def on_load(cfg_mgr=None, **kwargs):
    config = {}
    if cfg_mgr:
        try:
            config = cfg_mgr.get_plugin_config(TAG) or {}
        except Exception:
            pass
    global _instance, tools
    _instance = DocumentReaderTools(config)
    tools = _instance

    try:
        app = getattr(sys, "hecos_flask_app", None)
        if app:
            plugin_root = os.path.dirname(os.path.abspath(__file__))
            routes_path = os.path.join(plugin_root, "web", "routes.py")
            spec = importlib.util.spec_from_file_location("_hecos_docreader_web_routes", routes_path)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            mod.init_plugin_routes(app, cfg_mgr, plugin_root, logger)
    except Exception as e:
        logger.debug(f"[DocReader] Route registration in on_load deferred: {e}")

    logger.info("[DocReader] Plugin v1.3.2 loaded.")
    return _instance


import importlib.util


def info():
    return {
        "tag": TAG,
        "name": "Hecos Document Reader",
        "version": "1.3.2",
        "description": "Universal document, Markdown, code, and text reader with TTS, floating mini-player, and global selection hotkey.",
    }


def status():
    return {"ok": True, "tag": TAG, "version": "1.3.2"}
