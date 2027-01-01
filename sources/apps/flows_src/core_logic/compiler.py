"""
Hecos Flows â€” NLP Compiler
============================
Translates a natural-language description (Italian or English, voice or text)
into a valid Flow YAML using the configured LLM.

The LLM is given a rigid system prompt with the schema specification so it
always outputs a well-formed YAML that the validator can accept.
"""

import json
from typing import Dict, Any, Optional, Tuple

from hecos.core.logging import logger
class FlowLogger:
    def info(self, msg): logger.info("FLOWS", msg)
    def error(self, msg): logger.error("FLOWS", msg)
    def warning(self, msg): logger.debug("FLOWS", f"[WARN] {msg}")
    def debug(self, msg): logger.debug("FLOWS", msg)

log = FlowLogger()


# â”€â”€ System prompt â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

_SYSTEM_PROMPT = """You are the Hecos Flow Compiler. Your ONLY task is to convert a natural-language automation description into a valid Hecos Flow YAML.

=== FLOW YAML SCHEMA ===
id: <slug, lowercase_underscore, max 64 chars>        # REQUIRED
name: <display name with emoji>                         # REQUIRED
description: <short description>
version: 1
enabled: true

trigger:
  type: <cron | interval | manual>
  expression: "0 7 * * *"   # for cron (minute hour dom month dow)
  # OR for interval:
  every: 30
  unit: <seconds | minutes | hours>

variables:
  key: value   # optional static variables

pipeline:      # REQUIRED, list of steps
  - id: <unique_step_id>                               # REQUIRED
    action: <MODULE__method>                            # REQUIRED
    params:
      key: "{{ variable }}"   # Jinja2 template references supported
    output_as: <variable_name>   # optional: store action result
    depends_on: [<step_id>]      # optional: list of step IDs this depends on

=== AVAILABLE ACTIONS ===
# ── Audio ────────────────────────────────────────────────────────────────────
AUDIO__speak: params: {text: "...", global_preset: "", tts_engine: "inherit", force_speak: true} — Make Hecos speak via TTS (inherits Global Preset voice)
AUDIO__play_alarm: params: {sound: "default"} — Play an alarm or SFX file from assets/sounds/

# ── Reminder / Weather / Mail / Messenger / Calendar / Executor ──────────────
REMINDER__set_reminder: params: {title: "...", when: "YYYY-MM-DD HH:MM or 'in X minutes'"} — Schedule a reminder with TTS + notification
REMINDER__list_reminders: params: {} — List active reminders → output_as reminders
REMINDER__cancel_reminder: params: {reminder_id: "..."} — Cancel a reminder by ID
WEATHER__get_current_weather: params: {city: "..."} — Current weather → output_as weather_data
WEATHER__get_weather_forecast: params: {city: "..."} — 7-day forecast → output_as forecast
MAIL__send_email: params: {to: "...", subject: "...", body: "..."} — Send email
MESSENGER__send_message: params: {platform: "whatsapp", to: "+39...", text: "..."} — Send WhatsApp/Telegram/Discord
CALENDAR__list_events: params: {} — List upcoming events → output_as events
CALENDAR__add_event: params: {title: "...", start: "YYYY-MM-DD HH:MM", end: "YYYY-MM-DD HH:MM"} — Create an event
EXECUTOR__get_time: params: {} — Get current local time → output_as current_time
EXECUTOR__get_date: params: {} — Get current date → output_as current_date
EXECUTOR__get_system_health: params: {} — Get CPU/RAM/disk snapshot → output_as sys_health
EXECUTOR__run_python_code: params: {code: "..."} — Run safe Python code → output_as result

# ── Logic (native, no plugin needed) ─────────────────────────────────────────
CONTROL__start: params: {priority: 0} — Explicit entry point node (REQUIRED at root of every visual flow)
LOGIC__if_else: params: {branches: ["cpu >= 90", "cpu >= 70"]} — Multi-branch router (depends_on branch: branch_0, branch_1, false_branch)
LOGIC__and_gate: params: {conditions: ["cpu >= 80", "mode == 'alert'"]} — Routes true_branch if ALL pass, else false_branch
LOGIC__or_gate: params: {conditions: ["cpu >= 95", "disk_free <= 5"]} — Routes true_branch if ANY pass, else false_branch
LOGIC__timer: params: {timer_id: "auto_off", seconds: 10, mode: "restart|start|cancel|wait", event_topic: "", target_flow_id: ""} — Countdown timer (ui_skin: analog|digital)
LOGIC__wait_until: params: {wait_type: "event|time", topic: "vision.object.detected", until_time: "08:00", timeout_seconds: 60} — Radar wait with true_branch/false_branch
LOGIC__time_window: params: {start_time: "08:00", end_time: "22:00", days: "mon,tue,wed,thu,fri"} — Schedule gate (supports overnight e.g. 22:00 to 07:00)
LOGIC__debounce: params: {key: "btn_1", window_seconds: 5, mode: "leading|trailing"} — Anti-burst gate (true_branch allowed, false_branch suppressed)
LOGIC__delay: params: {seconds: 5} — Abort-aware blocking sleep (ui_skin: analog|digital)
LOGIC__set_variable: params: {name: "my_var", value: "{{ other_var }}"}
LOGIC__template: params: {template: "...", output_as: "msg"}
AI__prompt: params: {prompt: "...", global_preset: "", save_to_chat: false} — Query Hecos AI using resolved Global Preset

# ── Companion & Event Bus (Proactive integration) ────────────────────────────
COMPANION__announce: params: {message: "...", channels: "voice_tts,webui_chat", severity: "info"} — Speak & notify via Proactive Companion (active Soul, Quiet Hours, Journal)
EXECUTOR__execute_slash_command: params: {command: "/img ..."} — Run any Hecos direct slash command
EXECUTOR__execute_shell_command: params: {command: "..."} — Run a local shell/console command

=== RULES ===
1. Output ONLY the YAML â€” no markdown fences, no explanation, no commentary.
2. Every step MUST have a unique 'id' (lowercase_underscore, e.g. step_greet).
3. Use depends_on to define order. Steps with no depends_on run first.
4. Use output_as when a step's result is needed by a later step.
5. Use Jinja2 {{ variable_name }} to reference outputs from previous steps. IMPORTANT: Tools return raw strings, NOT dictionaries. DO NOT access sub-properties (e.g. use {{ weather_data }}, NEVER {{ weather_data.temperature }}).
6. For conditional logic (if/else), use LOGIC__if_else.
7. For weather-based clothing advice: get weather first, then LOGIC__if_else on temperature.
8. The 'id' field must be a slug (no spaces, no special chars, max 64).
9. DO NOT invent action names. ONLY use the actions listed above.
10. Respond with ONLY valid YAML. Any non-YAML text will cause a fatal error.
11. DO NOT invent dummy URLs for WEB tools. Only fetch real URLs if explicitly requested.
"""


