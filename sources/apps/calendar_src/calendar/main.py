"""
MODULE: Calendar WebUI Extension — Backend Routes
DESCRIPTION: Flask REST API for the calendar sidebar widget and config panel.
             Registered at boot via extension_loader (eager_load: true).
"""

import os
from hecos.core.logging import logger


def init_routes(app, root_dir: str = None):
    """
    Registers Calendar REST API routes under /api/ext/calendar.
    Called by extension_loader at WebUI boot.
    """
    from flask import request, jsonify, render_template
    from flask_login import login_required
    
    # Try to load our autonomous config manager
    try:
        from hecos.hpm.calendar.calendar_config.config_manager import get_calendar_config, save_calendar_section as save_calendar_config
    except ImportError:
        def get_calendar_config(*args, **kwargs): return {}
        def save_calendar_config(*args, **kwargs): return False

    # Register backup routes
    from .backup_api import register_backup_routes
    register_backup_routes(app)

    # ── Internal helpers ───────────────────────────────────────────────────────

    def _get_store():
        try:
            from hecos.hpm.calendar import store
            return store
        except ImportError:
            return None

    # ── Static assets ──────────────────────────────────────────────────────────
    _static_dir = os.path.join(os.path.dirname(__file__), "static")

    @app.route("/ext/calendar/static/<path:filename>")
    def calendar_static(filename):
        from flask import send_from_directory
        return send_from_directory(_static_dir, filename)

    # ── GET /api/ext/calendar/events ──────────────────────────────────────────
    @app.route("/api/ext/calendar/events", methods=["GET"])
    @login_required
    def calendar_get_events():
        store = _get_store()
        if not store:
            return jsonify({"ok": False, "error": "Calendar plugin unavailable"}), 503

        # FullCalendar passes `start` and `end` as query params for range fetching
        start_param = request.args.get("start")
        end_param = request.args.get("end")

        try:
            if start_param and end_param:
                events = store.get_range(start_param, end_param)
            else:
                events = store.get_all()

            # Convert to FullCalendar event format
            fc_events = []
            for ev in events:
                fc_ev = {
                    "id":       ev["id"],
                    "title":    ev["title"],
                    "start":    ev["start_iso"],
                    "allDay":   ev["all_day"],
                    "extendedProps": {
                        "notes":               ev.get("notes"),
                        "linked_reminder_id":  ev.get("linked_reminder_id"),
                        "has_reminder":        bool(ev.get("linked_reminder_id")),
                        "interactive":         bool(ev.get("interactive", False)),
                    }
                }
                if ev.get("end_iso"):
                    fc_ev["end"] = ev["end_iso"]
                if ev.get("color"):
                    fc_ev["color"] = ev["color"]
                fc_events.append(fc_ev)

            response = jsonify({"ok": True, "events": fc_events})
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
            return response
        except Exception as e:
            logger.debug("CALENDAR", f"GET /events error: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    # ── GET /api/ext/calendar/holidays ────────────────────────────────────────
    @app.route("/api/ext/calendar/holidays", methods=["GET"])
    @login_required
    def calendar_get_holidays():
        import traceback
        try:
            try:
                import holidays
            except ImportError:
                return jsonify([])

            start_param = request.args.get("start")
            end_param = request.args.get("end")
            
            from datetime import datetime
            years = []
            if start_param and end_param:
                try:
                    y1 = datetime.fromisoformat(start_param[:10]).year
                    y2 = datetime.fromisoformat(end_param[:10]).year
                    years = list(range(y1, y2 + 1))
                except Exception:
                    years = [datetime.now().year]
            else:
                years = [datetime.now().year]

            country = "IT"
            lang_req = (request.args.get("lang") or "").strip()
            country_arg = (request.args.get("country") or "").strip()
            try:
                cal_cfg = get_calendar_config()
                tmp = country_arg or cal_cfg.get("calendar_country")
                if tmp:
                    country = str(tmp).upper()
                if not lang_req:
                    lang_req = str(cal_cfg.get("calendar_locale") or "").strip()
                logger.info(f"CALENDAR: holidays country={country!r} lang={lang_req!r}")
            except Exception as err:
                logger.error(f"CALENDAR: holidays config read error: {err}")

            # Resolve best supported language for this country in `holidays`
            resolved_lang = None
            try:
                probe = holidays.country_holidays(country, years=years)
                supported = set(getattr(probe, "supported_languages", ()) or ())
                if supported and lang_req:
                    norm = lang_req.replace("-", "_")
                    base = norm.split("_")[0].lower()
                    if norm in supported:
                        resolved_lang = norm
                    elif base in supported:
                        resolved_lang = base
                    else:
                        # Case-insensitive or prefix match (e.g. it -> it_IT, zh -> zh_CN)
                        match = next(
                            (l for l in sorted(supported) if l.lower() == norm.lower() or l.lower().split("_")[0] == base),
                            None,
                        )
                        if match:
                            resolved_lang = match
                        elif base == "en" and "en_US" in supported:
                            resolved_lang = "en_US"
            except Exception:
                resolved_lang = None

            if resolved_lang:
                country_holidays = holidays.country_holidays(country, years=years, language=resolved_lang)
            else:
                country_holidays = holidays.country_holidays(country, years=years)

            fc_events = []
            for dt, name in sorted(country_holidays.items()):
                fc_events.append({
                    "title": name,
                    "start": dt.isoformat(),
                    "allDay": True,
                    "color": "#e74c3c",
                    "editable": False,
                    "classNames": ["cal-holiday-event"],
                    "extendedProps": {
                        "is_holiday": True,
                        "country": country,
                        "holiday_name": name,
                    },
                })
            resp = jsonify(fc_events)
            resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
            return resp
        except Exception as e:
            err_details = traceback.format_exc()
            print(f"[CALENDAR-HOLIDAYS-ERROR] {err_details}")
            return jsonify({"ok": False, "error": str(e), "trace": err_details}), 500

    # ── POST /api/ext/calendar/events ─────────────────────────────────────────
    @app.route("/api/ext/calendar/events", methods=["POST"])
    @login_required
    def calendar_create_event():
        store = _get_store()
        if not store:
            return jsonify({"ok": False, "error": "Calendar plugin unavailable"}), 503

        data = request.get_json(silent=True) or {}
        title   = (data.get("title") or "").strip()
        start   = (data.get("start") or data.get("start_iso") or "").strip()
        end     = (data.get("end") or data.get("end_iso") or "").strip() or None
        all_day = bool(data.get("allDay", data.get("all_day", False)))
        color   = (data.get("color") or "").strip() or None
        notes   = (data.get("notes") or "").strip() or None
        remind  = bool(data.get("remindMe", False))
        interactive = bool(data.get("interactive", False))

        if not title or not start:
            return jsonify({"ok": False, "error": "title and start are required"}), 400

        try:
            linked_reminder_id = None
            if remind and not all_day:
                # Create a reminder via the Reminder plugin
                try:
                    from hecos.hpm.reminder import store as r_store, scheduler as r_sched
                    # Let global config decide the mode (voice/ringtone/both) by passing mode=None
                    rem = r_store.add(title=f"📅 {title}", when_iso=start, interactive=interactive, mode=None)
                    r_sched.add_job(rem)
                    linked_reminder_id = rem["id"]
                    logger.info("CALENDAR", f"Linked reminder [{linked_reminder_id}] created (interactive={interactive}) for event '{title}'")
                except Exception as re:
                    logger.error(f"CALENDAR: Failed to create reminder: {re}")

            event = store.add(
                title=title, start_iso=start, end_iso=end,
                all_day=all_day, color=color, notes=notes,
                linked_reminder_id=linked_reminder_id,
                interactive=interactive
            )
            return jsonify({"ok": True, "event": event})
        except Exception as e:
            logger.debug("CALENDAR", f"POST /events error: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    # ── PUT /api/ext/calendar/events/<id> ─────────────────────────────────────
    @app.route("/api/ext/calendar/events/<eid>", methods=["PUT"])
    @login_required
    def calendar_update_event(eid):
        store = _get_store()
        if not store:
            return jsonify({"ok": False, "error": "Calendar plugin unavailable"}), 503

        data = request.get_json(silent=True) or {}
        kwargs = {}
        for field in ("title", "start_iso", "end_iso", "all_day", "color", "notes", "interactive"):
            # Map FullCalendar camelCase to snake_case
            fc_key = {"start_iso": "start", "end_iso": "end", "all_day": "allDay"}.get(field, field)
            if fc_key in data:
                kwargs[field] = data[fc_key]
        # Also accept snake_case from our own widget
        for field in ("title", "start_iso", "end_iso", "all_day", "color", "notes", "interactive"):
            if field in data:
                kwargs[field] = data[field]

        remind = data.get("remindMe")
        all_day = kwargs.get("all_day", False)
        interactive = kwargs.get("interactive", False)

        try:
            event = store.get_by_id(eid)
            if not event:
                return jsonify({"ok": False, "error": "Event not found"}), 404
            
            # Handle reminder sync
            linked_rid = event.get("linked_reminder_id")
            
            try:
                from hecos.hpm.reminder import store as r_store, scheduler as r_sched
                
                if remind is True and not all_day:
                    if linked_rid:
                        # Update existing reminder
                        new_title = kwargs.get("title", event["title"])
                        new_when = kwargs.get("start_iso", event["start_iso"])
                        
                        r_store.update_title(linked_rid, f"📅 {new_title}")
                        r_store.update_when(linked_rid, new_when)
                        r_sched.reschedule_job(linked_rid, new_when)
                        
                        if "interactive" in kwargs:
                            r_store.update_interactive(linked_rid, bool(interactive))
                            rem = r_store.get_by_id(linked_rid)
                            if rem: r_sched.add_job(rem)
                    else:
                        # Create new reminder
                        new_title = kwargs.get("title", event["title"])
                        new_when = kwargs.get("start_iso", event["start_iso"])
                        rem = r_store.add(title=f"📅 {new_title}", when_iso=new_when, interactive=interactive, mode=None)
                        r_sched.add_job(rem)
                        kwargs["linked_reminder_id"] = rem["id"]
                        
                elif remind is False or all_day is True:
                    if linked_rid:
                        # Cancel existing reminder
                        r_sched.cancel_job(linked_rid)
                        r_store.cancel(linked_rid)
                        kwargs["linked_reminder_id"] = None
                        
            except Exception as re:
                logger.error(f"CALENDAR: Failed to sync reminder update: {re}")

            updated = store.update(eid, **kwargs)
            return jsonify({"ok": updated})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    # ── DELETE /api/ext/calendar/events/<id> ──────────────────────────────────
    @app.route("/api/ext/calendar/events/<eid>", methods=["DELETE"])
    @login_required
    def calendar_delete_event(eid):
        store = _get_store()
        if not store:
            return jsonify({"ok": False, "error": "Calendar plugin unavailable"}), 503

        try:
            # If a linked reminder exists, cancel it
            event = store.get_by_id(eid)
            if event and event.get("linked_reminder_id"):
                try:
                    from hecos.hpm.reminder import store as r_store, scheduler as r_sched
                    r_sched.cancel_job(event["linked_reminder_id"])
                    r_store.cancel(event["linked_reminder_id"])
                    logger.info("CALENDAR", f"Cancelled linked reminder [{event['linked_reminder_id']}]")
                except Exception as re:
                    logger.error(f"CALENDAR: Failed to cancel reminder: {re}")

            deleted = store.delete(eid)
            return jsonify({"ok": deleted})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    # ── POST /api/ext/calendar/sync ───────────────────────────────────────────
    @app.route("/api/ext/calendar/sync", methods=["POST"])
    @login_required
    def calendar_manual_sync():
        try:
            from hecos.hpm.calendar import sync_manager
            sync_urls = get_calendar_config().get("calendar_sync_urls", [])
            
            # Run sync (might take a few seconds)
            count = sync_manager.sync_all(sync_urls)
            return jsonify({"ok": True, "count": count})
        except Exception as e:
            logger.error(f"Manual sync error: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    # ── GET /api/ext/calendar/upcoming?n=3 ────────────────────────────────────
    @app.route("/api/ext/calendar/upcoming", methods=["GET"])
    @login_required
    def calendar_upcoming():
        store = _get_store()
        if not store:
            return jsonify({"ok": False, "error": "Calendar plugin unavailable"}), 503
        try:
            n = int(request.args.get("n", 3))
            events = store.get_upcoming(n)
            return jsonify({"ok": True, "events": events})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    # ── GET /api/ext/calendar/backup ──────────────────────────────────────────
    @app.route("/api/ext/calendar/backup", methods=["GET"])
    @login_required
    def calendar_backup():
        store = _get_store()
        if not store:
            return jsonify({"ok": False, "error": "Calendar plugin unavailable"}), 503
        try:
            from datetime import datetime, timezone
            events = store.get_all()
            return jsonify({
                "ok": True,
                "count": len(events),
                "exported_at": datetime.now(timezone.utc).isoformat(),
                "events": events
            })
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    # ── POST /api/ext/calendar/restore ────────────────────────────────────────
    @app.route("/api/ext/calendar/restore", methods=["POST"])
    @login_required
    def calendar_restore():
        store = _get_store()
        if not store:
            return jsonify({"ok": False, "error": "Calendar plugin unavailable"}), 503
        try:
            import uuid
            from datetime import datetime, timezone
            data = request.get_json(force=True) or {}
            # Support both Calendar UI backup ({events: [...]}) and Global Backup ({data: [...]})
            events_data = data.get("events")
            if events_data is None:
                events_data = data.get("data", [])
            mode = data.get("mode", "duplicate")

            if not isinstance(events_data, list):
                return jsonify({"ok": False, "error": "Invalid backup format: expected list of events"}), 400

            prepared = []
            skipped = 0
            now_iso = datetime.now(timezone.utc).isoformat()
            for ev in events_data:
                if not isinstance(ev, dict):
                    skipped += 1
                    continue
                start_iso = (ev.get("start_iso") or ev.get("start") or "").strip()
                if not start_iso:
                    skipped += 1
                    continue
                title = (ev.get("title") or "Evento ripristinato").strip() or "Evento ripristinato"
                prepared.append((
                    str(uuid.uuid4()),
                    title,
                    start_iso,
                    (ev.get("end_iso") or ev.get("end") or None),
                    int(bool(ev.get("all_day", ev.get("allDay", False)))),
                    ev.get("color"),
                    ev.get("notes"),
                    ev.get("linked_reminder_id") if mode == "replace" else None,
                    int(bool(ev.get("interactive", False))),
                    ev.get("external_id"),
                    ev.get("sync_source"),
                    ev.get("created_at") or now_iso,
                ))

            if mode == "replace" and events_data and not prepared:
                return jsonify({"ok": False, "error": "No valid events found in backup; existing calendar was NOT wiped."}), 400

            conn = store._get_conn()
            linked_to_cancel = []
            try:
                conn.execute("BEGIN")
                if mode == "replace":
                    rows = conn.execute(
                        "SELECT linked_reminder_id FROM calendar_events WHERE linked_reminder_id IS NOT NULL"
                    ).fetchall()
                    linked_to_cancel = [r["linked_reminder_id"] for r in rows if r["linked_reminder_id"]]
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

            # Clean up orphaned reminders after DB replace succeeds
            if linked_to_cancel:
                kept_ids = {p[7] for p in prepared if p[7]}
                try:
                    from hecos.hpm.reminder import store as r_store, scheduler as r_sched
                    for rid in linked_to_cancel:
                        if rid not in kept_ids:
                            try:
                                r_sched.cancel_job(rid)
                                r_store.cancel(rid)
                            except Exception:
                                pass
                except Exception as rem_err:
                    logger.warning(f"CALENDAR: Reminder cleanup after restore failed: {rem_err}")

            return jsonify({"ok": True, "restored_count": len(prepared), "skipped": skipped}), 201
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    # ── GET /api/packages/calendar/config ──────────────────────────────────────
    @app.route("/api/packages/calendar/config", methods=["GET"])
    @login_required
    def calendar_get_config():
        return jsonify({
            "ok": True,
            "extensions": {
                "calendar": get_calendar_config()
            }
        })

    # ── POST /api/packages/calendar/config ─────────────────────────────────────
    @app.route("/api/packages/calendar/config", methods=["POST"])
    @login_required
    def calendar_set_config():
        data = request.get_json(silent=True) or {}
        
        # Support both wrapped and unwrapped payload formats
        new_settings = data.get("extensions", {}).get("calendar", {})
        if not new_settings:
            new_settings = data
            
        success = save_calendar_config(new_settings)
        if success:
            return jsonify({"ok": True})
        return jsonify({"ok": False, "error": "Failed to save config"}), 500

    logger.info("CALENDAR", "📅 Calendar WebUI routes registered.")
