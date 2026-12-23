"""
webcam_feed_pro/tools_nvr.py
NVR / VLOG video recording, playback control, and forensic clip library tools.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from typing import Any, Dict, List, Optional


class WebcamNvrToolsMixin:
    """Mixin providing recording_control, playback_control, and recordings_library tools."""

    def recording_control(
        self,
        action: str = "status",
        target: str = "",
        audio: Optional[bool] = None,
        audio_device: str = "",
        osd: Optional[bool] = None,
        duration_sec: int = 0,
        vlog: bool = False,
        title: str = "",
        tags: Optional[List[str]] = None,
    ) -> str:
        """Start, stop, or inspect NVR/WebRTC MP4 video/VLOG recording and configure microphone audio or burned-in OSD."""
        act = str(action or "status").strip().lower()
        is_vlog = bool(vlog) or (isinstance(tags, list) and any(str(t).strip().lower() == "vlog" for t in tags))
        if osd is not None:
            try:
                get_vc, update_vc = self._get_vision_core_helpers()
                update_vc({"recording": {"burn_in_timestamp": bool(osd)}})
                get_vc().sync_from_config()
            except Exception:
                pass

        # Normalize generic/non-camera target hints (e.g. target="vlog" or "recording") to browser default
        t_low = str(target or "").strip().lower()
        _generic_targets = {
            "", "browser", "all", "*", "vlog", "video", "recording",
            "registrazione", "camera", "webcam", "local", "primary", "default",
        }
        if t_low in _generic_targets:
            target = "all" if (act == "stop" and t_low != "browser") else ""
            t_low = target

        # Route to server-side Vision Core NVR ONLY if target explicitly matches a server camera ID
        server_cam = ""
        if t_low and not t_low.startswith(("cam", "webcam_feed")) and t_low not in ("browser", "all", "*"):
            cand = target.strip()
            if cand.lower().startswith("vcam:"):
                server_cam = cand.split(":", 1)[1].strip()
            else:
                try:
                    get_vc, _ = self._get_vision_core_helpers()
                    svc = get_vc()
                    srv_cams = set((svc.get_config().get("cameras") or {}).keys())
                    srv_cams |= set((svc.recorder.get_status() or {}).keys())
                    if cand in srv_cams:
                        server_cam = cand
                except Exception:
                    pass

        if server_cam:
            get_vc, _ = self._get_vision_core_helpers()
            svc = get_vc()
            if act == "start":
                out = svc.recorder.start_recording(
                    camera_id=server_cam,
                    trigger="vlog" if is_vlog else "manual",
                    duration_sec=float(duration_sec or 0.0),
                )
                return f"🔴 Server NVR started on `{server_cam}`" if out.get("ok") else f"❌ {out.get('error', 'Failed')}"
            if act == "stop":
                out = svc.recorder.stop_recording(camera_id=server_cam)
                return f"⏹️ Server NVR stopped on `{server_cam}`: {json.dumps(out.get('segments', []))}" if out.get("ok") else f"❌ {out.get('error', 'Failed')}"

        if act == "status":
            get_vc, _ = self._get_vision_core_helpers()
            srv_status = get_vc().recorder.get_status()
            w_res = self._dispatch_widget("recording", {"mode": "status"}, target=target or "all", timeout=1.0)
            return f"{self._format_dispatch_result(w_res, 'recording status')}\n- Server NVR: {json.dumps(srv_status)}"

        params: Dict[str, Any] = {"mode": act}
        if is_vlog:
            params["vlog"] = True
            params["trigger"] = "vlog"
        if title:
            params["title"] = str(title).strip()[:120]
        if tags:
            params["tags"] = [str(t).strip().lower() for t in tags if str(t).strip()]
        # For VLOGs, enable mic audio automatically unless the caller explicitly passed audio=False
        eff_audio = audio if audio is not None else (True if is_vlog else None)
        if eff_audio is not None:
            params["audio"] = bool(eff_audio)
        if audio_device:
            params["audio_device"] = audio_device
        if osd is not None:
            params["osd"] = bool(osd)
        res = self._dispatch_widget("recording", params, target=target, timeout=5.0)
        return self._format_dispatch_result(res, f"recording({act})")

    def playback_control(
        self,
        action: str = "on",
        filename: str = "",
        speed: Optional[float] = None,
        clips_view: str = "",
        target: str = "",
        date_filter: str = "",
        query: str = "",
        only_vlogs: bool = False,
    ) -> str:
        """Switch Live/Playback mode, play/pause/skip clips or VLOGs (optionally filtered by date/topic), set speed, or open folder."""
        act = str(action or "on").strip().lower()
        if act in ("live", "off", "exit", "exit_playback", "return_live", "stop_playback", "live_mode"):
            act = "live"
        if act in ("open_folder", "folder", "dir"):
            from hecos.core.vision_core.recording import resolve_recording_dir
            get_vc, _ = self._get_vision_core_helpers()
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

        want_vlog = bool(only_vlogs) or act == "play_vlog"
        if act == "play_vlog":
            act = "play"

        resolved_filename = str(filename or "").strip()
        if not resolved_filename and (date_filter or query or want_vlog):
            from hecos.core.vision_core.recording import list_recordings
            get_vc, _ = self._get_vision_core_helpers()
            cfg = get_vc().get_config()
            matches = list_recordings(
                cfg,
                limit=50,
                date_filter=date_filter or None,
                query=query or None,
                only_vlogs=want_vlog,
            )
            if not matches and want_vlog and (date_filter or query):
                matches = list_recordings(cfg, limit=50, date_filter=date_filter or None, query=query or None, only_vlogs=False)
            if not matches:
                scope = "VLOGs" if want_vlog else "recordings"
                filt_desc = " / ".join(x for x in (date_filter, query) if x) or "the requested filter"
                return f"📼 No {scope} found matching `{filt_desc}`."
            resolved_filename = matches[0]["filename"]

        params: Dict[str, Any] = {"action": act}
        if act in ("live", "off"):
            params["mode"] = "live"
            t_low = str(target or "").strip().lower()
            if t_low in ("", "camera", "webcam", "live", "playback", "browser", "all", "*"):
                target = "all"
        elif act in ("on", "playback", "latest", "play", "pause", "resume", "next", "prev", "info") or resolved_filename or speed is not None:
            params["mode"] = "playback"
        if resolved_filename:
            params["filename"] = resolved_filename
        if speed is not None:
            params["speed"] = float(speed)
        if clips_view in ("list", "cards"):
            params["clips_view"] = clips_view

        res = self._dispatch_widget("playback", params, target=target, timeout=2.0)
        return self._format_dispatch_result(res, f"playback({act})")

    def recordings_library(
        self,
        action: str = "list",
        filename: str = "",
        limit: int = 15,
        date_filter: str = "",
        query: str = "",
        only_vlogs: bool = False,
    ) -> str:
        """List saved NVR clips/VLOGs (with optional date/topic filter), inspect forensic metadata & SHA-256, export report, or delete."""
        from hecos.core.vision_core.recording import delete_recording, list_recordings, resolve_recording_dir, resolve_safe_clip_path
        get_vc, _ = self._get_vision_core_helpers()
        cfg = get_vc().get_config()
        act = str(action or "list").strip().lower()

        if act == "list":
            clips = list_recordings(
                cfg,
                limit=max(1, min(50, int(limit or 15))),
                date_filter=date_filter or None,
                query=query or None,
                only_vlogs=bool(only_vlogs),
            )
            if not clips:
                return "📼 No matching video recordings found."
            hdr = "VLOG Library" if only_vlogs else "NVR Recordings"
            lines = [f"**{hdr} ({len(clips)}):**"]
            for i, c in enumerate(clips, 1):
                vtag = " [VLOG]" if c.get("is_vlog") else ""
                title_part = f" · *{c['title']}*" if c.get("title") else ""
                aud_part = " · 🎤" if c.get("has_audio") else ""
                lines.append(
                    f"{i}.{vtag} `{c['filename']}`{title_part} — {c.get('date_str', '')} {c.get('time_str', '')} "
                    f"| {c.get('resolution', '?')} {c.get('codec', '')} {c.get('duration_sec', 0)}s{aud_part} "
                    f"| CAM: `{c.get('camera_id', '')}` | SHA256: `{c.get('sha256_short', '')}`"
                )
            return "\n".join(lines)

        if act in ("info", "inspect", "report", "export_report"):
            clips = list_recordings(
                cfg,
                limit=50,
                date_filter=date_filter or None,
                query=query or None,
                only_vlogs=bool(only_vlogs),
            )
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

            title_row = f"- **Title:** {target_clip['title']}\n" if target_clip.get("title") else ""
            tags_row = f"- **Tags:** {', '.join(target_clip['tags'])}\n" if target_clip.get("tags") else ""
            return (
                f"**Forensic Clip Sheet — `{target_clip['filename']}`**\n"
                f"{title_row}"
                f"{tags_row}"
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
