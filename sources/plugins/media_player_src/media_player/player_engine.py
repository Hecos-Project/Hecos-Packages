"""
Hecos Media Player — OS-Level Playback Engine (player_engine.py)
Provides cross-platform media playback via VLC, mpv, or system default.

Priority chain:
  1. python-vlc (if installed)        → full control: pause, stop, volume, seek
  2. mpv (if on PATH)                 → via subprocess, proper process tracking
  3. system default player            → winsound SND_ASYNC + duration timer (WAV)
                                        afplay (macOS), ffplay/aplay (Linux)
"""

import os
import sys
import subprocess
import threading
import time
import platform

try:
    from hecos.core.logging import logger
except ImportError:
    class _L:
        def info(self, *a): print("[MEDIA_ENGINE]", *a)
        def error(self, *a): print("[MEDIA_ENGINE ERR]", *a)
        def debug(self, *a, **kw): pass
        def warning(self, *a): print("[MEDIA_ENGINE WARN]", *a)
    logger = _L()


# ─── Backend detection ──────────────────────────────────────────────────────────

def _setup_vlc_path_win():
    """On Windows, help python-vlc find libvlc.dll in standard install locations."""
    if sys.platform != "win32":
        return
    if os.environ.get("PYTHON_VLC_MODULE_PATH"):
        return  # already set
    candidates = [
        r"C:\Program Files\VideoLAN\VLC",
        r"C:\Program Files (x86)\VideoLAN\VLC",
        os.path.expandvars(r"%LOCALAPPDATA%\Programs\VideoLAN\VLC"),
    ]
    for path in candidates:
        if os.path.isfile(os.path.join(path, "libvlc.dll")):
            os.environ["PYTHON_VLC_MODULE_PATH"] = path
            # Also add to DLL search path
            os.add_dll_directory(path)
            logger.info(f"[MediaEngine] VLC DLL path set: {path}")
            return


def _has_vlc() -> bool:
    _setup_vlc_path_win()
    try:
        import vlc  # noqa
        _test = vlc.Instance("--quiet")
        del _test
        return True
    except (ImportError, OSError, Exception) as e:
        logger.debug(f"[MediaEngine] VLC not available: {e}")
        return False

def _has_mpv() -> bool:
    try:
        result = subprocess.run(["mpv", "--version"], capture_output=True, timeout=2)
        return result.returncode == 0
    except Exception:
        return False

def _has_ffplay() -> bool:
    try:
        result = subprocess.run(["ffplay", "-version"], capture_output=True, timeout=2)
        return result.returncode == 0
    except Exception:
        return False

def _detect_backend() -> str:
    if _has_vlc():
        return "vlc"
    
    # Check for architecture mismatch warning
    if sys.platform == "win32" and platform.architecture()[0] == "64bit":
        if os.path.isdir(r"C:\Program Files (x86)\VideoLAN\VLC") and not os.path.isdir(r"C:\Program Files\VideoLAN\VLC"):
            logger.warning("[MediaEngine] ⚠️ 32-bit VLC detected on 64-bit Python. Volume control and seek will be limited. Please install 64-bit VLC.")

    if _has_mpv():
        return "mpv"
    if _has_ffplay():
        return "ffplay"
    return "system"

BACKEND = _detect_backend()
logger.info(f"[MediaEngine] Detected playback backend: {BACKEND}")


# ─── VLC Backend ───────────────────────────────────────────────────────────────

_VIDEO_EXTS = {".mp4", ".webm", ".ogv", ".mov", ".m4v", ".mkv", ".avi"}


def _find_vlc_exe() -> str | None:
    """Locate native desktop vlc executable (used for closable video windows)."""
    import shutil
    if sys.platform == "win32":
        for candidate in (
            r"C:\Program Files\VideoLAN\VLC\vlc.exe",
            r"C:\Program Files (x86)\VideoLAN\VLC\vlc.exe",
            os.path.expandvars(r"%LOCALAPPDATA%\Programs\VideoLAN\VLC\vlc.exe"),
        ):
            if os.path.isfile(candidate):
                return candidate
    found = shutil.which("vlc")
    return found if found and os.path.isfile(found) else None


