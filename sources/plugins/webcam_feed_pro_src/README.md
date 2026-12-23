# 📷 Webcam Feed Pro (`v1.6.0`)

Hybrid **AI Plugin + Pro Multi-Camera NVR Widget** for **Hecos Chat Sidebar** and **Control Room**.
Gives Hecos autonomous **voice / natural-language tool control** (`WEBCAM_PRO__*`), **direct HDCS slash commands**, **Optical Telemetry HUD with Tracker Reticles**, **Smart Masking 2.0 (OpenCV Auto-Contour)**, **GPU Sci-Fi Optical Vision Modes**, **Laser Tripwire**, and **Tactical HUD Sound Effects**.

*(Looking for a lightweight mirror-only camera widget? Install **`simple_webcam_feed`** instead.)*

---

## 🎯 Optical Telemetry HUD & Interactive Trackers

When the **Optical HUD** is active (`🎯` toggle or `/hud on`), Webcam Feed Pro overlays real-time tactical trackers synchronized with Vision Core:
- **Face & Identity Reticles**: Corner brackets around recognized people (with name & confidence) and unknown visitors.
- **YOLOv8 Object Trackers**: Real-time bounding boxes for objects detected locally on CPU/GPU (`/hud objects on`).
- **Motion Regions & CPU Gate Meter**: Live motion intensity meter and optional bounding boxes for active motion clusters.
- **Target Trajectory Trails**: Smooth fading motion trails tracing where tracked subjects have moved across the frame (`/hud trails on|off`).
- **Cockpit Optical Telemetry**: Compact heads-up readout showing active optical mode, zoom level, tracked target count, motion level, and movement vector (`/hud telemetry on|off`).
- **Live Event Ticker**: Striped professional log view synchronized with Vision Core events.

---

## 🪄 Smart Masking 2.0 (Mirrors, TVs, Posters & Privacy Zones)

Exclude false-positive areas (mirrors, TV screens, monitors, windows, posters) directly on the live video stage — masks are persisted in Vision Core and respected by both face/object trackers and optional Privacy Blackout:

| Gesture / Control | Action |
|---|---|
| **Middle-Click** or **`Alt + Click`** (or click **`🪄` Auto-Mask** tool, then click) | **OpenCV Auto-Contour Mask**: Automatically detects the edge/polygon contour of the mirror, TV, monitor, or window under the cursor and creates a precision polygon mask. |
| **`Ctrl + Drag`** (or **`Ctrl + Click`**) | Draw a custom rectangular Ignore/Mask zone (a single `Ctrl+Click` masks the hovered reticle or drops a quick box). |
| **Drag inside any mask** | **Move** the masked zone smoothly anywhere on the frame (automatically saved on release). |
| **Drag corner / vertex handles** | **Resize** rectangles or reshape individual **polygon vertices** in real time. |
| **Click `×` badge** (top-right of hovered mask) | **Delete** the masked zone immediately. |
| **Privacy Mask Blackout** toggle (`/hud blur on`) | Fills masked zones with solid privacy blackout in **both** the live view and saved browser MP4/VLOG recordings. |

---

## 👁 Sci-Fi Optical Vision Modes & HUD Palettes (GPU-Accelerated)

Zero-CPU SVG/CSS GPU optical shaders selectable via the **`👁` toolbar button**, Settings Drawer, voice, or `/hud optic <mode>`:
- **`Normal`**: Clean native camera feed.
- **`Tactical Red` (`Terminator T-800`)**: Crimson tactical filter with scanlines & vignette.
- **`Thermal` (`Predator Heatmap`)**: False-color thermal spectrum mapping shadows (indigo/purple) to bright heat peaks (orange/yellow/white).
- **`NVG` (`Night Vision`)**: Phosphor-green night-vision amplification with subtle grain/vignette.
- **`Cyber Noir`**: High-contrast cyberpunk monochrome.

**HUD Reticle Palette**: Choose `Auto` (adapts automatically to the active Optical Mode), `Cyan`, `Red`, `Green`, `Amber`, or `White` (`/hud color <palette>`).

---

## ⚡ Virtual Laser Tripwire

- **`Shift + Drag`** anywhere on the live feed (or click the **`⚡` Tripwire** toolbar button and drag) to draw a virtual laser perimeter line across doorways or desks.
- Whenever a tracked face/person crosses the line, the tripwire flashes, logs a `TRIPWIRE` event, plays an alert sound, and emits a real **`vision.tripwire.crossed`** event onto the Hecos Event Bus (triggering Proactive Companion or Automations).
- Click **`⚡`** again or run `/hud tripwire clear` to remove the line.

