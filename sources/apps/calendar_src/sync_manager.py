"""
MODULE: Calendar Sync Manager
DESCRIPTION: Handles fetching and parsing of external iCal feeds (Google, Apple, Outlook).
             Supports webcal:// normalization, malformed VEVENT skipping, full field upserts
             (title, start, end, all_day, notes), STATUS:CANCELLED removal, and bounded
             RRULE recurrence expansion via python-dateutil.
"""

import requests
from icalendar import Calendar
from datetime import datetime, date, timedelta
import pytz
from hecos.core.logging import logger
from hecos.hpm.calendar import store


def normalize_feed_url(url: str) -> str:
    """Normalizes webcal:// / webcals:// URLs (Apple iCloud) to https://."""
    u = (url or "").strip()
    if u.lower().startswith("webcal://"):
        return "https://" + u[9:]
    if u.lower().startswith("webcals://"):
        return "https://" + u[10:]
    return u


def sync_all(sync_urls):
    """Syncs all configured external calendar URLs."""
    if not sync_urls:
        return 0

    total_new = 0
    for raw_url in sync_urls:
        url = normalize_feed_url(raw_url)
        if not url:
            continue
        try:
            logger.info("CALENDAR", f"Syncing external feed: {url[:48]}...")
            data = fetch_ics(url)
            if data:
                count = parse_and_store(data, url)
                total_new += count
                logger.info("CALENDAR", f"Sync complete for {url[:48]}. Events added: {count}")
        except Exception as e:
            logger.error(f"CALENDAR: Failed to sync {url}: {e}")

    return total_new


def fetch_ics(url):
    """Fetches the .ics data from a URL (supporting webcal://)."""
    norm_url = normalize_feed_url(url)
    try:
        response = requests.get(norm_url, timeout=15)
        response.raise_for_status()
        return response.content
    except Exception as e:
        logger.error(f"CALENDAR: Error fetching ICS from {norm_url}: {e}")
        return None


def _expand_rrule(rrule_prop, start_dt, end_dt, all_day: bool, max_occurrences: int = 120):
    """
    Expands an iCalendar RRULE into a bounded list of (occ_start, occ_end) tuples.
    Window: 30 days ago .. 365 days ahead (or start_dt if further in future).
    Falls back to [(start_dt, end_dt)] if dateutil is unavailable or parsing fails.
    """
    try:
        from dateutil.rrule import rrulestr
        now_utc = datetime.utcnow()
        win_start = now_utc - timedelta(days=30)
        win_end = now_utc + timedelta(days=365)

        dtstart_naive = _to_naive_dt(start_dt)
        duration = None
        if end_dt is not None:
            try:
                duration = _to_naive_dt(end_dt) - dtstart_naive
            except Exception:
                duration = None

        raw_rule = rrule_prop.to_ical().decode("utf-8", errors="ignore")
        # Normalize UNTIL to naive UTC so dateutil never hits naive/aware TypeError
        parts = []
        for seg in raw_rule.split(";"):
            if seg.upper().startswith("UNTIL="):
                uval = seg.split("=", 1)[1].rstrip("Z")
                parts.append("UNTIL=" + uval)
            else:
                parts.append(seg)
        rule_str = ";".join(parts)

        rule = rrulestr(rule_str, dtstart=dtstart_naive)
        occs = []
        for occ in rule:
            if occ > win_end and len(occs) > 0:
                break
            if occ >= win_start or dtstart_naive >= win_start:
                occ_end = (occ + duration) if duration is not None else None
                occs.append((occ, occ_end))
                if len(occs) >= max_occurrences:
                    break
            elif occ > win_end:
                break
        return occs if occs else [(dtstart_naive, (_to_naive_dt(end_dt) if end_dt is not None else None))]
    except Exception as e:
        logger.debug("CALENDAR", f"RRULE expansion fallback for {start_dt}: {e}")
        return [(_to_naive_dt(start_dt), (_to_naive_dt(end_dt) if end_dt is not None else None))]


def _to_naive_dt(dt_obj) -> datetime:
    if isinstance(dt_obj, datetime):
        if dt_obj.tzinfo:
            return dt_obj.astimezone(pytz.UTC).replace(tzinfo=None)
        return dt_obj
    if isinstance(dt_obj, date):
        return datetime.combine(dt_obj, datetime.min.time())
    raise ValueError(f"Unsupported date object: {dt_obj!r}")


def _to_iso(dt_obj):
    """Converts date/datetime to ISO string."""
    if isinstance(dt_obj, datetime):
        if dt_obj.tzinfo:
            dt_obj = dt_obj.astimezone(pytz.UTC).replace(tzinfo=None)
        return dt_obj.isoformat()
    elif isinstance(dt_obj, date):
        return datetime.combine(dt_obj, datetime.min.time()).isoformat()
    return str(dt_obj)


def _find_by_external_id(uid: str, source_url: str | None = None):
    """Helper to find an event by its external UID (preferring matching source)."""
    conn = store._get_conn()
    try:
        if source_url:
            row = conn.execute(
                "SELECT * FROM calendar_events WHERE external_id = ? AND sync_source = ?",
                (uid, source_url),
            ).fetchone()
            if row:
                return store._row_to_dict(row)
        row = conn.execute(
            "SELECT * FROM calendar_events WHERE external_id = ?",
            (uid,),
        ).fetchone()
        return store._row_to_dict(row) if row else None
    finally:
        conn.close()


