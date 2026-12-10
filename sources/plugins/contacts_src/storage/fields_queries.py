"""
MODULE: hpm/contacts/storage/fields_queries.py
PURPOSE: Multi-value contact_fields CRUD, platform routing lookups, and birthday queries.
"""

from __future__ import annotations

import sqlite3
import uuid
from datetime import datetime
from .schema import row_to_dict


def get_fields_for(conn: sqlite3.Connection, contact_id: str) -> list:
    """Internal helper to load all fields for a contact using an open connection."""
    rows = conn.execute(
        "SELECT * FROM contact_fields WHERE contact_id = ? ORDER BY field_type, is_primary DESC",
        (contact_id,),
    ).fetchall()
    return [row_to_dict(r) for r in rows]


def add_field(
    conn_factory,
    contact_id: str,
    field_type: str,
    value: str,
    label: str = None,
    is_primary: bool = False,
) -> dict:
    """Add a phone/email/social/etc. field to a contact."""
    fid = str(uuid.uuid4())
    conn = conn_factory()
    try:
        if is_primary:
            conn.execute(
                "UPDATE contact_fields SET is_primary=0 WHERE contact_id=? AND field_type=?",
                (contact_id, field_type),
            )
        conn.execute(
            "INSERT INTO contact_fields (id, contact_id, field_type, label, value, is_primary) VALUES (?,?,?,?,?,?)",
            (fid, contact_id, field_type, label or field_type, value, int(is_primary)),
        )
        conn.commit()
        return {
            "id": fid,
            "contact_id": contact_id,
            "field_type": field_type,
            "label": label,
            "value": value,
            "is_primary": is_primary,
        }
    finally:
        conn.close()


def remove_field(conn_factory, field_id: str) -> bool:
    """Remove a specific multi-value field by ID."""
    conn = conn_factory()
    try:
        cur = conn.execute("DELETE FROM contact_fields WHERE id = ?", (field_id,))
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def get_primary_field(conn_factory, contact_id: str, field_type: str) -> str | None:
    """Return the primary value for a given field_type (e.g. 'phone', 'whatsapp')."""
    conn = conn_factory()
    try:
        row = conn.execute(
            "SELECT value FROM contact_fields WHERE contact_id=? AND field_type=? ORDER BY is_primary DESC LIMIT 1",
            (contact_id, field_type),
        ).fetchone()
        return row[0] if row else None
    finally:
        conn.close()


def resolve_for_platform(get_by_id_fn, find_by_name_fn, name_or_id: str, platform: str) -> dict | None:
    """
    Resolves a contact name/ID to a platform-specific address.
    Returns: {"contact": {...}, "address": "...", "field_type": "..."} or None.
    """
    c = get_by_id_fn(name_or_id)
    if not c:
        c = find_by_name_fn(name_or_id)
    if not c:
        return None

    fields = c.get("fields", [])
    platform = platform.lower().strip()

    if platform == "telegram":
        preferred_types = ("telegram_id", "telegram")
    elif platform == "whatsapp":
        preferred_types = ("whatsapp", "phone")
    else:
        preferred_types = (platform,)

    for ft in preferred_types:
        for f in fields:
            if f["field_type"] == ft:
                return {"contact": c, "address": f["value"], "field_type": ft}

    return None


def find_by_platform_value(conn_factory, get_by_id_fn, field_type: str, value: str) -> dict | None:
    """Reverse lookup: find a contact by a specific field type and value."""
    conn = conn_factory()
    try:
        row = conn.execute(
            "SELECT contact_id FROM contact_fields WHERE field_type = ? AND value = ? LIMIT 1",
            (field_type, value),
        ).fetchone()
        if not row:
            return None
        return get_by_id_fn(row["contact_id"])
    finally:
        conn.close()


def get_birthdays_today(conn_factory) -> list:
    """Returns contacts whose birthday is today (local MM-DD match) with attached fields."""
    today = datetime.now().strftime("%m-%d")
    conn = conn_factory()
    try:
        rows = conn.execute(
            "SELECT * FROM contacts WHERE birthday LIKE ?",
            (f"%-{today}",),
        ).fetchall()
        results = []
        for r in rows:
            c = row_to_dict(r)
            c["fields"] = get_fields_for(conn, c["id"])
            results.append(c)
        return results
    finally:
        conn.close()


def get_birthdays_upcoming(conn_factory, days: int = 7) -> list:
    """Returns contacts with a birthday in the next N days (local date) with attached fields."""
    now = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
    results = []
    conn = conn_factory()
    try:
        rows = conn.execute("SELECT * FROM contacts WHERE birthday IS NOT NULL").fetchall()
        for row in rows:
            c = row_to_dict(row)
            try:
                bd = c["birthday"][-5:]
                this_year = datetime(now.year, int(bd[:2]), int(bd[3:]))
                if this_year < now:
                    this_year = datetime(now.year + 1, int(bd[:2]), int(bd[3:]))
                delta = (this_year - now).days
                if 0 <= delta <= days:
                    c["fields"] = get_fields_for(conn, c["id"])
                    c["days_until_birthday"] = delta
                    results.append(c)
            except Exception:
                pass
        return sorted(results, key=lambda x: x["days_until_birthday"])
    finally:
        conn.close()
