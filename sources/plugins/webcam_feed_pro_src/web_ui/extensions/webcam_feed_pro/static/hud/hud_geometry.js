/* webcam_feed/static/hud/hud_geometry.js
 * Coordinate projection (stage <-> normalized camera space with zoom/pan/mirror/fit)
 * and interactive hit-testing for masked zones, polygon vertices, corners, and reticles.
 */
(function () {
    'use strict';

    function mediaDims(el) {
        if (!el) return { w: 0, h: 0 };
        const w = el.videoWidth || el.naturalWidth || 0;
        const h = el.videoHeight || el.naturalHeight || 0;
        return { w, h };
    }

    function getActiveMediaEl() {
        const mjpeg = document.getElementById('webcam-feed-mjpeg');
        if (mjpeg && mjpeg.style.display !== 'none' && (mjpeg.naturalWidth || 0) > 0) return mjpeg;
        return document.getElementById('webcam-feed-video');
    }

    function computeVideoBoxRect(stage, video, wfState) {
        const sw = stage.clientWidth || 1;
        const sh = stage.clientHeight || 1;
        const dims = mediaDims(video);
        const vw = dims.w || sw;
        const vh = dims.h || sh;
        const fitMode = (wfState && wfState.fitMode) || 'contain';

        const videoRatio = vw / Math.max(1, vh);
        const stageRatio = sw / Math.max(1, sh);
        let drawW = sw;
        let drawH = sh;

        if (fitMode === 'cover') {
            if (videoRatio > stageRatio) { drawH = sh; drawW = sh * videoRatio; }
            else { drawW = sw; drawH = sw / Math.max(0.01, videoRatio); }
        } else {
            if (videoRatio > stageRatio) { drawW = sw; drawH = sw / Math.max(0.01, videoRatio); }
            else { drawH = sh; drawW = sh * videoRatio; }
        }

        const baseX = (sw - drawW) / 2;
        const baseY = (sh - drawH) / 2;
        const zoom = Number((wfState && wfState.zoom) || 1.0);
        const panX = Number((wfState && wfState.panX) || 0.0);
        const panY = Number((wfState && wfState.panY) || 0.0);
        const mirror = Boolean(wfState ? wfState.mirror : true);
        return { sw, sh, drawW, drawH, baseX, baseY, zoom, panX, panY, mirror };
    }

    function mapPoint(nx, ny, rect) {
        let px = rect.baseX + nx * rect.drawW;
        let py = rect.baseY + ny * rect.drawH;
        const cx = rect.sw / 2;
        const cy = rect.sh / 2;
        let dx = px - cx;
        let dy = py - cy;
        if (rect.mirror) dx = -dx;
        return [cx + dx * rect.zoom + rect.panX, cy + dy * rect.zoom + rect.panY];
    }

    function unmapPoint(sx, sy, rect) {
        const cx = rect.sw / 2;
        const cy = rect.sh / 2;
        let dx = (sx - rect.panX - cx) / Math.max(0.01, rect.zoom);
        let dy = (sy - rect.panY - cy) / Math.max(0.01, rect.zoom);
        if (rect.mirror) dx = -dx;
        const px = cx + dx;
        const py = cy + dy;
        return [
            (px - rect.baseX) / Math.max(1, rect.drawW),
            (py - rect.baseY) / Math.max(1, rect.drawH),
        ];
    }

    function clientPointToNorm(clientX, clientY, stage, video, wfState) {
        const media = video || getActiveMediaEl();
        const dims = mediaDims(media);
        if (!stage || !dims.w) return null;
        const bounds = stage.getBoundingClientRect();
        const sx = clientX - bounds.left;
        const sy = clientY - bounds.top;
        const rect = computeVideoBoxRect(stage, media, wfState);
        const [nx, ny] = unmapPoint(sx, sy, rect);
        return {
            nx, ny, sx, sy,
            inFrame: nx >= -0.02 && nx <= 1.02 && ny >= -0.02 && ny <= 1.02,
            rect,
        };
    }

    function clientRectToNormBox(x1, y1, x2, y2, stage, video, wfState) {
        const p1 = clientPointToNorm(x1, y1, stage, video, wfState);
        const p2 = clientPointToNorm(x2, y2, stage, video, wfState);
        if (!p1 || !p2) return null;
        const cx1 = Math.max(0, Math.min(1, p1.nx));
        const cy1 = Math.max(0, Math.min(1, p1.ny));
        const cx2 = Math.max(0, Math.min(1, p2.nx));
        const cy2 = Math.max(0, Math.min(1, p2.ny));
        const x = Math.min(cx1, cx2);
        const y = Math.min(cy1, cy2);
        const w = Math.max(0.04, Math.min(1 - x, Math.abs(cx2 - cx1)));
        const h = Math.max(0.04, Math.min(1 - y, Math.abs(cy2 - cy1)));
        return [
            Math.round(x * 10000) / 10000,
            Math.round(y * 10000) / 10000,
            Math.round(w * 10000) / 10000,
            Math.round(h * 10000) / 10000,
        ];
    }

    function pointInPolygon(nx, ny, poly) {
        if (!Array.isArray(poly) || poly.length < 3) return false;
        let inside = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
            const xi = poly[i][0], yi = poly[i][1];
            const xj = poly[j][0], yj = poly[j][1];
            const intersect = ((yi > ny) !== (yj > ny)) && (nx < (xj - xi) * (ny - yi) / ((yj - yi) || 1e-9) + xi);
            if (intersect) inside = !inside;
        }
        return inside;
    }

    function pointInBox(nx, ny, nb, pad = 0.0) {
        if (!Array.isArray(nb) || nb.length < 4) return false;
        const [x, y, w, h] = nb;
        return nx >= (x - pad) && nx <= (x + w + pad) && ny >= (y - pad) && ny <= (y + h + pad);
    }

    function padNormBox(nb, padX = 0.02, padY = 0.02) {
        const x = Math.max(0, Number(nb[0] || 0) - padX);
        const y = Math.max(0, Number(nb[1] || 0) - padY);
        const x2 = Math.min(1, Number(nb[0] || 0) + Number(nb[2] || 0.1) + padX);
        const y2 = Math.min(1, Number(nb[1] || 0) + Number(nb[3] || 0.1) + padY);
        return [
            Math.round(x * 10000) / 10000,
            Math.round(y * 10000) / 10000,
            Math.round(Math.max(0.04, x2 - x) * 10000) / 10000,
            Math.round(Math.max(0.04, y2 - y) * 10000) / 10000,
        ];
    }

    function hitTestZoneHandle(sx, sy, zones, rect) {
        if (!Array.isArray(zones) || !zones.length || !rect) return null;
        for (let zi = zones.length - 1; zi >= 0; zi--) {
            const z = zones[zi];
            if (!z || !z.id) continue;
            const hasPoly = Array.isArray(z.polygon) && z.polygon.length >= 3;
            const nb = z.norm_bbox;
            if (!nb || nb.length < 4) continue;
            const [x1, y1] = mapPoint(nb[0], nb[1], rect);
            const [x2, y2] = mapPoint(nb[0] + nb[2], nb[1] + nb[3], rect);
            const bx = Math.min(x1, x2), by = Math.min(y1, y2);
            const bw = Math.max(12, Math.abs(x2 - x1)), bh = Math.max(12, Math.abs(y2 - y1));

            const delX = bx + bw - 8;
            const delY = by + 8;
            if (Math.hypot(sx - delX, sy - delY) <= 10) {
                return { kind: 'delete', zone: z };
            }

            if (hasPoly) {
                for (let vi = 0; vi < z.polygon.length; vi++) {
                    const [vx, vy] = mapPoint(z.polygon[vi][0], z.polygon[vi][1], rect);
                    if (Math.hypot(sx - vx, sy - vy) <= 9) {
                        return { kind: 'vertex', zone: z, vertexIndex: vi };
                    }
                }
                const [nx, ny] = unmapPoint(sx, sy, rect);
                if (pointInPolygon(nx, ny, z.polygon)) {
                    return { kind: 'move', zone: z };
                }
            } else {
                const corners = [
                    { name: 'nw', nx: nb[0], ny: nb[1] },
                    { name: 'ne', nx: nb[0] + nb[2], ny: nb[1] },
                    { name: 'sw', nx: nb[0], ny: nb[1] + nb[3] },
                    { name: 'se', nx: nb[0] + nb[2], ny: nb[1] + nb[3] },
                ];
                for (const c of corners) {
                    const [cx, cy] = mapPoint(c.nx, c.ny, rect);
                    if (Math.hypot(sx - cx, sy - cy) <= 9) {
                        return { kind: 'corner', zone: z, corner: c.name };
                    }
                }
                if (sx >= bx && sx <= bx + bw && sy >= by && sy <= by + bh) {
                    return { kind: 'move', zone: z };
                }
            }
        }
        return null;
    }

    function hitTestTargets(nx, ny, snapshot, opts) {
        const snap = snapshot || {};
        const zones = Array.isArray(snap.ignored_zones) ? snap.ignored_zones : [];
        for (const z of zones) {
            if (Array.isArray(z.polygon) && z.polygon.length >= 3) {
                if (pointInPolygon(nx, ny, z.polygon)) return { type: 'ignored_zone', item: z };
            } else if (pointInBox(nx, ny, z.norm_bbox, 0.015)) {
                return { type: 'ignored_zone', item: z };
            }
        }
        const faces = Array.isArray(snap.faces) ? snap.faces : [];
        for (const f of faces) {
            if (f.status !== 'recognized' && pointInBox(nx, ny, f.norm_bbox, 0.025)) {
                const st = String(f.status || 'unknown');
                return { type: 'reticle', kind: 'face', norm_bbox: padNormBox(f.norm_bbox), label: st === 'ghost' ? 'Ghost Face Zone' : 'False Face Zone' };
            }
        }
        if (opts && opts.showFilteredPhantoms) {
            for (const ph of (snap.phantom_faces || [])) {
                if (pointInBox(nx, ny, ph.norm_bbox, 0.025)) {
                    return { type: 'reticle', kind: 'phantom', norm_bbox: padNormBox(ph.norm_bbox), label: 'Phantom Face Zone' };
                }
            }
        }
        if (opts && opts.showObjectReticles) {
            for (const obj of (snap.objects || [])) {
                if (pointInBox(nx, ny, obj.norm_bbox, 0.02)) {
                    return { type: 'reticle', kind: 'object', norm_bbox: padNormBox(obj.norm_bbox, 0.015, 0.015), label: `False ${String(obj.label || 'Object').toUpperCase()} Zone` };
                }
            }
        }
        if (opts && opts.showMotionRegions) {
            for (const m of (snap.motion_regions || [])) {
                if (pointInBox(nx, ny, m.norm_bbox, 0.02)) {
                    return { type: 'reticle', kind: 'motion', norm_bbox: padNormBox(m.norm_bbox, 0.015, 0.015), label: 'False Motion Zone' };
                }
            }
        }
        for (const f of faces) {
            if (pointInBox(nx, ny, f.norm_bbox, 0.02)) {
                return { type: 'reticle', kind: 'face', norm_bbox: padNormBox(f.norm_bbox), label: 'Masked Face Zone' };
            }
        }
        return null;
    }

    window.webcamFeedHudGeometry = {
        mediaDims,
        getActiveMediaEl,
        computeVideoBoxRect,
        mapPoint,
        unmapPoint,
        clientPointToNorm,
        clientRectToNormBox,
        pointInPolygon,
        pointInBox,
        padNormBox,
        hitTestZoneHandle,
        hitTestTargets,
    };
})();
