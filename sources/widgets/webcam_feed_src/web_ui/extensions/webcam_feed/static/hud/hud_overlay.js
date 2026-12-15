/* webcam_feed/static/hud/hud_overlay.js
 * Precision vector reticle & VLM synchronization overlay renderer for #webcam-feed-stage.
 * Maps Vision Core normalized face bounding boxes onto live HTML5 <video> geometry
 * across FIT (contain), FILL (cover), horizontal mirror, zoom, and pan transforms.
 */
(function () {
    'use strict';

    const COLOR_MAP = {
        recognized: '#34d399',
        inconclusive: '#fbbf24',
        unknown: '#f87171',
        ghost: '#94a3b8',
    };

    function _computeVideoBoxRect(stage, video, wfState) {
        const sw = stage.clientWidth || 1;
        const sh = stage.clientHeight || 1;
        const vw = video.videoWidth || sw;
        const vh = video.videoHeight || sh;
        const fitMode = (wfState && wfState.fitMode) || 'contain';

        const videoRatio = vw / Math.max(1, vh);
        const stageRatio = sw / Math.max(1, sh);
        let drawW = sw;
        let drawH = sh;

        if (fitMode === 'cover') {
            if (videoRatio > stageRatio) {
                drawH = sh;
                drawW = sh * videoRatio;
            } else {
                drawW = sw;
                drawH = sw / Math.max(0.01, videoRatio);
            }
        } else {
            if (videoRatio > stageRatio) {
                drawW = sw;
                drawH = sw / Math.max(0.01, videoRatio);
            } else {
                drawH = sh;
                drawW = sh * videoRatio;
            }
        }

        const baseX = (sw - drawW) / 2;
        const baseY = (sh - drawH) / 2;
        const zoom = Number((wfState && wfState.zoom) || 1.0);
        const panX = Number((wfState && wfState.panX) || 0.0);
        const panY = Number((wfState && wfState.panY) || 0.0);
        const mirror = Boolean(wfState ? wfState.mirror : true);

        return { sw, sh, drawW, drawH, baseX, baseY, zoom, panX, panY, mirror };
    }

    function _mapPoint(nx, ny, rect) {
        let px = rect.baseX + nx * rect.drawW;
        let py = rect.baseY + ny * rect.drawH;
        const cx = rect.sw / 2;
        const cy = rect.sh / 2;
        let dx = px - cx;
        let dy = py - cy;
        if (rect.mirror) dx = -dx;
        return [cx + dx * rect.zoom + rect.panX, cy + dy * rect.zoom + rect.panY];
    }

    function _drawCornerBrackets(ctx, x, y, w, h, color) {
        const arm = Math.max(8, Math.min(18, Math.min(w, h) * 0.24));
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.shadowColor = color;
        ctx.shadowBlur = 8;

        ctx.beginPath();
        // Top-left
        ctx.moveTo(x, y + arm); ctx.lineTo(x, y); ctx.lineTo(x + arm, y);
        // Top-right
        ctx.moveTo(x + w - arm, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + arm);
        // Bottom-right
        ctx.moveTo(x + w, y + h - arm); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - arm, y + h);
        // Bottom-left
        ctx.moveTo(x + arm, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + h - arm);
        ctx.stroke();
        ctx.shadowBlur = 0;
    }

    function renderOverlay(snapshot, opts) {
        const stage = document.getElementById('webcam-feed-stage');
        const canvas = document.getElementById('webcam-feed-hud-canvas');
        const video = document.getElementById('webcam-feed-video');
        if (!stage || !canvas) return;

        const hudEnabled = Boolean(opts && opts.hudEnabled);
        stage.classList.toggle('wf-hud-active', hudEnabled);
        if (!hudEnabled) {
            stage.classList.remove('wf-sync-inspecting', 'wf-sync-detected', 'wf-sync-alert');
            const ctx = canvas.getContext('2d');
            if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
            return;
        }

        const sw = stage.clientWidth || 1;
        const sh = stage.clientHeight || 1;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const cw = Math.max(1, Math.round(sw * dpr));
        const ch = Math.max(1, Math.round(sh * dpr));
        if (canvas.width !== cw || canvas.height !== ch) {
            canvas.width = cw;
            canvas.height = ch;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, sw, sh);

        // Draw subtle optical calibration crosshairs in corners
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
        ctx.lineWidth = 1;
        const cx = sw / 2;
        const cy = sh / 2;
        ctx.beginPath();
        ctx.moveTo(cx - 8, cy); ctx.lineTo(cx - 2, cy);
        ctx.moveTo(cx + 2, cy); ctx.lineTo(cx + 8, cy);
        ctx.moveTo(cx, cy - 8); ctx.lineTo(cx, cy - 2);
        ctx.moveTo(cx, cy + 2); ctx.lineTo(cx, cy + 8);
        ctx.stroke();

        // Sync pulse classes on stage
        const phase = (snapshot && snapshot.pipeline_phase) || 'standby';
        const showSync = !(opts && opts.showVlmSync === false);
        const faceStatus = (snapshot && snapshot.face_status) || 'absent';
        stage.classList.toggle('wf-sync-inspecting', showSync && phase === 'vlm_inspecting');
        stage.classList.toggle('wf-sync-detected', showSync && phase === 'detected');
        stage.classList.toggle('wf-sync-alert', showSync && faceStatus === 'unknown');

        // Draw Face Tracking Reticles
        const showReticles = !(opts && opts.showReticles === false);
        const faces = (snapshot && Array.isArray(snapshot.faces)) ? snapshot.faces : [];
        if (!showReticles || !faces.length || !video || !video.videoWidth) return;

        const rect = _computeVideoBoxRect(stage, video, opts && opts.wfState);
        faces.forEach((f) => {
            const nb = Array.isArray(f.norm_bbox) ? f.norm_bbox : null;
            if (!nb || nb.length < 4) return;
            const [x1, y1] = _mapPoint(nb[0], nb[1], rect);
            const [x2, y2] = _mapPoint(nb[0] + nb[2], nb[1] + nb[3], rect);
            const bx = Math.min(x1, x2);
            const by = Math.min(y1, y2);
            const bw = Math.max(12, Math.abs(x2 - x1));
            const bh = Math.max(12, Math.abs(y2 - y1));

            const st = String(f.status || 'unknown');
            const color = COLOR_MAP[st] || '#38bdf8';
            _drawCornerBrackets(ctx, bx, by, bw, bh, color);

            const name = st === 'ghost'
                ? 'STATIC GHOST'
                : (st === 'inconclusive' ? 'VERIFYING...' : String(f.label || 'UNKNOWN').toUpperCase());
            const sim = Number(f.confidence || 0).toFixed(2);
            const tag = st === 'recognized' ? `${name} · ${sim}` : `${name} (${Number(f.det_score || 0).toFixed(2)})`;

            ctx.font = '700 10px "JetBrains Mono", monospace';
            const padX = 5;
            const tw = ctx.measureText(tag).width + padX * 2;
            const lx = Math.max(2, Math.min(sw - tw - 2, bx));
            const ly = by > 18 ? (by - 16) : (by + bh + 4);
            ctx.fillStyle = 'rgba(10, 15, 28, 0.84)';
            ctx.fillRect(lx, ly, tw, 14);
            ctx.strokeStyle = color;
            ctx.lineWidth = 1;
            ctx.strokeRect(lx, ly, tw, 14);
            ctx.fillStyle = color;
            ctx.fillText(tag, lx + padX, ly + 10.5);
        });
    }

    window.webcamFeedHudOverlay = {
        render: renderOverlay,
    };
})();
