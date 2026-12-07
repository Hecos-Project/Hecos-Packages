"""
Hecos Extension: Mermaid Diagrams
Provides LLM tools, direct HDCS slash commands (/mermaid, /diagram),
and offline v11.17.2 rendering helpers for Hecos Chat, Document Reader,
Action Plans, and Drive Monaco IDE.
"""

from __future__ import annotations

import os
import re
from datetime import datetime
from typing import Any, Dict

TAG = "MERMAID_DIAGRAMS"

_DIAGRAM_HEADERS = (
    "flowchart",
    "graph",
    "sequencediagram",
    "classdiagram",
    "statediagram",
    "statediagram-v2",
    "erdiagram",
    "gantt",
    "pie",
    "gitgraph",
    "mindmap",
    "timeline",
    "journey",
    "quadrantchart",
    "requirementdiagram",
    "xychart-beta",
    "sankey-beta",
    "block-beta",
    "architecture-beta",
    "kanban",
    "packet-beta",
    "c4context",
    "c4container",
    "c4component",
    "c4dynamic",
    "c4deployment",
)

_TEMPLATES: Dict[str, str] = {
    "flowchart": (
        "flowchart TD\n"
        "    A([User Request]) --> B{Need Diagram?}\n"
        "    B -->|Yes| C[Generate Mermaid Code]\n"
        "    B -->|No| D[Reply with Text]\n"
        "    C --> E([Render Interactive SVG])\n"
        "    D --> E"
    ),
    "sequence": (
        "sequenceDiagram\n"
        "    autonumber\n"
        "    actor User\n"
        "    participant Chat as Hecos WebUI\n"
        "    participant AI as LLM / Tools\n"
        "    User->>Chat: Ask for a diagram\n"
        "    Chat->>AI: Run prompt + MERMAID_DIAGRAMS\n"
        "    AI-->>Chat: Fenced mermaid block\n"
        "    Chat-->>User: Interactive SVG diagram"
    ),
    "class": (
        "classDiagram\n"
        "    class HecosExtension {\n"
        "        +String tag\n"
        "        +String version\n"
        "        +status() dict\n"
        "    }\n"
        "    class MermaidDiagramsTools {\n"
        "        +render_diagram(code) str\n"
        "        +save_diagram(code, filename) str\n"
        "        +get_diagram_templates(type) str\n"
        "    }\n"
        "    HecosExtension <|-- MermaidDiagramsTools"
    ),
    "state": (
        "stateDiagram-v2\n"
        "    [*] --> Idle\n"
        "    Idle --> Generating: Prompt or /mermaid\n"
        "    Generating --> Rendered: Valid Mermaid SVG\n"
        "    Generating --> Fallback: Syntax error\n"
        "    Fallback --> Rendered: Fix code\n"
        "    Rendered --> [*]"
    ),
    "er": (
        "erDiagram\n"
        "    USER ||--o{ SESSION : starts\n"
        "    SESSION ||--o{ MESSAGE : contains\n"
        "    USER {\n"
        "        string id PK\n"
        "        string username\n"
        "    }\n"
        "    MESSAGE {\n"
        "        int id PK\n"
        "        string role\n"
        "        string content\n"
        "    }"
    ),
    "gantt": (
        "gantt\n"
        "    title Project Timeline\n"
        "    dateFormat YYYY-MM-DD\n"
        "    section Design\n"
        "    Architecture   :done, d1, 2026-12-01, 2d\n"
        "    section Build\n"
        "    Implementation :active, d2, after d1, 3d\n"
        "    Testing        :d3, after d2, 2d"
    ),
    "mindmap": (
        "mindmap\n"
        "  root((Hecos Mermaid))\n"
        "    Chat UI\n"
        "      Direct /mermaid\n"
        "      Autonomous AI Tools\n"
        "      SVG & PNG Export\n"
        "    Monaco IDE\n"
        "      Syntax Highlighting\n"
        "      Live Split Preview\n"
        "    Document Reader\n"
        "      Markdown & .mmd Files"
    ),
}


def _resolve_hecos_root() -> str:
    here = os.path.dirname(os.path.abspath(__file__))
    return os.path.normpath(os.path.join(here, "..", ".."))


def _resolve_assets_dir() -> str:
    return os.path.join(_resolve_hecos_root(), "assets", "vendor", "mermaid")


def get_assets_info() -> Dict[str, Any]:
    assets_dir = _resolve_assets_dir()
    return {
        "assets_dir": assets_dir,
        "mermaid_bundle": os.path.isfile(os.path.join(assets_dir, "mermaid.min.js")),
        "helper_js": os.path.isfile(os.path.join(assets_dir, "hecos_mermaid.js")),
        "helper_css": os.path.isfile(os.path.join(assets_dir, "hecos_mermaid.css")),
        "mermaid_version": "11.17.2",
    }


