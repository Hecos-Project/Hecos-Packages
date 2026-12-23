"""
webcam_feed_pro/tools_camera.py
Camera power, viewport/zoom, snapshot capture, and multi-cam slot management tools.
"""
from __future__ import annotations

from typing import Any, Dict, Optional


class WebcamCameraToolsMixin:
    """Mixin providing camera power, viewport, snapshot, and multi-camera slot tools."""

    def camera_power(self, action: str = "status", target: str = "", device: str = "") -> str:
        """Turn Webcam Feed Pro camera on/off, check status, or switch video device."""
        act = str(action or "status").strip().lower()
        if act in ("live", "live_mode", "exit_playback", "return_live"):
            return self.playback_control(action="live", target=target)
        if act in ("on", "open"):
            act = "start"
        elif act in ("off", "close"):
            act = "stop"
        elif act in ("switch", "device", "select"):
            act = "switch_device"

        if act == "status":
            self._dispatch_widget("state", {}, target=target or "all", timeout=1.0)
            cm, _ = self._get_config_pair()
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

    def manage_cameras(self, action: str = "list", target: str = "", new_name: str = "") -> str:
        """List Control Room & Vision Core cameras, rename a camera slot (CAM-01 -> Camera Ufficio), or add a new camera tile."""
        from hecos.modules.web_ui.routes_widgets_api import invalidate_widgets_cache
        from hecos.modules.web_ui.routes_widgets_room import (
            _load_or_init_pages,
            _persist_pages,
        )
        from hecos.core.system.extension_loader import get_all_widgets

        act = str(action or "list").strip().lower()
        cm, save_cfg = self._get_config_pair()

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
