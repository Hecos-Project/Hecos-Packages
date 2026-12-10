"""
MODULE: hpm/messenger/providers/whatsapp/dom/session_state.py
PURPOSE: QR login detection, non-critical modal dismissal, active chat/group markers, and sidebar clearing.
"""

from __future__ import annotations

import re
import time
from typing import Any, Optional

from .selectors import (
    QR_SELECTORS,
    SIDE_CLEAR_SEARCH_SELECTORS,
    SIDE_SEARCH_SELECTORS,
    _norm_ws,
)


def is_qr_login_visible(page: Any, timeout_ms: int = 1200) -> bool:
    """Returns True if WhatsApp Web is currently showing the QR login screen."""
    for sel in QR_SELECTORS:
        try:
            loc = page.locator(sel).first
            if loc.is_visible(timeout=timeout_ms):
                return True
        except Exception:
            continue
    return False


def dismiss_non_critical_modals(page: Any) -> None:
    """
    Dismisses non-blocking WhatsApp Web promo/notification dialogs (e.g. 'Turn on notifications',
    'Ricevi notifiche per WhatsApp') that intercept pointer clicks on `#side`.
    Leaves invalid-phone dialogs untouched when checking phone validity.
    """
    try:
        dismissed = page.evaluate(
            """() => {
                let clicked = false;
                const dialogs = Array.from(document.querySelectorAll('div[role="dialog"][aria-modal="true"]'));
                for (const dlg of dialogs) {
                    const txt = ((dlg.innerText || '') + ' ' + (dlg.getAttribute('aria-label') || '')).toLowerCase();
                    if (
                        txt.includes('non è valido') || txt.includes('invalid') ||
                        txt.includes('non è su whatsapp') || txt.includes("isn't on whatsapp")
                    ) {
                        continue;
                    }
                    const btns = Array.from(dlg.querySelectorAll('button'));
                    for (const b of btns) {
                        const bt = ((b.innerText || '') + ' ' + (b.getAttribute('aria-label') || '')).toLowerCase();
                        if (
                            bt.includes('chiudi') || bt.includes('close') || bt.includes('non ora') ||
                            bt.includes('not now') || bt.includes('ahora no') || bt.includes('annulla') || bt.includes('cancel')
                        ) {
                            b.click();
                            clicked = true;
                            break;
                        }
                    }
                }
                return clicked;
            }"""
        )
        if dismissed:
            time.sleep(0.25)
    except Exception:
        pass


def _mark_active_chat_digits(page: Any, digits: str) -> None:
    """Tags the current `#main header` title with `digits` so follow-up sends skip full page reload."""
    try:
        page.evaluate(
            """(d) => {
                const hdr = document.querySelector('#main header');
                const title = hdr ? (hdr.innerText || '').split('\\n')[0].trim() : '';
                window.__hecosActiveChat = { digits: d, groupTitle: '', headerTitle: title };
            }""",
            digits,
        )
    except Exception:
        pass


def _mark_active_group_title(page: Any, group_title: str) -> None:
    """Tags the current `#main header` title with `group_title`."""
    try:
        page.evaluate(
            """(g) => {
                const hdr = document.querySelector('#main header');
                const title = hdr ? (hdr.innerText || '').split('\\n')[0].trim() : '';
                window.__hecosActiveChat = { digits: '', groupTitle: g, headerTitle: title };
            }""",
            _norm_ws(group_title).lower(),
        )
    except Exception:
        pass


