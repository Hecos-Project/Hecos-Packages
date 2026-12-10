"""
MODULE: hpm/contacts/storage/schema.py
PURPOSE: SQLite DDL, category SQL filters, default relationships, and schema migrations.
"""

from __future__ import annotations

import os
import sqlite3
import uuid
from hecos.core.logging import logger

CREATE_CONTACTS = """
CREATE TABLE IF NOT EXISTS contacts (
    id                 TEXT PRIMARY KEY,
    display_name       TEXT NOT NULL,
    first_name         TEXT,
    last_name          TEXT,
    company            TEXT,
    role               TEXT,
    relationship       TEXT,
    birthday           TEXT,
    address            TEXT,
    notes              TEXT,
    label_color        TEXT,
    tags               TEXT,
    photo_path         TEXT,
    photo_url          TEXT,
    is_emergency       INTEGER NOT NULL DEFAULT 0,
    is_public_service  INTEGER NOT NULL DEFAULT 0,
    is_favorite        INTEGER NOT NULL DEFAULT 0,
    emergency_priority INTEGER NOT NULL DEFAULT 100,
    created_at         TEXT NOT NULL,
    updated_at         TEXT NOT NULL
);
"""

CREATE_FIELDS = """
CREATE TABLE IF NOT EXISTS contact_fields (
    id         TEXT PRIMARY KEY,
    contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    field_type TEXT NOT NULL,
    label      TEXT,
    value      TEXT NOT NULL,
    is_primary INTEGER NOT NULL DEFAULT 0
);
"""

CREATE_RELATIONSHIPS = """
CREATE TABLE IF NOT EXISTS contact_relationships (
    id         TEXT PRIMARY KEY,
    label      TEXT NOT NULL COLLATE NOCASE UNIQUE,
    is_builtin INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 100
);
"""

CREATE_META = """
CREATE TABLE IF NOT EXISTS contacts_meta (
    key   TEXT PRIMARY KEY,
    value TEXT
);
"""

MIGRATION_COLS = [
    ("photo_url", "TEXT"),
    ("relationship", "TEXT"),
    ("is_emergency", "INTEGER NOT NULL DEFAULT 0"),
    ("is_public_service", "INTEGER NOT NULL DEFAULT 0"),
    ("is_favorite", "INTEGER NOT NULL DEFAULT 0"),
    ("emergency_priority", "INTEGER NOT NULL DEFAULT 100"),
]

DEFAULT_RELATIONSHIPS = [
    "Partner / Spouse",
    "Mother",
    "Father",
    "Daughter",
    "Son",
    "Sister",
    "Brother",
    "Relative",
    "Caregiver",
    "Family Doctor",
    "Specialist Doctor",
    "Pharmacy",
    "Nurse",
    "Friend",
    "Neighbor",
    "Colleague",
    "Boss / Manager",
    "Technician / Support",
]

CATEGORY_SQL = {
    "personal": "(COALESCE(is_public_service, 0) = 0)",
    "emergency": (
        "(COALESCE(is_public_service, 0) = 0 AND "
        "(is_emergency = 1 OR LOWER(COALESCE(tags,'')) LIKE '%emergency%' OR LOWER(COALESCE(tags,'')) LIKE '%ice%'))"
    ),
    "favorites": "(is_favorite = 1)",
    "public": "(is_public_service = 1)",
    "family": (
        "(COALESCE(is_public_service, 0) = 0 AND "
        "LOWER(COALESCE(relationship,'')) NOT LIKE '%doctor%' AND LOWER(COALESCE(relationship,'')) NOT LIKE '%medic%' AND "
        "(LOWER(COALESCE(tags,'')) LIKE '%family%' OR LOWER(COALESCE(tags,'')) LIKE '%famiglia%' "
        "OR LOWER(COALESCE(tags,'')) LIKE '%caregiver%' OR LOWER(COALESCE(relationship,'')) LIKE '%figl%' "
        "OR LOWER(COALESCE(relationship,'')) LIKE '%famil%' OR LOWER(COALESCE(relationship,'')) LIKE '%caregiver%' "
        "OR LOWER(COALESCE(relationship,'')) LIKE '%partner%' OR LOWER(COALESCE(relationship,'')) LIKE '%spouse%' "
        "OR LOWER(COALESCE(relationship,'')) LIKE '%mogli%' OR LOWER(COALESCE(relationship,'')) LIKE '%marit%' "
        "OR LOWER(COALESCE(relationship,'')) LIKE '%mother%' OR LOWER(COALESCE(relationship,'')) LIKE '%father%' "
        "OR LOWER(COALESCE(relationship,'')) LIKE '%madre%' OR LOWER(COALESCE(relationship,'')) LIKE '%padre%' "
        "OR LOWER(COALESCE(relationship,'')) LIKE '%daughter%' OR LOWER(COALESCE(relationship,'')) LIKE '%son%' "
        "OR LOWER(COALESCE(relationship,'')) LIKE '%sister%' OR LOWER(COALESCE(relationship,'')) LIKE '%brother%' "
        "OR LOWER(COALESCE(relationship,'')) LIKE '%sorell%' OR LOWER(COALESCE(relationship,'')) LIKE '%fratell%' "
        "OR LOWER(COALESCE(relationship,'')) LIKE '%relative%' OR LOWER(COALESCE(relationship,'')) LIKE '%nonn%'))"
    ),
    "medical": (
        "(COALESCE(is_public_service, 0) = 0 AND "
        "(LOWER(COALESCE(tags,'')) LIKE '%medical%' OR LOWER(COALESCE(tags,'')) LIKE '%medic%' "
        "OR LOWER(COALESCE(tags,'')) LIKE '%doctor%' OR LOWER(COALESCE(tags,'')) LIKE '%farmac%' "
        "OR LOWER(COALESCE(role,'')) LIKE '%medic%' OR LOWER(COALESCE(role,'')) LIKE '%dott%' "
        "OR LOWER(COALESCE(role,'')) LIKE '%farmac%' OR LOWER(COALESCE(relationship,'')) LIKE '%medic%' "
        "OR LOWER(COALESCE(relationship,'')) LIKE '%doctor%' OR LOWER(COALESCE(relationship,'')) LIKE '%pharmac%' "
        "OR LOWER(COALESCE(relationship,'')) LIKE '%farmac%' OR LOWER(COALESCE(relationship,'')) LIKE '%nurse%' "
        "OR LOWER(COALESCE(relationship,'')) LIKE '%infermier%'))"
    ),
}


