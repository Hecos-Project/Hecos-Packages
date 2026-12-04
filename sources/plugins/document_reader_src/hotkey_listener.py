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
    user32.keybd_event.argtypes = [wintypes.BYTE, wintypes.BYTE, wintypes.DWORD, ctypes.c_ulonglong]
    user32.keybd_event.restype = None

    KEYEVENTF_KEYUP = 0x0002
    VK_SHIFT = 0x10
    VK_CONTROL = 0x11
    VK_MENU = 0x12
    VK_LSHIFT = 0xA0
    VK_RSHIFT = 0xA1
    VK_LCONTROL = 0xA2
    VK_RCONTROL = 0xA3
    VK_LMENU = 0xA4
    VK_RMENU = 0xA5
    VK_LWIN = 0x5B
    VK_RWIN = 0x5C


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

    def _send_clean_ctrl_c(self):
        """
        Waits briefly for Alt/Shift/Win release so the target app sees a pure Ctrl+C,
        masks Alt menu activation with Ctrl, and synthesizes Ctrl+C with hardware scan codes.
        """
        deadline = time.monotonic() + 0.45
        while time.monotonic() < deadline:
            alt_down = bool(user32.GetAsyncKeyState(VK_MENU) & 0x8000)
            shift_down = bool(user32.GetAsyncKeyState(VK_SHIFT) & 0x8000)
            win_down = bool((user32.GetAsyncKeyState(VK_LWIN) | user32.GetAsyncKeyState(VK_RWIN)) & 0x8000)
            if not alt_down and not shift_down and not win_down:
                break
            time.sleep(0.015)

        sc_ctrl = user32.MapVirtualKeyW(VK_CONTROL, 0)
        sc_c = user32.MapVirtualKeyW(ord("C"), 0)

        # Press Ctrl BEFORE releasing any lingering Alt so Windows never activates the app's menu bar
        user32.keybd_event(VK_CONTROL, sc_ctrl, 0, 0)
        for vk_mod in (VK_MENU, VK_LMENU, VK_RMENU, VK_SHIFT, VK_LSHIFT, VK_RSHIFT):
            if user32.GetAsyncKeyState(vk_mod) & 0x8000:
                sc_m = user32.MapVirtualKeyW(vk_mod, 0)
                user32.keybd_event(vk_mod, sc_m, KEYEVENTF_KEYUP, 0)

        time.sleep(0.02)
        user32.keybd_event(ord("C"), sc_c, 0, 0)
        time.sleep(0.025)
        user32.keybd_event(ord("C"), sc_c, KEYEVENTF_KEYUP, 0)
        user32.keybd_event(VK_CONTROL, sc_ctrl, KEYEVENTF_KEYUP, 0)

    def _capture_selection_and_speak(self):
        self._capture_busy = True
        self._suppress_watch_until = time.monotonic() + 1.2
        try:
            seq_before = get_clipboard_seq()
            old_text = get_clipboard_text()

            self._send_clean_ctrl_c()

            copied = False
            deadline = time.monotonic() + 0.35
            while time.monotonic() < deadline:
                if get_clipboard_seq() != seq_before:
                    copied = True
                    break
                time.sleep(0.015)

            time.sleep(0.02)
            new_text = get_clipboard_text() if copied else ""

            if copied and new_text.strip():
                target_text = new_text.strip()
                source = "hotkey"
                if self._restore_clipboard and old_text != new_text:
                    set_clipboard_text(old_text)
                    self._last_watched_seq = get_clipboard_seq()
            elif old_text.strip():
                target_text = old_text.strip()
                source = "hotkey_clipboard"
            else:
                return

            self._last_watched_seq = get_clipboard_seq()
            self._suppress_watch_until = time.monotonic() + 0.4

            cb = self._on_speak
            if cb:
                cb(target_text, source)
        except Exception as exc:
            self._debug(f"[DocReader] Selection capture error: {exc}")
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