_SUMMARY_PROMPT = """Given this Hecos Flow YAML, write a concise 1-sentence Italian summary for the user (max 120 chars). 
Start with "Ho creato il flusso:". List the key steps separated by â†’. End with the trigger info if it's scheduled.
YAML:
{yaml}
"""


# â”€â”€ Compiler â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

def compile_from_nlp(
    description: str,
    flow_name: Optional[str] = None,
    config: Optional[Dict] = None,
) -> Tuple[str, str, Dict[str, Any]]:
    """
    Compile a natural-language description into a Flow YAML using the LLM.

    Args:
        description: User's natural-language description of the desired automation.
        flow_name:   Optional name override for the flow.
        config:      Hecos config dict (for LLM provider selection).

    Returns:
        Tuple of (yaml_string, summary_card_text, flow_dict)

    Raises:
        ValueError: If the LLM output cannot be parsed or validated.
    """
    user_prompt = description
    if flow_name:
        user_prompt = f"Flow name: {flow_name}\n\n{description}"

    yaml_text = _call_llm(_SYSTEM_PROMPT, user_prompt, config)

    # Clean markdown fences if LLM added them anyway
    yaml_text = _strip_markdown_fences(yaml_text)

    # Validate
    from .validator import validate_yaml_string
    is_valid, errors, flow_dict = validate_yaml_string(yaml_text)

    if not is_valid:
        log.warning(f"[Flows.Compiler] LLM output has validation errors: {errors}")
        # Attempt auto-fix by asking LLM again
        fix_prompt = (
            f"The YAML you generated has the following errors:\n" +
            "\n".join(f"- {e}" for e in errors) +
            f"\n\nOriginal YAML:\n{yaml_text}\n\nPlease output a corrected YAML only."
        )
        yaml_text = _call_llm(_SYSTEM_PROMPT, fix_prompt, config)
        yaml_text = _strip_markdown_fences(yaml_text)
        is_valid, errors, flow_dict = validate_yaml_string(yaml_text)

        if not is_valid:
            raise ValueError(
                f"LLM could not generate a valid flow after retry. Errors: {'; '.join(errors)}"
            )

    # Generate summary card
    summary = _generate_summary(yaml_text, config)

    log.info(f"[Flows.Compiler] Compiled flow '{flow_dict.get('id')}' successfully.")
    return yaml_text, summary, flow_dict


