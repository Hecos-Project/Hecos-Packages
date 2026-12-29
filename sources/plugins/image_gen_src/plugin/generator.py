"""
Plugin: Image Generation — Generator
Core generation loop: reads autonomous config, resolves params, builds prompt,
handles key rotation, retry logic, and delegates to the provider engine.
"""

import os

try:
    from hecos.core.logging import logger
    from hecos.core.i18n import translator
except ImportError:
    try:
        from hecos_sdk import logger
        from hecos.core.i18n import translator
    except ImportError:
        class _L:
            def _safe(self, prefix, *a):
                try:
                    print(prefix, *a)
                except Exception:
                    print(prefix, *[str(x).encode('ascii', 'replace').decode('ascii') for x in a])
            def info(self, *a): self._safe("[GENERATOR]", *a)
            def warning(self, *a): self._safe("[GENERATOR WARN]", *a)
            def error(self, *a): self._safe("[GENERATOR ERR]", *a)
            def debug(self, *a): pass
        logger = _L()
        class translator:
            @staticmethod
            def t(k, **kw): return k

try:
    from igen_config.config_manager import get_image_gen_config, save_image_gen_section, get_effective_config
except ImportError:
    from ..igen_config.config_manager import get_image_gen_config, save_image_gen_section, get_effective_config
from .dimensions import resolve_dimensions
from .prompt_engine import build_prompt
from .providers import generate_image as _engine_generate
from .providers.swarmui import SwarmUIProvider
from .local.launcher import SwarmUIBackendFailure


_RETRIABLE_SIGNALS = [
    "401", "403", "402", "429", "503", "500", "504",
    "CUDA out of memory", "Model is loading",
    "Rate limit reached", "You have reached your limit",
    "server is overloaded", "upstream request timeout",
    "timed out", "timeout",
]

def _is_retriable(err_msg: str) -> bool:
    import re
    # Check for HTTP status codes surrounded by word boundaries
    if re.search(r'\b(401|402|403|429|500|503|504)\b', err_msg):
        return True
    return any(sig.lower() in err_msg.lower() for sig in _RETRIABLE_SIGNALS[7:])


def _get_api_key(provider: str, pinned_key: str, configured_provider: str = "") -> str:
    """Tries KeyManager -> Hecos .env -> OS env."""

    km_provider = "gemini" if provider == "gemini_native" else provider

    try:
        from hecos.core.keys.key_manager import get_key_manager
        manager = get_key_manager()
        key = manager.get_key(km_provider)
        if key:
            logger.info(f"[GENERATOR] KeyManager returned key for {km_provider}")
            return key
    except ImportError:
        pass

    _ENV_KEY_MAP = {
        "gemini":        "GEMINI_API_KEY",
        "gemini_native": "GEMINI_API_KEY",
        "openai":        "OPENAI_API_KEY",
        "stability":     "STABILITY_API_KEY",
        "huggingface":   "HUGGINGFACE_API_KEY",
        "horde":         "HORDE_API_KEY",
    }
    env_var = _ENV_KEY_MAP.get(provider, "")
    if not env_var:
        return ""

    # Check OS env with _1, _2 support (Hecos loads .env into os.environ on startup)
    v = os.environ.get(env_var, "").strip()
    if v: return v
    for i in range(1, 10):
        v = os.environ.get(f"{env_var}_{i}", "").strip()
        if v: return v

    # Fallback: Read .env directly if running in isolated venv without dotenv
    import pathlib
    plugin_dir = pathlib.Path(__file__).parent.parent.parent
    env_candidates = [
        plugin_dir.parent / ".env",         # C:\Hecos\hecos\.env
        plugin_dir.parent.parent / ".env",  # C:\Hecos\.env (fallback)
    ]
    for env_path in env_candidates:
        if env_path.exists():
            try:
                for line in env_path.read_text(encoding="utf-8").splitlines():
                    line = line.strip()
                    if line.startswith("#") or "=" not in line: continue
                    k, v = line.split("=", 1)
                    k = k.strip()
                    v = v.split("#")[0].strip().strip('"').strip("'")
                    if k == env_var or k.startswith(env_var + "_"):
                        if v:
                            logger.info(f"[GENERATOR] Read key from .env file directly for {provider}")
                            return v
            except Exception as e:
                logger.error(f"[GENERATOR] Failed to read .env: {e}")
            break
    
    return ""


