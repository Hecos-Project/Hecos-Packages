/* webcam_feed/static/hud/hud_draw.js
 * Shared Optical HUD color palettes, vector reticle primitives, tags, and fading target trails.
 */
(function () {
    'use strict';

    const DEFAULT_COLORS = {
        recognized: '#34d399',
        inconclusive: '#fbbf24',
        unknown: '#f87171',
        ghost: '#94a3b8',
        phantom: '#fb923c',
        motion: '#38bdf8',
        object: '#a78bfa',
        ignored: '#f87171',
        accent: '#38bdf8',
        tripwire: '#f43f5e',
    };

    const PALETTES = {
        cyan:  { accent: '#38bdf8', recognized: '#34d399', object: '#a78bfa', motion: '#38bdf8', tripwire: '#f43f5e' },
        red:   { accent: '#ff3b3b', recognized: '#ff5252', object: '#ff8a65', motion: '#ff6b6b', tripwire: '#fef08a' },
        green: { accent: '#4ade80', recognized: '#86efac', object: '#22c55e', motion: '#4ade80', tripwire: '#facc15' },
        amber: { accent: '#fbbf24', recognized: '#fde047', object: '#fb923c', motion: '#fbbf24', tripwire: '#ef4444' },
        white: { accent: '#e2e8f0', recognized: '#ffffff', object: '#cbd5e1', motion: '#e2e8f0', tripwire: '#f87171' },
    };

    const _trails = new Map(); // key -> [{ nx, ny, ts, color }]

    function resolvePalette(opts) {
        let palKey = (opts && opts.hudPalette) || 'auto';
        if (palKey === 'auto') {
            const optic = (opts && opts.opticalMode) || 'normal';
            if (optic === 'tactical_red') palKey = 'red';
            else if (optic === 'nvg') palKey = 'green';
            else if (optic === 'thermal') palKey = 'amber';
            else if (optic === 'cyber_noir') palKey = 'cyan';
            else palKey = 'cyan';
        }
        return { ...DEFAULT_COLORS, ...(PALETTES[palKey] || PALETTES.cyan) };
    }

    function drawCornerBrackets(ctx, x, y, w, h, color, dashed = false) {
        const arm = Math.max(8, Math.min(18, Math.min(w, h) * 0.24));
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = dashed ? 1.5 : 2;
        if (dashed) ctx.setLineDash([4, 3]);
        ctx.shadowColor = color;
        ctx.shadowBlur = dashed ? 4 : 8;
        ctx.beginPath();
        ctx.moveTo(x, y + arm); ctx.lineTo(x, y); ctx.lineTo(x + arm, y);
        ctx.moveTo(x + w - arm, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + arm);
        ctx.moveTo(x + w, y + h - arm); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - arm, y + h);
        ctx.moveTo(x + arm, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + h - arm);
        ctx.stroke();
        ctx.restore();
    }

    function drawTag(ctx, sw, bx, by, bh, color, tag, below = false) {
        ctx.font = '700 10px "JetBrains Mono", monospace';
        const padX = 5;
        const tw = ctx.measureText(tag).width + padX * 2;
        const lx = Math.max(2, Math.min(sw - tw - 2, bx));
        const ly = below ? (by + bh + 4) : (by > 18 ? (by - 16) : (by + bh + 4));
        ctx.fillStyle = 'rgba(10, 15, 28, 0.86)';
        ctx.fillRect(lx, ly, tw, 14);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.strokeRect(lx, ly, tw, 14);
        ctx.fillStyle = color;
        ctx.fillText(tag, lx + padX, ly + 10.5);
    }

    function updateTrail(key, nx, ny, color) {
        const now = Date.now();
        let arr = _trails.get(key);
        if (!arr) { arr = []; _trails.set(key, arr); }
        const last = arr[arr.length - 1];
        if (!last || Math.hypot(nx - last.nx, ny - last.ny) > 0.008) {
            arr.push({ nx, ny, ts: now, color });
            if (arr.length > 18) arr.shift();
        } else {
            last.ts = now;
        }
    }

    function renderTrails(ctx, rect, mapPoint, pal) {
        if (!_trails.size) return;
        const now = Date.now();
        for (const [k, pts] of _trails.entries()) {
            const fresh = pts.filter((p) => (now - p.ts) < 3200);
            if (!fresh.length) { _trails.delete(k); continue; }
            _trails.set(k, fresh);
            if (fresh.length < 2) continue;
            ctx.save();
            for (let i = 1; i < fresh.length; i++) {
                const a = mapPoint(fresh[i - 1].nx, fresh[i - 1].ny, rect);
                const b = mapPoint(fresh[i].nx, fresh[i].ny, rect);
                const alpha = (i / fresh.length) * 0.72;
                ctx.strokeStyle = fresh[i].color || pal.accent;
                ctx.globalAlpha = alpha;
                ctx.lineWidth = 1.5 + (i / fresh.length) * 1.5;
                ctx.beginPath();
                ctx.moveTo(a[0], a[1]);
                ctx.lineTo(b[0], b[1]);
                ctx.stroke();
            }
            ctx.restore();
        }
    }

    window.webcamFeedHudDraw = {
        resolvePalette,
        drawCornerBrackets,
        drawTag,
        updateTrail,
        renderTrails,
    };
})();
