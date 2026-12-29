"""
MODULE: Contacts Plugin — LLM Tools
DESCRIPTION: Exposes find_contact, add_contact, update_contact, delete_contact,
             and list_contacts as Hecos LLM tools.
             Loaded at boot via plugin manifest (is_class_based: true, on_load: true).
"""

from hecos.core.logging import logger


class ContactsTools:
    """Hecos Contacts plugin — exposes all address book LLM tools."""

    def __init__(self, config=None):
        self._cfg = config
        self.tag = "CONTACTS"
        self.desc = "Address Book plugin"

    # ── Icon Helper (Single Source of Truth: hecos/core/ui_icons.py) ───────────

    @staticmethod
    def _icon(fa_class: str, fallback_color: str = "#94a3b8") -> str:
        try:
            from hecos.core.ui_icons import fa_color
            col = fa_color(fa_class, default=fallback_color)
        except Exception:
            col = fallback_color
        return f'<i class="{fa_class}" style="color:{col};width:15px;text-align:center;" aria-hidden="true"></i>'

    # ── LLM Tools ─────────────────────────────────────────────────────────────

    def find_contact(self, query: str) -> str:
        """Searches the address book and returns matching contacts."""
        from hecos.hpm.contacts import store
        try:
            results = store.search(query)
            ic = self._icon("fas fa-address-book", "#f472b6")
            if not results:
                return f"{ic} No contacts found matching '{query}'."
            lines = [f"### {ic} Found {len(results)} contact(s)"]
            for c in results[:10]:
                lines.append(self._format_contact_summary(c))
            return "\n\n".join(lines)
        except Exception as e:
            logger.debug("CONTACTS", f"find_contact error: {e}")
            return f"{self._icon('fas fa-triangle-exclamation', '#fbbf24')} Error searching contacts: {e}"

    def add_contact(self, first_name: str, last_name: str = None, display_name: str = None,
                    company: str = None, role: str = None, phone: str = None,
                    email: str = None, birthday: str = None, address: str = None,
                    notes: str = None, tags: str = None, label_color: str = None,
                    relationship: str = None, is_emergency: bool = False,
                    is_favorite: bool = False, is_public_service: bool = False) -> str:
        """Creates a new contact in the address book."""
        from hecos.hpm.contacts import store
        try:
            # Parse birthday if provided
            bday_iso = None
            if birthday:
                bday_iso = self._parse_birthday(birthday)

            c = store.add(
                first_name=first_name, last_name=last_name, display_name=display_name,
                company=company, role=role, relationship=relationship, birthday=bday_iso,
                address=address, notes=notes, label_color=label_color, tags=tags,
                is_emergency=bool(is_emergency), is_favorite=bool(is_favorite),
                is_public_service=bool(is_public_service),
            )
            # Add primary phone/email as multi-value fields
            if phone:
                store.add_field(c["id"], "phone", phone, label="mobile", is_primary=True)
            if email:
                store.add_field(c["id"], "email", email, label="personal", is_primary=True)

            dn = c.get("display_name", first_name)
            try:
                from hecos.core.events import bus as event_bus
                event_bus.emit(
                    "contacts.contact.added",
                    payload={
                        "contact_id": str(c.get("id") or "")[:8],
                        "display_name": str(dn or ""),
                        "phone": str(phone or ""),
                        "email": str(email or ""),
                        "is_emergency": bool(is_emergency),
                    },
                    source="HPM_CONTACTS",
                    severity="info",
                    offline_safe=True,
                )
            except Exception:
                pass
            parts = []
            if phone:
                parts.append(f"{self._icon('fas fa-phone', '#34d399')} {phone}")
            if email:
                parts.append(f"{self._icon('fas fa-envelope', '#a78bfa')} {email}")
            tail = ("\n" + " · ".join(parts)) if parts else ""
            return f"{self._icon('fas fa-address-book', '#f472b6')} Contact **{dn}** added successfully! (ID: `{c['id'][:8]}`){tail}"
        except Exception as e:
            logger.debug("CONTACTS", f"add_contact error: {e}")
            return f"{self._icon('fas fa-triangle-exclamation', '#fbbf24')} Failed to add contact: {e}"

    def update_contact(self, id_or_name: str, **kwargs) -> str:
        """Updates fields of an existing contact."""
        from hecos.hpm.contacts import store
        try:
            c = self._resolve(id_or_name)
            if not c:
                return f"{self._icon('fas fa-triangle-exclamation', '#fbbf24')} No contact found matching '{id_or_name}'. Use `find_contact` first."

            # Handle birthday parsing
            if kwargs.get("birthday"):
                kwargs["birthday"] = self._parse_birthday(kwargs["birthday"])

            updated = store.update(c["id"], **kwargs)
            if updated:
                try:
                    from hecos.core.events import bus as event_bus
                    event_bus.emit(
                        "contacts.contact.updated",
                        payload={
                            "contact_id": str(c.get("id") or "")[:8],
                            "display_name": str(c.get("display_name") or ""),
                            "fields": sorted(kwargs.keys()),
                        },
                        source="HPM_CONTACTS",
                        severity="info",
                        offline_safe=True,
                    )
                except Exception:
                    pass
                return f"{self._icon('fas fa-circle-check', '#34d399')} Contact **{c['display_name']}** updated."
            return f"{self._icon('fas fa-circle-info', '#38bdf8')} No changes made to **{c['display_name']}**."
        except Exception as e:
            logger.debug("CONTACTS", f"update_contact error: {e}")
            return f"{self._icon('fas fa-triangle-exclamation', '#fbbf24')} Error updating contact: {e}"

    def delete_contact(self, id_or_name: str) -> str:
        """Permanently deletes a contact."""
        from hecos.hpm.contacts import store
        try:
            c = self._resolve(id_or_name)
            if not c:
                return f"{self._icon('fas fa-triangle-exclamation', '#fbbf24')} No contact found matching '{id_or_name}'."
            name = c["display_name"]
            deleted = store.delete(c["id"])
            if deleted:
                try:
                    from hecos.core.events import bus as event_bus
                    event_bus.emit(
                        "contacts.contact.deleted",
                        payload={
                            "contact_id": str(c.get("id") or "")[:8],
                            "display_name": str(name or ""),
                        },
                        source="HPM_CONTACTS",
                        severity="info",
                        offline_safe=True,
                    )
                except Exception:
                    pass
                return f"{self._icon('fas fa-trash', '#f87171')} Contact **{name}** has been deleted."
            return f"{self._icon('fas fa-triangle-exclamation', '#fbbf24')} Could not delete contact '{id_or_name}'."
        except Exception as e:
            logger.debug("CONTACTS", f"delete_contact error: {e}")
            return f"{self._icon('fas fa-triangle-exclamation', '#fbbf24')} Error deleting contact: {e}"

    def get_emergency_contacts(self, tag: str = None) -> str:
        """Returns prioritized Emergency / ICE, Medical, and Caregiver contacts from the Address Book."""
        from hecos.hpm.contacts import store
        try:
            tags_filter = [tag] if tag else None
            contacts = store.list_emergency(tags_filter=tags_filter, include_public=True)
            ic = self._icon("fas fa-triangle-exclamation", "#f87171")
            if not contacts:
                return f"{ic} No emergency (ICE) contacts configured in Address Book yet."
            lines = [f"### {ic} Emergency & Useful Contacts ({len(contacts)})"]
            for c in contacts:
                lines.append(self._format_contact_summary(c))
            return "\n\n".join(lines)
        except Exception as e:
            logger.debug("CONTACTS", f"get_emergency_contacts error: {e}")
            return f"{self._icon('fas fa-triangle-exclamation', '#fbbf24')} Error loading emergency contacts: {e}"

    def get_upcoming_birthdays(self, upcoming_days: int = 3) -> str:
        """Returns today's and upcoming birthdays from the Address Book (empty string if none today)."""
        from hecos.core.proactive.actions.contacts_card import build_birthdays_context
        try:
            ctx = build_birthdays_context(lang="en", upcoming_days=int(upcoming_days or 3))
            if int(ctx.get("birthdays_today_count") or 0) == 0:
                return ""
            return str(ctx.get("append_markdown_to_chat") or ctx.get("action_summary") or "").strip()
        except Exception as e:
            logger.debug("CONTACTS", f"get_upcoming_birthdays error: {e}")
            return ""

    def list_contacts(self, tag: str = None, limit: int = 20) -> str:
        """Returns a formatted list of contacts, optionally filtered by tag."""
        from hecos.hpm.contacts import store
        try:
            contacts = store.list_all(tag=tag, limit=limit)
            ic = self._icon("fas fa-address-book", "#f472b6")
            if not contacts:
                msg = f"No contacts with tag '{tag}'." if tag else "Your address book is empty."
                return f"{ic} {msg}"
            header = f"### {ic} Contacts{' [' + tag + ']' if tag else ''} ({len(contacts)})"
            lines = [header]
            for c in contacts:
                lines.append(self._format_contact_summary(c))
            return "\n\n".join(lines)
        except Exception as e:
            logger.debug("CONTACTS", f"list_contacts error: {e}")
            return f"{self._icon('fas fa-triangle-exclamation', '#fbbf24')} Error listing contacts: {e}"

    def send_message_to_contact(self, name: str, message: str, platform: str, bot_name: str = None, attachments: list = None) -> str:
        """Sends a message to a contact via the Messenger plugin. Platform e.g., 'telegram', 'whatsapp'."""
        from hecos.hpm.contacts import hooks
        try:
            result = hooks.send_to_contact(name, message, platform, bot_name=bot_name, attachments=attachments)
            return result
        except Exception as e:
            logger.debug("CONTACTS", f"send_message_to_contact error: {e}")
            return f"{self._icon('fas fa-triangle-exclamation', '#fbbf24')} Error sending message: {e}"

    def add_contact_field(self, id_or_name: str, field_type: str, value: str, label: str = None) -> str:
        """Adds a multi-value field (e.g., 'telegram_id', 'email', 'pippochat') to a contact."""
        from hecos.hpm.contacts import store
        try:
            c = self._resolve(id_or_name)
            if not c:
                return f"{self._icon('fas fa-triangle-exclamation', '#fbbf24')} No contact found matching '{id_or_name}'."
            
            store.add_field(c["id"], field_type, value, label=label or field_type)
            return f"{self._icon('fas fa-circle-check', '#34d399')} Added {field_type} '{value}' to **{c['display_name']}**."
        except Exception as e:
            logger.debug("CONTACTS", f"add_contact_field error: {e}")
            return f"{self._icon('fas fa-triangle-exclamation', '#fbbf24')} Error adding field: {e}"

    # ── Legacy Wrappers ────────────────────────────────────────────────────────

    def send_whatsapp_to_contact(
        self,
        name: str = None,
        message: str = "",
        contact_id: str = None,
        to: str = None,
        text: str = None,
    ) -> str:
        """(Legacy compatibility) Sends a WhatsApp message to a contact via Messenger."""
        target_name = (name or contact_id or to or "").strip()
        msg_body = message if message else (text or "")
        return self.send_message_to_contact(target_name, msg_body, "whatsapp")

    # ── Helpers ────────────────────────────────────────────────────────────────

    def _resolve(self, id_or_name: str):
        """Resolves a contact by ID prefix or display name."""
        from hecos.hpm.contacts import store
        c = store.get_by_id(id_or_name)
        if not c:
            c = store.find_by_name(id_or_name)
        return c

    def _format_contact_summary(self, c: dict) -> str:
        """Formats a single contact as a clean markdown block with canonical FA6 icons."""
        flags = []
        if c.get("is_emergency"):
            flags.append(f"{self._icon('fas fa-triangle-exclamation', '#f87171')} ICE")
        if c.get("is_favorite"):
            flags.append(f"{self._icon('fas fa-star', '#fbbf24')}")
        if c.get("is_public_service"):
            flags.append(f"{self._icon('fas fa-landmark', '#38bdf8')} Public")
        flag_str = f" [{' · '.join(flags)}]" if flags else ""
        lines = [f"**{c.get('display_name', '?')}**{flag_str}"]
        if c.get("relationship"):
            lines.append(f"- {self._icon('fas fa-heart', '#f472b6')} {c['relationship']}")
        if c.get("company"):
            lines.append(f"- {self._icon('fas fa-building', '#60a5fa')} {c['company']}" + (f" — {c['role']}" if c.get("role") else ""))
        elif c.get("role"):
            lines.append(f"- {self._icon('fas fa-user-tag', '#38bdf8')} {c['role']}")
        if c.get("birthday"):
            lines.append(f"- {self._icon('fas fa-gift', '#f472b6')} {c['birthday']}")
        if c.get("tags"):
            lines.append(f"- {self._icon('fas fa-tags', '#fbbf24')} {c['tags']}")
        if c.get("address"):
            lines.append(f"- {self._icon('fas fa-location-dot', '#fb923c')} {c['address']}")
        field_icon_map = {
            "phone": ("fas fa-phone", "#34d399"),
            "email": ("fas fa-envelope", "#a78bfa"),
            "whatsapp": ("fab fa-whatsapp", "#34d399"),
            "telegram": ("fab fa-telegram", "#38bdf8"),
            "telegram_id": ("fab fa-telegram", "#38bdf8"),
            "instagram": ("fab fa-instagram", "#f472b6"),
            "linkedin": ("fab fa-linkedin", "#60a5fa"),
            "twitter": ("fab fa-x-twitter", "#94a3b8"),
        }
        for f in c.get("fields", []):
            ic_cls, ic_col = field_icon_map.get(f["field_type"], ("fas fa-link", "#38bdf8"))
            label = f.get("label") or f["field_type"]
            lines.append(f"- {self._icon(ic_cls, ic_col)} `[{label}]` {f['value']}")
        if c.get("notes"):
            lines.append(f"- {self._icon('fas fa-note-sticky', '#fbbf24')} {c['notes']}")
        lines.append(f"- _ID: `{c['id'][:8]}`_")
        return "\n".join(lines)

    def _parse_birthday(self, when: str) -> str | None:
        """Parses a natural language or ISO birthday string to ISO date."""
        if not when:
            return None
        try:
            import dateparser
            dt = dateparser.parse(when, languages=["it", "en"], settings={"PREFER_DAY_OF_MONTH": "first"})
            if dt:
                return dt.strftime("%Y-%m-%d")
        except ImportError:
            pass
        try:
            from datetime import datetime as _dt
            return _dt.fromisoformat(when).strftime("%Y-%m-%d")
        except Exception:
            return when  # Return as-is if unparseable


# ── Singleton & Hooks ──────────────────────────────────────────────────────────
tools = ContactsTools()


def on_load(config):
    """Called by module_scanner when the plugin is loaded."""
    tools._cfg = config
    logger.debug("CONTACTS", "Plugin loaded and config injected.")
