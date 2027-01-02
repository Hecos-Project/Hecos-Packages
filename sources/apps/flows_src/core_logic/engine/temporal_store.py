"""
Hecos Flows — SQLite Persistence for Temporal Nodes (Timers & Debounce)
=======================================================================
Extracted from `temporal_handlers.py`.
"""
from __future__ import annotations

import os
import sqlite3
from typing import List, Tuple

from hecos.core.logging import logger


def _get_temporal_db_path() -> str:
    from ..storage import _get_flows_dir
    return os.path.join(_get_flows_dir(), ".flows_temporal.db")


def _init_temporal_db() -> None:
    try:
        db_path = _get_temporal_db_path()
        os.makedirs(os.path.dirname(db_path), exist_ok=True)
        conn = sqlite3.connect(db_path)
        try:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS active_timers (
                    timer_id TEXT PRIMARY KEY,
                    fire_at REAL NOT NULL,
                    seconds REAL NOT NULL,
                    target_flow_id TEXT DEFAULT '',
                    event_topic TEXT DEFAULT '',
                    source_flow_id TEXT DEFAULT ''
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS debounce_state (
                    key TEXT PRIMARY KEY,
                    last_ts REAL NOT NULL
                )
                """
            )
            conn.commit()
        finally:
            conn.close()
    except Exception as exc:
        logger.debug("FLOWS", f"[Flows.Temporal] DB init skipped: {exc}")


def _db_save_timer(
    timer_id: str,
    fire_at: float,
    seconds: float,
    target_flow_id: str,
    event_topic: str,
    source_flow_id: str,
) -> None:
    try:
        _init_temporal_db()
        conn = sqlite3.connect(_get_temporal_db_path())
        try:
            conn.execute(
                """
                INSERT INTO active_timers (timer_id, fire_at, seconds, target_flow_id, event_topic, source_flow_id)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(timer_id) DO UPDATE SET
                    fire_at=excluded.fire_at,
                    seconds=excluded.seconds,
                    target_flow_id=excluded.target_flow_id,
                    event_topic=excluded.event_topic,
                    source_flow_id=excluded.source_flow_id
                """,
                (timer_id, fire_at, seconds, target_flow_id, event_topic, source_flow_id),
            )
            conn.commit()
        finally:
            conn.close()
    except Exception as exc:
        logger.debug("FLOWS", f"[Flows.Temporal] Could not persist timer '{timer_id}': {exc}")


def _db_delete_timer(timer_id: str) -> None:
    try:
        _init_temporal_db()
        conn = sqlite3.connect(_get_temporal_db_path())
        try:
            conn.execute("DELETE FROM active_timers WHERE timer_id = ?", (timer_id,))
            conn.commit()
        finally:
            conn.close()
    except Exception:
        pass


def _db_clear_all_timers() -> None:
    try:
        _init_temporal_db()
        conn = sqlite3.connect(_get_temporal_db_path())
        try:
            conn.execute("DELETE FROM active_timers")
            conn.commit()
        finally:
            conn.close()
    except Exception:
        pass


def _db_load_active_timers() -> List[Tuple]:
    try:
        _init_temporal_db()
        conn = sqlite3.connect(_get_temporal_db_path())
        try:
            return conn.execute(
                "SELECT timer_id, fire_at, seconds, target_flow_id, event_topic, source_flow_id FROM active_timers"
            ).fetchall()
        finally:
            conn.close()
    except Exception:
        return []


def _db_save_debounce(key: str, wall_ts: float) -> None:
    try:
        _init_temporal_db()
        conn = sqlite3.connect(_get_temporal_db_path())
        try:
            conn.execute(
                "INSERT INTO debounce_state (key, last_ts) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET last_ts=excluded.last_ts",
                (key, wall_ts),
            )
            conn.commit()
        finally:
            conn.close()
    except Exception:
        pass


def _db_get_debounce(key: str) -> float:
    try:
        _init_temporal_db()
        conn = sqlite3.connect(_get_temporal_db_path())
        try:
            row = conn.execute("SELECT last_ts FROM debounce_state WHERE key = ?", (key,)).fetchone()
            return float(row[0]) if row else 0.0
        finally:
            conn.close()
    except Exception:
        return 0.0
