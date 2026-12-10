"""
MODULE: hpm/messenger/providers/whatsapp/dom/delivery.py
PURPOSE: Lexical multiline typing helpers and deterministic outgoing stanza verification.
"""

from __future__ import annotations

import time
from typing import Any

from .selectors import SEND_BUTTON_SELECTORS


def _type_multiline_text(page: Any, text: str) -> None:
    """Insert multi-line text using Shift+Enter for line breaks inside Lexical compose/caption boxes."""
    normalized = text.replace("\r\n", "\n").replace("\r", "\n")
    lines = normalized.split("\n")
    for idx, line in enumerate(lines):
        if line:
            page.keyboard.insert_text(line)
        if idx < len(lines) - 1:
            page.keyboard.press("Shift+Enter")


def _snapshot_outgoing_state(page: Any) -> dict[str, Any]:
    """
    Captures all existing message `data-id` / `data-testid="conv-msg-*"` identifiers in `#main`
    before clicking Send (works across both 2026 hex stanza IDs like `3EB0...` and legacy `true_...`).
    """
    try:
        data = page.evaluate(
            """() => {
                const nodes = Array.from(
                    document.querySelectorAll('#main [data-id], #main [data-testid^="conv-msg-"]')
                );
                const ids = nodes
                    .map(n => n.getAttribute('data-id') || n.getAttribute('data-testid'))
                    .filter(Boolean);
                const rowCount = document.querySelectorAll('#main [role="row"], #main div.message-out').length;
                return { ids, rowCount };
            }"""
        )
        return {
            "ids": set(data.get("ids") or []),
            "row_count": int(data.get("rowCount") or 0),
        }
    except Exception:
        return {"ids": set(), "row_count": 0}


def _click_send_or_enter(page: Any) -> None:
    """Click the first visible Send button or press Enter as fallback."""
    for sel in SEND_BUTTON_SELECTORS:
        try:
            btn = page.locator(sel).first
            if btn.is_visible(timeout=300):
                btn.click(timeout=1500)
                return
        except Exception:
            continue
    page.keyboard.press("Enter")