def _is_target_chat_already_open(page: Any, digits: str, contact_name: Optional[str] = None) -> bool:
    """Checks whether `#main` is already open on `digits` via cached header binding, JID, or title."""
    try:
        suffix = digits[-8:] if len(digits) >= 8 else digits
        matched_cached = page.evaluate(
            """(args) => {
                const hdr = document.querySelector('#main header');
                if (!hdr) return false;
                const currentTitle = (hdr.innerText || '').split('\\n')[0].trim();
                if (
                    window.__hecosActiveChat &&
                    window.__hecosActiveChat.digits === args.digits &&
                    window.__hecosActiveChat.headerTitle &&
                    window.__hecosActiveChat.headerTitle === currentTitle
                ) {
                    return true;
                }
                const el = document.querySelector('#main [data-id]');
                if (el && args.suffix) {
                    const did = el.getAttribute('data-id') || '';
                    if (did.includes(args.suffix + '@')) return true;
                }
                return false;
            }""",
            {"digits": digits, "suffix": suffix},
        )
        if matched_cached:
            return True

        header = page.locator("#main header").first
        if not header.is_visible(timeout=400):
            return False
        header_text = (header.inner_text(timeout=400) or "").strip()
        if not header_text:
            return False

        header_digits = re.sub(r"\D", "", header_text)
        if suffix and suffix in header_digits:
            return True

        if contact_name and not contact_name.lower().startswith("group:"):
            cname = _norm_ws(contact_name).lower()
            first_line = _norm_ws(header_text.splitlines()[0]).lower()
            if cname and (cname == first_line or cname in first_line):
                return True
    except Exception:
        pass
    return False


def is_group_chat_already_open(page: Any, group_title: str) -> bool:
    """Returns True if `#main header`'s primary title matches `group_title`."""
    target_norm = _norm_ws(group_title).lower()
    if not target_norm:
        return False
    try:
        hdr_title = page.evaluate(
            """() => {
                const hdr = document.querySelector('#main header');
                if (!hdr) return '';
                return ((hdr.innerText || '').split('\\n')[0] || '').trim();
            }"""
        )
        cur_norm = _norm_ws(str(hdr_title or "")).lower()
        return bool(cur_norm and cur_norm == target_norm)
    except Exception:
        return False


def _clear_side_search(page: Any) -> None:
    """Clears the left-sidebar search box without closing the active `#main` conversation."""
    for csel in SIDE_CLEAR_SEARCH_SELECTORS:
        try:
            btn = page.locator(csel).first
            if btn.is_visible(timeout=250):
                btn.click(timeout=1000)
                return
        except Exception:
            continue
    for ssel in SIDE_SEARCH_SELECTORS:
        try:
            inp = page.locator(ssel).first
            if inp.is_visible(timeout=200):
                inp.fill("")
                return
        except Exception:
            continue


def _find_compose_box(page: Any, total_timeout_sec: float = 18.0) -> tuple[Optional[Any], Optional[str]]:
    """
    Polls for either the conversation compose box, QR screen, or an invalid-number modal.
    Returns (locator, error_message).
    """
    from .selectors import COMPOSE_BOX_SELECTORS, INVALID_NUMBER_SELECTORS

    deadline = time.time() + max(5.0, total_timeout_sec)
    while time.time() < deadline:
        if is_qr_login_visible(page, timeout_ms=250):
            return None, (
                "WhatsApp Web is not logged in (QR code visible). "
                "Open WhatsApp Web and scan the QR code from your phone."
            )

        for msel in INVALID_NUMBER_SELECTORS:
            try:
                modal = page.locator(msel).first
                if modal.is_visible(timeout=150):
                    mtxt = (modal.inner_text(timeout=300) or "").lower()
                    if any(
                        kw in mtxt
                        for kw in (
                            "non è valido",
                            "invalid",
                            "url",
                            "non è su whatsapp",
                            "isn't on whatsapp",
                            "no está en whatsapp",
                        )
                    ):
                        return None, f"Phone number is invalid or not registered on WhatsApp ({mtxt[:120].strip()})."
            except Exception:
                pass

        for sel in COMPOSE_BOX_SELECTORS:
            try:
                loc = page.locator(sel).first
                if loc.is_visible(timeout=250):
                    return loc, None
            except Exception:
                continue

        time.sleep(0.3)

    return None, (
        "Timed out waiting for WhatsApp Web chat input box. "
        "Make sure WhatsApp Web has finished syncing and you are logged in."
    )