def row_to_dict(row) -> dict:
    return dict(row)


def seed_relationships(conn: sqlite3.Connection) -> None:
    row = conn.execute("SELECT value FROM contacts_meta WHERE key = 'relationships_seeded'").fetchone()
    if row:
        return
    for idx, label in enumerate(DEFAULT_RELATIONSHIPS, start=1):
        conn.execute(
            "INSERT OR IGNORE INTO contact_relationships (id, label, is_builtin, sort_order) VALUES (?, ?, 1, ?)",
            (str(uuid.uuid4()), label, idx * 10),
        )
    conn.execute("INSERT OR REPLACE INTO contacts_meta (key, value) VALUES ('relationships_seeded', '1')")
    conn.commit()


def seed_urania(conn: sqlite3.Connection, contacts_root_dir: str | None = None) -> None:
    """Seed default Urania 9800 contact when contacts table is empty."""
    c = conn.execute("SELECT count(*) as count FROM contacts").fetchone()
    if c and c["count"] == 0:
        logger.info("CONTACTS", "Seeding default Urania 9800 contact...")
        try:
            import json
            base_dir = contacts_root_dir or os.path.dirname(os.path.dirname(__file__))
            seed_path = os.path.join(base_dir, "data", "urania_9800_example.json")
            if os.path.exists(seed_path):
                with open(seed_path, "r", encoding="utf-8") as f:
                    data = json.load(f)

                conn.execute(
                    """INSERT INTO contacts
                       (id, display_name, first_name, last_name, company, role,
                        birthday, address, notes, label_color, tags, photo_path, photo_url, created_at, updated_at)
                       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (
                        data.get("id"), data.get("display_name"), data.get("first_name"), data.get("last_name"),
                        data.get("company"), data.get("role"), data.get("birthday"), data.get("address"),
                        data.get("notes"), data.get("label_color"), data.get("tags"), data.get("photo_path"),
                        data.get("photo_url"), data.get("created_at"), data.get("updated_at"),
                    ),
                )

                for field in data.get("fields", []):
                    conn.execute(
                        """INSERT INTO contact_fields (id, contact_id, field_type, label, value, is_primary)
                           VALUES (?,?,?,?,?,?)""",
                        (
                            field.get("id"), field.get("contact_id"), field.get("field_type"),
                            field.get("label"), field.get("value"), field.get("is_primary"),
                        ),
                    )
                conn.commit()
                logger.info("CONTACTS", "Urania 9800 contact seeded successfully.")
        except Exception as e:
            logger.warning("CONTACTS", f"Failed to seed Urania 9800 contact: {e}")


def initialize_schema_and_migrate(conn: sqlite3.Connection) -> None:
    """Ensure tables exist and apply non-destructive ALTER TABLE migrations."""
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    conn.execute(CREATE_CONTACTS)
    conn.execute(CREATE_FIELDS)
    conn.execute(CREATE_RELATIONSHIPS)
    conn.execute(CREATE_META)
    existing_cols = {row[1] for row in conn.execute("PRAGMA table_info(contacts)").fetchall()}
    migrated = False
    for col_name, col_def in MIGRATION_COLS:
        if col_name not in existing_cols:
            try:
                conn.execute(f"ALTER TABLE contacts ADD COLUMN {col_name} {col_def}")
                migrated = True
            except sqlite3.OperationalError:
                pass
    if migrated:
        conn.commit()
    seed_relationships(conn)
