"""
MODULE: Contacts Store
DESCRIPTION: SQLite-based persistence layer for the Contacts plugin.
             DB: hecos/memory/contacts.db
             Two-table design: contacts (core data) + contact_fields (multi-value).
             Thread-safe via WAL mode.
"""

import sqlite3
import os
import uuid
import json
from datetime import datetime
from hecos.core.logging import logger


# ── Path resolution ────────────────────────────────────────────────────────────
def _get_db_path() -> str:
    import hecos
    _root = os.path.dirname(os.path.abspath(hecos.__file__))
    mem_dir = os.path.join(_root, "memory")
    os.makedirs(mem_dir, exist_ok=True)
    return os.path.join(mem_dir, "contacts.db")


# ── Schema ─────────────────────────────────────────────────────────────────────
_CREATE_CONTACTS = """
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

_CREATE_FIELDS = """
CREATE TABLE IF NOT EXISTS contact_fields (
    id         TEXT PRIMARY KEY,
    contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    field_type TEXT NOT NULL,
    label      TEXT,
    value      TEXT NOT NULL,
    is_primary INTEGER NOT NULL DEFAULT 0
);
"""

_CREATE_RELATIONSHIPS = """
CREATE TABLE IF NOT EXISTS contact_relationships (
    id         TEXT PRIMARY KEY,
    label      TEXT NOT NULL COLLATE NOCASE UNIQUE,
    is_builtin INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 100
);
"""

_CREATE_META = """
CREATE TABLE IF NOT EXISTS contacts_meta (
    key   TEXT PRIMARY KEY,
    value TEXT
);
"""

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


def _seed_relationships(conn: sqlite3.Connection):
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


def _seed_urania(conn: sqlite3.Connection):
    # Check if empty
    c = conn.execute("SELECT count(*) as count FROM contacts").fetchone()
    if c and c["count"] == 0:
        logger.info("CONTACTS", "Seeding default Urania 9800 contact...")
        try:
            import json
            seed_path = os.path.join(os.path.dirname(__file__), "data", "urania_9800_example.json")
            if os.path.exists(seed_path):
                with open(seed_path, 'r', encoding='utf-8') as f:
                    data = json.load(f)
                
                # Insert contact
                conn.execute(
                    """INSERT INTO contacts
                       (id, display_name, first_name, last_name, company, role,
                        birthday, address, notes, label_color, tags, photo_path, photo_url, created_at, updated_at)
                       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (data.get("id"), data.get("display_name"), data.get("first_name"), data.get("last_name"), 
                     data.get("company"), data.get("role"), data.get("birthday"), data.get("address"), 
                     data.get("notes"), data.get("label_color"), data.get("tags"), data.get("photo_path"), 
                     data.get("photo_url"), data.get("created_at"), data.get("updated_at"))
                )
                
                # Insert fields
                for field in data.get("fields", []):
                    conn.execute(
                        """INSERT INTO contact_fields (id, contact_id, field_type, label, value, is_primary)
                           VALUES (?,?,?,?,?,?)""",
                        (field.get("id"), field.get("contact_id"), field.get("field_type"), 
                         field.get("label"), field.get("value"), field.get("is_primary"))
                    )
                conn.commit()
                logger.info("CONTACTS", "Urania 9800 contact seeded successfully.")
        except Exception as e:
            logger.warning(f"CONTACTS", f"Failed to seed Urania 9800 contact: {e}")

