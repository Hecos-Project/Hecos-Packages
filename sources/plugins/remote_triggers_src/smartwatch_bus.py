"""
MODULE: Smartwatch PTT Bus (Experimental)
PACKAGE: remote_triggers
DESCRIPTION: Dedicated listener for the smartwatch Voice Assistant button signal
             (or similar alternative hardware PTT triggers) — F24 HID key.

             Moved from hecos.core.audio.smartwatch_bus to the remote_triggers
             HPM package (Hecos 0.40.0). This component is experimental and
             not fully functional.

HOW IT WORKS:
    If the smartwatch sends an F24 keypress event, this module will catch it
    and fire a 'toggle' action to the primary ptt_bus.

IMPORTANT: This module calls hecos.core.audio.ptt_bus.fire_ptt() only as a
           consumer. It does NOT modify the PTT bus engine in any way.
"""

from pynput.keyboard import Key, Listener
import time
import threading
from hecos.core.logging import logger
from hecos.core.audio import ptt_bus
from hecos.core.audio.device_manager import get_audio_config

_listener = None
_enabled = False
_state_ref = None
_pressed_keys = set()
_last_press_time = 0

def _on_press(key):
    global _pressed_keys, _last_press_time
    try:
        from pynput.keyboard import Key

        if key in _pressed_keys:
            # Avoid repeat events
            return
        _pressed_keys.add(key)

        key_name = getattr(key, 'name', None) or getattr(key, 'char', None) or str(key)

        # Check configuration
        cfg = get_audio_config()
        sources = cfg.get("ptt_sources", {})

        # We handle ONLY watch_button (or future experimental triggers)
        if sources.get("watch_button", False):
            # The smartwatch acts as a hardware trigger.
            # Note: We use F24 as a non-colliding placeholder. CTRL_L was causing issues.
            is_trigger = key == Key.f24 or key_name == 'f24'

            if is_trigger:
                now = time.time()
                # Debounce to avoid double triggers if the device sends multiple signals instantly
                if now - _last_press_time > 0.5:
                    _last_press_time = now
                    logger.info("SMARTWATCH", "Hardware voice button triggered (F24). Toggling PTT...")
                    # Since it pulses (down then instantly up), we use a TOGGLE!
                    ptt_bus.fire_ptt("toggle", "watch_button")
                    try:
                        from hecos.core.events import bus as event_bus
                        event_bus.emit(
                            "remote_trigger.fired",
                            payload={
                                "source": "watch_button",
                                "key": "f24",
                            },
                            source="HPM_REMOTE_TRIGGERS",
                            severity="important",
                            offline_safe=False,
                        )
                    except Exception:
                        pass

    except Exception as e:
        logger.error(f"[SMARTWATCH-BUS] Error processing key: {e}")

def _on_release(key):
    global _pressed_keys
    if key in _pressed_keys:
        _pressed_keys.remove(key)

def start(state=None):
    """Start the dedicated smartwatch listener engine."""
    global _listener, _enabled, _state_ref

    stop()  # Clean up existing before starting

    _state_ref = state
    try:
        cfg = get_audio_config()
        if not cfg.get("ptt_sources", {}).get("watch_button", False):
            return  # Don't start if not enabled in config

        _listener = Listener(on_press=_on_press, on_release=_on_release)
        _listener.daemon = True
        _listener.start()
        _enabled = True
        logger.info("SMARTWATCH", "Standalone PTT driver active.")
    except Exception as e:
        logger.error(f"[SMARTWATCH-BUS] Failed to start listener: {e}")

def stop():
    """Stop the listener entirely."""
    global _listener, _enabled
    if _listener:
        try:
            _listener.stop()
        except Exception:
            pass
        _listener = None
    _enabled = False
