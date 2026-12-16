"""
webcam_feed_pro — Hybrid AI Plugin & Command Controller (`WEBCAM_PRO`)
=====================================================================
Gives Hecos full autonomous voice/chat (LLM tool-calling) and direct slash-command
(HDCS) control over Webcam Feed Pro widgets, live camera streams, NVR recordings,
Playback mode, Optical Telemetry HUD, and multi-camera ID/name management.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

try:
    from hecos.core.logging import logger
except ImportError:
    class _DummyLog:
        def info(self, *a, **kw): pass
        def warning(self, *a, **kw): pass
        def error(self, *a, **kw): pass
        def debug(self, *a, **kw): pass
    logger = _DummyLog()


def _get_monitor():
    from hecos.core.vision_core.monitor import get_vision_monitor
    return get_vision_monitor()


def _get_vision_core_helpers():
    from hecos.modules.web_ui.extensions.vision_core.main import (
        get_vision_core,
        update_vision_core_sections,
    )
    return get_vision_core, update_vision_core_sections


def _get_config_pair():
    from hecos.app.config import ConfigManager, save_config
    cm = ConfigManager()
    return cm, save_config


class WebcamFeedProPlugin:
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
            "collapse video/logs, start/stop video recording, switch to Playback mode, inspect "
            "or play recorded clips, toggle HUD reticles/YOLO objects/motion/privacy shutter, "
            "ALWAYS use `WEBCAM_PRO__*` tools (they directly control the live widget & NVR). "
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
                "description": "Control Optical Telemetry HUD, YOLO objects, face reticles, speed profile & shutter",
                "usage": "/hud [on|off|reticles|objects|clear|quiet|balanced|live|shutter open|close]",
                "example": "/hud objects on",
                "icon": "🎯",
                "method": "_slash_camhud",
                "args_schema": {"args": "str?"},
                "requires_args": False,
            },
        ]

    # ── Helpers ───────────────────────────────────────────────────────────────

    @staticmethod
    def _dispatch_widget(action: str, params: Optional[Dict[str, Any]] = None, target: str = "", timeout: float = 1.6) -> Dict[str, Any]:
        return _get_monitor().enqueue_widget_command(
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

    @staticmethod
    def _all_cam_slots(cfg: dict) -> List[Dict[str, Any]]:
        from hecos.modules.web_ui.routes_widgets_room import _resolve_slot_identity
        from hecos.core.system.extension_loader import get_all_widgets
        widgets_cfg = (cfg or {}).get("widgets", {}) or {}
        ids: List[str] = []
        seen = set()

        for p in widgets_cfg.get("room_pages") or []:
            for wid in (p.get("widgets") or []):
                if WebcamFeedProPlugin._is_webcam_id(wid) and wid not in seen:
                    seen.add(wid)
                    ids.append(wid)
        for wid in (widgets_cfg.get("per_widget") or {}).keys():
            if WebcamFeedProPlugin._is_webcam_id(wid) and wid not in seen:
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

        live_states = _get_monitor().get_widget_states()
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

    # ── 8 Native LLM Tools (`WEBCAM_PRO__*`) ──────────────────────────────────

    def camera_power(self, action: str = "status", target: str = "", device: str = "") -> str:
        """Turn Webcam Feed Pro camera on/off, check status, or switch video device."""
        act = str(action or "status").strip().lower()
        if act in ("on", "open"):
            act = "start"
        elif act in ("off", "close"):
            act = "stop"
        elif act in ("switch", "device", "select"):
            act = "switch_device"

        if act == "status":
            self._dispatch_widget("state", {}, target=target or "all", timeout=1.0)
            cm, _ = _get_config_pair()
            slots = self._all_cam_slots(cm.config)
            lines = ["**Webcam Feed Pro — Camera Status:**"]
            for s in slots:
                live_str = "🟢 LIVE" if s["is_live"] is True else ("⚫ OFFLINE" if s["is_live"] is False else "⏳ standby")
                rec_str = " · 🔴 REC" if s.get("recording") else ""
                dev_str = f" · `{s['active_device']}`" if s.get("active_device") else ""
                lines.append(f"- **{s['cam_code']}** (*{s['display_name']}*, `{s['widget_id']}`): {live_str}{rec_str}{dev_str}")
            return "\n".join(lines)

        res = self._dispatch_widget(
            "power",
            {"mode": act, "device_id": device, "device_name": device},
            target=target,
            timeout=2.0,
        )
        return self._format_dispatch_result(res, f"camera_power({act})")

    def view_control(
        self,
        zoom: Optional[float] = None,
        zoom_delta: Optional[float] = None,
        fit: Optional[bool] = None,
        mirror: Optional[bool] = None,
        framing: Optional[str] = None,
        video_collapse: Optional[bool] = None,
        video_height: Optional[int] = None,
        log_collapse: Optional[bool] = None,
        log_height: Optional[int] = None,
        layout: Optional[str] = None,
        target: str = "",
    ) -> str:
        """Adjust zoom, pan/fit, horizontal mirror, framing, video/log height or collapse, and monitor layout."""
        params: Dict[str, Any] = {}
        if zoom is not None:
            params["zoom"] = float(zoom)
        if zoom_delta is not None:
            params["zoom_delta"] = float(zoom_delta)
        if fit is not None:
            params["fit"] = bool(fit)
        if mirror is not None:
            params["mirror"] = bool(mirror)
        if framing:
            params["framing"] = "cover" if str(framing).lower() in ("cover", "fill") else "contain"
        if video_collapse is not None:
            params["video_collapse"] = bool(video_collapse)
        if video_height is not None:
            params["video_height"] = int(video_height)
        if log_collapse is not None:
            params["log_collapse"] = bool(log_collapse)
        if log_height is not None:
            params["log_height"] = int(log_height)
        if layout:
            params["layout"] = str(layout).strip().lower()

        res = self._dispatch_widget("view", params, target=target, timeout=1.6)
        return self._format_dispatch_result(res, "view_control")

    def capture_photo(self, send_to_chat: bool = True, target: str = "") -> str:
        """Take a snapshot photo from the live Webcam Feed Pro widget and optionally attach it to chat."""
        res = self._dispatch_widget(
            "capture_photo",
            {"send_to_chat": bool(send_to_chat)},
            target=target,
            timeout=2.8,
        )
        return self._format_dispatch_result(res, "capture_photo")

    def recording_control(
        self,
        action: str = "status",
        target: str = "",
        audio: Optional[bool] = None,
        audio_device: str = "",
        osd: Optional[bool] = None,
        duration_sec: int = 0,
    ) -> str:
        """Start, stop, or inspect NVR/WebRTC MP4 video recording and configure microphone audio or burned-in OSD."""
        act = str(action or "status").strip().lower()
        if osd is not None:
            try:
                get_vc, update_vc = _get_vision_core_helpers()
                update_vc({"recording": {"burn_in_timestamp": bool(osd)}})
                get_vc().sync_from_config()
            except Exception:
                pass

        # If target explicitly matches a server-side Vision Core camera (not browser/CAM-XX), route via NVR manager
        t_low = str(target or "").strip().lower()
        server_cam = ""
        if t_low and not t_low.startswith(("cam", "webcam_feed")) and t_low not in ("browser", "all", "*"):
            server_cam = target.strip()

        if server_cam:
            get_vc, _ = _get_vision_core_helpers()
            svc = get_vc()
            if act == "start":
                out = svc.recorder.start_recording(camera_id=server_cam, trigger="manual", duration_sec=float(duration_sec or 0.0))
                return f"🔴 Server NVR started on `{server_cam}`" if out.get("ok") else f"❌ {out.get('error', 'Failed')}"
            if act == "stop":
                out = svc.recorder.stop_recording(camera_id=server_cam)
                return f"⏹️ Server NVR stopped on `{server_cam}`: {json.dumps(out.get('segments', []))}" if out.get("ok") else f"❌ {out.get('error', 'Failed')}"

        if act == "status":
            get_vc, _ = _get_vision_core_helpers()
            srv_status = get_vc().recorder.get_status()
            w_res = self._dispatch_widget("recording", {"mode": "status"}, target=target or "all", timeout=1.0)
            return f"{self._format_dispatch_result(w_res, 'recording status')}\n- Server NVR: {json.dumps(srv_status)}"

        params: Dict[str, Any] = {"mode": act}
        if audio is not None:
            params["audio"] = bool(audio)
        if audio_device:
            params["audio_device"] = audio_device
        if osd is not None:
            params["osd"] = bool(osd)
        res = self._dispatch_widget("recording", params, target=target, timeout=2.5)
        return self._format_dispatch_result(res, f"recording({act})")

    def playback_control(
        self,
        action: str = "on",
        filename: str = "",
        speed: Optional[float] = None,
        clips_view: str = "",
        target: str = "",
    ) -> str:
        """Switch Live/Playback mode, play/pause/skip clips, set speed, open drawer, or open recordings folder."""
        act = str(action or "on").strip().lower()
        if act in ("open_folder", "folder", "dir"):
            from hecos.core.vision_core.recording import resolve_recording_dir
            get_vc, _ = _get_vision_core_helpers()
            rec_dir = resolve_recording_dir(get_vc().get_config())
            try:
                if sys.platform.startswith("win"):
                    os.startfile(str(rec_dir))
                elif sys.platform == "darwin":
                    subprocess.Popen(["open", str(rec_dir)])
                else:
                    subprocess.Popen(["xdg-open", str(rec_dir)])
            except Exception as exc:
                return f"📁 Recordings folder: `{rec_dir}` (could not launch explorer: {exc})"
            return f"📁 Opened recordings folder: `{rec_dir}`"

        params: Dict[str, Any] = {"action": act}
        if act in ("live", "off"):
            params["mode"] = "live"
        elif act in ("on", "playback", "latest", "play", "pause", "resume", "next", "prev", "info") or filename or speed is not None:
            params["mode"] = "playback"
        if filename:
            params["filename"] = filename
        if speed is not None:
            params["speed"] = float(speed)
        if clips_view in ("list", "cards"):
            params["clips_view"] = clips_view

        res = self._dispatch_widget("playback", params, target=target, timeout=2.0)
        return self._format_dispatch_result(res, f"playback({act})")

    def recordings_library(self, action: str = "list", filename: str = "", limit: int = 15) -> str:
        """List saved NVR clips, inspect full forensic metadata & SHA-256, export JSON report, or delete a clip."""
        from hecos.core.vision_core.recording import delete_recording, list_recordings, resolve_recording_dir, resolve_safe_clip_path
        get_vc, _ = _get_vision_core_helpers()
        cfg = get_vc().get_config()
        act = str(action or "list").strip().lower()

        if act == "list":
            clips = list_recordings(cfg, limit=max(1, min(50, int(limit or 15))))
            if not clips:
                return "📼 No video recordings found yet."
            lines = [f"**NVR Recordings ({len(clips)}):**"]
            for i, c in enumerate(clips, 1):
                lines.append(
                    f"{i}. `{c['filename']}` — {c.get('date_str', '')} {c.get('time_str', '')} "
                    f"| {c.get('resolution', '?')} {c.get('codec', '')} {c.get('duration_sec', 0)}s "
                    f"| CAM: `{c.get('camera_id', '')}` | SHA256: `{c.get('sha256_short', '')}`"
                )
            return "\n".join(lines)

        if act in ("info", "inspect", "report", "export_report"):
            clips = list_recordings(cfg, limit=50)
            target_clip = None
            fn = str(filename or "").strip()
            if fn:
                target_clip = next((c for c in clips if c["filename"] == fn or fn.lower() in c["filename"].lower()), None)
            elif clips:
                target_clip = clips[0]
            if not target_clip:
                return "❌ Recording not found."

            if act == "export_report":
                rec_dir = resolve_recording_dir(cfg)
                clip_path = resolve_safe_clip_path(rec_dir, target_clip["filename"])
                if clip_path:
                    rep_path = clip_path.with_name(f"{clip_path.stem}_report.json")
                    rep_path.write_text(json.dumps({"recorded_by": "HECOS - Helping Companion System", "clip": target_clip}, indent=2), encoding="utf-8")
                    return f"📄 Forensic report exported: `{rep_path}`\nSHA-256: `{target_clip.get('sha256', '')}`"

            return (
                f"**Forensic Clip Sheet — `{target_clip['filename']}`**\n"
                f"- **Recorded By:** {target_clip.get('recorded_by', 'HECOS - Helping Companion System')}\n"
                f"- **Date / Time:** {target_clip.get('date_str', '')} {target_clip.get('time_str', '')} ({target_clip.get('timezone', '')})\n"
                f"- **Camera / Trigger:** `{target_clip.get('camera_id', '')}` · `{target_clip.get('trigger', '')}`\n"
                f"- **Video:** {target_clip.get('resolution', '')} @ {target_clip.get('fps', 0)} FPS · {target_clip.get('codec', '')} ({target_clip.get('container', '')}) · {target_clip.get('bitrate_kbps', 0)} kbps\n"
                f"- **Duration / Size:** {target_clip.get('duration_sec', 0)}s · {round((target_clip.get('size_bytes', 0) / (1024*1024)), 2)} MB\n"
                f"- **Audio:** {target_clip.get('audio_device') or ('Enabled' if target_clip.get('has_audio') else 'No audio')}\n"
                f"- **OSD Timestamp Burned-In:** {target_clip.get('osd_stamped')}\n"
                f"- **SHA-256:** `{target_clip.get('sha256', '')}`"
            )

        if act == "delete":
            if not filename:
                return "❌ Provide `filename` to delete."
            rec_dir = resolve_recording_dir(cfg)
            ok = delete_recording(rec_dir, filename)
            return f"🗑️ Deleted `{filename}`." if ok else f"❌ Clip `{filename}` not found."

        return f"❌ Unknown library action: `{act}`"

    def hud_and_vision(
        self,
        hud_enabled: Optional[bool] = None,
        reticles: Optional[bool] = None,
        objects: Optional[bool] = None,
        motion: Optional[bool] = None,
        motion_regions: Optional[bool] = None,
        phantoms: Optional[bool] = None,
        log_visible: Optional[bool] = None,
        clear_log: Optional[bool] = None,
        profile: str = "",
        shutter_open: Optional[bool] = None,
        target: str = "",
    ) -> str:
        """Toggle Optical Telemetry HUD features (reticles, YOLO objects, motion bar, logs), speed profile, or Privacy Shutter."""
        get_vc, update_vc = _get_vision_core_helpers()
        svc = get_vc()
        patch: Dict[str, Any] = {}
        hud_patch: Dict[str, Any] = {}

        if reticles is not None:
            hud_patch["show_face_reticles"] = bool(reticles)
        if objects is not None:
            hud_patch["show_object_reticles"] = bool(objects)
        if motion is not None:
            hud_patch["show_motion_bar"] = bool(motion)
        if motion_regions is not None:
            hud_patch["show_motion_regions"] = bool(motion_regions)
        if phantoms is not None:
            hud_patch["show_filtered_phantoms"] = bool(phantoms)
        if log_visible is not None:
            hud_patch["show_event_log"] = bool(log_visible)
        if hud_patch:
            patch["optical_hud"] = hud_patch
        if profile and str(profile).lower() in ("quiet", "balanced", "live"):
            patch["live_vision"] = {"reactivity_profile": str(profile).lower()}
        if shutter_open is not None:
            patch["optical_privacy"] = {"shutter_open": bool(shutter_open)}

        if patch:
            update_vc(patch)
            svc.sync_from_config()

        if clear_log:
            _get_monitor().clear()

        w_params: Dict[str, Any] = {}
        for k, v in (
            ("enabled", hud_enabled),
            ("reticles", reticles),
            ("objects", objects),
            ("motion", motion),
            ("motion_regions", motion_regions),
            ("phantoms", phantoms),
            ("log", log_visible),
            ("clear_log", clear_log),
        ):
            if v is not None:
                w_params[k] = v
        w_res = self._dispatch_widget("hud", w_params, target=target or "all", timeout=1.4) if w_params else {"results": []}

        notes = []
        if profile:
            notes.append(f"profile={profile.lower()}")
        if shutter_open is not None:
            notes.append(f"privacy_shutter={'OPEN' if shutter_open else 'CLOSED'}")
        if clear_log:
            notes.append("log cleared")
        base_msg = self._format_dispatch_result(w_res, "HUD & Vision updated")
        return f"{base_msg}" + (f" ({', '.join(notes)})" if notes else "")

    def manage_cameras(self, action: str = "list", target: str = "", new_name: str = "") -> str:
        """List Control Room & Vision Core cameras, rename a camera slot (CAM-01 -> Camera Ufficio), or add a new camera tile."""
        from hecos.modules.web_ui.routes_widgets_api import invalidate_widgets_cache
        from hecos.modules.web_ui.routes_widgets_room import (
            _load_or_init_pages,
            _persist_pages,
        )
        from hecos.core.system.extension_loader import get_all_widgets

        act = str(action or "list").strip().lower()
        cm, save_cfg = _get_config_pair()

        if act == "list":
            self._dispatch_widget("state", {}, target="all", timeout=0.8)
            slots = self._all_cam_slots(cm.config)
            lines = ["**Configured Webcam Feed Pro Cameras:**"]
            for s in slots:
                lines.append(f"- **{s['cam_code']}** → `{s['display_name']}` (widget id: `{s['widget_id']}`)")
            return "\n".join(lines)

        if act == "rename":
            clean_name = str(new_name or "").strip()[:48]
            if not clean_name:
                return "❌ Provide `new_name` to rename the camera."
            slots = self._all_cam_slots(cm.config)
            tgt = str(target or "").strip().lower()
            chosen = None
            if not tgt:
                chosen = slots[0] if slots else None
            else:
                chosen = next(
                    (
                        s for s in slots
                        if tgt in (
                            s["widget_id"].lower(),
                            s["cam_code"].lower(),
                            str(s["cam_number"]),
                            f"cam{s['cam_number']}",
                            f"cam-{s['cam_number']}",
                            s["display_name"].lower(),
                        )
                        or tgt in s["display_name"].lower()
                    ),
                    None,
                )
            if not chosen:
                return f"❌ Camera target `{target}` not found."

            wid = chosen["widget_id"]
            cm.set(clean_name, "widgets", "per_widget", wid, "display_name")
            cm.set(chosen["cam_number"], "widgets", "per_widget", wid, "cam_number")
            save_cfg()
            invalidate_widgets_cache()
            self._dispatch_widget("rename", {"display_name": clean_name}, target=wid, timeout=1.4)
            return f"✅ Renamed **{chosen['cam_code']}** (`{wid}`) → **{clean_name}**."

        if act in ("add_tile", "add"):
            all_w = get_all_widgets(config=cm.config)
            pages = _load_or_init_pages(cm.config, all_w, cm, save_cfg, auto_persist=False)
            existing_nums = [s["cam_number"] for s in self._all_cam_slots(cm.config)]
            next_num = max([1, *existing_nums]) + 1
            slot_id = f"webcam_feed_pro__cam_{next_num}"
            def_name = str(new_name or "").strip()[:48] or f"Camera {next_num}"
            if pages:
                pages[0]["widgets"].append(slot_id)
            cm.set(def_name, "widgets", "per_widget", slot_id, "display_name")
            cm.set(next_num, "widgets", "per_widget", slot_id, "cam_number")
            _persist_pages(pages, cm, save_cfg, affected_widget_ids=[slot_id])
            return f"✅ Added camera tile **CAM-{next_num:02d}** (**{def_name}**, `{slot_id}`) to Control Room."

        return f"❌ Unknown camera management action: `{act}`"

    # ── Direct Slash Command Adapters (`HDCS`) ────────────────────────────────

    def _slash_cam(self, args: str = "") -> str:
        raw = str(args or "").strip()
        if not raw:
            return self.camera_power(action="status")
        toks = raw.split()
        sub = toks[0].lower()
        rest = raw.split(None, 1)[1].strip() if len(toks) > 1 else ""
        if sub in ("start", "stop", "toggle", "status"):
            return self.camera_power(action=sub, target=rest)
        if sub in ("list", "add", "add_tile"):
            return self.manage_cameras(action=sub, new_name=rest if sub != "list" else "")
        if sub == "switch":
            return self.camera_power(action="switch_device", device=rest)
        if sub == "rename":
            parts = rest.split(None, 1)
            if len(parts) < 2:
                return "❌ Usage: `/cam rename <CAM-01|id> <New Camera Name>`"
            return self.manage_cameras(action="rename", target=parts[0], new_name=parts[1])
        return self.camera_power(action="status", target=raw)

    def _slash_camzoom(self, args: str = "") -> str:
        raw = str(args or "").strip().lower()
        if not raw or raw == "fit":
            return self.view_control(fit=True)
        if raw in ("in", "+"):
            return self.view_control(zoom_delta=0.35)
        if raw in ("out", "-"):
            return self.view_control(zoom_delta=-0.35)
        if raw in ("mirror", "mirror on"):
            return self.view_control(mirror=True)
        if raw == "mirror off":
            return self.view_control(mirror=False)
        if raw in ("fill", "cover"):
            return self.view_control(framing="cover")
        if raw in ("contain",):
            return self.view_control(framing="contain")
        if raw in ("collapse", "hide"):
            return self.view_control(video_collapse=True)
        if raw in ("expand", "show", "restore"):
            return self.view_control(video_collapse=False)
        if raw in ("logs hide", "log off", "logs off"):
            return self.view_control(log_collapse=True)
        if raw in ("logs show", "log on", "logs on", "logs"):
            return self.view_control(log_collapse=False)
        m = re.match(r"^(\d+(?:\.\d+)?)x?$", raw)
        if m:
            return self.view_control(zoom=float(m.group(1)))
        return "❌ Usage: `/camzoom [<zoom>|in|out|fit|mirror|fill|collapse|expand]`"

    def _slash_camphoto(self, args: str = "") -> str:
        raw = str(args or "").strip()
        low = raw.lower()
        send = "nosend" not in low
        tgt = re.sub(r"\bnosend\b", "", raw, flags=re.IGNORECASE).strip()
        return self.capture_photo(send_to_chat=send, target=tgt)

    def _slash_camrec(self, args: str = "") -> str:
        raw = str(args or "").strip()
        low = raw.lower()
        if not low:
            return self.recording_control(action="status")
        toks = low.split()
        if toks[0] in ("start", "stop", "toggle", "status"):
            aud = True if "audio" in toks[1:] else None
            return self.recording_control(action=toks[0], audio=aud)
        if low.startswith("audio"):
            val = "off" not in low and "false" not in low
            return self.recording_control(action="status", audio=val)
        if low.startswith("osd"):
            val = "off" not in low and "false" not in low
            return self.recording_control(action="status", osd=val)
        return self.recording_control(action="status", target=raw)

    def _slash_camplay(self, args: str = "") -> str:
        raw = str(args or "").strip()
        low = raw.lower()
        if not low or low == "on":
            return self.playback_control(action="on")
        if low in ("live", "off", "latest", "next", "prev", "pause", "play", "resume", "info", "folder", "open_folder"):
            return self.playback_control(action=low)
        if low == "clips":
            return self.playback_control(action="clips_open")
        if low in ("cards", "list"):
            return self.playback_control(action="clips_open", clips_view=low)
        m = re.match(r"^speed\s+(\d+(?:\.\d+)?)x?$", low)
        if m:
            return self.playback_control(action="speed", speed=float(m.group(1)))
        return self.playback_control(action="play", filename=raw)

    def _slash_camclips(self, args: str = "") -> str:
        raw = str(args or "").strip()
        if not raw or raw.lower() == "list":
            return self.recordings_library(action="list")
        toks = raw.split(None, 1)
        sub = toks[0].lower()
        rest = toks[1].strip() if len(toks) > 1 else ""
        if sub in ("info", "inspect", "report", "export_report", "delete"):
            return self.recordings_library(action=sub, filename=rest)
        return self.recordings_library(action="info", filename=raw)

    def _slash_camhud(self, args: str = "") -> str:
        raw = str(args or "").strip().lower()
        if not raw or raw == "on":
            return self.hud_and_vision(hud_enabled=True)
        if raw == "off":
            return self.hud_and_vision(hud_enabled=False)
        if raw == "clear":
            return self.hud_and_vision(clear_log=True)
        if raw in ("quiet", "balanced", "live"):
            return self.hud_and_vision(profile=raw)
        if raw.startswith("objects"):
            return self.hud_and_vision(objects=("off" not in raw))
        if raw.startswith("reticles"):
            return self.hud_and_vision(reticles=("off" not in raw))
        if raw.startswith("shutter"):
            return self.hud_and_vision(shutter_open=("close" not in raw and "off" not in raw))
        if raw.startswith("layout"):
            mode = raw.replace("layout", "", 1).strip() or "auto"
            return self.view_control(layout=mode)
        return self.hud_and_vision(hud_enabled=True)


tools = WebcamFeedProPlugin()