def _verify_outgoing_stanza(
    page: Any,
    before_state: dict[str, Any],
    wait_sec: float = 6.0,
) -> dict[str, Any]:
    """
    Deterministically verifies whether WhatsApp Web created and ACKed a new outgoing message
    by inspecting newly added `#main [data-id]` / `[data-testid^="conv-msg-"]` message nodes,
    WDS `<svg><title>wds-ic-*</title></svg>`, `[data-icon]`, and `[aria-label]` status markers.
    Returns {"dispatched": bool, "verified": bool, "msg_id": str, "error": str}.
    """
    prev_ids: set[str] = before_state.get("ids") or set()
    prev_row_count: int = int(before_state.get("row_count") or 0)
    start_ts = time.time()
    deadline = start_ts + wait_sec

    detected_id = ""
    bubble_created_at = 0.0

    while time.time() < deadline:
        try:
            probe = page.evaluate(
                """(prevList) => {
                    const prevSet = new Set(prevList || []);
                    const nodes = Array.from(
                        document.querySelectorAll('#main [data-id], #main [data-testid^="conv-msg-"]')
                    );
                    const newNodes = nodes.filter(n => {
                        const id = n.getAttribute('data-id') || n.getAttribute('data-testid');
                        return id && !prevSet.has(id);
                    });
                    const allRows = Array.from(document.querySelectorAll('#main [role="row"], #main div.message-out'));

                    const compose = document.querySelector('#main footer div[contenteditable="true"]');
                    const composeEmpty = compose ? (compose.innerText || '').trim().length === 0 : true;

                    let target = null;
                    for (let idx = newNodes.length - 1; idx >= 0; idx--) {
                        const cand = newNodes[idx];
                        const titles = Array.from(cand.querySelectorAll('svg title'))
                            .map(t => (t.textContent || '').toLowerCase());
                        const arias = Array.from(cand.querySelectorAll('[aria-label]'))
                            .map(a => (a.getAttribute('aria-label') || '').trim().toLowerCase());
                        const icons = Array.from(cand.querySelectorAll('[data-icon]'))
                            .map(i => (i.getAttribute('data-icon') || '').toLowerCase());
                        const did = cand.getAttribute('data-id') || '';

                        const looksOutgoing =
                            did.startsWith('true_') ||
                            did.startsWith('3EB0') ||
                            cand.querySelector('[data-testid="msg-meta"]') !== null ||
                            titles.some(t => t.includes('wds-ic-') || t.includes('msg-')) ||
                            icons.some(i => i.includes('check') || i.includes('tail-out') || i.includes('clock') || i.includes('time')) ||
                            arias.some(a =>
                                a === 'tu:' || a === 'you:' || a === 'tú:' ||
                                a.includes('inviato') || a.includes('consegnato') || a.includes('letto') ||
                                a.includes('in attesa') || a.includes('sent') || a.includes('delivered') ||
                                a.includes('read') || a.includes('pending') || a.includes('sending') ||
                                a.includes('enviado') || a.includes('entregado') || a.includes('leído')
                            );
                        if (looksOutgoing) {
                            target = cand;
                            break;
                        }
                    }
                    if (!target && newNodes.length > 0) {
                        target = newNodes[newNodes.length - 1];
                    }

                    if (!target) {
                        return { newCount: 0, rowCount: allRows.length, composeEmpty };
                    }

                    const dataId = target.getAttribute('data-id') || target.getAttribute('data-testid') || '';
                    const svgTitles = Array.from(target.querySelectorAll('svg title'))
                        .map(el => (el.textContent || '').trim().toLowerCase());
                    const ariaLabels = Array.from(target.querySelectorAll('[aria-label]'))
                        .map(el => (el.getAttribute('aria-label') || '').trim().toLowerCase());
                    const dataIcons = Array.from(target.querySelectorAll('[data-icon]'))
                        .map(el => (el.getAttribute('data-icon') || '').trim().toLowerCase());

                    const hasError =
                        svgTitles.some(t => t.includes('error') || t.includes('alert')) ||
                        dataIcons.some(i => i.includes('error') || i.includes('alert')) ||
                        ariaLabels.some(a => a.includes('errore') || a.includes('error') || a.includes('failed') || a.includes('non inviato'));

                    const hasClock =
                        svgTitles.some(t => t.includes('clock') || t.includes('time') || t.includes('pending')) ||
                        dataIcons.some(i => i.includes('time') || i.includes('clock')) ||
                        ariaLabels.some(a => a.includes('attesa') || a.includes('pending') || a.includes('sending') || a.includes('pendiente'));

                    const hasCheck =
                        svgTitles.some(t =>
                            t.includes('wds-ic-sent') || t.includes('wds-ic-delivered') || t.includes('wds-ic-read') ||
                            t.includes('check') || t.includes('dblcheck')
                        ) ||
                        dataIcons.some(i => i.includes('check') || i.includes('dblcheck')) ||
                        ariaLabels.some(a =>
                            a.includes('inviato') || a.includes('consegnato') || a.includes('letto') ||
                            a.includes('sent') || a.includes('delivered') || a.includes('read') ||
                            a.includes('enviado') || a.includes('entregado') || a.includes('leído')
                        );

                    const allNewIds = newNodes.map(n => n.getAttribute('data-id') || n.getAttribute('data-testid')).filter(Boolean);

                    return {
                        newCount: newNodes.length,
                        rowCount: allRows.length,
                        composeEmpty,
                        dataId,
                        allNewIds,
                        hasError,
                        hasClock,
                        hasCheck,
                        svgTitles,
                        ariaLabels
                    };
                }""",
                list(prev_ids),
            )

            is_new_bubble = (probe.get("newCount", 0) > 0) or (probe.get("rowCount", 0) > prev_row_count)
            if is_new_bubble:
                if not bubble_created_at:
                    bubble_created_at = time.time()
                detected_id = probe.get("dataId") or detected_id
                all_new_ids = probe.get("allNewIds") or ([detected_id] if detected_id else [])

                if probe.get("hasError"):
                    return {
                        "dispatched": False,
                        "verified": False,
                        "msg_id": detected_id,
                        "new_ids": all_new_ids,
                        "error": "WhatsApp Web displayed a delivery failure icon on the outgoing message.",
                    }

                if probe.get("hasCheck"):
                    return {
                        "dispatched": True,
                        "verified": True,
                        "msg_id": detected_id,
                        "new_ids": all_new_ids,
                        "error": "",
                    }

                if (
                    probe.get("composeEmpty")
                    and not probe.get("hasClock")
                    and (time.time() - bubble_created_at) >= 0.8
                ):
                    return {
                        "dispatched": True,
                        "verified": True,
                        "msg_id": detected_id,
                        "new_ids": all_new_ids,
                        "error": "",
                    }
        except Exception:
            pass

        time.sleep(0.2)

    if bubble_created_at > 0:
        return {
            "dispatched": True,
            "verified": False,
            "msg_id": detected_id,
            "new_ids": [detected_id] if detected_id else [],
            "error": "",
        }

    return {
        "dispatched": False,
        "verified": False,
        "msg_id": "",
        "new_ids": [],
        "error": "WhatsApp Web did NOT generate a new outgoing message bubble in the chat.",
    }