---

## 🔊 Tactical HUD Sound Effects (Optional `sounds_pack`)

Webcam Feed Pro includes non-intrusive tactical audio cues for target lock-on, shutter snapshot, VLOG/REC start & stop, optical mode switching, auto-contour mask placement, and Laser Tripwire alarms (toggle with **`🔊`** or `/hud sfx on|off`).

> **Optional Dependency — `sounds_pack`**: To hear the full sci-fi sound library (`sci-fi-sweep`, `high-tech-bleep`, `bleep-confirmation`, `Camera_Shoot`, `tape-switch`, `electric-buzz-glitch`, etc.), install the optional **`sounds_pack`** library package from **Module Manager → Package Library**. Without `sounds_pack`, Webcam Feed Pro automatically falls back to Hecos Core built-in audio cues with zero errors.

---

## 🎥 VLOG, Multi-Cam NVR Recording & Playback

- **Native-Resolution MP4 Recording**: Captures at your camera's native resolution (`1280×720` / `1920×1080`) with optional microphone audio and configurable burned-in OSD watermark corner (`Top-Left` default, `Top-Right`, `Bottom-Left`, `Bottom-Right`).
- **Autonomous VLOG Workflow**: `/vlog start [title]` auto-enables mic audio; `/vlog stop` saves; `/vlog play [today|yesterday|latest|<topic>]` replays; `/playback live` returns to live view.
- **Control Room Privacy Rolling Shutter**: Click anywhere on the dark top widget header bar (outside action buttons) to smoothly roll down the privacy shutter while keeping background monitoring active.

---

## 🤖 AI Tools (`WEBCAM_PRO__*`)
- `WEBCAM_PRO__camera_power`: Turn cameras on/off, check live status, or switch video devices / RTSP cameras.
- `WEBCAM_PRO__view_control`: Adjust zoom, fit/center, horizontal mirror, contain/cover framing, collapse or resize video & log heights, and switch HUD layout.
- `WEBCAM_PRO__capture_photo`: Capture a live snapshot and attach it directly to Chat.
- `WEBCAM_PRO__recording_control`: Start/stop WebRTC or server NVR MP4/VLOG recording, toggle mic audio & burned-in OSD.
- `WEBCAM_PRO__playback_control`: Switch Live ↔ Playback mode, play/pause/skip clips or VLOGs by date/topic, set speed (`0.5x`–`4x`), toggle drawer, or open recordings folder.
- `WEBCAM_PRO__recordings_library`: List NVR clips/VLOGs, inspect forensic specs & SHA-256, export JSON reports, or delete clips.
- `WEBCAM_PRO__hud_and_vision`: Control Optical HUD overlays, GPU sci-fi vision modes (`normal`/`tactical_red`/`thermal`/`nvg`/`cyber_noir`), HUD color palettes, trails, cockpit telemetry, privacy mask blackout, SFX, tripwire clear, speed profile, or Privacy Shutter.
- `WEBCAM_PRO__manage_cameras`: List cameras & IDs (`CAM-01`, `CAM-02`...), rename slots, or add multi-cam tiles.

## ⌨️ Direct Slash Commands (HDCS)
- `/cam`, `/camera` — `start | stop | status | list | add | switch <name> | rename <id> <name>`
- `/camzoom`, `/zoomcam` — `<zoom> | in | out | fit | mirror | fill | collapse | logs`
- `/camphoto`, `/scatta` — Capture snapshot from widget & attach to Chat
- `/camrec`, `/rec` — `start | stop | status | audio on|off | osd on|off`
- `/vlog`, `/videolog` — `start [title] | stop | list [today|yesterday|YYYY-MM-DD] | play [today|yesterday|latest|<query>]`
- `/camplay`, `/playback` — `on | live | latest | next | prev | pause | play | speed <x> | clips | cards | list | folder`
- `/camclips`, `/clips` — `list | info [file] | export_report [file] | delete <file>`
- `/camhud`, `/hud` — `on | off | optic <normal|red|thermal|nvg|noir> | color <auto|cyan|red|green|amber|white> | trails | telemetry | sfx | blur | reticles | objects | tripwire clear | clear | quiet | balanced | live | shutter open|close`
