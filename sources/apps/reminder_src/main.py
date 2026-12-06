"""
MODULE: Reminder Plugin — Main Entry Point
DESCRIPTION: Exposes ReminderTools to the Hecos agent loop.
             Tools: set_reminder, list_reminders, cancel_reminder, snooze_reminder.
             Starts the APScheduler daemon on on_load().
"""

from datetime import datetime, timedelta
from hecos.core.logging import logger

try:
    from hecos.core.i18n import translator
except ImportError:
    class _DummyTranslator:
        def t(self, key, **kwargs): return key
    translator = _DummyTranslator()

from hecos.hpm.reminder import store, scheduler, parser


class ReminderTools:
    """
    Hecos Reminder Plugin — schedule, list, cancel and snooze reminders.
    Supports natural language time expressions and CRON-style recurrence.
    """

    def __init__(self):
        self.tag    = "REMINDER"
        self.desc   = "Manage personal reminders with native push notifications, interactive alerts and text-to-speech."
        self.status = "ONLINE"
        self.stop_flag = False
        
        try:
            scheduler.start()
        except Exception as e:
            logger.error(f"[REMINDER] Failed to auto-start scheduler: {e}")

        self.routing_instructions = (
            "REMINDER RULES: When the user asks to set, list, snooze, or cancel a reminder/alarm/promemoria "
            "(e.g. 'metti un reminder fra 5 minuti', 'ricordami alle 18'), ALWAYS call `REMINDER__set_reminder` "
            "(passing `interactive=True` for interactive loop+Snooze/Stop or `interactive=False` for simple alert) "
            "OR emit `/reminder <titolo> tra <tempo> [--simple|--interactive]` (or `/reminder_simple` / `/reminder_interactive`) on its own line. "
            "NEVER use `EXECUTOR` scripts (`write_file`, `run_aider_task`, `reminder.js`) or `MESSENGER` to fake a reminder!"
        )

        self.slash_commands = [
            {
                "id": "reminder",
                "aliases": ["/reminder", "/ricorda", "/promemoria"],
                "description": "Imposta un nuovo promemoria (supporta --simple o --interactive)",
                "usage": "/reminder <titolo> [tra|fra|alle <tempo>] [--simple|--interactive]",
                "example": "/reminder Controllare il forno tra 5 minuti --interactive",
                "icon": "⏰",
                "method": "parse_and_set_reminder",
                "args_schema": {"query": "str"},
                "requires_args": True,
            },
            {
                "id": "reminder_simple",
                "aliases": ["/reminder_simple", "/ricorda_simple"],
                "description": "Imposta un promemoria in modalità SIMPLE (avviso singolo)",
                "usage": "/reminder_simple <titolo> [tra|fra|alle <tempo>]",
                "example": "/reminder_simple Bere acqua tra 5 minuti",
                "icon": "🔔",
                "method": "parse_and_set_reminder_simple",
                "args_schema": {"query": "str"},
                "requires_args": True,
            },
            {
                "id": "reminder_interactive",
                "aliases": ["/reminder_interactive", "/ricorda_interactive", "/sveglia"],
                "description": "Imposta un promemoria in modalità INTERACTIVE (loop + Snooze/Stop)",
                "usage": "/reminder_interactive <titolo> [tra|fra|alle <tempo>]",
                "example": "/reminder_interactive Riunione tra 5 minuti",
                "icon": "🚨",
                "method": "parse_and_set_reminder_interactive",
                "args_schema": {"query": "str"},
                "requires_args": True,
            },
            {
                "id": "reminders",
                "aliases": ["/reminders", "/promemoria_list"],
                "description": "Elenca tutti i promemoria attivi",
                "usage": "/reminders",
                "example": "/reminders",
                "icon": "📋",
                "method": "list_reminders",
                "args_schema": {},
                "requires_args": False,
            },
            {
                "id": "reminder_cancel",
                "aliases": ["/reminder_cancel", "/cancella_reminder"],
                "description": "Cancella un promemoria attivo tramite ID",
                "usage": "/reminder_cancel <id>",
                "example": "/reminder_cancel a1b2c3d4",
                "icon": "🗑️",
                "method": "cancel_reminder",
                "args_schema": {"reminder_id": "str"},
                "requires_args": True,
            },
            {
                "id": "reminder_snooze",
                "aliases": ["/reminder_snooze", "/posticipa_reminder"],
                "description": "Posticipa un promemoria attivo di N minuti",
                "usage": "/reminder_snooze <id> [minuti]",
                "example": "/reminder_snooze a1b2c3d4 10",
                "icon": "💤",
                "method": "slash_snooze_reminder",
                "args_schema": {"raw_args": "str"},
                "requires_args": True,
            },
        ]

        # Autonomous config is handled via reminder_config module.

    # ── Public Tools ──────────────────────────────────────────────────────────

    def _notify_widget_refresh(self) -> None:
        """Broadcast SSE widgets_refresh so the sidebar & Control Room Reminder widgets update immediately."""
        try:
            from hecos.modules.web_ui.server import get_state_manager
            sm = get_state_manager()
            if sm is not None:
                sm.add_event("widgets_refresh", {"ext_id": "reminder"})
        except Exception as e:
            logger.debug("REMINDER", f"Widget SSE refresh skipped: {e}")

    def parse_and_set_reminder(self, query: str, interactive: bool = None) -> str:
        """
        Helper for HDCS (Direct Commands). Parses natural language strings like
        'chiamare Marco alle 18:30 --interactive', 'bere acqua tra 5 minuti --simple',
        or bare time expressions like 'fra 5 minuti' into title, when, and interactive mode.
        """
        import re

        clean_q = (query or "").strip()
        if re.search(r"(?:^|\s)(?:--interactive|-i)(?=\s|$)", clean_q, re.IGNORECASE):
            interactive = True
            clean_q = re.sub(r"(?:^|\s)(?:--interactive|-i)(?=\s|$)", " ", clean_q, flags=re.IGNORECASE).strip()
        elif re.search(r"(?:^|\s)(?:--simple|-s)(?=\s|$)", clean_q, re.IGNORECASE):
            interactive = False
            clean_q = re.sub(r"(?:^|\s)(?:--simple|-s)(?=\s|$)", " ", clean_q, flags=re.IGNORECASE).strip()

        # Bare time expression without leading title (e.g. "/reminder fra 5 minuti", "/reminder alle 15:30")
        if re.match(
            r"^(?:alle?|at|in|tra|fra|per|dopo|il|on|domani|oggi|stasera|ogni)\b",
            clean_q,
            flags=re.IGNORECASE,
        ):
            title = "Promemoria"
            when = clean_q
        else:
            m2 = re.match(
                r"^(.*?)\s+(alle?|at|in|tra|fra|per|dopo|il|on)\s+(.*)$",
                clean_q,
                flags=re.IGNORECASE | re.DOTALL,
            )
            if m2 and m2.group(1).strip():
                title = m2.group(1).strip()
                prep = m2.group(2).strip()
                rest = m2.group(3).strip()
                when = f"{prep} {rest}".strip()
            elif clean_q:
                title = clean_q
                when = "tra 5 minuti"
            else:
                return "Usage: `/reminder <titolo> tra <N minuti> [--simple|--interactive]`"

        return self.set_reminder(title, when, interactive=interactive)

    def parse_and_set_reminder_simple(self, query: str) -> str:
        """Direct command `/reminder_simple <titolo> tra <tempo>` forcing SIMPLE mode."""
        return self.parse_and_set_reminder(query, interactive=False)

    def parse_and_set_reminder_interactive(self, query: str) -> str:
        """Direct command `/reminder_interactive <titolo> tra <tempo>` forcing INTERACTIVE mode."""
        return self.parse_and_set_reminder(query, interactive=True)

    def slash_snooze_reminder(self, raw_args: str) -> str:
        """Direct command `/reminder_snooze <id> [minuti]`."""
        parts = (raw_args or "").strip().split()
        if not parts:
            return "Usage: `/reminder_snooze <reminder_id> [minutes]`"
        rid = parts[0]
        mins = 15
        if len(parts) > 1:
            try:
                mins = int(parts[1])
            except ValueError:
                mins = 15
        return self.snooze_reminder(rid, minutes=mins)

    def set_reminder(self, title: str, when: str, repeat: str = None, interactive: bool = None) -> str:
        """
        Creates a new reminder. Fires a TTS alert and WebUI notification when due.
        :param title: What to remind the user about (e.g. 'Call the doctor').
        :param when: The scheduled time. **CRITICAL**: Use your native intelligence to calculate the 
                     exact Target Date/Time based on the user's request and the current time. 
                     Return it STRCITLY as 'YYYY-MM-DD HH:MM' or a clean 'in X minutes'.
                     Only if the user uses an extremely ambiguous request, pass exactly what they said.
        :param repeat: Optional override CRON expression (e.g. '0 9 * * 1').
                       If omitted, `when` is parsed for recurrence automatically.
        :param interactive: True = interactive snooze (alarm loops, banner with Snooze/Stop buttons).
                            False = simple (plays once, banner auto-dismisses on interaction).
                            None (default) = use the system default setting from config.
        """
        # Determine trigger
        cron_expr = None
        when_iso  = None
        is_repeat = False

        if repeat:
            cron_expr = repeat
            is_repeat = True
            trigger_type = "cron"
        else:
            trigger_type, trigger_value = parser.smart_parse(when)

            if trigger_type == "cron":
                tf = trigger_value.fields
                field_map = {f.name: str(f) for f in tf}
                cron_expr = " ".join([
                    field_map.get("minute", "*"),
                    field_map.get("hour", "*"),
                    field_map.get("day", "*"),
                    field_map.get("month", "*"),
                    field_map.get("day_of_week", "*"),
                ])
                is_repeat = True

            elif trigger_type == "date":
                when_iso = trigger_value.isoformat()

            else:
                return translator.t("ext_reminder_parse_err", when=when)

        # Check capacity
        active = store.get_all(status_filter="active")
        if len(active) >= 50:
            return translator.t("ext_reminder_limit_err")

        # Store
        reminder = store.add(
            title=title,
            when_iso=when_iso,
            cron_expr=cron_expr,
            repeat=is_repeat,
            interactive=interactive
        )

        # Schedule
        scheduled = scheduler.add_job(reminder)

        # Build response
        if trigger_type == "date":
            dt = datetime.fromisoformat(when_iso)
            at_word = translator.t("ext_reminder_at")
            time_str = dt.strftime(f"%d/%m/%Y {at_word} %H:%M")
            sched_info = f"📅 {time_str}"
        elif trigger_type == "cron":
            recurrent_word = translator.t("ext_reminder_recurrent")
            sched_info = f"🔁 {recurrent_word} ({when})"
        else:
            sched_info = when

        if scheduled:
            self._notify_widget_refresh()
            logger.info("REMINDER", f"Set: '{title}' — {sched_info} (interactive={interactive})")
            msg = translator.t("ext_reminder_set_success")
            short_id = reminder['id'][:8]
            mode_label = (
                "INTERACTIVE" if interactive is True
                else ("SIMPLE" if interactive is False else "DEFAULT")
            )
            return (
                f"{msg}\n"
                f"📌 **{title}**\n"
                f"⏰ {sched_info} · Mode: `{mode_label}`\n"
                f"🆔 ID: `{short_id}...`"
            )
        else:
            msg = translator.t("ext_reminder_set_error")
            short_id = reminder['id'][:8]
            return f"{msg} ID: `{short_id}...`"

    def list_reminders(self) -> str:
        """
        Lists all active reminders with their scheduled time and ID.
        """
        reminders = store.get_all(status_filter="active")
        if not reminders:
            return translator.t("ext_reminder_none")

        lines = [f"{translator.t('ext_reminder_list_title')}\n"]
        for r in reminders:
            short_id = r["id"][:8]
            if r.get("repeat") and r.get("cron_expr"):
                time_info = f"🔁 `{r['cron_expr']}`"
            elif r.get("when_iso"):
                try:
                    dt = datetime.fromisoformat(r["when_iso"])
                    time_info = dt.strftime("📅 %d/%m/%Y %H:%M")
                except Exception:
                    time_info = r["when_iso"]
            else:
                time_info = translator.t("ext_reminder_unknown_date")

            lines.append(f"• **{r['title']}** — {time_info} — ID: `{short_id}`")

        return "\n".join(lines)

    def cancel_reminder(self, reminder_id: str) -> str:
        """
        Cancels an active reminder by its ID (full or first-8-chars prefix).
        :param reminder_id: The ID (or first 8 characters) shown in list_reminders().
        """
        # Support short IDs (first 8 chars)
        reminder = _resolve_id(reminder_id)
        if not reminder:
            return translator.t("ext_reminder_not_found", id=reminder_id)

        rid = reminder["id"]
        scheduler.cancel_job(rid)
        store.cancel(rid)
        self._notify_widget_refresh()
        logger.info("REMINDER", f"Cancelled: [{rid}] '{reminder['title']}'")
        return translator.t("ext_reminder_cancelled", title=reminder["title"])

    def snooze_reminder(self, reminder_id: str, minutes: int = 15) -> str:
        """
        Postpones a reminder by the specified number of minutes from now.
        :param reminder_id: The ID (or first 8 characters) of the reminder to snooze.
        :param minutes: How many minutes to postpone (default: 15).
        """
        reminder = _resolve_id(reminder_id)
        if not reminder:
            return translator.t("ext_reminder_not_found", id=reminder_id)

        rid = reminder["id"]
        new_dt  = datetime.now() + timedelta(minutes=int(minutes))
        new_iso = new_dt.isoformat()

        store.update_when(rid, new_iso)
        scheduler.reschedule_job(rid, new_iso)
        self._notify_widget_refresh()

        time_str = new_dt.strftime("%H:%M")
        logger.info("REMINDER", f"Snoozed: [{rid}] '{reminder['title']}' → {new_iso}")
        self.stop_audio(reminder_id=rid)  # Stop currently ringing alarm
        return translator.t("ext_reminder_snoozed", title=reminder["title"], time=time_str)

    def stop_audio(self, reminder_id: str = None) -> str:
        """
        Signals the notifier to stop any currently playing or looping audio.
        """
        self.stop_flag = True
        
        try:
            from hecos.modules.web_ui.server import get_state_manager
            sm = get_state_manager()
            if sm is not None:
                sm.add_event("reminder_stop", {"id": reminder_id or "all"})
        except Exception as e:
            logger.debug("REMINDER", f"Could not broadcast reminder_stop: {e}")
            
        logger.info("REMINDER", "Audio loop interrupted by user.")
        return "Audio stopped."


# ── Helpers ───────────────────────────────────────────────────────────────────

def _resolve_id(reminder_id: str) -> dict | None:
    """Matches a full UUID or an 8-char prefix against active reminders."""
    reminder_id = reminder_id.strip()
    # Try exact match first
    r = store.get_by_id(reminder_id)
    if r:
        return r
    # Try prefix match
    all_active = store.get_all(status_filter="active")
    for r in all_active:
        if r["id"].startswith(reminder_id):
            return r
    return None


# ── Singleton ─────────────────────────────────────────────────────────────────
tools = ReminderTools()


def info():
    return {"tag": tools.tag, "desc": tools.desc}


def status():
    return tools.status


def on_load(config: dict = None):
    """Called by the plugin loader when Hecos starts. Starts the scheduler daemon."""
    scheduler.start()
    logger.info("REMINDER", "Plugin loaded — scheduler running.")