def _call_llm(system_prompt: str, user_message: str, config: Optional[Dict], preset_id: str = "") -> str:
    """Call the configured Hecos LLM provider, honoring the Flows Global Preset cascade."""
    try:
        from hecos.app.config import ConfigManager
        cfg = config if config is not None else ConfigManager().config
        flows_cfg = (cfg or {}).get("plugins", {}).get("FLOWS", {}) if isinstance(cfg, dict) else {}
        try:
            def_temp = max(0.0, min(1.0, float(flows_cfg.get("compiler_temperature", 0.1))))
        except Exception:
            def_temp = 0.1
        try:
            def_max = max(256, min(8192, int(flows_cfg.get("compiler_max_tokens", 2048))))
        except Exception:
            def_max = 2048

        # Cascade: explicit preset_id -> Flows Copilot Dock saved preset -> Hub Flows default -> Active Global
        eff_preset_id = str(preset_id or "").strip()
        if not eff_preset_id:
            try:
                from hecos.core.copilot.config_store import get_context_config
                c_pid = str(get_context_config("flows").get("preset_id") or "").strip()
                if c_pid and c_pid.lower() != "default":
                    eff_preset_id = c_pid
            except Exception:
                pass
        if not eff_preset_id:
            eff_preset_id = str(flows_cfg.get("default_global_preset") or "").strip()

        from hecos.core.copilot.presets import resolve_llm_subconfig
        subconfig, _soul, _pname = resolve_llm_subconfig(
            eff_preset_id,
            base_cfg=cfg,
            tag="FLOWS",
            default_temp=def_temp,
            default_max_tokens=def_max,
        )
        model_name = str(subconfig.get("model") or "").strip()
        if not model_name:
            raise RuntimeError("No LLM model configured for flows. Set a model in Settings -> LLM or pick a Flows Global Preset.")

        if def_temp <= 0.35:
            subconfig["temperature"] = min(float(subconfig.get("temperature", def_temp)), 0.35)

        log.debug(f"[Flows.Compiler] Resolved preset='{_pname}' model='{model_name}' backend='{subconfig.get('backend_type')}'")
        log.debug(f"[Flows.Compiler] User prompt ({len(user_message)} chars): {user_message[:200]}...")

        from hecos.core.llm.client import generate
        response = generate(
            system_prompt=system_prompt,
            user_message=user_message,
            config_or_subconfig=subconfig,
        )

        if isinstance(response, str) and (response.startswith("⚠") or response.startswith("[SYSTEM]")):
            raise RuntimeError(response)

        result = response.strip() if isinstance(response, str) else ""
        log.debug(f"[Flows.Compiler] Raw LLM response ({len(result)} chars): {result[:300]}...")
        return result
    except Exception as e:
        raise RuntimeError(f"[Flows.Compiler] LLM call failed: {e}")


def _generate_summary(yaml_text: str, config: Optional[Dict]) -> str:
    """Generate a short Italian summary card for the compiled flow."""
    try:
        prompt = _SUMMARY_PROMPT.format(yaml=yaml_text[:1500])
        return _call_llm("You are a concise assistant. Reply only with the summary sentence.", prompt, config)
    except Exception:
        return "Ho creato il flusso richiesto con successo."


def _strip_markdown_fences(text: str) -> str:
    """Remove ```yaml ... ``` or ``` ... ``` wrappers from LLM output."""
    lines = text.strip().splitlines()
    if lines and lines[0].strip().startswith("```"):
        lines = lines[1:]
    if lines and lines[-1].strip() == "```":
        lines = lines[:-1]
    return "\n".join(lines).strip()


# â”€â”€ Rule-based fallback parser â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

def compile_from_template(template_name: str, params: Dict[str, Any]) -> Dict[str, Any]:
    """
    Generate a flow from a pre-defined template (offline/no-LLM fallback).
    Templates are stored as YAML files in hecos/modules/flows/templates/.
    """
    import os
    import yaml

    templates_dir = os.path.join(os.path.dirname(__file__), "templates")
    path = os.path.join(templates_dir, f"{template_name}.yaml")

    if not os.path.exists(path):
        raise FileNotFoundError(f"[Flows.Compiler] Template not found: {template_name}")

    from jinja2 import Template
    with open(path, "r", encoding="utf-8") as f:
        raw = f.read()

    rendered = Template(raw).render(**params)
    return yaml.safe_load(rendered)
