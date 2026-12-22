"""
hotkey_listener.py
Global OS hotkey listener and lightweight clipboard watcher for Hecos Document Reader.
Uses native Win32 RegisterHotKey and GetClipboardSequenceNumber on Windows (zero per-key hook overhead).
Supports 1-key Play/Stop toggle so pressing the same hotkey while speaking stops voice immediately.
"""

import sys
import time
import threading
from typing import Callable, Dict, Optional, Tuple

IS_WINDOWS = sys.platform == "win32"

if IS_WINDOWS:
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32

    # Clipboard constants & signatures (64-bit safe)
    CF_UNICODETEXT = 13
    GMEM_MOVEABLE = 0x0002

    user32.OpenClipboard.argtypes = [wintypes.HWND]
    user32.OpenClipboard.restype = wintypes.BOOL
    user32.CloseClipboard.argtypes = []
    user32.CloseClipboard.restype = wintypes.BOOL
    user32.EmptyClipboard.argtypes = []
    user32.EmptyClipboard.restype = wintypes.BOOL
    user32.IsClipboardFormatAvailable.argtypes = [wintypes.UINT]
    user32.IsClipboardFormatAvailable.restype = wintypes.BOOL
    user32.GetClipboardData.argtypes = [wintypes.UINT]
    user32.GetClipboardData.restype = wintypes.HANDLE
    user32.SetClipboardData.argtypes = [wintypes.UINT, wintypes.HANDLE]
    user32.SetClipboardData.restype = wintypes.HANDLE
    user32.GetClipboardSequenceNumber.argtypes = []
    user32.GetClipboardSequenceNumber.restype = wintypes.DWORD

    kernel32.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
    kernel32.GlobalAlloc.restype = wintypes.HGLOBAL
    kernel32.GlobalLock.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalLock.restype = ctypes.c_void_p
    kernel32.GlobalUnlock.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalUnlock.restype = wintypes.BOOL
    kernel32.GlobalFree.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalFree.restype = wintypes.HGLOBAL
    kernel32.GetCurrentThreadId.argtypes = []
    kernel32.GetCurrentThreadId.restype = wintypes.DWORD

    # Hotkey & message pump signatures
    MOD_ALT = 0x0001
    MOD_CONTROL = 0x0002
    MOD_SHIFT = 0x0004
    MOD_WIN = 0x0008
    MOD_NOREPEAT = 0x4000

    WM_HOTKEY = 0x0312
    WM_QUIT = 0x0012
    WM_RELOAD_HOTKEYS = 0x0400 + 42

    user32.RegisterHotKey.argtypes = [wintypes.HWND, ctypes.c_int, wintypes.UINT, wintypes.UINT]
    user32.RegisterHotKey.restype = wintypes.BOOL
    user32.UnregisterHotKey.argtypes = [wintypes.HWND, ctypes.c_int]
    user32.UnregisterHotKey.restype = wintypes.BOOL
    user32.GetMessageW.argtypes = [ctypes.POINTER(wintypes.MSG), wintypes.HWND, wintypes.UINT, wintypes.UINT]
    user32.GetMessageW.restype = wintypes.BOOL
    user32.PostThreadMessageW.argtypes = [wintypes.DWORD, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
    user32.PostThreadMessageW.restype = wintypes.BOOL
    user32.GetAsyncKeyState.argtypes = [ctypes.c_int]
    user32.GetAsyncKeyState.restype = ctypes.c_short
    user32.MapVirtualKeyW.argtypes = [wintypes.UINT, wintypes.UINT]
    user32.MapVirtualKeyW.restype = wintypes.UINT
    user32.GetForegroundWindow.argtypes = []
    user32.GetForegroundWindow.restype = wintypes.HWND
    user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    user32.GetWindowTextW.restype = ctypes.c_int

    INPUT_KEYBOARD = 1
    KEYEVENTF_EXTENDEDKEY = 0x0001
    KEYEVENTF_KEYUP = 0x0002

    ULONG_PTR = ctypes.c_uint64 if ctypes.sizeof(ctypes.c_void_p) == 8 else ctypes.c_uint32

    class _MOUSEINPUT(ctypes.Structure):
        _fields_ = [
            ("dx", wintypes.LONG),
            ("dy", wintypes.LONG),
            ("mouseData", wintypes.DWORD),
            ("dwFlags", wintypes.DWORD),
            ("time", wintypes.DWORD),
            ("dwExtraInfo", ULONG_PTR),
        ]

    class _KEYBDINPUT(ctypes.Structure):
        _fields_ = [
            ("wVk", wintypes.WORD),
            ("wScan", wintypes.WORD),
            ("dwFlags", wintypes.DWORD),
            ("time", wintypes.DWORD),
            ("dwExtraInfo", ULONG_PTR),
        ]

    class _HARDWAREINPUT(ctypes.Structure):
        _fields_ = [
            ("uMsg", wintypes.DWORD),
            ("wParamL", wintypes.WORD),
            ("wParamH", wintypes.WORD),
        ]

    class _INPUT_UNION(ctypes.Union):
        _fields_ = [
            ("mi", _MOUSEINPUT),
            ("ki", _KEYBDINPUT),
            ("hi", _HARDWAREINPUT),
        ]

    class _INPUT(ctypes.Structure):
        _fields_ = [
            ("type", wintypes.DWORD),
            ("u", _INPUT_UNION),
        ]

    user32.SendInput.argtypes = [wintypes.UINT, ctypes.POINTER(_INPUT), ctypes.c_int]
    user32.SendInput.restype = wintypes.UINT

    VK_SHIFT = 0x10
    VK_CONTROL = 0x11
    VK_MENU = 0x12
    VK_SPACE = 0x20
    VK_INSERT = 0x2D
    VK_LSHIFT = 0xA0
    VK_RSHIFT = 0xA1
    VK_LCONTROL = 0xA2
    VK_RCONTROL = 0xA3
    VK_LMENU = 0xA4
    VK_RMENU = 0xA5
    VK_LWIN = 0x5B
    VK_RWIN = 0x5C

    _EXTENDED_VKS = frozenset({VK_RCONTROL, VK_RMENU, VK_LWIN, VK_RWIN, VK_INSERT})

    def _get_foreground_window_title() -> str:
        try:
            hwnd = user32.GetForegroundWindow()
            if not hwnd:
                return ""
            buf = ctypes.create_unicode_buffer(256)
            user32.GetWindowTextW(hwnd, buf, 256)
            return buf.value.strip()
        except Exception:
            return ""

    def _send_vk_events(events) -> int:
        """Send a list of (vk, is_keyup) tuples via Win32 SendInput."""
        arr_type = _INPUT * len(events)
        arr = arr_type()
        for i, (vk, is_up) in enumerate(events):
            flags = 0
            if vk in _EXTENDED_VKS:
                flags |= KEYEVENTF_EXTENDEDKEY
            if is_up:
                flags |= KEYEVENTF_KEYUP
            arr[i].type = INPUT_KEYBOARD
            arr[i].u.ki.wVk = vk
            arr[i].u.ki.wScan = user32.MapVirtualKeyW(vk, 0)
            arr[i].u.ki.dwFlags = flags
            arr[i].u.ki.time = 0
            arr[i].u.ki.dwExtraInfo = 0
        return int(user32.SendInput(len(events), arr, ctypes.sizeof(_INPUT)))


_VK_SPECIAL_MAP: Dict[str, int] = {
    "space": 0x20,
    "spacebar": 0x20,
    "tab": 0x09,
    "enter": 0x0D,
    "return": 0x0D,
    "esc": 0x1B,
    "escape": 0x1B,
    "backspace": 0x08,
    "delete": 0x2E,
    "del": 0x2E,
    "insert": 0x2D,
    "ins": 0x2D,
    "home": 0x24,
    "end": 0x23,
    "pageup": 0x21,
    "pgup": 0x21,
    "pagedown": 0x22,
    "pgdn": 0x22,
    "up": 0x26,
    "down": 0x28,
    "left": 0x25,
    "right": 0x27,
    "plus": 0xBB,
    "minus": 0xBD,
    "period": 0xBE,
    "comma": 0xBC,
    "slash": 0xBF,
    "backslash": 0xDC,
}
for _fn_i in range(1, 25):
    _VK_SPECIAL_MAP[f"f{_fn_i}"] = 0x70 + (_fn_i - 1)


def parse_hotkey_combo(combo: str) -> Optional[Tuple[int, int]]:
    """
    Parses a hotkey string such as 'ctrl+alt+space' or 'ctrl+alt+r' or 'f9'
    into (win32_modifiers, virtual_key_code). Returns None if invalid.
    """
    if not combo or not isinstance(combo, str):
        return None
    parts = [p.strip().lower() for p in combo.replace("-", "+").split("+") if p.strip()]
    if not parts:
        return None

    mods = 0x4000  # MOD_NOREPEAT
    vk = 0

    for part in parts:
        if part in ("ctrl", "control", "ctl"):
            mods |= 0x0002
        elif part in ("alt", "menu", "opt", "option"):
            mods |= 0x0001
        elif part == "shift":
            mods |= 0x0004
        elif part in ("win", "meta", "super", "cmd"):
            mods |= 0x0008
        elif part in _VK_SPECIAL_MAP:
            vk = _VK_SPECIAL_MAP[part]
        elif len(part) == 1 and ("a" <= part <= "z" or "0" <= part <= "9"):
            vk = ord(part.upper())
        else:
            return None

    if vk == 0:
        return None
    return (mods, vk)


def get_clipboard_text() -> str:
    """Reads Unicode text from the OS clipboard safely (works without browser focus)."""
    if IS_WINDOWS:
        for _ in range(5):
            if user32.OpenClipboard(None):
                try:
                    if not user32.IsClipboardFormatAvailable(CF_UNICODETEXT):
                        return ""
                    handle = user32.GetClipboardData(CF_UNICODETEXT)
                    if not handle:
                        return ""
                    ptr = kernel32.GlobalLock(handle)
                    if not ptr:
                        return ""
                    try:
                        return ctypes.wstring_at(ptr) or ""
                    finally:
                        kernel32.GlobalUnlock(handle)
                finally:
                    user32.CloseClipboard()
            time.sleep(0.015)

    try:
        import pyperclip
        return pyperclip.paste() or ""
    except Exception:
        return ""


def set_clipboard_text(text: str) -> bool:
    """Writes Unicode text back to the OS clipboard safely."""
    if text is None:
        return False
    if IS_WINDOWS:
        encoded = (text + "\x00").encode("utf-16-le")
        for _ in range(5):
            if user32.OpenClipboard(None):
                try:
                    user32.EmptyClipboard()
                    h_mem = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(encoded))
                    if not h_mem:
                        return False
                    ptr = kernel32.GlobalLock(h_mem)
                    if not ptr:
                        kernel32.GlobalFree(h_mem)
                        return False
                    ctypes.memmove(ptr, encoded, len(encoded))
                    kernel32.GlobalUnlock(h_mem)
                    if not user32.SetClipboardData(CF_UNICODETEXT, h_mem):
                        kernel32.GlobalFree(h_mem)
                        return False
                    return True
                finally:
                    user32.CloseClipboard()
            time.sleep(0.015)

    try:
        import pyperclip
        pyperclip.copy(text)
        return True
    except Exception:
        return False


