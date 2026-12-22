"""
web/tts_helpers.py
Voice/preset resolution, text normalization for speech, neural TTS synthesis,
and background OS hotkey/clipboard reader controller for Hecos Document Reader.
"""

from __future__ import annotations

import importlib.util
import os
import re
import sys
import threading


def load_hotkey_module(plugin_path: str):
    """Load `hotkey_listener.py` dynamically once per process."""
    mod_name = "_hecos_docreader_hotkey_mod"
    if mod_name in sys.modules:
        return sys.modules[mod_name]
    hk_file = os.path.join(plugin_path, "hotkey_listener.py")
    if not os.path.isfile(hk_file):
        return None
    spec = importlib.util.spec_from_file_location(mod_name, hk_file)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[mod_name] = mod
    spec.loader.exec_module(mod)
    return mod


def normalize_text_for_speech_py(raw_text: str, code_block_mode: str = "announce") -> str:
    """Clean Markdown tokens, URLs, table borders, and code blocks for natural speech."""
    if not raw_text:
        return ""
    s = raw_text.replace("\r\n", "\n")

    def _repl_fence(m):
        lang = (m.group(1) or "").strip()
        code = (m.group(2) or "").strip()
        lines = len(code.split("\n")) if code else 1
        if code_block_mode == "skip":
            return " "
        if code_block_mode == "read" or lines <= 2:
            return f" {code} "
        return f" Code block{(' in ' + lang) if lang else ''}, {lines} lines. "

    s = re.sub(r"```([a-zA-Z0-9_+\-]*)[^\n]*\n([\s\S]*?)```", _repl_fence, s)
    s = re.sub(r"\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]", lambda m: m.group(1).capitalize() + ": ", s, flags=re.IGNORECASE)
    s = re.sub(r"!\[([^\]]*)\]\([^)]+\)", lambda m: f"Image: {m.group(1)}. " if m.group(1) else "", s)
    s = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", s)
    s = re.sub(r"\b(?:https?|file)://[^\s<>)\"']+", "link", s, flags=re.IGNORECASE)
    s = re.sub(r"^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$", " ", s, flags=re.MULTILINE)
    s = re.sub(r"^\s*[-*_]{3,}\s*$", " ", s, flags=re.MULTILINE)
    s = re.sub(r"^\s*#{1,6}\s+", "", s, flags=re.MULTILINE)
    s = re.sub(r"^\s*>\s?", "", s, flags=re.MULTILINE)
    s = re.sub(r"^\s*[-*+]\s+\[[xX ]\]\s+", "", s, flags=re.MULTILINE)
    s = re.sub(r"^\s*[-*+]\s+", "", s, flags=re.MULTILINE)
    s = re.sub(r"\*{1,3}([^*]+)\*{1,3}", r"\1", s)
    s = re.sub(r"__([^_]+)__", r"\1", s)
    s = re.sub(r"~~([^~]+)~~", r"\1", s)
    s = re.sub(r"`([^`]+)`", r"\1", s)
    s = re.sub(r"\s*\|\s*", ", ", s)
    s = re.sub(r"\s*(?:->|=>|→|⟶)\s*", ", ", s)
    s = re.sub(r"[─━│┃┌┐└┘├┤┬┴┼═║╔╦╗╠╬╣╚╩╝]", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def build_voice_cfg_and_overrides(cfg_mgr, cfg: dict, overrides_req: dict = None):
    """Build `(voice_cfg, session_overrides)` honoring docreader config and request overrides."""
    req = overrides_req or {}
    preset_id = (req.get("preset_id") or cfg.get("hecos_preset") or "current").strip()
    engine_req = (req.get("engine") or cfg.get("audio_engine") or "").strip().lower()
    voice_req = (req.get("voice") or cfg.get("audio_voice") or "").strip()
    audio_preset_req = (req.get("audio_preset") or cfg.get("audio_preset") or "").strip()
    speed = float(req.get("speed") or req.get("rate") or cfg.get("default_rate") or 1.0)

    from hecos.core.audio.device_manager import get_audio_config
    from hecos.core.global_presets import get_soul, get_active_soul_id

    voice_cfg = get_audio_config()
    session_overrides = {}

    target_soul = None
    if preset_id and preset_id not in ("none", "custom"):
        if preset_id == "current":
            active_id = get_active_soul_id("global")
            if active_id:
                target_soul = get_soul(active_id)
        else:
            target_soul = get_soul(preset_id)

    if target_soul and target_soul.voice:
        session_overrides = target_soul.voice.model_dump(exclude_unset=True)
    else:
        ai_cfg = cfg_mgr.config.get("ai", {}) if (cfg_mgr and hasattr(cfg_mgr, "config")) else {}
        session_overrides = {
            "tts_engine": ai_cfg.get("tts_engine"),
            "tts_voice": ai_cfg.get("tts_voice"),
        }
        session_overrides.update(ai_cfg.get("voice_overrides", {}))

    if engine_req and engine_req not in ("auto", "browser"):
        session_overrides["tts_engine"] = engine_req

    active_eng = (session_overrides.get("tts_engine") or voice_cfg.get("active_engine", "kokoro")).lower()

    if audio_preset_req:
        if "kokoro" in active_eng:
            session_overrides["kokoro_preset"] = audio_preset_req
            p_data = voice_cfg.get("kokoro_presets", {}).get(audio_preset_req)
            if p_data:
                if p_data.get("voice"):
                    session_overrides["kokoro_voice"] = p_data["voice"]
                for src_k, dst_k in (
                    ("blend_voice", "kokoro_blend_voice"),
                    ("alpha", "kokoro_alpha"),
                    ("beta", "kokoro_beta"),
                    ("sentence_silence", "kokoro_silence"),
                ):
                    if p_data.get(src_k) is not None:
                        session_overrides[dst_k] = p_data[src_k]
                if p_data.get("speed"):
                    session_overrides["kokoro_speed"] = p_data["speed"]
        elif "xtts" in active_eng:
            session_overrides["xtts_preset"] = audio_preset_req
        elif "fish" in active_eng:
            session_overrides["fish_speech_preset"] = audio_preset_req

    if voice_req and voice_req != "default":
        session_overrides["tts_voice"] = voice_req
        if "kokoro" in active_eng:
            session_overrides["kokoro_voice"] = voice_req
        elif "xtts" in active_eng:
            session_overrides["speaker_wav"] = voice_req
            session_overrides["xtts_speaker_wav"] = voice_req
        elif "fish" in active_eng:
            session_overrides["fish_reference_audio"] = voice_req
        elif "piper" in active_eng:
            model_val = voice_req if voice_req.endswith(".onnx") else f"{voice_req}.onnx"
            session_overrides["onnx_model"] = model_val
            session_overrides["piper_model"] = model_val
            session_overrides["tts_voice"] = model_val
    elif "piper" in active_eng and session_overrides.get("tts_voice"):
        # Ensure Piper soul/preset voice (e.g. 'it_IT-serena-high') maps to onnx_model/piper_model too
        pv = str(session_overrides["tts_voice"]).strip()
        if pv:
            model_val = pv if pv.endswith(".onnx") else f"{pv}.onnx"
            session_overrides.setdefault("onnx_model", model_val)
            session_overrides.setdefault("piper_model", model_val)

    if speed and speed != 1.0:
        for eng_tok, speed_key in (("kokoro", "kokoro_speed"), ("xtts", "xtts_speed"), ("piper", "piper_speed")):
            if eng_tok in active_eng:
                session_overrides[speed_key] = speed
                break

    voice_cfg["session_overrides"] = session_overrides
    return voice_cfg, session_overrides


def synthesize_tts_audio(cfg_mgr, cfg: dict, text: str, overrides_req: dict = None):
    """Synthesize TTS audio file for WebUI playback and return `(wav_path, audio_id)`."""
    from hecos.modules.web_ui.routes_chat_tts import generate_voice_file

    voice_cfg, _ = build_voice_cfg_and_overrides(cfg_mgr, cfg, overrides_req)
    return generate_voice_file(text, voice_cfg)


def build_presets_payload() -> dict:
    """Collect active global presets, TTS presets, and available voices for the UI."""
    from hecos.core.global_presets import list_souls, get_active_soul_id, get_soul
    from hecos.core.audio.device_manager import get_audio_config
    from hecos.core.audio.tts_manager import TTSManager

    active_id = get_active_soul_id("global") or "urania_9800_gp"
    active_name = "Current Active Voice"
    if active_id:
        s = get_soul(active_id)
        if s and s.meta and s.meta.name:
            active_name = s.meta.name

    items = []
    for s in list_souls():
        engine = (s.voice.tts_engine if s.voice and s.voice.tts_engine else "local").upper()
        voice = s.voice.tts_voice if s.voice and s.voice.tts_voice else ""
        items.append({"id": s.meta.id, "name": s.meta.name, "engine": engine, "voice": voice})
    items.sort(key=lambda x: x["name"].lower())

    acfg = get_audio_config()
    voices = {}
    for eng in ["kokoro", "piper", "xtts2", "fish_speech"]:
        try:
            voices[eng] = TTSManager.get_available_voices(eng)
        except Exception:
            voices[eng] = {}

    return {
        "ok": True,
        "active_preset_id": active_id,
        "active_preset_name": active_name,
        "active_engine": acfg.get("active_engine", "kokoro"),
        "presets": items,
        "audio_presets": {
            "kokoro": list(acfg.get("kokoro_presets", {}).keys()),
            "xtts2": list(acfg.get("xtts_presets", {}).keys()),
            "fish_speech": list(acfg.get("fish_speech_presets", {}).keys()),
        },
        "voices": voices,
    }


class DocReaderBackgroundController:
    """Coordinate background native speech synthesis and global OS hotkey bindings."""

    def __init__(self, hk_mod, cfg_mgr, get_config_fn, resolve_sm_fn, logger):
        self._hk_mod = hk_mod
        self._cfg_mgr = cfg_mgr
        self._get_config = get_config_fn
        self._resolve_sm = resolve_sm_fn
        self._logger = logger
        self._bg_state = {"speaking": False, "gen": 0}

    def is_background_speaking(self) -> bool:
        if self._bg_state["speaking"]:
            return True
        try:
            from hecos.core.audio import voice
            return bool(voice.is_speaking)
        except Exception:
            return False

    def stop(self, source: str = "hotkey") -> None:
        self._bg_state["speaking"] = False
        self._bg_state["gen"] += 1
        try:
            from hecos.core.audio import voice
            voice.stop_voice()
        except Exception:
            pass
        if sys.platform == "win32":
            try:
                import winsound
                winsound.PlaySound(None, winsound.SND_PURGE)
            except Exception:
                pass
        sm = self._resolve_sm()
        if sm is not None:
            sm.add_event("docreader_stop", {"source": source})

    def speak(self, text: str, source: str = "hotkey", window_title: str = "") -> None:
        """Speak captured selection / clipboard via Hecos native audio while syncing live state & sentences to Document Reader UI."""
        cfg = self._get_config()
        raw_text = str(text or "").strip()
        clean_text = normalize_text_for_speech_py(raw_text, cfg.get("code_block_mode", "announce"))
        if not clean_text:
            self._logger.info(f"[DocReader] Speak skipped ({source}): normalized text is empty.")
            return

        self.stop("preempt")
        my_gen = self._bg_state["gen"]

        raw_sentences = re.split(r"(?<=[.!?…])\s+|(?<=[—\-]{2})\s*", clean_text)
        sentences = [s.strip() for s in raw_sentences if s.strip()]
        if not sentences:
            sentences = [clean_text]

        def _bg_worker():
            self._bg_state["speaking"] = True
            voice_cfg, session_overrides = build_voice_cfg_and_overrides(self._cfg_mgr, self._get_config())
            session_overrides["force_speak"] = True
            eng_name = str(session_overrides.get("tts_engine") or voice_cfg.get("active_engine") or "piper")
            voice_name = str(
                session_overrides.get("tts_voice")
                or session_overrides.get("piper_model")
                or session_overrides.get("kokoro_voice")
                or session_overrides.get("xtts_speaker_wav")
                or voice_cfg.get("onnx_model")
                or "default"
            )
            voice_label = f"{eng_name} / {os.path.basename(voice_name)}"
            app_lbl = (window_title or "").strip()

            self._logger.info(
                f"[DocReader] Background speak START | source={source} | app='{app_lbl[:60]}' | "
                f"chars={len(clean_text)} | sentences={len(sentences)} | voice='{voice_label}'"
            )

            sm = self._resolve_sm()
            if sm is not None:
                sm.add_event("docreader_bg_status", {
                    "reading": True,
                    "source": source,
                    "window_title": app_lbl,
                    "voice_label": voice_label,
                    "text": raw_text,
                    "sentences": sentences,
                    "index": 0,
                    "total": len(sentences),
                    "preview": clean_text[:220],
                })
            try:
                from hecos.core.audio import voice
                for idx, sentence in enumerate(sentences):
                    if self._bg_state["gen"] != my_gen or not self._bg_state["speaking"]:
                        self._logger.info(f"[DocReader] Background speak stopped at sentence {idx + 1}/{len(sentences)}.")
                        break
                    sm_p = self._resolve_sm()
                    if sm_p is not None:
                        sm_p.add_event("docreader_bg_progress", {
                            "index": idx,
                            "total": len(sentences),
                            "sentence": sentence,
                            "source": source,
                            "window_title": app_lbl,
                            "voice_label": voice_label,
                        })
                    self._logger.debug(
                        f"[DocReader] Speaking sentence {idx + 1}/{len(sentences)}: '{sentence[:80]}'"
                    )
                    voice.speak(sentence, session_overrides=session_overrides)
                if self._bg_state["gen"] == my_gen:
                    self._logger.info(f"[DocReader] Background speak COMPLETED ({len(sentences)} sentences).")
            except Exception as exc:
                self._logger.error(f"[DocReader] Native background speak error: {exc}")
            finally:
                if self._bg_state["gen"] == my_gen:
                    self._bg_state["speaking"] = False
                    sm2 = self._resolve_sm()
                    if sm2 is not None:
                        sm2.add_event("docreader_bg_status", {"reading": False, "source": source})

        threading.Thread(target=_bg_worker, name="docreader-bg-speak", daemon=True).start()

    def sync_hotkey_service(self, cfg_data: dict) -> None:
        if not self._hk_mod:
            return
        try:
            svc = self._hk_mod.get_hotkey_service(self._logger)
            svc.configure(
                enabled=bool(cfg_data.get("enabled", True) and cfg_data.get("global_hotkey_enabled", True)),
                read_combo=cfg_data.get("hotkey_read_selection", "ctrl+alt+space"),
                stop_combo=cfg_data.get("hotkey_stop", "ctrl+alt+s"),
                clipboard_watch=bool(cfg_data.get("clipboard_watch", False)),
                on_speak=self.speak,
                on_stop=self.stop,
                is_speaking_fn=self.is_background_speaking,
            )
        except Exception as exc:
            self._logger.warning(f"[DocReader] Could not configure hotkey service: {exc}")
