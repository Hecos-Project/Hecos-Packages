"""
Hecos Flows — NLP Compiler
============================
Translates a natural-language description (Italian or English, voice or text)
into a valid Flow YAML using the configured LLM.

The system prompt dynamically reads the live Flows action catalog from
`registry.get_catalog()`, includes `event`/`metric_watch` triggers, multi-trigger
`triggers: []`, and enforces Opzione A (`CONTROL__start -> TRIGGER__*`).
"""

import re
from typing import Any, Dict, Optional, Tuple

from hecos.core.logging import logger


class FlowLogger:
    def info(self, msg): logger.info("FLOWS", msg)
    def error(self, msg): logger.error("FLOWS", msg)
    def warning(self, msg): logger.debug("FLOWS", f"[WARN] {msg}")
    def debug(self, msg): logger.debug("FLOWS", msg)


log = FlowLogger()


_CORE_CATEGORIES = {
    "CONTROL", "TRIGGER", "LOGIC", "USER", "COMPANION", "AI", "AUDIO", "FLOWS",
}

_CATEGORY_KEYWORDS = {
    "MAIL": ("mail", "email", "posta", "inbox"),
    "MESSENGER": ("telegram", "whatsapp", "message", "messaggio", "chat"),
    "REMINDER": ("remind", "promemoria", "ricord", "sveglia", "alarm"),
    "CALENDAR": ("calendar", "calendario", "evento", "meeting", "appuntamento"),
    "LISTS": ("list", "lista", "spesa", "todo", "task"),
    "CONTACTS": ("contact", "contatt", "telefono", "numero"),
    "WEATHER_PRO": ("weather", "meteo", "tempo", "pioggia", "freddo", "caldo", "temperature"),
    "NETSEARCH": ("search", "cerca", "web", "news", "notizie", "internet"),
    "BROWSER": ("browser", "sito", "pagina", "url", "chrome", "apri"),
    "WEBCAM_PRO": ("webcam", "camera", "vlog", "video", "riproduci", "play"),
    "WEBCAM": ("webcam", "camera", "foto", "scatta"),
    "MEDIA_PLAYER": ("music", "musica", "media", "video", "player", "canzone", "audio"),
    "IMAGE_GEN": ("image", "immagine", "disegna", "genera", "foto"),
    "DRIVE": ("drive", "file", "cartella", "salva", "folder"),
    "MAPS": ("map", "mappa", "strada", "percorso", "naviga", "meteo"),
    "MAP": ("map", "mappa", "strada", "percorso", "naviga"),
    "EXECUTOR": ("shell", "cmd", "command", "comando", "script", "terminal", "slash"),
    "SYS_NET": ("wifi", "rete", "network", "ip", "vpn", "lan", "internet", "offline"),
    "NOTIFICATIONS": ("notif", "avvis", "alert", "toast", "tray"),
    "CODER": ("code", "codice", "python", "debug", "git"),
    "DOCUMENT_MAKER": ("doc", "pdf", "report", "documento", "crea file"),
    "DOCUMENT_READER": ("read", "leggi", "pdf", "documento"),
    "PC_AUTOMATION": ("pc", "mouse", "tastiera", "schermo", "finestra", "desktop"),
}


