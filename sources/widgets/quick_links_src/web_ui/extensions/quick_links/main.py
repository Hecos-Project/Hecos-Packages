"""
Quick Links — WEB_UI Shared Extension
Backend routes for user-managed sidebar quick links.
Reuses `hecos.hpm.quick_links.store` so the WebUI widget, AI tools (`QUICK_LINKS__*`),
and `/links` slash commands share one single source of truth (`workspace/quick_links.json`).
"""
import os
import json
import sys
from hecos.core.logging import logger

try:
    from hecos.hpm.quick_links import store as _ql_store
except ImportError:
    _root_guess = os.path.normpath(
        os.path.join(os.path.dirname(__file__), "..", "..", "..", "..", "..")
    )
    if _root_guess not in sys.path:
        sys.path.insert(0, _root_guess)
    from hecos.hpm.quick_links import store as _ql_store


# Backwards-compatible aliases for any caller/test importing these helpers directly
_normalize_url = _ql_store.normalize_url
_get_storage_path = _ql_store.get_storage_path
_load_links = _ql_store.load_links
_save_links = _ql_store.save_links


def init_routes(app, root_dir: str = None):
    """
    Registers Quick Links CRUD API routes.
    Called by extension_loader when eager-loading this extension.
    """
    from flask import request, jsonify, send_from_directory
    from flask_login import login_required

    if root_dir is None:
        root_dir = _ql_store.resolve_root_dir()

    _static_dir = os.path.join(os.path.dirname(__file__), "static")

    @app.route("/ext/quick_links/static/<path:filename>")
    def quick_links_static(filename):
        return send_from_directory(_static_dir, filename)

    @app.route("/api/ext/quick_links", methods=["GET"])
    @login_required
    def ql_get():
        """Returns the saved links JSON list (with normalized URLs)."""
        return jsonify({"ok": True, "links": _ql_store.load_links(root_dir)})

    @app.route("/api/ext/quick_links", methods=["POST"])
    @login_required
    def ql_add():
        """
        Adds a new link.
        Body: { label?: str, url: str, icon?: str, target?: "_blank"|"_self" }
        """
        data = request.get_json(force=True) or {}
        new_link, err = _ql_store.add_link(
            url=data.get("url") or "",
            label=data.get("label") or "",
            icon=data.get("icon") or "",
            target=data.get("target") or "_blank",
            root_dir=root_dir,
        )
        if err or not new_link:
            status = 500 if err and "persist" in err.lower() else 400
            return jsonify({"ok": False, "error": err or "Invalid link"}), status
        logger.info("QuickLinks", f"Added link: {new_link['label']} -> {new_link['url']}")
        try:
            from hecos.core.events import bus as event_bus
            event_bus.emit(
                "quick_links.link.added",
                payload={
                    "label": str(new_link.get("label") or ""),
                    "url": str(new_link.get("url") or ""),
                },
                source="EXT_QUICK_LINKS",
                severity="info",
                offline_safe=False,
            )
        except Exception:
            pass
        return jsonify({"ok": True, "link": new_link})

    @app.route("/api/ext/quick_links/<link_id>", methods=["DELETE"])
    @login_required
    def ql_delete(link_id):
        """Removes the link with the given id."""
        links = _ql_store.load_links(root_dir)
        before = len(links)
        links = [l for l in links if l.get("id") != link_id]
        if len(links) == before:
            return jsonify({"ok": False, "error": "Link not found"}), 404
        if not _ql_store.save_links(links, root_dir):
            return jsonify({"ok": False, "error": "Failed to save links"}), 500
        logger.info("QuickLinks", f"Deleted link id={link_id}")
        return jsonify({"ok": True})

    @app.route("/api/ext/quick_links/reorder", methods=["POST"])
    @login_required
    def ql_reorder():
        """
        Saves a new order for links.
        Body: { ids: [id1, id2, ...] }  — full ordered list of IDs.
        """
        data = request.get_json(force=True) or {}
        ids = data.get("ids", [])
        links = _ql_store.load_links(root_dir)
        id_map = {l["id"]: l for l in links}
        reordered = [id_map[i] for i in ids if i in id_map]
        if not _ql_store.save_links(reordered, root_dir):
            return jsonify({"ok": False, "error": "Failed to save order"}), 500
        return jsonify({"ok": True})

    logger.debug("QuickLinks", "Quick Links extension routes registered.")
