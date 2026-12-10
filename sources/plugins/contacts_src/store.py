"""
MODULE: Contacts Store
DESCRIPTION: SQLite-based persistence layer for the Contacts plugin.
             DB: hecos/memory/contacts.db
             Two-table design: contacts (core data) + contact_fields (multi-value).
             Thread-safe via WAL mode. Facade backed by `hpm/contacts/storage/`.
"""

from __future__ import annotations

import os
import sqlite3
import uuid
from datetime import datetime
from hecos.core.logging import logger

from .storage import (
    CATEGORY_SQL as _CATEGORY_SQL,
    DEFAULT_RELATIONSHIPS,
    add_field as _mod_add_field,
    add_relationship as _mod_add_relationship,
    delete_relationship as _mod_delete_relationship,
    export_vcard as _mod_export_vcard,
    find_by_platform_value as _mod_find_by_platform_value,
    get_birthdays_today as _mod_get_birthdays_today,
    get_birthdays_upcoming as _mod_get_birthdays_upcoming,
    get_fields_for as _get_fields_for,
    get_primary_field as _mod_get_primary_field,
    import_full_backup as _mod_import_full_backup,
    import_vcard as _mod_import_vcard,
    initialize_schema_and_migrate,
    list_relationships as _mod_list_relationships,
    remove_field as _mod_remove_field,
    resolve_for_platform as _mod_resolve_for_platform,
    row_to_dict as _row_to_dict,
    seed_relationships as _seed_relationships,
    seed_urania as _mod_seed_urania,
)


def _get_db_path() -> str:
    import hecos
    _root = os.path.dirname(os.path.abspath(hecos.__file__))
    mem_dir = os.path.join(_root, "memory")
    os.makedirs(mem_dir, exist_ok=True)
    return os.path.join(mem_dir, "contacts.db")


def _seed_urania(conn: sqlite3.Connection) -> None:
    _mod_seed_urania(conn, contacts_root_dir=os.path.dirname(__file__))


