"""
MODULE: hpm/contacts/storage/__init__.py
PURPOSE: Modular SQLite storage helpers for Contacts plugin.
"""

from .fields_queries import (
    add_field,
    find_by_platform_value,
    get_birthdays_today,
    get_birthdays_upcoming,
    get_fields_for,
    get_primary_field,
    remove_field,
    resolve_for_platform,
)
from .portability import (
    export_vcard,
    import_full_backup,
    import_vcard,
)
from .relationships import (
    add_relationship,
    delete_relationship,
    list_relationships,
)
from .schema import (
    CATEGORY_SQL,
    DEFAULT_RELATIONSHIPS,
    initialize_schema_and_migrate,
    row_to_dict,
    seed_relationships,
    seed_urania,
)

__all__ = [
    "CATEGORY_SQL",
    "DEFAULT_RELATIONSHIPS",
    "initialize_schema_and_migrate",
    "row_to_dict",
    "seed_relationships",
    "seed_urania",
    "list_relationships",
    "add_relationship",
    "delete_relationship",
    "get_fields_for",
    "add_field",
    "remove_field",
    "get_primary_field",
    "resolve_for_platform",
    "find_by_platform_value",
    "get_birthdays_today",
    "get_birthdays_upcoming",
    "export_vcard",
    "import_vcard",
    "import_full_backup",
]