def _get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(_get_db_path(), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    conn.execute(_CREATE_CONTACTS)
    conn.execute(_CREATE_FIELDS)
    conn.execute(_CREATE_RELATIONSHIPS)
    conn.execute(_CREATE_META)
    # Safe non-destructive schema migrations for existing contacts.db instances
    _MIGRATION_COLS = [
        ("photo_url", "TEXT"),
        ("relationship", "TEXT"),
        ("is_emergency", "INTEGER NOT NULL DEFAULT 0"),
        ("is_public_service", "INTEGER NOT NULL DEFAULT 0"),
        ("is_favorite", "INTEGER NOT NULL DEFAULT 0"),
        ("emergency_priority", "INTEGER NOT NULL DEFAULT 100"),
    ]
    existing_cols = {row[1] for row in conn.execute("PRAGMA table_info(contacts)").fetchall()}
    migrated = False
    for col_name, col_def in _MIGRATION_COLS:
        if col_name not in existing_cols:
            try:
                conn.execute(f"ALTER TABLE contacts ADD COLUMN {col_name} {col_def}")
                migrated = True
            except sqlite3.OperationalError:
                pass
    if migrated:
        conn.commit()
    
    _seed_relationships(conn)
    _seed_urania(conn)
    return conn


def list_relationships() -> list:
    """Return all predefined and custom relationship titles ordered for UI dropdown."""
    conn = _get_conn()
    try:
        rows = conn.execute(
            "SELECT id, label, is_builtin, sort_order FROM contact_relationships ORDER BY sort_order ASC, label COLLATE NOCASE ASC"
        ).fetchall()
        return [_row_to_dict(r) for r in rows]
    finally:
        conn.close()


def add_relationship(label: str) -> dict:
    """Add a new custom relationship title (case-insensitive idempotent)."""
    clean = " ".join(str(label or "").strip().split())
    if not clean:
        raise ValueError("Relationship title cannot be empty")
    if len(clean) > 60:
        clean = clean[:60]
    conn = _get_conn()
    try:
        existing = conn.execute(
            "SELECT id, label, is_builtin, sort_order FROM contact_relationships WHERE label = ? COLLATE NOCASE",
            (clean,),
        ).fetchone()
        if existing:
            return _row_to_dict(existing)
        rid = str(uuid.uuid4())
        conn.execute(
            "INSERT INTO contact_relationships (id, label, is_builtin, sort_order) VALUES (?, ?, 0, 500)",
            (rid, clean),
        )
        conn.commit()
        return {"id": rid, "label": clean, "is_builtin": 0, "sort_order": 500}
    finally:
        conn.close()


def delete_relationship(id_or_label: str) -> bool:
    """Delete a relationship title by ID or exact case-insensitive label."""
    key = str(id_or_label or "").strip()
    if not key:
        return False
    conn = _get_conn()
    try:
        cur = conn.execute(
            "DELETE FROM contact_relationships WHERE id = ? OR label = ? COLLATE NOCASE",
            (key, key),
        )
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def _row_to_dict(row) -> dict:
    return dict(row)


# ── Contact CRUD ───────────────────────────────────────────────────────────────

def add(first_name: str, last_name: str = None, display_name: str = None,
        company: str = None, role: str = None, birthday: str = None,
        address: str = None, notes: str = None, label_color: str = None,
        tags: str = None, photo_path: str = None, relationship: str = None,
        is_emergency: bool = False, is_public_service: bool = False,
        is_favorite: bool = False, emergency_priority: int = 100) -> dict:
    """Creates a new contact. Returns the contact dict with its new ID."""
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
             now, now)
        )
        conn.commit()
        logger.debug("CONTACTS", f"Contact created: [{cid[:8]}] '{dn}'")
        return get_by_id(cid)
    finally:
        conn.close()


def get_by_id(contact_id: str) -> dict | None:
    """Fetch a contact by full UUID or 8-char prefix. Includes its multi-value fields."""
    conn = _get_conn()
    try:
        row = conn.execute(
            "SELECT * FROM contacts WHERE id = ? OR SUBSTR(id,1,8) = ?",
            (contact_id, contact_id)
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
            (q, q, q, q, q, q, q, q, q)
        ).fetchall()
        results = []
        for row in rows:
            c = _row_to_dict(row)
            c["fields"] = _get_fields_for(conn, c["id"])
            results.append(c)
        return results
    finally:
        conn.close()


