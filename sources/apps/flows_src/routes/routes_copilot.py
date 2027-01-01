"""
hecos/modules/flows/routes/routes_copilot.py
Contextual AI Copilot SSE route for Hecos Flows.
Uses the pure-Python `hecos.core.copilot` engine with live YAML injection & real validation.
"""
from __future__ import annotations

import json
import queue
import re
import threading
from flask import Response, jsonify, request, stream_with_context
from flask_login import login_required

from .helpers import get_flows_core

_YAML_FENCE_RE = re.compile(r"```(?:ya?ml)\s*\n([\s\S]*?)```", re.IGNORECASE)

_FLOWS_COPILOT_RULES = """### HECOS FLOWS COPILOT RULES ###
1. EVERY valid Hecos Flow MUST begin with a `CONTROL__start` node in `pipeline:`.
   Connect triggers (`TRIGGER__event_bus`, `TRIGGER__metric_watch`, `TRIGGER__cron`, `TRIGGER__interval`, `TRIGGER__manual`) downstream of `CONTROL__start` using `depends_on:`.
2. On `COMPANION__announce`, keep `force_speak: false` by default so the global sidebar Voice Output toggle governs speech.
3. For interactive user replies, use `USER__ask_input` with `output_as: <var>` and branch with `LOGIC__if_else` using `branch_0` / `false_branch` in `depends_on: [{node: <if_id>, branch: branch_0}]`.
4. When proposing or modifying a flow, return the COMPLETE runnable YAML inside ONE fenced ```yaml code block.
5. Keep explanations concise and respond in the same language as the user."""


def _build_actions_summary(registry) -> str:
    try:
        actions = registry.list_actions() if hasattr(registry, "list_actions") else list((registry._REGISTRY or {}).keys())
        names = []
        for a in actions:
            nm = a.get("name") if isinstance(a, dict) else str(a)
            if nm:
                names.append(nm)
        # Keep prompt compact while surfacing all built-in + common module actions
        priority = [n for n in names if n.startswith(("CONTROL__", "TRIGGER__", "LOGIC__", "USER__", "COMPANION__", "AUDIO__", "AI__", "WEBCAM_PRO__", "DASHBOARD__", "REMINDER__", "CALENDAR__", "MESSENGER__", "MAIL__", "NETSEARCH__", "MEMORY__"))]
        sample = sorted(set(priority))[:120]
        if sample:
            return "### AVAILABLE FLOW ACTIONS (SUBSET) ###\n" + ", ".join(sample)
    except Exception:
        pass
    return ""


def register_flows_copilot_routes(app, _log):
    """Register POST /api/flows/copilot/chat for the unified Copilot Dock."""
    if "api_flows_copilot_chat" in app.view_functions:
        return

    @app.route("/api/flows/copilot/chat", methods=["POST"])
    @login_required
    def api_flows_copilot_chat():
        data = request.get_json(silent=True) or {}
        message = str(data.get("message") or "").strip()
        if not message:
            return jsonify({"ok": False, "error": "Empty message"}), 400

        preset_id = str(data.get("preset_id") or "").strip() or None
        history = data.get("history") if isinstance(data.get("history"), list) else []
        current_yaml = str(data.get("current_yaml") or "").strip()
        active_flow_id = str(data.get("active_flow_id") or "").strip()
        last_error = str(data.get("last_error") or "").strip()

        storage, engine, validator, compiler, registry = get_flows_core()
        from hecos.core.copilot import get_copilot_service
        svc = get_copilot_service()

        ctx_parts = [_FLOWS_COPILOT_RULES]
        actions_txt = _build_actions_summary(registry)
        if actions_txt:
            ctx_parts.append(actions_txt)
        if active_flow_id:
            ctx_parts.append(f"### ACTIVE FLOW ID ###\n{active_flow_id}")
        if current_yaml:
            clipped = current_yaml[:9000]
            ctx_parts.append(f"### CURRENTLY OPEN FLOW YAML ###\n```yaml\n{clipped}\n```")
        if last_error:
            ctx_parts.append(f"### LAST EXECUTION / VALIDATION ERROR ###\n{last_error[:1500]}")
        extra_context = "\n\n".join(ctx_parts)

        ev_q: "queue.Queue[tuple[str, dict] | None]" = queue.Queue()

        def _worker():
            try:
                ev_q.put(("status", {"text": "Analyzing flow..."}))
                res = svc.run_turn(
                    context_id="flows",
                    message=message,
                    history=history,
                    preset_id=preset_id,
                    extra_system_context=extra_context,
                    default_temp=0.2,
                    default_max_tokens=3072,
                    on_status=lambda txt: ev_q.put(("status", {"text": txt})),
                )
                if not res.get("ok"):
                    ev_q.put(("error", {"error": res.get("error") or "Flows Copilot error"}))
                    return

                reply = res.get("reply") or ""
                yaml_validation = []
                for idx, match in enumerate(_YAML_FENCE_RE.finditer(reply)):
                    block = match.group(1).strip()
                    try:
                        is_valid, errs, _ = validator.validate_yaml_string(block)
                        yaml_validation.append({
                            "index": idx,
                            "valid": bool(is_valid),
                            "errors": list(errs or [])[:6],
                        })
                    except Exception as ve:
                        yaml_validation.append({"index": idx, "valid": False, "errors": [str(ve)]})

                ev_q.put(("meta", {
                    "persona_name": res.get("persona_name", ""),
                    "model": res.get("model", ""),
                    "backend_type": res.get("backend_type", ""),
                    "preset_id": res.get("preset_id", ""),
                    "yaml_validation": yaml_validation,
                }))
                ev_q.put(("token", {"text": reply}))
                ev_q.put(("done", {"reply": reply, "yaml_validation": yaml_validation}))
            except Exception as exc:
                _log.error(f"[Flows.Copilot] Error: {exc}")
                ev_q.put(("error", {"error": str(exc)}))
            finally:
                ev_q.put(None)

        threading.Thread(target=_worker, daemon=True, name="flows-copilot").start()

        def _gen():
            while True:
                item = ev_q.get()
                if item is None:
                    break
                ev_name, payload = item
                yield f"event: {ev_name}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"

        return Response(
            stream_with_context(_gen()),
            mimetype="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )
