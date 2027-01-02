"""
hecos/modules/flows/core_logic/builtins/companion_nodes.py
Native Flows nodes bridging Hecos Proactive Companion and Flows:
  - TRIGGER__event_bus    : listens to any Hecos Event Bus signal
  - TRIGGER__metric_watch : polls safe system metrics (RAM, CPU, Disk, GPU, Process, HTTP, Dir)
  - COMPANION__announce   : delivers alerts via Companion (Soul, TTS, 5 channels, Quiet Hours, Journal)
"""
from __future__ import annotations

from typing import Any, Dict, List
from hecos.modules.flows.core_logic.registry import _REGISTRY, log


def _setup_companion_wrappers() -> None:
    _REGISTRY["TRIGGER__event_bus"] = {
        "name": "TRIGGER__event_bus",
        "description": "Triggers the flow whenever a Hecos module emits the configured Event Bus topic (e.g. vision.object.detected, audio.transcript.heard).",
        "params": {
            "topic": "string (Event Bus topic, e.g. vision.object.detected)",
            "match_field": "string (optional payload field to filter, e.g. label or text)",
            "match_operator": "string (contains | equals | not_contains | gte | lte)",
            "match_value": "string (optional CSV keywords or numeric threshold)",
        },
        "category": "TRIGGER",
        "icon": "📡",
        "fn": None,
    }

    _REGISTRY["TRIGGER__metric_watch"] = {
        "name": "TRIGGER__metric_watch",
        "description": "Triggers the flow when a safe whitelisted system metric crosses a threshold (ram_pct, cpu_pct, disk_free_gb, gpu_temp_c, process_state, http_health, dir_size_mb).",
        "params": {
            "metric": "string (ram_pct | cpu_pct | disk_free_gb | disk_free_pct | gpu_vram_pct | gpu_temp_c | process_state | http_health | dir_size_mb)",
            "target": "string (optional drive, process name, URL, or folder path)",
            "operator": "string (gte | lte | gt | lt | stopped | running | down | up)",
            "threshold": "number (numeric threshold)",
        },
        "category": "TRIGGER",
        "icon": "📊",
        "fn": None,
    }

    def _companion_announce(
        message: str = "",
        channels: Any = None,
        severity: str = "info",
        precision_mode: str = "",
        style_mode: str = "",
        force_speak: bool = False,
        directive: str = "",
        topic: str = "",
        **kwargs,
    ) -> str:
        """Deliver a notification through Proactive Companion (Soul, TTS, channels, Quiet Hours, Journal)."""
        text = str(message or "").strip()
        if not text:
            return ""
        try:
            from hecos.core.events import bus as event_bus
            from hecos.core.proactive.config.schema import RuleConfig
            from hecos.core.proactive.config.store import load_companion_config
            from hecos.core.proactive.engine import get_proactive_engine

            ch_list: List[str]
            if isinstance(channels, list) and channels:
                ch_list = [str(c).strip() for c in channels if str(c).strip()]
            elif isinstance(channels, str) and channels.strip():
                ch_list = [c.strip() for c in channels.split(",") if c.strip()]
            else:
                # Inherit Central Hub `plugins.FLOWS.default_channels` when node leaves channels blank
                flows_cfg: Dict[str, Any] = {}
                try:
                    from hecos.app.config import ConfigManager
                    flows_cfg = dict(ConfigManager().config.get("plugins", {}).get("FLOWS", {}) or {})
                except Exception:
                    pass
                if "default_channels" in flows_cfg:
                    hub_ch = flows_cfg.get("default_channels")
                    if isinstance(hub_ch, list):
                        ch_list = [str(c).strip() for c in hub_ch if str(c).strip()]
                    elif isinstance(hub_ch, str):
                        ch_list = [c.strip() for c in hub_ch.split(",") if c.strip()]
                    else:
                        ch_list = []
                else:
                    ch_list = ["voice_tts", "webui_chat"]

            if not ch_list:
                log.info(f"[Flows.Companion] Skipped announce for '{flow_id}': no delivery channels selected.")
                return "[No delivery channels enabled]"

            sev = str(severity or "info").strip().lower()
            if sev not in ("info", "important", "critical"):
                sev = "info"

            flow_id = str(kwargs.get("_flow_id") or "flow").strip()
            ev_topic = str(topic or f"custom.flow_{flow_id}").strip()

            cfg = load_companion_config().model_copy(deep=True)
            cfg.enabled = True
            # CRITICAL: Always strip any linked `custom_events` entry for this topic so
            # COMPANION__announce ONLY delivers the message and NEVER inherits
            # `execution_mode=silent_only` or re-triggers `trigger_flow` (infinite loop!).
            if getattr(cfg, "custom_events", None) and ev_topic in cfg.custom_events:
                cfg.custom_events.pop(ev_topic, None)
            cfg.rules[ev_topic] = RuleConfig(
                enabled=True,
                severity=sev,
                cooldown_sec=0,
                channels=ch_list,
                style_mode=str(style_mode).strip() or None,
                precision_mode=str(precision_mode).strip() or None,
                execution_action="none",
                execution_mode="after_append",
                execution_params={},
                suppress_if_empty=False,
                fallback_template=text,
            )
            force_flag = str(force_speak).strip().lower() in ("true", "1", "yes", "on") if not isinstance(force_speak, bool) else force_speak
            payload: Dict[str, Any] = {
                "text": text,
                "action_output": text,
                "action_summary": text,
                "flow_id": flow_id,
                "force_speak": bool(force_flag),
            }
            if directive:
                payload["directive"] = str(directive)

            env = event_bus.build_event_envelope(
                ev_topic,
                payload=payload,
                source=f"FLOW:{flow_id}",
                severity=sev,
                offline_safe=True,
            )
            eng = get_proactive_engine()
            ctx = kwargs.get("_context") if isinstance(kwargs.get("_context"), dict) else {}
            is_dry_run = bool(ctx.get("_dry_run", False))
            run_id = str(kwargs.get("_run_id") or "").strip()
            res = eng.process_event(env, cfg_override=cfg, ignore_cooldowns=True, dry_run=is_dry_run) or {}

            if is_dry_run:
                ev_out = res.get("event") or {}
                out_txt = str(ev_out.get("text") or text)
                return f"[DRY-RUN] {out_txt}"

            if res.get("suppressed") or res.get("delivered") is False:
                reason = str(res.get("reason") or "suppressed").strip()
                reason_labels = {
                    "session_dnd_paused": "Companion is PAUSED (DND ON) — message NOT delivered",
                    "companion_disabled": "Proactive Companion is disabled — message NOT delivered",
                    "quiet_hours":        "Quiet Hours active — message NOT delivered",
                    "rule_disabled":      "Companion rule disabled — message NOT delivered",
                    "min_severity":       "Below Companion minimum severity — NOT delivered",
                    "cooldown":           "Companion cooldown active — NOT delivered",
                    "empty_channels":     "No delivery channels enabled — NOT delivered",
                    "global_disabled":    "Proactive Companion is disabled — message NOT delivered",
                    "dnd_paused":         "Companion is PAUSED (DND ON) — message NOT delivered",
                }
                human = reason_labels.get(reason, f"Companion blocked delivery ({reason})")
                log.warning(f"[Flows.Companion] SUPPRESSED announce for '{flow_id}': {human}")
                if run_id:
                    try:
                        from hecos.modules.flows.core_logic.engine import get_event_bus
                        eb = get_event_bus()
                        eb.emit(run_id, {
                            "type": "step_warning",
                            "step_id": str(kwargs.get("_step_id") or "COMPANION__announce"),
                            "message": human,
                            "reason": reason,
                            "ts": __import__("datetime").datetime.now().isoformat(),
                        })
                        eb.emit(run_id, {
                            "type": "toast",
                            "level": "warning",
                            "message": f"⚠️ {human}",
                        })
                    except Exception:
                        pass
                return f"[SUPPRESSED: {reason}] {human} | {text}"

            ev_out = res.get("event") or {}
            out_txt = str(ev_out.get("text") or text)
            return out_txt
        except Exception as exc:
            log.error(f"[Flows.Companion] COMPANION__announce failed: {exc}")
            return f"⚠️ Companion announce error: {exc}"

    _REGISTRY["COMPANION__announce"] = {
        "name": "COMPANION__announce",
        "description": "Announces a message via Proactive Companion using your active Soul, TTS Voice, Precision/Register, Quiet Hours, and 6 delivery channels (including External).",
        "params": {
            "message": "string (message or Jinja2 template, e.g. '{{ action_output }}')",
            "channels": "channels (dynamic delivery channel pills from Proactive Companion)",
            "severity": "select:info|important|critical",
            "precision_mode": "select:|operational|balanced|conversational",
            "style_mode": "select:|creative_live|persona_llm|template_fast",
            "force_speak": "boolean (bypass global sidebar Voice Output toggle when OFF — default: false)",
        },
        "param_defaults": {
            "force_speak": False,
        },
        "category": "COMPANION",
        "icon": "🤖",
        "fn": _companion_announce,
    }
