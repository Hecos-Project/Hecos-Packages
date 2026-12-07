# Mermaid Diagrams (`mermaid_diagrams`)

Offline **Mermaid v11.17.2** diagram rendering extension for Hecos.

## Features
- **100% Offline Bundle**: Includes `mermaid.min.js` (`v11.17.2`, MIT) served directly from `/assets/vendor/mermaid/`.
- **Autonomous LLM Tools (`MERMAID_DIAGRAMS`)**:
  - `MERMAID_DIAGRAMS__render_diagram`: validates, normalizes, and renders interactive Mermaid diagrams in Chat (with optional save).
  - `MERMAID_DIAGRAMS__save_diagram`: saves `.mmd` files into `media/documents/diagrams/` and renders a live preview + clickable file/Monaco links.
  - `MERMAID_DIAGRAMS__get_diagram_templates`: provides starter Mermaid syntax templates (`flowchart`, `sequence`, `class`, `state`, `er`, `gantt`, `mindmap`).
- **Direct Slash Commands (HDCS)**:
  - `/mermaid` (`/diagram`, `/diagramma`): render inline diagrams (`/mermaid flowchart TD; A-->B`), templates (`/mermaid template sequence`), or save `.mmd` files (`/mermaid save arch flowchart TD; A-->B`) directly without calling the LLM.
- **Document Reader & Action Plan Viewer**: Renders Mermaid diagrams inside `.md`, `.mmd`, and `.mermaid` files and Action Plan blueprints.
- **Hecos Drive & Monaco IDE** (`optional_dependencies = ["drive"]`): Registers `.mmd` / `.mermaid` language syntax highlighting, autocomplete snippets, and side-by-side Live Preview in Monaco Editor.
