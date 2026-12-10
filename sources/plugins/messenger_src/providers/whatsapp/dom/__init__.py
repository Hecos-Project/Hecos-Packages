"""
MODULE: hpm/messenger/providers/whatsapp/dom/__init__.py
PURPOSE: Modular WhatsApp Web DOM submodules.
"""

from .delivery import (
    _click_send_or_enter,
    _snapshot_outgoing_state,
    _type_multiline_text,
    _verify_outgoing_stanza,
)
from .group_nav import (
    open_chat_for_recipient,
    open_group_chat_on_page,
    read_recent_group_messages,
    scan_groups_on_page,
)
from .selectors import (
    ATTACH_BTN_SELECTORS,
    COMPOSE_BOX_SELECTORS,
    INVALID_NUMBER_SELECTORS,
    MEDIA_SEND_SELECTORS,
    QR_SELECTORS,
    SEND_BUTTON_SELECTORS,
    SIDE_CLEAR_SEARCH_SELECTORS,
    SIDE_SEARCH_SELECTORS,
    _norm_ws,
    normalize_whatsapp_phone,
)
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

__all__ = [
    "COMPOSE_BOX_SELECTORS",
    "SEND_BUTTON_SELECTORS",
    "SIDE_SEARCH_SELECTORS",
    "SIDE_CLEAR_SEARCH_SELECTORS",
    "QR_SELECTORS",
    "INVALID_NUMBER_SELECTORS",
    "ATTACH_BTN_SELECTORS",
    "MEDIA_SEND_SELECTORS",
    "_norm_ws",
    "normalize_whatsapp_phone",
    "is_qr_login_visible",
    "dismiss_non_critical_modals",
    "_mark_active_chat_digits",
    "_mark_active_group_title",
    "_is_target_chat_already_open",
    "is_group_chat_already_open",
    "_clear_side_search",
    "_find_compose_box",
    "open_group_chat_on_page",
    "open_chat_for_recipient",
    "scan_groups_on_page",
    "read_recent_group_messages",
    "_type_multiline_text",
    "_snapshot_outgoing_state",
    "_click_send_or_enter",
    "_verify_outgoing_stanza",
]
