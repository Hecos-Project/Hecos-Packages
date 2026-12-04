"""
Hecos Document Reader — Root Routes Proxy
Safe across both package imports and dynamic spec_from_file_location loads.
"""
import os
import importlib.util

try:
    from .web.routes import init_plugin_routes, register_routes
except Exception:
    _web_routes = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web", "routes.py")
    _spec = importlib.util.spec_from_file_location("_hecos_docreader_routes_proxy", _web_routes)
    _mod = importlib.util.module_from_spec(_spec)
    _spec.loader.exec_module(_mod)
    init_plugin_routes = _mod.init_plugin_routes
    register_routes = _mod.register_routes

__all__ = ["init_plugin_routes", "register_routes"]
