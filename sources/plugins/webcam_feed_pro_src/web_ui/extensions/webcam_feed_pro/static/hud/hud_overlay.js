/* webcam_feed/static/hud/hud_overlay.js
 * Precision vector reticle, Smart Masking 2.0 (draggable/resizable polygons & privacy blur),
 * target trajectory trails, Laser Tripwire, and sci-fi Cockpit Telemetry overlay renderer.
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

    // Rolling trajectory trails & tripwire state
    const _trails = new Map();       // key -> [{ nx, ny, ts, color }]
    const _prevSides = new Map();    // key -> +1 | -1
    let _tripwireFlashUntil = 0;
    let _fpsCount = 0;
    let _fpsVal = 0;
    let _fpsLastTs = performance.now();

    function _resolvePalette(opts) {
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

    const G = () => window.webcamFeedHudGeometry;
    const _mediaDims = (el) => G().mediaDims(el);
    const _getActiveMediaEl = () => G().getActiveMediaEl();
    const _computeVideoBoxRect = (stage, video, wfState) => G().computeVideoBoxRect(stage, video, wfState);
    const _mapPoint = (nx, ny, rect) => G().mapPoint(nx, ny, rect);
    const clientPointToNorm = (...a) => G().clientPointToNorm(...a);
    const clientRectToNormBox = (...a) => G().clientRectToNormBox(...a);
    const hitTestZoneHandle = (...a) => G().hitTestZoneHandle(...a);
    const hitTestTargets = (...a) => G().hitTestTargets(...a);

    function _drawCornerBrackets(ctx, x, y, w, h, color, dashed = false) {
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

    function _drawTag(ctx, sw, bx, by, bh, color, tag, below = false) {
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

    function _updateTrail(key, nx, ny, color) {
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

    function _checkTripwire(key, label, nx, ny, line, onCross) {
        if (!Array.isArray(line) || line.length < 2) return;
        const [x1, y1] = line[0];
        const [x2, y2] = line[1];
        // Bounding corridor check around segment
        const minX = Math.min(x1, x2) - 0.06, maxX = Math.max(x1, x2) + 0.06;
        const minY = Math.min(y1, y2) - 0.06, maxY = Math.max(y1, y2) + 0.06;
        if (nx < minX || nx > maxX || ny < minY || ny > maxY) {
            _prevSides.delete(key);
            return;
        }
        const cross = (x2 - x1) * (ny - y1) - (y2 - y1) * (nx - x1);
        const side = cross >= 0 ? 1 : -1;
        const prev = _prevSides.get(key);
        _prevSides.set(key, side);
        if (prev !== undefined && prev !== side) {
            _tripwireFlashUntil = Date.now() + 1800;
            if (typeof onCross === 'function') {
                onCross({ target: label, direction: side > 0 ? 'crossed (+)' : 'crossed (-)' });
            }
        }
    }

    function renderOverlay(snapshot, opts) {
        const stage = document.getElementById('webcam-feed-stage');
        const canvas = document.getElementById('webcam-feed-hud-canvas');
        const video = _getActiveMediaEl();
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

        // Live render FPS counter
        _fpsCount++;
        const nowPerf = performance.now();
        if (nowPerf - _fpsLastTs >= 1000) {
            _fpsVal = Math.round((_fpsCount * 1000) / (nowPerf - _fpsLastTs));
            _fpsCount = 0;
            _fpsLastTs = nowPerf;
        }

        const pal = _resolvePalette(opts);

        // Subtle optical center crosshair + sci-fi corner ticks
        ctx.save();
        ctx.strokeStyle = pal.accent;
        ctx.globalAlpha = 0.28;
        ctx.lineWidth = 1;
        const cx = sw / 2, cy = sh / 2;
        ctx.beginPath();
        ctx.moveTo(cx - 10, cy); ctx.lineTo(cx - 3, cy);
        ctx.moveTo(cx + 3, cy); ctx.lineTo(cx + 10, cy);
        ctx.moveTo(cx, cy - 10); ctx.lineTo(cx, cy - 3);
        ctx.moveTo(cx, cy + 3); ctx.lineTo(cx, cy + 10);
        // Outer framing corner ticks
        const m = 8, arm = 12;
        ctx.moveTo(m, m + arm); ctx.lineTo(m, m); ctx.lineTo(m + arm, m);
        ctx.moveTo(sw - m - arm, m); ctx.lineTo(sw - m, m); ctx.lineTo(sw - m, m + arm);
        ctx.moveTo(m, sh - m - arm); ctx.lineTo(m, sh - m); ctx.lineTo(m + arm, sh - m);
        ctx.moveTo(sw - m - arm, sh - m); ctx.lineTo(sw - m, sh - m); ctx.lineTo(sw - m, sh - m - arm);
        ctx.stroke();
        ctx.restore();

        // Sync pulse classes on stage
        const phase = (snapshot && snapshot.pipeline_phase) || 'standby';
        const showSync = !(opts && opts.showVlmSync === false);
        const faceStatus = (snapshot && snapshot.face_status) || 'absent';
        stage.classList.toggle('wf-sync-inspecting', showSync && phase === 'vlm_inspecting');
        stage.classList.toggle('wf-sync-detected', showSync && phase === 'detected');
        stage.classList.toggle('wf-sync-alert', showSync && faceStatus === 'unknown');

        const showReticles = !(opts && opts.showReticles === false);
        const showPhantoms = Boolean(opts && opts.showFilteredPhantoms);
        const showMotionRegions = Boolean(opts && opts.showMotionRegions);
        const showObjects = Boolean(opts && opts.showObjectReticles);
        const showPersonBody = !(opts && opts.showPersonBody === false);
        const showTrails = !(opts && opts.showTrails === false);
        const showTelemetry = !(opts && opts.showTelemetry === false);

        const faces = (snapshot && Array.isArray(snapshot.faces)) ? snapshot.faces : [];
        const phantoms = (snapshot && Array.isArray(snapshot.phantom_faces)) ? snapshot.phantom_faces : [];
        const motionRegions = (snapshot && Array.isArray(snapshot.motion_regions)) ? snapshot.motion_regions : [];
        const objects = (snapshot && Array.isArray(snapshot.objects)) ? snapshot.objects : [];
        const ignoredZones = (snapshot && Array.isArray(snapshot.ignored_zones)) ? snapshot.ignored_zones : [];
        const maskStats = (snapshot && snapshot.mask_stats && typeof snapshot.mask_stats === 'object') ? snapshot.mask_stats : {};
        const activeMaskSet = new Set(Array.isArray(maskStats.active_zone_ids) ? maskStats.active_zone_ids : []);
        const blockedByZone = (maskStats.blocked_by_zone && typeof maskStats.blocked_by_zone === 'object') ? maskStats.blocked_by_zone : {};
        const draftIgnoreBox = (opts && Array.isArray(opts.draftIgnoreBox)) ? opts.draftIgnoreBox : null;
        const tripwireLine = (opts && Array.isArray(opts.tripwireLine)) ? opts.tripwireLine : null;
        const draftTripwire = (opts && Array.isArray(opts.draftTripwire)) ? opts.draftTripwire : null;
        const hoveredZoneId = (opts && opts.hoveredZoneId) || null;
        const dims = _mediaDims(video);

        if (dims.w) {
            const rect = _computeVideoBoxRect(stage, video, opts && opts.wfState);

            function _normToBox(nb) {
                if (!nb || nb.length < 4) return null;
                const [x1, y1] = _mapPoint(nb[0], nb[1], rect);
                const [x2, y2] = _mapPoint(nb[0] + nb[2], nb[1] + nb[3], rect);
                return [
                    Math.min(x1, x2),
                    Math.min(y1, y2),
                    Math.max(12, Math.abs(x2 - x1)),
                    Math.max(12, Math.abs(y2 - y1)),
                ];
            }

            // 0. Masked Zones (Rectangles & Auto-Contour Polygons + optional Privacy Blur + Interactive Handles)
            ignoredZones.forEach((z) => {
                const box = _normToBox(z.norm_bbox);
                if (!box) return;
                const [bx, by, bw, bh] = box;
                const hasPoly = Array.isArray(z.polygon) && z.polygon.length >= 3;
                const isHovered = hoveredZoneId && hoveredZoneId === z.id;
                const isBlur = Boolean(z.privacy_blur);

                ctx.save();
                if (hasPoly) {
                    const pts = z.polygon.map((p) => _mapPoint(p[0], p[1], rect));
                    ctx.beginPath();
                    pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
                    ctx.closePath();

                    if (isBlur) {
                        ctx.fillStyle = 'rgba(6, 9, 16, 0.94)';
                        ctx.fill();
                    } else {
                        ctx.fillStyle = isHovered ? 'rgba(239, 68, 68, 0.24)' : 'rgba(239, 68, 68, 0.14)';
                        ctx.fill();
                    }
                    ctx.strokeStyle = isHovered ? '#fca5a5' : 'rgba(248, 113, 113, 0.85)';
                    ctx.lineWidth = isHovered ? 2 : 1.5;
                    ctx.setLineDash([5, 3]);
                    ctx.stroke();

                    // Vertex handles (always subtly visible, brighter on hover)
                    ctx.setLineDash([]);
                    pts.forEach(([px, py]) => {
                        ctx.fillStyle = isHovered ? '#ffffff' : 'rgba(252, 165, 165, 0.85)';
                        ctx.strokeStyle = '#ef4444';
                        ctx.lineWidth = 1.2;
                        ctx.beginPath();
                        ctx.arc(px, py, isHovered ? 4.5 : 3, 0, Math.PI * 2);
                        ctx.fill();
                        ctx.stroke();
                    });
                } else {
                    if (isBlur) {
                        ctx.fillStyle = 'rgba(6, 9, 16, 0.94)';
                        ctx.fillRect(bx, by, bw, bh);
                    } else {
                        ctx.fillStyle = isHovered ? 'rgba(239, 68, 68, 0.24)' : 'rgba(239, 68, 68, 0.14)';
                        ctx.fillRect(bx, by, bw, bh);
                    }
                    ctx.strokeStyle = isHovered ? '#fca5a5' : 'rgba(248, 113, 113, 0.78)';
                    ctx.lineWidth = isHovered ? 2 : 1.5;
                    ctx.setLineDash([5, 4]);
                    ctx.strokeRect(bx, by, bw, bh);

                    // Diagonal X hatching when translucent
                    if (!isBlur) {
                        ctx.strokeStyle = 'rgba(248, 113, 113, 0.28)';
                        ctx.lineWidth = 1;
                        ctx.beginPath();
                        ctx.moveTo(bx, by); ctx.lineTo(bx + bw, by + bh);
                        ctx.moveTo(bx + bw, by); ctx.lineTo(bx, by + bh);
                        ctx.stroke();
                    }

                    // 4 Corner resize handles
                    ctx.setLineDash([]);
                    const r = isHovered ? 4.5 : 3;
                    [[bx, by], [bx + bw, by], [bx, by + bh], [bx + bw, by + bh]].forEach(([hx, hy]) => {
                        ctx.fillStyle = isHovered ? '#ffffff' : 'rgba(252, 165, 165, 0.85)';
                        ctx.strokeStyle = '#ef4444';
                        ctx.lineWidth = 1.2;
                        ctx.fillRect(hx - r, hy - r, r * 2, r * 2);
                        ctx.strokeRect(hx - r, hy - r, r * 2, r * 2);
                    });
                }

                // Small 'x' delete badge at top-right of bbox
                const delX = bx + bw - 8;
                const delY = by + 8;
                ctx.setLineDash([]);
                ctx.fillStyle = isHovered ? '#ef4444' : 'rgba(15, 20, 32, 0.82)';
                ctx.strokeStyle = '#fca5a5';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.arc(delX, delY, 7, 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke();
                ctx.fillStyle = '#fff';
                ctx.font = '700 10px sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText('×', delX, delY + 0.5);
                ctx.restore();

                const zLabel = String(z.label || 'MASKED').toUpperCase();
                const isShieldActive = activeMaskSet.has(z.id);
                const blkCnt = Number(blockedByZone[z.id] || 0);
                const blurTag = isBlur ? ' · BLUR' : '';
                const blkTag = blkCnt > 0 ? ` · BLK:${blkCnt}` : '';
                const statePrefix = isShieldActive ? '🛡️ ACTIVE' : 'MASKED';
                const tagColor = isShieldActive ? '#34d399' : pal.ignored;
                _drawTag(ctx, sw, bx, by, bh, tagColor, `${statePrefix} · ${zLabel}${blurTag}${blkTag}`);
            });

            // 0b. Active Ctrl+Drag draft mask preview
            if (draftIgnoreBox) {
                const box = _normToBox(draftIgnoreBox);
                if (box) {
                    const [bx, by, bw, bh] = box;
                    ctx.save();
                    ctx.fillStyle = 'rgba(248, 113, 113, 0.24)';
                    ctx.fillRect(bx, by, bw, bh);
                    ctx.strokeStyle = '#fca5a5';
                    ctx.lineWidth = 2;
                    ctx.setLineDash([4, 3]);
                    ctx.strokeRect(bx, by, bw, bh);
                    ctx.restore();
                    _drawTag(ctx, sw, bx, by, bh, '#fca5a5', 'RELEASE TO MASK ZONE');
                }
            }

            // 0c. Laser Tripwire (server-persisted or draft)
            const activeLine = draftTripwire || tripwireLine;
            if (activeLine && activeLine.length >= 2) {
                const [lx1, ly1] = _mapPoint(activeLine[0][0], activeLine[0][1], rect);
                const [lx2, ly2] = _mapPoint(activeLine[1][0], activeLine[1][1], rect);
                const srvBreachTs = Number((snapshot && snapshot.tripwire_breach && snapshot.tripwire_breach.ts) || 0) * 1000;
                const flashing = (Date.now() < _tripwireFlashUntil) || (srvBreachTs > 0 && (Date.now() - srvBreachTs) < 2200);
                const twSt = (opts && opts.tripwireStatus) || (snapshot && snapshot.tripwire_status) || null;
                const isLive24 = Boolean(twSt && twSt.server_active);
                const isPaused = Boolean(!draftTripwire && twSt && !twSt.server_active);
                const lineCol = flashing ? '#ff2a2a' : (draftTripwire ? '#fde047' : (isPaused ? '#fbbf24' : pal.tripwire));
                ctx.save();
                ctx.strokeStyle = lineCol;
                ctx.lineWidth = flashing ? 3.5 : 2;
                ctx.shadowColor = lineCol;
                ctx.shadowBlur = flashing ? 16 : 8;
                ctx.setLineDash(draftTripwire ? [6, 4] : (isPaused ? [4, 5] : [10, 4]));
                ctx.beginPath();
                ctx.moveTo(lx1, ly1);
                ctx.lineTo(lx2, ly2);
                ctx.stroke();
                ctx.setLineDash([]);
                [[lx1, ly1], [lx2, ly2]].forEach(([px, py]) => {
                    ctx.fillStyle = lineCol;
                    ctx.beginPath();
                    ctx.arc(px, py, 4.5, 0, Math.PI * 2);
                    ctx.fill();
                });
                ctx.restore();
                const pausedLbl = (() => {
                    const r = (twSt && twSt.reason) || '';
                    if (r === 'shutter_closed') return '○ TRIPWIRE PAUSED (SHUTTER)';
                    if (r === 'incognito') return '○ TRIPWIRE PAUSED (INCOGNITO)';
                    if (r === 'vision_disabled') return '○ TRIPWIRE PAUSED (VISION OFF)';
                    return '○ TRIPWIRE (NO DETECTOR)';
                })();
                const tagTxt = flashing
                    ? '⚠ TRIPWIRE BREACH'
                    : (draftTripwire ? 'RELEASE TO SET TRIPWIRE' : (isLive24 ? '● TRIPWIRE 24/7' : (isPaused ? pausedLbl : 'TRIPWIRE')));
                _drawTag(ctx, sw, Math.min(lx1, lx2), Math.min(ly1, ly2), 14, lineCol, tagTxt);
            }

            // 1. CPU Motion Regions
            if (showMotionRegions) {
                motionRegions.forEach((m) => {
                    const box = _normToBox(m.norm_bbox);
                    if (!box) return;
                    const [bx, by, bw, bh] = box;
                    _drawCornerBrackets(ctx, bx, by, bw, bh, pal.motion, true);
                    _drawTag(ctx, sw, bx, by, bh, pal.motion, `MOTION · ${Number(m.area_pct || 0).toFixed(0)}%`);
                });
            }

            // 2. Filtered Ghost / Phantom Debug Reticles
            if (showPhantoms) {
                phantoms.forEach((ph) => {
                    const box = _normToBox(ph.norm_bbox);
                    if (!box) return;
                    const [bx, by, bw, bh] = box;
                    _drawCornerBrackets(ctx, bx, by, bw, bh, pal.phantom, true);
                    const rsn = ph.reason === 'ignored_zone' ? 'MASKED' : (ph.reason === 'geometry_guard' ? 'GEOM' : 'BG');
                    _drawTag(ctx, sw, bx, by, bh, pal.phantom, `PHANTOM (${rsn}) · ${Number(ph.det_score || 0).toFixed(2)}`, true);
                });
            }

            // 3. Local Multi-Object Tracking (YOLOv8n ONNX) + Trails + Tripwire check
            if (showObjects) {
                objects.forEach((obj, idx) => {
                    const lbl = String(obj.label || 'object').toUpperCase();
                    if (!showPersonBody && lbl === 'PERSON') return;
                    const box = _normToBox(obj.norm_bbox);
                    if (!box) return;
                    const [bx, by, bw, bh] = box;
                    const col = (lbl === 'PERSON') ? pal.recognized : pal.object;
                    _drawCornerBrackets(ctx, bx, by, bw, bh, col, false);
                    _drawTag(ctx, sw, bx, by, bh, col, `${lbl} · ${Number(obj.confidence || 0).toFixed(2)}`);

                    const cnx = Number(obj.norm_bbox[0]) + Number(obj.norm_bbox[2]) * 0.5;
                    const cny = Number(obj.norm_bbox[1]) + Number(obj.norm_bbox[3]) * 0.5;
                    const tKey = `obj_${lbl}_${idx}`;
                    if (showTrails) _updateTrail(tKey, cnx, cny, col);
                    if (tripwireLine && !draftTripwire) _checkTripwire(tKey, lbl, cnx, cny, tripwireLine, opts && opts.onTripwireCrossed);
                });
            }

            // 4. Primary & Secondary Face Identity Reticles + Trails + Tripwire check
            if (showReticles) {
                faces.forEach((f, idx) => {
                    const box = _normToBox(f.norm_bbox);
                    if (!box) return;
                    const [bx, by, bw, bh] = box;
                    const st = String(f.status || 'unknown');
                    const color = pal[st] || pal.accent;
                    _drawCornerBrackets(ctx, bx, by, bw, bh, color, st === 'ghost');

                    const name = st === 'ghost'
                        ? 'STATIC GHOST'
                        : (st === 'inconclusive' ? 'VERIFYING...' : String(f.label || 'UNKNOWN').toUpperCase());
                    const sim = Number(f.confidence || 0).toFixed(2);
                    const tag = st === 'recognized' ? `${name} · ${sim}` : `${name} (${Number(f.det_score || 0).toFixed(2)})`;
                    _drawTag(ctx, sw, bx, by, bh, color, tag);

                    if (st !== 'ghost') {
                        const cnx = Number(f.norm_bbox[0]) + Number(f.norm_bbox[2]) * 0.5;
                        const cny = Number(f.norm_bbox[1]) + Number(f.norm_bbox[3]) * 0.5;
                        const tKey = `face_${name}_${idx}`;
                        if (showTrails) _updateTrail(tKey, cnx, cny, color);
                        if (tripwireLine && !draftTripwire) _checkTripwire(tKey, name, cnx, cny, tripwireLine, opts && opts.onTripwireCrossed);
                    }
                });
            }

            // 5. Render Fading Target Trajectory Trails
            if (showTrails && _trails.size) {
                const now = Date.now();
                for (const [k, pts] of _trails.entries()) {
                    const fresh = pts.filter((p) => (now - p.ts) < 3200);
                    if (!fresh.length) { _trails.delete(k); continue; }
                    _trails.set(k, fresh);
                    if (fresh.length < 2) continue;
                    ctx.save();
                    for (let i = 1; i < fresh.length; i++) {
                        const a = _mapPoint(fresh[i - 1].nx, fresh[i - 1].ny, rect);
                        const b = _mapPoint(fresh[i].nx, fresh[i].ny, rect);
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
        }

        // 6. Sci-Fi Cockpit Optical Telemetry Overlay (bottom-left & top-right minimal monospace strip)
        if (showTelemetry) {
            const opticLbl = String((opts && opts.opticalMode) || 'normal').replace('_', ' ').toUpperCase();
            const motionPct = Math.min(100, Math.round(Number((snapshot && snapshot.motion_score) || 0) * 100));
            const targetCnt = faces.length + (showObjects ? objects.length : 0);
            const resStr = dims.w ? `${dims.w}×${dims.h}` : 'STANDBY';
            const modeStr = (opts && opts.interactionTool === 'auto_mask')
                ? 'AUTO-MASK ACTIVE'
                : ((opts && opts.interactionTool === 'tripwire') ? 'DRAW TRIPWIRE' : `OPTIC:${opticLbl}`);

            ctx.save();
            ctx.font = '700 9.5px "JetBrains Mono", monospace';
            const leftTxt = `${resStr} · ${modeStr}`;
            const mskPart = activeMaskSet.size > 0 ? ` · 🛡️MSK:${activeMaskSet.size}` : (ignoredZones.length > 0 ? ` · MSK:${ignoredZones.length}` : '');
            const rightTxt = `TGT:${targetCnt}${mskPart} · MOT:${motionPct}% · ${_fpsVal}Hz`;

            const lw = ctx.measureText(leftTxt).width + 10;
            const rw = ctx.measureText(rightTxt).width + 10;
            ctx.fillStyle = 'rgba(6, 10, 18, 0.72)';
            ctx.fillRect(10, sh - 24, lw, 15);
            ctx.fillRect(sw - rw - 10, sh - 24, rw, 15);
            ctx.strokeStyle = pal.accent;
            ctx.globalAlpha = 0.55;
            ctx.lineWidth = 1;
            ctx.strokeRect(10, sh - 24, lw, 15);
            ctx.strokeRect(sw - rw - 10, sh - 24, rw, 15);

            ctx.globalAlpha = 0.95;
            ctx.fillStyle = pal.accent;
            ctx.fillText(leftTxt, 15, sh - 13.5);
            ctx.fillText(rightTxt, sw - rw - 5, sh - 13.5);
            ctx.restore();
        }
    }

    window.webcamFeedHudOverlay = {
        render: renderOverlay,
        clientPointToNorm,
        clientRectToNormBox,
        hitTestTargets,
        hitTestZoneHandle,
        computeVideoBoxRect: _computeVideoBoxRect,
    };
})();
