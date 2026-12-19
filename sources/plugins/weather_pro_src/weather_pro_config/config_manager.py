"""
weather_pro package — Config Manager (Pydantic + TOML + Routing Override Sync)
Reads/writes weather_pro_config/weather_pro.toml using HPMBaseConfigManager
and syncs hecos/hpm/weather_pro/routing_override.yaml for RoutingManager.
"""
from __future__ import annotations

from pathlib import Path
from typing import Literal, Optional
from pydantic import BaseModel, ConfigDict, Field

try:
    from hecos.core.logging import logger
    from hecos.core.package_manager.config import HPMBaseConfigManager
except ImportError:
    class _L:
        def info(self, *a):    print("[WEATHER_PRO CONFIG]", *a)
        def error(self, *a):   print("[WEATHER_PRO CONFIG ERR]", *a)
        def warning(self, *a): print("[WEATHER_PRO CONFIG WARN]", *a)
    logger = _L()
    class HPMBaseConfigManager:
        pass

try:
    from hecos.hpm.weather_pro.defaults import (
        DEFAULT_WEATHER_PRO_ANTI_HALLUCINATION_PROMPT,
        DEFAULT_WEATHER_PRO_ROUTING_OVERRIDE,
    )
except ImportError:
    from ..defaults import (  # type: ignore[import-not-found]
        DEFAULT_WEATHER_PRO_ANTI_HALLUCINATION_PROMPT,
        DEFAULT_WEATHER_PRO_ROUTING_OVERRIDE,
    )


LocationMode = Literal["auto_profile", "custom", "ip_only"]
UnitsMode = Literal["celsius", "fahrenheit"]
WidgetLanguageMode = Literal[
    "auto", "en", "it", "es", "fr", "de", "pt", "ru", "ar", "zh", "ja", "ko", "hi", "th", "vi", "id"
]


class WeatherProConfig(BaseModel):
    model_config = ConfigDict(extra="ignore")

    enabled: bool = True
    lazy_load: bool = False
    location_mode: LocationMode = "auto_profile"
    default_city: str = ""
    units: UnitsMode = "celsius"
    forecast_days: int = Field(default=10, ge=7, le=14)
    widget_language: WidgetLanguageMode = "auto"
    routing_override_enabled: bool = True
    routing_override_prompt: str = Field(default=DEFAULT_WEATHER_PRO_ROUTING_OVERRIDE)
    anti_hallucination_guard_enabled: bool = True
    anti_hallucination_prompt: str = Field(default=DEFAULT_WEATHER_PRO_ANTI_HALLUCINATION_PROMPT)


_THIS_DIR = Path(__file__).parent.resolve()
_PKG_DIR = _THIS_DIR.parent.resolve()
_CONFIG_FILE = _THIS_DIR / "weather_pro.toml"
_ROUTING_OVERRIDE_FILE = _PKG_DIR / "routing_override.yaml"

_manager = None
if hasattr(HPMBaseConfigManager, "get"):
    _manager = HPMBaseConfigManager(WeatherProConfig, _CONFIG_FILE, "weather_pro")


def sync_weather_pro_routing_override_yaml(cfg: Optional[dict] = None) -> bool:
    """Writes hecos/hpm/weather_pro/routing_override.yaml from weather_pro config."""
    try:
        import yaml

        if cfg is None:
            cfg = get_weather_pro_config()
        enabled = bool(cfg.get("routing_override_enabled", True))
        instruction = str(
            cfg.get("routing_override_prompt") or DEFAULT_WEATHER_PRO_ROUTING_OVERRIDE
        ).strip()
        payload = {
            "enabled": enabled,
            "instruction": instruction,
        }
        _ROUTING_OVERRIDE_FILE.write_text(
            yaml.safe_dump(payload, allow_unicode=True, sort_keys=False),
            encoding="utf-8",
        )
        return True
    except Exception as e:
        logger.warning("WEATHER_PRO", f"Failed syncing routing_override.yaml: {e}")
        return False


def get_config() -> dict:
    """Returns the full weather_pro config dict."""
    if _manager:
        obj = _manager.get()
        return {"weather_pro": obj.model_dump(mode="json")}
    return {"weather_pro": WeatherProConfig().model_dump(mode="json")}


def get_weather_pro_config() -> dict:
    """Returns just the [weather_pro] section."""
    return get_config().get("weather_pro", {})


def save_config(data: dict) -> bool:
    """Saves the full config dict to weather_pro.toml and syncs routing_override.yaml."""
    if _manager and isinstance(data, dict) and "weather_pro" in data:
        try:
            obj = WeatherProConfig.model_validate(data["weather_pro"])
            ok = _manager.save(obj)
            if ok:
                sync_weather_pro_routing_override_yaml(obj.model_dump(mode="json"))
            return ok
        except Exception as e:
            logger.error("WEATHER_PRO", f"Validation error on save: {e}")
            return False
    return False


def save_weather_pro_section(section: dict) -> bool:
    """Saves just the [weather_pro] section, merging with existing config."""
    if not _manager:
        return False
    current = _manager.get().model_dump(mode="json")
    current.update(section)
    try:
        obj = WeatherProConfig.model_validate(current)
        ok = _manager.save(obj)
        if ok:
            sync_weather_pro_routing_override_yaml(obj.model_dump(mode="json"))
        return ok
    except Exception as e:
        logger.error("WEATHER_PRO", f"Validation error on merge: {e}")
        return False
