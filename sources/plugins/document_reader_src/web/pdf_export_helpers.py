"""
web/pdf_export_helpers.py
Book/Markdown PDF export & standalone /document_reader HTML shell helpers
for the Hecos Document Reader package.
"""

from __future__ import annotations

import html as html_lib
import json
import os
from urllib.parse import quote


def export_source_to_pdf(
    source_path: str,
    mode: str = "file",
    title: str | None = None,
    subtitle: str | None = None,
    output_path: str | None = None,
) -> tuple[int, dict]:
    """Export a single file or its enclosing folder as an A4 editorial PDF book."""
    from hecos.core.processing.md_book_pdf import export_markdown_book_pdf

    target = os.path.abspath(source_path)
    if mode == "folder" and os.path.isfile(target):
        target = os.path.dirname(target)

    if not os.path.exists(target):
        return 404, {"ok": False, "error": f"Path not found: {source_path}"}

    include_cover = (mode == "folder") or os.path.isdir(target)
    res = export_markdown_book_pdf(
        target,
        output_path=output_path,
        title=title,
        subtitle=subtitle,
        include_cover=include_cover,
    )
    if not res.get("ok"):
        return 500, {"ok": False, "error": "PDF generation failed."}

    res["download_url"] = f"/api/document_reader/download-pdf?path={quote(res['pdf_path'], safe='')}"
    return 200, res


def resolve_downloadable_pdf(raw_path: str) -> tuple[str | None, str | None]:
    """Validate an exported PDF path before streaming it to the browser."""
    if not raw_path:
        return None, "Missing PDF path."
    abs_p = os.path.abspath(raw_path)
    if not abs_p.lower().endswith(".pdf"):
        return None, "Only PDF files can be downloaded from this endpoint."
    if not os.path.isfile(abs_p):
        return None, f"PDF not found: {raw_path}"
    return abs_p, None


def build_standalone_reader_html(plugin_path: str, inject_mod, initial_path: str = "") -> str:
    """Render a minimal standalone HTML shell that launches Document Reader fullscreen."""
    injected_block = inject_mod.build_inject_scripts(plugin_path).decode("utf-8", errors="replace")
    safe_init_js = json.dumps(initial_path or "")
    page_title = "Hecos Document Reader"
    if initial_path:
        base = os.path.basename(initial_path.rstrip("\\/"))
        if base:
            page_title = f"{base} — Hecos Document Reader"

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{html_lib.escape(page_title)}</title>
<link rel="icon" type="image/png" href="/assets/Hecos_Logo_SQR_NBG_LogoOnly.png">
<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
<style>
  html, body {{
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    background: #0f0f1a;
    color: #e2e8f0;
    font-family: 'Inter', 'Segoe UI', system-ui, sans-serif;
    overflow: hidden;
  }}
  #dr-standalone-toast {{
    position: fixed;
    bottom: 92px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 999999;
    padding: 10px 16px;
    border-radius: 8px;
    background: rgba(15, 23, 42, 0.94);
    border: 1px solid rgba(129, 140, 248, 0.45);
    color: #f8fafc;
    font-size: 13px;
    box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45);
    display: none;
    max-width: 88vw;
    text-align: center;
  }}
  #dr-standalone-toast.show {{ display: block; }}
  #dr-standalone-toast.error {{ border-color: rgba(239, 68, 68, 0.65); color: #fecaca; }}
  #dr-standalone-toast.success {{ border-color: rgba(16, 185, 129, 0.65); color: #a7f3d0; }}
</style>
</head>
<body>
<div id="dr-standalone-toast"></div>
<script>
  window._DOCREADER_STANDALONE = true;
  if (typeof window.showToast !== 'function') {{
    let _drToastTimer = null;
    window.showToast = function(msg, type) {{
      const el = document.getElementById('dr-standalone-toast');
      if (!el) return;
      el.textContent = String(msg || '');
      el.className = 'show' + (type === 'error' ? ' error' : (type === 'success' ? ' success' : ''));
      clearTimeout(_drToastTimer);
      _drToastTimer = setTimeout(() => {{ el.className = ''; }}, 4200);
    }};
  }}
</script>
{injected_block}
<script>
  (function() {{
    const initialPath = {safe_init_js};
    let tries = 0;
    function boot() {{
      if (window.DocReader && typeof window.DocReader.open === 'function') {{
        let targetPath = initialPath;
        if (!targetPath) {{
          try {{ targetPath = localStorage.getItem('hecos_docreader_standalone_last_path') || ''; }} catch (_) {{ targetPath = ''; }}
        }}
        if (targetPath) {{
          window.DocReader.open(targetPath, {{ resume: true }});
        }} else {{
          window.DocReader.showHome();
        }}
        return;
      }}
      if (tries++ < 80) setTimeout(boot, 60);
    }}
    if (document.readyState === 'loading') {{
      document.addEventListener('DOMContentLoaded', boot);
    }} else {{
      boot();
    }}
  }})();
</script>
</body>
</html>
"""
