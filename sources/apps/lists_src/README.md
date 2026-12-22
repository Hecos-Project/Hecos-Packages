# Hecos Lists

Multi-list manager for groceries, tasks, checklists, and quick notes with voice and slash-command support.

## Key Features

- **Multiple Named Lists**: Organize items across unlimited custom lists.
- **Interactive Check-Off**: Add, check, uncheck, and remove items from either the UI or voice.
- **Direct Slash Access**: Instant zero-LLM inspection of any list right in chat.

## Commands & Voice Examples

| Command | Aliases | Description |
| :--- | :--- | :--- |
| `/lists` | `/list`, `/liste` | List all saved lists |
| `/list_show <name>` | `/mostra_lista`, `/vedi_lista` | Display items inside a list |

- **Voice / Chat**: *"Add olive oil to my shopping list"*, *"Show my todo list"*, *"Check off olive oil"*.

## Configuration & Dependencies

- Standalone local SQLite/JSON storage with full Global Backup support.