def _upsert_event(ext_id: str, source_url: str, title: str, start_iso: str,
                  end_iso: str | None, all_day: bool, notes: str | None) -> bool:
    """Inserts a new external event or updates existing if ANY synced field changed. Returns True if newly added."""
    existing = _find_by_external_id(ext_id, source_url)
    if existing:
        changed = (
            existing.get("title") != title
            or existing.get("start_iso") != start_iso
            or (existing.get("end_iso") or None) != (end_iso or None)
            or bool(existing.get("all_day")) != bool(all_day)
            or (existing.get("notes") or None) != (notes or None)
        )
        if changed:
            store.update(
                existing["id"],
                title=title,
                start_iso=start_iso,
                end_iso=end_iso,
                all_day=all_day,
                notes=notes,
            )
        return False

    store.add(
        title=title,
        start_iso=start_iso,
        end_iso=end_iso,
        all_day=all_day,
        external_id=ext_id,
        sync_source=source_url,
        notes=notes,
        color="#3498db",
    )
    return True


def parse_and_store(ics_data, source_url):
    """Parses ICS data and updates the local store (skipping malformed VEVENTs)."""
    source_url = normalize_feed_url(source_url)
    try:
        cal = Calendar.from_ical(ics_data)
    except Exception as e:
        logger.error(f"CALENDAR: Error parsing ICS data from {source_url}: {e}")
        return 0

    added = 0
    seen_ext_ids: set[str] = set()
    valid_vevents = 0
    skipped = 0

    for component in cal.walk():
        if component.name != "VEVENT":
            continue
        try:
            raw_uid = component.get("uid")
            raw_start = component.get("dtstart")
            if raw_start is None or getattr(raw_start, "dt", None) is None:
                skipped += 1
                logger.debug("CALENDAR", f"Skipping VEVENT without DTSTART in {source_url}")
                continue

            status = str(component.get("status") or "").upper().strip()
            uid = str(raw_uid).strip() if raw_uid is not None else ""
            raw_summary = component.get("summary")
            title = str(raw_summary).strip() if raw_summary is not None else "Untitled Event"
            if not title:
                title = "Untitled Event"

            start_dt = raw_start.dt
            raw_end = component.get("dtend")
            end_dt = raw_end.dt if (raw_end is not None and getattr(raw_end, "dt", None) is not None) else None
            raw_desc = component.get("description")
            notes = str(raw_desc).strip() if raw_desc is not None else None
            if notes == "":
                notes = None

            all_day = isinstance(start_dt, date) and not isinstance(start_dt, datetime)
            if not uid:
                uid = f"auto:{title}:{_to_iso(start_dt)}"

            # Handle explicitly cancelled VEVENTs
            if status == "CANCELLED":
                conn = store._get_conn()
                try:
                    conn.execute(
                        "DELETE FROM calendar_events WHERE sync_source = ? AND (external_id = ? OR external_id LIKE ?)",
                        (source_url, uid, f"{uid}::%"),
                    )
                    conn.commit()
                finally:
                    conn.close()
                valid_vevents += 1
                continue

            valid_vevents += 1
            rrule_prop = component.get("rrule")
            if rrule_prop is not None:
                occurrences = _expand_rrule(rrule_prop, start_dt, end_dt, all_day)
                for occ_start, occ_end in occurrences:
                    s_iso = _to_iso(occ_start)
                    e_iso = _to_iso(occ_end) if occ_end is not None else None
                    occ_id = f"{uid}::{s_iso}"
                    seen_ext_ids.add(occ_id)
                    if _upsert_event(occ_id, source_url, title, s_iso, e_iso, all_day, notes):
                        added += 1
            else:
                s_iso = _to_iso(start_dt)
                e_iso = _to_iso(end_dt) if end_dt is not None else None
                seen_ext_ids.add(uid)
                if _upsert_event(uid, source_url, title, s_iso, e_iso, all_day, notes):
                    added += 1
        except Exception as ev_err:
            skipped += 1
            logger.warning(f"CALENDAR: Skipping malformed VEVENT in {source_url}: {ev_err}")

    # Prune stale events removed from remote feed (only if feed had valid events parsed cleanly)
    if valid_vevents > 0 and skipped == 0:
        conn = store._get_conn()
        try:
            rows = conn.execute(
                "SELECT id, external_id FROM calendar_events WHERE sync_source = ? AND external_id IS NOT NULL",
                (source_url,),
            ).fetchall()
            stale_ids = [r["id"] for r in rows if r["external_id"] not in seen_ext_ids]
            if stale_ids:
                conn.executemany("DELETE FROM calendar_events WHERE id = ?", [(sid,) for sid in stale_ids])
                conn.commit()
                logger.info("CALENDAR", f"Pruned {len(stale_ids)} removed events from {source_url[:48]}")
        finally:
            conn.close()

    return added
