"""
Hecos Flows — HPM Package API
================================
Flask routes for the Flows System App.
Wrapped as an HPM plugin entry point: init_plugin_routes(app, cfg_mgr).

All imports from hecos.modules.flows.* are now redirected to
the package's own core_logic module (installed by HPM into hpm/flows/).
"""

import logging
import time
import json

log = logging.getLogger("HecosFlows.Routes")


def init_plugin_routes(app, cfg_mgr, hecos_root=None, logger=None, **kwargs):
    """HPM entry point — register all /flows routes on the Flask app."""
    # If logger is not provided but hecos_root was a logger by mistake (backward compat)
    if hasattr(hecos_root, 'info'):
        logger = hecos_root
    _log = logger or log

    from flask import render_template, jsonify, request, Response, stream_with_context
    from flask_login import login_required, current_user

    # ── Helpers to import from the installed package core_logic ──────────────
    def _flows():
        """Lazy import of the flows core_logic module."""
        try:
            from hecos.modules.flows.core_logic import storage, engine, validator, compiler, registry
            return storage, engine, validator, compiler, registry
        except ImportError:
            # Fallback: still-resident hecos.modules.flows (transition period)
            from hecos.modules import flows as _f_pkg
            from hecos.modules.flows.core_logic import storage, engine, validator, compiler, registry
            return storage, engine, validator, compiler, registry

    # ── Page ─────────────────────────────────────────────────────────────────

    def _collect_flows_diagnostics():
        import os
        base_dir = os.path.dirname(os.path.abspath(__file__))
        dist_dir = os.path.join(base_dir, "web_ui", "assets", "js", "dist")
        bundle_js = os.path.join(dist_dir, "flows_canvas.bundle.js")
        bundle_css = os.path.join(dist_dir, "flows_canvas.css")

        deps = {}
        for mod_name in ("yaml", "jinja2", "apscheduler"):
            try:
                __import__(mod_name)
                deps[mod_name] = True
            except ImportError:
                deps[mod_name] = False

        actions_count = 0
        flows_count = 0
        companion_synced_count = 0
        event_flows_count = 0
        flow_packs_count = 0
        pack_flows_count = 0
        flows_dir = ""
        try:
            st, _, _, _, reg = _flows()
            cat = reg.get_catalog() or {}
            actions_count = sum(len(v) for v in cat.values())
            flows_dir = st._get_flows_dir()
            all_flows = st.list_flows() or []
            flows_count = len(all_flows)
            for fs in all_flows:
                if fs.get("is_pack_flow") and not fs.get("is_core_builtin"):
                    pack_flows_count += 1
                fd = st.get_flow(fs["id"]) or {}
                if (fd.get("companion") or {}).get("topic"):
                    companion_synced_count += 1
                if (fd.get("trigger") or {}).get("type") in ("event", "metric_watch"):
                    event_flows_count += 1
            try:
                from hecos.core.flows_packs.loader import load_installed_flow_packs
                _, _, _packs = load_installed_flow_packs()
                flow_packs_count = len(_packs)
            except Exception:
                pass
        except Exception as exc:
            _log.warning(f"[Flows.Diagnostics] Catalog check error: {exc}")

        scheduler_enabled = True
        try:
            cfg = cfg_mgr.reload() or {}
            scheduler_enabled = bool(cfg.get("plugins", {}).get("FLOWS", {}).get("scheduler_enabled", True))
        except Exception:
            pass

        return {
            "bundle_js_exists": os.path.isfile(bundle_js),
            "bundle_js_bytes": os.path.getsize(bundle_js) if os.path.isfile(bundle_js) else 0,
            "bundle_css_exists": os.path.isfile(bundle_css),
            "bundle_css_bytes": os.path.getsize(bundle_css) if os.path.isfile(bundle_css) else 0,
            "dist_dir": dist_dir,
            "flows_dir": flows_dir,
            "flows_count": flows_count,
            "flow_packs_count": flow_packs_count,
            "pack_flows_count": pack_flows_count,
            "companion_synced_count": companion_synced_count,
            "event_flows_count": event_flows_count,
            "scheduler_enabled": scheduler_enabled,
            "dependencies": deps,
            "actions_count": actions_count,
        }

    # Log startup health check so missing bundles or deps are obvious immediately
    try:
        _diag = _collect_flows_diagnostics()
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
            diag = _collect_flows_diagnostics()
            ok = bool(diag["bundle_js_exists"] and diag["bundle_css_exists"] and diag["dependencies"].get("yaml"))
            return jsonify({"ok": ok, "diagnostics": diag})
        except Exception as e:
            _log.error(f"[Flows.Health] Error: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    # ── REST API ──────────────────────────────────────────────────────────────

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
            storage, *_ = _flows()
            return jsonify({"ok": True, "flows": storage.list_flows()})
        except Exception as e:
            _log.error(f"[Flows.API] GET /api/flows/list failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/<flow_id>", methods=["GET"])
    @login_required
    def api_flows_get(flow_id):
        try:
            storage, *_ = _flows()
            data   = storage.get_flow(flow_id)
            yaml_t = storage.get_flow_yaml(flow_id)
            if data is None:
                return jsonify({"ok": False, "error": f"Flow '{flow_id}' not found."}), 404
            return jsonify({"ok": True, "flow": data, "yaml": yaml_t})
        except Exception as e:
            _log.error(f"[Flows.API] GET /api/flows/{flow_id} failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/save", methods=["POST"])
    @login_required
    def api_flows_save():
        try:
            payload = request.get_json(force=True)
            yaml_text = payload.get("yaml", "")
            if not yaml_text.strip():
                return jsonify({"ok": False, "error": "Empty YAML."}), 400
            storage, engine, validator, *_ = _flows()
            is_valid, errors, flow_dict = validator.validate_yaml_string(yaml_text)
            if not is_valid:
                return jsonify({"ok": False, "errors": errors}), 422
            flow_id = storage.save_flow(flow_dict, raw_yaml=yaml_text)
            engine.schedule_flow(flow_dict)
            try:
                from hecos.core.proactive.flows_bridge import sync_flow_to_companion
                sync_flow_to_companion(flow_dict)
            except Exception:
                pass
            return jsonify({"ok": True, "flow_id": flow_id})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/<flow_id>", methods=["DELETE"])
    @login_required
    def api_flows_delete(flow_id):
        try:
            storage, engine, *_ = _flows()
            engine.unschedule_flow(flow_id)
            ok = storage.delete_flow(flow_id)
            still_in_pack = storage.get_flow(flow_id) is not None
            if not ok and not still_in_pack:
                return jsonify({"ok": False, "error": f"Flow '{flow_id}' not found."}), 404
            if ok and still_in_pack:
                # Local override deleted; reschedule the underlying immutable pack flow
                engine.schedule_flow(storage.get_flow(flow_id))
            return jsonify({"ok": True, "reset_to_pack": bool(ok and still_in_pack)})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/<flow_id>/run", methods=["POST"])
    @login_required
    def api_flows_run(flow_id):
        try:
            storage, engine, *_ = _flows()
            existing = engine.get_active_run(flow_id)
            if existing:
                return jsonify({"ok": False, "error": "already_running", "run_id": existing}), 409
            flow_data = storage.get_flow(flow_id)
            if flow_data is None:
                return jsonify({"ok": False, "error": f"Flow '{flow_id}' not found."}), 404
            pipeline = flow_data.get("pipeline", [])
            start_nodes = [n for n in pipeline if n.get("action") == "CONTROL__start"]
            if not start_nodes:
                return jsonify({"ok": False, "error": "Flow cannot start: missing CONTROL__start node."}), 400
            all_disabled = all(
                n.get("disabled", False) and n.get("disable_mode", "skip") == "stop"
                for n in start_nodes
            )
            if all_disabled:
                return jsonify({"ok": False, "error": "Flow cannot start: CONTROL__start node is stopped."}), 400
            run_id = engine.run_flow_async(flow_data)
            return jsonify({"ok": True, "run_id": run_id})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/stop-all", methods=["POST"])
    @login_required
    def api_flows_stop_all():
        try:
            _, engine, *_ = _flows()
            stopped = engine.abort_all_runs()
            return jsonify({"ok": True, "stopped": stopped, "count": len(stopped)})
        except Exception as e:
            _log.error(f"[Flows.API] POST /api/flows/stop-all failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/<flow_id>/stop", methods=["POST"])
    @login_required
    def api_flows_stop(flow_id):
        try:
            storage, engine, *_ = _flows()
            run_id = engine.get_active_run(flow_id)
            if not run_id:
                return jsonify({"ok": False, "error": "not_running"}), 404
            engine.abort_run(run_id)
            return jsonify({"ok": True, "run_id": run_id})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/run/<run_id>/input", methods=["POST"])
    @login_required
    def api_flows_deliver_input(run_id):
        try:
            storage, engine, *_ = _flows()
            payload = request.get_json(force=True)
            text = str(payload.get("text", "")).strip()
            if not text:
                return jsonify({"ok": False, "error": "Empty input."}), 400
            ok = engine.deliver_user_input(run_id, text)
            if not ok:
                return jsonify({"ok": False, "error": "No flow waiting for input with that run_id."}), 404
            return jsonify({"ok": True, "run_id": run_id})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/pending_inputs", methods=["GET"])
    @login_required
    def api_flows_pending_inputs():
        try:
            storage, engine, *_ = _flows()
            return jsonify({"ok": True, "pending": engine.get_all_pending_input_runs()})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/<flow_id>/pause", methods=["POST"])
    @login_required
    def api_flows_pause(flow_id):
        try:
            _, engine, *_ = _flows()
            run_id = engine.get_active_run(flow_id)
            if not run_id:
                return jsonify({"ok": False, "error": "not_running"}), 404
            engine.pause_run(run_id, flow_id=flow_id)
            return jsonify({"ok": True, "run_id": run_id, "paused": True})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/<flow_id>/resume", methods=["POST"])
    @login_required
    def api_flows_resume(flow_id):
        try:
            _, engine, *_ = _flows()
            run_id = engine.get_active_run(flow_id)
            if not run_id:
                return jsonify({"ok": False, "error": "not_running"}), 404
            ok = engine.resume_run(run_id)
            return jsonify({"ok": True, "run_id": run_id, "paused": not ok})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/<flow_id>/status", methods=["GET"])
    @login_required
    def api_flows_status(flow_id):
        try:
            storage, engine, *_ = _flows()
            run_id = engine.get_active_run(flow_id)
            return jsonify({
                "ok": True,
                "running": run_id is not None,
                "paused": bool(run_id and engine.is_run_paused(run_id)),
                "run_id": run_id,
            })
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/running", methods=["GET"])
    @login_required
    def api_flows_all_running():
        try:
            storage, engine, *_ = _flows()
            return jsonify({
                "ok": True,
                "running": engine.get_all_active_runs(),
                "paused": engine.get_all_paused_runs(),
                "activity": _get_activity_snapshot(),
            })
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    def _get_activity_snapshot(afterglow_ms: int = 4500, limit: int = 50):
        try:
            from hecos.core.proactive.live_activity import get_live_activity_tracker
            return get_live_activity_tracker().get_snapshot(afterglow_ms=afterglow_ms, limit=limit)
        except Exception:
            return {"ok": False, "active_count": 0, "active": [], "by_topic": {}, "by_flow": {}, "recent": []}

    def _set_flows_enabled_batch(flow_ids, enabled: bool):
        """Enable/disable 1+ flows with bidirectional Proactive Companion sync.
        Pure virtual Core Companion flows update companion.yaml directly without
        spawning redundant YAML overrides inside workspace/flows/.
        """
        storage, engine, *_ = _flows()
        updated = []
        skipped = []
        companion_updates = {}  # topic -> enabled

        for fid in flow_ids:
            fid = str(fid or "").strip()
            if not fid:
                continue
            flow_data = storage.get_flow(fid)
            if not flow_data:
                skipped.append(fid)
                continue
            comp = flow_data.get("companion") if isinstance(flow_data.get("companion"), dict) else {}
            topic = str(comp.get("topic") or "").strip()
            is_core_virtual = bool(comp.get("is_core_builtin")) and not storage.has_local_override(fid)

            if is_core_virtual and topic:
                companion_updates[topic] = bool(enabled)
                updated.append(fid)
            else:
                if storage.update_flow_field(fid, "enabled", bool(enabled)):
                    updated.append(fid)
                    if enabled:
                        refreshed = storage.get_flow(fid)
                        if refreshed:
                            engine.schedule_flow(refreshed)
                    else:
                        engine.unschedule_flow(fid)
                    if topic:
                        companion_updates[topic] = bool(enabled)
                else:
                    skipped.append(fid)

        if companion_updates:
            try:
                from hecos.core.proactive import (
                    RuleConfig,
                    get_proactive_engine,
                    load_companion_config,
                    save_companion_config,
                )
                cfg = load_companion_config()
                changed_cmp = False
                for topic, en in companion_updates.items():
                    if topic in cfg.rules:
                        if bool(cfg.rules[topic].enabled) != bool(en):
                            cfg.rules[topic].enabled = bool(en)
                            changed_cmp = True
                    else:
                        cfg.rules[topic] = RuleConfig(enabled=bool(en))
                        changed_cmp = True
                if changed_cmp:
                    save_companion_config(cfg)
                    eng = get_proactive_engine()
                    eng.sync_sensors_with_config(cfg)
                    eng._broadcast_status(cfg)
                else:
                    try:
                        from hecos.core.flows_packs.builtin_companion import invalidate_core_companion_cache
                        invalidate_core_companion_cache()
                    except Exception:
                        pass
            except Exception as exc:
                _log.warning(f"[Flows.API] Companion sync during toggle failed: {exc}")

        return updated, skipped, len(companion_updates)

    @app.route("/api/flows/activity", methods=["GET"])
    @login_required
    def api_flows_activity():
        try:
            afterglow = int(request.args.get("afterglow_ms", "4500"))
            limit = int(request.args.get("limit", "60"))
            return jsonify(_get_activity_snapshot(afterglow_ms=afterglow, limit=limit))
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/activity/clear", methods=["POST"])
    @login_required
    def api_flows_activity_clear():
        try:
            from hecos.core.proactive.live_activity import get_live_activity_tracker
            get_live_activity_tracker().clear_feed()
            return jsonify({"ok": True})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/group/toggle", methods=["POST"])
    @login_required
    def api_flows_group_toggle():
        try:
            payload = request.get_json(force=True) or {}
            enabled = bool(payload.get("enabled", True))
            flow_ids = payload.get("flow_ids")
            group_name = str(payload.get("group") or "").strip()
            storage, *_ = _flows()
            if not isinstance(flow_ids, list) or not flow_ids:
                if not group_name:
                    return jsonify({"ok": False, "error": "Missing group or flow_ids."}), 400
                flow_ids = [f["id"] for f in storage.list_flows() if (f.get("group") or "General") == group_name]
            updated, skipped, cmp_synced = _set_flows_enabled_batch(flow_ids, enabled)
            return jsonify({"ok": True, "enabled": enabled, "updated": updated, "skipped": skipped, "companion_synced": cmp_synced})
        except Exception as e:
            _log.error(f"[Flows.API] POST /api/flows/group/toggle failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/group/run", methods=["POST"])
    @login_required
    def api_flows_group_run():
        try:
            payload = request.get_json(force=True) or {}
            flow_ids = payload.get("flow_ids")
            group_name = str(payload.get("group") or "").strip()
            storage, engine, *_ = _flows()
            if not isinstance(flow_ids, list) or not flow_ids:
                if not group_name:
                    return jsonify({"ok": False, "error": "Missing group or flow_ids."}), 400
                flow_ids = [f["id"] for f in storage.list_flows() if (f.get("group") or "General") == group_name]
            started = []
            skipped = []
            for fid in flow_ids:
                fid = str(fid or "").strip()
                if not fid:
                    continue
                if engine.get_active_run(fid):
                    skipped.append({"id": fid, "reason": "already_running"})
                    continue
                flow_data = storage.get_flow(fid)
                if not flow_data:
                    skipped.append({"id": fid, "reason": "not_found"})
                    continue
                pipeline = flow_data.get("pipeline", [])
                start_nodes = [n for n in pipeline if n.get("action") == "CONTROL__start"]
                if not start_nodes:
                    skipped.append({"id": fid, "reason": "missing_start"})
                    continue
                all_disabled = all(n.get("disabled", False) and n.get("disable_mode", "skip") == "stop" for n in start_nodes)
                if all_disabled:
                    skipped.append({"id": fid, "reason": "start_stopped"})
                    continue
                run_id = engine.run_flow_async(flow_data)
                started.append({"id": fid, "run_id": run_id})
            return jsonify({"ok": True, "started": started, "skipped": skipped, "count": len(started)})
        except Exception as e:
            _log.error(f"[Flows.API] POST /api/flows/group/run failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/group/stop", methods=["POST"])
    @login_required
    def api_flows_group_stop():
        try:
            payload = request.get_json(force=True) or {}
            flow_ids = payload.get("flow_ids")
            group_name = str(payload.get("group") or "").strip()
            storage, engine, *_ = _flows()
            if not isinstance(flow_ids, list) or not flow_ids:
                if not group_name:
                    return jsonify({"ok": False, "error": "Missing group or flow_ids."}), 400
                flow_ids = [f["id"] for f in storage.list_flows() if (f.get("group") or "General") == group_name]
            stopped = []
            for fid in flow_ids:
                fid = str(fid or "").strip()
                run_id = engine.get_active_run(fid)
                if run_id:
                    engine.abort_run(run_id)
                    stopped.append({"id": fid, "run_id": run_id})
            return jsonify({"ok": True, "stopped": stopped, "count": len(stopped)})
        except Exception as e:
            _log.error(f"[Flows.API] POST /api/flows/group/stop failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/<flow_id>/enable", methods=["POST"])
    @login_required
    def api_flows_enable(flow_id):
        try:
            updated, _, cmp_synced = _set_flows_enabled_batch([flow_id], True)
            if not updated:
                return jsonify({"ok": False, "error": "Not found."}), 404
            return jsonify({"ok": True, "companion_synced": cmp_synced})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/<flow_id>/disable", methods=["POST"])
    @login_required
    def api_flows_disable(flow_id):
        try:
            updated, _, cmp_synced = _set_flows_enabled_batch([flow_id], False)
            if not updated:
                return jsonify({"ok": False, "error": "Not found."}), 404
            return jsonify({"ok": True, "companion_synced": cmp_synced})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/archive", methods=["GET"])
    @login_required
    def api_flows_archive_list():
        try:
            limit = int(request.args.get("limit", 50))
            offset = int(request.args.get("offset", 0))
            storage, *_ = _flows()
            runs = storage.list_archived_runs(limit, offset)
            return jsonify({"ok": True, "runs": runs})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/archive/<run_id>", methods=["GET"])
    @login_required
    def api_flows_archive_get(run_id):
        try:
            storage, *_ = _flows()
            run = storage.get_archived_run(run_id)
            if not run:
                return jsonify({"ok": False, "error": "Not found"}), 404
            return jsonify({"ok": True, "run": run})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/compile", methods=["POST"])
    @login_required
    def api_flows_compile():
        try:
            payload     = request.get_json(force=True)
            description = payload.get("description", "").strip()
            flow_name   = payload.get("flow_name", "").strip() or None
            if not description:
                return jsonify({"ok": False, "error": "No description provided."}), 400
            storage, engine, validator, compiler, *_ = _flows()
            yaml_text, summary, flow_dict = compiler.compile_from_nlp(
                description=description,
                flow_name=flow_name,
                config=cfg_mgr.reload(),
            )
            return jsonify({"ok": True, "yaml": yaml_text, "summary": summary, "flow": flow_dict})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/validate", methods=["POST"])
    @login_required
    def api_flows_validate():
        try:
            payload   = request.get_json(force=True)
            yaml_text = payload.get("yaml", "")
            storage, engine, validator, *_ = _flows()
            is_valid, errors, _ = validator.validate_yaml_string(yaml_text)
            return jsonify({"ok": True, "valid": is_valid, "errors": errors})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/actions/catalog", methods=["GET"])
    @login_required
    def api_flows_catalog():
        try:
            storage, engine, validator, compiler, registry = _flows()
            registry._auto_register_hecos_modules()
            return jsonify({"ok": True, "catalog": registry.get_catalog()})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/variables", methods=["GET"])
    @login_required
    def api_flows_variables():
        try:
            import os
            storage, *_ = _flows()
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

    # ── SSE: Real-time execution log ─────────────────────────────────────────

    @app.route("/api/flows/<flow_id>/log/stream", methods=["GET"])
    @login_required
    def api_flows_log_stream(flow_id):
        storage, engine, *_ = _flows()
        run_id = request.args.get("run_id", "latest")
        bus    = engine.get_event_bus()
        queue  = bus.subscribe(run_id)

        def _generate():
            try:
                yield f"data: {json.dumps({'type': 'connected', 'run_id': run_id})}\n\n"
                timeout = time.time() + 300
                idx = 0
                while time.time() < timeout:
                    while idx < len(queue):
                        event = queue[idx]
                        idx += 1
                        yield f"data: {json.dumps(event)}\n\n"
                        if event.get("type") == "stream_end":
                            return
                    time.sleep(0.15)
                yield f"data: {json.dumps({'type': 'timeout'})}\n\n"
            finally:
                pass

        return Response(
            stream_with_context(_generate()),
            mimetype="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    # ── Backup / Restore ─────────────────────────────────────────────────────

    @app.route("/api/flows/backup", methods=["GET"])
    def api_flows_backup():
        from hecos.modules.web_ui.security_guards import is_valid_internal_backup_request
        _wui = (getattr(app, "hecos_config_manager", None) and app.hecos_config_manager.config or {}).get("plugins", {}).get("WEB_UI", {})
        if not current_user.is_authenticated and not is_valid_internal_backup_request(request, _wui):
            return jsonify({"ok": False, "error": "Unauthorized"}), 401
        try:
            storage, *_ = _flows()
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
            storage, *_ = _flows()
            data   = request.get_json(force=True) or {}
            bundle = data.get("flows", [])
            mode   = data.get("mode", "merge")
            if not isinstance(bundle, list):
                return jsonify({"ok": False, "error": "Invalid format: expected list of flows"}), 400
            if mode == "replace":
                for existing in storage.list_flows():
                    storage.delete_flow(existing["id"])
            imported = skipped = 0
            for entry in bundle:
                flow_id   = entry.get("id", "").strip()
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
                    log.warning(f"[Flows.Restore] Failed to import flow '{flow_id}': {exc}")
            return jsonify({"ok": True, "imported": imported, "skipped": skipped}), 201
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    # ── Live Radar Sci-Fi Sounds (persistent, custom paths, resilient fallback) ─
    _AUDIO_EXTS = (".wav", ".mp3", ".ogg", ".aac", ".flac", ".m4a")
    _DEFAULT_RADAR_SOUNDS = {
        "firing":     {"file": "button-click-1.wav",                "vol": 0.28, "gap": 240, "label": "Event Firing (Companion)"},
        "running":    {"file": "sci-fi-sweep-2522.wav",             "vol": 0.26, "gap": 650, "label": "Flow Started"},
        "delivered":  {"file": "bleep-confirmation-2520.wav",       "vol": 0.16, "gap": 380, "label": "Event Delivered"},
        "done":       {"file": "bleep-confirmation-2520.wav",       "vol": 0.16, "gap": 380, "label": "Flow Completed"},
        "error":      {"file": "electric-buzz-glitch-2594.wav",     "vol": 0.26, "gap": 600, "label": "Error Alert"},
        "aborted":    {"file": "electric-buzz-glitch-2594.wav",     "vol": 0.18, "gap": 600, "label": "Flow Aborted / Stopped"},
        "view":       {"file": "interface-option-select-2573.wav",  "vol": 0.18, "gap": 150, "label": "Switch View (Feed/Lamp/Brain/Bridge)"},
        "click":      {"file": "on-or-off-light-switch-tap-2585.wav", "vol": 0.24, "gap": 90,  "label": "Click Lamp / Neuron / Key"},
        "transition": {"file": "transition-slide-3120.wav",         "vol": 0.20, "gap": 280, "label": "Fullscreen / Pop-Out"},
        "chirp":      {"file": "item-chirp-3212.wav",               "vol": 0.18, "gap": 250, "label": "Secondary Chirp"},
    }

    def _sound_dirs():
        import os
        from hecos.core.constants import HECOS_DIR
        return [
            os.path.join(HECOS_DIR, "assets", "sounds"),
            os.path.join(HECOS_DIR, "hpm", "libraries", "sounds_pack", "sounds"),
        ]

    def _resolve_sound_file(raw_path: str):
        import os
        from hecos.core.constants import HECOS_DIR
        val = str(raw_path or "").strip()
        if not val:
            return None
        if not val.lower().endswith(_AUDIO_EXTS):
            return None
        # 1. Explicit absolute path
        if os.path.isabs(val):
            return val if os.path.isfile(val) else None
        # 2. Search shared assets/sounds and sounds_pack library
        for base in _sound_dirs():
            cand = os.path.normpath(os.path.join(base, val))
            if os.path.isfile(cand):
                return cand
        # 3. Relative to Hecos root
        root_cand = os.path.normpath(os.path.join(HECOS_DIR, "..", val))
        if os.path.isfile(root_cand):
            return root_cand
        return None

    def _get_saved_radar_sounds():
        cfg = cfg_mgr.reload() or {}
        saved = ((cfg.get("plugins") or {}).get("FLOWS") or {}).get("radar_sounds") or {}
        return saved if isinstance(saved, dict) else {}

    def _build_radar_sounds_payload():
        saved = _get_saved_radar_sounds()
        out = {}
        for key, dflt in _DEFAULT_RADAR_SOUNDS.items():
            ov = saved.get(key) if isinstance(saved.get(key), dict) else {}
            cur_file = str(ov.get("file") if ov.get("file") not in (None, "") else dflt["file"]).strip()
            try:
                cur_vol = max(0.0, min(1.0, float(ov.get("vol", dflt["vol"]))))
            except Exception:
                cur_vol = float(dflt["vol"])
            cur_enabled = bool(ov.get("enabled", True))
            resolved = _resolve_sound_file(cur_file)
            is_custom = (cur_file != dflt["file"]) or (abs(cur_vol - float(dflt["vol"])) > 0.001) or (not cur_enabled)
            out[key] = {
                "key": key,
                "label": dflt["label"],
                "file": cur_file,
                "default_file": dflt["file"],
                "vol": round(cur_vol, 2),
                "default_vol": dflt["vol"],
                "enabled": cur_enabled,
                "gap": dflt["gap"],
                "exists": bool(resolved),
                "resolved_path": resolved or "",
                "is_custom": is_custom,
            }
        return out

    def _persist_radar_sounds(new_map: dict):
        if hasattr(cfg_mgr, "set"):
            cfg_mgr.set(new_map, "plugins", "FLOWS", "radar_sounds")
        else:
            cfg = cfg_mgr.reload() or {}
            cfg.setdefault("plugins", {}).setdefault("FLOWS", {})["radar_sounds"] = new_map
        if hasattr(cfg_mgr, "save"):
            cfg_mgr.save()

    @app.route("/api/flows/radar-sounds", methods=["GET"])
    @login_required
    def api_flows_radar_sounds_get():
        try:
            dirs = _sound_dirs()
            return jsonify({
                "ok": True,
                "sounds": _build_radar_sounds_payload(),
                "sounds_dir": dirs[0] if dirs else "",
            })
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/radar-sounds", methods=["POST"])
    @login_required
    def api_flows_radar_sounds_save():
        try:
            payload = request.get_json(force=True) or {}
            updates = payload.get("sounds") if isinstance(payload.get("sounds"), dict) else {}
            saved = dict(_get_saved_radar_sounds())
            for key, spec in updates.items():
                if key not in _DEFAULT_RADAR_SOUNDS or not isinstance(spec, dict):
                    continue
                dflt = _DEFAULT_RADAR_SOUNDS[key]
                fval = str(spec.get("file") if spec.get("file") is not None else dflt["file"]).strip() or dflt["file"]
                if not fval.lower().endswith(_AUDIO_EXTS):
                    return jsonify({"ok": False, "error": f"Invalid audio format for '{key}': {fval}"}), 400
                try:
                    vval = max(0.0, min(1.0, float(spec.get("vol", dflt["vol"]))))
                except Exception:
                    vval = float(dflt["vol"])
                eval_flag = bool(spec.get("enabled", saved.get(key, {}).get("enabled", True) if isinstance(saved.get(key), dict) else True))
                if fval == dflt["file"] and abs(vval - float(dflt["vol"])) <= 0.001 and eval_flag is True:
                    saved.pop(key, None)
                else:
                    saved[key] = {"file": fval, "vol": round(vval, 2), "enabled": eval_flag}
            _persist_radar_sounds(saved)
            return jsonify({"ok": True, "sounds": _build_radar_sounds_payload()})
        except Exception as e:
            _log.error(f"[Flows.API] POST /api/flows/radar-sounds failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/radar-sounds/reset", methods=["POST"])
    @login_required
    def api_flows_radar_sounds_reset():
        try:
            payload = request.get_json(silent=True) or {}
            key = str(payload.get("key") or "").strip()
            saved = dict(_get_saved_radar_sounds())
            if key:
                saved.pop(key, None)
            else:
                saved = {}
            _persist_radar_sounds(saved)
            return jsonify({"ok": True, "sounds": _build_radar_sounds_payload()})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/radar-sounds/file/<key>", methods=["GET"])
    @login_required
    def api_flows_radar_sounds_file(key):
        from flask import send_file
        if key not in _DEFAULT_RADAR_SOUNDS:
            return jsonify({"ok": False, "error": "Unknown sound key"}), 404
        saved = _get_saved_radar_sounds()
        ov = saved.get(key) if isinstance(saved.get(key), dict) else {}
        cur_file = str(ov.get("file") if ov.get("file") not in (None, "") else _DEFAULT_RADAR_SOUNDS[key]["file"]).strip()
        full = _resolve_sound_file(cur_file)
        if not full:
            return jsonify({"ok": False, "error": f"Sound file not found: {cur_file}"}), 404
        return send_file(full, as_attachment=False)

    @app.route("/api/flows/radar-sounds/preview", methods=["GET"])
    @login_required
    def api_flows_radar_sounds_preview():
        from flask import send_file
        raw = str(request.args.get("path") or "").strip()
        full = _resolve_sound_file(raw)
        if not full:
            return jsonify({"ok": False, "error": f"Audio file not found or unsupported format: {raw}"}), 404
        return send_file(full, as_attachment=False)

    _log.info("[Flows HPM] Routes registered.")
