from hecos.modules.flows.core_logic.registry import _REGISTRY, log
from typing import Optional
import json
import time

def _setup_ai_wrappers():
    def _ai_prompt(
        prompt: str = "",
        global_preset: str = "",
        save_to_chat: bool = True,
        chat_save_mode: str = "both",
        **kwargs,
    ):
        """
        Sends a prompt directly to the Hecos AI brain (AgentExecutor) and
        returns the full response text. The flow blocks here until the AI
        has finished thinking — the response is then available via output_as.
        """
        if not prompt:
            log.warning("[Flows.AI] AI__prompt called with empty prompt.")
            return ""
        try:
            from hecos.modules.web_ui.server import get_state_manager
            from hecos.core.agent.loop import AgentExecutor

            sm = get_state_manager()            # Retrieve config_manager stored on the Flask app at startup
            cfg_mgr = None
            try:
                from flask import current_app
                cfg_mgr = getattr(current_app._get_current_object(), "hecos_config_manager", None)
            except RuntimeError:
                pass  # Working outside Flask request context (flow background thread)

            # Fallback: stored on sys by the main application
            if cfg_mgr is None:
                import sys
                cfg_mgr = getattr(sys, "hecos_config_manager", None)

            # Final fallback: create a fresh ConfigManager from disk
            if cfg_mgr is None:
                try:
                    from hecos.app.config import ConfigManager
                    cfg_mgr = ConfigManager()
                except Exception as e:
                    log.error(f"[Flows.AI] Could not instantiate ConfigManager: {e}")

            if cfg_mgr is None:
                log.error("[Flows.AI] Config manager not available — cannot call AI.")
                raise RuntimeError("AI__prompt error: config_manager not found")

            from hecos.modules.flows.core_logic.preset_resolver import resolve_merged_config
            merged_cfg, preset_id, preset_name = resolve_merged_config(
                cfg_mgr.config,
                node_preset=global_preset,
                flow_default_preset=kwargs.get("_default_global_preset", ""),
            )

            agent = AgentExecutor(
                config=merged_cfg,
                config_manager=cfg_mgr,
                state_manager=sm,
                trace_callback=lambda msg, level="info": log.debug(f"[Flows.AI.trace] {msg}"),
                current_user_id="admin",  # flows run outside HTTP context
                persist_history=False,    # AI__prompt controls chat persistence & Flow automation metadata
            )

            log.info(f"[Flows.AI] Sending prompt via preset='{preset_name}' ({preset_id or 'base'}): {prompt[:80]}...")
            
            full_text, _voice = agent.run_agentic_loop(prompt, voice_status=False)
                
            log.info(f"[Flows.AI] AI response received ({len(full_text)} chars).")

            # Resolve chat persistence mode: "both" (default) | "reply_only" | "none"
            # Legacy `save_to_chat=False` overrides to "none" for full backward compatibility.
            save_flag = str(save_to_chat).strip().lower() not in ("false", "0", "no", "off")
            eff_mode = str(chat_save_mode or "both").strip().lower()
            if not save_flag:
                eff_mode = "none"
            elif eff_mode not in ("both", "reply_only", "none"):
                eff_mode = "both"

            if eff_mode != "none":
                try:
                    from hecos.memory.brain_interface import save_message
                    flow_id = str(kwargs.get("_flow_id") or "").strip()
                    flow_name = str(kwargs.get("_flow_name") or flow_id or "Flow").strip()
                    ai_cfg = merged_cfg.get("ai", {}) if isinstance(merged_cfg, dict) else {}
                    raw_persona = ai_cfg.get("active_personality") or preset_name or "Flows"
                    clean_persona = raw_persona.replace(".yaml", "") if isinstance(raw_persona, str) else "Flows"

                    # Preserve real LLM model/token metadata on Flow replies when available
                    llm_extra = {}
                    try:
                        from hecos.core.llm.client import LAST_PAYLOAD_INFO
                        from hecos.core.llm.history_manager import HistoryManager
                        enriched_raw, _ = HistoryManager.enrich_model_info(
                            LAST_PAYLOAD_INFO.get("model_info"),
                            config=merged_cfg,
                            persona_name=clean_persona,
                        )
                        if isinstance(enriched_raw, str) and enriched_raw.strip():
                            llm_extra = json.loads(enriched_raw)
                        elif isinstance(enriched_raw, dict):
                            llm_extra = dict(enriched_raw)
                    except Exception:
                        pass

                    base_meta = {
                        **llm_extra,
                        "source": "FLOW_AUTOMATION",
                        "automation": True,
                        "proactive": True,
                        "flow_id": flow_id,
                        "flow_name": flow_name,
                        "step_action": "AI__prompt",
                        "global_preset": preset_name or llm_extra.get("global_preset", ""),
                        "persona": clean_persona,
                        "backend_label": f"{llm_extra.get('backend_label') or 'Hecos Flows'} · Flow ({flow_name})",
                    }
                    if eff_mode == "both":
                        prompt_meta = json.dumps({**base_meta, "flow_role": "prompt"}, ensure_ascii=False)
                        save_message(
                            role="user",
                            message=prompt,
                            user_id="admin",
                            session_id=None,
                            persona_name=clean_persona,
                            broadcast_sse=True,
                            model_info=prompt_meta,
                        )
                    reply_meta = json.dumps({**base_meta, "flow_role": "reply"}, ensure_ascii=False)
                    save_message(
                        role="assistant",
                        message=full_text,
                        user_id="admin",
                        session_id=None,
                        persona_name=clean_persona,
                        broadcast_sse=True,
                        model_info=reply_meta,
                    )
                except Exception as e:
                    log.warning(f"[Flows.AI] Could not save chat history: {e}")

            return full_text

        except TimeoutError:
            raise
        except Exception as e:
            log.error(f"[Flows.AI] Error calling AgentExecutor: {e}")
            raise RuntimeError(f"AI__prompt error: {e}") from e

    _REGISTRY["AI__prompt"] = {
        "name": "AI__prompt",
        "description": (
            "Send a natural-language prompt to the Hecos AI brain and capture the response. "
            "The flow blocks until the AI finishes. Use output_as to store the response as "
            "a variable for subsequent nodes."
        ),
        "params": {
            "prompt":              "string — the question or instruction to send to the AI",
            "global_preset":       "global_preset (optional override; blank = Flow/Active Global Preset)",
            "chat_save_mode":      "select:both|reply_only|none — Chat output: both (Prompt + Reply, default), reply_only, or none",
            "save_to_chat":        "bool (optional legacy switch, default true — set false to disable chat output)",
            "timeout_seconds":     "integer (optional) — max time to wait before aborting the flow. 0 = infinite.",
            "on_timeout_continue": "bool (optional, default false) — if true, proceeds returning '[AI Timeout]' instead of stopping the flow",
        },
        "category": "AI",
        "icon": "🧠",
        "fn": _ai_prompt,
    }

# ── Auto-registration from Hecos modules ──────────────────────────────────────

