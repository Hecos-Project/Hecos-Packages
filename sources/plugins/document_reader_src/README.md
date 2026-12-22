# 📖 Hecos Document Reader

Universal document, Markdown, DOCX, source code, and system-wide text reader with neural TTS, direct Monaco Editor link, Always-on-Top Floating Mini-Player, and global OS selection hotkeys for Hecos.

---

## 🌟 Key Features

- **Universal File Support**:
  - **Markdown (`.md`, `.markdown`, `.mdx`)**: Full GitHub Flavored Markdown via `marked` (tables, nested lists, GitHub Alerts `[!NOTE]` / `[!IMPORTANT]` / `[!WARNING]`, syntax-highlighted fenced code blocks, clickable `file://` local links) with **in-place sentence & word highlighting** and speech normalization (never pronounces `##`, `**`, `|---|`, or raw URLs).
  - **Source Code & Configs (`.py`, `.js`, `.ts`, `.json`, `.toml`, `.yaml`, `.css`, `.sh`, `.ps1`, `.sql`, etc.)**: Line-numbered syntax highlighting via `highlight.js`, symbol outline (`class` / `def` / `function`), **All Lines vs Comments-Only** reading mode, and one-click **✏️ Monaco** button to edit directly in Hecos's Monaco Editor (automatically reloads upon closing Monaco).
  - **PDF (`.pdf`)**: High-DPI visual canvas rendering via PDF.js (`Visual`, `Split`, and `Text` modes) with page thumbnails.
  - **Word Documents (`.docx`)**: Native structural extraction via `python-docx` preserving headings, bold/italic runs, lists, and tables.
  - **HTML & Plain Text**: Any non-binary text file (including extensionless files like `README`, `LICENSE`, `Dockerfile`, and UTF-16 logs).
- **Frictionless File Navigation Hub (Zero Redundancy)**:
  - **Reader Home Hub**: Quick Folders (`Antigravity (Latest)`, `Last Folder`, `Hecos Documents`, `Coding Workspace`, `Action Plans`), Recent Files with **saved reading progress (`Resume %`)**, Drag & Drop, and Quick Paste.
  - **In-Reader File Switching**: `📂 Open` (`Ctrl+O` — always remembers the last browsed folder), `🕘 Recents` popover, and `◀ [filename ▾] ▶` (`Alt+Left` / `Alt+Right`) to step instantly across sibling files in the current folder.
- **Read Anywhere on Your PC (Antigravity, IDEs, Browsers)**:
  - **Floating Always-on-Top Mini-Player (`🎧 Float`)**: Uses Chromium's Document Picture-in-Picture API (with draggable widget fallback) to stay above any desktop window with live karaoke text, play/pause/seek, speed slider, instant Engine/Voice switcher, **📋 Read Clipboard**, **🔄 Auto-Copy Watch**, and **✍️ Paste**.
  - **Global OS Hotkeys (Win32 `RegisterHotKey`)**: Select text in any Windows application and press **`Ctrl+Alt+Space`** (or **`Ctrl+Alt+R`**) to read it immediately (even when Chat Voice Output is muted; press again to stop) (preserving your original clipboard), or **`Ctrl+Alt+S`** to stop.

---

## ⚡ Direct Slash Commands & LLM Tools

| Command | Aliases | Description |
| :--- | :--- | :--- |
| `/read [file]` | `/leggi`, `/reader`, `/docreader` | Opens and reads any document, Markdown, or code file (or opens the Reader Hub if omitted). |
| `/read_text <text>` | `/speak_text`, `/leggi_testo` | Speaks arbitrary text aloud through the Reader / Mini-Player. |
| `/stop_reading` | `/ferma_lettura`, `/stop_doc` | Stops active TTS playback immediately. |
| `/read_list` | `/doc_list`, `/lista_lettura` | Lists available documents in the library. |

LLM System Calls: `DOCUMENT_READER__read_document`, `DOCUMENT_READER__read_text`, `DOCUMENT_READER__stop_reading`, `DOCUMENT_READER__list_documents`.

---

## ⌨️ Keyboard Shortcuts

### Global OS Shortcuts (Anywhere in Windows)
- **`Ctrl + Alt + Space`** *(or `Ctrl + Alt + R`, configurable)*: Read currently selected text in any Windows application (press again to toggle Stop; syncs full text & live sentence progress into the Reader & Mini-Player).
- **`Ctrl + Alt + S`** *(configurable)*: Stop TTS playback.

### Inside Document Reader
- **`Ctrl + O`**: Open file picker at last visited folder
- **`Ctrl + E`**: Edit current file in Monaco Editor
- **`Alt + Left` / `Alt + Right`**: Previous / next file in the same folder
- **`Space`**: Play / Pause
- **`Left` / `Right`**: Previous / next sentence
- **`Up` / `Down`** (or mouse wheel on speed slider): Adjust reading speed (`±0.05×`, range `0.50× – 3.00×`)
- **`Esc`**: Stops voice if currently speaking; closes Reader on second press (yields cleanly to File Picker or Monaco when stacked on top)

---

## 📦 Package Structure

```text
document_reader/
├── __init__.py
├── main.py                              # LLM tools & slash commands
├── routes.py                            # Flask route proxy
├── hotkey_listener.py                   # Win32 global hotkeys & clipboard sequence watcher
├── manifest.json                        # HPM runtime manifest
├── hpkg_manifest.toml                   # HPM package manifest + SHA256 hashes + [backup]
├── docreader_config.json                # Standalone plugin configuration
├── build.py                             # Standalone .hpkg package builder
└── web/
    ├── routes.py                        # API routes (/inspect, /quick_folders, /clipboard, /tts, /backup)
    ├── static/
    │   ├── css/
    │   │   └── document_reader.css
    │   └── js/
    │       ├── docreader_state.js       # State, smart splitter, speech normalizer, recents
    │       ├── docreader_loader.js      # PDF.js, GFM marked, DOCX, hljs code & universal loader
    │       ├── docreader_audio.js       # Unified speech queue, prefetching & neural word sync
    │       ├── docreader_ui.js          # Reader Home, file hub, in-place DOM highlighting
    │       ├── docreader_miniplayer.js  # Document PiP Always-on-Top floating mini-player
    │       ├── document_reader.js       # Public facade & SSE bridge
    │       ├── document_reader_chat.js  # Chat card & toolbar integration
    │       └── document_reader_panel.js # Central Hub settings controller
    └── templates/
        └── config_document_reader.html  # Central Hub configuration template
```

To build the `.hpkg` archive when ready:
```bash
python build.py
```
