"""
image_gen package — Config Manager (Pydantic + TOML)
Reads/writes the package's own image_gen.toml.
Fully autonomous: no hecos.core dependency.
"""
import os
import sys
from pathlib import Path
from typing import Any, Dict
from pydantic import BaseModel, Field

try:
    import tomllib                         # Python 3.11+
except ImportError:
    try:
        import tomli as tomllib            # pip install tomli
    except ImportError:
        tomllib = None                     # type: ignore

try:
    import tomli_w                         # pip install tomli-w
    _HAS_TOMLI_W = True
except ImportError:
    _HAS_TOMLI_W = False

try:
    from hecos.core.logging import logger
except ImportError:
    class _L:
        def info(self, *a):  print("[IMAGE_GEN_CONFIG]", *a)
        def debug(self, *a): pass
        def error(self, *a): print("[IMAGE_GEN_CONFIG ERR]", *a)
    logger = _L()


# -- Local config sub-model --------------------------------------------------

class LocalConfig(BaseModel):
    enabled: bool = True
    url: str = "http://localhost:7801"
    host: str = "http://localhost:7801"
    backend: str = "swarmui"
    timeout: int = 120
    auto_discover_models: bool = True
    default_model: str = ""
    auth_token: str = ""
    install_path: str = ""
    auto_start: bool = True
    startup_timeout: int = 90


class ImageGenConfig(BaseModel):
    # -- Core ----------------------------------------------------------------
    enabled: bool = True
    provider: str = "pollinations"
    model: str = "flux"
    nologo: bool = True
    api_key: str = ""
    api_key_comment: str = ""
    hf_provider: str = "hf-inference"

    # -- Dimensions ----------------------------------------------------------
    aspect_ratio: str = "1:1"
    width: int = 1024
    height: int = 1024

    # -- Sampling ------------------------------------------------------------
    seed: int = -1
    last_seed: int = -1
    sampler: str = "euler"
    scheduler: str = "simple"
    guidance_scale: float = 0.0
    num_inference_steps: int = 4
    flux_guidance_scale: float = -1.0       # -1.0 = Model default/auto; >=0 overrides SwarmUI fluxguidancescale
    sigma_shift: float = -1.0               # -1.0 = Model default/auto; >=0 overrides SwarmUI sigmashift

    # -- Negative Prompt -----------------------------------------------------
    enable_negative_prompt: bool = False
    negative_prompt: str = ""

    # -- Prompt Enhancement --------------------------------------------------
    auto_enrich: bool = False
    enrich_keywords: str = ""
    style: str = "none"
    optimize_for_flux: bool = True
    vae: str = ""                           # Selected VAE
    loras: list = Field(default_factory=list) # Selected LoRAs (names)
    flux_refiner_instructions: str = (
        "Convert keywords into a descriptive natural language paragraph for Flux. "
        "Output ONLY the optimised prompt, no preamble."
    )

    # -- Debug / Chat Options ------------------------------------------------
    show_metadata_in_chat: bool = True

    # -- Preset System -------------------------------------------------------
    presets: Dict[str, Any] = Field(default_factory=dict)
    active_preset: str = ""
    # Which user preset should be auto-loaded at startup (empty = none)
    default_preset: str = ""

    # -- Legacy Profiles (kept for migration, superseded by default_preset) --
    profiles: Dict[str, Any] = Field(default_factory=dict)
    default_profile: str = ""

    # -- Custom Models -------------------------------------------------------
    custom_hf_models: list = Field(default_factory=list)

    # -- Horde ---------------------------------------------------------------
    horde_api_key: str = ""
    horde_nsfw: bool = True
    horde_worker_blacklist: str = ""     # Comma-separated worker names to exclude

    # -- Cloud ---------------------------------------------------------------
    cloud_enabled: bool = False
    routing_override: str = ""

    # -- Transparent Anti-Hallucination & Limits -----------------------------
    anti_hallucination_guard_enabled: bool = True
    anti_hallucination_prompt: str = (
        "[SYSTEM GUARD — IMAGE_GEN]: The user asked for one or more images/photos "
        "(or your reply implied images were generated/sent), but NO `IMAGE_GEN__generate_image` "
        "tool call or `/img` command was executed in this turn — so NO image actually exists!\n"
        "Do NOT claim you generated or sent images in plain text, and NEVER invent fake file paths or URLs.\n"
        "Invoke `IMAGE_GEN__generate_image(prompt=...)` (leaving `provider` and `model` empty so the active preset is used) "
        "OR emit `/img <detailed visual prompt>` on its own line NOW."
    )
    trigger_phrases: str = (
        "foto, fotografie, fotografia, immagine, immagini, selfie, ritratto, ritratti, "
        "illustrazione, illustrazioni, disegno, disegni, scatto, scatti, "
        "photo, photos, picture, pictures, image, images, portrait, portraits, "
        "mandami una foto, fammi una foto, generami una foto, fammi vedere una foto"
    )
    default_per_turn_limit: int = 1
    max_images_per_turn: int = 20

    # -- Local Generation ----------------------------------------------------
    local: Dict[str, Any] = Field(default_factory=lambda: LocalConfig().model_dump(mode='json'))


