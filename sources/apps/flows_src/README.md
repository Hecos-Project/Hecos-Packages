# Hecos Flows

Visual automation engine for Hecos. Build, schedule, filter, and run multi-step flows from a node-based canvas or YAML pipelines.

## Key Features

- **Unified Event Bus & Companion Sync**: Shares the same runtime pipeline as **Proactive Companion** — rules and installed **Flow Packs** appear together in **Saved Flows**.
- **Saved Flows Filters (Hub)**: Filter by **Category** dropdown, **Source** dropdown (`Companion`, `Flow Packs`, `Core Built-in`, `Custom`), **Status** buttons (`All` / `Active` / `Disabled`), and live search.
- **Visual Canvas & AI Compiler**: Drag-and-drop nodes (triggers, conditionals, tools, notifications) or describe a flow in natural language.
- **Triggers & Live Radar**: Cron, intervals, Event Bus topics (with dynamic catalog dropdowns), or manual runs with live SSE logs.
- **Required `CONTROL__start` Root Node**: Every flow **must** start with a `CONTROL__start` node — without it the flow cannot start and disconnected floating nodes are skipped. Connect triggers such as `TRIGGER__event_bus` downstream of `CONTROL__start`.
- **Voice Output Toggle (`force_speak`)**: `COMPANION__announce` respects the global sidebar Voice Output toggle by default (`force_speak: false`). Enable `force_speak: true` per node only if that specific flow must bypass global mute.
- **Backup & Restore**: Export/import saved flows as JSON directly from the Hub panel.

## Requirements

- Hecos Core v0.42.0+
- **`sounds_pack`** (library package) — optional sci-fi SFX for **Live Radar** and audio nodes (falls back silently if absent).

## Quick Commands

- `/flow list`
- `/flow run <name>`
- `/flow trigger <name>`
- `/flow status <name>`
