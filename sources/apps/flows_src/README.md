# Hecos Flows

Visual automation engine for Hecos. Build, schedule, and run multi-step flows from a node-based canvas.

## Features

- **Visual Canvas:** Drag-and-drop nodes to create complex automation logic.
- **Natural Language Compilation:** Create flows simply by describing what you want to achieve using AI.
- **Triggers:** Schedule flows via Cron, Intervals, or execute them manually.
- **Live Logs:** Real-time execution streaming (SSE).
- **Hecos Integration:** Seamlessly integrates with Hecos Core capabilities (Files, Drive, Network, Audio, etc).

## Requirements

- Hecos Core v0.42.0+
- **`sounds_pack`** (library package) — provides the shared sci-fi sound effects (`high-tech-bleep-2521.wav`, `sci-fi-sweep-2522.wav`, `bleep-confirmation-2520.wav`, `electric-buzz-glitch-2594.wav`, etc.) used by **Live Radar** (`Feed` / `Lamp` / `Brain` / `Bridge`) and audio flow nodes. If `sounds_pack` is not installed or audio is muted, Flows continues to operate silently without errors.

## Usage

Once installed, a new `Flows` navigation button will appear in the Hecos Web UI. You can also use HDCS commands:
- `/flow list`
- `/flow run <name>`
- `/flow trigger <name>`
- `/flow status <name>`

