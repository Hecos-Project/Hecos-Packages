"""
MODULE: Contacts Smart Importer
DESCRIPTION: Multi-format importer (Google Contacts CSV, Outlook/Apple/Generic CSV,
             JSON Backup, vCard 3.0/4.0) with Smart Deduplication & Merge so
             re-importing an address book enriches existing contacts without
             creating duplicates.
"""
from __future__ import annotations

import csv
import io
import re
from typing import Any, Dict, List, Optional, Tuple


def normalize_phone(raw: str) -> str:
    return re.sub(r"[^0-9+]+", "", str(raw or "").strip())


def normalize_email(raw: str) -> str:
    return str(raw or "").strip().lower()


def normalize_name(raw: str) -> str:
    return " ".join(str(raw or "").strip().lower().split())


def _merge_tags(existing_tags: str, new_tags: str) -> str:
    seen = []
    seen_low = set()
    for chunk in (existing_tags or "", new_tags or ""):
        for part in str(chunk).replace(":::", ",").replace(";", ",").split(","):
            clean = part.strip()
            if not clean or clean.startswith("* "):
                continue
            low = clean.lower()
            if low not in seen_low:
                seen_low.add(low)
                seen.append(clean)
    return ", ".join(seen)


def _truthy(val: Any) -> bool:
    if isinstance(val, bool):
        return val
    return str(val or "").strip().lower() in ("1", "true", "yes", "si", "sì", "y")