_CATEGORY_SQL = {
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
    """List contacts, optionally filtered by tag or smart category (`emergency`, `favorites`, `public`, `family`, `medical`)."""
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
        results = []
        for row in rows:
            c = _row_to_dict(row)
            c["fields"] = _get_fields_for(conn, c["id"])
            results.append(c)
        return results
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
    allowed = {"display_name", "first_name", "last_name", "company", "role",
               "relationship", "birthday", "address", "notes", "label_color",
               "tags", "photo_path", "photo_url", "is_emergency",
               "is_public_service", "is_favorite", "emergency_priority"}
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
            vals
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
            (contact_id, contact_id)
        )
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def find_by_name(name: str) -> dict | None:
    """Finds the first contact matching a display or full name."""
    results = search(name)
    return results[0] if results else None


def resolve_for_platform(name_or_id: str, platform: str) -> dict | None:
    """
    Resolves a contact name/ID to a platform-specific address.
    Returns: {"contact": {...}, "address": "...", "field_type": "..."} or None.
    """
    c = get_by_id(name_or_id)
    if not c:
        c = find_by_name(name_or_id)
    if not c:
        return None
        
    fields = c.get("fields", [])
    platform = platform.lower().strip()
    
    if platform == "telegram":
        # 1. Try telegram_id (numeric chat ID)
        for f in fields:
            if f["field_type"] == "telegram_id":
                return {"contact": c, "address": f["value"], "field_type": "telegram_id"}
        # 2. Try telegram (@username)
        for f in fields:
            if f["field_type"] == "telegram":
                return {"contact": c, "address": f["value"], "field_type": "telegram"}
                
    elif platform == "whatsapp":
        # 1. Try whatsapp
        for f in fields:
            if f["field_type"] == "whatsapp":
                return {"contact": c, "address": f["value"], "field_type": "whatsapp"}
        # 2. Try phone
        for f in fields:
            if f["field_type"] == "phone":
                return {"contact": c, "address": f["value"], "field_type": "phone"}
                
    else:
        # Generic lookup for any other platform (discord, email, pippochat...)
        for f in fields:
            if f["field_type"] == platform:
                return {"contact": c, "address": f["value"], "field_type": platform}
                
    return None


def find_by_platform_value(field_type: str, value: str) -> dict | None:
    """Reverse lookup: find a contact by a specific field type and value."""
    conn = _get_conn()
    try:
        row = conn.execute(
            "SELECT contact_id FROM contact_fields WHERE field_type = ? AND value = ? LIMIT 1",
            (field_type, value)
        ).fetchone()
        if not row:
            return None
        return get_by_id(row["contact_id"])
    finally:
        conn.close()





# ── Multi-value Fields ─────────────────────────────────────────────────────────

def add_field(contact_id: str, field_type: str, value: str,
              label: str = None, is_primary: bool = False) -> dict:
    """Add a phone/email/social/etc. field to a contact."""
    fid = str(uuid.uuid4())
    conn = _get_conn()
    try:
        # If this is marked primary, demote existing primaries
        if is_primary:
            conn.execute(
                "UPDATE contact_fields SET is_primary=0 WHERE contact_id=? AND field_type=?",
                (contact_id, field_type)
            )
        conn.execute(
            "INSERT INTO contact_fields (id, contact_id, field_type, label, value, is_primary) VALUES (?,?,?,?,?,?)",
            (fid, contact_id, field_type, label or field_type, value, int(is_primary))
        )
        conn.commit()
        return {"id": fid, "contact_id": contact_id, "field_type": field_type,
                "label": label, "value": value, "is_primary": is_primary}
    finally:
        conn.close()


def remove_field(field_id: str) -> bool:
    """Remove a specific multi-value field by ID."""
    conn = _get_conn()
    try:
        cur = conn.execute("DELETE FROM contact_fields WHERE id = ?", (field_id,))
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def _get_fields_for(conn: sqlite3.Connection, contact_id: str) -> list:
    """Internal helper to load all fields for a contact using an open connection."""
    rows = conn.execute(
        "SELECT * FROM contact_fields WHERE contact_id = ? ORDER BY field_type, is_primary DESC",
        (contact_id,)
    ).fetchall()
    return [_row_to_dict(r) for r in rows]


