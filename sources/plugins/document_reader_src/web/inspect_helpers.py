"""
web/inspect_helpers.py
File classification, path unwrapping, safe text/DOCX extraction, sibling navigation,
and quick folder discovery for Hecos Document Reader.
"""

from __future__ import annotations

import html as html_lib
import os
import re
from urllib.parse import unquote

MONACO_EDITABLE_EXTS = {
    ".py", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".json", ".yaml", ".yml", ".toml",
    ".html", ".htm", ".css", ".scss", ".sh", ".bat", ".cmd", ".ps1",
    ".md", ".mmd", ".mermaid", ".txt", ".ini", ".cfg", ".conf", ".log", ".sql",
    ".xml", ".csv", ".env",
}

CODE_LANG_MAP = {
    ".py": "python", ".pyw": "python", ".pyi": "python",
    ".js": "javascript", ".mjs": "javascript", ".cjs": "javascript", ".jsx": "javascript",
    ".ts": "typescript", ".tsx": "typescript",
    ".json": "json", ".jsonc": "json", ".jsonl": "json",
    ".yaml": "yaml", ".yml": "yaml",
    ".toml": "ini", ".ini": "ini", ".cfg": "ini", ".conf": "ini", ".env": "ini",
    ".css": "css", ".scss": "scss", ".less": "less",
    ".sh": "bash", ".bash": "bash", ".zsh": "bash",
    ".ps1": "powershell", ".bat": "dos", ".cmd": "dos",
    ".sql": "sql", ".xml": "xml",
    ".c": "c", ".h": "c", ".cpp": "cpp", ".hpp": "cpp", ".cc": "cpp",
    ".cs": "csharp", ".go": "go", ".rs": "rust", ".java": "java", ".kt": "kotlin",
    ".rb": "ruby", ".php": "php", ".lua": "lua", ".r": "r", ".swift": "swift",
    ".vue": "xml", ".svelte": "xml", ".graphql": "graphql", ".proto": "protobuf",
}

CODE_BASENAMES = {
    "dockerfile": "dockerfile",
    "makefile": "makefile",
    "cmakelists.txt": "cmake",
    ".gitignore": "ini",
    ".gitattributes": "ini",
    ".editorconfig": "ini",
}

BINARY_SKIP_EXTS = {
    ".exe", ".dll", ".so", ".dylib", ".bin", ".dat", ".db", ".sqlite", ".sqlite3",
    ".pyc", ".pyo", ".pyd", ".class", ".o", ".obj", ".lib", ".a",
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".tiff", ".svg",
    ".mp3", ".wav", ".ogg", ".flac", ".m4a", ".aac",
    ".mp4", ".mkv", ".avi", ".mov", ".webm", ".wmv",
    ".zip", ".rar", ".7z", ".tar", ".gz", ".bz2", ".xz", ".hpkg", ".whl", ".iso",
    ".ttf", ".otf", ".woff", ".woff2", ".eot",
    ".onnx", ".pt", ".pth", ".safetensors", ".gguf", ".ckpt",
    ".doc", ".xls", ".xlsx", ".ppt", ".pptx",
}

MAX_TEXT_BYTES = 15 * 1024 * 1024  # 15 MB safety ceiling for text decoding


def natural_sort_key(name: str):
    return [int(tok) if tok.isdigit() else tok.lower() for tok in re.split(r"(\d+)", name)]


def unwrap_local_path(raw: str) -> str:
    p = (raw or "").strip().strip("\"'")
    while "?path=" in p or "&path=" in p:
        m = re.search(r"[?&]path=([^&#]+)", p)
        if not m:
            break
        p = unquote(m.group(1))
    if p.lower().startswith("file:///"):
        p = unquote(p[8:])
    elif p.lower().startswith("file://"):
        p = unquote(p[7:])
    p = p.split("#", 1)[0].split("?", 1)[0]
    return os.path.normpath(p) if p else ""


