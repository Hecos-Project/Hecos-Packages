from hecos.modules.flows.core_logic.registry import _REGISTRY, log
import time

def _setup_audio_wrappers():
    def _audio_speak(
        text: str = "",
        global_preset: str = "",
        tts_engine: str = "inherit",
        force_speak: bool = True,
        **kwargs,
    ):
        try:
            from hecos.core.audio import voice
            from hecos.modules.flows.core_logic.preset_resolver import resolve_voice_overrides

            force_flag = str(force_speak).lower() not in ("false", "0", "no", "off")
            ov, preset_lbl = resolve_voice_overrides(
                node_preset=global_preset,
                flow_default_preset=kwargs.get("_default_global_preset", ""),
                tts_engine=tts_engine,
                force_speak=force_flag,
            )
            eff_eng = ov.get("tts_engine") or "system"
            eff_voice = ov.get("tts_voice") or "default"
            log.info(
                f"[Flows.Audio] Speaking via preset='{preset_lbl}' (engine={eff_eng}, voice={eff_voice}, force={force_flag}): {str(text)[:80]}"
            )
            voice.speak(
                text,
                _run_id=kwargs.get("_run_id"),
                _timeout=kwargs.get("_timeout_seconds"),
                _start=kwargs.get("_start_time"),
                session_overrides=ov or None,
            )
            return f"[{preset_lbl} · {eff_eng}] {text}"
        except Exception as e:
            log.error(f"Cannot speak: {e}")
            raise RuntimeError(f"AUDIO__speak failed: {e}") from e

    def _audio_play_alarm(sound: str = "default", max_duration_sec: float = 5.0, **kwargs):
        import os
        import time
        from hecos.modules.flows.core_logic.engine import is_run_aborted

        run_id = kwargs.get("_run_id")
        timeout = kwargs.get("_timeout_seconds", 0)
        start_time = kwargs.get("_start_time", time.time())
        try:
            cap_sec = max(0.0, float(max_duration_sec if max_duration_sec is not None and str(max_duration_sec).strip() != "" else 5.0))
        except Exception:
            cap_sec = 5.0
        play_start = time.time()

        def _should_stop():
            if run_id and is_run_aborted(run_id): return True
            if timeout and timeout > 0 and (time.time() - start_time) > timeout: return True
            if cap_sec > 0 and (time.time() - play_start) >= cap_sec: return True
            return False

        base_dir = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "..", "..", ".."))

        try:
            if not sound or sound == "default":
                from hecos.core.audio import beep_generator
                beep_generator._play_beep_on_device(None)
                return True

            path = os.path.join(base_dir, "assets", "sounds", sound)

            if not os.path.exists(path):
                log.error(f"Cannot play alarm, file not found: {path}")
                from hecos.core.audio import beep_generator
                beep_generator._play_beep_on_device(None)
                return False

            played = False

            # Strategy 1: pygame.mixer.Sound (polyphonic — safe when multiple SFX nodes run in parallel!)
            if not played:
                try:
                    import pygame.mixer as mixer
                    if not mixer.get_init():
                        mixer.init()
                    if mixer.get_num_channels() < 32:
                        mixer.set_num_channels(32)
                    sfx = mixer.Sound(path)
                    cap_ms = int(round(cap_sec * 1000.0)) if cap_sec > 0 else 0
                    ch = sfx.play(maxtime=cap_ms) if cap_ms > 0 else sfx.play()
                    if ch is None:
                        ch = mixer.find_channel(True)
                        if ch is not None:
                            if cap_ms > 0:
                                ch.play(sfx, maxtime=cap_ms)
                            else:
                                ch.play(sfx)
                    if ch is not None:
                        while ch.get_busy():
                            if _should_stop():
                                ch.stop()
                                break
                            time.sleep(0.05)
                    played = True
                except Exception as e_sfx:
                    log.debug(f"[Flows.Alarm] pygame Sound failed ({e_sfx}), trying sounddevice...")

            # Strategy 2: sounddevice + wave (headless-safe fallback for WAV)
            if not played and path.lower().endswith(".wav"):
                try:
                    import wave
                    import numpy as np
                    import sounddevice as sd
                    with wave.open(path, 'rb') as wf:
                        raw = wf.readframes(wf.getnframes())
                        data = np.frombuffer(raw, dtype=np.int16)
                        sd.play(data.astype("float32") / 32768.0, samplerate=wf.getframerate())
                        duration = len(data) / wf.getframerate() / wf.getnchannels()
                        end_time = time.time() + duration
                        while time.time() < end_time:
                            if _should_stop():
                                sd.stop()
                                break
                            time.sleep(0.05)
                    played = True
                except Exception as e_sd:
                    log.debug(f"[Flows.Alarm] sounddevice failed ({e_sd}), trying pygame.music...")

            # Strategy 3: pygame.mixer.music (single-channel fallback for exotic encodings)
            if not played:
                try:
                    import pygame.mixer as mixer
                    if not mixer.get_init():
                        mixer.init()
                    mixer.music.load(path)
                    mixer.music.play()
                    while mixer.music.get_busy():
                        if _should_stop():
                            mixer.music.stop()
                            break
                        time.sleep(0.1)
                    played = True
                except Exception as e_pg:
                    log.warning(f"[Flows.Alarm] pygame.mixer failed ({e_pg}), trying winsound...")

            # Strategy 4: winsound (Windows-only, WAV only, last resort)
            if not played:
                if not _should_stop():
                    try:
                        import winsound
                        if path.lower().endswith(".wav"):
                            if cap_sec > 0:
                                winsound.PlaySound(path, winsound.SND_FILENAME | winsound.SND_ASYNC)
                                while not _should_stop():
                                    time.sleep(0.05)
                                winsound.PlaySound(None, winsound.SND_PURGE)
                            else:
                                winsound.PlaySound(path, winsound.SND_FILENAME)
                            played = True
                    except Exception as e_ws:
                        log.error(f"[Flows.Alarm] All playback strategies failed. Last error: {e_ws}")

        except Exception as e:
            log.error(f"Cannot play alarm: {e}")
        return True

    def _audio_record_clip(
        duration_sec: float = 0,
        label: str = "audio_event",
        output_dir: str = "",
        **kwargs,
    ):
        from hecos.core.audio.clip_recorder import get_audio_clip_recorder
        dur = float(duration_sec) if duration_sec and float(duration_sec) > 0 else None
        return get_audio_clip_recorder().start_recording(
            duration_sec=dur,
            label=str(label or "audio_event"),
            trigger="flow",
            output_dir=str(output_dir or ""),
        )

    def _audio_stop_clip(**kwargs):
        from hecos.core.audio.clip_recorder import get_audio_clip_recorder
        return get_audio_clip_recorder().stop_recording()

    _REGISTRY["AUDIO__speak"] = {
        "name": "AUDIO__speak",
        "description": "Make Hecos speak aloud via TTS, inheriting the active Global Preset voice/engine (or override per node).",
        "params": {
            "text":          "string",
            "global_preset": "global_preset (optional override; blank = Flow/Active Global Preset)",
            "tts_engine":    "select:inherit|piper|kokoro|xtts2|fish_speech",
            "force_speak":   "boolean (speak even if global Voice F6 toggle is OFF — default: true)",
        },
        "category": "AUDIO",
        "icon": "🔊",
        "fn": _audio_speak,
    }
    _REGISTRY["AUDIO__play_alarm"] = {
        "name": "AUDIO__play_alarm",
        "description": "Play an alarm or SFX sound (default max duration: 5s so long files never loop/block indefinitely; set 0 for full file).",
        "params": {
            "sound": "string (default)",
            "max_duration_sec": "number (default 5 — max playback seconds; 0 = play full file)",
        },
        "category": "AUDIO",
        "icon": "🔔",
        "fn": _audio_play_alarm,
    }
    _REGISTRY["AUDIO__record_clip"] = {
        "name": "AUDIO__record_clip",
        "description": "Start a standalone WAV audio-only clip recording (respects Incognito & Audio Perception default duration/dir).",
        "params": {
            "duration_sec": "number (0 = use configured default duration)",
            "label": "string (filename label, e.g. tamper_alert)",
            "output_dir": "string (optional override folder)",
        },
        "category": "AUDIO",
        "icon": "🎙️",
        "fn": _audio_record_clip,
    }
    _REGISTRY["AUDIO__stop_clip"] = {
        "name": "AUDIO__stop_clip",
        "description": "Stop an active standalone WAV audio clip recording.",
        "params": {},
        "category": "AUDIO",
        "icon": "⏹️",
        "fn": _audio_stop_clip,
    }