_THIS_DIR = Path(__file__).parent.resolve()

# Dynamically locate Hecos data directory to ensure config survives reinstalls
try:
    import hecos
    _HECOS_ROOT = Path(hecos.__file__).parent
    _DATA_DIR = _HECOS_ROOT / "data"
    _DATA_DIR.mkdir(parents=True, exist_ok=True)
    _CONFIG_FILE = _DATA_DIR / "image_gen.toml"
except Exception:
    # Fallback for standalone/dev environments
    _CONFIG_FILE = _THIS_DIR / "image_gen.toml"

_ROOT_KEY = "image_gen"


def _read_toml() -> dict:
    """Read the TOML config file directly, return the root dict."""
    if not _CONFIG_FILE.exists():
        defaults = ImageGenConfig().model_dump(mode='json')
        try:
            if _HAS_TOMLI_W:
                _CONFIG_FILE.parent.mkdir(parents=True, exist_ok=True)
                _CONFIG_FILE.write_bytes(tomli_w.dumps({_ROOT_KEY: defaults}).encode("utf-8"))
                logger.info("[IMAGE_GEN_CONFIG] Default config created.")
        except Exception:
            pass
        return defaults
    try:
        raw = tomllib.loads(_CONFIG_FILE.read_bytes().decode("utf-8"))
        return raw.get(_ROOT_KEY, {})
    except Exception as e:
        logger.error(f"[IMAGE_GEN_CONFIG] Failed to read config: {e}")
        return {}


def _write_toml(section: dict) -> bool:
    """Write just the image_gen section to the TOML file."""
    if not _HAS_TOMLI_W:
        logger.error("[IMAGE_GEN_CONFIG] tomli_w not available, cannot save.")
        return False
    try:
        existing = {}
        if _CONFIG_FILE.exists():
            try:
                existing = tomllib.loads(_CONFIG_FILE.read_bytes().decode("utf-8"))
            except Exception:
                existing = {}
        existing[_ROOT_KEY] = section
        _CONFIG_FILE.write_bytes(tomli_w.dumps(existing).encode("utf-8"))
        logger.debug("[IMAGE_GEN_CONFIG] Config saved.")
        return True
    except Exception as e:
        logger.error(f"[IMAGE_GEN_CONFIG] Failed to save config: {e}")
        return False


def get_config() -> dict:
    """Returns the full image_gen config dict."""
    raw = _read_toml()
    try:
        local_defaults = LocalConfig().model_dump(mode='json')
        if isinstance(raw.get("local"), dict):
            local_defaults.update(raw["local"])
        raw["local"] = local_defaults
        obj = ImageGenConfig.model_validate(raw)
    except Exception:
        obj = ImageGenConfig()
    return {_ROOT_KEY: obj.model_dump(mode='json')}


def get_image_gen_config() -> dict:
    """Returns just the [image_gen] section."""
    return get_config().get(_ROOT_KEY, {})


def _strip_nones(obj: Any) -> Any:
    """Recursively remove None values (TOML does not support null)."""
    if isinstance(obj, dict):
        return {k: _strip_nones(v) for k, v in obj.items() if v is not None}
    if isinstance(obj, list):
        return [_strip_nones(item) for item in obj if item is not None]
    return obj


def save_config(data: dict) -> bool:
    """Saves the full config dict to image_gen.toml."""
    if _ROOT_KEY not in data:
        return False
    try:
        incoming = _strip_nones(dict(data[_ROOT_KEY]))
        existing_local = LocalConfig().model_dump(mode='json')
        existing_local.update(get_image_gen_config().get("local", {}) or {})
        if "local" in incoming and isinstance(incoming["local"], dict):
            existing_local.update(incoming["local"])
        incoming["local"] = existing_local
        obj = ImageGenConfig.model_validate(incoming)
        return _write_toml(_strip_nones(obj.model_dump(mode='json')))
    except Exception as e:
        logger.error(f"[IMAGE_GEN_CONFIG] Validation error on save: {e}")
        return False


