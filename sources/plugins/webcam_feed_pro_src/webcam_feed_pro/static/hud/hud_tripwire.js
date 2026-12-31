/* webcam_feed/static/hud/hud_tripwire.js
 * Laser Tripwire rendering, geometry crossing tests, and server-synchronized breach notifications.
 * When server-side 24/7 tripwire evaluation is active, the server breach timestamp is the single
 * source of truth for visual flashes and SFX — eliminating phantom local buzzes on noise/flickers.
 */
(function () {
    'use strict';

    const _prevSides = new Map(); // key -> +1 | -1
    let _tripwireFlashUntil = 0;
    let _lastServerBreachTs = 0;

    function _segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
        const cross = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
        const d1 = cross(cx, cy, dx, dy, ax, ay);
        const d2 = cross(cx, cy, dx, dy, bx, by);
        if ((d1 >= 0) === (d2 >= 0)) return false;
        const d3 = cross(ax, ay, bx, by, cx, cy);
        const d4 = cross(ax, ay, bx, by, dx, dy);
        if ((d3 > 0 && d4 > 0) || (d3 < 0 && d4 < 0)) return false;
        return true;
    }

    function segmentIntersectsRect(x1, y1, x2, y2, rx, ry, rw, rh) {
        const xMax = rx + Math.max(0, rw);
        const yMax = ry + Math.max(0, rh);
        if ((x1 >= rx && x1 <= xMax && y1 >= ry && y1 <= yMax) || (x2 >= rx && x2 <= xMax && y2 >= ry && y2 <= yMax)) {
            return true;
        }
        return (
            _segmentsIntersect(x1, y1, x2, y2, rx, ry, xMax, ry) ||
            _segmentsIntersect(x1, y1, x2, y2, xMax, ry, xMax, yMax) ||
            _segmentsIntersect(x1, y1, x2, y2, xMax, yMax, rx, yMax) ||
            _segmentsIntersect(x1, y1, x2, y2, rx, yMax, rx, ry)
        );
    }

    function isServerAuthoritative(snapshot, opts) {
        const twSt = (opts && opts.tripwireStatus) || (snapshot && snapshot.tripwire_status) || null;
        return Boolean(twSt && twSt.server_active);
    }

    function syncServerBreach(snapshot, opts) {
        const br = snapshot && snapshot.tripwire_breach;
        const srvTs = Number((br && br.ts) || 0);
        if (srvTs <= 0) return false;
        const srvMs = srvTs * 1000;
        const isFresh = (Date.now() - srvMs) < 2200;
        if (srvTs > _lastServerBreachTs) {
            const hadPrev = _lastServerBreachTs > 0;
            _lastServerBreachTs = srvTs;
            if (isFresh && hadPrev && isServerAuthoritative(snapshot, opts)) {
                _tripwireFlashUntil = Math.max(_tripwireFlashUntil, Date.now() + 1800);
                if (window.webcamFeedSfx) window.webcamFeedSfx.play('tripwire');
            }
        }
        return isFresh;
    }

    function checkTargetCrossing(key, label, nx, ny, line, opts, snapshot) {
        if (isServerAuthoritative(snapshot, opts)) return;
        if (!Array.isArray(line) || line.length < 2) return;
        const [x1, y1] = line[0];
        const [x2, y2] = line[1];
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
            const onCross = opts && opts.onTripwireCrossed;
            if (typeof onCross === 'function') {
                onCross({ target: label, direction: side > 0 ? 'crossed (+)' : 'crossed (-)' });
            }
        }
    }

    function checkMotionCrossing(nb, areaPct, line, opts, snapshot) {
        // Never trigger local buzz/event on raw single-frame motion when server 24/7 evaluator is active
        if (isServerAuthoritative(snapshot, opts)) return;
        if (!Array.isArray(line) || line.length < 2 || !nb || nb.length < 4) return;
        if (segmentIntersectsRect(
            line[0][0], line[0][1], line[1][0], line[1][1],
            Number(nb[0]), Number(nb[1]), Number(nb[2]), Number(nb[3])
        )) {
            _tripwireFlashUntil = Date.now() + 1800;
            const onCross = opts && opts.onTripwireCrossed;
            if (typeof onCross === 'function') {
                onCross({ target: `MOTION (${Number(areaPct || 0).toFixed(0)}%)`, direction: 'motion' });
            }
        }
    }

    function renderTripwireLine(ctx, sw, rect, mapPoint, drawTag, pal, snapshot, opts) {
        const draftTripwire = (opts && Array.isArray(opts.draftTripwire)) ? opts.draftTripwire : null;
        const tripwireLine = (opts && Array.isArray(opts.tripwireLine)) ? opts.tripwireLine : null;
        const activeLine = draftTripwire || tripwireLine;
        const srvFresh = syncServerBreach(snapshot, opts);
        if (!activeLine || activeLine.length < 2) return;

        const [lx1, ly1] = mapPoint(activeLine[0][0], activeLine[0][1], rect);
        const [lx2, ly2] = mapPoint(activeLine[1][0], activeLine[1][1], rect);
        const flashing = (Date.now() < _tripwireFlashUntil) || srvFresh;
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
        const nowSec = Date.now() / 1000;
        const twUntil = Number((twSt && twSt.cooldown_until) || 0);
        const ruleUntil = Number((twSt && twSt.rule_cooldown_until) || 0);
        const twRem = twUntil > nowSec ? (twUntil - nowSec) : 0;
        const ruleRem = ruleUntil > nowSec ? (ruleUntil - nowSec) : 0;
        const activeRem = Math.max(twRem, ruleRem);
        const twCd = Number((twSt && twSt.cooldown_sec) || 0);
        const ruleCd = Number((twSt && twSt.rule_cooldown_sec) || 0);
        const cdFmt = (v) => (v < 10 && Math.abs(v - Math.round(v)) >= 0.05 ? `${v.toFixed(1)}s` : `${Math.ceil(v)}s`);
        const cdSuffix = (() => {
            if (!isLive24) return '';
            if (activeRem > 0.05) {
                const srcTag = (ruleRem > twRem && twSt && twSt.rule_cooldown_label) ? 'RULE ' : '';
                return ` · ${srcTag}CD ${cdFmt(activeRem)}`;
            }
            if (ruleCd > twCd && twCd > 0) return ` · READY (TW ${cdFmt(twCd)} · R ${cdFmt(ruleCd)})`;
            if (twCd > 0) return ` · READY (${cdFmt(twCd)})`;
            return ' · READY';
        })();
        const tagCol = flashing ? '#ff2a2a' : (isLive24 && activeRem > 0.05 ? '#fbbf24' : lineCol);
        const tagTxt = flashing
            ? `⚠ TRIPWIRE BREACH${cdSuffix}`
            : (draftTripwire ? 'RELEASE TO SET TRIPWIRE' : (isLive24 ? `● TRIPWIRE 24/7${cdSuffix}` : (isPaused ? pausedLbl : 'TRIPWIRE')));
        drawTag(ctx, sw, Math.min(lx1, lx2), Math.min(ly1, ly2), 14, tagCol, tagTxt);
    }

    function hasActiveCooldown(snapshot, opts) {
        const twSt = (opts && opts.tripwireStatus) || (snapshot && snapshot.tripwire_status) || null;
        if (!twSt) return false;
        const nowSec = Date.now() / 1000;
        return (Number(twSt.cooldown_until || 0) > nowSec)
            || (Number(twSt.rule_cooldown_until || 0) > nowSec)
            || (Date.now() < _tripwireFlashUntil);
    }

    window.webcamFeedHudTripwire = {
        segmentIntersectsRect,
        isServerAuthoritative,
        syncServerBreach,
        checkTargetCrossing,
        checkMotionCrossing,
        renderTripwireLine,
        hasActiveCooldown,
    };
})();