def classify_extension(file_path: str):
    base = os.path.basename(file_path)
    base_low = base.lower()
    ext = os.path.splitext(base_low)[1]

    if ext == ".pdf":
        return "pdf", "pdf", False
    if ext == ".docx":
        return "docx", "docx", False
    if ext in (".mmd", ".mermaid"):
        return "md", "mermaid", ext in MONACO_EDITABLE_EXTS
    if ext in (".md", ".markdown", ".mdx") or base_low == "readme":
        return "md", "markdown", ext in MONACO_EDITABLE_EXTS
    if ext in (".html", ".htm"):
        return "html", "html", ext in MONACO_EDITABLE_EXTS
    if base_low in CODE_BASENAMES:
        return "code", CODE_BASENAMES[base_low], ext in MONACO_EDITABLE_EXTS
    if ext in CODE_LANG_MAP:
        return "code", CODE_LANG_MAP[ext], ext in MONACO_EDITABLE_EXTS
    if ext in BINARY_SKIP_EXTS:
        return "binary", "", False
    return "txt", "plaintext", ext in MONACO_EDITABLE_EXTS


def read_text_file_safe(file_path: str):
    """
    Reads an arbitrary text or source file safely.
    Returns (text_content, is_binary, error_msg).
    """
    size = os.path.getsize(file_path)
    if size > MAX_TEXT_BYTES:
        return None, False, f"File is too large ({size // (1024 * 1024)} MB). Maximum text size is 15 MB."

    with open(file_path, "rb") as f:
        raw = f.read()

    if not raw:
        return "", False, None

    # Check BOMs before null-byte binary check (UTF-16 files legitimately contain null bytes)
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        try:
            return raw.decode("utf-16"), False, None
        except Exception:
            pass
    if raw.startswith(b"\xef\xbb\xbf"):
        return raw.decode("utf-8-sig", errors="replace"), False, None

    sample = raw[:8192]
    if b"\x00" in sample:
        return None, True, "Binary file cannot be opened as readable text."

    for enc in ("utf-8", "cp1252", "latin-1"):
        try:
            return raw.decode(enc), False, None
        except UnicodeDecodeError:
            continue

    return raw.decode("utf-8", errors="replace"), False, None


def extract_docx_content(file_path: str):
    """Extracts semantic HTML and plain text from a .docx file in document order."""
    import docx
    from docx.oxml.ns import qn

    doc = docx.Document(file_path)
    para_map = {p._element: p for p in doc.paragraphs}
    table_map = {t._element: t for t in doc.tables}

    html_parts = []
    text_parts = []
    in_list = None  # 'ul' | 'ol' | None

    def _close_list():
        nonlocal in_list
        if in_list:
            html_parts.append(f"</{in_list}>")
            in_list = None

    def _format_runs(para) -> str:
        chunks = []
        for run in para.runs:
            t = html_lib.escape(run.text or "")
            if not t:
                continue
            if run.bold:
                t = f"<strong>{t}</strong>"
            if run.italic:
                t = f"<em>{t}</em>"
            chunks.append(t)
        return "".join(chunks) or html_lib.escape(para.text or "")

    for child in doc.element.body.iterchildren():
        tag = child.tag
        if tag == qn("w:p"):
            para = para_map.get(child)
            if not para:
                continue
            raw_txt = (para.text or "").strip()
            if not raw_txt:
                _close_list()
                continue

            style_name = (para.style.name if para.style and para.style.name else "").lower()
            inline_html = _format_runs(para)
            text_parts.append(raw_txt)

            heading_match = re.search(r"(?:heading|titolo)\s*([1-6])", style_name)
            if heading_match:
                _close_list()
                lvl = int(heading_match.group(1))
                html_parts.append(f"<h{lvl}>{inline_html}</h{lvl}>")
            elif "title" in style_name:
                _close_list()
                html_parts.append(f"<h1>{inline_html}</h1>")
            elif "list bullet" in style_name or "bullet" in style_name:
                if in_list != "ul":
                    _close_list()
                    html_parts.append("<ul>")
                    in_list = "ul"
                html_parts.append(f"<li>{inline_html}</li>")
            elif "list number" in style_name or "number" in style_name:
                if in_list != "ol":
                    _close_list()
                    html_parts.append("<ol>")
                    in_list = "ol"
                html_parts.append(f"<li>{inline_html}</li>")
            elif "quote" in style_name:
                _close_list()
                html_parts.append(f"<blockquote><p>{inline_html}</p></blockquote>")
            else:
                _close_list()
                html_parts.append(f"<p>{inline_html}</p>")

        elif tag == qn("w:tbl"):
            _close_list()
            tbl = table_map.get(child)
            if not tbl or not tbl.rows:
                continue
            rows_html = []
            for r_idx, row in enumerate(tbl.rows):
                cells_txt = []
                cell_tag = "th" if r_idx == 0 else "td"
                cells_html = []
                for cell in row.cells:
                    c_txt = " ".join(p.text.strip() for p in cell.paragraphs if p.text.strip())
                    if c_txt:
                        cells_txt.append(c_txt)
                    cells_html.append(f"<{cell_tag}>{html_lib.escape(c_txt)}</{cell_tag}>")
                if cells_txt:
                    text_parts.append(" — ".join(cells_txt) + ".")
                rows_html.append("<tr>" + "".join(cells_html) + "</tr>")
            if rows_html:
                head = f"<thead>{rows_html[0]}</thead>"
                body = f"<tbody>{''.join(rows_html[1:])}</tbody>" if len(rows_html) > 1 else ""
                html_parts.append(f"<table>{head}{body}</table>")

    _close_list()
    return "\n".join(html_parts), "\n\n".join(text_parts)