def get_clipboard_seq() -> int:
    """Returns the Win32 clipboard sequence counter (O(1) kernel read)."""
    if IS_WINDOWS:
        try:
            return int(user32.GetClipboardSequenceNumber())
        except Exception:
            return 0
    return 0


class DocReaderHotkeyService:
    """
    Singleton service managing:
      1. Global OS hotkeys (1-key Read Selection / Stop toggle + dedicated Stop key + secondary alias)
      2. Optional zero-overhead Clipboard Watch mode
    """

    HOTKEY_ID_READ = 101
    HOTKEY_ID_STOP = 102
    HOTKEY_ID_READ_ALT = 103

    def __init__(self, logger=None):
        self._log = logger
        self._lock = threading.Lock()
        self._enabled = False
        self._read_combo = "ctrl+alt+space"
        self._stop_combo = "ctrl+alt+s"
        self._restore_clipboard = True
        self._clipboard_watch = False

        self._on_speak: Optional[Callable[[str, str], None]] = None
        self._on_stop: Optional[Callable[[str], None]] = None
        self._is_speaking_fn: Optional[Callable[[], bool]] = None

        self._thread: Optional[threading.Thread] = None
        self._thread_id: int = 0
        self._watch_thread: Optional[threading.Thread] = None
        self._stop_event = threading.Event()

        self._registered_read = False
        self._registered_stop = False
        self._read_vk = 0x20
        self._last_error = ""

        self._suppress_watch_until = 0.0
        self._last_watched_seq = get_clipboard_seq()
        self._last_watched_text = ""
        self._capture_busy = False

    def _info(self, msg: str):
        if self._log:
            try:
                self._log.info(msg)
                return
            except Exception:
                pass
        print(msg)

    def _debug(self, msg: str):
        if self._log:
            try:
                self._log.debug(msg)
            except Exception:
                pass

    def configure(
        self,
        enabled: bool = True,
        read_combo: str = "ctrl+alt+space",
        stop_combo: str = "ctrl+alt+s",
        clipboard_watch: Optional[bool] = None,
        restore_clipboard: bool = True,
        on_speak: Optional[Callable[[str, str], None]] = None,
        on_stop: Optional[Callable[[str], None]] = None,
        is_speaking_fn: Optional[Callable[[], bool]] = None,
    ):
        with self._lock:
            self._enabled = bool(enabled)
            self._read_combo = (read_combo or "ctrl+alt+space").strip().lower()
            self._stop_combo = (stop_combo or "ctrl+alt+s").strip().lower()
            self._restore_clipboard = bool(restore_clipboard)
            if clipboard_watch is not None:
                if clipboard_watch and not self._clipboard_watch:
                    self._last_watched_seq = get_clipboard_seq()
                self._clipboard_watch = bool(clipboard_watch)
            if on_speak is not None:
                self._on_speak = on_speak
            if on_stop is not None:
                self._on_stop = on_stop
            if is_speaking_fn is not None:
                self._is_speaking_fn = is_speaking_fn

        if not IS_WINDOWS:
            self._last_error = "Global hotkeys require Windows interactive desktop."
            return

        self._ensure_threads_running()
        if self._thread_id:
            try:
                user32.PostThreadMessageW(self._thread_id, WM_RELOAD_HOTKEYS, 0, 0)
            except Exception:
                pass

    def set_clipboard_watch(self, enabled: bool):
        with self._lock:
            if enabled and not self._clipboard_watch:
                self._last_watched_seq = get_clipboard_seq()
                self._last_watched_text = get_clipboard_text().strip()
            self._clipboard_watch = bool(enabled)
        if IS_WINDOWS:
            self._ensure_threads_running()

    def get_status(self) -> dict:
        with self._lock:
            return {
                "supported": IS_WINDOWS,
                "enabled": self._enabled,
                "read_combo": self._read_combo,
                "stop_combo": self._stop_combo,
                "registered_read": self._registered_read,
                "registered_stop": self._registered_stop,
                "clipboard_watch": self._clipboard_watch,
                "last_error": self._last_error,
            }

    def _ensure_threads_running(self):
        if self._thread is None or not self._thread.is_alive():
            self._thread = threading.Thread(
                target=self._win32_message_loop,
                name="docreader-hotkey-loop",
                daemon=True,
            )
            self._thread.start()

        if self._watch_thread is None or not self._watch_thread.is_alive():
            self._watch_thread = threading.Thread(
                target=self._clipboard_watch_loop,
                name="docreader-clipboard-watch",
                daemon=True,
            )
            self._watch_thread.start()

    def _apply_registrations_on_loop_thread(self):
        """Must run on self._thread because Win32 hotkeys are thread-affine."""
        user32.UnregisterHotKey(None, self.HOTKEY_ID_READ)
        user32.UnregisterHotKey(None, self.HOTKEY_ID_STOP)
        user32.UnregisterHotKey(None, self.HOTKEY_ID_READ_ALT)
        self._registered_read = False
        self._registered_stop = False
        self._read_vk = 0x20
        self._last_error = ""

        with self._lock:
            enabled = self._enabled
            read_combo = self._read_combo
            stop_combo = self._stop_combo

        if not enabled:
            return

        parsed_read = parse_hotkey_combo(read_combo)
        if parsed_read:
            mods, vk = parsed_read
            self._read_vk = vk
            if user32.RegisterHotKey(None, self.HOTKEY_ID_READ, mods, vk):
                self._registered_read = True
            else:
                self._last_error = f"Could not register '{read_combo}' (may be in use by another app)."
        else:
            self._last_error = f"Invalid hotkey syntax: '{read_combo}'."

        # Also register secondary convenience alias (ctrl+alt+space <-> ctrl+alt+r) if free
        secondary = "ctrl+alt+r" if read_combo == "ctrl+alt+space" else ("ctrl+alt+space" if read_combo == "ctrl+alt+r" else "")
        if secondary and secondary != stop_combo:
            parsed_sec = parse_hotkey_combo(secondary)
            if parsed_sec:
                user32.RegisterHotKey(None, self.HOTKEY_ID_READ_ALT, parsed_sec[0], parsed_sec[1])

        parsed_stop = parse_hotkey_combo(stop_combo)
        if parsed_stop and stop_combo != read_combo:
            mods_s, vk_s = parsed_stop
            if user32.RegisterHotKey(None, self.HOTKEY_ID_STOP, mods_s, vk_s):
                self._registered_stop = True

        self._info(
            f"[DocReader] Global hotkeys active: read='{read_combo}' ({self._registered_read}), "
            f"stop='{stop_combo}' ({self._registered_stop})"
        )

    def _win32_message_loop(self):
        self._thread_id = int(kernel32.GetCurrentThreadId())
        self._apply_registrations_on_loop_thread()

        msg = wintypes.MSG()
        while not self._stop_event.is_set():
            ret = user32.GetMessageW(ctypes.byref(msg), None, 0, 0)
            if ret == 0 or ret == -1:
                break
            if msg.message == WM_RELOAD_HOTKEYS:
                self._apply_registrations_on_loop_thread()
            elif msg.message == WM_HOTKEY:
                hk_id = int(msg.wParam)
                if hk_id in (self.HOTKEY_ID_READ, self.HOTKEY_ID_READ_ALT):
                    # Toggle behavior: if currently speaking, stop immediately!
                    speaking_now = False
                    if self._is_speaking_fn:
                        try:
                            speaking_now = bool(self._is_speaking_fn())
                        except Exception:
                            speaking_now = False
                    if speaking_now:
                        self._info("[DocReader] Hotkey pressed while speaking -> stopping playback (toggle).")
                        if self._on_stop:
                            try:
                                self._on_stop("hotkey_toggle")
                            except Exception:
                                pass
                    elif not self._capture_busy:
                        threading.Thread(
                            target=self._capture_selection_and_speak,
                            name="docreader-capture-sel",
                            daemon=True,
                        ).start()
                elif hk_id == self.HOTKEY_ID_STOP:
                    self._info("[DocReader] Dedicated Stop hotkey pressed.")
                    cb = self._on_stop
                    if cb:
                        try:
                            cb("hotkey")
                        except Exception as exc:
                            self._debug(f"[DocReader] on_stop error: {exc}")

        user32.UnregisterHotKey(None, self.HOTKEY_ID_READ)
        user32.UnregisterHotKey(None, self.HOTKEY_ID_STOP)
        user32.UnregisterHotKey(None, self.HOTKEY_ID_READ_ALT)
        self._registered_read = False
        self._registered_stop = False

    def _wait_for_chord_release(self, timeout_sec: float = 0.65) -> int:
        """
        Wait until user releases the hotkey chord (Ctrl, Alt, Shift, Win, and the trigger key)
        so browsers like Chrome/Edge/Facebook process synthetic Ctrl+C reliably.
        Returns elapsed wait time in ms.
        """
        t0 = time.monotonic()
        deadline = t0 + timeout_sec
        trigger_vk = self._read_vk or VK_SPACE
        watched_vks = (
            VK_CONTROL, VK_LCONTROL, VK_RCONTROL,
            VK_MENU, VK_LMENU, VK_RMENU,
            VK_SHIFT, VK_LSHIFT, VK_RSHIFT,
            VK_LWIN, VK_RWIN,
            trigger_vk, VK_SPACE, ord("R"),
        )
        while time.monotonic() < deadline:
            if not any(bool(user32.GetAsyncKeyState(vk) & 0x8000) for vk in watched_vks):
                break
            time.sleep(0.015)
        return int((time.monotonic() - t0) * 1000)

    def _release_lingering_modifiers(self):
        """Force-release any still-held modifiers via SendInput (with EXTENDEDKEY where needed)."""
        ups = []
        for vk in (VK_LMENU, VK_RMENU, VK_MENU, VK_LSHIFT, VK_RSHIFT, VK_SHIFT, VK_LWIN, VK_RWIN, VK_RCONTROL, VK_LCONTROL, VK_CONTROL):
            if user32.GetAsyncKeyState(vk) & 0x8000:
                ups.append((vk, True))
        if ups:
            _send_vk_events(ups)
            time.sleep(0.025)

    def _send_copy_shortcut(self, use_insert: bool = False):
        """Send a clean Ctrl+C (or Ctrl+Insert fallback) via Win32 SendInput."""
        self._release_lingering_modifiers()
        key_vk = VK_INSERT if use_insert else ord("C")
        _send_vk_events([(VK_LCONTROL, False), (key_vk, False)])
        time.sleep(0.03)
        _send_vk_events([(key_vk, True), (VK_LCONTROL, True)])

    def _capture_selection_and_speak(self):
        self._capture_busy = True
        self._suppress_watch_until = time.monotonic() + 1.5
        try:
            win_title = _get_foreground_window_title() if IS_WINDOWS else ""
            wait_ms = self._wait_for_chord_release(0.65)
            time.sleep(0.03)

            seq_before = get_clipboard_seq()
            old_text = get_clipboard_text()

            copied = False
            attempt_used = 0

            # Attempt 1: Clean SendInput Ctrl+C
            self._send_copy_shortcut(use_insert=False)
            deadline = time.monotonic() + 0.45
            while time.monotonic() < deadline:
                if get_clipboard_seq() != seq_before:
                    copied = True
                    attempt_used = 1
                    break
                time.sleep(0.015)

            # Attempt 2: Retry with Ctrl+Insert (works in browsers/Electron/terminals if Ctrl+C was eaten)
            if not copied:
                time.sleep(0.06)
                self._send_copy_shortcut(use_insert=True)
                deadline2 = time.monotonic() + 0.35
                while time.monotonic() < deadline2:
                    if get_clipboard_seq() != seq_before:
                        copied = True
                        attempt_used = 2
                        break
                    time.sleep(0.015)

            time.sleep(0.025)
            seq_after = get_clipboard_seq()
            new_text = get_clipboard_text() if copied else ""

            if copied and new_text.strip():
                target_text = new_text.strip()
                source = "hotkey"
                if self._restore_clipboard and old_text != new_text:
                    set_clipboard_text(old_text)
                    self._last_watched_seq = get_clipboard_seq()
                self._info(
                    f"[DocReader] Hotkey captured {len(target_text)} chars from selection "
                    f"(app='{win_title[:60]}', wait={wait_ms}ms, attempt={attempt_used}, seq={seq_before}->{seq_after})."
                )
            elif old_text.strip():
                target_text = old_text.strip()
                source = "hotkey_clipboard"
                self._info(
                    f"[DocReader] Hotkey copy produced no new selection (app='{win_title[:60]}', wait={wait_ms}ms, seq={seq_before}->{seq_after}) "
                    f"— falling back to existing clipboard ({len(target_text)} chars)."
                )
            else:
                self._info(
                    f"[DocReader] Hotkey pressed (app='{win_title[:60]}', wait={wait_ms}ms), "
                    f"but no selected text or clipboard text found."
                )
                return

            self._last_watched_seq = get_clipboard_seq()
            self._suppress_watch_until = time.monotonic() + 0.5

            cb = self._on_speak
            if cb:
                try:
                    cb(target_text, source, win_title)
                except TypeError:
                    cb(target_text, source)
        except Exception as exc:
            self._info(f"[DocReader] Selection capture error: {exc}")
        finally:
            self._capture_busy = False

    def _clipboard_watch_loop(self):
        while not self._stop_event.is_set():
            time.sleep(0.35)
            with self._lock:
                watching = self._clipboard_watch
            if not watching:
                continue
            if time.monotonic() < self._suppress_watch_until or self._capture_busy:
                self._last_watched_seq = get_clipboard_seq()
                continue

            cur_seq = get_clipboard_seq()
            if cur_seq == self._last_watched_seq:
                continue
            self._last_watched_seq = cur_seq

            txt = get_clipboard_text().strip()
            if len(txt) < 2 or txt == self._last_watched_text:
                continue
            self._last_watched_text = txt

            cb = self._on_speak
            if cb:
                try:
                    cb(txt, "clipboard_watch")
                except Exception as exc:
                    self._debug(f"[DocReader] Clipboard watch callback error: {exc}")


def get_hotkey_service(logger=None) -> DocReaderHotkeyService:
    if not hasattr(sys, "_hecos_docreader_hotkey_svc"):
        setattr(sys, "_hecos_docreader_hotkey_svc", DocReaderHotkeyService(logger))
    svc = getattr(sys, "_hecos_docreader_hotkey_svc")
    if logger and svc._log is None:
        svc._log = logger
    return svc
