# 📷 Webcam Feed Widget (`v1.2.0`)

Modern theme-aware live webcam widget for **Hecos Chat Sidebar** and **Control Room** (1-column and multi-column layouts).

## Features
- **Snapshot Capture & Direct Send to Chat**: dedicated **Take Photo** button (with shutter flash, PIP thumbnail preview, lightbox zoom, and discard/retake) and **Send to Chat** button that works seamlessly in the Chat Sidebar, Control Room iframe drawer, and standalone `/home` dashboard.
- **Full-Frame Fit & Auto-Center (`Fit`)**: displays the entire camera view centered in any Control Room column width (`1-col`, `2-col`, `3-col`, or sidebar) with automatic `ResizeObserver` adaptation.
- **Unlimited Smooth Zoom & Drag-to-Pan**: compact `−` / `1.0x` / `+` / `Fit` pill bar plus mouse-wheel zoom (no upper cap) and drag-to-pan (double-click or press **Fit** to re-center).
- **Zero-Conflict Vision Core Relay**: optionally shares lightweight RAM-only frames with Hecos Shared Vision Core so Face Identity and Chat Vision work seamlessly while the widget is live on Windows.
- **Settings**: device selector with refresh, Fit vs Fill framing mode, horizontal self-view mirror, and auto-start persistence.
