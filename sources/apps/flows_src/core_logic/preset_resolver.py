"""
hecos/modules/flows/core_logic/preset_resolver.py
Shared Global Preset (SoulProfile) resolver for Hecos Flows.
Provides a single override cascade across AUDIO__speak, AI__prompt, and USER__ask_input:
  1. Node-level `global_preset` param (if specified and not "active"/"default")
  2. Flow-level `default_global_preset` header (if specified)
  3. System active Global Preset (`get_active_soul_id("global")`)
"""
from __future__ import annotations

from typing import Any, Dict, List, Tuple

from hecos.core.logging import logger


def list_available_presets() -> List[Dict[str, str]]:
    """Return UI-friendly list of all installed Global Presets."""
    try:
        from hecos.core.global_presets.manager import list_souls, get_active_soul_id
        active_id = get_active_soul_id("global") or ""
        items: List[Dict[str, str]] = []
        for soul in list_souls():
            sid = str(getattr(soul.meta, "id", "") or "").strip()
            if not sid:
                continue
            name = str(getattr(soul.meta, "name", "") or sid).strip()
            v = getattr(soul, "voice", None)
            m = getattr(soul, "model", None)
            items.append({
                "id": sid,
                "name": name,
                "is_active": sid == active_id,
                "tts_engine": str(getattr(v, "tts_engine", "") or "").strip(),
                "tts_voice": str(getattr(v, "tts_voice", "") or "").strip(),
                "backend_type": str(getattr(m, "backend_type", "") or "").strip(),
                "model_name": str(getattr(m, "model_name", "") or "").strip(),
            })
        items.sort(key=lambda x: (not x["is_active"], x["name"].lower()))
        return items
    except Exception as exc:
        logger.debug("FLOWS", f"[Flows.Presets] Could not list Global Presets: {exc}")
        return []


def _get_hub_flows_config() -> Dict[str, Any]:
    try:
        from hecos.app.config import ConfigManager
        return dict(ConfigManager().config.get("plugins", {}).get("FLOWS", {}) or {})
    except Exception:
        return {}


def resolve_effective_preset_id(node_preset: str = "", flow_default_preset: str = "") -> str:
    """Resolve effective SoulProfile ID using Node -> Flow -> Hub Flows Default -> Active Global cascade."""
    hub_default = str(_get_hub_flows_config().get("default_global_preset") or "").strip()
    for candidate in (node_preset, flow_default_preset, hub_default):
        c = str(candidate or "").strip()
        if c and c.lower() not in ("active", "default", "inherit"):
            return c
    try:
        from hecos.core.global_presets.manager import get_active_soul_id
        return str(get_active_soul_id("global") or "").strip()
    except Exception:
        return ""


def resolve_merged_config(
    base_cfg: Dict[str, Any],
    *,
    node_preset: str = "",
    flow_default_preset: str = "",
) -> Tuple[Dict[str, Any], str, str]:
    """Merge resolved Global Preset into a copy of `base_cfg`.

    Returns `(merged_cfg, preset_id, preset_name)`.
    """
    eff_id = resolve_effective_preset_id(node_preset, flow_default_preset)
    if not eff_id:
        return base_cfg, "", "Base Configuration"
    try:
        from hecos.core.global_presets.manager import get_soul
        from hecos.core.global_presets.merger import merge_soul_into_config
        soul = get_soul(eff_id)
        if soul is None:
            logger.warning("FLOWS", f"[Flows.Presets] Global Preset '{eff_id}' not found — using base config.")
            return base_cfg, "", "Base Configuration"
        merged = merge_soul_into_config(base_cfg, soul)
        return merged, eff_id, str(soul.meta.name or eff_id)
    except Exception as exc:
        logger.warning("FLOWS", f"[Flows.Presets] Failed merging Global Preset '{eff_id}': {exc}")
        return base_cfg, "", "Base Configuration"


def resolve_voice_overrides(
    *,
    node_preset: str = "",
    flow_default_preset: str = "",
    tts_engine: str = "",
    force_speak: bool = True,
) -> Tuple[Dict[str, Any], str]:
    """Build a TTSManager-compatible `session_overrides` dict from the resolved Global Preset."""
    overrides: Dict[str, Any] = {}
    preset_label = "Base Audio"

    eff_id = resolve_effective_preset_id(node_preset, flow_default_preset)
    if eff_id:
        try:
            from hecos.core.global_presets.manager import get_soul
            from hecos.core.global_presets.merger import merge_soul_into_config
            from hecos.core.proactive.voice_dispatcher import extract_voice_session_overrides
            soul = get_soul(eff_id)
            if soul is not None:
                merged = merge_soul_into_config({}, soul)
                overrides.update(extract_voice_session_overrides(merged))
                preset_label = str(soul.meta.name or eff_id)
        except Exception as exc:
            logger.debug("FLOWS", f"[Flows.Presets] Voice override error for '{eff_id}': {exc}")

    eng_ov = str(tts_engine or "").strip().lower()
    if eng_ov and eng_ov not in ("inherit", "default", ""):
        overrides["tts_engine"] = eng_ov

    hub_force = _get_hub_flows_config().get("default_force_speak", True)
    if force_speak and bool(hub_force):
        overrides["force_speak"] = True

    return overrides, preset_label
