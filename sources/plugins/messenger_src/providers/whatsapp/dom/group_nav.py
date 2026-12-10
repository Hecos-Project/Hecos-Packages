"""
MODULE: hpm/messenger/providers/whatsapp/dom/group_nav.py
PURPOSE: WhatsApp chat/group navigation, live group scanning, and recent group message reading.
"""

from __future__ import annotations

import time
from typing import Any, Optional

from .selectors import SIDE_SEARCH_SELECTORS, _norm_ws
from .session_state import (
    _clear_side_search,
    _find_compose_box,
    _is_target_chat_already_open,
    _mark_active_chat_digits,
    _mark_active_group_title,
    dismiss_non_critical_modals,
    is_group_chat_already_open,
    is_qr_login_visible,
)


def open_group_chat_on_page(
    page: Any,
    group_title: str,
    nav_timeout_sec: int = 25,
) -> tuple[Optional[Any], Optional[str]]:
    """
    Opens a WhatsApp group conversation by searching its `group_title` in `#side`,
    performing a trusted Playwright click on the exact matching row, and verifying `#main header`.
    """
    clean_title = _norm_ws(group_title)
    if not clean_title:
        return None, "WhatsApp group title cannot be empty."

    current_url = page.url or ""
    if "web.whatsapp.com" not in current_url:
        try:
            page.goto("https://web.whatsapp.com", wait_until="domcontentloaded", timeout=max(12, nav_timeout_sec) * 1000)
        except Exception as exc:
            return None, f"Failed to load WhatsApp Web: {exc}"

    if is_qr_login_visible(page, timeout_ms=500):
        return None, "WhatsApp Web is not logged in (QR code visible). Scan the QR code from your phone."

    if is_group_chat_already_open(page, clean_title):
        box, err = _find_compose_box(page, total_timeout_sec=4.0)
        if box is not None:
            return box, None

    dismiss_non_critical_modals(page)

    search_box = None
    deadline = time.time() + max(8.0, float(nav_timeout_sec))
    while time.time() < deadline and search_box is None:
        if is_qr_login_visible(page, timeout_ms=250):
            return None, "WhatsApp Web is not logged in (QR code visible)."
        dismiss_non_critical_modals(page)
        for ssel in SIDE_SEARCH_SELECTORS:
            try:
                loc = page.locator(ssel).first
                if loc.is_visible(timeout=250):
                    search_box = loc
                    break
            except Exception:
                continue
        if search_box is None:
            time.sleep(0.3)

    if search_box is None:
        return None, "Could not locate WhatsApp Web sidebar search box (make sure WhatsApp Web finished syncing)."

    try:
        all_btn = page.locator("button#all-filter").first
        if all_btn.is_visible(timeout=400):
            if (all_btn.get_attribute("aria-pressed") or "") != "true":
                all_btn.click(timeout=1500)
                time.sleep(0.25)
        search_box.click(timeout=2000)
        search_box.fill("")
        search_box.fill(clean_title)
        time.sleep(0.65)
    except Exception as exc:
        return None, f"Failed typing group name '{clean_title}' in WhatsApp search box: {exc}"

    match_info = page.evaluate(
        """(targetNorm) => {
            const norm = (s) => (s || '').replace(/\\u00a0/g, ' ').replace(/\\s+/g, ' ').trim().toLowerCase();
            const spans = Array.from(document.querySelectorAll('#pane-side span[title]'));
            let exactIdx = -1;
            let partialIdx = -1;
            let partialCount = 0;
            const seenTitles = [];
            spans.forEach((sp, i) => {
                const rawT = sp.getAttribute('title') || '';
                const nt = norm(rawT);
                if (!nt) return;
                seenTitles.push(rawT);
                if (exactIdx === -1 && nt === targetNorm) {
                    exactIdx = i;
                } else if (nt.includes(targetNorm) || targetNorm.includes(nt)) {
                    partialIdx = i;
                    partialCount += 1;
                }
            });
            const chosenIdx = exactIdx !== -1 ? exactIdx : (partialCount === 1 ? partialIdx : -1);
            return {
                chosenIdx,
                chosenTitle: chosenIdx !== -1 ? (spans[chosenIdx].getAttribute('title') || '') : '',
                seenTitles: seenTitles.slice(0, 8)
            };
        }""",
        clean_title.lower(),
    )

    chosen_idx = int(match_info.get("chosenIdx", -1))
    if chosen_idx < 0:
        _clear_side_search(page)
        seen = [t for t in (match_info.get("seenTitles") or []) if t]
        seen_hint = f" Visible search results: {seen[:5]}." if seen else ""
        return None, (
            f"WhatsApp group '{clean_title}' was not found in your WhatsApp Web chats.{seen_hint} "
            "Verify the exact group title in Central Hub -> Messenger -> WhatsApp Groups."
        )

    try:
        target_span = page.locator("#pane-side span[title]").nth(chosen_idx)
        target_span.click(timeout=3000)
        time.sleep(0.6)
    except Exception as exc:
        _clear_side_search(page)
        return None, f"Failed clicking WhatsApp group '{clean_title}': {exc}"

    _clear_side_search(page)

    box, err = _find_compose_box(page, total_timeout_sec=10.0)
    if err or box is None:
        return None, err or f"WhatsApp group '{clean_title}' opened, but compose box is unavailable (read-only announcement group?)."

    chosen_raw = str(match_info.get("chosenTitle") or clean_title)
    if not is_group_chat_already_open(page, chosen_raw) and not is_group_chat_already_open(page, clean_title):
        hdr_now = page.evaluate(
            "() => { const h = document.querySelector('#main header'); return h ? (h.innerText || '').split('\\n')[0] : ''; }"
        )
        return None, (
            f"Safety abort: expected WhatsApp header '{clean_title}', but active chat header is '{hdr_now}'. "
            "Message was NOT sent."
        )

    _mark_active_group_title(page, chosen_raw)
    return box, None