def list_sibling_files(target_file: str, limit: int = 250):
    folder = os.path.dirname(os.path.abspath(target_file))
    target_norm = os.path.normcase(os.path.abspath(target_file))
    siblings = []
    if not os.path.isdir(folder):
        return [], -1

    try:
        entries = sorted(os.listdir(folder), key=natural_sort_key)
    except Exception:
        return [], -1

    for name in entries:
        if name.startswith(".") and name.lower() not in CODE_BASENAMES:
            continue
        full = os.path.join(folder, name)
        if not os.path.isfile(full):
            continue
        doc_type, lang, _ = classify_extension(full)
        if doc_type == "binary":
            continue
        siblings.append({
            "name": name,
            "path": full.replace("\\", "/"),
            "ext": os.path.splitext(name)[1].lower().lstrip("."),
            "doc_type": doc_type,
            "language": lang,
        })
        if len(siblings) >= limit:
            break

    cur_idx = -1
    for i, item in enumerate(siblings):
        if os.path.normcase(os.path.abspath(item["path"])) == target_norm:
            cur_idx = i
            break
    return siblings, cur_idx


def resolve_inspect_target(clean_path: str, plugin_path: str) -> str:
    """Resolve directory index/chapter fallbacks and standard Hecos media folders."""
    resolved = clean_path
    if os.path.isdir(resolved):
        priority_names = ("README.md", "README_INDEX.md", "index.md", "index.html", "readme.md")
        found = None
        for idx_name in priority_names:
            cand_idx = os.path.join(resolved, idx_name)
            if os.path.isfile(cand_idx):
                found = cand_idx
                break

        if not found:
            try:
                entries = sorted(os.listdir(resolved), key=natural_sort_key)
                # Prefer numbered index/cover Markdown files (e.g. 00_INDICE_E_COPERTINA.md)
                for name in entries:
                    low = name.lower()
                    full = os.path.join(resolved, name)
                    if not os.path.isfile(full):
                        continue
                    if re.match(r"^00[_\-\s]?(?:indice|index|copertina|cover)", low) and low.endswith((".md", ".markdown", ".mdx", ".html")):
                        found = full
                        break
                # Next, first naturally-sorted Markdown file
                if not found:
                    for name in entries:
                        if name.startswith("."):
                            continue
                        full = os.path.join(resolved, name)
                        if os.path.isfile(full) and name.lower().endswith((".md", ".markdown", ".mdx")):
                            found = full
                            break
                # Finally, first readable non-binary file
                if not found:
                    for name in entries:
                        if name.startswith("."):
                            continue
                        full = os.path.join(resolved, name)
                        if not os.path.isfile(full):
                            continue
                        doc_type, _, _ = classify_extension(full)
                        if doc_type != "binary":
                            found = full
                            break
            except Exception:
                pass

        if found:
            resolved = found

    if not os.path.isfile(resolved):
        base_hecos = os.path.normpath(os.path.join(plugin_path, "..", "..", ".."))
        bname = os.path.basename(clean_path)
        for sub in ("documents", "workspace", "action_plans"):
            cand = os.path.join(base_hecos, "hecos", "media", sub, bname)
            if os.path.isfile(cand):
                return cand
    return resolved


