"""
web/routes_inject.py
HTML script/CSS injection helpers for Hecos WebUI chat pages.
"""

from __future__ import annotations

import os

_CHAT_MARKER = b"HECOS_ROOM_CHAT_V2_ACTIVE"


def build_inject_scripts(plugin_path: str) -> bytes:
    """Build HTML tag block injecting Document Reader scripts and styles with mtime cache-busting."""
    try:
        static_root = os.path.join(plugin_path, "web", "static")
        mtimes = []
        for r, _, files in os.walk(static_root):
            for fn in files:
                mtimes.append(int(os.path.getmtime(os.path.join(r, fn))))
        ver = str(max(mtimes)) if mtimes else "111"
    except Exception:
        ver = "111"

    return (
        "\n<!-- Hecos Document Reader Plugin v1.3.4 -->"
        "\n<link rel=\"stylesheet\" href=\"/static/vendor/github-dark.min.css\">"
        f"\n<link rel=\"stylesheet\" href=\"/hpm_plugin/document_reader/web/static/css/document_reader.css?t={ver}\">"
        "\n<script src=\"https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js\"></script>"
        "\n<script src=\"/static/vendor/highlight.min.js\"></script>"
        f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/docreader_state.js?t={ver}\"></script>"
        f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/docreader_loader.js?t={ver}\"></script>"
        f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/docreader_audio.js?t={ver}\"></script>"
        f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/docreader_ui_overlay.js?t={ver}\"></script>"
        f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/docreader_ui_popovers.js?t={ver}\"></script>"
        f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/docreader_ui_presets.js?t={ver}\"></script>"
        f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/docreader_ui_segmenter.js?t={ver}\"></script>"
        f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/docreader_ui_renderer.js?t={ver}\"></script>"
        f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/docreader_ui.js?t={ver}\"></script>"
        f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/docreader_miniplayer.js?t={ver}\"></script>"
        f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/document_reader.js?t={ver}\"></script>"
        f"\n<script src=\"/hpm_plugin/document_reader/web/static/js/document_reader_chat.js?t={ver}\"></script>"
        "\n<script>"
        "\n  window.openDocReader = function(path) {"
        "\n    if (window.DocReader && typeof window.DocReader.open === \"function\") {"
        "\n      window.DocReader.open(path);"
        "\n    }"
        "\n  };"
        "\n</script>"
        "\n<!-- /Document Reader -->"
    ).encode("utf-8")


def register_injection_hook(app, plugin_path: str, get_config_fn, logger) -> None:
    """Attach Flask after_request hook that injects Document Reader assets into chat HTML."""
    @app.after_request
    def _docreader_inject_hook(response):
        try:
            cfg = get_config_fn()
            if not cfg.get("enabled", True):
                return response
            ct = response.content_type or ""
            if "text/html" not in ct:
                return response
            data = response.get_data()
            if _CHAT_MARKER in data and b"document_reader.js" not in data:
                close_body = b"</body>"
                if close_body in data:
                    injected = build_inject_scripts(plugin_path)
                    data = data.replace(close_body, injected + b"\n" + close_body, 1)
                    response.set_data(data)
                    if response.content_length:
                        response.content_length = len(data)
        except Exception as e:
            logger.debug(f"[DocReader] Injection skipped: {e}")
        return response
