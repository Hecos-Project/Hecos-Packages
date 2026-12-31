"""
webcam_feed_pro — Hybrid AI Plugin & Command Controller (`WEBCAM_PRO`)
=====================================================================
Gives Hecos full autonomous voice/chat (LLM tool-calling) and direct slash-command
(HDCS) control over Webcam Feed Pro widgets, live camera streams, NVR recordings,
Playback mode, Optical Telemetry HUD, and multi-camera ID/name management.

Modular layout:
- main.py           : Plugin class, routing_instructions, slash metadata, dispatch & slot helpers
- tools_camera.py   : camera_power, view_control, capture_photo, manage_cameras
- tools_nvr.py      : recording_control, playback_control, recordings_library
- tools_hud.py      : hud_and_vision
- slash_handlers.py : _slash_* HDCS command adapters
"""
from __future__ import annotations

import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

try:
    from .tools_camera import WebcamCameraToolsMixin
    from .tools_nvr import WebcamNvrToolsMixin
    from .tools_hud import WebcamHudToolsMixin
    from .slash_handlers import WebcamSlashHandlersMixin
except ImportError:
    _pkg_dir = str(Path(__file__).resolve().parent)
    if _pkg_dir not in sys.path:
        sys.path.insert(0, _pkg_dir)
    from tools_camera import WebcamCameraToolsMixin
    from tools_nvr import WebcamNvrToolsMixin
    from tools_hud import WebcamHudToolsMixin
    from slash_handlers import WebcamSlashHandlersMixin

try:
    from hecos.core.logging import logger
except ImportError:
    class _DummyLog:
        def info(self, *a, **kw): pass
        def warning(self, *a, **kw): pass
        def error(self, *a, **kw): pass
        def debug(self, *a, **kw): pass
    logger = _DummyLog()


