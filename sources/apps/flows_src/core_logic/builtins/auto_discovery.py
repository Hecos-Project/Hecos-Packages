from hecos.modules.flows.core_logic.registry import _REGISTRY, log
import time

def _auto_register_hecos_modules():
    """
    Scan active Hecos modules and register their public methods as Flow actions.
    This uses the existing registry.json commands catalog as the source of truth.
    """
    try:
        from hecos.core.system import module_loader
        from hecos.core.system.module_loader import get_plugin_module

        registry_path = module_loader.REGISTRY_PATH
        import json, os
        if not os.path.exists(registry_path):
            return

        with open(registry_path, encoding="utf-8") as f:
            reg = json.load(f)

        CATEGORY_MAP = {
            "AUDIO": "AUDIO", "REMINDER": "TIME", "CALENDAR": "TIME",
            "MAIL": "MAIL", "MESSENGER": "MESSAGING", "WEATHER": "DATA",
            "EXECUTOR": "SYSTEM", "BROWSER": "BROWSER", "WEB": "BROWSER",
            "WEBCAM": "VISION", "AUTOMATION": "AUTOMATION", "MEMORY": "MEMORY",
            "IMAGE_GEN": "MEDIA", "MEDIA_PLAYER": "MEDIA",
        }
        ICON_MAP = {
            "ACTION_PLANS":     "fas fa-list-check",
            "AUDIO":            "fas fa-volume-up",
            "AUTOMATION":       "fas fa-computer-mouse",
            "AWARENESS":        "fas fa-compass",
            "BROWSER":          "fas fa-globe",
            "BUILDER":          "fas fa-toolbox",
            "CALENDAR":         "fas fa-calendar",
            "CODER":            "fas fa-laptop-code",
            "COMPANION_CTRL":   "fas fa-robot",
            "CONTACTS":         "fas fa-address-book",
            "DASHBOARD":        "fas fa-gauge-high",
            "DOCS":             "fas fa-file-alt",
            "DOCUMENT_READER":  "fas fa-book-open",
            "DRIVE":            "fas fa-folder-open",
            "EXECUTOR":         "fas fa-terminal",
            "HELP":             "fas fa-book-open",
            "IMAGE_GEN":        "fas fa-images",
            "LISTS":            "fas fa-list-check",
            "MAIL":             "fas fa-envelope",
            "MAP":              "fas fa-map-location-dot",
            "MAPS":             "fas fa-map-location-dot",
            "MEDIA_PLAYER":     "fas fa-clapperboard",
            "MEMORY":           "fas fa-brain",
            "MERMAID_DIAGRAMS": "fas fa-diagram-project",
            "MESSENGER":        "fas fa-comments",
            "MODELS":           "fas fa-microchip",
            "NETSEARCH":        "fas fa-magnifying-glass",
            "NOTIFICATIONS":    "fas fa-bell",
            "PERSONALITY":      "fas fa-masks-theater",
            "QUICK_LINKS":      "fas fa-link",
            "REMINDER":         "fas fa-bell",
            "REMOTE_TRIGGERS":  "fas fa-satellite-dish",
            "SYS_NET":          "fas fa-network-wired",
            "TEMPLATES":        "fas fa-file-alt",
            "USERS":            "fas fa-users",
            "WEATHER":          "fas fa-cloud-sun",
            "WEATHER_PRO":      "fas fa-cloud-sun",
            "WEB":              "fas fa-globe",
            "WEB_UI":           "fas fa-desktop",
            "WEBCAM":           "fas fa-video",
            "WEBCAM_PRO":       "fas fa-video",
        }

        KNOWN_PARAMS = {
            "EXECUTOR__execute_slash_command": {"command": "string"},
            "EXECUTOR__execute_background_command": {"command": "string"},
            "EXECUTOR__execute_shell_command": {"command": "string"},
            "EXECUTOR__run_python_code": {"code": "string"},
            "EXECUTOR__read_file": {"file_path": "string", "start_line": "integer", "end_line": "integer"},
            "EXECUTOR__write_file": {"file_path": "string", "content": "string", "mode": "string"},
            "EXECUTOR__patch_file": {"file_path": "string", "old_text": "string", "new_text": "string"},
            "EXECUTOR__delete_file": {"file_path": "string"},
            "EXECUTOR__create_dir": {"directory_path": "string"},
            "EXECUTOR__list_dir": {"directory_path": "string"},
            "EXECUTOR__kill_process": {"name": "string"},
            # ── Mail ──────────────────────────────────────────────────────────────
            "MAIL__send_email": {
                "to":            "string (recipient email or contact name)",
                "subject":       "string (email subject — overridden if template_id is set)",
                "body":          "string (email body — overridden if template_id is set)",
                "cc":            "string (optional CC addresses)",
                "bcc":           "string (optional BCC addresses)",
                "is_html":       "boolean (true = body is HTML)",
                "template_id":   "string (optional — ID of an email template to use)",
                "template_vars": "dict   (optional — variable values to interpolate in the template, e.g. {\"nome\": \"Mario\"})",
            },
            # ── Messenger ─────────────────────────────────────────────────────────
            "MESSENGER__send_message": {
                "to":            "string (recipient — prefix with platform, e.g. 'telegram:@username')",
                "text":          "string (message text — overridden if template_id is set)",
                "platform":      "string (optional — 'telegram' | 'whatsapp' | 'discord')",
                "template_id":   "string (optional — ID of a messenger template to use)",
                "template_vars": "dict   (optional — variable values to interpolate in the template)",
            },
            "WEATHER__get_forecast": {"location": "string"},
            # ── Weather Pro ───────────────────────────────────────────────────────
            "WEATHER_PRO__get_current_weather": {"city": "string (optional — blank uses configured default city)"},
            "WEATHER_PRO__get_weather_forecast": {"city": "string (optional)", "days": "integer (1-14)"},
            # ── Reminder ──────────────────────────────────────────────────────────
            "REMINDER__set_reminder": {
                "title": "string (reminder text)",
                "when": "string (e.g. 'in 15 minutes', 'tomorrow 09:00', ISO time)",
                "repeat": "string (optional: daily, weekly, etc.)",
                "interactive": "boolean (optional)",
            },
            "REMINDER__list_reminders": {},
            # ── Calendar ──────────────────────────────────────────────────────────
            "CALENDAR__add_event": {"title": "string", "start": "string (date/time)", "end": "string (optional)"},
            "CALENDAR__list_events": {"n": "integer (number of upcoming events, default 10)"},
            # ── Lists Manager ─────────────────────────────────────────────────────
            "LISTS__add_to_list": {
                "list_name": "string (list name, created automatically if needed)",
                "items": "string (comma/newline-separated items or list)",
                "priority": "integer (optional)",
                "label": "string (optional)",
            },
            "LISTS__show_list": {"list_name": "string"},
            "LISTS__list_lists": {},
            # ── Net Search ────────────────────────────────────────────────────────
            "NETSEARCH__web_search": {"query": "string", "max_results": "integer (default 10)"},
            # ── Ecosystem Awareness ───────────────────────────────────────────────
            "AWARENESS__acquire_package": {
                "package_id": "string (e.g. weather_pro, reminder, lists)",
                "action": "select:install_or_enable|update",
                "repo_filter": "string (optional)",
                "user_confirmed": "boolean (must be true to install)",
            },
            "AWARENESS__inspect_package": {"package_id": "string", "repo_filter": "string (optional)"},
            "AWARENESS__search_capability": {"query": "string"},
            # ── Dashboard ─────────────────────────────────────────────────────────
            "DASHBOARD__get_backend_status": {},
            "DASHBOARD__get_system_resources": {},
            "DASHBOARD__get_full_dashboard": {},
        }

        # Dynamically enrich parameter schemas from live module tool_schema + dormant lazy plugins
        dynamic_params: dict[str, dict[str, str]] = {}
        try:
            schema_items = list(module_loader.get_tools_schema() or [])
            try:
                from hecos.core.system.module_docs import _lazy_tool_schemas
                seen_names = {
                    str((it.get("function") or {}).get("name") or "")
                    for it in schema_items
                    if isinstance(it, dict)
                }
                for _lazy_list in list((_lazy_tool_schemas or {}).values()):
                    for _lt in (_lazy_list or []):
                        if not isinstance(_lt, dict):
                            continue
                        _lname = str((_lt.get("function") or {}).get("name") or "")
                        if _lname and _lname not in seen_names:
                            schema_items.append(_lt)
                            seen_names.add(_lname)
            except Exception as lazy_exc:
                log.debug(f"[Flows.Registry] Lazy schema enrichment skipped: {lazy_exc}")
            for item in schema_items:
                fn = item.get("function") if isinstance(item, dict) else None
                if not isinstance(fn, dict):
                    continue
                fname = str(fn.get("name") or "")
                props = (fn.get("parameters") or {}).get("properties") or {}
                req = set((fn.get("parameters") or {}).get("required") or [])
                if not fname or not isinstance(props, dict):
                    continue
                p_map: dict[str, str] = {}
                for pk, pmeta in props.items():
                    if not isinstance(pmeta, dict):
                        p_map[str(pk)] = "string"
                        continue
                    enum_vals = pmeta.get("enum")
                    ptype = str(pmeta.get("type") or "string")
                    pdesc = str(pmeta.get("description") or "").strip()
                    if isinstance(enum_vals, list) and enum_vals:
                        spec = "select:" + "|".join(str(v) for v in enum_vals)
                    elif ptype == "boolean":
                        spec = "boolean"
                    elif ptype in ("integer", "number"):
                        spec = ptype
                    elif ptype == "array":
                        spec = "list"
                    elif ptype == "object":
                        spec = "dict"
                    else:
                        spec = "string"
                    if pk not in req and "optional" not in pdesc.lower():
                        hint = f"optional — {pdesc[:90]}" if pdesc else "optional"
                    else:
                        hint = pdesc[:90]
                    p_map[str(pk)] = f"{spec} ({hint})" if hint else spec
                dynamic_params[fname] = p_map
        except Exception as schema_exc:
            log.debug(f"[Flows.Registry] Dynamic schema enrichment skipped: {schema_exc}")

        for module_tag, module_info in reg.items():
            commands = module_info.get("commands", {})
            category = CATEGORY_MAP.get(module_tag, "PLUGINS")
            icon = ICON_MAP.get(module_tag, "fas fa-cube")

            for cmd_name, cmd_desc in commands.items():
                action_name = f"{module_tag}__{cmd_name}"
                if action_name not in _REGISTRY:
                    # Prefer explicit KNOWN_PARAMS (rich Flow hints like template_vars),
                    # otherwise use dynamically discovered tool_schema params.
                    params_spec = KNOWN_PARAMS.get(action_name) or dynamic_params.get(action_name, {})
                    _REGISTRY[action_name] = {
                        "name":        action_name,
                        "description": cmd_desc,
                        "params":      params_spec,
                        "category":    category,
                        "icon":        icon,
                        "fn":          None,   # resolved at execute time via module_loader
                    }

        log.info(f"[Flows.Registry] Auto-registered {len(_REGISTRY)} actions from Hecos modules.")
    except Exception as e:
        log.warning(f"[Flows.Registry] Auto-registration incomplete: {e}")


