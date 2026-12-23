"""
webcam_feed_pro/slash_handlers.py
Direct HDCS Slash Command adapters (`/cam`, `/camzoom`, `/camphoto`, `/rec`, `/playback`, `/clips`, `/hud`, `/vlog`).
"""
from __future__ import annotations

import re


class WebcamSlashHandlersMixin:
    """Mixin providing all _slash_* direct command handlers for WebcamFeedProPlugin."""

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
        if raw.startswith(("optic", "mode", "vision", "filter")):
            mode_val = raw.split(None, 1)[1].strip() if len(raw.split()) > 1 else "normal"
            return self.hud_and_vision(optical_mode=mode_val)
        if raw in ("normal", "red", "tactical_red", "terminator", "thermal", "predator", "nvg", "night", "noir", "cyber_noir"):
            return self.hud_and_vision(optical_mode=raw)
        if raw.startswith(("color", "palette", "theme")):
            pal_val = raw.split(None, 1)[1].strip() if len(raw.split()) > 1 else "auto"
            return self.hud_and_vision(hud_palette=pal_val)
        if raw.startswith("trails"):
            return self.hud_and_vision(trails=("off" not in raw))
        if raw.startswith("telemetry"):
            return self.hud_and_vision(telemetry=("off" not in raw))
        if raw.startswith(("sfx", "sound", "audio")):
            return self.hud_and_vision(sfx=("off" not in raw and "mute" not in raw))
        if raw.startswith(("blur", "blackout", "privacy_mask")):
            return self.hud_and_vision(mask_blur=("off" not in raw))
        if raw.startswith("tripwire"):
            if "clear" in raw or "off" in raw or "remove" in raw:
                return self.hud_and_vision(clear_tripwire=True)
            return "⚡ Draw a Laser Tripwire directly on the Webcam Feed Pro stage (`Shift+Drag` or click the ⚡ button)."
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

    def _slash_vlog(self, args: str = "") -> str:
        raw = str(args or "").strip()
        if not raw:
            return self.recordings_library(action="list", only_vlogs=True)
        parts = raw.split(None, 1)
        sub = parts[0].lower()
        rest = parts[1].strip() if len(parts) > 1 else ""
        if sub in ("start", "rec", "new"):
            return self.recording_control(action="start", vlog=True, audio=True, title=rest)
        if sub in ("stop", "end"):
            return self.recording_control(action="stop", vlog=True)
        if sub == "list":
            date_toks = {"today", "oggi", "hoy", "yesterday", "ieri", "ayer", "7d", "30d", "week", "month"}
            if rest.lower() in date_toks or re.match(r"^\d{4}-\d{2}(?:-\d{2})?$", rest):
                return self.recordings_library(action="list", only_vlogs=True, date_filter=rest)
            return self.recordings_library(action="list", only_vlogs=True, query=rest)
        if sub in ("play", "watch", "show", "latest"):
            target_arg = "" if sub == "latest" else rest
            if not target_arg or target_arg.lower() == "latest":
                return self.playback_control(action="play_vlog", only_vlogs=True)
            date_toks = {"today", "oggi", "hoy", "yesterday", "ieri", "ayer", "7d", "30d", "week", "month"}
            if target_arg.lower() in date_toks or re.match(r"^\d{4}-\d{2}(?:-\d{2})?$", target_arg):
                return self.playback_control(action="play_vlog", only_vlogs=True, date_filter=target_arg)
            return self.playback_control(action="play_vlog", only_vlogs=True, query=target_arg)
        return self.recording_control(action="start", vlog=True, audio=True, title=raw)

    def _slash_watch(self, args: str = "") -> str:
        """Start, stop, or inspect Episode / Watch Mode inside LiveVisionWatcher."""
        get_vc, _ = self._get_vision_core_helpers()
        svc = get_vc()
        raw = str(args or "").strip()
        parts = raw.split(None, 1) if raw else []
        sub = parts[0].lower() if parts else "status"
        rest = parts[1].strip() if len(parts) > 1 else ""

        if sub in ("stop", "end", "close", "off"):
            res = svc.episodes.stop_episode(reason="slash_watch_stop")
            if not res.get("ok"):
                return "ℹ️ No active Episode / Watch Mode session."
            return res.get("formatted_message") or "✅ Episode closed."

        if sub in ("start", "on", "begin", "follow"):
            from hecos.modules.web_ui.extensions.vision_core.routes_episodes import _start_watch_on_service
            out = _start_watch_on_service(svc, topic=rest)
            if not out.get("ok"):
                return f"❌ {out.get('error', 'Could not start Watch Mode.')}"
            topic_note = f" — focus: *{rest}*" if rest else ""
            return f"👁️ **Watch Mode ACTIVE**{topic_note}. Press `2× F2` / `2× SNAP` or run `/watch stop` to finish & summarize."

        if sub == "status":
            st = svc.episodes.get_status()
            if st.get("watching") and st.get("active_episode"):
                ep = st["active_episode"]
                topic_note = f" · *{ep['topic']}*" if ep.get("topic") else ""
                return f"👁️ **Watch Mode ACTIVE**{topic_note} (`{ep.get('elapsed_sec', 0):.0f}s` · `{ep.get('beat_count', 0)}` beats)."
            last_done = st.get("last_completed")
            if last_done:
                return f"⚪ Watch Mode idle. Last episode (`{last_done.get('duration_str', '00:00')}`): {last_done.get('summary', '')}"
            return "⚪ Watch Mode idle. Use `/watch start [topic]` or double-press `SNAP` / `F2`."

        # If user passed a topic directly like `/watch Repairing radio`, treat as start
        from hecos.modules.web_ui.extensions.vision_core.routes_episodes import _start_watch_on_service
        out = _start_watch_on_service(svc, topic=raw)
        if not out.get("ok"):
            return f"❌ {out.get('error', 'Could not start Watch Mode.')}"
        return f"👁️ **Watch Mode ACTIVE** — focus: *{raw}*. Press `2× F2` / `2× SNAP` or run `/watch stop` to finish & summarize."