def _build_live_actions_section(user_prompt: str = "") -> str:
    """Build a compact, context-aware AVAILABLE ACTIONS block from the live Flows registry.

    Always includes full details for core categories (CONTROL/TRIGGER/LOGIC/USER/
    COMPANION/AI/AUDIO/FLOWS) and any module matching keywords in `user_prompt`.
    Other auto-discovered actions are emitted as compact `NAME(params)` entries
    to keep prompts fast and within local LLM context limits.
    """
    try:
        from .registry import get_catalog
        cat = get_catalog() or {}
        if cat:
            prompt_l = str(user_prompt or "").lower()
            detailed_cats = set(_CORE_CATEGORIES)
            for c_name, kws in _CATEGORY_KEYWORDS.items():
                if any(kw in prompt_l for kw in kws):
                    detailed_cats.add(c_name)

            detailed_lines = []
            compact_lines = []
            for category in sorted(cat.keys()):
                actions = cat[category] or []
                is_det = category.upper() in detailed_cats
                if is_det:
                    detailed_lines.append(f"# -- {category} --")
                for act in sorted(actions, key=lambda a: a.get("name", "")):
                    name = act.get("name", "")
                    params = act.get("params") or {}
                    p_keys = [k for k in params.keys() if k not in ("timeout_seconds", "on_timeout_continue")]
                    p_sig = ", ".join(p_keys) if p_keys else ""
                    if is_det:
                        desc = str(act.get("description") or "").replace("\n", " ").strip()[:100]
                        detailed_lines.append(f"{name}({p_sig}) — {desc}")
                    else:
                        compact_lines.append(f"{name}({p_sig})")
            out = "\n".join(detailed_lines)
            if compact_lines:
                out += "\n# -- OTHER AVAILABLE ACTIONS (compact) --\n" + "\n".join(compact_lines)
            return out
    except Exception as exc:
        log.debug(f"[Flows.Compiler] Live catalog fallback: {exc}")
    return (
        "CONTROL__start(priority) — Required entry point gatekeeper\n"
        "TRIGGER__cron(expression) — Cron trigger\n"
        "TRIGGER__interval(every, unit) — Interval trigger\n"
        "TRIGGER__event_bus(topic, match_field, match_operator, match_value) — Event Bus trigger\n"
        "TRIGGER__metric_watch(metric, target, operator, threshold) — System metric trigger\n"
        "LOGIC__if_else(branches) — Multi-branch router (branch_0, branch_1, false_branch)\n"
        "LOGIC__merge(join_mode) — Convergence node after IF/ELSE/SWITCH\n"
        "LOGIC__switch(expression, branches, default) — Key router\n"
        "LOGIC__delay(seconds) — Abort-aware sleep\n"
        "LOGIC__set_variable(name, value) — Set variable\n"
        "USER__ask_input(prompt, channels) — Pause and ask user input\n"
        "AI__prompt(prompt) — Query Hecos AI\n"
        "COMPANION__announce(message, channels, severity) — Speak/notify via Companion"
    )


def _build_system_prompt(user_prompt: str = "") -> str:
    actions_block = _build_live_actions_section(user_prompt)
    return f"""You are the Hecos Flow Compiler. Your ONLY task is to convert a natural-language description into a valid Hecos Flow YAML.

=== FLOW YAML SCHEMA ===
id: <slug, lowercase_underscore, max 64 chars>        # REQUIRED
name: <display name with emoji>                         # REQUIRED
description: <short description>
version: 1
enabled: true
execution_mode: <single | restart | queued | parallel>  # optional

trigger:
  type: <cron | interval | event | metric_watch | manual>
  expression: "0 7 * * *"        # for cron (minute hour dom month dow)
  # OR for interval: every: 30, unit: <seconds | minutes | hours>
  # OR for event: topic: "vision.object.detected", match_field: "label", match_operator: "contains", match_value: "cat"
  # OR for metric_watch: metric: "ram_pct", operator: "gte", threshold: 85

variables:
  key: value   # optional static variables

pipeline:      # REQUIRED, list of steps
  - id: start_1
    action: CONTROL__start
    params:
      priority: 0
  - id: <unique_step_id>                               # REQUIRED
    action: <MODULE__method>                            # REQUIRED
    params:
      key: "{{{{ variable }}}}"   # Jinja2 template references supported
    output_as: <variable_name>   # optional: store action result
    depends_on: [start_1]        # list of step IDs or {{node: id, branch: branch_0|false_branch}}

=== AVAILABLE ACTIONS (LIVE CATALOG) ===
{actions_block}

=== RULES ===
1. Output ONLY the YAML — no markdown fences, no explanation, no commentary.
2. Every flow MUST start with CONTROL__start (params: {{priority: 0}}). Place any TRIGGER__* node immediately AFTER CONTROL__start via depends_on: [start_1].
3. Multiple triggers in the same canvas are allowed — give each its own CONTROL__start with its own priority (lower number = higher priority).
4. Every step MUST have a unique 'id' (lowercase_underscore). Never create circular dependencies.
5. For conditional branching use LOGIC__if_else (branch_0, branch_1, ..., false_branch). Use LOGIC__merge to rejoin branches.
6. Reference event trigger data using {{{{ trigger.payload.<field> }}}} or {{{{ trigger.topic }}}}.
7. DO NOT invent action names. ONLY use actions listed in AVAILABLE ACTIONS above.
8. For API keys or tokens, use {{{{ secret.KEY_NAME }}}} — never hardcode secrets.
9. For COMPANION__announce `channels`, ONLY use canonical IDs: webui_chat, webui_toast, voice_tts, os_tray, presenter_feed, notifications_ext. For USER__ask_input `channels`, you may also use: execution_log, copilot_dock.
10. Respond with ONLY valid YAML. Any non-YAML text will cause a fatal error.
"""


