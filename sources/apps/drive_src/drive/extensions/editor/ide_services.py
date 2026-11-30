"""
Backend helpers for Hecos Monaco IDE:
- Live diagnostics (Python AST / Ruff / Tree-sitter / JSON / Flask Web diagnostics)
- Cross-file project text/regex search and Quick Open file listing
"""

from __future__ import annotations

import ast
import json
import os
import re
import tempfile
from typing import Any, Dict, List, Optional


_DIAG_LINE_RE = re.compile(r"^L(\d+):(\d+)\s+(?:\[([A-Za-z0-9_]+)\]\s+)?(.*)$")


def _parse_line_col_item(raw_msg: str, severity: str, source: str) -> Dict[str, Any]:
    m = _DIAG_LINE_RE.match((raw_msg or "").strip())
    if m:
        row = max(1, int(m.group(1)))
        col = max(1, int(m.group(2)))
        return {
            "line": row,
            "col": col,
            "end_line": row,
            "end_col": col + 24,
            "severity": severity,
            "code": m.group(3) or "",
            "source": source,
            "message": m.group(4).strip() or raw_msg,
        }
    return {
        "line": 1,
        "col": 1,
        "end_line": 1,
        "end_col": 80,
        "severity": severity,
        "code": "",
        "source": source,
        "message": str(raw_msg).strip(),
    }


def collect_file_diagnostics(abs_path: str, source: Optional[str] = None) -> List[Dict[str, Any]]:
    """
    Collect structured line/column diagnostics for the active editor file (using live buffer
    `source` when supplied so errors underline before saving).
    """
    if not abs_path:
        return []
    ext = os.path.splitext(abs_path)[1].lower()
    if source is None:
        if not os.path.isfile(abs_path):
            return []
        try:
            with open(abs_path, "r", encoding="utf-8", errors="replace") as fh:
                source = fh.read()
        except OSError:
            return []

    diagnostics: List[Dict[str, Any]] = []

    if ext == ".py":
        try:
            ast.parse(source, filename=abs_path)
        except SyntaxError as exc:
            row = max(1, int(exc.lineno or 1))
            col = max(1, int(exc.offset or 1))
            diagnostics.append({
                "line": row,
                "col": col,
                "end_line": row,
                "end_col": col + 16,
                "severity": "error",
                "code": "SyntaxError",
                "source": "python-ast",
                "message": exc.msg or "Invalid Python syntax",
            })

        # Run Ruff on buffer (reuses run_ruff_check safely without touching target file)
        tmp_path = None
        try:
            from hecos.modules.executor.code_intel import run_ruff_check

            fd, tmp_path = tempfile.mkstemp(prefix="hecos_lint_", suffix=".py")
            with os.fdopen(fd, "w", encoding="utf-8", newline="") as tf:
                tf.write(source)
            _, r_errs, r_warns = run_ruff_check(tmp_path)
            for item in r_errs:
                parsed = _parse_line_col_item(item, "error", "ruff")
                # Avoid duplicate SyntaxError row if E999 matches ast.parse line
                if parsed["code"] == "E999" and any(d["line"] == parsed["line"] and d["source"] == "python-ast" for d in diagnostics):
                    continue
                diagnostics.append(parsed)
            for item in r_warns:
                diagnostics.append(_parse_line_col_item(item, "warning", "ruff"))
        except Exception:
            pass
        finally:
            if tmp_path and os.path.exists(tmp_path):
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass

    elif ext == ".json":
        try:
            json.loads(source)
        except json.JSONDecodeError as exc:
            row = max(1, int(exc.lineno or 1))
            col = max(1, int(exc.colno or 1))
            diagnostics.append({
                "line": row,
                "col": col,
                "end_line": row,
                "end_col": col + 12,
                "severity": "error",
                "code": "JSON",
                "source": "json",
                "message": exc.msg or "Malformed JSON",
            })

    elif ext in {".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".css", ".scss", ".html", ".htm"}:
        try:
            from hecos.modules.executor.code_intel import check_tree_sitter_syntax

            ts_err = check_tree_sitter_syntax(abs_path, source)
            if ts_err:
                for part in ts_err.split("; "):
                    diagnostics.append(_parse_line_col_item(part, "error", "tree-sitter"))
        except Exception:
            pass

    if ext in {".py", ".html", ".htm"} and os.path.isfile(abs_path):
        try:
            from hecos.modules.executor.dev_tools import inspect_web_project_issues

            for warn in inspect_web_project_issues(abs_path):
                diagnostics.append({
                    "line": 1,
                    "col": 1,
                    "end_line": 1,
                    "end_col": 40,
                    "severity": "warning",
                    "code": "WEB",
                    "source": "hecos-web",
                    "message": warn,
                })
        except Exception:
            pass

    return diagnostics[:50]


def list_project_quick_files(
    root_dir: str,
    query: str = "",
    editable_exts: Optional[set] = None,
    max_files: int = 400,
) -> List[Dict[str, str]]:
    """Lists workspace files cleanly for Ctrl+P Quick Open palette."""
    if not root_dir or not os.path.isdir(root_dir):
        return []
    try:
        from hecos.modules.executor.code_intel import iter_project_files

        q_low = (query or "").strip().lower()
        items: List[Dict[str, str]] = []
        for abs_p, rel_p in iter_project_files(root_dir, max_files=max_files):
            ext = os.path.splitext(abs_p)[1].lower()
            if editable_exts and ext not in editable_exts:
                continue
            if q_low and q_low not in rel_p.lower():
                continue
            items.append({
                "path": abs_p.replace("\\", "/"),
                "rel": rel_p.replace("\\", "/"),
                "name": os.path.basename(abs_p),
            })
        return items
    except Exception:
        return []


def search_project_files(
    root_dir: str,
    query: str,
    file_glob: str = "",
    case_sensitive: bool = False,
    max_matches: int = 150,
) -> Dict[str, Any]:
    """Cross-file text/regex search returning structured {path, rel, line, col, text} matches."""
    clean_q = (query or "").strip()
    if not clean_q:
        return {"ok": False, "error": "Search query cannot be empty.", "matches": []}
    if not root_dir or not os.path.isdir(root_dir):
        return {"ok": False, "error": "Search root directory not found.", "matches": []}

    try:
        from hecos.modules.executor.code_intel import _compile_search_pattern, iter_project_files

        pattern = _compile_search_pattern(clean_q, case_sensitive)
        matches: List[Dict[str, Any]] = []
        files_searched = 0
        truncated = False

        for abs_p, rel_p in iter_project_files(root_dir, max_files=500, file_glob=file_glob):
            try:
                if os.path.getsize(abs_p) > 512 * 1024:
                    continue
                with open(abs_p, "r", encoding="utf-8", errors="replace") as fh:
                    lines = fh.read().splitlines()
            except OSError:
                continue
            files_searched += 1
            norm_abs = abs_p.replace("\\", "/")
            norm_rel = rel_p.replace("\\", "/")
            for idx, line_txt in enumerate(lines, start=1):
                m = pattern.search(line_txt)
                if not m:
                    continue
                matches.append({
                    "path": norm_abs,
                    "rel": norm_rel,
                    "line": idx,
                    "col": m.start() + 1,
                    "text": line_txt.strip()[:220],
                })
                if len(matches) >= max_matches:
                    truncated = True
                    break
            if truncated:
                break

        return {
            "ok": True,
            "matches": matches,
            "files_searched": files_searched,
            "truncated": truncated,
        }
    except Exception as exc:
        return {"ok": False, "error": str(exc), "matches": []}
