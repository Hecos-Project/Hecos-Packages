"""
quick_links — Hybrid AI Plugin & Direct Command Controller (`QUICK_LINKS`)
========================================================================
Lets Hecos autonomously (via LLM tools `QUICK_LINKS__*`) and manually (via HDCS
slash commands `/links`, `/ql`, `/quicklinks`) list, add, remove, and open
bookmarks stored in the Quick Links widget (`workspace/quick_links.json`).
"""
from __future__ import annotations

import os
import sys
import webbrowser
from pathlib import Path
from typing import Any, Dict, Optional

try:
    from . import store
    from .slash_handlers import QuickLinksSlashHandlersMixin
except ImportError:
    _pkg_dir = str(Path(__file__).resolve().parent)
    if _pkg_dir not in sys.path:
        sys.path.insert(0, _pkg_dir)
    import store  # type: ignore
    from slash_handlers import QuickLinksSlashHandlersMixin  # type: ignore

try:
    from hecos.core.logging import logger
except ImportError:
    class _DummyLog:
        def info(self, *a, **kw): pass
        def warning(self, *a, **kw): pass
        def error(self, *a, **kw): pass
        def debug(self, *a, **kw): pass
    logger = _DummyLog()


class QuickLinksPlugin(QuickLinksSlashHandlersMixin):
    """AI Tools & HDCS Slash Commands controller for the Quick Links widget."""

    tag = "QUICK_LINKS"
    desc = "List, add, remove, and open saved Quick Links bookmarks autonomously or via /links."
    icon = "⚡"
    category = "PLUGINS"

    def __init__(self, root_dir: Optional[str] = None) -> None:
        self._root_dir = root_dir
        self.routing_instructions = (
            "QUICK_LINKS CONTROL RULE: When the user asks to list, save/pin, add, delete/remove, or open "
            "a Quick Link / bookmark (e.g. 'salva google.it nei quick links', 'aggiungi un link rapido', "
            "'apri il link docs', 'mostra i miei link salvati', 'togli il link google'), "
            "ALWAYS call `QUICK_LINKS__list_links`, `QUICK_LINKS__add_link`, `QUICK_LINKS__remove_link`, "
            "or `QUICK_LINKS__open_link`. Never claim a link was added, deleted, or opened without "
            "actually invoking the corresponding `QUICK_LINKS__*` tool."
        )
        self.slash_commands = [
            {
                "id": "links",
                "aliases": ["/links", "/ql", "/quicklinks"],
                "description": "Manage Quick Links widget (list, add, open, del)",
                "usage": "/links [list [q]|add <url> [label] [icon]|open <target>|del <target>|help]",
                "example": "/links add www.google.it Google",
                "icon": "🔗",
                "method": "_slash_links",
                "args_schema": {"args": "str?"},
                "requires_args": False,
            },
        ]

    # ── Helpers ──────────────────────────────────────────────────────────────

    def _display_icon(self, raw_icon: str) -> str:
        val = str(raw_icon or "").strip()
        if not val or val.lower().startswith("fa:"):
            return "🔗"
        return val

    def _format_link_line(self, link: Dict[str, Any]) -> str:
        sid = str(link.get("id") or "")[:8]
        ico = self._display_icon(link.get("icon") or "")
        lbl = str(link.get("label") or "").strip()
        url = str(link.get("url") or "").strip()
        return f"- {ico} **{lbl}** → `{url}` (`{sid}`)"

    # ── AI Tools (`QUICK_LINKS__*`) ──────────────────────────────────────────

    def list_links(self, query: str = "") -> str:
        """List saved Quick Links, optionally filtered by keyword."""
        items = store.find_links(query=query, root_dir=self._root_dir)
        if not items:
            if query:
                return f"No Quick Links found matching `{query}`."
            return "No Quick Links saved yet. Add one with `/links add <url> [label]`."
        header = f"**Quick Links ({len(items)})**" + (f" — filter: `{query}`" if query else "")
        return header + "\n" + "\n".join(self._format_link_line(l) for l in items)

    def add_link(
        self,
        url: str,
        label: str = "",
        icon: str = "",
        target: str = "_blank",
    ) -> str:
        """Add a new Quick Link bookmark (auto-normalizes bare domains and derives label)."""
        link, err = store.add_link(
            url=url,
            label=label,
            icon=icon,
            target=target,
            root_dir=self._root_dir,
        )
        if err or not link:
            return f"❌ Could not add Quick Link: {err or 'unknown error'}"
        logger.info("QuickLinks", f"Tool added link: {link['label']} -> {link['url']}")
        try:
            from hecos.core.events import bus as event_bus
            event_bus.emit(
                "quick_links.link.added",
                payload={
                    "label": str(link.get("label") or ""),
                    "url": str(link.get("url") or ""),
                },
                source="HPM_QUICK_LINKS",
                severity="info",
                offline_safe=False,
            )
        except Exception:
            pass
        return (
            f"✅ Quick Link saved: {self._display_icon(link['icon'])} **{link['label']}** → `{link['url']}` "
            f"(`{link['id'][:8]}`)"
        )

    def remove_link(self, target: str) -> str:
        """Remove a saved Quick Link by label, URL fragment, or ID."""
        removed, err = store.remove_link(identifier=target, root_dir=self._root_dir)
        if err or not removed:
            return f"❌ {err or 'Link not found'}"
        logger.info("QuickLinks", f"Tool removed link: {removed.get('label')} ({removed.get('id')})")
        return f"🗑️ Removed Quick Link: **{removed.get('label')}** (`{removed.get('url')}`)"

    def open_link(self, target: str) -> str:
        """Open a saved Quick Link (matched by label/URL/ID) or a direct URL in the browser."""
        raw = str(target or "").strip()
        if not raw:
            return "❌ Specify a Quick Link name, ID, or URL to open."

        matched = store.match_single_link(raw, root_dir=self._root_dir)
        if matched:
            url = store.normalize_url(matched.get("url") or "")
            label = matched.get("label") or url
        else:
            url = store.normalize_url(raw)
            label = store.derive_label(url) or raw

        if not url:
            return f"❌ Invalid or unsupported URL: `{raw}`"

        # Expand internal relative paths against local Hecos WebUI base URL
        open_url = url
        if url.startswith("/"):
            host = os.environ.get("HECOS_PUBLIC_URL", "https://127.0.0.1:7070").rstrip("/")
            open_url = f"{host}{url}"

        try:
            opened = bool(webbrowser.open(open_url, new=2))
            if opened:
                logger.info("QuickLinks", f"Opened link: {label} -> {open_url}")
                try:
                    from hecos.core.events import bus as event_bus
                    event_bus.emit(
                        "quick_links.link.opened",
                        payload={
                            "label": str(label or ""),
                            "url": str(open_url or ""),
                        },
                        source="HPM_QUICK_LINKS",
                        severity="info",
                        offline_safe=False,
                    )
                except Exception:
                    pass
                return f"🌐 Opened **{label}** → `{open_url}`"
            return f"⚠️ Browser did not confirm launch for **{label}** — URL: `{open_url}`"
        except Exception as exc:
            return f"⚠️ Could not launch browser ({exc}) — URL: `{open_url}`"


tools = QuickLinksPlugin()
