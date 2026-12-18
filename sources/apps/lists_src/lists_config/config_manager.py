"""
lists package — Config Manager (Pydantic + TOML + Routing Override Sync)
Reads/writes the package's own lists.toml using Hecos HPMBaseConfigManager
and syncs hecos/hpm/lists/routing_override.yaml for RoutingManager.
"""
from pathlib import Path
from typing import Optional
from pydantic import BaseModel, Field

try:
    from hecos.core.logging import logger
    from hecos.core.package_manager.config import HPMBaseConfigManager
except ImportError:
    class _L:
        def info(self, *a):    print("[LISTS CONFIG]", *a)
        def error(self, *a):   print("[LISTS CONFIG ERR]", *a)
        def warning(self, *a): print("[LISTS CONFIG WARN]", *a)
    logger = _L()
    class HPMBaseConfigManager:
        pass

from hecos.hpm.lists.defaults import (
    DEFAULT_LISTS_ANTI_HALLUCINATION_PROMPT,
    DEFAULT_LISTS_ROUTING_OVERRIDE,
)


class ListsConfig(BaseModel):
    enabled: bool = True
    lazy_load: bool = False
    default_icon: str = "📋"
    max_items_per_list: int = 500
    max_lists: int = 50
    show_completed: bool = True
    export_folder: str = ""
    voice_auto_add: bool = False
    voice_split_items: bool = True
    voice_language: str = "auto"
    routing_override_enabled: bool = True
    routing_override_prompt: str = Field(default=DEFAULT_LISTS_ROUTING_OVERRIDE)
    anti_hallucination_guard_enabled: bool = True
    anti_hallucination_prompt: str = Field(default=DEFAULT_LISTS_ANTI_HALLUCINATION_PROMPT)


_THIS_DIR    = Path(__file__).parent.resolve()
_PKG_DIR     = _THIS_DIR.parent.resolve()
_CONFIG_FILE = _THIS_DIR / "lists.toml"
_ROUTING_OVERRIDE_FILE = _PKG_DIR / "routing_override.yaml"

_manager = None
if hasattr(HPMBaseConfigManager, "get"):
    _manager = HPMBaseConfigManager(ListsConfig, _CONFIG_FILE, "lists")


def sync_lists_routing_override_yaml(cfg: Optional[dict] = None) -> bool:
    """Writes hecos/hpm/lists/routing_override.yaml from lists config."""
    try:
        import yaml

        if cfg is None:
            cfg = get_lists_config()
        enabled = bool(cfg.get("routing_override_enabled", True))
        instruction = str(
            cfg.get("routing_override_prompt") or DEFAULT_LISTS_ROUTING_OVERRIDE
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
        logger.warning(f"[LISTS] Failed syncing routing_override.yaml: {e}")
        return False


def get_config() -> dict:
    """Returns the full lists config dict for backwards compatibility."""
    if _manager:
        obj = _manager.get()
        return {"lists": obj.model_dump(mode='json')}
    return {"lists": ListsConfig().model_dump(mode='json')}


def get_lists_config() -> dict:
    """Returns just the [lists] section."""
    return get_config().get("lists", {})


def save_config(data: dict) -> bool:
    """Saves the full config dict to lists.toml and syncs routing_override.yaml."""
    if _manager and "lists" in data:
        try:
            obj = ListsConfig.model_validate(data["lists"])
            ok = _manager.save(obj)
            if ok:
                sync_lists_routing_override_yaml(obj.model_dump(mode='json'))
            return ok
        except Exception as e:
            logger.error(f"[LISTS] Validation error on save: {e}")
            return False
    return False


def save_lists_section(section: dict) -> bool:
    """Saves just the [lists] section, merging with existing config."""
    if not _manager:
        return False
    current = _manager.get().model_dump(mode='json')
    current.update(section)
    try:
        obj = ListsConfig.model_validate(current)
        ok = _manager.save(obj)
        if ok:
            sync_lists_routing_override_yaml(obj.model_dump(mode='json'))
        return ok
    except Exception as e:
        logger.error(f"[LISTS] Validation error on merge: {e}")
        return False