def _is_video_path(path_or_url: str) -> bool:
    clean = (path_or_url or "").split("?")[0].split("#")[0]
    return os.path.splitext(clean)[1].lower() in _VIDEO_EXTS


class VLCPlayer:
    """
    Hybrid VLC engine:
      - Audio files: in-process libVLC (instant, zero windows, full control).
      - Video files: native desktop vlc.exe with local HTTP control interface
        so the window has a real working X close button, fullscreen, subtitles,
        and full pause/stop/seek/volume sync with Hecos.
    """
    def __init__(self):
        import vlc
        self._instance = vlc.Instance("--no-xlib --quiet")
        self._player   = self._instance.media_player_new()
        self._vlc      = vlc

        self._vlc_exe: str | None = _find_vlc_exe()
        self._mode: str = "libvlc"       # "libvlc" | "vlc_gui"
        self._proc: subprocess.Popen | None = None
        self._http_port: int = 0
        self._http_pw: str = ""
        self._volume: int = 80
        self._status_cache: dict = {}
        self._status_ts: float = 0.0
        self._last_pos: float = 0.0
        self._last_len: float = 0.0
        self._video_start_ts: float = 0.0
        self._stopped_explicitly: bool = False

    def _stop_gui_proc(self):
        if self._proc is not None:
            if self._proc.poll() is None:
                try:
                    self._proc.terminate()
                    self._proc.wait(timeout=2.5)
                except Exception:
                    try:
                        self._proc.kill()
                    except Exception:
                        pass
            self._proc = None
        self._status_cache = {}
        self._status_ts = 0.0

    def _vlc_http(self, params: dict | None = None, force: bool = False) -> dict:
        if self._mode != "vlc_gui" or not self._proc or self._proc.poll() is not None:
            return {}
        now = time.monotonic()
        if not params and not force and self._status_cache and (now - self._status_ts) < 0.35:
            return self._status_cache
        try:
            import requests
            r = requests.get(
                f"http://127.0.0.1:{self._http_port}/requests/status.json",
                params=params,
                auth=("", self._http_pw),
                timeout=0.6,
            )
            if r.status_code == 200:
                data = r.json()
                self._status_cache = data
                self._status_ts = now
                t_val = float(data.get("time") or 0)
                l_val = float(data.get("length") or 0)
                if l_val > 0:
                    self._last_len = l_val
                    self._last_pos = t_val
                return data
        except Exception:
            pass
        return self._status_cache if not params else {}

    def _launch_vlc_gui(self, path_or_url: str):
        import socket, secrets
        self._player.stop()
        self._stop_gui_proc()

        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]

        self._http_port = port
        self._http_pw = secrets.token_hex(8)
        self._last_pos = 0.0
        self._last_len = 0.0
        self._video_start_ts = time.monotonic()
        self._stopped_explicitly = False
        self._mode = "vlc_gui"

        cmd = [
            self._vlc_exe,
            "--no-one-instance",
            "--play-and-exit",
            "--extraintf", "http",
            "--http-host", "127.0.0.1",
            "--http-port", str(port),
            "--http-password", self._http_pw,
            path_or_url,
        ]
        self._proc = subprocess.Popen(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        # Apply saved volume shortly after VLC starts HTTP interface
        target_vol = self._volume
        def _apply_initial_vol():
            for _ in range(15):
                time.sleep(0.25)
                if self._mode != "vlc_gui" or not self._proc or self._proc.poll() is not None:
                    return
                d = self._vlc_http(force=True)
                if d:
                    vlc_vol = max(0, min(256, int(round(target_vol * 256 / 100))))
                    self._vlc_http({"command": "volume", "val": str(vlc_vol)}, force=True)
                    return
        threading.Thread(target=_apply_initial_vol, daemon=True).start()

    def play(self, path_or_url: str):
        self._stopped_explicitly = False
        if _is_video_path(path_or_url) and self._vlc_exe:
            logger.info(f"[MediaEngine] Playing video via native VLC window: {os.path.basename(path_or_url)}")
            self._launch_vlc_gui(path_or_url)
            return

        # Audio (or video fallback if vlc.exe missing): use libVLC
        self._stop_gui_proc()
        self._mode = "libvlc"
        media = self._instance.media_new(path_or_url)
        self._player.set_media(media)
        self._player.play()
        try:
            self._player.audio_set_volume(self._volume)
        except Exception:
            pass

    def pause(self):
        if self._mode == "vlc_gui":
            self._vlc_http({"command": "pl_pause"}, force=True)
            return
        self._player.pause()

    def set_pause(self, do_pause: bool):
        if self._mode == "vlc_gui":
            st = self._vlc_http(force=True).get("state")
            if do_pause and st == "playing":
                self._vlc_http({"command": "pl_pause"}, force=True)
            elif not do_pause and st == "paused":
                self._vlc_http({"command": "pl_pause"}, force=True)
            return
        self._player.set_pause(1 if do_pause else 0)

    def stop(self):
        self._stopped_explicitly = True
        self._stop_gui_proc()
        self._player.stop()

    def set_volume(self, vol: int):
        vol = max(0, min(100, int(vol)))
        self._volume = vol
        if self._mode == "vlc_gui":
            vlc_vol = max(0, min(256, int(round(vol * 256 / 100))))
            self._vlc_http({"command": "volume", "val": str(vlc_vol)}, force=True)
            return
        self._player.audio_set_volume(vol)

    def get_volume(self) -> int:
        if self._mode == "vlc_gui":
            d = self._vlc_http()
            if "volume" in d and d["volume"] is not None:
                return max(0, min(100, int(round(float(d["volume"]) * 100 / 256))))
            return self._volume
        v = self._player.audio_get_volume()
        return v if v >= 0 else self._volume

    def seek(self, seconds: float):
        if self._mode == "vlc_gui":
            self._vlc_http({"command": "seek", "val": str(max(0, int(seconds)))}, force=True)
            return
        length = self._player.get_length() / 1000
        if length > 0:
            pos = max(0.0, min(1.0, seconds / length))
            self._player.set_position(pos)

    def get_position(self) -> float:
        if self._mode == "vlc_gui":
            d = self._vlc_http()
            return float(d.get("time") or 0.0)
        return max(0.0, self._player.get_time() / 1000)

    def get_length(self) -> float:
        if self._mode == "vlc_gui":
            d = self._vlc_http()
            return float(d.get("length") or 0.0)
        return max(0.0, self._player.get_length() / 1000)

    def is_playing(self) -> bool:
        if self._mode == "vlc_gui":
            if not self._proc or self._proc.poll() is not None:
                return False
            d = self._vlc_http()
            if d:
                return d.get("state") == "playing"
            # Grace period while VLC GUI starts up
            return (time.monotonic() - self._video_start_ts) < 3.0
        return bool(self._player.is_playing())

    def is_finished(self) -> bool:
        if self._mode == "vlc_gui":
            if self._proc is None:
                return True
            return self._proc.poll() is not None
        state = self._player.get_state()
        return state in (self._vlc.State.Ended, self._vlc.State.Error, self._vlc.State.Stopped)

    def was_closed_by_user(self) -> bool:
        """True if user manually closed the VLC video window before the video finished."""
        if self._mode != "vlc_gui" or self._stopped_explicitly:
            return False
        if self._proc is not None and self._proc.poll() is not None:
            if self._last_len > 5.0 and self._last_pos < (self._last_len - 3.0):
                return True
            if self._last_len == 0.0 and (time.monotonic() - self._video_start_ts) > 1.5:
                return True
        return False


# ─── mpv Backend ───────────────────────────────────────────────────────────────

class MpvPlayer:
    def __init__(self):
        self._proc: subprocess.Popen | None = None

    def play(self, path_or_url: str, volume: int = 80):
        self.stop()
        self._proc = subprocess.Popen(
            ["mpv", "--no-terminal", f"--volume={volume}", path_or_url],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

    def pause(self):
        logger.warning("[MediaEngine] mpv backend: pause not supported in subprocess mode.")

    def set_pause(self, do_pause: bool):
        pass

    def stop(self):
        if self._proc and self._proc.poll() is None:
            self._proc.terminate()
            try: self._proc.wait(timeout=3)
            except Exception: self._proc.kill()
        self._proc = None

    def set_volume(self, vol: int):
        logger.warning("[MediaEngine] mpv backend: volume control during playback not supported.")

    def get_volume(self) -> int: return -1
    def seek(self, seconds: float): pass
    def get_position(self) -> float: return 0.0
    def get_length(self) -> float: return 0.0

    def is_playing(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def is_finished(self) -> bool:
        return self._proc is None or self._proc.poll() is not None


# ─── ffplay Backend ─────────────────────────────────────────────────────────────

class FFplayPlayer:
    def __init__(self):
        self._proc: subprocess.Popen | None = None
        self._volume = 80

    def play(self, path_or_url: str, volume: int = 80):
        self.stop()
        self._volume = volume
        video_exts = {".mp4", ".webm", ".ogv", ".mov", ".m4v", ".mkv", ".avi"}
        ext = os.path.splitext(path_or_url.split("?")[0])[1].lower()
        cmd = ["ffplay", "-autoexit", "-volume", str(volume)]
        if ext not in video_exts:
            cmd.append("-nodisp")
        cmd.append(path_or_url)
        self._proc = subprocess.Popen(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

    def pause(self):
        logger.warning("[MediaEngine] ffplay backend: pause not supported.")

    def set_pause(self, do_pause: bool):
        pass

    def stop(self):
        if self._proc and self._proc.poll() is None:
            self._proc.terminate()
            try: self._proc.wait(timeout=3)
            except Exception: self._proc.kill()
        self._proc = None

    def set_volume(self, vol: int):
        self._volume = vol
        logger.warning("[MediaEngine] ffplay backend: volume change only affects next track.")

    def get_volume(self) -> int: return self._volume
    def seek(self, seconds: float): pass
    def get_position(self) -> float: return 0.0
    def get_length(self) -> float: return 0.0

    def is_playing(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def is_finished(self) -> bool:
        return self._proc is None or self._proc.poll() is not None


# ─── System Default Backend ────────────────────────────────────────────────────
# Windows WAV  → winsound.SND_ASYNC + wave header duration tracking
# Windows other → PowerShell Start-Process -Wait in a thread
# macOS         → afplay (blocking in a thread)
# Linux         → ffplay -nodisp -autoexit, fallback to aplay

class SystemPlayer:
    def __init__(self):
        self._playing    = False
        self._duration   = 0.0   # estimated track duration in seconds
        self._start_time = 0.0   # monotonic time when play() was called
        self._timer: threading.Timer | None = None
        self._thread: threading.Thread | None = None
        self._stop_event = threading.Event()

    # ── Internal helpers ──────────────────────────────────────────────────────

    def _wav_duration(self, path: str) -> float:
        """Return duration of a WAV file in seconds, or 0 on failure."""
        try:
            import wave
            with wave.open(path, "rb") as wf:
                return wf.getnframes() / wf.getframerate()
        except Exception:
            return 0.0

    def _mark_finished(self):
        self._playing = False

    def _play_in_thread(self, target, args=()):
        """Run a blocking play call in a daemon thread."""
        self._stop_event.clear()
        self._thread = threading.Thread(target=target, args=args, daemon=True, name="HecosPlay")
        self._thread.start()

    # ── Platform play implementations ─────────────────────────────────────────

    def _win_wav(self, path: str):
        """Windows WAV: async winsound + duration-based finish detection."""
        try:
            import winsound
            dur = self._wav_duration(path)
            self._duration   = dur
            self._start_time = time.monotonic()
            self._playing    = True
            winsound.PlaySound(path, winsound.SND_FILENAME | winsound.SND_ASYNC)
            if dur > 0:
                # Block this thread for the audio duration (respects stop_event)
                self._stop_event.wait(timeout=dur)
            else:
                # Unknown duration — poll until stop requested
                while not self._stop_event.is_set():
                    time.sleep(0.5)
        except Exception as e:
            logger.error(f"[MediaEngine] winsound error: {e}")
        finally:
            self._playing = False

    def _win_other(self, path: str):
        """Windows non-WAV: PowerShell Start-Process -Wait."""
        try:
            escaped = path.replace("'", "''")
            ps_cmd = (
                f"$p = Start-Process -FilePath '{escaped}' -PassThru; "
                f"$p.WaitForExit()"
            )
            proc = subprocess.Popen(
                ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_cmd],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            while not self._stop_event.is_set():
                try:
                    proc.wait(timeout=1)
                    break
                except subprocess.TimeoutExpired:
                    continue
            if proc.poll() is None:
                proc.terminate()
        except Exception as e:
            logger.error(f"[MediaEngine] PowerShell play error: {e}")
        finally:
            self._playing = False

    def _linux_play(self, path: str):
        """Linux: ffplay or aplay (blocking subprocess)."""
        cmds = [
            ["ffplay", "-nodisp", "-autoexit", path],
            ["aplay", path],
        ]
        proc = None
        for cmd in cmds:
            try:
                proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                break
            except FileNotFoundError:
                continue
        if proc is None:
            logger.error("[MediaEngine] No audio player found (install ffplay or aplay).")
            self._playing = False
            return
        try:
            while not self._stop_event.is_set():
                try:
                    proc.wait(timeout=1)
                    break
                except subprocess.TimeoutExpired:
                    continue
            if proc.poll() is None:
                proc.terminate()
        finally:
            self._playing = False

    def _mac_play(self, path: str):
        """macOS: afplay (blocking subprocess)."""
        try:
            proc = subprocess.Popen(
                ["afplay", path], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
            )
            while not self._stop_event.is_set():
                try:
                    proc.wait(timeout=1)
                    break
                except subprocess.TimeoutExpired:
                    continue
            if proc.poll() is None:
                proc.terminate()
        except Exception as e:
            logger.error(f"[MediaEngine] afplay error: {e}")
        finally:
            self._playing = False

    # ── Public API ────────────────────────────────────────────────────────────

    def play(self, path_or_url: str):
        self.stop()
        _ext = os.path.splitext(path_or_url)[1].lower()
        if sys.platform == "win32":
            if _ext == ".wav":
                self._play_in_thread(self._win_wav, (path_or_url,))
            else:
                self._playing = True
                self._play_in_thread(self._win_other, (path_or_url,))
        elif sys.platform == "darwin":
            self._playing = True
            self._play_in_thread(self._mac_play, (path_or_url,))
        else:
            self._playing = True
            self._play_in_thread(self._linux_play, (path_or_url,))

    def pause(self):
        # winsound/afplay/ffplay don't support mid-track pause
        logger.warning("[MediaEngine] System backend: pause not supported. Use stop/play.")

    def set_pause(self, do_pause: bool):
        pass

    def stop(self):
        self._stop_event.set()
        if sys.platform == "win32":
            try:
                import winsound
                winsound.PlaySound(None, winsound.SND_PURGE | winsound.SND_ASYNC)
            except Exception:
                pass
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=2)
        self._thread  = None
        self._playing = False
        self._stop_event.clear()

    def set_volume(self, vol: int):
        pass  # not supported in system backend

    def get_volume(self) -> int:
        return -1

    def seek(self, seconds: float):
        pass

    def get_position(self) -> float:
        if self._playing and self._start_time > 0:
            return time.monotonic() - self._start_time
        return 0.0

    def get_length(self) -> float:
        return self._duration

    def is_playing(self) -> bool:
        return self._playing

    def is_finished(self) -> bool:
        if self._thread is None:
            return True
        return not self._thread.is_alive()


# ─── Engine Factory ────────────────────────────────────────────────────────────

def create_engine():
    """Returns the best available playback backend."""
    if BACKEND == "vlc":
        try:
            return VLCPlayer()
        except Exception as e:
            logger.warning(f"[MediaEngine] VLC init failed ({e}), falling back to mpv.")
    if BACKEND in ("mpv", "vlc", "ffplay"):
        try:
            if BACKEND == "ffplay": return FFplayPlayer()
            return MpvPlayer()
        except Exception as e:
            logger.warning(f"[MediaEngine] {BACKEND} init failed ({e}), falling back to system.")
    return SystemPlayer()
