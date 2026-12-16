"""
simple_webcam_feed/main.py
─────────────────────────────────────────────────────────────────
Hecos Widget — Simple Webcam Feed
Minimal mirror-style WebRTC camera widget (Start/Stop, Take Photo,
Send to Chat) with static asset serving under /ext/simple_webcam_feed/.
─────────────────────────────────────────────────────────────────
"""
import os
from flask import send_from_directory


def init_routes(app):
    _static_dir = os.path.join(os.path.dirname(__file__), "static")

    @app.route("/ext/simple_webcam_feed/<path:filename>")
    def simple_webcam_feed_static(filename):
        return send_from_directory(_static_dir, filename)
