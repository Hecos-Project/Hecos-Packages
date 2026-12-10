"""
Root entrypoint for the HPM Sys Net module.
Re-exports SysNetTools, plugin metadata, legacy execute(), and the isolated
network watchdog package so Hecos module_scanner and importlib load cleanly.
"""
from __future__ import annotations

import importlib.util
import os
import sys

_HERE = os.path.dirname(os.path.abspath(__file__))


def _load_core_logic():
    """Load core_logic/main.py cleanly regardless of sys.path context."""
    try:
        from .core_logic import main as _core_main  # type: ignore
        return _core_main
    except Exception:
        core_main_path = os.path.join(_HERE, "core_logic", "main.py")
        spec = importlib.util.spec_from_file_location("hecos_hpm_sys_net_core_main", core_main_path)
        if spec is None or spec.loader is None:
            raise ImportError(f"Unable to locate sys_net core_logic/main.py at {core_main_path}")
        mod = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = mod
        spec.loader.exec_module(mod)
        return mod


_core = _load_core_logic()

SysNetTools = _core.SysNetTools
tools = _core.tools
info = _core.info
status = _core.status
execute = _core.execute
get_plugin = _core.get_plugin
is_admin = _core.is_admin

__all__ = [
    "SysNetTools",
    "tools",
    "info",
    "status",
    "execute",
    "get_plugin",
    "is_admin",
]
