"""
MODULE: Contacts Modular Emergency & Utility Packs
DESCRIPTION: Zero-hardcode Emergency Pack loader & manager for Address Book.
             Discovers regional JSON packs dynamically from:
               1. Active installed HPM packages (`packages.db` status == 'installed')
                  that contain an `emergency_packs/` folder (e.g. `emergency_numbers_pack`
                  HPM library installed at `hecos/hpm/libraries/emergency_numbers_pack/`).
               2. User custom/imported packs in `hecos/memory/contact_emergency_packs/*.json`.
             Also supports auto-installing `emergency_numbers_pack` from the HPM Store
             (or reporting Store availability for manual installation), Export/Import JSON,
             regional language auto-detection, and replace-on-switch seeding.
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Dict, List, Optional, Sequence

DEFAULT_EMERGENCY_LIBRARY_ID = "emergency_numbers_pack"


def _default_hecos_root() -> str:
    import hecos
    return os.path.dirname(os.path.abspath(hecos.__file__))


def _get_user_packs_dir() -> Path:
    root = Path(_default_hecos_root())
    out = root / "memory" / "contact_emergency_packs"
    out.mkdir(parents=True, exist_ok=True)
    return out


def _sanitize_pack_code(raw: str) -> str:
    cleaned = re.sub(r"[^A-Z0-9_-]+", "_", str(raw or "").strip().upper()).strip("_-")
    return (cleaned or "CUSTOM")[:24]


def _norm_phone(val: str) -> str:
    return re.sub(r"[^0-9#+]+", "", str(val or "").strip())


def _normalize_pack_dict(raw: dict, *, is_custom: bool = False, source_pkg: str = "") -> Optional[Dict]:
    if not isinstance(raw, dict):
        return None
    code = _sanitize_pack_code(raw.get("code") or raw.get("country") or "")
    contacts_in = raw.get("contacts")
    if not code or not isinstance(contacts_in, list) or not contacts_in:
        return None

    clean_contacts = []
    for idx, c in enumerate(contacts_in, start=1):
        if not isinstance(c, dict):
            continue
        phone = str(c.get("phone") or "").strip()
        if not phone:
            continue
        dname = str(c.get("display_name") or c.get("first_name") or f"Emergency {phone}").strip()
        fname = str(c.get("first_name") or dname[:40]).strip()
        clean_contacts.append({
            "first_name": fname,
            "display_name": dname,
            "company": str(c.get("company") or "").strip(),
            "role": str(c.get("role") or "").strip(),
            "relationship": str(c.get("relationship") or "Emergency").strip(),
            "phone": phone,
            "notes": str(c.get("notes") or "").strip(),
            "tags": str(c.get("tags") or "emergency, public").strip(),
            "label_color": str(c.get("label_color") or "#ef4444").strip(),
            "emergency_priority": int(c.get("emergency_priority") or idx),
        })

    if not clean_contacts:
        return None

    return {
        "schema_version": str(raw.get("schema_version") or "1.0"),
        "code": code,
        "flag": str(raw.get("flag") or "🌐").strip(),
        "languages": [str(x).lower() for x in (raw.get("languages") or []) if str(x).strip()],
        "label": str(raw.get("label") or raw.get("name") or f"{code} Emergency Pack").strip(),
        "is_custom": bool(is_custom),
        "source_pkg": source_pkg,
        "contacts": clean_contacts,
    }


def _scan_installed_library_pack_dirs(packages_data_dir: Optional[str] = None) -> List[tuple[str, Path]]:
    """
    Return `[(pkg_id, emergency_packs_path)]` for every active (`status == 'installed'`)
    HPM package in `packages.db` that contains an `emergency_packs/` folder.
    """
    found: List[tuple[str, Path]] = []
    try:
        from hecos.core.package_manager.registry import PackageRegistry

        reg = PackageRegistry(data_dir=packages_data_dir)
        for rec in reg.list_all():
            if rec.get("status") != "installed":
                continue
            install_path = str(rec.get("install_path") or "").strip()
            if not install_path:
                continue
            ep_dir = Path(install_path) / "emergency_packs"
            if ep_dir.is_dir():
                found.append((str(rec.get("id") or ""), ep_dir))
    except Exception:
        pass
    return found


def get_emergency_library_status(
    *,
    library_id: str = DEFAULT_EMERGENCY_LIBRARY_ID,
    packages_data_dir: Optional[str] = None,
    hecos_root: Optional[str] = None,
) -> Dict:
    """Report whether the official Emergency Numbers HPM Library is installed or available in Store."""
    root = hecos_root or _default_hecos_root()
    data_dir = packages_data_dir or os.path.join(root, "data")
    installed = False
    try:
        from hecos.core.package_manager.registry import PackageRegistry
        rec = PackageRegistry(data_dir=data_dir).get(library_id)
        installed = bool(rec and rec.get("status") == "installed")
    except Exception:
        pass

    store_entry = None
    try:
        from hecos.core.proactive.presets.dependencies import _load_store_catalog_map
        s_map = _load_store_catalog_map(root)
        store_entry = s_map.get(library_id)
    except Exception:
        pass

    local_hpkg_available = False
    if store_entry and store_entry.get("version"):
        ver = str(store_entry["version"])
        for rel in ("..", "..\\.."):
            cand = os.path.abspath(os.path.join(root, rel, "Hecos-Packages", "packages", "libraries", f"{library_id}-{ver}.hpkg"))
            if os.path.isfile(cand):
                local_hpkg_available = True
                break

    return {
        "library_id": library_id,
        "library_installed": installed,
        "library_in_store": bool(store_entry) or local_hpkg_available,
        "library_name": (store_entry or {}).get("name") or "Emergency Numbers Pack",
        "library_version": (store_entry or {}).get("version") or "",
    }


def install_emergency_library(
    *,
    library_id: str = DEFAULT_EMERGENCY_LIBRARY_ID,
    packages_data_dir: Optional[str] = None,
    hecos_root: Optional[str] = None,
    allow_unsigned: bool = False,
) -> Dict:
    """
    Download/locate `emergency_numbers_pack` (.hpkg library) from the HPM Store
    and install it atomically via HPM `PackageInstaller`.
    """
    from hecos.core.package_manager.installer import PackageInstaller
    from hecos.core.package_manager.registry import PackageRegistry
    from hecos.core.proactive.presets.dependencies import _load_store_catalog_map
    import urllib.request

    root = hecos_root or _default_hecos_root()
    data_dir = packages_data_dir or os.path.join(root, "data")
    reg = PackageRegistry(data_dir=data_dir)
    installer = PackageInstaller(hecos_root=root, registry=reg)
    store_map = _load_store_catalog_map(root)
    s_entry = store_map.get(library_id) or {}
    ver = str(s_entry.get("version") or "").strip()
    dl_url = str(s_entry.get("download_url") or "").strip()

    pkg_bytes = None
    if ver:
        for rel in ("..", os.path.join("..", "..")):
            lc = os.path.abspath(os.path.join(root, rel, "Hecos-Packages", "packages", "libraries", f"{library_id}-{ver}.hpkg"))
            if os.path.isfile(lc):
                with open(lc, "rb") as fh:
                    pkg_bytes = fh.read()
                break

    if pkg_bytes is None and dl_url:
        if os.path.isfile(dl_url):
            with open(dl_url, "rb") as fh:
                pkg_bytes = fh.read()
        elif dl_url.startswith(("http://", "https://")):
            req = urllib.request.Request(dl_url, headers={"User-Agent": "Hecos-HPM/1.5"})
            with urllib.request.urlopen(req, timeout=30) as resp:
                pkg_bytes = resp.read()

    if pkg_bytes is None:
        return {
            "ok": False,
            "error": f"Library '{library_id}' not found in HPM Store. Open Module Manager -> Store to sync repositories.",
        }

    res = installer.install_bytes(pkg_bytes, require_signature=not allow_unsigned)
    if not res.success:
        return {"ok": False, "error": res.error or "Failed installing Emergency Numbers Pack library"}

    return {
        "ok": True,
        "library_id": library_id,
        "packs": list_available_packs(packages_data_dir=data_dir),
    }


def load_all_emergency_packs(
    *,
    packages_data_dir: Optional[str] = None,
    extra_packs_dirs: Optional[Sequence[Path | str]] = None,
) -> Dict[str, Dict]:
    """
    Load Emergency Packs strictly from installed HPM libraries + user custom packs
    (and optional `extra_packs_dirs` in tests). Zero hardcoded regional data in core!
    """
    packs: Dict[str, Dict] = {}

    for pkg_id, ep_dir in _scan_installed_library_pack_dirs(packages_data_dir=packages_data_dir):
        for fpath in sorted(ep_dir.glob("*.json")):
            try:
                raw = json.loads(fpath.read_text(encoding="utf-8"))
                parsed = _normalize_pack_dict(raw, is_custom=False, source_pkg=pkg_id)
                if parsed:
                    packs[parsed["code"]] = parsed
            except Exception:
                continue

    if extra_packs_dirs:
        for d in extra_packs_dirs:
            dp = Path(d)
            if not dp.is_dir():
                continue
            for fpath in sorted(dp.glob("*.json")):
                try:
                    raw = json.loads(fpath.read_text(encoding="utf-8"))
                    parsed = _normalize_pack_dict(raw, is_custom=False, source_pkg="test_dir")
                    if parsed:
                        packs[parsed["code"]] = parsed
                except Exception:
                    continue

    user_dir = _get_user_packs_dir()
    if user_dir.is_dir():
        for fpath in sorted(user_dir.glob("*.json")):
            try:
                raw = json.loads(fpath.read_text(encoding="utf-8"))
                parsed = _normalize_pack_dict(raw, is_custom=True, source_pkg="user_custom")
                if parsed:
                    packs[parsed["code"]] = parsed
            except Exception:
                continue

    return packs


def resolve_recommended_pack_for_language(
    lang_code: Optional[str] = None,
    *,
    packages_data_dir: Optional[str] = None,
    extra_packs_dirs: Optional[Sequence[Path | str]] = None,
) -> str:
    """Resolve the best regional emergency pack code given a UI/TTS language code."""
    raw = str(lang_code or "").strip().lower().replace("_", "-")
    if not raw or raw == "auto":
        try:
            from hecos.core.llm.brain import load_config
            cfg = load_config() or {}
            raw = str(cfg.get("language") or "en").strip().lower().replace("_", "-")
        except Exception:
            raw = "en"

    base = raw.split("-")[0]
    explicit_map = {
        "it": "IT",
        "ja": "JP",
        "jp": "JP",
        "zh": "CN",
        "cn": "CN",
        "fr": "FR",
        "de": "DE",
        "es": "ES",
        "pt": "BR",
        "en-gb": "UK",
        "en-us": "US",
        "en": "US",
    }
    cand = explicit_map.get(raw) or explicit_map.get(base, "EU")

    packs = load_all_emergency_packs(
        packages_data_dir=packages_data_dir,
        extra_packs_dirs=extra_packs_dirs,
    )
    if cand in packs or not packs:
        return cand
    return next(iter(packs.keys()), cand)


def _primary_phone(contact: Dict) -> str:
    for f in contact.get("fields", []):
        if f.get("field_type") == "phone" and f.get("value"):
            return _norm_phone(f.get("value", ""))
    return ""


def _pack_signatures(pack: Dict) -> set[tuple[str, str]]:
    return {
        (str(item.get("display_name") or "").strip().lower(), _norm_phone(item.get("phone", "")))
        for item in pack.get("contacts", [])
    }


def _identify_pack_country(contact: Dict, packs: Optional[Dict[str, Dict]] = None) -> Optional[str]:
    if not contact.get("is_public_service"):
        return None
    all_packs = packs if packs is not None else load_all_emergency_packs()
    tags = [t.strip().lower() for t in str(contact.get("tags") or "").split(",") if t.strip()]
    for t in tags:
        if t.startswith("pack:"):
            return _sanitize_pack_code(t.split(":", 1)[1])

    sig = (str(contact.get("display_name") or "").strip().lower(), _primary_phone(contact))
    for code, pack in all_packs.items():
        if sig in _pack_signatures(pack):
            return code

    if "emergency_pack" in tags:
        return "CUSTOM"
    return None


def list_available_packs(
    *,
    packages_data_dir: Optional[str] = None,
    extra_packs_dirs: Optional[Sequence[Path | str]] = None,
) -> List[Dict]:
    packs = load_all_emergency_packs(
        packages_data_dir=packages_data_dir,
        extra_packs_dirs=extra_packs_dirs,
    )
    priority = {"IT": 1, "EU": 2, "US": 3, "UK": 4, "FR": 5, "DE": 6, "ES": 7, "JP": 8, "CN": 9, "BR": 10}
    ordered = sorted(
        packs.values(),
        key=lambda p: (0 if p.get("is_custom") else 1, priority.get(p["code"], 50), p["code"]),
    )
    return [
        {
            "code": pack["code"],
            "country": pack["code"],
            "flag": pack.get("flag", "🌐"),
            "label": pack["label"],
            "name": pack["label"],
            "count": len(pack["contacts"]),
            "is_custom": bool(pack.get("is_custom")),
            "source_pkg": pack.get("source_pkg", ""),
        }
        for pack in ordered
    ]


def get_active_emergency_pack(
    *,
    packages_data_dir: Optional[str] = None,
    extra_packs_dirs: Optional[Sequence[Path | str]] = None,
) -> Dict:
    from hecos.hpm.contacts import store

    packs = load_all_emergency_packs(
        packages_data_dir=packages_data_dir,
        extra_packs_dirs=extra_packs_dirs,
    )
    counts: Dict[str, int] = {}
    total = 0
    for c in store.list_all(limit=100_000):
        code = _identify_pack_country(c, packs=packs)
        if code:
            total += 1
            counts[code] = counts.get(code, 0) + 1

    active_countries = sorted(counts.keys(), key=lambda k: (-counts[k], k))
    lib_status = get_emergency_library_status(packages_data_dir=packages_data_dir)
    return {
        "active_country": active_countries[0] if active_countries else "",
        "active_countries": active_countries,
        "active_count": total,
        "recommended_country": resolve_recommended_pack_for_language(
            packages_data_dir=packages_data_dir,
            extra_packs_dirs=extra_packs_dirs,
        ),
        **lib_status,
    }


def clear_emergency_packs(
    country_code: Optional[str] = None,
    *,
    packages_data_dir: Optional[str] = None,
    extra_packs_dirs: Optional[Sequence[Path | str]] = None,
) -> Dict:
    from hecos.hpm.contacts import store

    packs = load_all_emergency_packs(
        packages_data_dir=packages_data_dir,
        extra_packs_dirs=extra_packs_dirs,
    )
    target = _sanitize_pack_code(country_code) if country_code else None
    removed = 0
    for c in store.list_all(limit=100_000):
        detected = _identify_pack_country(c, packs=packs)
        if not detected:
            continue
        if target and detected != target:
            continue
        if store.delete(c["id"]):
            removed += 1

    return {"ok": True, "country": target or "", "removed": removed}


def _merge_pack_tags(base_tags: str, code: str) -> str:
    parts = [t.strip() for t in str(base_tags or "").split(",") if t.strip()]
    lower = {p.lower() for p in parts}
    for extra in ("emergency_pack", f"pack:{code}"):
        if extra.lower() not in lower:
            parts.append(extra)
            lower.add(extra.lower())
    return ", ".join(parts)


def seed_emergency_pack(
    country_code: str = "IT",
    *,
    replace_existing: bool = True,
    lang_hint: Optional[str] = None,
    packages_data_dir: Optional[str] = None,
    extra_packs_dirs: Optional[Sequence[Path | str]] = None,
) -> Dict:
    from hecos.hpm.contacts import store

    raw_code = str(country_code or "").strip().upper()
    if raw_code in ("", "NONE", "OFF", "CLEAR"):
        cleared = clear_emergency_packs(
            packages_data_dir=packages_data_dir,
            extra_packs_dirs=extra_packs_dirs,
        )
        return {
            "ok": True,
            "country": "",
            "pack_name": "None",
            "added": 0,
            "removed": cleared["removed"],
            "skipped": 0,
            "created_ids": [],
        }

    code = (
        resolve_recommended_pack_for_language(
            lang_hint,
            packages_data_dir=packages_data_dir,
            extra_packs_dirs=extra_packs_dirs,
        )
        if raw_code == "AUTO"
        else _sanitize_pack_code(raw_code)
    )
    packs = load_all_emergency_packs(
        packages_data_dir=packages_data_dir,
        extra_packs_dirs=extra_packs_dirs,
    )
    pack = packs.get(code)
    if not pack:
        raise ValueError(
            f"Emergency pack '{code}' is not available. Install 'Emergency Numbers Pack' from Module Manager -> Store or import a custom pack JSON."
        )

    target_sigs = _pack_signatures(pack)
    existing = store.list_all(limit=100_000)

    removed = 0
    kept_existing = []
    for c in existing:
        detected = _identify_pack_country(c, packs=packs)
        sig = (str(c.get("display_name") or "").strip().lower(), _primary_phone(c))
        if replace_existing and detected is not None and sig not in target_sigs:
            if store.delete(c["id"]):
                removed += 1
            continue
        kept_existing.append(c)

    existing_phones = set()
    for c in kept_existing:
        for f in c.get("fields", []):
            if f.get("field_type") == "phone":
                np = _norm_phone(f.get("value", ""))
                if np:
                    existing_phones.add(np)

    added = 0
    skipped = 0
    created_ids = []
    for item in pack["contacts"]:
        phone = item["phone"]
        if _norm_phone(phone) in existing_phones:
            skipped += 1
            continue
        c = store.add(
            first_name=item["first_name"],
            display_name=item["display_name"],
            company=item.get("company"),
            role=item.get("role"),
            relationship=item.get("relationship"),
            notes=item.get("notes"),
            tags=_merge_pack_tags(item.get("tags", ""), code),
            label_color=item.get("label_color"),
            is_emergency=True,
            is_public_service=True,
            is_favorite=False,
            emergency_priority=int(item.get("emergency_priority", 10)),
        )
        store.add_field(c["id"], "phone", phone, label="emergency", is_primary=True)
        existing_phones.add(_norm_phone(phone))
        created_ids.append(c["id"])
        added += 1

    return {
        "ok": True,
        "country": code,
        "pack_name": pack["label"],
        "added": added,
        "removed": removed,
        "skipped": skipped,
        "created_ids": created_ids,
    }


def export_emergency_pack(
    country_code: Optional[str] = None,
    *,
    packages_data_dir: Optional[str] = None,
    extra_packs_dirs: Optional[Sequence[Path | str]] = None,
) -> Dict:
    from hecos.hpm.contacts import store

    packs = load_all_emergency_packs(
        packages_data_dir=packages_data_dir,
        extra_packs_dirs=extra_packs_dirs,
    )
    if country_code:
        code = _sanitize_pack_code(country_code)
        if code in packs:
            data = dict(packs[code])
            data["format"] = "hecos-emergency-pack"
            return data

    public_rows = [c for c in store.list_all(limit=100_000) if c.get("is_public_service")]
    contacts_out = []
    detected_code = ""
    for idx, c in enumerate(public_rows, start=1):
        ph = ""
        for f in c.get("fields", []):
            if f.get("field_type") == "phone" and f.get("value"):
                ph = str(f.get("value")).strip()
                break
        if not ph:
            continue
        if not detected_code:
            detected_code = _identify_pack_country(c, packs=packs) or "CUSTOM"
        clean_tags = ", ".join(
            t.strip()
            for t in str(c.get("tags") or "").split(",")
            if t.strip() and t.strip().lower() != "emergency_pack" and not t.strip().lower().startswith("pack:")
        )
        contacts_out.append({
            "first_name": c.get("first_name") or c.get("display_name") or "Emergency",
            "display_name": c.get("display_name") or c.get("first_name") or ph,
            "company": c.get("company") or "",
            "role": c.get("role") or "",
            "relationship": c.get("relationship") or "Emergency",
            "phone": ph,
            "notes": c.get("notes") or "",
            "tags": clean_tags or "emergency, public",
            "label_color": c.get("label_color") or "#ef4444",
            "emergency_priority": int(c.get("emergency_priority") or idx),
        })

    final_code = _sanitize_pack_code(country_code or detected_code or "CUSTOM")
    return {
        "schema_version": "1.0",
        "format": "hecos-emergency-pack",
        "code": final_code,
        "flag": "🌐",
        "label": f"{final_code} Custom Emergency Pack",
        "contacts": contacts_out,
    }


def import_emergency_pack(
    raw_data: dict,
    *,
    apply_now: bool = True,
    packages_data_dir: Optional[str] = None,
    extra_packs_dirs: Optional[Sequence[Path | str]] = None,
) -> Dict:
    if not isinstance(raw_data, dict):
        raise ValueError("Emergency pack must be a valid JSON object.")
    candidate = dict(raw_data.get("pack") if isinstance(raw_data.get("pack"), dict) else raw_data)
    parsed = _normalize_pack_dict(candidate, is_custom=True, source_pkg="user_custom")
    if not parsed:
        raise ValueError("Invalid emergency pack: requires 'code' and at least one contact with a phone number.")

    user_dir = _get_user_packs_dir()
    user_dir.mkdir(parents=True, exist_ok=True)
    out_path = user_dir / f"{parsed['code']}.json"
    to_save = {
        "schema_version": parsed["schema_version"],
        "format": "hecos-emergency-pack",
        "code": parsed["code"],
        "flag": parsed["flag"],
        "languages": parsed["languages"],
        "label": parsed["label"],
        "contacts": parsed["contacts"],
    }
    out_path.write_text(json.dumps(to_save, indent=2, ensure_ascii=False), encoding="utf-8")

    seed_res = None
    if apply_now:
        seed_res = seed_emergency_pack(
            parsed["code"],
            replace_existing=True,
            packages_data_dir=packages_data_dir,
            extra_packs_dirs=extra_packs_dirs,
        )

    return {"ok": True, "pack": to_save, "applied": seed_res}


def delete_custom_emergency_pack(country_code: str) -> bool:
    code = _sanitize_pack_code(country_code)
    target = _get_user_packs_dir() / f"{code}.json"
    if target.is_file():
        target.unlink()
        return True
    return False
