"""
MODULE: Lists Widget
DESCRIPTION: WebUI sidebar & Control Room widget extension for Lists Manager.
"""
import os
from flask import make_response, render_template, send_from_directory

from hecos.core.logging import logger

try:
    from hecos.core.i18n import translator
except ImportError:
    class _DummyTranslator:
        def t(self, key, **kwargs): return key
    translator = _DummyTranslator()


def init_routes(app, root_dir=None):
    """Register static asset route for Lists Manager widget."""
    if "lists_widget_static" in app.view_functions:
        return

    _static_dir = os.path.join(os.path.dirname(__file__), "static")

    @app.route("/ext/lists_widget/static/<path:filename>")
    def lists_widget_static(filename):
        resp = make_response(send_from_directory(_static_dir, filename))
        resp.headers["Cache-Control"] = "no-cache, must-revalidate"
        return resp


class ListsWidgetExtension:
    def __init__(self):
        self.id = "lists_widget"
        self._cfg = None

    def render_sidebar_widget(self) -> str:
        """Returns the HTML for the sidebar / Control Room widget."""
        from hecos.hpm.lists import store

        try:
            lists = store.get_lists(include_archived=False)
            return render_template("lists_widget_widget.html", lists=lists, t=translator.t)
        except Exception as e:
            logger.error(f"[LISTS_WIDGET] render error: {e}")
            return "<div class='widget-error'>Lists Widget Error</div>"


# ── Singleton & Hooks ──────────────────────────────────────────────────────────
extension = ListsWidgetExtension()


def on_load(config: dict):
    extension._cfg = config
    logger.debug("LISTS_WIDGET", "Widget loaded.")


def render_sidebar_widget() -> str:
    return extension.render_sidebar_widget()
