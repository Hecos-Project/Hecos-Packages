"""
Hecos Flows — Interactive User Input Node (`USER__ask_input`)
=============================================================
Extracted from `core_nodes.py`. Supports multi-channel delivery:
  webui_chat, execution_log, copilot_dock, voice_tts, webui_toast, os_tray.
"""

import datetime
import time
from typing import Any, List

from hecos.core.logging import logger
from hecos.modules.flows.core_logic.registry import _REGISTRY


class _FlowLogger:
    def info(self, msg): logger.info("FLOWS", msg)
    def error(self, msg): logger.error("FLOWS", msg)
    def warning(self, msg): logger.debug("FLOWS", f"[WARN] {msg}")
    def debug(self, msg): logger.debug("FLOWS", msg)


log = _FlowLogger()

_ASK_INPUT_CHANNEL_ALIASES = {
    "chat": "webui_chat",
    "webui_chat": "webui_chat",
    "log": "execution_log",
    "logs": "execution_log",
    "execution_log": "execution_log",
    "copilot": "copilot_dock",
    "copilot_dock": "copilot_dock",
    "tts": "voice_tts",
    "voice": "voice_tts",
    "voice_tts": "voice_tts",
    "toast": "webui_toast",
    "webui_toast": "webui_toast",
    "tray": "os_tray",
    "os_tray": "os_tray",
    "desktop": "os_tray",
}


def _normalize_ask_input_channels(channels: Any, speak: bool) -> List[str]:
    """Normalize input channel list/CSV with backward-compatible defaults."""
    raw_items: List[str] = []
    if isinstance(channels, (list, tuple, set)):
        raw_items = [str(c).strip().lower() for c in channels if str(c).strip()]
    elif isinstance(channels, str) and channels.strip():
        raw_items = [c.strip().lower() for c in channels.split(",") if c.strip()]

    if not raw_items:
        defaults = ["webui_chat", "execution_log"]
        if speak:
            defaults.append("voice_tts")
        return defaults

    out: List[str] = []
    for item in raw_items:
        canon = _ASK_INPUT_CHANNEL_ALIASES.get(item, item)
        if canon not in out:
            out.append(canon)
    return out


