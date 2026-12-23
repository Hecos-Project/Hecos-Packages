"""
webcam_feed_pro/tools_hud.py
Optical Telemetry HUD, GPU sci-fi vision modes, palette, trails, SFX, and Privacy Shutter tool.
"""
from __future__ import annotations

from typing import Any, Dict, Optional


class WebcamHudToolsMixin:
    """Mixin providing hud_and_vision tool."""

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
        optical_mode: str = "",
        hud_palette: str = "",
        trails: Optional[bool] = None,
        telemetry: Optional[bool] = None,
        mask_blur: Optional[bool] = None,
        sfx: Optional[bool] = None,
        clear_tripwire: Optional[bool] = None,
        target: str = "",
    ) -> str:
        """Toggle Optical Telemetry HUD features (reticles, YOLO objects, motion bar, logs, optical vision modes, HUD color palette, trails, telemetry, privacy mask blur, tactical SFX, tripwire), speed profile, or Privacy Shutter."""
        get_vc, update_vc = self._get_vision_core_helpers()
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
            self._get_monitor().clear()

        optic_aliases = {
            "normal": "normal", "default": "normal", "off": "normal", "standard": "normal",
            "red": "tactical_red", "tactical": "tactical_red", "tactical_red": "tactical_red", "terminator": "tactical_red", "t800": "tactical_red",
            "thermal": "thermal", "heat": "thermal", "predator": "thermal", "infrared": "thermal", "ir": "thermal",
            "nvg": "nvg", "night": "nvg", "night_vision": "nvg", "green": "nvg", "phosphor": "nvg",
            "noir": "cyber_noir", "cyber_noir": "cyber_noir", "bw": "cyber_noir", "mono": "cyber_noir", "cyber": "cyber_noir",
        }
        norm_optic = optic_aliases.get(str(optical_mode or "").strip().lower(), "")
        norm_pal = str(hud_palette or "").strip().lower()
        if norm_pal not in ("auto", "cyan", "red", "green", "amber", "white"):
            norm_pal = ""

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
            ("trails", trails),
            ("telemetry", telemetry),
            ("mask_blur", mask_blur),
            ("sfx", sfx),
            ("clear_tripwire", clear_tripwire),
        ):
            if v is not None:
                w_params[k] = v
        if norm_optic:
            w_params["optical_mode"] = norm_optic
        if norm_pal:
            w_params["hud_palette"] = norm_pal
        w_res = self._dispatch_widget("hud", w_params, target=target or "all", timeout=1.4) if w_params else {"results": []}

        notes = []
        if profile:
            notes.append(f"profile={profile.lower()}")
        if shutter_open is not None:
            notes.append(f"privacy_shutter={'OPEN' if shutter_open else 'CLOSED'}")
        if norm_optic:
            notes.append(f"optic={norm_optic}")
        if norm_pal:
            notes.append(f"palette={norm_pal}")
        if clear_log:
            notes.append("log cleared")
        base_msg = self._format_dispatch_result(w_res, "HUD & Vision updated")
        return f"{base_msg}" + (f" ({', '.join(notes)})" if notes else "")
