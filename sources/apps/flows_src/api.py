"""
Hecos Flows — HPM Package API
================================
Thin facade registering modular Flask routes for the Flows System App.
HPM plugin entry point: init_plugin_routes(app, cfg_mgr).
"""

import logging
import os

from .routes.helpers import collect_flows_diagnostics
from .routes.routes_crud import register_crud_routes
from .routes.routes_runtime import register_runtime_routes
from .routes.routes_hub import register_hub_routes
from .routes.routes_folders import register_folder_routes
from .routes.routes_copilot import register_flows_copilot_routes

log = logging.getLogger("HecosFlows.Routes")


def init_plugin_routes(app, cfg_mgr, hecos_root=None, logger=None, **kwargs):
    """HPM entry point — register all /flows routes on the Flask app."""
    # Backward compatibility: logger passed in hecos_root position
    if hasattr(hecos_root, "info"):
        logger = hecos_root
    _log = logger or log
    base_dir = os.path.dirname(os.path.abspath(__file__))

    # Startup health check so missing bundles or deps are obvious immediately
    try:
        _diag = collect_flows_diagnostics(cfg_mgr, base_dir, _log)
        if not _diag["bundle_js_exists"] or not _diag["bundle_css_exists"]:
            _log.warning(
                f"[Flows.Diagnostics] MISSING ReactFlow bundle in '{_diag['dist_dir']}' "
                f"(js={_diag['bundle_js_exists']}, css={_diag['bundle_css_exists']}). "
                "Nodes canvas will show a fallback warning until dist/ is restored."
            )
        else:
            _log.info(
                f"[Flows.Diagnostics] ReactFlow bundle OK "
                f"(js={_diag['bundle_js_bytes']}B, css={_diag['bundle_css_bytes']}B) | "
                f"deps={_diag['dependencies']} | actions={_diag['actions_count']}"
            )
    except Exception as _d_exc:
        _log.warning(f"[Flows.Diagnostics] Startup check failed: {_d_exc}")

    register_crud_routes(app, cfg_mgr, base_dir, _log)
    register_runtime_routes(app, _log)
    register_hub_routes(app, cfg_mgr, _log)
    register_folder_routes(app, _log)
    register_flows_copilot_routes(app, _log)

    # Ensure persisted cron/interval/event triggers (and Flows.BusBridge subscription)
    # are registered on boot even when HPM loads flows with is_class_based = false.
    try:
        from hecos.modules.flows.core_logic.engine import load_all_schedules
        load_all_schedules()
    except Exception as _sched_exc:
        _log.warning(f"[Flows HPM] Could not bootstrap schedules/BusBridge at startup: {_sched_exc}")

    _log.info("[Flows HPM] Routes registered.")
