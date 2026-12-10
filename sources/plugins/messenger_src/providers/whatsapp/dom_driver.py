"""
WhatsApp Web DOM & Lexical Editor Driver (2026 WDS Architecture — v2.4).
Facade coordinating the modular `dom` subpackage (`selectors`, `session_state`,
`group_nav`, `delivery`) while exposing `send_text_on_page` and `send_files_on_page`
for both package imports and standalone `cdp_worker.py` subprocess execution.
"""

from __future__ import annotations

import os
import time
from typing import Any, Optional

if __package__:
    from .dom import (
        ATTACH_BTN_SELECTORS,
        COMPOSE_BOX_SELECTORS,
        INVALID_NUMBER_SELECTORS,
        MEDIA_SEND_SELECTORS,
        QR_SELECTORS,
        SEND_BUTTON_SELECTORS,
        SIDE_CLEAR_SEARCH_SELECTORS,
        SIDE_SEARCH_SELECTORS,
        _clear_side_search,
        _click_send_or_enter,
        _find_compose_box,
        _is_target_chat_already_open,
        _mark_active_chat_digits,
        _mark_active_group_title,
        _norm_ws,
        _snapshot_outgoing_state,
        _type_multiline_text,
        _verify_outgoing_stanza,
        dismiss_non_critical_modals,
        is_group_chat_already_open,
        is_qr_login_visible,
        normalize_whatsapp_phone,
        open_chat_for_recipient,
        open_group_chat_on_page,
        read_recent_group_messages,
        scan_groups_on_page,
    )
else:
    from dom import (  # type: ignore[no-redef]
        ATTACH_BTN_SELECTORS,
        COMPOSE_BOX_SELECTORS,
        INVALID_NUMBER_SELECTORS,
        MEDIA_SEND_SELECTORS,
        QR_SELECTORS,
        SEND_BUTTON_SELECTORS,
        SIDE_CLEAR_SEARCH_SELECTORS,
        SIDE_SEARCH_SELECTORS,
        _clear_side_search,
        _click_send_or_enter,
        _find_compose_box,
        _is_target_chat_already_open,
        _mark_active_chat_digits,
        _mark_active_group_title,
        _norm_ws,
        _snapshot_outgoing_state,
        _type_multiline_text,
        _verify_outgoing_stanza,
        dismiss_non_critical_modals,
        is_group_chat_already_open,
        is_qr_login_visible,
        normalize_whatsapp_phone,
        open_chat_for_recipient,
        open_group_chat_on_page,
        read_recent_group_messages,
        scan_groups_on_page,
    )


def send_text_on_page(
    page: Any,
    digits: str,
    e164: str,
    text: str,
    single_block: bool = True,
    contact_name: Optional[str] = None,
    nav_timeout_sec: int = 30,
    group_title: Optional[str] = None,
) -> dict[str, Any]:
    """Executes the full chat/group open + Lexical input + send + stanza verification sequence."""
    compose_box, err = open_chat_for_recipient(
        page,
        digits,
        contact_name=contact_name,
        nav_timeout_sec=nav_timeout_sec,
        group_title=group_title,
    )
    if err or compose_box is None:
        return {"ok": False, "error": err or "Compose box unavailable."}

    before_state = _snapshot_outgoing_state(page)

    try:
        compose_box.click(timeout=2000)
        time.sleep(0.12)

        try:
            existing_draft = (compose_box.inner_text(timeout=400) or "").strip()
            if existing_draft:
                page.keyboard.press("Control+A")
                page.keyboard.press("Backspace")
                time.sleep(0.1)
        except Exception:
            pass

        normalized_text = text.replace("\r\n", "\n").replace("\r", "\n")
        if single_block:
            _type_multiline_text(page, normalized_text)
            time.sleep(0.15)
            _click_send_or_enter(page)
        else:
            lines = normalized_text.split("\n")
            non_empty = [ln for ln in lines if ln.strip()] or [normalized_text]
            for ln in non_empty:
                page.keyboard.insert_text(ln)
                time.sleep(0.12)
                _click_send_or_enter(page)
                time.sleep(0.2)

    except Exception as exc:
        return {"ok": False, "error": f"Error typing or clicking Send in WhatsApp Web: {exc}"}

    ver = _verify_outgoing_stanza(page, before_state, wait_sec=6.0)
    target_label = f"group:{group_title}" if group_title else e164
    if not ver["dispatched"]:
        return {
            "ok": False,
            "error": ver["error"] or f"Message was not dispatched to {target_label}.",
        }

    return {
        "ok": True,
        "verified": ver["verified"],
        "warning": not ver["verified"],
        "msg_id": ver.get("msg_id", ""),
        "new_ids": ver.get("new_ids", []),
        "recipient": target_label,
    }