def _mark_exhausted(provider: str, api_key: str, err_msg: str) -> None:
    try:
        from hecos.core.keys.key_manager import get_key_manager
        manager = get_key_manager()
        if "401" in err_msg or "403" in err_msg:
            reason = "invalid"
            cooldown = 86400  # Disable until restart
        elif "402" in err_msg or "429" in err_msg:
            reason = "rate_limited"
            cooldown = 60.0
        else:
            reason = "server_overload"
            cooldown = 3600
        manager.mark_exhausted(provider, api_key, reason=reason, cooldown=cooldown)
    except Exception:
        pass


def run_generation(raw_prompt: str, provider_override: str = "", model_override: str = "", hf_server_override: str = "") -> str:
    meta_str = ""
    try:
        cfg = get_effective_config()

        provider    = provider_override.strip().lower() if provider_override else cfg.get("provider", "pollinations")
        provider    = provider.replace("-", "_")
        if provider == "pollination": provider = "pollinations"
        if provider in ("swarm", "local_swarmui", "swarm_ui", "local"): provider = "swarmui"

        cloud_enabled = cfg.get("cloud_enabled", False)
        if not cloud_enabled and provider != "swarmui":
            notice = (
                f"⚠️ **Cloud Providers disabled (`{provider}`)**.\n"
                "- In **Image Gen** settings the *Enable Cloud Providers* option is disabled.\n"
                "- Enable Cloud providers or select **SwarmUI (Local Backend)**."
            )
            return (
                f"[[IGEN_ALERT]]\n{notice}\n[[/IGEN_ALERT]]\n\n"
                "[SYSTEM: FATAL_BACKEND_ERROR — Cloud providers are disabled in Image Gen settings. "
                "DO NOT call /img or IMAGE_GEN again in this turn. Inform the user directly with the message above.]"
            )

        model       = model_override.strip() if model_override else cfg.get("model", "flux")
        hf_provider = hf_server_override.strip() if hf_server_override else cfg.get("hf_provider", "hf-inference")
        aspect_ratio = cfg.get("aspect_ratio", "1:1")
        width       = int(cfg.get("width",  1024))
        height      = int(cfg.get("height", 1024))
        seed        = int(cfg.get("seed", -1))
        
        if seed < 0:
            import random
            seed = random.randint(1, 2147483647)
        
        # Persist the concrete seed used so the UI can offer 'Reuse Last Seed'
        try:
            save_image_gen_section({"last_seed": seed})
        except Exception as _e:
            logger.debug(f"[GENERATOR] Failed to persist last_seed: {_e}")
            
        sampler     = cfg.get("sampler", "euler_a")
        scheduler   = cfg.get("scheduler", "euler")
        pinned_key  = cfg.get("api_key", "").strip()

        neg_enabled = cfg.get("enable_negative_prompt", True)
        neg_prompt  = cfg.get("negative_prompt", "") if neg_enabled else ""
        guidance    = float(cfg.get("guidance_scale", 7.5))
        steps       = int(cfg.get("num_inference_steps", 30))

        optimize_flux       = cfg.get("optimize_for_flux", True)
        flux_instructions   = cfg.get("flux_refiner_instructions",
            "Convert keywords into a descriptive natural language paragraph for Flux.")
        auto_enrich         = cfg.get("auto_enrich", True)
        enrich_keywords     = cfg.get("enrich_keywords", "")
        style               = cfg.get("style", "none")
        show_meta_chat      = cfg.get("show_metadata_in_chat", False)

        # ── Horde-specific config ─────────────────────────────────────────────
        horde_api_key         = cfg.get("horde_api_key", "").strip()
        horde_nsfw            = cfg.get("horde_nsfw", True)
        horde_worker_blacklist = cfg.get("horde_worker_blacklist", "")

        # ── SwarmUI-specific config ───────────────────────────────────────────
        vae                   = cfg.get("vae", "")
        loras                 = cfg.get("loras", [])
        try:
            flux_guidance_scale = float(cfg.get("flux_guidance_scale", -1.0))
        except (TypeError, ValueError):
            flux_guidance_scale = -1.0
        try:
            sigma_shift = float(cfg.get("sigma_shift", -1.0))
        except (TypeError, ValueError):
            sigma_shift = -1.0

        if provider_override or model_override or hf_server_override:
            logger.info(f"[GENERATOR] Active override -> provider={provider}, model={model}, hf_provider={hf_provider}")

        final_width, final_height = resolve_dimensions(aspect_ratio, width, height)
        logger.info(f"[GENERATOR] Aspect ratio '{aspect_ratio}' -> {final_width}x{final_height}")

        if show_meta_chat:
            meta_parts = []
            active_preset_name = (cfg.get("active_preset") or "").strip()
            if active_preset_name:
                meta_parts.append(f"Preset: `{active_preset_name}`")
            meta_parts.extend([
                f"Provider: `{provider}`",
                f"Model: `{model}`",
                f"Size: `{final_width}x{final_height}`",
                f"Seed: `{seed}`",
                f"CFG: `{guidance}`",
                f"Steps: `{steps}`",
                f"Sampler: `{sampler}`",
                f"Scheduler: `{scheduler}`",
            ])
            if provider == "swarmui" and flux_guidance_scale >= 0.0:
                meta_parts.append(f"FluxGuidance: `{flux_guidance_scale}`")
            if provider == "swarmui" and sigma_shift >= 0.0:
                meta_parts.append(f"SigmaShift: `{sigma_shift}`")
            if vae:
                meta_parts.append(f"VAE: `{vae}`")
            if loras:
                meta_parts.append(f"LoRAs: `{', '.join(str(x) for x in loras)}`")
            if provider == "huggingface":
                meta_parts.append(f"HF Server: `{hf_provider}`")
            meta_str = f"\n\n> **[Image Gen Config]** " + ", ".join(meta_parts)

        final_prompt = build_prompt(
            raw_prompt=raw_prompt, style=style, auto_enrich=auto_enrich,
            enrich_keywords=enrich_keywords, model=model, optimize_for_flux=optimize_flux,
            flux_instructions=flux_instructions,
        )

        # For SwarmUI, do not retry 5 times on failure because launcher.ensure_running already handles startup & polling
        max_attempts = 1 if provider == "swarmui" else 5
        last_error   = None
        current_pinned = pinned_key

        for attempt in range(1, max_attempts + 1):
            # Pass the globally configured provider so pinned_key is only used for that provider
            api_key = _get_api_key(provider, current_pinned, configured_provider=cfg.get("provider", ""))

            if not api_key and provider not in ("pollinations", "airforce", "horde", "swarmui"):
                msg = (f"No API key available for '{provider}'. "
                       "Add at least one valid key in Key Manager or configuration.")
                if last_error:
                    raise last_error
                raise Exception(msg)

            try:
                logger.info(f"[GENERATOR] Attempt {attempt}/{max_attempts} — {provider}/{model} (hf_server={hf_provider})")
                filename = _engine_generate(
                    prompt=final_prompt, provider=provider, model=model,
                    width=final_width, height=final_height, api_key=api_key,
                    negative_prompt=neg_prompt, guidance_scale=guidance,
                    num_inference_steps=steps, seed=seed, sampler=sampler, scheduler=scheduler,
                    hf_provider=hf_provider,
                    horde_nsfw=horde_nsfw,
                    horde_worker_blacklist=horde_worker_blacklist,
                    vae=vae,
                    loras=loras,
                    flux_guidance_scale=flux_guidance_scale,
                    sigma_shift=sigma_shift,
                )

                html_src = f"/api/images/{filename}"
                clean_prompt = final_prompt.strip()
                if len(clean_prompt) > 250:
                    clean_prompt = clean_prompt[:247] + "..."
                try:
                    from hecos.core.events import bus as event_bus
                    event_bus.emit(
                        "image_gen.generated",
                        payload={
                            "filename": str(filename),
                            "provider": str(provider),
                            "model": str(model),
                            "prompt": str(raw_prompt or "")[:200],
                        },
                        source="HPM_IMAGE_GEN",
                        severity="info",
                        offline_safe=False,
                    )
                except Exception:
                    pass
                prefix = f"🎨 Generated image for: {clean_prompt}"
                autostart_note = ""
                if provider == "swarmui" and getattr(SwarmUIProvider, "last_autostart_notice", ""):
                    autostart_note = f"\n\n> 🖥️ **[SwarmUI Auto-Start]** {SwarmUIProvider.last_autostart_notice}"

                system_instruction = f"[SYSTEM: SUCCESS. The image has been generated at '{html_src}'. If this was the last requested action, output your final text response to the user. If you are generating a document (e.g. with DOCS__generate_pdf) or this image is part of a multi-step workflow, proceed to call the next required tool now. DO NOT call IMAGE_GEN again with the same prompt."
                if meta_str:
                    system_instruction += " You MUST include the [Image Gen Config] string verbatim in your response so the user can see it."
                system_instruction += "]"
                
                return f"{prefix}{autostart_note}\n\n[[IMG:{filename}]]\n<!-- HTML_SRC: {html_src} | To embed in HTML use: <img src=\"{html_src}\"> -->{meta_str}\n\n{system_instruction}"

            except SwarmUIBackendFailure:
                # Non-retriable local SwarmUI failure — break immediately
                raise
            except Exception as e:
                last_error = e
                err_msg = str(e)
                if attempt < max_attempts and _is_retriable(err_msg):
                    logger.warning(f"[GENERATOR] Retriable error on attempt {attempt}: {err_msg}")
                    _mark_exhausted(provider, api_key, err_msg)
                    current_pinned = ""
                    continue
                raise

        raise last_error or Exception("Max generation attempts reached without success.")

    except SwarmUIBackendFailure as s_err:
        logger.error(f"[GENERATOR] SwarmUI backend error [{s_err.status_code}]: {s_err}")
        notice_body = s_err.user_notice or str(s_err)
        try:
            from hecos.core.events import bus as event_bus
            event_bus.emit(
                "image_gen.failed",
                payload={
                    "provider": "swarmui",
                    "model": str(locals().get("model", "")),
                    "error": str(notice_body)[:300],
                },
                source="HPM_IMAGE_GEN",
                severity="important",
                offline_safe=True,
            )
        except Exception:
            pass
        return (
            f"[[IGEN_ALERT]]\n{notice_body}\n[[/IGEN_ALERT]]\n\n"
            f"[SYSTEM: FATAL_BACKEND_ERROR ({s_err.status_code}) — SwarmUI local backend could NOT generate the image: "
            f"{notice_body}. DO NOT call /img or IMAGE_GEN again in this turn! "
            f"Explain clearly to the user why SwarmUI failed (e.g. not installed, closed, or failed to start) without making up excuses.]"
        )

    except Exception as e:
        logger.error(f"[GENERATOR] Generation failed: {e}")
        err_str = str(e)
        if "Artist" not in err_str:
            provider_name = cfg.get("provider", "unknown").capitalize() if "cfg" in dir() else "Unknown"
            err_str = f"Artist [{provider_name}] rejected: {err_str}"
        try:
            from hecos.core.events import bus as event_bus
            event_bus.emit(
                "image_gen.failed",
                payload={
                    "provider": str(locals().get("provider", "unknown")),
                    "model": str(locals().get("model", "")),
                    "error": str(err_str)[:300],
                },
                source="HPM_IMAGE_GEN",
                severity="important",
                offline_safe=True,
            )
        except Exception:
            pass
        return (
            f"[[IGEN_ALERT]]\n⚠️ **Image generation failed:** {err_str}\n[[/IGEN_ALERT]]\n\n"
            f"[SYSTEM: FATAL_BACKEND_ERROR — {err_str}. DO NOT call /img or IMAGE_GEN again in this turn. Inform the user.{meta_str}]"
        )
