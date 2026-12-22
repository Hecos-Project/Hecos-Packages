# Hecos Media Player

Lightweight, native audio & video player with Control Room widget, folder drag-and-drop playlists, and full voice/slash control.

## Key Features

- **Hybrid VLC Engine**: Plays audio natively via `libVLC` and opens videos in a cleanly closable native VLC window synchronized with Hecos transport controls.
- **Instant Drag & Drop**: Drag single files or entire folders directly into the **Media Player** config panel or **Control Room widget** to create a playlist and start playback immediately.
- **Playlist Management**: Create playlists, open files or folders via the native picker, seek, shuffle, and control volume.
- **Full AI & Slash Control**: Control playback hands-free from chat or voice.

## Commands & Voice Examples

| Command | Description |
| :--- | :--- |
| `/play [query]` | Resume or play a track / playlist |
| `/pause` | Pause playback |
| `/stop` | Stop playback and close video window |
| `/playlist` | List or switch playlists |

- **Voice / Chat**: *"Play my synthwave playlist"*, *"Next track"*, *"Set volume to 60%"*, *"Stop the player"*.

## Configuration & Dependencies

- Requires VLC installed on the host PC (auto-detected by Hecos).
- Configure media folders and defaults in **Central Hub → Media Player**.
