"""
MODULE: hpm/contacts/storage/portability.py
PURPOSE: vCard 3.0 export/import and full JSON backup restore helpers.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from hecos.core.logging import logger


def export_vcard(get_by_id_fn, contact_id: str) -> str:
    """Export a contact as a vCard 3.0 string."""
    c = get_by_id_fn(contact_id)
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
        v = f["value"]
        lbl = (f.get("label") or ft).upper()
        if ft == "phone":
            lines.append(f"TEL;TYPE={lbl}:{v}")
        elif ft == "email":
            lines.append(f"EMAIL;TYPE={lbl}:{v}")
        elif ft in ("whatsapp", "telegram", "instagram", "linkedin", "twitter", "custom"):
            lines.append(f"X-{ft.upper()}:{v}")
    lines.append("END:VCARD")
    return "\r\n".join(lines)


def _extract_vcard_type(line: str, default_label: str) -> str:
    if "TYPE=" in line:
        return line.split("TYPE=")[1].split(":")[0].split(";")[0].lower()
    return default_label


def import_vcard(add_fn, add_field_fn, vcard_text: str) -> list:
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
            c = add_fn(
                first_name=fn,
                last_name=ln,
                display_name=current.get("display_name"),
                company=current.get("company"),
                role=current.get("role"),
                birthday=current.get("birthday"),
                notes=current.get("notes"),
            )
            for ph in multi_phones:
                add_field_fn(c["id"], "phone", ph["value"], label=ph.get("label", "mobile"))
            for em in multi_emails:
                add_field_fn(c["id"], "email", em["value"], label=em.get("label", "personal"))
            created.append(c)
        elif line.startswith("FN:"):
            current["display_name"] = line[3:]
        elif line.startswith("N:"):
            parts = line[2:].split(";")
            current["last_name"] = parts[0] if len(parts) > 0 else ""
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
            multi_phones.append({
                "value": line.split(":")[-1],
                "label": _extract_vcard_type(line, "mobile"),
            })
        elif "EMAIL" in line and ":" in line:
            multi_emails.append({
                "value": line.split(":")[-1],
                "label": _extract_vcard_type(line, "personal"),
            })
    return created


def import_full_backup(conn_factory, contacts_list: list, mode: str = "duplicate") -> int:
    """
    Imports a full JSON backup of contacts.
    :param mode: 'duplicate' (new IDs, append) or 'replace' (wipe all first).
    Returns number of imported contacts.
    """
    if not isinstance(contacts_list, list):
        return 0

    imported = 0
    conn = conn_factory()
    try:
        if mode == "replace":
            conn.execute("DELETE FROM contacts")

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
                    (
                        new_id, display_name, c.get("first_name"), c.get("last_name"),
                        c.get("company"), c.get("role"), c.get("relationship"),
                        c.get("birthday"), c.get("address"), c.get("notes"),
                        c.get("label_color"), c.get("tags"), c.get("photo_path"),
                        c.get("photo_url"),
                        int(bool(c.get("is_emergency", False))),
                        int(bool(c.get("is_public_service", False))),
                        int(bool(c.get("is_favorite", False))),
                        int(c.get("emergency_priority") or 100),
                        c.get("created_at") or now,
                        c.get("updated_at") or now,
                    ),
                )

                for f in c.get("fields", []):
                    conn.execute(
                        "INSERT INTO contact_fields (id, contact_id, field_type, label, value, is_primary) VALUES (?,?,?,?,?,?)",
                        (str(uuid.uuid4()), new_id, f.get("field_type"), f.get("label"), f.get("value"), int(f.get("is_primary", 0))),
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
