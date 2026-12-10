"""
MODULE: hpm/messenger/providers/whatsapp/dom/selectors.py
PURPOSE: Central WDS (2026) WhatsApp Web DOM selectors and phone/text normalization helpers.
"""

from __future__ import annotations

import re

COMPOSE_BOX_SELECTORS = (
    '#main footer div[contenteditable="true"][role="textbox"]',
    '#main footer div[contenteditable="true"][data-tab="10"]',
    'div[contenteditable="true"][data-testid="conversation-compose-box-input"]',
    '#main footer div[contenteditable="true"]',
    'div[contenteditable="true"][data-tab="10"]',
)

SEND_BUTTON_SELECTORS = (
    '#main footer button[aria-label="Invia"]',
    '#main footer button[aria-label="Send"]',
    '#main footer button[aria-label="Enviar"]',
    '#main footer button[data-tab="11"]',
    '#main footer span[data-icon="wds-ic-send-filled"]',
    '#main footer span[data-icon="send"]',
)

SIDE_SEARCH_SELECTORS = (
    '#side input[data-tab="3"]',
    '#side input[role="textbox"]',
    '#side div[contenteditable="true"][data-tab="3"]',
    '[data-testid="chat-list-search"]',
)

SIDE_CLEAR_SEARCH_SELECTORS = (
    '#side button[aria-label="Annulla ricerca"]',
    '#side button[aria-label="Cancel search"]',
    '#side button[aria-label="Cancelar búsqueda"]',
    '#side span[data-icon="x-alt"]',
)

QR_SELECTORS = (
    'div[data-testid="qrcode"]',
    'canvas[aria-label*="QR"]',
    'canvas[aria-label*="Scan"]',
    'div[data-ref] canvas',
)

INVALID_NUMBER_SELECTORS = (
    'div[data-animate-modal-popup="true"]',
    'div[role="dialog"]',
)

ATTACH_BTN_SELECTORS = (
    '#main footer button[aria-label="Allega"]',
    '#main footer button[aria-label="Attach"]',
    '#main footer button[aria-label="Adjuntar"]',
    '#main footer div[title="Allega"]',
    '#main footer div[title="Attach"]',
    '#main footer span[data-icon="plus-rounded"]',
    '#main footer span[data-icon="plus"]',
    '#main footer span[data-icon="clip"]',
)

MEDIA_SEND_SELECTORS = (
    'div[aria-label="Invia"][role="button"]',
    'div[aria-label="Send"][role="button"]',
    'button[aria-label="Invia"]',
    'button[aria-label="Send"]',
    'span[data-icon="wds-ic-send-filled"]',
    'span[data-icon="send"]',
)


def _norm_ws(value: str) -> str:
    """Normalizes non-breaking spaces (`\\u00a0`) and multiple spaces for reliable title comparison."""
    return re.sub(r"\s+", " ", (value or "").replace("\u00a0", " ")).strip()


def normalize_whatsapp_phone(raw_phone: str, default_country_code: str = "+39") -> tuple[str, str]:
    """
    Normalizes a phone string into (e164_with_plus, digits_only).
    Preserves Italian landline leading '0' while converting '00' international prefix.
    """
    cleaned = re.sub(r"[\s\-\(\)\.]", "", (raw_phone or "").strip())
    if cleaned.startswith("00"):
        cleaned = "+" + cleaned[2:]
    elif not cleaned.startswith("+"):
        cc = (default_country_code or "+39").strip()
        if not cc.startswith("+"):
            cc = "+" + cc
        cleaned = cc + cleaned

    digits = re.sub(r"\D", "", cleaned)
    if len(digits) < 7 or len(digits) > 15:
        raise ValueError(f"Invalid WhatsApp phone number '{raw_phone}' (normalized: '{cleaned}').")
    return f"+{digits}", digits