def _clean_mermaid_code(raw: str) -> str:
    code = str(raw or "").strip()
    if not code:
        return ""
    if "\\n" in code and "\n" not in code:
        code = code.replace("\\r\\n", "\n").replace("\\n", "\n")
    code = code.replace("\r\n", "\n").replace("\r", "\n").strip()

    # Strip accidental outer markdown fences emitted by models
    m = re.match(r"^```(?:mermaid|mmd)?\s*\n([\s\S]*?)\n```\s*$", code, flags=re.IGNORECASE)
    if m:
        code = m.group(1).strip()

    # Validate or normalize header keyword
    lines = [
        ln.strip()
        for ln in code.splitlines()
        if ln.strip() and not ln.strip().startswith("%%")
    ]
    if lines:
        first_tok = re.split(r"[\s({]+", lines[0], maxsplit=1)[0].lower()
        if first_tok not in _DIAGRAM_HEADERS:
            if any(op in code for op in ("-->", "-.->", "==>", "-->>", "->>", "---")):
                if any(op in code for op in ("->>", "-->>")):
                    code = "sequenceDiagram\n" + code
                else:
                    code = "flowchart TD\n" + code
    return code.strip()


def _safe_diagram_filename(raw_name: str) -> str:
    base = os.path.basename((raw_name or "").strip())
    stem, ext = os.path.splitext(base)
    slug = re.sub(r"[^A-Za-z0-9_.-]+", "_", stem).strip("._")
    if not slug:
        slug = f"diagram_{datetime.now().strftime('%Y%m%d_%H%M%S')}"
    if ext.lower() not in (".mmd", ".mermaid"):
        ext = ".mmd"
    return f"{slug}{ext}"


def _drive_available() -> bool:
    try:
        from hecos.core.package_manager import is_package_enabled
        return bool(is_package_enabled("drive", hecos_dir=_resolve_hecos_root()))
    except Exception:
        return os.path.isdir(os.path.join(_resolve_hecos_root(), "modules", "drive"))


