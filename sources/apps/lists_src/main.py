"""
MODULE: Lists Plugin — LLM Tools
DESCRIPTION: Exposes lists management tools to the Hecos agent loop.
"""

from hecos.core.logging import logger

try:
    from hecos.core.i18n import translator
except ImportError:
    class _DummyTranslator:
        def t(self, key, **kwargs): return key
    translator = _DummyTranslator()

from hecos.hpm.lists import store

class LISTSTools:
    """Hecos Lists plugin — exposes all list management LLM tools."""

    def __init__(self, config=None):
        try:
            from .lists_config.config_manager import get_lists_config
            self._cfg = get_lists_config()
        except ImportError:
            self._cfg = config or {}
        self.tag = "LISTS"
        self.desc = "Universal List Manager plugin"
        self.status = "ONLINE"

        self.slash_commands = [
            {
                "id": "lists",
                "aliases": ["/list", "/lists", "/liste"],
                "description": "Mostra tutte le liste attive",
                "usage": "/list",
                "example": "/list",
                "icon": "📋",
                "method": "list_lists",
                "args_schema": {},
                "requires_args": False,
            },
            {
                "id": "list_show",
                "aliases": ["/list_show", "/mostra_lista", "/vedi_lista"],
                "description": "Mostra il contenuto di una lista",
                "usage": "/list_show <nome_lista>",
                "example": "/list_show Spesa",
                "icon": "🔍",
                "method": "slash_show_list",
                "args_schema": {"query": "str"},
                "requires_args": True,
            },
            {
                "id": "list_new",
                "aliases": ["/list_new", "/nuova_lista", "/crea_lista"],
                "description": "Crea una nuova lista",
                "usage": "/list_new <nome_lista>",
                "example": "/list_new Spesa",
                "icon": "📝",
                "method": "slash_create_list",
                "args_schema": {"name": "str"},
                "requires_args": True,
            },
            {
                "id": "list_add",
                "aliases": ["/list_add", "/aggiungi_lista"],
                "description": "Aggiunge uno o piu elementi a una lista",
                "usage": "/list_add <nome_lista> | <elemento1, elemento2>",
                "example": "/list_add Spesa | Uova, Latte",
                "icon": "➕",
                "method": "slash_add_to_list",
                "args_schema": {"raw": "str"},
                "requires_args": True,
            },
            {
                "id": "list_done",
                "aliases": ["/list_done", "/spunta_lista"],
                "description": "Segna un elemento come completato",
                "usage": "/list_done <nome_lista> | <elemento>",
                "example": "/list_done Spesa | Uova",
                "icon": "✅",
                "method": "slash_check_item",
                "args_schema": {"raw": "str"},
                "requires_args": True,
            },
            {
                "id": "list_remove",
                "aliases": ["/list_remove", "/rimuovi_lista"],
                "description": "Rimuove un elemento da una lista",
                "usage": "/list_remove <nome_lista> | <elemento>",
                "example": "/list_remove Spesa | Uova",
                "icon": "🗑️",
                "method": "slash_remove_from_list",
                "args_schema": {"raw": "str"},
                "requires_args": True,
            },
            {
                "id": "list_clear_done",
                "aliases": ["/list_clear_done", "/pulisci_lista"],
                "description": "Rimuove gli elementi completati da una lista",
                "usage": "/list_clear_done <nome_lista>",
                "example": "/list_clear_done Spesa",
                "icon": "🧹",
                "method": "slash_clear_done",
                "args_schema": {"list_name": "str"},
                "requires_args": True,
            },
            {
                "id": "list_delete",
                "aliases": ["/list_delete", "/elimina_lista", "/cancella_lista"],
                "description": "Elimina definitivamente una lista",
                "usage": "/list_delete <nome_lista>",
                "example": "/list_delete Spesa",
                "icon": "🗑️",
                "method": "slash_delete_list",
                "args_schema": {"list_name": "str"},
                "requires_args": True,
            },
            {
                "id": "list_delete_all",
                "aliases": ["/list_delete_all", "/list_clear_all", "/cancella_tutte_le_liste", "/elimina_tutte_le_liste"],
                "description": "Elimina definitivamente tutte le liste attive",
                "usage": "/list_delete_all",
                "example": "/list_delete_all",
                "icon": "💥",
                "method": "delete_all_lists",
                "args_schema": {},
                "requires_args": False,
            },
        ]

        self.config_schema = {
            "default_icon": {
                "type": "str",
                "default": "📋",
                "description": "Default icon for new lists"
            },
            "show_completed": {
                "type": "bool",
                "default": True,
                "description": "If true, show_list returns completed items as well"
            }
        }

    # ── Internal Helpers & Slash Parsers ──────────────────────────────────────

    def _notify_widget_refresh(self) -> None:
        """Broadcast SSE widgets_refresh so the sidebar & Control Room Lists widgets update immediately."""
        try:
            from hecos.modules.web_ui.server import get_state_manager
            sm = get_state_manager()
            if sm is not None:
                sm.add_event("widgets_refresh", {"ext_id": "lists"})
        except Exception as e:
            logger.debug("LISTS", f"Widget SSE refresh skipped: {e}")

    @staticmethod
    def _clean_arg_token(value: str) -> str:
        s = (value or "").strip()
        if len(s) >= 2 and ((s[0] == '"' and s[-1] == '"') or (s[0] == "'" and s[-1] == "'")):
            s = s[1:-1].strip()
        return s

    def _parse_list_and_arg(self, raw: str) -> tuple[str, str]:
        """Splits '<list_name> | <arg>' or '<list_name> <arg>' matching active list names longest-first."""
        text = (raw or "").strip()
        if not text:
            return "", ""
        for sep in ("|", ":", "->"):
            if sep in text:
                left, right = text.split(sep, 1)
                return self._clean_arg_token(left), self._clean_arg_token(right)

        # Handle quoted list name: "Film da vedere" Matrix
        if text[0] in ('"', "'"):
            q = text[0]
            end_idx = text.find(q, 1)
            if end_idx > 1:
                left = text[1:end_idx].strip()
                right = text[end_idx + 1:].strip()
                return left, self._clean_arg_token(right)

        # Match existing active list names longest-first
        active = store.get_lists(include_archived=False) or []
        active_sorted = sorted(active, key=lambda l: len(str(l.get("name", ""))), reverse=True)
        low = text.lower()
        for lst in active_sorted:
            lname = str(lst.get("name", "")).strip()
            if lname and low.startswith(lname.lower() + " "):
                rest = text[len(lname):].strip()
                return lname, self._clean_arg_token(rest)

        parts = text.split(None, 1)
        if len(parts) == 2:
            return self._clean_arg_token(parts[0]), self._clean_arg_token(parts[1])
        return self._clean_arg_token(text), ""

    def slash_show_list(self, query: str) -> str:
        """Direct slash handler for /list_show <list_name>."""
        return self.show_list(self._clean_arg_token(query))

    def slash_create_list(self, name: str) -> str:
        """Direct slash handler for /list_new <name> (optionally '<name> | <item1, item2>')."""
        raw = (name or "").strip()
        if "|" in raw:
            lname, items = raw.split("|", 1)
            lname = self._clean_arg_token(lname)
            res = self.create_list(lname)
            if items.strip():
                add_res = self.add_to_list(lname, items.strip())
                return f"{res}\n{add_res}"
            return res
        return self.create_list(self._clean_arg_token(raw))

    def slash_add_to_list(self, raw: str) -> str:
        """Direct slash handler for /list_add <list_name> | <items> or /list_add <list_name> <items>."""
        list_name, items = self._parse_list_and_arg(raw)
        if not list_name or not items:
            return "⚠️ Uso: `/list_add <nome_lista> | <elemento1, elemento2>`"
        return self.add_to_list(list_name, items)

    def slash_check_item(self, raw: str) -> str:
        """Direct slash handler for /list_done <list_name> | <item>."""
        list_name, item_text = self._parse_list_and_arg(raw)
        if not list_name or not item_text:
            return "⚠️ Uso: `/list_done <nome_lista> | <elemento>`"
        return self.check_item(list_name, item_text)

    def slash_remove_from_list(self, raw: str) -> str:
        """Direct slash handler for /list_remove <list_name> | <item>."""
        list_name, item_text = self._parse_list_and_arg(raw)
        if not list_name or not item_text:
            return "⚠️ Uso: `/list_remove <nome_lista> | <elemento>`"
        return self.remove_from_list(list_name, item_text)

    def slash_clear_done(self, list_name: str) -> str:
        """Direct slash handler for /list_clear_done <list_name>."""
        return self.clear_done(self._clean_arg_token(list_name))

    def slash_delete_list(self, list_name: str) -> str:
        """Direct slash handler for /list_delete <list_name> (also accepts 'all'/'tutte')."""
        target = self._clean_arg_token(list_name)
        if target.lower() in ("all", "tutte", "tutti", "*"):
            return self.delete_all_lists()
        return self.delete_list(target)

    # ── LLM Tools ─────────────────────────────────────────────────────────────

    def create_list(self, name: str, icon: str = '<i class="fas fa-list-check"></i>', color: str = None, items=None) -> str:
        """Creates a new list, optionally adding initial items right away."""
        try:
            clean_name = (name or "").strip()
            if not clean_name:
                return "⚠️ Specifica un nome valido per la lista."
            existing = [
                l for l in (store.get_lists(include_archived=False) or [])
                if str(l.get("name", "")).strip().lower() == clean_name.lower()
            ]
            if existing:
                if items:
                    return self.add_to_list(existing[0]["name"], items)
                return f"⚠️ Una lista con il nome '{existing[0]['name']}' esiste già."

            lst = store.create_list(name=clean_name, icon=icon, color=color)
            if lst:
                self._notify_widget_refresh()
                try:
                    from hecos.core.events import bus as event_bus
                    event_bus.emit(
                        "lists.list.created",
                        payload={"list_id": str(lst.get("id") or ""), "list_name": clean_name},
                        source="HPM_LISTS",
                        severity="info",
                        offline_safe=True,
                    )
                except Exception:
                    pass
                msg = f"✅ Lista **{icon} {clean_name}** creata con successo (ID: `{lst['id']}`)."
                if items:
                    add_msg = self.add_to_list(clean_name, items)
                    return f"{msg}\n{add_msg}"
                return msg
            return f"⚠️ Errore durante la creazione della lista '{clean_name}'."
        except Exception as e:
            logger.error(f"[LISTS] create_list error: {e}")
            return f"⚠️ Errore di sistema: {e}"

    def list_lists(self) -> str:
        """Returns all active lists."""
        try:
            lists = store.get_lists(include_archived=False)
            if not lists:
                return "📭 Non ci sono liste attive."
            
            lines = ["📋 **Le tue liste:**\n"]
            for lst in lists:
                count = lst.get("pending_count", 0)
                lines.append(f"• {lst['icon']} **{lst['name']}** ({count} elementi da fare)")
            return "\n".join(lines)
        except Exception as e:
            logger.error(f"[LISTS] list_lists error: {e}")
            return f"⚠️ Errore durante il recupero delle liste: {e}"

    def show_list(self, list_name: str) -> str:
        """Shows the content of a specific list."""
        try:
            lst = store.get_list_by_name(list_name)
            if not lst:
                return f"⚠️ Nessuna lista trovata con il nome '{list_name}'."
            
            items = store.get_items(lst['id'])
            if not items:
                return f"{lst['icon']} La lista **{lst['name']}** è vuota."
            
            lines = [f"{lst['icon']} **{lst['name']}**:\n"]
            for item in items:
                status_icon = "✅" if item['status'] == 'done' else "⬜"
                priority_mark = "!" * item['priority'] if item['priority'] > 0 else ""
                label_mark = f" [{item['label']}]" if item.get('label') else ""
                
                # Strike through if done
                text = f"~~{item['text']}~~" if item['status'] == 'done' else item['text']
                lines.append(f"{status_icon} {text}{priority_mark}{label_mark}")
            return "\n".join(lines)
        except Exception as e:
            logger.error(f"[LISTS] show_list error: {e}")
            return f"⚠️ Errore durante la lettura della lista: {e}"

    def add_to_list(self, list_name: str, items, priority: int = 0, label: str = None) -> str:
        """Adds one or more items to a list (separated by comma or newline, or list of strings)."""
        try:
            clean_name = (list_name or "").strip()
            if not clean_name:
                return "⚠️ Specifica il nome della lista."
            lst = store.get_list_by_name(clean_name)
            if not lst:
                lst = store.create_list(name=clean_name)

            import re
            if isinstance(items, (list, tuple)):
                item_list = [str(i).strip() for i in items if str(i).strip()]
            else:
                item_list = [i.strip() for i in re.split(r',|\n|\\n', str(items or "")) if i.strip()]

            added = 0
            for item_text in item_list:
                if store.add_item(lst['id'], text=item_text, priority=int(priority or 0), label=label):
                    added += 1

            if added == 0:
                return "⚠️ Nessun elemento aggiunto."
            self._notify_widget_refresh()
            try:
                from hecos.core.events import bus as event_bus
                event_bus.emit(
                    "lists.item.added",
                    payload={
                        "list_id": str(lst.get("id") or ""),
                        "list_name": str(lst.get("name") or ""),
                        "added_count": added,
                        "items_preview": ", ".join(item_list[:5]),
                    },
                    source="HPM_LISTS",
                    severity="info",
                    offline_safe=True,
                )
            except Exception:
                pass
            return f"✅ Aggiunti {added} element{'o' if added == 1 else 'i'} alla lista **{lst['name']}**."
        except Exception as e:
            logger.error(f"[LISTS] add_to_list error: {e}")
            return f"⚠️ Errore durante l'aggiunta: {e}"

    def check_item(self, list_name: str, item_text: str) -> str:
        """Marks an item as completed."""
        try:
            lst = store.get_list_by_name(list_name)
            if not lst:
                return f"⚠️ Lista '{list_name}' non trovata."
            
            items = store.get_items(lst['id'], status_filter='pending')
            # fuzzy search
            target = None
            text_lower = item_text.lower()
            for item in items:
                if text_lower in item['text'].lower():
                    target = item
                    break
            
            if not target:
                return f"⚠️ Nessun elemento da fare trovato contenente '{item_text}' in '{list_name}'."
            
            if store.update_item(target['id'], status='done'):
                self._notify_widget_refresh()
                try:
                    from hecos.core.events import bus as event_bus
                    event_bus.emit(
                        "lists.item.completed",
                        payload={
                            "list_id": str(lst.get("id") or ""),
                            "list_name": str(lst.get("name") or ""),
                            "item_text": str(target.get("text") or ""),
                        },
                        source="HPM_LISTS",
                        severity="info",
                        offline_safe=True,
                    )
                except Exception:
                    pass
                return f"✅ Completato: ~~{target['text']}~~"
            return "⚠️ Errore durante l'aggiornamento dell'elemento."
        except Exception as e:
            logger.error(f"[LISTS] check_item error: {e}")
            return f"⚠️ Errore di sistema: {e}"

    def uncheck_item(self, list_name: str, item_text: str) -> str:
        """Marks an item as pending."""
        try:
            lst = store.get_list_by_name(list_name)
            if not lst:
                return f"⚠️ Lista '{list_name}' non trovata."
            
            items = store.get_items(lst['id'], status_filter='done')
            target = None
            text_lower = item_text.lower()
            for item in items:
                if text_lower in item['text'].lower():
                    target = item
                    break
            
            if not target:
                return f"⚠️ Nessun elemento completato trovato contenente '{item_text}' in '{list_name}'."
            
            if store.update_item(target['id'], status='pending'):
                self._notify_widget_refresh()
                return f"🔄 Ripristinato: {target['text']}"
            return "⚠️ Errore durante l'aggiornamento."
        except Exception as e:
            logger.error(f"[LISTS] uncheck_item error: {e}")
            return f"⚠️ Errore di sistema: {e}"

    def remove_from_list(self, list_name: str, item_text: str) -> str:
        """Deletes an item from a list."""
        try:
            lst = store.get_list_by_name(list_name)
            if not lst:
                return f"⚠️ Lista '{list_name}' non trovata."
            
            items = store.get_items(lst['id'])
            target = None
            text_lower = item_text.lower()
            for item in items:
                if text_lower in item['text'].lower():
                    target = item
                    break
            
            if not target:
                return f"⚠️ Elemento non trovato."
            
            if store.delete_item(target['id']):
                self._notify_widget_refresh()
                return f"🗑️ Rimosso '{target['text']}' dalla lista {lst['name']}."
            return "⚠️ Errore durante la rimozione."
        except Exception as e:
            logger.error(f"[LISTS] remove_from_list error: {e}")
            return f"⚠️ Errore di sistema: {e}"

    def clear_done(self, list_name: str) -> str:
        """Removes all completed items from a list."""
        try:
            lst = store.get_list_by_name(list_name)
            if not lst:
                return f"⚠️ Lista '{list_name}' non trovata."
            
            count = store.clear_done_items(lst['id'])
            if count:
                self._notify_widget_refresh()
            return f"🧹 Rimossi {count} elementi completati dalla lista {lst['name']}."
        except Exception as e:
            logger.error(f"[LISTS] clear_done error: {e}")
            return f"⚠️ Errore di sistema: {e}"

    def delete_list(self, list_name: str) -> str:
        """Deletes an entire list."""
        try:
            lst = store.get_list_by_name(list_name)
            if not lst:
                return f"⚠️ Lista '{list_name}' non trovata."
            
            if store.delete_list(lst['id']):
                self._notify_widget_refresh()
                return f"🗑️ Lista **{lst['name']}** eliminata."
            return "⚠️ Errore durante l'eliminazione."
        except Exception as e:
            logger.error(f"[LISTS] delete_list error: {e}")
            return f"⚠️ Errore di sistema: {e}"

    def delete_all_lists(self, include_archived: bool = False) -> str:
        """Deletes all active lists (and optionally archived ones) from the Lists Manager."""
        try:
            lists = store.get_lists(include_archived=bool(include_archived)) or []
            if not lists:
                return "📭 Non ci sono liste da eliminare."

            deleted_names = []
            for lst in lists:
                if store.delete_list(lst["id"]):
                    deleted_names.append(lst["name"])

            if not deleted_names:
                return "⚠️ Errore durante l'eliminazione delle liste."

            self._notify_widget_refresh()
            names_preview = ", ".join(f"**{n}**" for n in deleted_names[:10])
            suffix = f" (+{len(deleted_names) - 10})" if len(deleted_names) > 10 else ""
            return f"🗑️ Eliminate definitivamente {len(deleted_names)} liste: {names_preview}{suffix}."
        except Exception as e:
            logger.error(f"[LISTS] delete_all_lists error: {e}")
            return f"⚠️ Errore di sistema: {e}"

    def export_list(self, list_name: str, format: str = "yaml", folder: str = None) -> str:
        """
        Exports a list to a file on disk.
        Format can be 'yaml' or 'txt'. Folder defaults to the configured export folder.
        """
        import os
        try:
            lst = store.get_list_by_name(list_name)
            if not lst:
                return f"⚠️ Lista '{list_name}' non trovata."

            # Resolve folder
            if not folder:
                folder = self._cfg.get("export_folder", "")
            if not folder:
                folder = os.path.join(os.path.expanduser("~"), "Desktop")
            folder = os.path.expandvars(os.path.expanduser(str(folder)))
            os.makedirs(folder, exist_ok=True)

            # Build content
            from hecos.hpm.lists.api import _list_to_dict, _dict_to_yaml, _dict_to_txt
            data = _list_to_dict(lst["id"])
            if not data:
                return "⚠️ Errore durante il recupero dei dati."

            safe_name = "".join(c for c in data["name"] if c.isalnum() or c in " _-").strip()
            fmt = str(format).lower()
            if fmt == "txt":
                content  = _dict_to_txt(data)
                filename = f"hecos_list_{safe_name}.txt"
            else:
                content  = _dict_to_yaml(data)
                filename = f"hecos_list_{safe_name}.yaml"

            filepath = os.path.join(folder, filename)
            with open(filepath, "w", encoding="utf-8") as f:
                f.write(content)

            return f"✅ Lista **{lst['name']}** esportata in:\n`{filepath}`"
        except Exception as e:
            logger.error(f"[LISTS] export_list error: {e}")
            return f"⚠️ Errore durante l'esportazione: {e}"

    def import_list(self, file_path: str) -> str:
        """
        Imports one or more lists from a file (YAML, TXT, or Markdown checklist).
        """
        import os
        try:
            if not os.path.exists(file_path):
                return f"⚠️ File non trovato: `{file_path}`"

            with open(file_path, "r", encoding="utf-8", errors="replace") as f:
                content = f.read()

            fname = os.path.basename(file_path).lower()
            from hecos.hpm.lists.api import _parse_yaml_import, _parse_txt_import

            if fname.endswith(".yaml") or fname.endswith(".yml"):
                parsed = _parse_yaml_import(content)
            else:
                parsed = _parse_txt_import(content)

            if not parsed:
                return f"⚠️ Nessuna lista trovata nel file `{file_path}`."

            created = []
            for pl in parsed:
                lst = store.create_list(
                    name=pl.get("name", "Lista importata"),
                    icon=pl.get("icon", '<i class="fas fa-list-check"></i>'),
                    color=pl.get("color") or None
                )
                if lst:
                    for item in pl.get("items", []):
                        new_item = store.add_item(
                            lst["id"],
                            text=item.get("text", ""),
                            priority=int(item.get("priority", 0)),
                            label=item.get("label") or None
                        )
                        if new_item and item.get("status") == "done":
                            store.update_item(new_item["id"], status="done")
                    created.append(lst["name"])

            if created:
                self._notify_widget_refresh()
            names = ", ".join(f"**{n}**" for n in created)
            return f"✅ Importate {len(created)} liste: {names}"
        except Exception as e:
            logger.error(f"[LISTS] import_list error: {e}")
            return f"⚠️ Errore durante l'importazione: {e}"

    def archive_list(self, list_name: str) -> str:
        """Archives a list so it doesn't show up in normal views."""
        try:
            lst = store.get_list_by_name(list_name)
            if not lst:
                return f"⚠️ Lista '{list_name}' non trovata."
            
            if store.update_list(lst['id'], archived=1):
                self._notify_widget_refresh()
                return f"📦 Lista **{lst['name']}** archiviata."
            return "⚠️ Errore durante l'archiviazione."
        except Exception as e:
            logger.error(f"[LISTS] archive_list error: {e}")
            return f"⚠️ Errore di sistema: {e}"


# ── Singleton & Hooks ──────────────────────────────────────────────────────────
tools = LISTSTools()

def on_load(config=None):
    try:
        from .lists_config.config_manager import get_lists_config, sync_lists_routing_override_yaml
        tools._cfg = get_lists_config()
        sync_lists_routing_override_yaml(tools._cfg)
    except ImportError:
        pass
    logger.debug("LISTS", "Plugin loaded.")
    
    # Register API blueprint if web_ui is available
    try:
        from hecos.core.system import module_scanner
        webui_mod = module_scanner.get_module_instance("WEB_UI")
        if webui_mod and hasattr(webui_mod, 'app'):
            from hecos.hpm.lists.api import register_routes
            register_routes(webui_mod.app)
    except Exception as e:
        logger.warning("LISTS", f"Could not register API routes: {e}")
