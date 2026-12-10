"""
MODULE: hpm/contacts/storage/relationships.py
PURPOSE: Relationship title preset CRUD operations against contacts.db.
"""

from __future__ import annotations

import uuid
from .schema import row_to_dict


def list_relationships(conn_factory) -> list:
    """Return all predefined and custom relationship titles ordered for UI dropdown."""
    conn = conn_factory()
    try:
        rows = conn.execute(
            "SELECT id, label, is_builtin, sort_order FROM contact_relationships ORDER BY sort_order ASC, label COLLATE NOCASE ASC"
        ).fetchall()
        return [row_to_dict(r) for r in rows]
    finally:
        conn.close()


def add_relationship(conn_factory, label: str) -> dict:
    """Add a new custom relationship title (case-insensitive idempotent)."""
    clean = " ".join(str(label or "").strip().split())
    if not clean:
        raise ValueError("Relationship title cannot be empty")
    if len(clean) > 60:
        clean = clean[:60]
    conn = conn_factory()
    try:
        existing = conn.execute(
            "SELECT id, label, is_builtin, sort_order FROM contact_relationships WHERE label = ? COLLATE NOCASE",
            (clean,),
        ).fetchone()
        if existing:
            return row_to_dict(existing)
        rid = str(uuid.uuid4())
        conn.execute(
            "INSERT INTO contact_relationships (id, label, is_builtin, sort_order) VALUES (?, ?, 0, 500)",
            (rid, clean),
        )
        conn.commit()
        return {"id": rid, "label": clean, "is_builtin": 0, "sort_order": 500}
    finally:
        conn.close()


def delete_relationship(conn_factory, id_or_label: str) -> bool:
    """Delete a relationship title by ID or exact case-insensitive label."""
    key = str(id_or_label or "").strip()
    if not key:
        return False
    conn = conn_factory()
    try:
        cur = conn.execute(
            "DELETE FROM contact_relationships WHERE id = ? OR label = ? COLLATE NOCASE",
            (key, key),
        )
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()
