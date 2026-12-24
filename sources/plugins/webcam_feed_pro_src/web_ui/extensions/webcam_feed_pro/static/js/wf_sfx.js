/* webcam_feed_pro/static/js/wf_sfx.js
 * Lightweight Tactical HUD & Camera Sound Effects controller.
 * Uses shared Hecos sounds served at /static/sounds/<file> (enhanced by the
 * optional `sounds_pack` library, with graceful fallback to built-in Core sounds).
 */
(function () {
    'use strict';

    const LS_SFX_ENABLED = 'hecos_wf_sfx_enabled';
    const LS_SFX_VOL = 'hecos_wf_sfx_volume';

    // Primary sound (from optional `sounds_pack`) + built-in core fallback
    const SOUND_MAP = {
        snapshot:    { primary: 'Camera_Shoot.mp3',            fallback: 'beep-6.mp3',               cooldownMs: 350,  vol: 0.60 },
        rec_start:   { primary: 'tape-switch-3096.wav',        fallback: 'beep-6.mp3',               cooldownMs: 400,  vol: 0.55 },
        rec_stop:    { primary: 'Click_on_off.mp3',            fallback: 'success.mp3',              cooldownMs: 400,  vol: 0.55 },
        mode_switch: { primary: 'sci-fi-sweep-2522.wav',       fallback: 'beep-6.mp3',               cooldownMs: 300,  vol: 0.45 },
        target_lock: { primary: 'high-tech-bleep-2521.wav',    fallback: 'beep-6.mp3',               cooldownMs: 4500, vol: 0.35 },
        mask_add:    { primary: 'bleep-confirmation-2520.wav', fallback: 'success.mp3',              cooldownMs: 300,  vol: 0.50 },
        mask_remove: { primary: 'ui-zoom-out-2619.wav',        fallback: 'beep-6.mp3',               cooldownMs: 300,  vol: 0.45 },
        tripwire:    { primary: 'electric-buzz-glitch-2594.wav', fallback: 'Default_System_Alert.mp3', cooldownMs: 3000, vol: 0.65 },
        zoom:        { primary: 'in-and-out-zoom-sound-2622.wav', fallback: '',                      cooldownMs: 450,  vol: 0.28 },
        click:       { primary: 'interface-option-select-2573.wav', fallback: '',                    cooldownMs: 180,  vol: 0.32 },
    };

    const _missingUrls = new Set();
    const _lastPlayedAt = new Map();

    function isEnabled() {
        return localStorage.getItem(LS_SFX_ENABLED) !== 'false';
    }

    function syncUI() {
        const on = isEnabled();
        const iconCls = on ? 'fas fa-volume-high' : 'fas fa-volume-xmark';
        const tip = on
            ? 'HUD Sound Effects: ON (Click to mute)'
            : 'HUD Sound Effects: MUTED (Click to enable)';
        ['webcam-feed-sfx-btn', 'webcam-feed-sfx-hdr-btn'].forEach((id) => {
            const btn = document.getElementById(id);
            if (!btn) return;
            btn.classList.toggle('is-active', on);
            btn.classList.toggle('is-muted', !on);
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
            btn.title = tip;
            const ico = btn.querySelector('i');
            if (ico) ico.className = iconCls;
        });
        const chk = document.getElementById('webcam-feed-hud-sfx');
        if (chk) chk.checked = on;
    }

    function setEnabled(on) {
        localStorage.setItem(LS_SFX_ENABLED, on ? 'true' : 'false');
        syncUI();
    }

    function toggle() {
        const next = !isEnabled();
        setEnabled(next);
        if (next) play('click');
        return next;
    }

    function getVolume() {
        const raw = parseFloat(localStorage.getItem(LS_SFX_VOL));
        return Number.isFinite(raw) ? Math.max(0.05, Math.min(1.0, raw)) : 0.75;
    }

    function _playUrl(url, volume, fallbackUrl) {
        if (!url || _missingUrls.has(url)) {
            if (fallbackUrl && !_missingUrls.has(fallbackUrl)) {
                _playUrl(fallbackUrl, volume, null);
            }
            return;
        }
        try {
            const audio = new Audio(url);
            audio.volume = Math.max(0, Math.min(1, volume));
            audio.addEventListener('error', () => {
                _missingUrls.add(url);
                if (fallbackUrl && !_missingUrls.has(fallbackUrl)) {
                    _playUrl(fallbackUrl, volume, null);
                }
            }, { once: true });
            const p = audio.play();
            if (p && typeof p.catch === 'function') {
                p.catch(() => {});
            }
        } catch (_) {}
    }

    function play(eventKey) {
        if (!isEnabled()) return;
        const spec = SOUND_MAP[eventKey];
        if (!spec) return;
        const now = Date.now();
        const prev = _lastPlayedAt.get(eventKey) || 0;
        if (now - prev < (spec.cooldownMs || 200)) return;
        _lastPlayedAt.set(eventKey, now);

        const vol = getVolume() * (spec.vol || 0.5);
        const primaryUrl = spec.primary ? `/static/sounds/${spec.primary}` : '';
        const fallbackUrl = spec.fallback ? `/static/sounds/${spec.fallback}` : '';
        _playUrl(primaryUrl, vol, fallbackUrl);
    }

    window.webcamFeedSfx = {
        play,
        isEnabled,
        setEnabled,
        syncUI,
        toggle,
        getVolume,
        SOUND_MAP,
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', syncUI, { once: true });
    } else {
        syncUI();
    }
})();