def _get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(_get_db_path(), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    initialize_schema_and_migrate(conn)
    _seed_urania(conn)
    return conn


def _rows_with_fields(conn: sqlite3.Connection, rows) -> list[dict]:
    results = []
    for row in rows:
        c = _row_to_dict(row)
        c["fields"] = _get_fields_for(conn, c["id"])
        results.append(c)
    return results


# ── Relationships facade ──────────────────────────────────────────────────────

def list_relationships() -> list:
    return _mod_list_relationships(_get_conn)


def add_relationship(label: str) -> dict:
    return _mod_add_relationship(_get_conn, label)


def delete_relationship(id_or_label: str) -> bool:
    return _mod_delete_relationship(_get_conn, id_or_label)


# ── Contact CRUD ──────────────────────────────────────────────────────────────

def add(first_name: str, last_name: str = None, display_name: str = None,
        company: str = None, role: str = None, birthday: str = None,
        address: str = None, notes: str = None, label_color: str = None,
        tags: str = None, photo_path: str = None, relationship: str = None,
        is_emergency: bool = False, is_public_service: bool = False,
        is_favorite: bool = False, emergency_priority: int = 100) -> dict:
    """Create a new contact and return the contact dict with its new ID."""
    cid = str(uuid.uuid4())
    now = datetime.utcnow().isoformat()
    dn = display_name or (f"{first_name} {last_name}".strip() if last_name else first_name)
    conn = _get_conn()
    try:
        conn.execute(
            """INSERT INTO contacts
               (id, display_name, first_name, last_name, company, role, relationship,
                birthday, address, notes, label_color, tags, photo_path,
                is_emergency, is_public_service, is_favorite, emergency_priority,
                created_at, updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (cid, dn, first_name, last_name, company, role, relationship,
             birthday, address, notes, label_color, tags, photo_path,
             int(bool(is_emergency)), int(bool(is_public_service)),
             int(bool(is_favorite)), 100 if emergency_priority is None else int(emergency_priority),
             now, now),
        )
        conn.commit()
        logger.debug("CONTACTS", f"Contact created: [{cid[:8]}] '{dn}'")
        return get_by_id(cid)
    finally:
        conn.close()


def get_by_id(contact_id: str) -> dict | None:
    """Fetch a contact by full UUID or 8-char prefix, including multi-value fields."""
    conn = _get_conn()
    try:
        row = conn.execute(
            "SELECT * FROM contacts WHERE id = ? OR SUBSTR(id,1,8) = ?",
            (contact_id, contact_id),
        ).fetchone()
        if not row:
            return None
        c = _row_to_dict(row)
        c["fields"] = _get_fields_for(conn, c["id"])
        return c
    finally:
        conn.close()


def search(query: str) -> list:
    """Search contacts by name, company, role, relationship, tag, or any field value."""
    q = f"%{query}%"
    conn = _get_conn()
    try:
        rows = conn.execute(
            """SELECT DISTINCT c.* FROM contacts c
               LEFT JOIN contact_fields f ON f.contact_id = c.id
               WHERE c.display_name LIKE ? OR c.first_name LIKE ? OR c.last_name LIKE ?
                  OR c.company LIKE ? OR c.role LIKE ? OR c.relationship LIKE ?
                  OR c.tags LIKE ? OR c.notes LIKE ? OR f.value LIKE ?
               ORDER BY c.is_favorite DESC, c.is_emergency DESC, c.emergency_priority ASC, c.display_name ASC""",
            (q, q, q, q, q, q, q, q, q),
        ).fetchall()
        return _rows_with_fields(conn, rows)
    finally:
        conn.close()


def get_category_counts() -> dict:
    """Return total contact count and per-category section counts in a single SQL pass."""
    conn = _get_conn()
    try:
        row = conn.execute(
            f"""SELECT
                COUNT(*) AS all_cnt,
                COALESCE(SUM(CASE WHEN {_CATEGORY_SQL['personal']} THEN 1 ELSE 0 END), 0) AS personal_cnt,
                COALESCE(SUM(CASE WHEN {_CATEGORY_SQL['favorites']} THEN 1 ELSE 0 END), 0) AS favorites_cnt,
                COALESCE(SUM(CASE WHEN {_CATEGORY_SQL['emergency']} THEN 1 ELSE 0 END), 0) AS emergency_cnt,
                COALESCE(SUM(CASE WHEN {_CATEGORY_SQL['family']} THEN 1 ELSE 0 END), 0) AS family_cnt,
                COALESCE(SUM(CASE WHEN {_CATEGORY_SQL['medical']} THEN 1 ELSE 0 END), 0) AS medical_cnt,
                COALESCE(SUM(CASE WHEN {_CATEGORY_SQL['public']} THEN 1 ELSE 0 END), 0) AS public_cnt
            FROM contacts"""
        ).fetchone()
        return {
            "all": int(row["all_cnt"] or 0),
            "personal": int(row["personal_cnt"] or 0),
            "favorites": int(row["favorites_cnt"] or 0),
            "emergency": int(row["emergency_cnt"] or 0),
            "family": int(row["family_cnt"] or 0),
            "medical": int(row["medical_cnt"] or 0),
            "public": int(row["public_cnt"] or 0),
        }
    finally:
        conn.close()


def list_all(tag: str = None, limit: int = 500, category_filter: str = None) -> list:
    """List contacts, optionally filtered by tag or smart category."""
    conn = _get_conn()
    try:
        where = []
        params = []
        if tag:
            where.append("tags LIKE ?")
            params.append(f"%{tag}%")

        cat = str(category_filter or "").strip().lower()
        if cat in _CATEGORY_SQL:
            where.append(_CATEGORY_SQL[cat])

        where_sql = (" WHERE " + " AND ".join(where)) if where else ""
        order_sql = (
            "ORDER BY emergency_priority ASC, is_public_service ASC, display_name ASC"
            if cat == "emergency"
            else "ORDER BY is_favorite DESC, is_emergency DESC, emergency_priority ASC, display_name ASC"
        )
        params.append(limit)
        rows = conn.execute(f"SELECT * FROM contacts{where_sql} {order_sql} LIMIT ?", params).fetchall()
        return _rows_with_fields(conn, rows)
    finally:
        conn.close()


def list_emergency(tags_filter: list = None, include_public: bool = True, limit: int = 30) -> list:
    """Return prioritized ICE / Emergency & Caregiver contacts directly from contacts.db."""
    conn = _get_conn()
    try:
        rows = conn.execute(
            """SELECT * FROM contacts
               ORDER BY is_emergency DESC, emergency_priority ASC, is_public_service ASC, is_favorite DESC, display_name ASC"""
        ).fetchall()
        wanted_tags = {str(t).strip().lower() for t in (tags_filter or []) if str(t).strip()}
        results = []
        for row in rows:
            c = _row_to_dict(row)
            is_em = bool(c.get("is_emergency"))
            is_pub = bool(c.get("is_public_service"))
            if not include_public and is_pub:
                continue
            c_tags = {t.strip().lower() for t in (c.get("tags") or "").split(",") if t.strip()}
            matched = is_em or ("emergency" in c_tags) or ("ice" in c_tags)
            if wanted_tags:
                matched = matched or bool(c_tags.intersection(wanted_tags))
            if matched:
                c["fields"] = _get_fields_for(conn, c["id"])
                results.append(c)
                if len(results) >= limit:
                    break
        return results
    finally:
        conn.close()


def update(contact_id: str, **kwargs) -> bool:
    """Update specific fields of a contact. Accepts partial updates."""
    allowed = {
        "display_name", "first_name", "last_name", "company", "role",
        "relationship", "birthday", "address", "notes", "label_color",
        "tags", "photo_path", "photo_url", "is_emergency",
        "is_public_service", "is_favorite", "emergency_priority",
    }
    fields = {k: v for k, v in kwargs.items() if k in allowed}
    if not fields:
        return False
    for bcol in ("is_emergency", "is_public_service", "is_favorite"):
        if bcol in fields:
            fields[bcol] = int(bool(fields[bcol]))
    if "emergency_priority" in fields and fields["emergency_priority"] is not None:
        fields["emergency_priority"] = int(fields["emergency_priority"])
    fields["updated_at"] = datetime.utcnow().isoformat()
    conn = _get_conn()
    try:
        set_clause = ", ".join(f"{k} = ?" for k in fields)
        vals = list(fields.values()) + [contact_id, contact_id]
        cur = conn.execute(
            f"UPDATE contacts SET {set_clause} WHERE id = ? OR SUBSTR(id,1,8) = ?",
            vals,
        )
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def delete(contact_id: str) -> bool:
    """Delete a contact and all its fields (CASCADE). Returns True if deleted."""
    conn = _get_conn()
    try:
        cur = conn.execute(
            "DELETE FROM contacts WHERE id = ? OR SUBSTR(id,1,8) = ?",
            (contact_id, contact_id),
        )
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def find_by_name(name: str) -> dict | None:
    """Find the first contact matching a display or full name."""
    results = search(name)
    return results[0] if results else None


# ── Fields, platform lookup, birthdays & portability facade ───────────────────

def resolve_for_platform(name_or_id: str, platform: str) -> dict | None:
    return _mod_resolve_for_platform(get_by_id, find_by_name, name_or_id, platform)


def find_by_platform_value(field_type: str, value: str) -> dict | None:
    return _mod_find_by_platform_value(_get_conn, get_by_id, field_type, value)


def add_field(contact_id: str, field_type: str, value: str,
              label: str = None, is_primary: bool = False) -> dict:
    return _mod_add_field(_get_conn, contact_id, field_type, value, label=label, is_primary=is_primary)


def remove_field(field_id: str) -> bool:
    return _mod_remove_field(_get_conn, field_id)


def get_primary_field(contact_id: str, field_type: str) -> str | None:
    return _mod_get_primary_field(_get_conn, contact_id, field_type)


def export_vcard(contact_id: str) -> str:
    return _mod_export_vcard(get_by_id, contact_id)


def import_vcard(vcard_text: str) -> list:
    return _mod_import_vcard(add, add_field, vcard_text)


def get_birthdays_today() -> list:
    return _mod_get_birthdays_today(_get_conn)


def get_birthdays_upcoming(days: int = 7) -> list:
    return _mod_get_birthdays_upcoming(_get_conn, days=days)


def import_full_backup(contacts_list: list, mode: str = "duplicate") -> int:
    return _mod_import_full_backup(_get_conn, contacts_list, mode=mode)
