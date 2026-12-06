"""
lists package — Transparent Default AI Directives & Anti-Hallucination Prompts.

Matches Messenger's transparent prompt architecture: every instruction sent to
the model or enforced by runtime guards lives here as an inspectable, editable,
and resettable default persisted in lists.toml and synced to routing_override.yaml.
"""
from __future__ import annotations


DEFAULT_LISTS_ROUTING_OVERRIDE: str = (
    "You have real native access to the Hecos Lists Manager via `LISTS__*` tools and direct `/list*` slash commands.\n"
    "ALWAYS use `LISTS__*` (or emit a single-token slash command on its own line) when the user asks to:\n"
    "- View active lists or items: `LISTS__list_lists()` / `LISTS__show_list(list_name=...)` or `/lists` / `/list_show <list>`\n"
    "- Create a list (even empty, e.g. 'fai una nuova lista e chiamala X', 'crea la lista Y', optionally with items): "
    "`LISTS__create_list(name=..., items='item1, item2')` or `/list_new <name>` (or `/list_new <name> | <item1, item2>`)\n"
    "- Add items to a new or existing list (creates list if missing): `LISTS__add_to_list(list_name=..., items='item1, item2')` or `/list_add <list> | <item1, item2>`\n"
    "- Check/uncheck/remove items or clean done: `LISTS__check_item`, `LISTS__uncheck_item`, `LISTS__remove_from_list`, `LISTS__clear_done` "
    "or `/list_done`, `/list_remove`, `/list_clear_done`\n"
    "- Delete one list: `LISTS__delete_list(list_name=...)` or `/list_delete <list>`\n"
    "- Delete ALL lists at once (e.g. 'cancella tutte le liste'): `LISTS__delete_all_lists()` or `/list_delete_all`\n"
    "NEVER use `EXECUTOR`, Aider, `list_dir`, shell commands, or Python scripts to search for or fake list files: "
    "all lists are managed exclusively in `LISTS`.\n"
    "NEVER claim you created, updated, or deleted lists without actually calling a `LISTS` tool or `/list*` command first."
)


DEFAULT_LISTS_ANTI_HALLUCINATION_PROMPT: str = (
    "[SYSTEM GUARD — LISTS MANAGER]: The user asked you to manage, inspect, create, update, or delete "
    "lists in the Lists Manager (`LISTS`), but NO `LISTS` tool or `/list*` slash command was successfully executed in this turn.\n"
    "Do NOT use `EXECUTOR`, Aider, `list_dir`, shell commands, or plain-text claims to simulate list operations.\n"
    "Execute the requested operation NOW using the real `LISTS__*` tool (`LISTS__list_lists`, `LISTS__show_list`, "
    "`LISTS__create_list`, `LISTS__add_to_list`, `LISTS__check_item`, `LISTS__uncheck_item`, `LISTS__remove_from_list`, "
    "`LISTS__clear_done`, `LISTS__delete_list`, or `LISTS__delete_all_lists`) OR emit one of the direct slash commands "
    "on its own line (`/lists`, `/list_show <list>`, `/list_new <name>`, `/list_add <list> | <items>`, "
    "`/list_done <list> | <item>`, `/list_remove <list> | <item>`, `/list_clear_done <list>`, "
    "`/list_delete <list>`, `/list_delete_all`)."
)


def get_lists_ui_defaults() -> dict[str, str]:
    """Returns default editable prompt strings for the Lists settings panel."""
    return {
        "routing_override_prompt": DEFAULT_LISTS_ROUTING_OVERRIDE,
        "anti_hallucination_prompt": DEFAULT_LISTS_ANTI_HALLUCINATION_PROMPT,
    }