def parse_csv_contacts(csv_text: str) -> List[Dict[str, Any]]:
    """
    Parse CSV exported from Google Contacts, Outlook, Apple/iCloud, or generic
    spreadsheets into normalized contact dicts ready for upsert/merge.
    """
    reader = csv.DictReader(io.StringIO(csv_text))
    parsed: List[Dict[str, Any]] = []

    for row in reader:
        if not row:
            continue
        low = {str(k or "").strip().lower(): str(v or "").strip() for k, v in row.items() if k is not None}
        if not any(low.values()):
            continue

        # Collect phones (supports Google 'Phone 1 - Value'..'Phone 5 - Value', Outlook, Italian/English headers)
        phones: List[Dict[str, Any]] = []
        seen_ph = set()

        def _add_ph(val: str, lbl: str = "mobile") -> None:
            for piece in str(val or "").split(":::"):
                p = piece.strip()
                np = normalize_phone(p)
                if p and np and np not in seen_ph:
                    seen_ph.add(np)
                    phones.append({"value": p, "label": lbl or "mobile", "is_primary": len(phones) == 0})

        for i in range(1, 6):
            v = low.get(f"phone {i} - value")
            if v:
                _add_ph(v, low.get(f"phone {i} - label") or low.get(f"phone {i} - type") or "mobile")

        for col, lbl in (
            ("phone", "mobile"),
            ("telefono", "mobile"),
            ("cellulare", "mobile"),
            ("mobile", "mobile"),
            ("mobile phone", "mobile"),
            ("home phone", "home"),
            ("telefono casa", "home"),
            ("business phone", "work"),
            ("work phone", "work"),
            ("other phone", "other"),
        ):
            if low.get(col):
                _add_ph(low[col], lbl)

        # Collect emails
        emails: List[Dict[str, Any]] = []
        seen_em = set()

        def _add_em(val: str, lbl: str = "personal") -> None:
            for piece in str(val or "").split(":::"):
                em = piece.strip()
                ne = normalize_email(em)
                if em and ne and ne not in seen_em:
                    seen_em.add(ne)
                    emails.append({"value": em, "label": lbl or "personal", "is_primary": len(emails) == 0})

        for i in range(1, 5):
            v = low.get(f"e-mail {i} - value") or low.get(f"email {i} - value")
            if v:
                _add_em(v, low.get(f"e-mail {i} - label") or low.get(f"e-mail {i} - type") or "personal")

        for col, lbl in (
            ("email", "personal"),
            ("e-mail", "personal"),
            ("e-mail address", "personal"),
            ("email address", "personal"),
            ("mail", "personal"),
            ("e-mail 2 address", "work"),
        ):
            if low.get(col):
                _add_em(low[col], lbl)

        # Collect addresses
        addresses: List[Dict[str, Any]] = []
        for i in range(1, 3):
            v = low.get(f"address {i} - formatted")
            if v:
                addresses.append({"value": v.replace("\n", ", "), "label": low.get(f"address {i} - label") or "Main", "is_primary": len(addresses) == 0})
        if not addresses and (low.get("address") or low.get("indirizzo")):
            addresses.append({"value": low.get("address") or low.get("indirizzo"), "label": "Main", "is_primary": True})

        first = (
            low.get("first name")
            or low.get("first_name")
            or low.get("given name")
            or low.get("nome")
            or ""
        )
        middle = low.get("middle name") or low.get("additional name") or ""
        last = (
            low.get("last name")
            or low.get("last_name")
            or low.get("family name")
            or low.get("cognome")
            or ""
        )
        if middle and first:
            first = f"{first} {middle}".strip()

        display = (
            low.get("display_name")
            or low.get("display name")
            or low.get("full name")
            or low.get("name")
            or f"{first} {last}".strip()
        )
        if not first and display:
            parts = display.split(" ", 1)
            first = parts[0]
            if not last and len(parts) > 1:
                last = parts[1]
        if not first:
            first = (emails[0]["value"].split("@")[0] if emails else (phones[0]["value"] if phones else "Contact"))
        if not display:
            display = f"{first} {last}".strip() or first

        company = (
            low.get("organization name")
            or low.get("organization 1 - name")
            or low.get("company")
            or low.get("azienda")
            or None
        )
        role = (
            low.get("organization title")
            or low.get("organization 1 - title")
            or low.get("job title")
            or low.get("role")
            or low.get("ruolo")
            or low.get("title")
            or None
        )
        tags_raw = low.get("tags") or low.get("tag") or low.get("labels") or low.get("group membership") or ""
        tags = _merge_tags("", tags_raw) or None

        parsed.append({
            "display_name": display,
            "first_name": first,
            "last_name": last or None,
            "company": company,
            "role": role,
            "relationship": low.get("relationship") or low.get("relazione") or None,
            "birthday": low.get("birthday") or low.get("compleanno") or None,
            "notes": low.get("notes") or low.get("note") or None,
            "tags": tags,
            "label_color": low.get("color") or low.get("label_color") or None,
            "is_emergency": _truthy(low.get("is_emergency") or low.get("emergency") or low.get("ice")) or ("emergency" in (tags or "").lower()),
            "is_favorite": _truthy(low.get("is_favorite") or low.get("favorite") or low.get("starred")),
            "is_public_service": _truthy(low.get("is_public_service") or low.get("public")),
            "emergency_priority": int(low.get("emergency_priority") or 100) if str(low.get("emergency_priority") or "").isdigit() else 100,
            "fields": (
                [{"field_type": "phone", **p} for p in phones]
                + [{"field_type": "email", **e} for e in emails]
                + [{"field_type": "address", **a} for a in addresses]
            ),
        })

    return parsed


