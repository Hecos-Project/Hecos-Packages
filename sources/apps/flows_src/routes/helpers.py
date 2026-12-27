"""
Hecos Flows — Shared Route Helpers
====================================
Lazy core_logic loader, diagnostics collector, Companion sync helper,
and Live Radar sound configuration helpers.
"""

import os
from hecos.core.constants import HECOS_DIR


def get_flows_core():
    """Lazy import of the flows core_logic module."""
    try:
        from hecos.modules.flows.core_logic import storage, engine, validator, compiler, registry
        return storage, engine, validator, compiler, registry
    except ImportError:
        from hecos.modules import flows as _f_pkg  # noqa: F401
        from hecos.modules.flows.core_logic import storage, engine, validator, compiler, registry
        return storage, engine, validator, compiler, registry


def collect_flows_diagnostics(cfg_mgr, base_dir: str, _log):
    """Collect bundle, dependency, catalog, pack, and scheduler diagnostics."""
    dist_dir = os.path.join(base_dir, "web_ui", "assets", "js", "dist")
    bundle_js = os.path.join(dist_dir, "flows_canvas.bundle.js")
    bundle_css = os.path.join(dist_dir, "flows_canvas.css")

    deps = {}
    for mod_name in ("yaml", "jinja2", "apscheduler"):
        try:
            __import__(mod_name)
            deps[mod_name] = True
        except ImportError:
            deps[mod_name] = False

    actions_count = 0
    flows_count = 0
    companion_synced_count = 0
    event_flows_count = 0
    flow_packs_count = 0
    pack_flows_count = 0
    flows_dir = ""
    try:
        st, _, _, _, reg = get_flows_core()
        cat = reg.get_catalog() or {}
        actions_count = sum(len(v) for v in cat.values())
        flows_dir = st._get_flows_dir()
        all_flows = st.list_flows() or []
        flows_count = len(all_flows)
        for fs in all_flows:
            if fs.get("is_pack_flow") and not fs.get("is_core_builtin"):
                pack_flows_count += 1
            fd = st.get_flow(fs["id"]) or {}
            if (fd.get("companion") or {}).get("topic"):
                companion_synced_count += 1
            if (fd.get("trigger") or {}).get("type") in ("event", "metric_watch"):
                event_flows_count += 1
        try:
            from hecos.core.flows_packs.loader import load_installed_flow_packs
            _, _, _packs = load_installed_flow_packs()
            flow_packs_count = len(_packs)
        except Exception:
            pass
    except Exception as exc:
        _log.warning(f"[Flows.Diagnostics] Catalog check error: {exc}")

    scheduler_enabled = True
    try:
        cfg = cfg_mgr.reload() or {}
        scheduler_enabled = bool(cfg.get("plugins", {}).get("FLOWS", {}).get("scheduler_enabled", True))
    except Exception:
        pass

    return {
        "bundle_js_exists": os.path.isfile(bundle_js),
        "bundle_js_bytes": os.path.getsize(bundle_js) if os.path.isfile(bundle_js) else 0,
        "bundle_css_exists": os.path.isfile(bundle_css),
        "bundle_css_bytes": os.path.getsize(bundle_css) if os.path.isfile(bundle_css) else 0,
        "dist_dir": dist_dir,
        "flows_dir": flows_dir,
        "flows_count": flows_count,
        "flow_packs_count": flow_packs_count,
        "pack_flows_count": pack_flows_count,
        "companion_synced_count": companion_synced_count,
        "event_flows_count": event_flows_count,
        "scheduler_enabled": scheduler_enabled,
        "dependencies": deps,
        "actions_count": actions_count,
    }


def get_activity_snapshot(afterglow_ms: int = 4500, limit: int = 50):
    """Fetch live Proactive Companion activity snapshot."""
    try:
        from hecos.core.proactive.live_activity import get_live_activity_tracker
        return get_live_activity_tracker().get_snapshot(afterglow_ms=afterglow_ms, limit=limit)
    except Exception:
        return {"ok": False, "active_count": 0, "active": [], "by_topic": {}, "by_flow": {}, "recent": []}


def set_flows_enabled_batch(flow_ids, enabled: bool, _log):
    """Enable/disable 1+ flows with bidirectional Proactive Companion sync.

    Pure virtual Core Companion flows update companion.yaml directly without
    spawning redundant YAML overrides inside workspace/flows/.
    """
    storage, engine, *_ = get_flows_core()
    updated = []
    skipped = []
    companion_updates = {}  # topic -> enabled

    for fid in flow_ids:
        fid = str(fid or "").strip()
        if not fid:
            continue
        flow_data = storage.get_flow(fid)
        if not flow_data:
            skipped.append(fid)
            continue
        comp = flow_data.get("companion") if isinstance(flow_data.get("companion"), dict) else {}
        topic = str(comp.get("topic") or "").strip()
        is_core_virtual = bool(comp.get("is_core_builtin")) and not storage.has_local_override(fid)

        if is_core_virtual and topic:
            companion_updates[topic] = bool(enabled)
            updated.append(fid)
        else:
            if storage.update_flow_field(fid, "enabled", bool(enabled)):
                updated.append(fid)
                if enabled:
                    refreshed = storage.get_flow(fid)
                    if refreshed:
                        engine.schedule_flow(refreshed)
                else:
                    engine.unschedule_flow(fid)
                if topic:
                    companion_updates[topic] = bool(enabled)
            else:
                skipped.append(fid)

    if companion_updates:
        try:
            from hecos.core.proactive import (
                RuleConfig,
                get_proactive_engine,
                load_companion_config,
                save_companion_config,
            )
            cfg = load_companion_config()
            changed_cmp = False
            for topic, en in companion_updates.items():
                if topic in cfg.rules:
                    if bool(cfg.rules[topic].enabled) != bool(en):
                        cfg.rules[topic].enabled = bool(en)
                        changed_cmp = True
                else:
                    cfg.rules[topic] = RuleConfig(enabled=bool(en))
                    changed_cmp = True
            if changed_cmp:
                save_companion_config(cfg)
                eng = get_proactive_engine()
                eng.sync_sensors_with_config(cfg)
                eng._broadcast_status(cfg)
            else:
                try:
                    from hecos.core.flows_packs.builtin_companion import invalidate_core_companion_cache
                    invalidate_core_companion_cache()
                except Exception:
                    pass
        except Exception as exc:
            _log.warning(f"[Flows.API] Companion sync during toggle failed: {exc}")

    return updated, skipped, len(companion_updates)


