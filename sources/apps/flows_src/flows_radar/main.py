"""
flows_radar/main.py
Minimal WebUI extension entry point for the Hecos Flows Live Radar widget.
All API routes & shared assets are already provided by Flows and WebUI core.
"""


def init_routes(app, root_dir=None):
    """Registered cleanly with extension_loader; no extra Flask routes needed."""
    return None
