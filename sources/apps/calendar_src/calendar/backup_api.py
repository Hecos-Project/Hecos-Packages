"""
MODULE: Calendar Backup API
DESCRIPTION: Provides /api/calendar/backup and /api/calendar/restore routes for Global Backup.
"""

from flask import jsonify, request
from hecos.core.logging import logger
import uuid
from datetime import datetime


def register_backup_routes(app):
    """Registers the backup routes for the calendar plugin."""

    @app.route("/api/calendar/backup", methods=["GET"], endpoint="mbkp_calendar_backup_pkg")
    def calendar_backup():
        """Esporta tutti gli eventi del calendario come JSON."""
        try:
            from hecos.hpm.calendar import store
            conn = store._get_conn()
            try:
                rows = conn.execute(
                    "SELECT * FROM calendar_events ORDER BY start_iso ASC"
                ).fetchall()
            finally:
                conn.close()
            events = [dict(r) for r in rows]
            return jsonify({"ok": True, "count": len(events), "data": events})
        except Exception as e:
            logger.error(f"[CALENDAR BACKUP] calendar_backup error: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/calendar/restore", methods=["POST"], endpoint="mbkp_calendar_restore_pkg")
    def calendar_restore():
        """
        Ripristina eventi calendario da JSON in modo atomico (transazione singola).
        Accetta sia { data: [...] } (Global Backup) sia { events: [...] } (UI Backup).
        """
        try:
            from hecos.hpm.calendar import store

            body = request.get_json(force=True) or {}
            events = body.get("data")
            if events is None:
                events = body.get("events", [])
            mode = body.get("mode", "duplicate")

            if not isinstance(events, list):
                return jsonify({"ok": False, "error": "data must be a list"}), 400

            prepared = []
            for ev in events:
                if not isinstance(ev, dict):
                    continue
                start_iso = (ev.get("start_iso") or ev.get("start") or "").strip()
                if not start_iso:
                    continue
                prepared.append((
                    str(uuid.uuid4()),
                    (ev.get("title") or "Evento").strip() or "Evento",
                    start_iso,
                    (ev.get("end_iso") or ev.get("end") or None),
                    int(bool(ev.get("all_day", ev.get("allDay", 0)))),
                    ev.get("color"),
                    ev.get("notes"),
                    ev.get("linked_reminder_id"),
                    int(bool(ev.get("interactive", 0))),
                    ev.get("external_id"),
                    ev.get("sync_source"),
                    ev.get("created_at") or datetime.utcnow().isoformat(),
                ))

            conn = store._get_conn()
            try:
                conn.execute("BEGIN")
                if mode == "replace":
                    conn.execute("DELETE FROM calendar_events")
                if prepared:
                    conn.executemany(
                        """INSERT INTO calendar_events
                           (id, title, start_iso, end_iso, all_day, color, notes,
                            linked_reminder_id, interactive, external_id, sync_source, created_at)
                           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
                        prepared,
                    )
                conn.commit()
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()

            return jsonify({"ok": True, "imported": len(prepared)})
        except Exception as e:
            logger.error(f"[CALENDAR BACKUP] calendar_restore error: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500
