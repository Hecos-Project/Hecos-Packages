"""
hecos/modules/flows/core_logic/secret_store.py
Local secret vault for Hecos Flows (tokens, API keys, passwords).
Secrets live outside Flow YAML files in `workspace/flows/.flows_secrets.db`
and are referenced inside flows via `{{ secret.MY_KEY }}` without ever being
serialized into exported `.heflow` files or logged in plaintext.
"""
from __future__ import annotations

import datetime
import os
import re
import sqlite3
from typing import Dict, List, Optional

from hecos.core.logging import logger

_KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")


def _get_secrets_db_path() -> str:
    from .storage import _get_flows_dir
    return os.path.join(_get_flows_dir(), ".flows_secrets.db")


def _init_db() -> None:
    db_path = _get_secrets_db_path()
    os.makedirs(os.path.dirname(db_path), exist_ok=True)
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS flow_secrets (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                description TEXT DEFAULT '',
                updated_at TEXT NOT NULL
            )
            """
        )
        conn.commit()
    finally:
        conn.close()


def _valid_key(key: str) -> str:
    k = str(key or "").strip()
    if not _KEY_RE.match(k):
        raise ValueError(f"Invalid secret key '{k}'. Use letters, digits, and underscores (max 64 chars).")
    return k


def set_secret(key: str, value: str, description: str = "") -> bool:
    clean_key = _valid_key(key)
    _init_db()
    now = datetime.datetime.now().isoformat()
    conn = sqlite3.connect(_get_secrets_db_path())
    try:
        conn.execute(
            """
            INSERT INTO flow_secrets (key, value, description, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET
                value=excluded.value,
                description=excluded.description,
                updated_at=excluded.updated_at
            """,
            (clean_key, str(value), str(description or "").strip(), now),
        )
        conn.commit()
        return True
    except Exception as exc:
        logger.error("FLOWS", f"[Flows.Secrets] Failed to store secret '{clean_key}': {exc}")
        return False
    finally:
        conn.close()


def get_secret(key: str, default: Optional[str] = None) -> Optional[str]:
    clean_key = str(key or "").strip()
    if not clean_key:
        return default
    _init_db()
    conn = sqlite3.connect(_get_secrets_db_path())
    try:
        cur = conn.execute("SELECT value FROM flow_secrets WHERE key = ?", (clean_key,))
        row = cur.fetchone()
        return row[0] if row is not None else default
    except Exception as exc:
        logger.error("FLOWS", f"[Flows.Secrets] Failed to read secret '{clean_key}': {exc}")
        return default
    finally:
        conn.close()


def delete_secret(key: str) -> bool:
    clean_key = str(key or "").strip()
    if not clean_key:
        return False
    _init_db()
    conn = sqlite3.connect(_get_secrets_db_path())
    try:
        cur = conn.execute("DELETE FROM flow_secrets WHERE key = ?", (clean_key,))
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def list_secrets_meta() -> List[Dict[str, str]]:
    """Return secret metadata ONLY (never plaintext values)."""
    _init_db()
    conn = sqlite3.connect(_get_secrets_db_path())
    try:
        cur = conn.execute(
            "SELECT key, description, updated_at, length(value) FROM flow_secrets ORDER BY key ASC"
        )
        return [
            {"key": r[0], "description": r[1] or "", "updated_at": r[2] or "", "length": int(r[3] or 0)}
            for r in cur.fetchall()
        ]
    except Exception:
        return []
    finally:
        conn.close()


def get_secrets_proxy() -> "SecretProxy":
    """Return a lazy attribute/item proxy usable as `{{ secret.API_KEY }}` in Jinja templates."""
    return SecretProxy()


def redact_secrets(text: str) -> str:
    """Replace any stored secret value (>= 4 chars) appearing in `text` with `***REDACTED***`."""
    if not text or not isinstance(text, str):
        return text
    try:
        _init_db()
        conn = sqlite3.connect(_get_secrets_db_path())
        try:
            rows = conn.execute("SELECT value FROM flow_secrets").fetchall()
        finally:
            conn.close()
        out = text
        for (val,) in rows:
            if val and len(val) >= 4 and val in out:
                out = out.replace(val, "***REDACTED***")
        return out
    except Exception:
        return text


class SecretProxy:
    """Read-only Jinja proxy for `{{ secret.MY_KEY }}`."""

    def __getattr__(self, name: str) -> str:
        if name.startswith("_"):
            raise AttributeError(name)
        val = get_secret(name)
        return "" if val is None else val

    def __getitem__(self, name: str) -> str:
        val = get_secret(str(name))
        return "" if val is None else val

    def __repr__(self) -> str:
        return "<FlowSecretProxy>"