def save_image_gen_section(section: dict) -> bool:
    """Saves just the [image_gen] section, merging with existing config."""
    current = get_image_gen_config()
    clean_section = _strip_nones(dict(section))
    if "local" in clean_section and isinstance(clean_section["local"], dict):
        merged_local = current.get("local", {}).copy()
        merged_local.update(clean_section["local"])
        clean_section["local"] = merged_local
    current.update(clean_section)
    try:
        obj = ImageGenConfig.model_validate(current)
        return _write_toml(_strip_nones(obj.model_dump(mode='json')))
    except Exception as e:
        logger.error(f"[IMAGE_GEN_CONFIG] Validation error on merge: {e}")
        return False


# -- Keys captured in a full snapshot ----------------------------------------

_SNAPSHOT_KEYS = [
    "provider", "model", "hf_provider", "aspect_ratio", "width", "height",
    "seed", "sampler", "scheduler", "guidance_scale", "num_inference_steps",
    "flux_guidance_scale", "sigma_shift",
    "enable_negative_prompt", "negative_prompt", "auto_enrich",
    "enrich_keywords", "style", "nologo", "optimize_for_flux",
    "flux_refiner_instructions",
    "show_metadata_in_chat", "vae", "loras",
    "cloud_enabled", "horde_nsfw", "horde_worker_blacklist",
    "routing_override",
    "anti_hallucination_guard_enabled", "anti_hallucination_prompt",
    "trigger_phrases", "default_per_turn_limit", "max_images_per_turn",
]

_PROFILE_KEYS = _SNAPSHOT_KEYS  # backward-compat alias

# Process-wide guard (shared across both 'igen_config.config_manager' and
# 'hpm.image_gen.igen_config.config_manager' module aliases!) so the startup
# default_preset is applied ONCE on boot and never clobbers live edits later.
_BOOT_DEFAULT_APPLIED = False


def _is_boot_default_applied() -> bool:
    return bool(_BOOT_DEFAULT_APPLIED or getattr(sys, "_hecos_igen_boot_default_applied", False))


def _mark_boot_default_applied(applied: bool = True) -> None:
    global _BOOT_DEFAULT_APPLIED
    _BOOT_DEFAULT_APPLIED = applied
    try:
        setattr(sys, "_hecos_igen_boot_default_applied", applied)
    except Exception:
        pass


def _resolve_preset_by_name(name: str, cfg: dict | None = None) -> dict | None:
    """Resolve a preset by name across BOTH user presets and built-in presets."""
    if not name:
        return None
    if cfg is None:
        cfg = get_image_gen_config()
    user_presets = cfg.get("presets", {}) or {}
    if name in user_presets and isinstance(user_presets[name], dict):
        return user_presets[name]
    try:
        from plugin.presets import BUILTIN_PRESETS
    except ImportError:
        try:
            from ..plugin.presets import BUILTIN_PRESETS
        except ImportError:
            BUILTIN_PRESETS = {}
    if name in BUILTIN_PRESETS and isinstance(BUILTIN_PRESETS[name], dict):
        return BUILTIN_PRESETS[name]
    return None


def get_factory_defaults() -> dict:
    """Return clean default generation parameters for the Reset button."""
    current = get_image_gen_config()
    defaults = ImageGenConfig().model_dump(mode='json')
    # Respect current cloud_enabled setting so local-only users stay on SwarmUI
    cloud_enabled = bool(current.get("cloud_enabled", False))
    defaults["cloud_enabled"] = cloud_enabled
    if not cloud_enabled:
        defaults["provider"] = "swarmui"
        defaults["model"] = "FLUX.1-schnell"
    return {k: defaults[k] for k in _SNAPSHOT_KEYS if k in defaults}


# -- Default Preset ----------------------------------------------------------

def get_default_preset() -> str:
    """Returns the name of the preset auto-loaded at startup."""
    return get_image_gen_config().get("default_preset", "")


def set_default_preset(name: str) -> bool:
    """Mark a preset (built-in or custom) as the default auto-loaded at startup. Empty clears."""
    cfg = get_image_gen_config()
    clean_name = (name or "").strip()
    if clean_name and _resolve_preset_by_name(clean_name, cfg) is None:
        logger.error(f"[IMAGE_GEN_CONFIG] Cannot set unknown preset '{clean_name}' as default.")
        return False
    cfg["default_preset"] = clean_name
    _mark_boot_default_applied(True)
    try:
        obj = ImageGenConfig.model_validate(cfg)
        ok = _write_toml(_strip_nones(obj.model_dump(mode='json')))
        if ok:
            logger.info(f"[IMAGE_GEN_CONFIG] Default preset set to '{clean_name or '(none)'}'.")
        return ok
    except Exception as e:
        logger.error(f"[IMAGE_GEN_CONFIG] Failed setting default preset: {e}")
        return False


