"""
Hecos Extension: Mermaid Diagrams
Provides runtime metadata and asset availability helpers for Hecos WebUI & Drive Monaco IDE.
"""

from __future__ import annotations

import os
from typing import Any, Dict

TAG = "MERMAID_DIAGRAMS"


def _resolve_assets_dir() -> str:
    here = os.path.dirname(os.path.abspath(__file__))
    hecos_root = os.path.normpath(os.path.join(here, "..", ".."))
    return os.path.join(hecos_root, "assets", "vendor", "mermaid")


def get_assets_info() -> Dict[str, Any]:
    assets_dir = _resolve_assets_dir()
    bundle_path = os.path.join(assets_dir, "mermaid.min.js")
    helper_path = os.path.join(assets_dir, "hecos_mermaid.js")
    css_path = os.path.join(assets_dir, "hecos_mermaid.css")
    return {
        "assets_dir": assets_dir,
        "mermaid_bundle": os.path.isfile(bundle_path),
        "helper_js": os.path.isfile(helper_path),
        "helper_css": os.path.isfile(css_path),
        "mermaid_version": "11.17.2",
    }


def info() -> Dict[str, Any]:
    return {
        "id": "mermaid_diagrams",
        "tag": TAG,
        "name": "Mermaid Diagrams",
        "version": "1.0.0",
        "description": "Offline Mermaid v11.17.2 renderer for Hecos Chat, Document Reader, Action Plans, and Monaco IDE.",
        "mermaid_version": "11.17.2",
    }


def status() -> Dict[str, Any]:
    assets = get_assets_info()
    ready = assets["mermaid_bundle"] and assets["helper_js"] and assets["helper_css"]
    return {
        "tag": TAG,
        "status": "ONLINE" if ready else "MISSING_ASSETS",
        "assets": assets,
    }
