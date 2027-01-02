"""
Hecos Flows — Runtime, Group, Archive & SSE Log Stream Routes
===============================================================
Registers execution control (run, stop, pause, resume, input),
live activity, group bulk operations, enable/disable, archive, and SSE logs.
"""

import json
import time
from flask import jsonify, request, Response, stream_with_context
from flask_login import login_required

from .helpers import get_flows_core, get_activity_snapshot, set_flows_enabled_batch


def register_runtime_routes(app, _log):
    """Register Flows execution, group control, archive, and SSE stream routes."""

    @app.route("/api/flows/<flow_id>/run", methods=["POST"])
    @login_required
    def api_flows_run(flow_id):
        try:
            storage, engine, *_ = get_flows_core()
            existing = engine.get_active_run(flow_id)
            if existing:
                return jsonify({"ok": False, "error": "already_running", "run_id": existing}), 409
            flow_data = storage.get_flow(flow_id)
            if flow_data is None:
                return jsonify({"ok": False, "error": f"Flow '{flow_id}' not found."}), 404
            body = request.get_json(silent=True) or {}
            start_from_step_id = str(body.get("start_from_step_id") or "").strip() or None
            dry_run = bool(body.get("dry_run", False))
            pipeline = flow_data.get("pipeline", [])
            if start_from_step_id:
                if not any(n.get("id") == start_from_step_id for n in pipeline):
                    return jsonify({"ok": False, "error": f"Step '{start_from_step_id}' not found in flow."}), 404
                run_id = engine.run_flow_async(flow_data, start_from_step_id=start_from_step_id, dry_run=dry_run)
                return jsonify({"ok": True, "run_id": run_id, "start_from_step_id": start_from_step_id, "run_mode": "dry_run" if dry_run else "live"})
            start_nodes = [n for n in pipeline if n.get("action") == "CONTROL__start"]
            if not start_nodes:
                return jsonify({"ok": False, "error": "Flow cannot start: missing CONTROL__start node."}), 400
            all_disabled = all(
                n.get("disabled", False) and n.get("disable_mode", "skip") == "stop"
                for n in start_nodes
            )
            if all_disabled:
                return jsonify({"ok": False, "error": "Flow cannot start: CONTROL__start node is stopped."}), 400
            run_id = engine.run_flow_async(flow_data, dry_run=dry_run)
            return jsonify({"ok": True, "run_id": run_id, "run_mode": "dry_run" if dry_run else "live"})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/stop-all", methods=["POST"])
    @login_required
    def api_flows_stop_all():
        try:
            _, engine, *_ = get_flows_core()
            stopped = engine.abort_all_runs()
            return jsonify({"ok": True, "stopped": stopped, "count": len(stopped)})
        except Exception as e:
            _log.error(f"[Flows.API] POST /api/flows/stop-all failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/<flow_id>/stop", methods=["POST"])
    @login_required
    def api_flows_stop(flow_id):
        try:
            storage, engine, *_ = get_flows_core()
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
            storage, engine, *_ = get_flows_core()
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
            storage, engine, *_ = get_flows_core()
            return jsonify({"ok": True, "pending": engine.get_all_pending_input_runs()})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/<flow_id>/pause", methods=["POST"])
    @login_required
    def api_flows_pause(flow_id):
        try:
            _, engine, *_ = get_flows_core()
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
            _, engine, *_ = get_flows_core()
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
            storage, engine, *_ = get_flows_core()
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
            storage, engine, *_ = get_flows_core()
            frozen = False
            try:
                from hecos.core.system.panic_control import is_automation_frozen
                frozen = bool(is_automation_frozen())
            except Exception:
                pass
            return jsonify({
                "ok": True,
                "running": engine.get_all_active_runs(),
                "paused": engine.get_all_paused_runs(),
                "activity": get_activity_snapshot(),
                "frozen": frozen,
            })
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/activity", methods=["GET"])
    @login_required
    def api_flows_activity():
        try:
            afterglow = int(request.args.get("afterglow_ms", "4500"))
            limit = int(request.args.get("limit", "60"))
            return jsonify(get_activity_snapshot(afterglow_ms=afterglow, limit=limit))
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
            storage, *_ = get_flows_core()
            if not isinstance(flow_ids, list) or not flow_ids:
                if not group_name:
                    return jsonify({"ok": False, "error": "Missing group or flow_ids."}), 400
                flow_ids = [f["id"] for f in storage.list_flows() if (f.get("group") or "General") == group_name]
            updated, skipped, cmp_synced = set_flows_enabled_batch(flow_ids, enabled, _log)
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
            storage, engine, *_ = get_flows_core()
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
            storage, engine, *_ = get_flows_core()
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
            updated, _, cmp_synced = set_flows_enabled_batch([flow_id], True, _log)
            if not updated:
                return jsonify({"ok": False, "error": "Not found."}), 404
            return jsonify({"ok": True, "companion_synced": cmp_synced})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/<flow_id>/disable", methods=["POST"])
    @login_required
    def api_flows_disable(flow_id):
        try:
            updated, _, cmp_synced = set_flows_enabled_batch([flow_id], False, _log)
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
            storage, *_ = get_flows_core()
            runs = storage.list_archived_runs(limit, offset)
            return jsonify({"ok": True, "runs": runs})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/archive/<run_id>", methods=["GET"])
    @login_required
    def api_flows_archive_get(run_id):
        try:
            storage, *_ = get_flows_core()
            run = storage.get_archived_run(run_id)
            if not run:
                return jsonify({"ok": False, "error": "Not found"}), 404
            return jsonify({"ok": True, "run": run})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/<flow_id>/log/stream", methods=["GET"])
    @login_required
    def api_flows_log_stream(flow_id):
        storage, engine, *_ = get_flows_core()
        run_id = request.args.get("run_id", "latest")
        bus = engine.get_event_bus()
        queue = bus.subscribe(run_id)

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