def _norm_folder_key(raw_dir: str) -> str:
    return os.path.normcase(os.path.abspath(str(raw_dir).strip())) if raw_dir else ""


def build_quick_folders(
    plugin_path: str,
    last_folder: str = "",
    custom_folders: list | None = None,
    hidden_folders: list | None = None,
) -> list[dict]:
    """Return deduplicated dynamic quick folder descriptors (custom + non-hidden defaults)."""
    base_hecos = os.path.normpath(os.path.join(plugin_path, "..", "..", ".."))
    folders = []
    seen = set()
    hidden = set()
    for entry in (hidden_folders or []):
        s = str(entry or "").strip()
        if not s:
            continue
        hidden.add(s.lower())
        if os.path.isabs(s) or ("\\" in s) or ("/" in s):
            hidden.add(_norm_folder_key(s))

    def _is_hidden(item_id: str, abs_path: str) -> bool:
        return (item_id.lower() in hidden) or (_norm_folder_key(abs_path) in hidden)

    def _add_folder(item_id: str, label: str, icon: str, raw_dir: str, source: str = "default"):
        if not raw_dir or not os.path.isdir(raw_dir):
            return
        abs_d = os.path.abspath(raw_dir)
        key = os.path.normcase(abs_d)
        if key in seen:
            return
        if source == "default" and _is_hidden(item_id, abs_d):
            return
        seen.add(key)
        folders.append({
            "id": item_id,
            "label": label,
            "icon": icon,
            "path": abs_d,
            "source": source,
        })

    _add_folder("media", "Media", "fa-folder-open", os.path.join(base_hecos, "hecos", "media"))
    if last_folder:
        _add_folder("last_folder", "Last Folder", "fa-history", last_folder)

    # User-defined dynamic quick folders (persisted in docreader_config.json)
    for idx, cf in enumerate(custom_folders or []):
        if isinstance(cf, str):
            raw_path = cf.strip()
            lbl = os.path.basename(os.path.normpath(raw_path)) or raw_path
            ico = "fa-folder"
        elif isinstance(cf, dict):
            raw_path = str(cf.get("path") or "").strip()
            lbl = str(cf.get("label") or "").strip() or os.path.basename(os.path.normpath(raw_path)) or raw_path
            ico = str(cf.get("icon") or "fa-folder").strip() or "fa-folder"
        else:
            continue
        if not raw_path:
            continue
        _add_folder(f"custom_{idx}", lbl, ico, raw_path, source="custom")

    _add_folder("documents", "Documents", "fa-file-alt", os.path.join(base_hecos, "hecos", "media", "documents"))
    _add_folder("action_plans", "Action Plans", "fa-list-check", os.path.join(base_hecos, "hecos", "media", "action_plans"))
    _add_folder("workspace", "Coding Workspace", "fa-code", os.path.join(base_hecos, "hecos", "media", "workspace"))
    _add_folder("hecos_root", "Hecos Root", "fa-folder-tree", base_hecos)
    return folders