class WebcamFeedProPlugin(
    WebcamCameraToolsMixin,
    WebcamNvrToolsMixin,
    WebcamHudToolsMixin,
    WebcamSlashHandlersMixin,
):
    """AI Tools & Slash Commands controller for Webcam Feed Pro & Multi-Cam NVR."""

    tag = "WEBCAM_PRO"
    desc = (
        "Autonomous control of Webcam Feed Pro: camera power & device switching, "
        "zoom/pan/mirror/collapse, snapshot to chat, NVR MP4 recording & playback, "
        "forensic clip library, Optical Telemetry HUD, and multi-camera CAM-XX naming."
    )
    icon = "📹"
    category = "PLUGINS"

    def __init__(self) -> None:
        self.routing_instructions = (
            "WEBCAM_PRO CONTROL RULE: When the user asks to control the Webcam Feed widget, "
            "switch cameras, rename cameras (e.g. CAM-01 / Camera Ufficio), zoom, mirror, "
            "collapse video/logs, start/stop video recording or record a VLOG / video diary / video note: "
            "- To START a VLOG/recording: call `WEBCAM_PRO__recording_control(action='start', vlog=True, audio=True, title=...)` (mic audio enabled automatically). "
            "- To STOP/END/BLOCK an active recording or VLOG (e.g. 'stoppa il vlog', 'ferma la registrazione', 'blocca la registrazione', 'stop recording'): "
            "ALWAYS call `WEBCAM_PRO__recording_control(action='stop')` (exact prefix `WEBCAM_PRO__`, never misspell it). "
            "- To switch to Playback mode, find or replay VLOGs/clips by date (e.g. 'yesterday', 'today', 'YYYY-MM-DD') or topic: "
            "call `WEBCAM_PRO__playback_control` or `WEBCAM_PRO__recordings_library` with `date_filter`/`query`/`only_vlogs`. "
            "- To EXIT Playback and return the camera to LIVE mode (e.g. 'rimetti la camera in live', 'torna in live', 'modalità live', 'esci dal playback', 'back to live'): "
            "ALWAYS call `WEBCAM_PRO__playback_control(action='live')`. "
            "- To toggle HUD reticles/YOLO objects/motion/privacy shutter, switch sci-fi Optical Vision Modes (normal/tactical_red/thermal/nvg/cyber_noir), HUD reticle colors (auto/cyan/red/green/amber/white), target trails, optical telemetry, or tactical SFX: ALWAYS use `WEBCAM_PRO__hud_and_vision`. "
            "STRICT ANTI-HALLUCINATION RULE: NEVER claim you started, stopped, played a recording/VLOG, or returned the camera to live mode "
            "(or emit fake text like '[🎥 Riproduzione Vlog in corso...]', 'Ho fermato la registrazione', or 'La telecamera è tornata in modalità live') "
            "without ACTUALLY calling `WEBCAM_PRO__recording_control` or `WEBCAM_PRO__playback_control` first and receiving its tool output. "
            "SLASH COMMAND EQUIVALENTS (you may alternatively call `EXECUTOR__execute_slash_command` with these direct commands): "
            "`/vlog start <title>`, `/vlog stop`, `/vlog play <query|latest|today|yesterday>`, `/vlog list`, `/rec start`, `/rec stop`, `/playback live`. "
            "Use `WEBCAM__desktop_screenshot` only when asked to look at the computer screen."
        )
        self.slash_commands = [
            {
                "id": "cam",
                "aliases": ["/cam", "/camera"],
                "description": "Control Webcam Feed Pro camera power, devices, list & rename (e.g. /cam start, /cam rename CAM-01 Ufficio)",
                "usage": "/cam [start|stop|status|list|add|switch <name>|rename <id> <name>]",
                "example": "/cam start",
                "icon": "📹",
                "method": "_slash_cam",
                "args_schema": {"args": "str?"},
                "requires_args": False,
            },
            {
                "id": "camzoom",
                "aliases": ["/camzoom", "/zoomcam"],
                "description": "Adjust zoom, fit, mirror, framing, or video/log collapse (e.g. /camzoom 2.0, /camzoom fit)",
                "usage": "/camzoom [<zoom>|in|out|fit|mirror|fill|collapse|logs]",
                "example": "/camzoom 2.0",
                "icon": "🔍",
                "method": "_slash_camzoom",
                "args_schema": {"args": "str?"},
                "requires_args": False,
            },
            {
                "id": "camphoto",
                "aliases": ["/camphoto", "/scatta"],
                "description": "Take a snapshot from Webcam Feed Pro and attach it to Chat (add 'nosend' to keep in PIP)",
                "usage": "/camphoto [CAM-01|nosend]",
                "example": "/scatta",
                "icon": "📸",
                "method": "_slash_camphoto",
                "args_schema": {"args": "str?"},
                "requires_args": False,
            },
            {
                "id": "camrec",
                "aliases": ["/camrec", "/rec"],
                "description": "Start/stop MP4 video recording or configure mic audio & OSD (e.g. /rec start, /rec stop)",
                "usage": "/rec [start|stop|status|audio on|off|osd on|off]",
                "example": "/rec start",
                "icon": "⏺️",
                "method": "_slash_camrec",
                "args_schema": {"args": "str?"},
                "requires_args": False,
            },
            {
                "id": "camplay",
                "aliases": ["/camplay", "/playback"],
                "description": "Switch Live/Playback mode, play clips, change speed, or open recordings drawer/folder",
                "usage": "/playback [on|live|latest|next|prev|pause|play|speed <x>|clips|cards|list|folder]",
                "example": "/playback latest",
                "icon": "🎬",
                "method": "_slash_camplay",
                "args_schema": {"args": "str?"},
                "requires_args": False,
            },
            {
                "id": "camclips",
                "aliases": ["/camclips", "/clips"],
                "description": "List, inspect forensic technical info, or delete NVR video recordings",
                "usage": "/clips [list|info [filename]|delete <filename>]",
                "example": "/clips info",
                "icon": "🗂️",
                "method": "_slash_camclips",
                "args_schema": {"args": "str?"},
                "requires_args": False,
            },
            {
                "id": "camhud",
                "aliases": ["/camhud", "/hud"],
                "description": "Control Optical Telemetry HUD, sci-fi vision modes (red/thermal/nvg/noir), HUD colors, trails, SFX, YOLO objects & shutter",
                "usage": "/hud [on|off|optic <normal|red|thermal|nvg|noir>|color <auto|cyan|red|green|amber|white>|trails|telemetry|sfx|blur|reticles|objects|tripwire clear|clear|quiet|balanced|live|shutter open|close]",
                "example": "/hud optic thermal",
                "icon": "🎯",
                "method": "_slash_camhud",
                "args_schema": {"args": "str?"},
                "requires_args": False,
            },
            {
                "id": "camvlog",
                "aliases": ["/vlog", "/videolog"],
                "description": "Record or replay personal VLOGs (auto-enables mic audio, supports title & date filter like today/yesterday)",
                "usage": "/vlog [start [title]|stop|list [today|yesterday|YYYY-MM-DD]|play [today|yesterday|latest|<query>]]",
                "example": "/vlog start Morning ideas",
                "icon": "🎥",
                "method": "_slash_vlog",
                "args_schema": {"args": "str?"},
                "requires_args": False,
            },
            {
                "id": "camwatch",
                "aliases": ["/watch", "/episode"],
                "description": "Start/stop Episode Watch Mode (full-res frame-by-frame Live Vision tracking with 40-frame timeline & final summary; same as 2× SNAP / 2× F2)",
                "usage": "/watch [start [topic]|stop|status]",
                "example": "/watch start Repairing radio",
                "icon": "👁️",
                "method": "_slash_watch",
                "args_schema": {"args": "str?"},
                "requires_args": False,
            },
        ]

    # ── Shared Helpers ────────────────────────────────────────────────────────

    @staticmethod
    def _get_monitor():
        from hecos.core.vision_core.monitor import get_vision_monitor
        return get_vision_monitor()

    @staticmethod
    def _get_vision_core_helpers():
        from hecos.modules.web_ui.extensions.vision_core.main import (
            get_vision_core,
            update_vision_core_sections,
        )
        return get_vision_core, update_vision_core_sections

    @staticmethod
    def _get_config_pair():
        from hecos.app.config import ConfigManager, save_config
        cm = ConfigManager()
        return cm, save_config

    def _dispatch_widget(
        self,
        action: str,
        params: Optional[Dict[str, Any]] = None,
        target: str = "",
        timeout: float = 1.6,
    ) -> Dict[str, Any]:
        return self._get_monitor().enqueue_widget_command(
            action=action,
            params=params or {},
            target=target or "",
            timeout_sec=timeout,
        )

    @staticmethod
    def _format_dispatch_result(res: Dict[str, Any], fallback_msg: str) -> str:
        results = res.get("results") or []
        if results:
            msgs = [str(r.get("message") or "").strip() for r in results if str(r.get("message") or "").strip()]
            ok_any = any(bool(r.get("ok", True)) for r in results)
            prefix = "✅" if ok_any else "⚠️"
            if msgs:
                return f"{prefix} " + " | ".join(msgs)
            return f"{prefix} {fallback_msg}"
        return f"📡 Command queued ({fallback_msg}) — open Webcam Feed Pro if no browser tile acknowledged."

    @staticmethod
    def _base_id(wid: str) -> str:
        return str(wid or "").split("__", 1)[0]

    @staticmethod
    def _is_webcam_id(wid: str) -> bool:
        return WebcamFeedProPlugin._base_id(wid) in ("webcam_feed_pro", "webcam_feed")

    def _all_cam_slots(self, cfg: dict) -> List[Dict[str, Any]]:
        from hecos.modules.web_ui.routes_widgets_room import _resolve_slot_identity
        from hecos.core.system.extension_loader import get_all_widgets
        widgets_cfg = (cfg or {}).get("widgets", {}) or {}
        ids: List[str] = []
        seen = set()

        for p in widgets_cfg.get("room_pages") or []:
            for wid in (p.get("widgets") or []):
                if self._is_webcam_id(wid) and wid not in seen:
                    seen.add(wid)
                    ids.append(wid)
        for wid in (widgets_cfg.get("per_widget") or {}).keys():
            if self._is_webcam_id(wid) and wid not in seen:
                seen.add(wid)
                ids.append(wid)
        if not ids:
            ids.append("webcam_feed_pro")

        base_manifest = next(
            (w for w in get_all_widgets(config=cfg) if w.get("extension_id") == "webcam_feed_pro"),
            {
                "extension_id": "webcam_feed_pro",
                "display_name": "Webcam Feed Pro",
                "multi_instance": True,
                "slot_prefix": "cam",
                "slot_code_prefix": "CAM",
                "slot_label": "Camera",
                "legacy_aliases": ["webcam_feed"],
            },
        )

        live_states = self._get_monitor().get_widget_states()
        out = []
        for wid in ids:
            ident = _resolve_slot_identity(wid, base_manifest, cfg=cfg)
            st = live_states.get(wid) or {}
            out.append({
                "widget_id": wid,
                "cam_number": ident["cam_number"],
                "cam_code": ident["cam_code"],
                "display_name": ident["display_name"],
                "is_live": st.get("is_live"),
                "view_mode": st.get("view_mode"),
                "recording": st.get("recording"),
                "zoom": st.get("zoom"),
                "active_device": st.get("active_device_label"),
            })
        return out


tools = WebcamFeedProPlugin()