# ── Live Radar Sci-Fi Sounds helpers ─────────────────────────────────────────
AUDIO_EXTS = (".wav", ".mp3", ".ogg", ".aac", ".flac", ".m4a")
DEFAULT_RADAR_SOUNDS = {
    "firing":     {"file": "button-click-1.wav",                "vol": 0.28, "gap": 240, "label": "Event Firing (Companion)"},
    "running":    {"file": "sci-fi-sweep-2522.wav",             "vol": 0.26, "gap": 650, "label": "Flow Started"},
    "delivered":  {"file": "bleep-confirmation-2520.wav",       "vol": 0.16, "gap": 380, "label": "Event Delivered"},
    "done":       {"file": "bleep-confirmation-2520.wav",       "vol": 0.16, "gap": 380, "label": "Flow Completed"},
    "error":      {"file": "electric-buzz-glitch-2594.wav",     "vol": 0.26, "gap": 600, "label": "Error Alert"},
    "aborted":    {"file": "electric-buzz-glitch-2594.wav",     "vol": 0.18, "gap": 600, "label": "Flow Aborted / Stopped"},
    "view":       {"file": "interface-option-select-2573.wav",  "vol": 0.18, "gap": 150, "label": "Switch View (Feed/Lamp/Brain/Bridge)"},
    "click":      {"file": "on-or-off-light-switch-tap-2585.wav", "vol": 0.24, "gap": 90,  "label": "Click Lamp / Neuron / Key"},
    "transition": {"file": "transition-slide-3120.wav",         "vol": 0.20, "gap": 280, "label": "Fullscreen / Pop-Out"},
    "chirp":      {"file": "item-chirp-3212.wav",               "vol": 0.18, "gap": 250, "label": "Secondary Chirp"},
}


def sound_dirs():
    """Return ordered list of default sound search directories."""
    return [
        os.path.join(HECOS_DIR, "assets", "sounds"),
        os.path.join(HECOS_DIR, "hpm", "libraries", "sounds_pack", "sounds"),
    ]


def resolve_sound_file(raw_path: str):
    """Resolve an audio file path (absolute, assets/sounds, sounds_pack, or root-relative)."""
    val = str(raw_path or "").strip()
    if not val or not val.lower().endswith(AUDIO_EXTS):
        return None
    if os.path.isabs(val):
        return val if os.path.isfile(val) else None
    for base in sound_dirs():
        cand = os.path.normpath(os.path.join(base, val))
        if os.path.isfile(cand):
            return cand
    root_cand = os.path.normpath(os.path.join(HECOS_DIR, "..", val))
    if os.path.isfile(root_cand):
        return root_cand
    return None


def get_saved_radar_sounds(cfg_mgr):
    cfg = cfg_mgr.reload() or {}
    saved = ((cfg.get("plugins") or {}).get("FLOWS") or {}).get("radar_sounds") or {}
    return saved if isinstance(saved, dict) else {}


def build_radar_sounds_payload(cfg_mgr):
    saved = get_saved_radar_sounds(cfg_mgr)
    out = {}
    for key, dflt in DEFAULT_RADAR_SOUNDS.items():
        ov = saved.get(key) if isinstance(saved.get(key), dict) else {}
        cur_file = str(ov.get("file") if ov.get("file") not in (None, "") else dflt["file"]).strip()
        try:
            cur_vol = max(0.0, min(1.0, float(ov.get("vol", dflt["vol"]))))
        except Exception:
            cur_vol = float(dflt["vol"])
        cur_enabled = bool(ov.get("enabled", True))
        resolved = resolve_sound_file(cur_file)
        is_custom = (cur_file != dflt["file"]) or (abs(cur_vol - float(dflt["vol"])) > 0.001) or (not cur_enabled)
        out[key] = {
            "key": key,
            "label": dflt["label"],
            "file": cur_file,
            "default_file": dflt["file"],
            "vol": round(cur_vol, 2),
            "default_vol": dflt["vol"],
            "enabled": cur_enabled,
            "gap": dflt["gap"],
            "exists": bool(resolved),
            "resolved_path": resolved or "",
            "is_custom": is_custom,
        }
    return out


def persist_radar_sounds(cfg_mgr, new_map: dict):
    if hasattr(cfg_mgr, "set"):
        cfg_mgr.set(new_map, "plugins", "FLOWS", "radar_sounds")
    else:
        cfg = cfg_mgr.reload() or {}
        cfg.setdefault("plugins", {}).setdefault("FLOWS", {})["radar_sounds"] = new_map
    if hasattr(cfg_mgr, "save"):
        cfg_mgr.save()
