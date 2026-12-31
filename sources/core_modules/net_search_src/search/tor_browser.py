"""
search/tor_browser.py
Tor Browser desktop executable detection, resolution, and launch subsystem.
"""
from __future__ import annotations

import os
import logging
import subprocess
from typing import Optional, Tuple

logger = logging.getLogger("browser.search.tor_browser")


def detect_tor_browser_path() -> Optional[str]:
    """Auto-detects the Tor Browser firefox.exe executable across standard OS paths."""
    user_home = os.path.expanduser("~")
    candidates = [
        os.path.join(user_home, "Desktop", "Tor Browser", "Browser", "firefox.exe"),
        os.path.join(user_home, "OneDrive", "Desktop", "Tor Browser", "Browser", "firefox.exe"),
        os.path.join(os.environ.get("LOCALAPPDATA", ""), "Tor Browser", "Browser", "firefox.exe"),
        r"C:\Program Files\Tor Browser\Browser\firefox.exe",
        r"C:\Program Files (x86)\Tor Browser\Browser\firefox.exe",
        r"D:\Tor Browser\Browser\firefox.exe",
        # Common Linux / macOS fallback paths
        os.path.expanduser("~/.local/share/torbrowser/tbb/x86_64/tor-browser/Browser/firefox"),
        "/Applications/Tor Browser.app/Contents/MacOS/firefox",
    ]
    for p in candidates:
        if p and os.path.isfile(p):
            return p
    return None


def get_tor_browser_path() -> str:
    """Returns configured Tor Browser path or auto-detects it from standard paths."""
    try:
        try:
            from hecos.modules.net_search.search.config import get_search_config
        except (ImportError, ValueError):
            from .config import get_search_config
        cfg = get_search_config().get("tor", {})
        configured = cfg.get("tor_browser_path", "").strip()
        if configured and os.path.isfile(configured):
            return configured
    except Exception as e:
        logger.debug(f"Could not read tor config for browser path: {e}")

    detected = detect_tor_browser_path()
    return detected or ""


def _is_tor_browser_running(tor_exe_path: str) -> bool:
    """Checks whether the main Tor Browser process is already running."""
    norm_target = os.path.normcase(os.path.abspath(tor_exe_path))
    try:
        import psutil
        for proc in psutil.process_iter(["name", "exe", "cmdline"]):
            try:
                exe = proc.info.get("exe") or ""
                if not exe:
                    continue
                if os.path.normcase(os.path.abspath(exe)) != norm_target:
                    continue
                cmdline = " ".join(proc.info.get("cmdline") or [])
                if "-contentproc" in cmdline:
                    continue
                return True
            except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
                continue
    except Exception as e:
        logger.debug(f"Could not check running Tor Browser processes: {e}")
    return False


def launch_tor_browser(url: str) -> Tuple[bool, str, str]:
    """
    Launches external desktop Tor Browser with the specified URL.
    If Tor Browser is already running, passes the URL via --new-tab (with the
    correct Browser working directory and profile) so Firefox opens it in the
    existing instance instead of throwing an "already running" error.
    Returns: (success: bool, message: str, resolved_path: str)
    """
    path = get_tor_browser_path()
    if not path:
        return False, "Tor Browser executable not found. Please install Tor Browser or specify the executable path.", ""

    browser_dir = os.path.dirname(os.path.abspath(path))
    profile_dir = os.path.join(browser_dir, "TorBrowser", "Data", "Browser", "profile.default")
    already_running = _is_tor_browser_running(path)

    args = [path]
    if os.path.isdir(profile_dir):
        args.extend(["--profile", profile_dir])

    if already_running:
        args.extend(["--new-tab", url])
    else:
        args.append(url)

    try:
        subprocess.Popen(args, cwd=browser_dir, shell=False)
        if already_running:
            return True, f"Tor Browser is already running — opened link in a new tab: {url}", path
        return True, f"Launched Tor Browser successfully: {path}", path
    except Exception as e:
        logger.error(f"Failed to launch Tor Browser: {e}")
        return False, f"Failed to launch Tor Browser: {e}", path