def open_chat_for_recipient(
    page: Any,
    digits: str,
    contact_name: Optional[str] = None,
    nav_timeout_sec: int = 30,
    group_title: Optional[str] = None,
) -> tuple[Optional[Any], Optional[str]]:
    """Opens either a WhatsApp group (when `group_title` is set) or a direct phone conversation."""
    if group_title and group_title.strip():
        return open_group_chat_on_page(page, group_title.strip(), nav_timeout_sec=nav_timeout_sec)

    current_url = page.url or ""
    if "web.whatsapp.com" in current_url and _is_target_chat_already_open(page, digits, contact_name):
        box, err = _find_compose_box(page, total_timeout_sec=4.0)
        if box is not None:
            return box, None

    target_url = f"https://web.whatsapp.com/send?phone={digits}"
    try:
        page.goto(target_url, wait_until="domcontentloaded", timeout=max(10, nav_timeout_sec) * 1000)
    except Exception as exc:
        return None, f"Failed to navigate to WhatsApp Web chat URL: {exc}"

    box, err = _find_compose_box(page, total_timeout_sec=float(max(12, nav_timeout_sec)))
    if box is not None:
        _mark_active_chat_digits(page, digits)
    return box, err


def scan_groups_on_page(page: Any) -> dict[str, Any]:
    """
    Clicks WhatsApp Web's `#group-filter` button, extracts visible group titles and previews,
    and restores `#all-filter`. Returns `{"ok": True, "groups": [...]}`.
    """
    if "web.whatsapp.com" not in (page.url or ""):
        try:
            page.goto("https://web.whatsapp.com", wait_until="domcontentloaded", timeout=25000)
        except Exception as exc:
            return {"ok": False, "error": f"Could not open WhatsApp Web: {exc}", "groups": []}

    if is_qr_login_visible(page, timeout_ms=1000):
        return {
            "ok": False,
            "error": "WhatsApp Web is not logged in (scan QR code first via 'Open / Link WhatsApp Web').",
            "groups": [],
        }

    dismiss_non_critical_modals(page)
    _clear_side_search(page)

    try:
        gf_btn = page.locator("button#group-filter").first
        if gf_btn.is_visible(timeout=1500):
            gf_btn.click(timeout=2500)
            time.sleep(0.6)

        groups = page.evaluate(
            """() => {
                const rows = Array.from(document.querySelectorAll('#pane-side [role="row"], #pane-side [role="listitem"]'));
                const out = [];
                const seen = new Set();
                for (const r of rows) {
                    const sp = r.querySelector('span[title]');
                    const rawTitle = sp ? (sp.getAttribute('title') || '') : ((r.innerText || '').split('\\n')[0] || '');
                    const cleanTitle = rawTitle.replace(/\\u00a0/g, ' ').replace(/\\s+/g, ' ').trim();
                    if (!cleanTitle || seen.has(cleanTitle.toLowerCase())) continue;
                    seen.add(cleanTitle.toLowerCase());
                    const lines = (r.innerText || '').split('\\n').map(l => l.trim()).filter(Boolean);
                    out.push({
                        title: cleanTitle,
                        raw_title: rawTitle.trim(),
                        last_activity: lines[1] || ''
                    });
                }
                return out;
            }"""
        )
    except Exception as exc:
        return {"ok": False, "error": f"Failed scanning WhatsApp groups: {exc}", "groups": []}
    finally:
        try:
            af_btn = page.locator("button#all-filter").first
            if af_btn.is_visible(timeout=1000):
                af_btn.click(timeout=1500)
        except Exception:
            pass

    return {"ok": True, "groups": groups or []}


