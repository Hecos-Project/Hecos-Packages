"""
hecos/modules/flows/core_logic/builtins/package_nodes.py
========================================================
Native Flows node bridging Hecos Ecosystem Self-Awareness (`module_awareness`):
  - PACKAGE__ensure : checks if an HPM package (e.g. weather_pro, reminder, lists,
    calendar, net_search) is installed and active.
    - mode='notify'       : tells the user how to install/enable it (safe default).
    - mode='auto_install' : calls Hecos Core acquire_or_install_package automatically.
    Routes True (true_branch) when ready, False (false_branch) when unavailable.
"""
from __future__ import annotations

from typing import Any, Callable, Dict


def _setup_package_wrappers() -> None:
    from hecos.modules.flows.core_logic.registry import _REGISTRY
    _REGISTRY["PACKAGE__ensure"] = {
        "name": "PACKAGE__ensure",
        "description": (
            "Checks whether a Hecos package (e.g. weather_pro, reminder, calendar, lists, net_search) "
            "is installed and active. In 'notify' mode it informs the user how to install it; "
            "in 'auto_install' mode it installs or re-enables it automatically via HPM."
        ),
        "params": {
            "package_id": "string (HPM package ID, e.g. weather_pro, reminder, calendar, lists, net_search)",
            "mode": "select:notify|auto_install (notify asks user; auto_install installs/enables automatically)",
            "announce_missing": "boolean (announce via Companion/chat/voice if missing — default: true)",
        },
        "category": "LOGIC",
        "icon": "📦",
        "fn": None,  # Dispatched via LOGIC_HANDLERS for direct access to context & branching
    }


def _notify_user(message: str, context: Dict[str, Any], severity: str = "info") -> None:
    """Best-effort notification via existing COMPANION__announce action."""
    try:
        from hecos.modules.flows.core_logic.registry import execute_action
        execute_action(
            "COMPANION__announce",
            {
                "message": message,
                "severity": severity,
                "_flow_id": context.get("_flow_id", "flow"),
            },
            context,
        )
    except Exception:
        from hecos.modules.flows.core_logic.registry import log
        log.info(f"[Flows.Package] {message}")


def _check_package_status(package_id: str) -> Dict[str, Any]:
    """Query Hecos Core Ecosystem Snapshot for package status (offline-safe)."""
    pid = str(package_id or "").strip().lower()
    if not pid:
        return {"installed": False, "package_id": "", "status": "invalid", "message": "Empty package_id."}

    try:
        from hecos.core.agent.module_awareness.repo_aggregator import get_ecosystem_snapshot
        from hecos.core.agent.module_awareness.capability_matcher import find_package_by_id_or_tag

        snap = get_ecosystem_snapshot(force_refresh=False, allow_network=False)
        pkg = find_package_by_id_or_tag(snap, pid)
        if isinstance(pkg, dict):
            st = str(pkg.get("status") or "").lower()
            name = pkg.get("name") or pid
            if st == "active":
                return {
                    "installed": True,
                    "package_id": pid,
                    "name": name,
                    "status": "active",
                    "version": pkg.get("installed_version") or "",
                    "message": f"Package '{name}' ({pid}) is installed and active.",
                }
            if st == "installed_disabled":
                return {
                    "installed": False,
                    "package_id": pid,
                    "name": name,
                    "status": "disabled",
                    "version": pkg.get("installed_version") or "",
                    "message": f"Package '{name}' ({pid}) is installed but disabled. Enable it in Package Library or run /pkg_install {pid}.",
                }
            return {
                "installed": False,
                "package_id": pid,
                "name": name,
                "status": "missing",
                "message": f"Package '{name}' ({pid}) is not installed. Install it from Package Library or run /pkg_install {pid}.",
            }
    except Exception as exc:
        from hecos.modules.flows.core_logic.registry import log
        log.warning(f"[Flows.Package] Ecosystem lookup failed for '{pid}': {exc}")

    return {
        "installed": False,
        "package_id": pid,
        "name": pid,
        "status": "missing",
        "message": f"Package '{pid}' is not installed. Install it from Package Library or run /pkg_install {pid}.",
    }


def handle_ensure_package(step: Dict[str, Any], context: Dict[str, Any], run_id: str, emit: Callable) -> Dict[str, Any]:
    """Runtime handler for PACKAGE__ensure with branch routing (true_branch / false_branch)."""
    from ..engine.evaluator import render

    params = step.get("params") or {}
    pkg_id = str(render(str(params.get("package_id") or ""), context)).strip().lower()
    mode = str(render(str(params.get("mode") or "notify"), context)).strip().lower()
    raw_ann = params.get("announce_missing", True)
    announce_missing = str(raw_ann).lower() not in ("false", "0", "no")

    step_id = str(step.get("id") or "")
    context.setdefault("_branch_results", {})

    info = _check_package_status(pkg_id)

    if not info.get("installed") and mode == "auto_install" and pkg_id:
        try:
            from hecos.core.agent.module_awareness.hot_installer import acquire_or_install_package
            from hecos.modules.flows.core_logic.registry import log
            log.info(f"[Flows.Package] Auto-installing/enabling '{pkg_id}' via HPM...")
            res = acquire_or_install_package(
                package_id=pkg_id,
                action="install_or_enable",
                user_confirmed=True,
            )
            ok = bool(res.get("ok") or res.get("success"))
            if ok:
                info = {
                    "installed": True,
                    "package_id": pkg_id,
                    "name": info.get("name") or pkg_id,
                    "status": "active",
                    "message": str(res.get("message") or f"Installed and activated '{pkg_id}'."),
                }
            else:
                info["status"] = "install_failed"
                info["message"] = str(res.get("message") or info["message"])
        except Exception as exc:
            info["status"] = "install_failed"
            info["message"] = f"Auto-install of '{pkg_id}' failed: {exc}. You can install it manually from Package Library or run /pkg_install {pkg_id}."

    is_ready = bool(info.get("installed"))
    context["_branch_results"][step_id] = "true_branch" if is_ready else "false_branch"

    if not is_ready and announce_missing:
        _notify_user(info["message"], context, severity="info")

    return info