def send_files_on_page(
    page: Any,
    digits: str,
    e164: str,
    file_paths: list[str],
    caption: str = "",
    contact_name: Optional[str] = None,
    nav_timeout_sec: int = 30,
    group_title: Optional[str] = None,
) -> dict[str, Any]:
    """Uploads one or more local files/images into the target WhatsApp Web chat or group."""
    valid_files = [os.path.abspath(p) for p in file_paths if os.path.isfile(p)]
    if not valid_files:
        return {"ok": False, "error": f"File(s) not found on disk: {file_paths}"}

    compose_box, err = open_chat_for_recipient(
        page,
        digits,
        contact_name=contact_name,
        nav_timeout_sec=nav_timeout_sec,
        group_title=group_title,
    )
    if err or compose_box is None:
        return {"ok": False, "error": err or "Compose box unavailable."}

    before_state = _snapshot_outgoing_state(page)

    try:
        clicked_attach = False
        for asel in ATTACH_BTN_SELECTORS:
            try:
                abtn = page.locator(asel).first
                if abtn.is_visible(timeout=500):
                    abtn.click(timeout=1500)
                    clicked_attach = True
                    break
            except Exception:
                continue

        if not clicked_attach:
            return {"ok": False, "error": "Could not locate Attach button in WhatsApp Web."}

        time.sleep(0.4)
        all_images = all(
            os.path.splitext(p)[1].lower() in (".png", ".jpg", ".jpeg", ".webp", ".gif", ".mp4", ".mov")
            for p in valid_files
        )
        input_sel = 'input[type="file"][accept*="image"]' if all_images else 'input[type="file"]'
        file_input = page.locator(input_sel).first
        file_input.set_input_files(valid_files if len(valid_files) > 1 else valid_files[0])

        time.sleep(1.2)
        if caption and caption.strip():
            try:
                cap_box = page.locator('div[contenteditable="true"][role="textbox"]').first
                if cap_box.is_visible(timeout=2000):
                    cap_box.click()
                    _type_multiline_text(page, caption.strip())
                    time.sleep(0.2)
            except Exception:
                pass

        sent_clicked = False
        for msel in MEDIA_SEND_SELECTORS:
            try:
                mbtn = page.locator(msel).last
                if mbtn.is_visible(timeout=2000):
                    mbtn.click(timeout=1500)
                    sent_clicked = True
                    break
            except Exception:
                continue
        if not sent_clicked:
            page.keyboard.press("Enter")

    except Exception as exc:
        return {"ok": False, "error": f"Failed to attach/send media on WhatsApp Web: {exc}"}

    ver = _verify_outgoing_stanza(page, before_state, wait_sec=8.0)
    target_label = f"group:{group_title}" if group_title else e164
    return {
        "ok": ver["dispatched"],
        "verified": ver["verified"],
        "warning": ver["dispatched"] and not ver["verified"],
        "msg_id": ver.get("msg_id", ""),
        "new_ids": ver.get("new_ids", []),
        "recipient": target_label,
        "error": "" if ver["dispatched"] else (ver["error"] or "Media upload was not confirmed in chat."),
    }
