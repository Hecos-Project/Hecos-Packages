"""
Hecos Flows — CRUD, Metadata, Compiler & Backup Routes
========================================================
Registers page rendering, health, packs, CRUD, compiler, catalog,
presets, channels, variables, and backup/restore routes.
"""

import os
from flask import render_template, jsonify, request
from flask_login import login_required, current_user

from .helpers import get_flows_core, collect_flows_diagnostics


def register_crud_routes(app, cfg_mgr, base_dir: str, _log):
    """Register Flows page, CRUD, catalog, compiler, and backup routes."""

    @app.route("/flows")
    @login_required
    def flows_page():
        from hecos.core.i18n.translator import get_translator
        zconfig_data = cfg_mgr.reload()
        translations = get_translator().get_translations()
        ver = str(zconfig_data.get("version") or "1.0") if isinstance(zconfig_data, dict) else "1.0"
        return render_template("flows.html", zconfig=zconfig_data, translations=translations, version=ver)

    @app.route("/api/flows/health", methods=["GET"])
    @login_required
    def api_flows_health():
        try:
            diag = collect_flows_diagnostics(cfg_mgr, base_dir, _log)
            ok = bool(diag["bundle_js_exists"] and diag["bundle_css_exists"] and diag["dependencies"].get("yaml"))
            return jsonify({"ok": ok, "diagnostics": diag})
        except Exception as e:
            _log.error(f"[Flows.Health] Error: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/packs", methods=["GET"])
    @login_required
    def api_flows_packs():
        try:
            from hecos.core.flows_packs.loader import load_installed_flow_packs
            _, _, summaries = load_installed_flow_packs()
            return jsonify({"ok": True, "flow_packs": summaries})
        except Exception as e:
            _log.error(f"[Flows.API] GET /api/flows/packs failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/list", methods=["GET"])
    @login_required
    def api_flows_list():
        try:
            storage, *_ = get_flows_core()
            return jsonify({"ok": True, "flows": storage.list_flows()})
        except Exception as e:
            _log.error(f"[Flows.API] GET /api/flows/list failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/<flow_id>", methods=["GET"])
    @login_required
    def api_flows_get(flow_id):
        try:
            storage, *_ = get_flows_core()
            data = storage.get_flow(flow_id)
            yaml_t = storage.get_flow_yaml(flow_id)
            if data is None:
                return jsonify({"ok": False, "error": f"Flow '{flow_id}' not found."}), 404
            return jsonify({"ok": True, "flow": data, "yaml": yaml_t})
        except Exception as e:
            _log.error(f"[Flows.API] GET /api/flows/{flow_id} failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/<flow_id>/open", methods=["POST"])
    @login_required
    def api_flows_record_open(flow_id):
        try:
            storage, *_ = get_flows_core()
            if storage.get_flow(flow_id) is None:
                return jsonify({"ok": False, "error": f"Flow '{flow_id}' not found."}), 404
            stats = storage.record_flow_open(flow_id)
            return jsonify({"ok": True, "flow_id": flow_id, "stats": stats})
        except Exception as e:
            _log.error(f"[Flows.API] POST /api/flows/{flow_id}/open failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/save", methods=["POST"])
    @login_required
    def api_flows_save():
        try:
            payload = request.get_json(force=True)
            yaml_text = payload.get("yaml", "")
            if not yaml_text.strip():
                return jsonify({"ok": False, "error": "Empty YAML."}), 400
            storage, engine, validator, *_ = get_flows_core()
            is_valid, errors, flow_dict = validator.validate_yaml_string(yaml_text)
            if not is_valid:
                return jsonify({"ok": False, "errors": errors}), 422
            flow_id = storage.save_flow(flow_dict, raw_yaml=yaml_text)
            # Re-read the saved flow so schedule_flow / Companion sync see the
            # normalized `triggers:` and `trigger:` headers produced by storage!
            saved_flow = storage.get_flow(flow_id) or flow_dict
            engine.schedule_flow(saved_flow)
            async_sync = bool(payload.get("async_sync", False))

            def _post_save_sync():
                try:
                    from hecos.modules.flows.core_logic.builtins.subflow_nodes import register_subflow_actions
                    register_subflow_actions()
                except Exception:
                    pass
                ct = None
                try:
                    from hecos.core.proactive.flows_bridge import sync_flow_to_companion
                    ct = sync_flow_to_companion(saved_flow)
                except Exception:
                    pass
                return ct

            companion_topic = None
            companion_changed = False
            if async_sync:
                import threading as _threading
                _threading.Thread(target=_post_save_sync, daemon=True, name=f"FlowsSync-{flow_id}").start()
            else:
                companion_topic = _post_save_sync()
                companion_changed = bool(companion_topic) or (saved_flow.get("companion") is False)
            return jsonify({
                "ok": True,
                "flow_id": flow_id,
                "companion_topic": companion_topic,
                "companion_changed": companion_changed,
                "companion_sync_queued": async_sync,
            })
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/<flow_id>", methods=["DELETE"])
    @login_required
    def api_flows_delete(flow_id):
        try:
            storage, engine, *_ = get_flows_core()
            engine.unschedule_flow(flow_id)
            ok = storage.delete_flow(flow_id)
            still_in_pack = storage.get_flow(flow_id) is not None
            if not ok and not still_in_pack:
                return jsonify({"ok": False, "error": f"Flow '{flow_id}' not found."}), 404
            if ok and still_in_pack:
                # Local override deleted; reschedule the underlying immutable pack flow
                engine.schedule_flow(storage.get_flow(flow_id))
            try:
                from hecos.modules.flows.core_logic.builtins.subflow_nodes import register_subflow_actions
                register_subflow_actions()
            except Exception:
                pass
            return jsonify({"ok": True, "reset_to_pack": bool(ok and still_in_pack)})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/compile", methods=["POST"])
    @login_required
    def api_flows_compile():
        try:
            payload = request.get_json(force=True) or {}
            description = str(payload.get("description") or "").strip()
            flow_name = str(payload.get("flow_name") or "").strip() or None
            preset_id = str(payload.get("preset_id") or "").strip()
            if not description:
                return jsonify({"ok": False, "error": "No description provided."}), 400
            storage, engine, validator, compiler, *_ = get_flows_core()
            yaml_text, summary, flow_dict = compiler.compile_from_nlp(
                description=description,
                flow_name=flow_name,
                config=cfg_mgr.reload(),
                preset_id=preset_id,
            )
            return jsonify({"ok": True, "yaml": yaml_text, "summary": summary, "flow": flow_dict})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/validate", methods=["POST"])
    @login_required
    def api_flows_validate():
        try:
            payload = request.get_json(force=True)
            yaml_text = payload.get("yaml", "")
            storage, engine, validator, *_ = get_flows_core()
            is_valid, errors, _ = validator.validate_yaml_string(yaml_text)
            return jsonify({"ok": True, "valid": is_valid, "errors": errors})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/actions/catalog", methods=["GET"])
    @login_required
    def api_flows_catalog():
        try:
            storage, engine, validator, compiler, registry = get_flows_core()
            registry._auto_register_hecos_modules()
            try:
                from hecos.modules.flows.core_logic.builtins.subflow_nodes import register_subflow_actions
                register_subflow_actions()
            except Exception:
                pass
            return jsonify({"ok": True, "catalog": registry.get_catalog()})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/events/catalog", methods=["GET"])
    @login_required
    def api_flows_events_catalog():
        """Return live Event Bus topics, payload fields, and suggested filter values from Proactive core."""
        try:
            from hecos.core.proactive.events.registry import (
                get_category_catalog,
                get_merged_event_catalog,
            )
            from hecos.core.proactive.events.emits_loader import load_installed_manifest_emits
            from hecos.core.proactive.config.store import load_companion_config

            custom_events = None
            try:
                comp_cfg = load_companion_config()
                custom_events = getattr(comp_cfg, "custom_events", None)
            except Exception:
                pass

            lang = "en"
            try:
                zcfg = cfg_mgr.reload()
                lang = str(zcfg.get("language") or "en").lower()[:2]
            except Exception:
                pass

            categories_meta = get_category_catalog()
            merged = get_merged_event_catalog(custom_events=custom_events)
            emits = load_installed_manifest_emits()

            suggested_map = {
                "audio.sound.classified": {
                    "category_hint": ["dog_bark"],
                    "label": ["Dog", "Bark", "Speech", "Music", "Siren", "Glass", "Doorbell", "Applause", "Cough"],
                },
                "audio.sound.detected": {
                    "acoustic_kind": ["speech", "loud_impulse", "soft_sigh", "ambient_steady"],
                },
                "vision.pose.detected": {
                    "posture": ["upright", "hand_raised", "both_hands_up", "lying_or_fall"],
                },
                "vision.object.detected": {
                    "label": ["person", "cat", "dog", "cup", "cell phone", "bottle", "laptop"],
                },
                "vision.camera.occluded": {
                    "reason": ["black_frame", "low_contrast", "blocked_lens"],
                },
            }

            events_by_id = {}

            def _label_for(meta):
                if lang == "it":
                    return str(meta.get("label_it") or meta.get("label_en") or meta.get("label") or meta.get("id") or "")
                if lang == "es":
                    return str(meta.get("label_es") or meta.get("label_en") or meta.get("label") or meta.get("id") or "")
                return str(meta.get("label_en") or meta.get("label") or meta.get("id") or "")

            def _cat_label(cat_id):
                cmeta = categories_meta.get(cat_id) or {}
                if lang == "it":
                    return str(cmeta.get("label_it") or cmeta.get("label_en") or cat_id.title())
                if lang == "es":
                    return str(cmeta.get("label_es") or cmeta.get("label_en") or cat_id.title())
                return str(cmeta.get("label_en") or cat_id.title())

            for tid, meta in merged.items():
                if not tid or str(tid).startswith("custom."):
                    continue
                cat_id = str(meta.get("category") or "other").strip().lower()
                fields = [str(f).strip() for f in (meta.get("payload_fields") or []) if str(f).strip()]
                events_by_id[tid] = {
                    "id": str(tid),
                    "label": _label_for(meta),
                    "category": cat_id,
                    "category_label": _cat_label(cat_id),
                    "category_order": int((categories_meta.get(cat_id) or {}).get("order", 99)),
                    "description": str(meta.get("description") or ""),
                    "severity": str(meta.get("severity") or "info"),
                    "payload_fields": fields,
                    "suggested_values": suggested_map.get(tid, {}),
                }

            for tid, meta in emits.items():
                if not tid or tid in events_by_id or str(tid).startswith("custom."):
                    continue
                cat_id = str(meta.get("module") or "other").strip().lower()
                fields = [str(f).strip() for f in (meta.get("payload_fields") or []) if str(f).strip()]
                events_by_id[tid] = {
                    "id": str(tid),
                    "label": _label_for(meta),
                    "category": cat_id,
                    "category_label": str(meta.get("module_label") or _cat_label(cat_id)),
                    "category_order": int((categories_meta.get(cat_id) or {}).get("order", 50)),
                    "description": str(meta.get("description") or ""),
                    "severity": str(meta.get("severity") or "info"),
                    "payload_fields": fields,
                    "suggested_values": suggested_map.get(tid, {}),
                }

            events_list = sorted(
                events_by_id.values(),
                key=lambda e: (e["category_order"], e["category_label"].lower(), e["id"].lower()),
            )
            return jsonify({
                "ok": True,
                "events": events_list,
                "operators": [
                    {"value": "equals", "label": "equals (==)"},
                    {"value": "contains", "label": "contains"},
                    {"value": "not_contains", "label": "not contains"},
                    {"value": "gte", "label": ">= (gte)"},
                    {"value": "lte", "label": "<= (lte)"},
                    {"value": "gt", "label": "> (gt)"},
                    {"value": "lt", "label": "< (lt)"},
                ],
            })
        except Exception as e:
            _log.error(f"[Flows.API] GET /api/flows/events/catalog failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/global-presets", methods=["GET"])
    @login_required
    def api_flows_global_presets():
        try:
            from hecos.modules.flows.core_logic.preset_resolver import list_available_presets
            return jsonify({"ok": True, "presets": list_available_presets()})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/channels", methods=["GET"])
    @login_required
    def api_flows_channels():
        """Return delivery channels dynamically from Proactive Companion core (single source of truth)."""
        try:
            from hecos.core.proactive.presets.builtin_presets import ALL_DELIVERY_CHANNELS
            meta_map = {
                "voice_tts":         ("Voice TTS", "fa-volume-high"),
                "webui_toast":       ("Toast", "fa-bell"),
                "webui_chat":        ("Chat", "fa-comment-dots"),
                "presenter_feed":    ("Presenter", "fa-chalkboard-user"),
                "os_tray":           ("OS Tray", "fa-desktop"),
                "notifications_ext": ("External", "fa-paper-plane"),
            }
            channels = []
            for cid in ALL_DELIVERY_CHANNELS:
                lbl, icon = meta_map.get(cid, (cid.replace("_", " ").title(), "fa-paper-plane"))
                channels.append({"id": cid, "label": lbl, "icon": icon})
            return jsonify({"ok": True, "channels": channels})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/variables", methods=["GET"])
    @login_required
    def api_flows_variables():
        try:
            storage, *_ = get_flows_core()
            flows_dir = storage._get_flows_dir()
            variables = set()
            for fname in sorted(os.listdir(flows_dir)):
                if not fname.endswith(".yaml"):
                    continue
                try:
                    data = storage._load_yaml_file(os.path.join(flows_dir, fname))
                    for node in data.get("pipeline", []):
                        out_as = node.get("output_as")
                        if out_as and isinstance(out_as, str):
                            variables.add(out_as.strip())
                except Exception:
                    pass
            return jsonify({"ok": True, "variables": sorted(list(variables))})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/secrets", methods=["GET"])
    @login_required
    def api_flows_secrets_list():
        try:
            from hecos.modules.flows.core_logic.secret_store import list_secrets_meta
            return jsonify({"ok": True, "secrets": list_secrets_meta()})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/secrets", methods=["POST"])
    @login_required
    def api_flows_secrets_set():
        try:
            from hecos.modules.flows.core_logic.secret_store import set_secret
            data = request.get_json(force=True) or {}
            key = str(data.get("key") or "").strip()
            val = data.get("value")
            desc = str(data.get("description") or "").strip()
            if not key or val is None:
                return jsonify({"ok": False, "error": "Missing 'key' or 'value'."}), 400
            ok = set_secret(key, str(val), description=desc)
            if not ok:
                return jsonify({"ok": False, "error": "Failed to save secret."}), 500
            return jsonify({"ok": True, "key": key})
        except ValueError as ve:
            return jsonify({"ok": False, "error": str(ve)}), 400
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/secrets/<key>", methods=["DELETE"])
    @login_required
    def api_flows_secrets_delete(key):
        try:
            from hecos.modules.flows.core_logic.secret_store import delete_secret
            ok = delete_secret(key)
            if not ok:
                return jsonify({"ok": False, "error": f"Secret '{key}' not found."}), 404
            return jsonify({"ok": True, "key": key})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/backup", methods=["GET"])
    def api_flows_backup():
        from hecos.modules.web_ui.security_guards import is_valid_internal_backup_request
        _wui = (getattr(app, "hecos_config_manager", None) and app.hecos_config_manager.config or {}).get("plugins", {}).get("WEB_UI", {})
        if not current_user.is_authenticated and not is_valid_internal_backup_request(request, _wui):
            return jsonify({"ok": False, "error": "Unauthorized"}), 401
        try:
            storage, *_ = get_flows_core()
            summaries = storage.list_flows()
            bundle = [
                {"id": s["id"], "name": s["name"], "yaml": storage.get_flow_yaml(s["id"])}
                for s in summaries if storage.get_flow_yaml(s["id"]) is not None
            ]
            return jsonify({"ok": True, "flows": bundle, "count": len(bundle)})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/restore", methods=["POST"])
    def api_flows_restore():
        from hecos.modules.web_ui.security_guards import is_valid_internal_backup_request
        _wui = (getattr(app, "hecos_config_manager", None) and app.hecos_config_manager.config or {}).get("plugins", {}).get("WEB_UI", {})
        if not current_user.is_authenticated and not is_valid_internal_backup_request(request, _wui):
            return jsonify({"ok": False, "error": "Unauthorized"}), 401
        try:
            import yaml as _yaml
            storage, *_ = get_flows_core()
            data = request.get_json(force=True) or {}
            bundle = data.get("flows", [])
            mode = data.get("mode", "merge")
            if not isinstance(bundle, list):
                return jsonify({"ok": False, "error": "Invalid format: expected list of flows"}), 400
            if mode == "replace":
                for existing in storage.list_flows():
                    storage.delete_flow(existing["id"])
            imported = skipped = 0
            for entry in bundle:
                flow_id = entry.get("id", "").strip()
                yaml_text = entry.get("yaml", "").strip()
                if not flow_id or not yaml_text:
                    continue
                if mode == "merge" and storage.get_flow(flow_id) is not None:
                    skipped += 1
                    continue
                try:
                    parsed = _yaml.safe_load(yaml_text)
                    if not isinstance(parsed, dict):
                        continue
                    parsed["id"] = flow_id
                    storage.save_flow(parsed, raw_yaml=yaml_text)
                    imported += 1
                except Exception as exc:
                    _log.warning(f"[Flows.Restore] Failed to import flow '{flow_id}': {exc}")
            return jsonify({"ok": True, "imported": imported, "skipped": skipped}), 201
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500
