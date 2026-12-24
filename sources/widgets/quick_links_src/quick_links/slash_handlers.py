"""
quick_links/slash_handlers.py
Direct HDCS Slash Command adapter (`/links`, `/ql`, `/quicklinks`).
"""
from __future__ import annotations

import shlex


class QuickLinksSlashHandlersMixin:
    """Mixin providing _slash_links handler for QuickLinksPlugin."""

    def _slash_links(self, args: str = "") -> str:
        raw = str(args or "").strip()
        if not raw:
            return self.list_links()

        try:
            toks = shlex.split(raw)
        except ValueError:
            toks = raw.split()

        if not toks:
            return self.list_links()

        sub = toks[0].lower()
        rest_tokens = toks[1:]
        rest_str = raw.split(None, 1)[1].strip() if len(toks) > 1 else ""

        if sub in ("help", "?"):
            return (
                "**Quick Links Commands** (`/links`, `/ql`, `/quicklinks`)\n"
                "- `/links` or `/links list [query]` — List saved links\n"
                "- `/links add <url> [label] [icon]` — Save a link (auto-adds `https://`)\n"
                "- `/links open <label|id|url>` — Open a saved link or direct URL in browser\n"
                "- `/links del <label|id>` — Remove a saved link"
            )

        if sub in ("list", "ls", "show"):
            return self.list_links(query=rest_str)

        if sub in ("add", "new", "save"):
            if not rest_tokens:
                return "❌ Usage: `/links add <url> [label] [icon]`"
            url = rest_tokens[0]
            label = rest_tokens[1] if len(rest_tokens) >= 2 else ""
            icon = rest_tokens[2] if len(rest_tokens) >= 3 else ""
            return self.add_link(url=url, label=label, icon=icon)

        if sub in ("open", "go", "launch"):
            if not rest_str:
                return "❌ Usage: `/links open <label|id|url>`"
            return self.open_link(target=rest_str)

        if sub in ("del", "rm", "remove", "delete"):
            if not rest_str:
                return "❌ Usage: `/links del <label|id>`"
            return self.remove_link(target=rest_str)

        # Convenience shorthand: `/links google` searches or opens? Safe default: filter list
        return self.list_links(query=raw)