def _user_ask_input(
    prompt: str = "Please respond:",
    channels=None,
    speak: bool = True,
    global_preset: str = "",
    tts_engine: str = "inherit",
    force_speak: bool = True,
    intercept_mode: str = "auto",
    multi_run_priority: str = "first",
    **kwargs,
):
    """Pauses the flow and waits for a user response across selected channels."""
    run_id = kwargs.get("_run_id", "unknown")
    flow_id = kwargs.get("_flow_id", "unknown")
    timeout_seconds = int(kwargs.get("_timeout_seconds", 0))
    start_time = kwargs.get("_start_time", time.time())
    dry_run = bool(kwargs.get("_dry_run", False))
    active_channels = _normalize_ask_input_channels(channels, speak=bool(speak))
    accept_chat = "webui_chat" in active_channels

    try:
        from hecos.modules.flows.core_logic.engine import (
            get_event_bus,
            get_pending_input_value,
            is_run_aborted,
            register_pending_input,
        )

        bus = get_event_bus()

        if accept_chat and not dry_run:
            try:
                from hecos.memory.brain_interface import save_message
                save_message(
                    role="assistant",
                    message=prompt,
                    user_id="admin",
                    session_id=None,
                    persona_name="Flows",
                    broadcast_sse=True,
                )
            except Exception as e:
                log.warning(f"[USER__ask_input] Could not write to chat: {e}")

        if "voice_tts" in active_channels and not dry_run:
            try:
                from hecos.core.audio import voice
                from hecos.modules.flows.core_logic.preset_resolver import resolve_voice_overrides
                force_flag = str(force_speak).lower() not in ("false", "0", "no", "off")
                ov, _plbl = resolve_voice_overrides(
                    node_preset=global_preset,
                    flow_default_preset=kwargs.get("_default_global_preset", ""),
                    tts_engine=tts_engine,
                    force_speak=force_flag,
                )
                voice.speak(prompt, session_overrides=ov or None)
            except Exception as e:
                log.warning(f"[USER__ask_input] TTS failed: {e}")

        if "webui_toast" in active_channels and not dry_run:
            try:
                bus.emit(run_id, {
                    "type": "toast",
                    "level": "info",
                    "message": f"Input requested: {prompt}",
                })
            except Exception as e:
                log.warning(f"[USER__ask_input] Could not emit toast: {e}")
            try:
                from hecos.core.proactive.engine import get_proactive_engine
                outbox = getattr(get_proactive_engine(), "_outbox", None)
                if outbox and hasattr(outbox, "_emit_webui_sse"):
                    outbox._emit_webui_sse("companion_event", {
                        "event_type": f"flows.input.{flow_id}",
                        "severity": "important",
                        "persona_name": "Flows",
                        "text": prompt,
                        "show_toast": True,
                        "show_in_chat": False,
                        "dry_run": False,
                        "ts": datetime.datetime.now().astimezone().isoformat(timespec="seconds"),
                    })
            except Exception as e:
                log.debug(f"[USER__ask_input] Global WebUI toast skipped: {e}")

        if "os_tray" in active_channels and not dry_run:
            try:
                from hecos.core.proactive.tray_queue import enqueue_tray_notification
                enqueue_tray_notification({
                    "event_type": f"flows.input.{flow_id}",
                    "severity": "important",
                    "persona_name": "Flows",
                    "text": prompt,
                })
            except Exception as e:
                log.warning(f"[USER__ask_input] OS tray toast failed: {e}")

        event = register_pending_input(
            run_id,
            flow_id,
            intercept_mode=intercept_mode,
            multi_run_priority=multi_run_priority,
            accept_chat=accept_chat,
            channels=active_channels,
        )
        bus.emit(run_id, {
            "type":           "step_waiting_input",
            "run_id":         run_id,
            "flow_id":        flow_id,
            "prompt":         prompt,
            "intercept_mode": intercept_mode,
            "channels":       active_channels,
            "ts":             datetime.datetime.now().isoformat(),
        })

        effective_timeout = None
        if timeout_seconds and timeout_seconds > 0:
            remaining = timeout_seconds - (time.time() - start_time)
            effective_timeout = remaining if remaining > 0 else 0.1

        answered = event.wait(timeout=effective_timeout)

        if is_run_aborted(run_id):
            from hecos.modules.flows.core_logic.engine import FlowAbortException
            raise FlowAbortException("Flow aborted while waiting for user input.")

        value = get_pending_input_value(run_id)
        if not answered or value is None:
            log.warning(f"[USER__ask_input] Timed out waiting for input on run '{run_id}'.")
            return ""

        if accept_chat and not dry_run:
            try:
                from hecos.memory.brain_interface import save_message
                save_message(
                    role="user",
                    message=value,
                    user_id="admin",
                    session_id=None,
                    persona_name=None,
                    broadcast_sse=True,
                )
            except Exception:
                pass

        log.info(f"[USER__ask_input] Got answer for run '{run_id}': {value[:80]}")
        return value

    except Exception as e:
        log.error(f"[USER__ask_input] Error: {e}")
        raise


def register_user_input_nodes() -> None:
    """Register `USER__ask_input` in the global Flows action registry."""
    _REGISTRY["USER__ask_input"] = {
        "name": "USER__ask_input",
        "description": (
            "Pauses the flow and waits for a user response across your chosen channels "
            "(Chat, Execution Log, Copilot Dock, Voice TTS, WebUI Toast, OS Tray). "
            "The answer is stored in the output variable and can be used by LOGIC__if_else."
        ),
        "params": {
            "prompt":              "string (Question to ask the user)",
            "channels":            "input_channels (Where to show the prompt and collect the reply; blank = Chat + Execution Log + Voice TTS)",
            "speak":               "boolean (Legacy fallback when channels is blank — speak the prompt via TTS)",
            "global_preset":       "global_preset (optional override; blank = Flow/Active Global Preset)",
            "tts_engine":          "select:inherit|piper|kokoro|xtts2|fish_speech",
            "force_speak":         "boolean (speak even if global Voice F6 toggle is OFF — default: true)",
            "intercept_mode":      "select:auto|explicit|api_only (How to capture the user reply from chat)",
            "multi_run_priority":  "select:first|all (If multiple flows wait at once: answer only the first, or all)",
            "timeout_seconds":     "integer (Seconds to wait before giving up — 0 = wait forever)",
            "on_timeout_continue": "boolean (Continue with empty string on timeout instead of failing)",
        },
        "category": "USER",
        "icon": "🎤",
        "fn": _user_ask_input,
    }


register_user_input_nodes()