def _save_mmd_file(code: str, filename: str = "") -> tuple[str, str]:
    diagrams_dir = os.path.join(_resolve_hecos_root(), "media", "documents", "diagrams")
    os.makedirs(diagrams_dir, exist_ok=True)
    fname = _safe_diagram_filename(filename)
    abs_path = os.path.join(diagrams_dir, fname)
    with open(abs_path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(code.rstrip() + "\n")
    norm = os.path.abspath(abs_path).replace("\\", "/")
    return fname, norm


class MermaidDiagramsTools:
    """Autonomous LLM tools and direct HDCS slash commands for Mermaid diagrams."""

    def __init__(self):
        self.tag = TAG
        self.desc = (
            "Creates, validates, renders, and saves interactive Mermaid diagrams "
            "(flowchart, sequence, class, state, ER, Gantt, mindmap) directly in Chat or as .mmd files."
        )
        self.icon = "📊"
        self.category = "DOCUMENTS"
        self.routing_instructions = (
            "When the user asks to draw, create, show, or visualize a diagram, flowchart, sequence, "
            "architecture, ER, class, state, Gantt, or mindmap: EITHER call MERMAID_DIAGRAMS__render_diagram "
            "(or MERMAID_DIAGRAMS__save_diagram) OR emit a valid fenced ```mermaid code block in your response. "
            "NEVER invent fake markdown image URLs like ![Diagram](http://...) or HTML <img>/<svg> tags."
        )
        self.status = "ONLINE"
        self.slash_commands = [
            {
                "id": "mermaid",
                "aliases": ["/mermaid", "/diagram", "/diagramma"],
                "description": "Render or save a Mermaid diagram directly in chat (or show a template)",
                "usage": "/mermaid [template <type> | save <name> <code> | <mermaid_code>]",
                "example": "/mermaid template flowchart",
                "icon": "📊",
                "category": "PLUGINS",
                "plugin_tag": TAG,
                "method": "slash_diagram",
                "args_schema": {"input": "str?"},
                "requires_args": False,
            }
        ]

    def render_diagram(
        self,
        diagram_code: str,
        title: str = "",
        save_to_disk: bool = False,
        filename: str = "",
    ) -> str:
        """
        Render an interactive Mermaid diagram in Chat from valid Mermaid DSL syntax.

        Args:
            diagram_code: Raw Mermaid syntax (e.g. 'flowchart TD\\n A --> B'). Do not wrap in backticks.
            title: Optional short title shown above the diagram.
            save_to_disk: If True, also save as a .mmd file under media/documents/diagrams/.
            filename: Optional target filename (e.g. 'architecture.mmd') when saving.
        """
        code = _clean_mermaid_code(diagram_code)
        if not code:
            return (
                "❌ Empty `diagram_code`. Pass valid Mermaid syntax starting with a header such as "
                "`flowchart TD`, `sequenceDiagram`, `erDiagram`, `classDiagram`, `stateDiagram-v2`, `gantt`, or `mindmap`."
            )

        parts = []
        clean_title = str(title or "").strip()
        if clean_title:
            parts.append(f"**{clean_title}**")
        parts.append(f"```mermaid\n{code}\n```")

        if save_to_disk or str(filename or "").strip():
            fname, norm = _save_mmd_file(code, filename=filename)
            from urllib.parse import quote
            links = [f"[📄 {fname}](file:///{norm})"]
            if _drive_available():
                links.append(f"[✏️ Open in Monaco IDE](/drive/editor?path={quote(norm, safe='')})")
            parts.append("Saved: " + " · ".join(links))

        return "\n\n".join(parts)

    def save_diagram(self, diagram_code: str, filename: str = "") -> str:
        """
        Save a Mermaid diagram as a .mmd file and render its live preview in Chat.

        Args:
            diagram_code: Raw Mermaid diagram source code.
            filename: Optional filename (e.g. 'system_flow.mmd'). Auto-generated if omitted.
        """
        return self.render_diagram(diagram_code=diagram_code, save_to_disk=True, filename=filename)

    def get_diagram_templates(self, diagram_type: str = "") -> str:
        """
        Return ready-to-use Mermaid syntax templates (flowchart, sequence, class, state, er, gantt, mindmap).

        Args:
            diagram_type: Optional template name. Leave empty to list all templates.
        """
        kind = (diagram_type or "").strip().lower()
        if kind and kind in _TEMPLATES:
            return f"### Mermaid `{kind}` template\n\n```mermaid\n{_TEMPLATES[kind]}\n```"
        lines = ["### Available Mermaid Templates"]
        for name, tpl in _TEMPLATES.items():
            lines.append(f"\n**{name}** (`flowchart`/`{name}`):\n```mermaid\n{tpl}\n```")
        return "\n".join(lines)

    def slash_diagram(self, input: str = "") -> str:
        """
        Direct HDCS command handler for /mermaid, /diagram, and /diagramma.
        """
        raw = (input or "").strip()
        if not raw or raw.lower() in ("help", "?"):
            tpl_names = ", ".join(f"`{k}`" for k in _TEMPLATES.keys())
            return (
                "### 📊 Mermaid Diagrams\n"
                "- **Template**: `/mermaid template <tipo>` — tipi: " + tpl_names + "\n"
                "- **Codice rapido**: `/mermaid flowchart TD; A[Start]-->B[Done]` (o incolla su più righe)\n"
                "- **Salva file `.mmd`**: `/mermaid save mio_flusso flowchart TD; A-->B`\n\n"
                f"```mermaid\n{_TEMPLATES['flowchart']}\n```"
            )

        low = raw.lower()
        if low.startswith(("template ", "demo ", "tpl ")):
            kind = raw.split(None, 1)[1].strip().lower()
            if kind in _TEMPLATES:
                return f"**Mermaid Template: `{kind}`**\n\n```mermaid\n{_TEMPLATES[kind]}\n```"
            return self.get_diagram_templates("")

        if low in ("templates", "list"):
            return (
                "**Tipi supportati**: "
                + ", ".join(f"`{k}`" for k in _TEMPLATES.keys())
                + "\nUsa `/mermaid template <tipo>` per generarlo subito."
            )

        if low.startswith("save "):
            rest = raw[5:].strip()
            parts = rest.split(None, 1)
            if len(parts) < 2:
                return "❌ Uso: `/mermaid save <nome_file> <codice_mermaid>`"
            fname, code_raw = parts[0].strip(), parts[1].strip()
            code_raw = code_raw.replace("; ", "\n")
            return self.save_diagram(diagram_code=code_raw, filename=fname)

        if low in _TEMPLATES:
            return f"**Mermaid `{low}`**\n\n```mermaid\n{_TEMPLATES[low]}\n```"

        # Inline code shortcut: support ';' separated single-line statements too
        inline_code = raw.replace("; ", "\n") if ("\n" not in raw and "; " in raw) else raw
        return self.render_diagram(diagram_code=inline_code)


tools = MermaidDiagramsTools()


def info() -> Dict[str, Any]:
    return {
        "id": "mermaid_diagrams",
        "tag": TAG,
        "name": "Mermaid Diagrams",
        "version": "1.1.0",
        "description": tools.desc,
        "mermaid_version": "11.17.2",
        "routing_instructions": tools.routing_instructions,
        "slash_commands": tools.slash_commands,
    }


def status() -> Dict[str, Any]:
    assets = get_assets_info()
    ready = assets["mermaid_bundle"] and assets["helper_js"] and assets["helper_css"]
    return {
        "tag": TAG,
        "status": "ONLINE" if ready else "MISSING_ASSETS",
        "assets": assets,
    }