def get_primary_field(contact_id: str, field_type: str) -> str | None:
    """Return the primary value for a given field_type (e.g. 'phone', 'whatsapp')."""
    conn = _get_conn()
    try:
        row = conn.execute(
            "SELECT value FROM contact_fields WHERE contact_id=? AND field_type=? ORDER BY is_primary DESC LIMIT 1",
            (contact_id, field_type)
        ).fetchone()
        return row[0] if row else None
    finally:
        conn.close()


# ── vCard export/import ────────────────────────────────────────────────────────

def export_vcard(contact_id: str) -> str:
    """Export a contact as a vCard 3.0 string."""
    c = get_by_id(contact_id)
    if not c:
        return ""
    lines = [
        "BEGIN:VCARD",
        "VERSION:3.0",
        f"FN:{c.get('display_name', '')}",
        f"N:{c.get('last_name','')};{c.get('first_name','')};;;",
    ]
    if c.get("company"):
        lines.append(f"ORG:{c['company']}")
    if c.get("role"):
        lines.append(f"TITLE:{c['role']}")
    if c.get("birthday"):
        bday = c["birthday"].replace("-", "")[:8]
        lines.append(f"BDAY:{bday}")
    if c.get("address"):
        lines.append(f"ADR;TYPE=HOME:;;{c['address']};;;;")
    if c.get("notes"):
        lines.append(f"NOTE:{c['notes']}")
    for f in c.get("fields", []):
        ft = f["field_type"]
        v  = f["value"]
        lbl = (f.get("label") or ft).upper()
        if ft == "phone":
            lines.append(f"TEL;TYPE={lbl}:{v}")
        elif ft == "email":
            lines.append(f"EMAIL;TYPE={lbl}:{v}")
        elif ft in ("whatsapp", "telegram", "instagram", "linkedin", "twitter", "custom"):
            lines.append(f"X-{ft.upper()}:{v}")
    lines.append("END:VCARD")
    return "\r\n".join(lines)


def import_vcard(vcard_text: str) -> list:
    """Import one or more vCards from a .vcf string. Returns list of created contact dicts."""
    created = []
    current = {}
    multi_phones = []
    multi_emails = []
    for line in vcard_text.splitlines():
        line = line.strip()
        if line == "BEGIN:VCARD":
            current = {}
            multi_phones = []
            multi_emails = []
        elif line == "END:VCARD" and current:
            fn = current.get("first_name", "Unknown")
            ln = current.get("last_name")
            c = add(first_name=fn, last_name=ln, display_name=current.get("display_name"),
                    company=current.get("company"), role=current.get("role"),
                    birthday=current.get("birthday"), notes=current.get("notes"))
            for ph in multi_phones:
                add_field(c["id"], "phone", ph["value"], label=ph.get("label", "mobile"))
            for em in multi_emails:
                add_field(c["id"], "email", em["value"], label=em.get("label", "personal"))
            created.append(c)
        elif line.startswith("FN:"):
            current["display_name"] = line[3:]
        elif line.startswith("N:"):
            parts = line[2:].split(";")
            current["last_name"]  = parts[0] if len(parts) > 0 else ""
            current["first_name"] = parts[1] if len(parts) > 1 else ""
        elif line.startswith("ORG:"):
            current["company"] = line[4:]
        elif line.startswith("TITLE:"):
            current["role"] = line[6:]
        elif line.startswith("BDAY:"):
            raw = line[5:]
            if len(raw) == 8:
                current["birthday"] = f"{raw[:4]}-{raw[4:6]}-{raw[6:]}"
        elif line.startswith("NOTE:"):
            current["notes"] = line[5:]
        elif "TEL" in line and ":" in line:
            label = "mobile"
            if "TYPE=" in line:
                label = line.split("TYPE=")[1].split(":")[0].split(";")[0].lower()
            value = line.split(":")[-1]
            multi_phones.append({"value": value, "label": label})
        elif "EMAIL" in line and ":" in line:
            label = "personal"
            if "TYPE=" in line:
                label = line.split("TYPE=")[1].split(":")[0].split(";")[0].lower()
            value = line.split(":")[-1]
            multi_emails.append({"value": value, "label": label})
    return created


