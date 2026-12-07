# Mermaid Diagrams (`mermaid_diagrams`)

Offline **Mermaid v11.17.2** diagram rendering extension for Hecos.

## Features
- **100% Offline Bundle**: Includes `mermaid.min.js` (`v11.17.2`, MIT) served directly from `/assets/vendor/mermaid/`.
- **Hecos Chat & Action Plan Viewer**: Automatically converts fenced ```` ```mermaid ```` code blocks into interactive diagrams with **Diagram / Code** toggle, **Zoom / Pan / Fit**, **Fullscreen Lightbox**, **Copy Source**, **SVG Download**, and **PNG Export**.
- **Document Reader**: Renders Mermaid diagrams inside `.md`, `.mmd`, and `.mermaid` files.
- **Hecos Drive & Monaco IDE** (`optional_dependencies = ["drive"]`): Registers `.mmd` / `.mermaid` language syntax highlighting, autocomplete snippets, and side-by-side Live Preview in Monaco Editor.

## Optional Dependencies
- `drive`: Enables Monaco IDE `.mmd` / `.mermaid` syntax support and side-by-side Live Preview when Hecos Drive is installed. Chat, Action Plans, and Document Reader work standalone without Drive.
