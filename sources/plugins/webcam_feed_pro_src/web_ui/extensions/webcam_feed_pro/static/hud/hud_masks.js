/* webcam_feed/static/hud/hud_masks.js
 * Smart Masking 2.0 & interactive stage pointer handlers:
 * - Ignored Zone CRUD (add / update / remove)
 * - OpenCV Auto-Contour detection (Middle-Click / Alt+Click / Auto-Mask tool)
 * - Drag-to-move, corner/vertex resize, delete 'x', Ctrl+Drag manual box, Shift+Drag Laser Tripwire
 */
(function () {
    'use strict';

    window.WebcamFeedHudMasksMixin = {
        async addIgnoredZone(payload) {
            try {
                const body = { ...(payload || {}) };
                if (body.privacy_blur === undefined) {
                    body.privacy_blur = localStorage.getItem(this._LS_KEYS.MASK_BLUR) === 'true';
                }
                const res = await fetch('/api/ext/vision_core/ignored-zones/add', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body),
                });
                const data = await res.json();
                if (!res.ok || !data.ok) {
                    if (typeof window.showToast === 'function') {
                        window.showToast(data.error || 'Could not add masked zone', 3200, 'error');
                    }
                    return;
                }
                this._lastSnapshot = this._lastSnapshot || { ok: true };
                this._lastSnapshot.ignored_zones = data.ignored_zones || [];
                if (window.webcamFeedSfx) window.webcamFeedSfx.play('mask_add');
                this.renderFrame();
                window.dispatchEvent(new CustomEvent('hecos:ignored-zones-updated', {
                    detail: { ignored_zones: data.ignored_zones || [] },
                }));
                this.fetchSnapshot();
                if (typeof window.showToast === 'function') {
                    const lbl = (data.zone && data.zone.label) || 'False Positive Zone';
                    window.showToast(`Masked "${lbl}" — drag to move/resize, click × to unmask.`, 3600, 'info');
                }
            } catch (err) {
                if (typeof window.showToast === 'function') {
                    window.showToast('Failed to add masked zone: ' + err.message, 3200, 'error');
                }
            }
        },

        async updateIgnoredZone(zoneId, patch) {
            try {
                const res = await fetch(`/api/ext/vision_core/ignored-zones/${encodeURIComponent(zoneId)}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(patch || {}),
                });
                const data = await res.json();
                if (!res.ok || !data.ok) return;
                this._lastSnapshot = this._lastSnapshot || { ok: true };
                this._lastSnapshot.ignored_zones = data.ignored_zones || [];
                if (window.webcamFeedSfx) window.webcamFeedSfx.play('click');
                this.renderFrame();
                window.dispatchEvent(new CustomEvent('hecos:ignored-zones-updated', {
                    detail: { ignored_zones: data.ignored_zones || [] },
                }));
            } catch (_) {}
        },

        async autoDetectMaskAtPoint(nx, ny, targetEl) {
            try {
                const vw = targetEl.videoWidth || targetEl.naturalWidth || 0;
                const vh = targetEl.videoHeight || targetEl.naturalHeight || 0;
                if (!vw || !vh) return;
                const scale = Math.min(1, 640 / vw);
                const cvs = document.createElement('canvas');
                cvs.width = Math.max(16, Math.round(vw * scale));
                cvs.height = Math.max(16, Math.round(vh * scale));
                const ctx = cvs.getContext('2d');
                ctx.drawImage(targetEl, 0, 0, cvs.width, cvs.height);
                const image_b64 = cvs.toDataURL('image/jpeg', 0.82);

                const res = await fetch('/api/ext/vision_core/ignored-zones/auto-detect', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ nx, ny, image_b64 }),
                });
                const data = await res.json();
                if (!res.ok || !data.ok || !Array.isArray(data.norm_bbox)) {
                    if (typeof window.showToast === 'function') {
                        window.showToast((data && data.error) || 'Auto-contour detection failed', 2600, 'error');
                    }
                    return;
                }
                const camId = (this._wfHost && this._wfHost._getActiveCameraId) ? this._wfHost._getActiveCameraId() : '';
                const lbl = data.method === 'edge_contour' ? 'Auto Contour' : 'Auto Surface';
                await this.addIgnoredZone({
                    norm_bbox: data.norm_bbox,
                    polygon: Array.isArray(data.polygon) ? data.polygon : [],
                    label: lbl,
                    camera_id: camId,
                });
            } catch (err) {
                if (typeof window.showToast === 'function') {
                    window.showToast('Auto-contour error: ' + err.message, 2800, 'error');
                }
            }
        },

        async removeIgnoredZone(zoneId, label) {
            try {
                const res = await fetch(`/api/ext/vision_core/ignored-zones/${encodeURIComponent(zoneId)}`, {
                    method: 'DELETE',
                });
                const data = await res.json();
                if (!res.ok || !data.ok) return;
                this._lastSnapshot = this._lastSnapshot || { ok: true };
                this._lastSnapshot.ignored_zones = data.ignored_zones || [];
                if (window.webcamFeedSfx) window.webcamFeedSfx.play('mask_remove');
                this.renderFrame();
                window.dispatchEvent(new CustomEvent('hecos:ignored-zones-updated', {
                    detail: { ignored_zones: data.ignored_zones || [] },
                }));
                this.fetchSnapshot();
                if (typeof window.showToast === 'function') {
                    window.showToast(`Unmasked "${label || 'Zone'}" — detection resumed in this area.`, 2600, 'info');
                }
            } catch (_) {}
        },

        _bindStageMaskEvents() {
            if (this._maskEventsBound) return;
            const stage = document.getElementById('webcam-feed-stage');
            const getVisualTarget = () => (this._wfHost && typeof this._wfHost._getActiveVisualEl === 'function')
                ? this._wfHost._getActiveVisualEl()
                : document.getElementById('webcam-feed-video');
            const mediaReady = (el) => Boolean(el && ((el.videoWidth || 0) > 0 || (el.naturalWidth || 0) > 0));
            if (!stage) return;
            this._maskEventsBound = true;

            stage.addEventListener('auxclick', (ev) => {
                if (ev.button === 1) { ev.preventDefault(); ev.stopPropagation(); }
            }, true);

            const _bboxFromPoly = (poly) => {
                const xs = poly.map((p) => p[0]);
                const ys = poly.map((p) => p[1]);
                const x1 = Math.min(...xs), x2 = Math.max(...xs);
                const y1 = Math.min(...ys), y2 = Math.max(...ys);
                return [
                    Math.round(x1 * 10000) / 10000,
                    Math.round(y1 * 10000) / 10000,
                    Math.round(Math.max(0.02, x2 - x1) * 10000) / 10000,
                    Math.round(Math.max(0.02, y2 - y1) * 10000) / 10000,
                ];
            };

            stage.addEventListener('pointerdown', (ev) => {
                if (this._wfHost && this._wfHost._viewMode === 'playback') return;
                const targetEl = getVisualTarget();
                const overlay = window.webcamFeedHudOverlay;
                if (!mediaReady(targetEl) || !overlay) return;

                const wfState = this.getOptions().wfState;
                const pt = overlay.clientPointToNorm(ev.clientX, ev.clientY, stage, targetEl, wfState);
                if (!pt || !pt.inFrame) return;

                // 1. Middle-Click OR Alt+Left-Click OR Auto-Mask tool -> Smart OpenCV Auto-Contour
                if (ev.button === 1 || (ev.button === 0 && (ev.altKey || this._interactionTool === 'auto_mask'))) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    const zones = (this._lastSnapshot && this._lastSnapshot.ignored_zones) || [];
                    const hHit = overlay.hitTestZoneHandle(pt.sx, pt.sy, zones, pt.rect);
                    if (hHit && hHit.kind === 'delete') {
                        this.removeIgnoredZone(hHit.zone.id, hHit.zone.label);
                        return;
                    }
                    this.autoDetectMaskAtPoint(pt.nx, pt.ny, targetEl);
                    if (this._interactionTool === 'auto_mask') {
                        this._interactionTool = 'normal';
                        stage.classList.remove('is-masking');
                        this.renderFrame();
                    }
                    return;
                }

                if (ev.button !== 0) return;

                // 2. Tripwire draw mode (or Shift+Drag)
                if (this._interactionTool === 'tripwire' || ev.shiftKey) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    this._tripwireDrag = {
                        pointerId: ev.pointerId,
                        startNorm: [Math.max(0, Math.min(1, pt.nx)), Math.max(0, Math.min(1, pt.ny))],
                        curNorm: [Math.max(0, Math.min(1, pt.nx)), Math.max(0, Math.min(1, pt.ny))],
                    };
                    try { stage.setPointerCapture(ev.pointerId); } catch (_) {}
                    return;
                }

                // 3. Existing masked zone interactive handles (Delete 'x', Move, Corner Resize, Polygon Vertex)
                const zones = (this._lastSnapshot && this._lastSnapshot.ignored_zones) || [];
                const handle = this.getOptions().hudEnabled ? overlay.hitTestZoneHandle(pt.sx, pt.sy, zones, pt.rect) : null;
                if (handle) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    if (handle.kind === 'delete') {
                        this.removeIgnoredZone(handle.zone.id, handle.zone.label);
                        return;
                    }
                    this._zoneEditDrag = {
                        pointerId: ev.pointerId,
                        kind: handle.kind,
                        zone: handle.zone,
                        corner: handle.corner || null,
                        vertexIndex: handle.vertexIndex,
                        startNx: pt.nx,
                        startNy: pt.ny,
                        origBbox: Array.isArray(handle.zone.norm_bbox) ? handle.zone.norm_bbox.slice() : [0, 0, 0.1, 0.1],
                        origPoly: Array.isArray(handle.zone.polygon) ? handle.zone.polygon.map((p) => p.slice()) : [],
                        moved: false,
                        hadCtrl: Boolean(ev.ctrlKey),
                    };
                    try { stage.setPointerCapture(ev.pointerId); } catch (_) {}
                    return;
                }

                // 4. Ctrl+Left-Click/Drag -> draw manual rectangular mask
                if (!ev.ctrlKey) return;
                ev.preventDefault();
                ev.stopPropagation();
                this._maskDrag = {
                    pointerId: ev.pointerId,
                    startX: ev.clientX,
                    startY: ev.clientY,
                    curX: ev.clientX,
                    curY: ev.clientY,
                };
                stage.classList.add('is-masking');
                try { stage.setPointerCapture(ev.pointerId); } catch (_) {}
            }, true);

            stage.addEventListener('pointermove', (ev) => {
                const targetEl = getVisualTarget();
                const overlay = window.webcamFeedHudOverlay;
                if (!overlay || !mediaReady(targetEl)) return;
                const wfState = this.getOptions().wfState;

                if (this._tripwireDrag) {
                    const pt = overlay.clientPointToNorm(ev.clientX, ev.clientY, stage, targetEl, wfState);
                    if (pt) {
                        this._tripwireDrag.curNorm = [Math.max(0, Math.min(1, pt.nx)), Math.max(0, Math.min(1, pt.ny))];
                        this.renderFrame(null, [this._tripwireDrag.startNorm, this._tripwireDrag.curNorm]);
                    }
                    return;
                }

                if (this._zoneEditDrag) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    const ed = this._zoneEditDrag;
                    const pt = overlay.clientPointToNorm(ev.clientX, ev.clientY, stage, targetEl, wfState);
                    if (!pt) return;
                    const dnx = pt.nx - ed.startNx;
                    const dny = pt.ny - ed.startNy;
                    if (Math.hypot(dnx, dny) > 0.005) ed.moved = true;

                    if (ed.kind === 'move') {
                        if (ed.origPoly.length >= 3) {
                            const xs = ed.origPoly.map((p) => p[0]);
                            const ys = ed.origPoly.map((p) => p[1]);
                            const clampedDx = Math.max(-Math.min(...xs), Math.min(1 - Math.max(...xs), dnx));
                            const clampedDy = Math.max(-Math.min(...ys), Math.min(1 - Math.max(...ys), dny));
                            ed.zone.polygon = ed.origPoly.map(([x, y]) => [
                                Math.round((x + clampedDx) * 10000) / 10000,
                                Math.round((y + clampedDy) * 10000) / 10000,
                            ]);
                            ed.zone.norm_bbox = _bboxFromPoly(ed.zone.polygon);
                        } else {
                            const [ox, oy, ow, oh] = ed.origBbox;
                            const nx = Math.max(0, Math.min(1 - ow, ox + dnx));
                            const ny = Math.max(0, Math.min(1 - oh, oy + dny));
                            ed.zone.norm_bbox = [Math.round(nx * 10000) / 10000, Math.round(ny * 10000) / 10000, ow, oh];
                        }
                    } else if (ed.kind === 'vertex' && ed.origPoly.length >= 3) {
                        const vi = ed.vertexIndex;
                        ed.zone.polygon = ed.origPoly.map((p, i) => (
                            i === vi
                                ? [Math.round(Math.max(0, Math.min(1, pt.nx)) * 10000) / 10000, Math.round(Math.max(0, Math.min(1, pt.ny)) * 10000) / 10000]
                                : p.slice()
                        ));
                        ed.zone.norm_bbox = _bboxFromPoly(ed.zone.polygon);
                    } else if (ed.kind === 'corner') {
                        let x1 = ed.origBbox[0], y1 = ed.origBbox[1];
                        let x2 = x1 + ed.origBbox[2], y2 = y1 + ed.origBbox[3];
                        const cx = Math.max(0, Math.min(1, pt.nx));
                        const cy = Math.max(0, Math.min(1, pt.ny));
                        if (ed.corner.includes('w')) x1 = Math.min(x2 - 0.04, cx);
                        if (ed.corner.includes('e')) x2 = Math.max(x1 + 0.04, cx);
                        if (ed.corner.includes('n')) y1 = Math.min(y2 - 0.04, cy);
                        if (ed.corner.includes('s')) y2 = Math.max(y1 + 0.04, cy);
                        ed.zone.norm_bbox = [
                            Math.round(x1 * 10000) / 10000,
                            Math.round(y1 * 10000) / 10000,
                            Math.round((x2 - x1) * 10000) / 10000,
                            Math.round((y2 - y1) * 10000) / 10000,
                        ];
                    }
                    this.renderFrame();
                    return;
                }

                if (this._maskDrag) {
                    this._maskDrag.curX = ev.clientX;
                    this._maskDrag.curY = ev.clientY;
                    const dist = Math.hypot(ev.clientX - this._maskDrag.startX, ev.clientY - this._maskDrag.startY);
                    if (dist >= 12) {
                        const draft = overlay.clientRectToNormBox(
                            this._maskDrag.startX, this._maskDrag.startY,
                            ev.clientX, ev.clientY,
                            stage, targetEl, wfState
                        );
                        this.renderFrame(draft);
                    }
                    return;
                }

                if (this.getOptions().hudEnabled) {
                    const zones = (this._lastSnapshot && this._lastSnapshot.ignored_zones) || [];
                    if (zones.length) {
                        const pt = overlay.clientPointToNorm(ev.clientX, ev.clientY, stage, targetEl, wfState);
                        const h = pt ? overlay.hitTestZoneHandle(pt.sx, pt.sy, zones, pt.rect) : null;
                        const nextHover = h ? h.zone.id : null;
                        if (nextHover !== this._hoveredZoneId) {
                            this._hoveredZoneId = nextHover;
                            this.renderFrame();
                        }
                        if (h) {
                            stage.style.cursor = h.kind === 'delete' ? 'pointer' : (h.kind === 'move' ? 'move' : 'nwse-resize');
                        } else if (this._interactionTool === 'normal') {
                            stage.style.cursor = '';
                        }
                    }
                }
            }, true);

            const cancelAllDrags = () => {
                if (this._maskDrag) {
                    try { stage.releasePointerCapture(this._maskDrag.pointerId); } catch (_) {}
                    this._maskDrag = null;
                    stage.classList.remove('is-masking');
                }
                if (this._zoneEditDrag) {
                    try { stage.releasePointerCapture(this._zoneEditDrag.pointerId); } catch (_) {}
                    this._zoneEditDrag = null;
                }
                if (this._tripwireDrag) {
                    try { stage.releasePointerCapture(this._tripwireDrag.pointerId); } catch (_) {}
                    this._tripwireDrag = null;
                }
                this.renderFrame(null, null);
            };

            stage.addEventListener('pointerup', (ev) => {
                if (this._tripwireDrag) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    const td = this._tripwireDrag;
                    try { stage.releasePointerCapture(td.pointerId); } catch (_) {}
                    this._tripwireDrag = null;
                    this._interactionTool = 'normal';
                    stage.classList.remove('is-masking');
                    const dist = Math.hypot(td.curNorm[0] - td.startNorm[0], td.curNorm[1] - td.startNorm[1]);
                    if (dist >= 0.06) {
                        this.setTripwireLine([td.startNorm, td.curNorm]);
                        if (window.webcamFeedSfx) window.webcamFeedSfx.play('mask_add');
                        if (typeof window.showToast === 'function') {
                            window.showToast('Saving Laser Tripwire to server...', 1800, 'info');
                        }
                    } else {
                        this.renderFrame(null, null);
                    }
                    return;
                }

                if (this._zoneEditDrag) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    const ed = this._zoneEditDrag;
                    try { stage.releasePointerCapture(ed.pointerId); } catch (_) {}
                    this._zoneEditDrag = null;
                    if (ed.moved) {
                        const patch = { norm_bbox: ed.zone.norm_bbox };
                        if (Array.isArray(ed.zone.polygon) && ed.zone.polygon.length >= 3) {
                            patch.polygon = ed.zone.polygon;
                        }
                        this.updateIgnoredZone(ed.zone.id, patch);
                    } else if (ed.hadCtrl) {
                        this.removeIgnoredZone(ed.zone.id, ed.zone.label);
                    }
                    return;
                }

                if (!this._maskDrag) return;
                ev.preventDefault();
                ev.stopPropagation();
                const drag = this._maskDrag;
                try { stage.releasePointerCapture(drag.pointerId); } catch (_) {}
                this._maskDrag = null;
                stage.classList.remove('is-masking');
                this.renderFrame(null);

                const overlay = window.webcamFeedHudOverlay;
                const targetEl = getVisualTarget();
                if (!overlay || !mediaReady(targetEl)) return;
                const wfState = this.getOptions().wfState;
                const dist = Math.hypot(ev.clientX - drag.startX, ev.clientY - drag.startY);
                const camId = (this._wfHost && this._wfHost._getActiveCameraId) ? this._wfHost._getActiveCameraId() : '';

                if (dist >= 12) {
                    const box = overlay.clientRectToNormBox(drag.startX, drag.startY, ev.clientX, ev.clientY, stage, targetEl, wfState);
                    if (box) {
                        this.addIgnoredZone({ norm_bbox: box, label: 'Masked Region', camera_id: camId });
                    }
                    return;
                }

                const pt = overlay.clientPointToNorm(ev.clientX, ev.clientY, stage, targetEl, wfState);
                if (!pt || !pt.inFrame) return;
                const hit = overlay.hitTestTargets(pt.nx, pt.ny, this._lastSnapshot, this.getOptions());
                if (hit && hit.type === 'ignored_zone' && hit.item && hit.item.id) {
                    this.removeIgnoredZone(hit.item.id, hit.item.label);
                } else if (hit && hit.type === 'reticle' && Array.isArray(hit.norm_bbox)) {
                    this.addIgnoredZone({ norm_bbox: hit.norm_bbox, label: hit.label || 'False Positive Reticle', camera_id: camId });
                } else {
                    const w = 0.18;
                    const h = 0.22;
                    const nx = Math.max(0.0, Math.min(1.0 - w, pt.nx - w / 2));
                    const ny = Math.max(0.0, Math.min(1.0 - h, pt.ny - h / 2));
                    this.addIgnoredZone({
                        norm_bbox: [Math.round(nx * 10000) / 10000, Math.round(ny * 10000) / 10000, w, h],
                        label: 'Masked Spot',
                        camera_id: camId,
                    });
                }
            }, true);

            stage.addEventListener('pointercancel', cancelAllDrags, true);

            window.addEventListener('hecos:ignored-zones-updated', (ev) => {
                const zones = ev?.detail?.ignored_zones;
                if (!Array.isArray(zones)) return;
                this._lastSnapshot = this._lastSnapshot || { ok: true };
                this._lastSnapshot.ignored_zones = zones;
                this.renderFrame();
            });
        },
    };
})();