# ── Birthday helpers ───────────────────────────────────────────────────────────

def get_birthdays_today() -> list:
    """Returns contacts whose birthday is today (local MM-DD match) with attached fields."""
    today = datetime.now().strftime("%m-%d")
    conn = _get_conn()
    try:
        rows = conn.execute(
            "SELECT * FROM contacts WHERE birthday LIKE ?",
            (f"%-{today}",)
        ).fetchall()
        results = []
        for r in rows:
            c = _row_to_dict(r)
            c["fields"] = _get_fields_for(conn, c["id"])
            results.append(c)
        return results
    finally:
        conn.close()


def get_birthdays_upcoming(days: int = 7) -> list:
    """Returns contacts with a birthday in the next N days (local date) with attached fields."""
    now = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
    results = []
    conn = _get_conn()
    try:
        rows = conn.execute("SELECT * FROM contacts WHERE birthday IS NOT NULL").fetchall()
        for row in rows:
            c = _row_to_dict(row)
            try:
                bd = c["birthday"][-5:]  # MM-DD
                this_year = datetime(now.year, int(bd[:2]), int(bd[3:]))
                if this_year < now:
                    this_year = datetime(now.year + 1, int(bd[:2]), int(bd[3:]))
                delta = (this_year - now).days
                if 0 <= delta <= days:
                    c["fields"] = _get_fields_for(conn, c["id"])
                    c["days_until_birthday"] = delta
                    results.append(c)
            except Exception:
                pass
        return sorted(results, key=lambda x: x["days_until_birthday"])
    finally:
        conn.close()


def import_full_backup(contacts_list: list, mode: str = "duplicate") -> int:
    """
    Imports a full JSON backup of contacts.
    :param mode: 'duplicate' (new IDs, append) or 'replace' (wipe all first).
    Returns number of imported contacts.
    """
    if not isinstance(contacts_list, list):
        return 0

    imported = 0
    conn = _get_conn()
    try:
        if mode == "replace":
            conn.execute("DELETE FROM contacts")
            # fields delete cascaded by FOREIGN KEY constraints

        for c in contacts_list:
            try:
                new_id = str(uuid.uuid4())
                now = datetime.utcnow().isoformat()
                
                display_name = c.get("display_name") or f"{c.get('first_name', '')} {c.get('last_name', '')}".strip() or "Imported"
                
                conn.execute(
                    """INSERT INTO contacts
                       (id, display_name, first_name, last_name, company, role, relationship,
                        birthday, address, notes, label_color, tags, photo_path, photo_url,
                        is_emergency, is_public_service, is_favorite, emergency_priority,
                        created_at, updated_at)
                       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (new_id, display_name, c.get("first_name"), c.get("last_name"), c.get("company"), c.get("role"),
                     c.get("relationship"), c.get("birthday"), c.get("address"), c.get("notes"), c.get("label_color"),
                     c.get("tags"), c.get("photo_path"), c.get("photo_url"),
                     int(bool(c.get("is_emergency", False))), int(bool(c.get("is_public_service", False))),
                     int(bool(c.get("is_favorite", False))), int(c.get("emergency_priority") or 100),
                     c.get("created_at") or now, c.get("updated_at") or now)
                )
                
                # Import fields
                fields = c.get("fields", [])
                if fields:
                    for f in fields:
                        fid = str(uuid.uuid4())
                        conn.execute(
                            "INSERT INTO contact_fields (id, contact_id, field_type, label, value, is_primary) VALUES (?,?,?,?,?,?)",
                            (fid, new_id, f.get("field_type"), f.get("label"), f.get("value"), int(f.get("is_primary", 0)))
                        )
                imported += 1
            except Exception as row_e:
                logger.error(f"[CONTACTS] store.import_full_backup row error: {row_e}")
        
        conn.commit()
        return imported
    except Exception as e:
        logger.error(f"[CONTACTS] store.import_full_backup error: {e}")
        conn.rollback()
        return imported
    finally:
        conn.close()