def upsert_contacts_smart(
    contacts_list: List[Dict[str, Any]],
    *,
    mode: str = "merge",
) -> Tuple[int, int]:
    """
    Import a list of normalized contacts into `contacts.db`.
    Modes:
      - 'merge' (default): deduplicate by primary phone, email, or normalized name;
                           enrich missing metadata & append only new phones/emails.
      - 'duplicate': always insert as new contacts.
      - 'replace': wipe existing contacts first, then insert all.
    Returns (created_count, merged_count).
    """
    from hecos.hpm.contacts import store

    if not isinstance(contacts_list, list):
        return 0, 0

    norm_mode = str(mode or "merge").strip().lower()
    if norm_mode == "replace":
        # Delegate full replace to store then return
        count = store.import_full_backup(contacts_list, mode="replace")
        return count, 0
    if norm_mode == "duplicate":
        count = store.import_full_backup(contacts_list, mode="duplicate")
        return count, 0

    # Build fast in-memory lookup indexes for Smart Merge
    existing_all = store.list_all(limit=100_000)
    by_phone: Dict[str, Dict[str, Any]] = {}
    by_email: Dict[str, Dict[str, Any]] = {}
    by_name: Dict[str, Dict[str, Any]] = {}

    def _index_contact(c: Dict[str, Any]) -> None:
        nn = normalize_name(c.get("display_name") or "")
        if nn:
            by_name[nn] = c
        for f in c.get("fields", []):
            ft = f.get("field_type")
            if ft == "phone":
                np = normalize_phone(f.get("value", ""))
                if np:
                    by_phone[np] = c
            elif ft == "email":
                ne = normalize_email(f.get("value", ""))
                if ne:
                    by_email[ne] = c

    for ex in existing_all:
        _index_contact(ex)

    created = 0
    merged = 0

    for item in contacts_list:
        if not isinstance(item, dict):
            continue
        fields_in = list(item.get("fields") or [])
        dn = item.get("display_name") or f"{item.get('first_name') or ''} {item.get('last_name') or ''}".strip() or "Imported"
        first = item.get("first_name") or dn.split(" ", 1)[0]

        match: Optional[Dict[str, Any]] = None
        for f in fields_in:
            if f.get("field_type") == "phone":
                np = normalize_phone(f.get("value", ""))
                if np and np in by_phone:
                    match = by_phone[np]
                    break
        if match is None:
            for f in fields_in:
                if f.get("field_type") == "email":
                    ne = normalize_email(f.get("value", ""))
                    if ne and ne in by_email:
                        match = by_email[ne]
                        break
        if match is None:
            nn = normalize_name(dn)
            if nn and nn in by_name:
                match = by_name[nn]

        if match is not None:
            # Merge missing core metadata + union tags + promote emergency/favorite flags
            patch: Dict[str, Any] = {}
            for col in ("last_name", "company", "role", "relationship", "birthday", "address", "notes", "label_color"):
                if not match.get(col) and item.get(col):
                    patch[col] = item[col]
            merged_tags = _merge_tags(match.get("tags") or "", item.get("tags") or "")
            if merged_tags and merged_tags != (match.get("tags") or ""):
                patch["tags"] = merged_tags
            if item.get("is_emergency") and not match.get("is_emergency"):
                patch["is_emergency"] = True
            if item.get("is_favorite") and not match.get("is_favorite"):
                patch["is_favorite"] = True
            if item.get("is_public_service") and not match.get("is_public_service"):
                patch["is_public_service"] = True
            if patch:
                store.update(match["id"], **patch)

            # Append only non-duplicate multi-value fields
            ex_keys = set()
            for ef in match.get("fields", []):
                ft = ef.get("field_type")
                val = ef.get("value", "")
                if ft == "phone":
                    ex_keys.add(("phone", normalize_phone(val)))
                elif ft == "email":
                    ex_keys.add(("email", normalize_email(val)))
                else:
                    ex_keys.add((ft, str(val).strip().lower()))

            for nf in fields_in:
                ft = nf.get("field_type")
                val = str(nf.get("value") or "").strip()
                if not ft or not val:
                    continue
                k = ("phone", normalize_phone(val)) if ft == "phone" else (("email", normalize_email(val)) if ft == "email" else (ft, val.lower()))
                if k not in ex_keys:
                    store.add_field(match["id"], ft, val, label=nf.get("label") or ft, is_primary=False)
                    ex_keys.add(k)

            refreshed = store.get_by_id(match["id"])
            if refreshed:
                _index_contact(refreshed)
            merged += 1
        else:
            new_c = store.add(
                first_name=first,
                last_name=item.get("last_name"),
                display_name=dn,
                company=item.get("company"),
                role=item.get("role"),
                relationship=item.get("relationship"),
                birthday=item.get("birthday"),
                address=item.get("address"),
                notes=item.get("notes"),
                label_color=item.get("label_color"),
                tags=item.get("tags"),
                photo_path=item.get("photo_path"),
                is_emergency=bool(item.get("is_emergency", False)),
                is_public_service=bool(item.get("is_public_service", False)),
                is_favorite=bool(item.get("is_favorite", False)),
                emergency_priority=int(item.get("emergency_priority") or 100),
            )
            for nf in fields_in:
                ft = nf.get("field_type")
                val = str(nf.get("value") or "").strip()
                if ft and val:
                    store.add_field(new_c["id"], ft, val, label=nf.get("label") or ft, is_primary=bool(nf.get("is_primary", False)))
            refreshed = store.get_by_id(new_c["id"])
            if refreshed:
                _index_contact(refreshed)
            created += 1

    return created, merged