_SUMMARY_PROMPT = """Given this Hecos Flow YAML, write a concise 1-sentence English summary for the user (max 120 chars).
Start with "Created flow:". List the key steps separated by ->. End with the trigger info if it's scheduled.
YAML:
{yaml}
"""


# ── Compiler ──────────────────────────────────────────────────────────────────

def compile_from_nlp(
    description: str,
    flow_name: Optional[str] = None,
    config: Optional[Dict] = None,
    preset_id: str = "",
) -> Tuple[str, str, Dict[str, Any]]:
    """
    Compile a natural-language description into a Flow YAML using the LLM.
    """
    user_prompt = description
    if flow_name:
        user_prompt = f"Flow name: {flow_name}\n\n{description}"

    sys_prompt = _build_system_prompt(user_prompt)
    yaml_text = _call_llm(sys_prompt, user_prompt, config, preset_id=preset_id)
    yaml_text = _strip_markdown_fences(yaml_text)

    from .validator import validate_yaml_string
    is_valid, errors, flow_dict = validate_yaml_string(yaml_text)

    if not is_valid:
        log.warning(f"[Flows.Compiler] LLM output has validation errors: {errors}")
        fix_prompt = (
            "The YAML you generated has the following errors:\n"
            + "\n".join(f"- {e}" for e in errors)
            + f"\n\nOriginal YAML:\n{yaml_text}\n\nPlease output a corrected YAML only."
        )
        yaml_text = _call_llm(sys_prompt, fix_prompt, config, preset_id=preset_id)
        yaml_text = _strip_markdown_fences(yaml_text)
        is_valid, errors, flow_dict = validate_yaml_string(yaml_text)

        if not is_valid:
            raise ValueError(
                f"LLM could not generate a valid flow after retry. Errors: {'; '.join(errors)}"
            )

    summary = _generate_summary(yaml_text, config, preset_id=preset_id)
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


def _generate_summary(yaml_text: str, config: Optional[Dict], preset_id: str = "") -> str:
    """Generate a short Italian summary card for the compiled flow."""
    try:
        prompt = _SUMMARY_PROMPT.format(yaml=yaml_text[:1500])
        return _call_llm("You are a concise assistant. Reply only with the summary sentence.", prompt, config, preset_id=preset_id)
    except Exception:
        return "Flow created successfully."


_YAML_FENCE_RE = re.compile(r"```(?:ya?ml)?\s*\n([\s\S]*?)```", re.IGNORECASE)


def _strip_markdown_fences(text: str) -> str:
    """Extract YAML from markdown code fences even if surrounded by prose."""
    raw = str(text or "").strip()
    m = _YAML_FENCE_RE.search(raw)
    if m:
        return m.group(1).strip()
    lines = raw.splitlines()
    if lines and lines[0].strip().startswith("```"):
        lines = lines[1:]
    if lines and lines[-1].strip() == "```":
        lines = lines[:-1]
    return "\n".join(lines).strip()


def compile_from_template(template_name: str, params: Dict[str, Any]) -> Dict[str, Any]:
    """Generate a flow from a pre-defined template (offline/no-LLM fallback)."""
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
