"""
Hecos Flows — SQLite Persistence (Global Variables & Execution Archive)
=======================================================================
Extracted from `storage.py`. All helpers are re-exported by `storage.py`.
"""

import datetime
import json
import os
import sqlite3
from typing import Any, Callable, Dict, List, Optional

from hecos.core.logging import logger


class _FlowLogger:
    def error(self, msg): logger.error("FLOWS", msg)
    def debug(self, msg): logger.debug("FLOWS", msg)


log = _FlowLogger()


def make_db_helpers(get_flows_dir: Callable[[], str]):
    """Bind SQLite KV and Archive helpers to the storage layer's `get_flows_dir()`."""

    def _get_globals_db_path() -> str:
        return os.path.join(get_flows_dir(), "flows_globals.db")

    def _init_globals_db() -> None:
        conn = sqlite3.connect(_get_globals_db_path())
        try:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS global_vars (
                    key TEXT PRIMARY KEY,
                    value TEXT,
                    updated_at TEXT
                )
                """
            )
            conn.commit()
        finally:
            conn.close()

    def set_global_variable(key: str, value: Any) -> bool:
        _init_globals_db()
        try:
            val_str = json.dumps(value)
            now = datetime.datetime.now().isoformat()
            conn = sqlite3.connect(_get_globals_db_path())
            try:
                conn.execute(
                    """
                    INSERT INTO global_vars (key, value, updated_at)
                    VALUES (?, ?, ?)
                    ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at
                    """,
                    (key, val_str, now),
                )
                conn.commit()
            finally:
                conn.close()
            return True
        except Exception as e:
            log.error(f"Failed to set global variable '{key}': {e}")
            return False

    def get_global_variable(key: str, default: Any = None) -> Any:
        _init_globals_db()
        try:
            conn = sqlite3.connect(_get_globals_db_path())
            try:
                row = conn.execute("SELECT value FROM global_vars WHERE key = ?", (key,)).fetchone()
            finally:
                conn.close()
            if row:
                return json.loads(row[0])
        except Exception as e:
            log.error(f"Failed to get global variable '{key}': {e}")
        return default

    def _get_archive_db_path() -> str:
        return os.path.join(get_flows_dir(), "flows_archive.db")

    def _init_archive_db() -> None:
        conn = sqlite3.connect(_get_archive_db_path())
        try:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS log_archive (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    run_id TEXT NOT NULL,
                    flow_id TEXT NOT NULL,
                    flow_name TEXT,
                    started_at TEXT NOT NULL,
                    ended_at TEXT,
                    outcome TEXT,
                    events TEXT,
                    step_count INTEGER,
                    error_msg TEXT,
                    run_mode TEXT DEFAULT 'live'
                )
                """
            )
            cols = {row[1] for row in conn.execute("PRAGMA table_info(log_archive)").fetchall()}
            if "run_mode" not in cols:
                conn.execute("ALTER TABLE log_archive ADD COLUMN run_mode TEXT DEFAULT 'live'")
            has_stats_table = conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='flow_stats'"
            ).fetchone() is not None
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS flow_stats (
                    flow_id TEXT PRIMARY KEY,
                    open_count INTEGER NOT NULL DEFAULT 0,
                    run_count INTEGER NOT NULL DEFAULT 0,
                    last_opened_at TEXT,
                    last_run_at TEXT
                )
                """
            )
            if not has_stats_table:
                # One-time backfill from existing log_archive history so run counts start accurate
                conn.execute(
                    """
                    INSERT OR IGNORE INTO flow_stats (flow_id, open_count, run_count, last_run_at)
                    SELECT flow_id, 0, COUNT(*), MAX(started_at)
                    FROM log_archive
                    WHERE flow_id IS NOT NULL AND flow_id != ''
                    GROUP BY flow_id
                    """
                )
            conn.commit()
        finally:
            conn.close()

    def save_run_to_archive(
        run_id: str,
        flow_id: str,
        flow_name: str,
        started_at: str,
        ended_at: str,
        outcome: str,
        events: list,
        step_count: int,
        error_msg: str,
        run_mode: str = "live",
    ) -> None:
        _init_archive_db()
        try:
            events_str = json.dumps(events)
            mode_val = "dry_run" if str(run_mode or "live").lower() == "dry_run" else "live"
            conn = sqlite3.connect(_get_archive_db_path())
            try:
                conn.execute(
                    """
                    INSERT INTO log_archive (run_id, flow_id, flow_name, started_at, ended_at, outcome, events, step_count, error_msg, run_mode)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (run_id, flow_id, flow_name, started_at, ended_at, outcome, events_str, step_count, error_msg, mode_val),
                )
                if flow_id:
                    conn.execute(
                        """
                        INSERT INTO flow_stats (flow_id, open_count, run_count, last_run_at)
                        VALUES (?, 0, 1, ?)
                        ON CONFLICT(flow_id) DO UPDATE SET
                            run_count = run_count + 1,
                            last_run_at = CASE
                                WHEN excluded.last_run_at IS NOT NULL AND (flow_stats.last_run_at IS NULL OR excluded.last_run_at >= flow_stats.last_run_at)
                                THEN excluded.last_run_at
                                ELSE flow_stats.last_run_at
                            END
                        """,
                        (str(flow_id), started_at),
                    )
                conn.execute(
                    """
                    DELETE FROM log_archive
                    WHERE id NOT IN (SELECT id FROM log_archive ORDER BY id DESC LIMIT 500)
                    """
                )
                conn.commit()
            finally:
                conn.close()
        except Exception as e:
            log.error(f"Failed to save run '{run_id}' to archive: {e}")

    def record_flow_open(flow_id: str) -> Dict[str, Any]:
        fid = str(flow_id or "").strip()
        if not fid:
            return {"open_count": 0, "run_count": 0, "last_opened": None, "last_run": None}
        _init_archive_db()
        now = datetime.datetime.now().isoformat()
        try:
            conn = sqlite3.connect(_get_archive_db_path())
            try:
                conn.execute(
                    """
                    INSERT INTO flow_stats (flow_id, open_count, run_count, last_opened_at)
                    VALUES (?, 1, 0, ?)
                    ON CONFLICT(flow_id) DO UPDATE SET
                        open_count = open_count + 1,
                        last_opened_at = excluded.last_opened_at
                    """,
                    (fid, now),
                )
                row = conn.execute(
                    "SELECT open_count, run_count, last_opened_at, last_run_at FROM flow_stats WHERE flow_id = ?",
                    (fid,),
                ).fetchone()
                conn.commit()
            finally:
                conn.close()
            if row:
                return {
                    "open_count": int(row[0] or 0),
                    "run_count": int(row[1] or 0),
                    "last_opened": str(row[2]) if row[2] else None,
                    "last_run": str(row[3]) if row[3] else None,
                }
        except Exception as e:
            log.error(f"Failed to record flow open for '{fid}': {e}")
        return {"open_count": 0, "run_count": 0, "last_opened": None, "last_run": None}

    def get_flow_stats_map() -> Dict[str, Dict[str, Any]]:
        _init_archive_db()
        stats: Dict[str, Dict[str, Any]] = {}
        try:
            conn = sqlite3.connect(_get_archive_db_path())
            try:
                rows = conn.execute(
                    "SELECT flow_id, open_count, run_count, last_opened_at, last_run_at FROM flow_stats"
                ).fetchall()
                for r in rows:
                    if not r[0]:
                        continue
                    stats[str(r[0])] = {
                        "open_count": int(r[1] or 0),
                        "run_count": int(r[2] or 0),
                        "last_opened": str(r[3]) if r[3] else None,
                        "last_run": str(r[4]) if r[4] else None,
                    }
                # Merge any newer timestamps from log_archive (safety net)
                archive_rows = conn.execute(
                    "SELECT flow_id, MAX(started_at) FROM log_archive GROUP BY flow_id"
                ).fetchall()
                for r in archive_rows:
                    if not r[0] or not r[1]:
                        continue
                    fid = str(r[0])
                    ts = str(r[1])
                    entry = stats.get(fid)
                    if entry is None:
                        stats[fid] = {
                            "open_count": 0,
                            "run_count": 0,
                            "last_opened": None,
                            "last_run": ts,
                        }
                    elif not entry.get("last_run") or ts > entry["last_run"]:
                        entry["last_run"] = ts
            finally:
                conn.close()
        except Exception as e:
            log.debug(f"Could not read flow_stats_map: {e}")
        return stats

    def get_last_runs_map() -> Dict[str, str]:
        stats = get_flow_stats_map()
        return {fid: str(s["last_run"]) for fid, s in stats.items() if s.get("last_run")}

    def list_archived_runs(limit: int = 50, offset: int = 0) -> List[Dict[str, Any]]:
        _init_archive_db()
        try:
            conn = sqlite3.connect(_get_archive_db_path())
            conn.row_factory = sqlite3.Row
            try:
                rows = conn.execute(
                    """
                    SELECT id, run_id, flow_id, flow_name, started_at, ended_at, outcome, step_count, error_msg, run_mode
                    FROM log_archive
                    ORDER BY id DESC LIMIT ? OFFSET ?
                    """,
                    (limit, offset),
                ).fetchall()
            finally:
                conn.close()
            return [dict(r) for r in rows]
        except Exception as e:
            log.error(f"Failed to list archived runs: {e}")
            return []

    def get_archived_run(run_id: str) -> Optional[Dict[str, Any]]:
        _init_archive_db()
        try:
            conn = sqlite3.connect(_get_archive_db_path())
            conn.row_factory = sqlite3.Row
            try:
                row = conn.execute("SELECT * FROM log_archive WHERE run_id = ?", (run_id,)).fetchone()
            finally:
                conn.close()
            if row:
                res = dict(row)
                if res.get("events"):
                    try:
                        res["events"] = json.loads(res["events"])
                    except Exception:
                        res["events"] = []
                return res
        except Exception as e:
            log.error(f"Failed to get archived run '{run_id}': {e}")
        return None

    return {
        "_get_globals_db_path": _get_globals_db_path,
        "_init_globals_db": _init_globals_db,
        "set_global_variable": set_global_variable,
        "get_global_variable": get_global_variable,
        "_get_archive_db_path": _get_archive_db_path,
        "_init_archive_db": _init_archive_db,
        "save_run_to_archive": save_run_to_archive,
        "record_flow_open": record_flow_open,
        "get_flow_stats_map": get_flow_stats_map,
        "get_last_runs_map": get_last_runs_map,
        "list_archived_runs": list_archived_runs,
        "get_archived_run": get_archived_run,
    }