# -- Effective Config (applies default preset once on startup) ---------------

def get_effective_config(force_apply_default: bool = False) -> dict:
    """Returns active image_gen config.
    On first access after process startup (or when force_apply_default=True),
    loads the configured default_preset (built-in or custom) into active config
    so startup defaults work without clobbering live edits made later in the session.
    """
    cfg = get_image_gen_config()

    if not _is_boot_default_applied() or force_apply_default:
        _mark_boot_default_applied(True)
        default_preset_name = (cfg.get("default_preset") or "").strip()
        if default_preset_name:
            preset = _resolve_preset_by_name(default_preset_name, cfg)
            if preset:
                # Reset list/optional keys not present in built-in presets before merging
                cfg.setdefault("vae", "")
                cfg.setdefault("loras", [])
                for key in _SNAPSHOT_KEYS:
                    if key in preset:
                        # Never overwrite a valid saved model with an empty string
                        if key == "model" and not str(preset[key] or "").strip():
                            continue
                        cfg[key] = preset[key]
                cfg["active_preset"] = default_preset_name
                try:
                    obj = ImageGenConfig.model_validate(cfg)
                    _write_toml(_strip_nones(obj.model_dump(mode='json')))
                except Exception:
                    pass
                logger.debug(f"[IMAGE_GEN_CONFIG] Applied startup default preset '{default_preset_name}'.")
                return cfg

        # Legacy fallback: default_profile
        default_profile_name = (cfg.get("default_profile") or "").strip()
        if default_profile_name:
            profile = (cfg.get("profiles") or {}).get(default_profile_name)
            if profile:
                for key in _SNAPSHOT_KEYS:
                    if key in profile:
                        cfg[key] = profile[key]
                logger.debug(f"[IMAGE_GEN_CONFIG] Applied legacy default profile '{default_profile_name}'.")

    return cfg


# -- Legacy Profile API (kept for backward compat) ---------------------------

def list_profiles() -> list:
    cfg = get_image_gen_config()
    profiles = cfg.get("profiles", {})
    default = cfg.get("default_profile", "")
    return [
        {"name": name, "is_default": (name == default)}
        for name in sorted(profiles.keys())
    ]


def save_profile(name: str, snapshot: dict) -> bool:
    if not name or not name.strip():
        return False
    name = name.strip()
    filtered = {k: v for k, v in snapshot.items() if k in _PROFILE_KEYS}
    cfg = get_image_gen_config()
    profiles = cfg.get("profiles", {})
    profiles[name] = filtered
    cfg["profiles"] = profiles
    try:
        obj = ImageGenConfig.model_validate(cfg)
        ok = _write_toml(obj.model_dump(mode='json'))
        if ok:
            logger.info(f"[IMAGE_GEN_CONFIG] Profile '{name}' saved.")
        return ok
    except Exception as e:
        logger.error(f"[IMAGE_GEN_CONFIG] Failed saving profile '{name}': {e}")
        return False


def load_profile(name: str) -> dict | None:
    cfg = get_image_gen_config()
    return cfg.get("profiles", {}).get(name)


def delete_profile(name: str) -> bool:
    cfg = get_image_gen_config()
    profiles = cfg.get("profiles", {})
    if name not in profiles:
        return False
    del profiles[name]
    cfg["profiles"] = profiles
    if cfg.get("default_profile", "") == name:
        cfg["default_profile"] = ""
    try:
        obj = ImageGenConfig.model_validate(cfg)
        ok = _write_toml(obj.model_dump(mode='json'))
        if ok:
            logger.info(f"[IMAGE_GEN_CONFIG] Profile '{name}' deleted.")
        return ok
    except Exception as e:
        logger.error(f"[IMAGE_GEN_CONFIG] Failed deleting profile '{name}': {e}")
        return False


def set_default_profile(name: str) -> bool:
    cfg = get_image_gen_config()
    if name and name not in cfg.get("profiles", {}):
        return False
    cfg["default_profile"] = name
    try:
        obj = ImageGenConfig.model_validate(cfg)
        ok = _write_toml(obj.model_dump(mode='json'))
        if ok:
            logger.info(f"[IMAGE_GEN_CONFIG] Default profile set to '{name or '(none)'}'.")
        return ok
    except Exception as e:
        logger.error(f"[IMAGE_GEN_CONFIG] Failed setting default profile: {e}")
        return False