def read_recent_group_messages(page: Any, group_title: str, max_messages: int = 12) -> dict[str, Any]:
    """
    Opens `group_title` (instant if already active in `#main`) and extracts the last `max_messages`
    chat messages with `data_id`, `sender`, `text`, `quoted_text`, and `from_self`.
    """
    _, err = open_group_chat_on_page(page, group_title, nav_timeout_sec=18)
    if err:
        return {"ok": False, "error": err, "messages": []}

    try:
        messages = page.evaluate(
            """(limit) => {
                const nodes = Array.from(document.querySelectorAll('#main [data-id]'));
                const slice = nodes.slice(-Math.max(5, limit));
                const results = [];

                for (const n of slice) {
                    const dataId = n.getAttribute('data-id') || '';
                    if (!dataId) continue;

                    const preEl = n.querySelector('[data-pre-plain-text]');
                    const prePlain = preEl ? (preEl.getAttribute('data-pre-plain-text') || '') : '';
                    const arias = Array.from(n.querySelectorAll('[aria-label]'))
                        .map(a => (a.getAttribute('aria-label') || '').trim());

                    const fromSelf =
                        dataId.startsWith('true_') ||
                        arias.some(a => {
                            const low = a.toLowerCase();
                            return low === 'tu:' || low === 'you:' || low === 'tú:';
                        });

                    let sender = '';
                    if (prePlain) {
                        const m = prePlain.match(/\\]\\s*([^:]+):\\s*$/);
                        if (m && m[1]) sender = m[1].trim();
                    }
                    if (!sender) {
                        for (const a of arias) {
                            if (a.endsWith(':') && a.length > 1 && a.length < 45) {
                                sender = a.slice(0, -1).trim();
                                break;
                            }
                        }
                    }

                    let text = '';
                    if (preEl) {
                        const selSpans = Array.from(preEl.querySelectorAll('span.selectable-text, [data-testid="selectable-text"]'));
                        if (selSpans.length > 0) {
                            text = selSpans.map(s => s.innerText || '').join('\\n').trim();
                        } else {
                            text = (preEl.innerText || '').trim();
                        }
                    } else {
                        const selSpans = Array.from(n.querySelectorAll('span.selectable-text, [data-testid="selectable-text"]'));
                        if (selSpans.length > 0) {
                            text = selSpans[selSpans.length - 1].innerText.trim();
                        }
                    }

                    let quotedText = '';
                    const quoteNode = n.querySelector('[aria-label*="Messaggio citato"], [aria-label*="Quoted message"], [data-testid="quoted-message"]');
                    if (quoteNode) {
                        quotedText = (quoteNode.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 200);
                    }

                    if (!text) continue;

                    results.push({
                        data_id: dataId,
                        sender: sender || (fromSelf ? 'Me' : 'Member'),
                        text,
                        quoted_text: quotedText,
                        from_self: fromSelf
                    });
                }
                return results;
            }""",
            int(max_messages),
        )
        return {"ok": True, "messages": messages or []}
    except Exception as exc:
        return {"ok": False, "error": f"Failed reading messages in group '{group_title}': {exc}", "messages": []}
