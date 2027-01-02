"""
Hecos Flows — SSE Event Bus & Thread Abort
==========================================
Manages a lightweight pub/sub bus for streaming real-time execution events
to SSE clients, and provides cooperative & forceful thread-abort primitives.
"""

import ctypes
import threading
import time
from typing import Any, Dict, Optional

from hecos.core.logging import logger


class FlowLogger:
    def info(self, msg): logger.info("FLOWS", msg)
    def error(self, msg): logger.error("FLOWS", msg)
    def warning(self, msg): logger.debug("FLOWS", f"[WARN] {msg}")
    def debug(self, msg): logger.debug("FLOWS", msg)

log = FlowLogger()


# ── SSE Event Bus ──────────────────────────────────────────────────────────────

class FlowEventBus:
    """
    Lightweight pub/sub bus for streaming execution events to SSE clients.
    Each active run gets its own queue that the SSE endpoint consumes.
    Finished queues are automatically evicted after TTL or when exceeding max
    retained runs to prevent unbounded memory growth.
    """

    def __init__(self, max_queues: int = 120, ttl_seconds: float = 300.0):
        self._queues: Dict[str, list] = {}
        self._queue_meta: Dict[str, Dict[str, Any]] = {}  # run_id -> {"updated": float, "ended": bool}
        self._max_queues = max_queues
        self._ttl_seconds = ttl_seconds
        self._lock = threading.Lock()

    def _evict_locked(self, now: float) -> None:
        """Evict ended queues past TTL, or oldest ended queues if over capacity."""
        # 1. Drop expired finished queues
        expired = [
            rid for rid, meta in self._queue_meta.items()
            if meta.get("ended") and (now - meta.get("updated", now)) > self._ttl_seconds
        ]
        for rid in expired:
            self._queues.pop(rid, None)
            self._queue_meta.pop(rid, None)

        # 2. Cap total retained finished queues
        if len(self._queues) > self._max_queues:
            ended_sorted = sorted(
                ((meta.get("updated", 0.0), rid) for rid, meta in self._queue_meta.items() if meta.get("ended")),
                key=lambda x: x[0],
            )
            overflow = len(self._queues) - self._max_queues
            for _, rid in ended_sorted[:overflow]:
                self._queues.pop(rid, None)
                self._queue_meta.pop(rid, None)

    def cleanup_stale_queues(self) -> int:
        with self._lock:
            before = len(self._queues)
            self._evict_locked(time.monotonic())
            return before - len(self._queues)

    def release_queue(self, run_id: str) -> None:
        with self._lock:
            self._queues.pop(run_id, None)
            self._queue_meta.pop(run_id, None)

    def subscribe(self, run_id: str) -> list:
        now = time.monotonic()
        with self._lock:
            if run_id not in self._queues:
                self._queues[run_id] = []
                self._queue_meta[run_id] = {"updated": now, "ended": False}
            return self._queues[run_id]

    def unsubscribe(self, run_id: str):
        # Retain briefly after stream_end so reconnecting SSE clients can read history;
        # eviction happens automatically on TTL / max capacity.
        with self._lock:
            self._evict_locked(time.monotonic())

    def emit(self, run_id: str, event: Dict[str, Any]):
        now = time.monotonic()
        with self._lock:
            if run_id not in self._queues:
                self._queues[run_id] = []
                self._queue_meta[run_id] = {"updated": now, "ended": False}
            self._queues[run_id].append(event)
            meta = self._queue_meta.setdefault(run_id, {"updated": now, "ended": False})
            meta["updated"] = now
            if isinstance(event, dict) and event.get("type") == "stream_end":
                meta["ended"] = True
                self._evict_locked(now)


# Singleton bus
_bus = FlowEventBus()

def get_event_bus() -> FlowEventBus:
    return _bus


# ── Abort / active-run tracking ────────────────────────────────────────────────

class FlowAbortException(Exception):
    """Raised inside a flow thread to immediately kill execution."""
    pass


_aborted_runs: set = set()                # run_ids that should be cancelled
_active_runs: Dict[str, str] = {}         # flow_id → run_id
_active_runs_lock = threading.Lock()
_run_threads: Dict[str, int] = {}         # run_id → parent thread ident
_run_thread_objs: Dict[str, threading.Thread] = {}  # run_id → parent Thread object
_run_worker_threads: Dict[str, set] = {}  # run_id → {parallel/timeout worker thread idents}
_run_worker_objs: Dict[str, set] = {}     # run_id → {parallel/timeout worker Thread objects}
_run_threads_lock = threading.Lock()
_run_children: Dict[str, set] = {}        # parent_run_id → {child_run_ids}
_run_children_lock = threading.Lock()
_paused_runs: Dict[str, threading.Event] = {}  # run_id → Event (cleared while paused)
_paused_flows: Dict[str, str] = {}             # flow_id → run_id (for fast UI polling)
_pause_lock = threading.Lock()


def register_worker_thread(run_id: str, thread_id: Optional[int] = None) -> None:
    """Track a parallel or timeout worker thread so abort_run() stops it cleanly."""
    cur_t = threading.current_thread()
    tid = thread_id if thread_id is not None else cur_t.ident
    if tid is None:
        return
    with _run_threads_lock:
        _run_worker_threads.setdefault(run_id, set()).add(tid)
        if thread_id is None:
            _run_worker_objs.setdefault(run_id, set()).add(cur_t)


def unregister_worker_thread(run_id: str, thread_id: Optional[int] = None) -> None:
    cur_t = threading.current_thread()
    tid = thread_id if thread_id is not None else cur_t.ident
    if tid is None:
        return
    with _run_threads_lock:
        workers = _run_worker_threads.get(run_id)
        if workers:
            workers.discard(tid)
            if not workers:
                _run_worker_threads.pop(run_id, None)
        wobjs = _run_worker_objs.get(run_id)
        if wobjs:
            wobjs.discard(cur_t)
            if not wobjs:
                _run_worker_objs.pop(run_id, None)


def _silence_audio_playback() -> None:
    """Best-effort immediate stop for active audio SFX (pygame / sounddevice)."""
    try:
        import pygame.mixer as mixer
        if mixer.get_init():
            mixer.stop()
            mixer.music.stop()
    except Exception:
        pass
    try:
        import sounddevice as sd
        sd.stop()
    except Exception:
        pass


def pause_run(run_id: str, flow_id: str = "") -> bool:
    """Pause a running flow cleanly before its next step/batch."""
    with _pause_lock:
        ev = _paused_runs.get(run_id)
        if ev is None:
            ev = threading.Event()
            _paused_runs[run_id] = ev
        ev.clear()
        if not flow_id:
            with _active_runs_lock:
                for fid, rid in _active_runs.items():
                    if rid == run_id:
                        flow_id = fid
                        break
        if flow_id:
            _paused_flows[flow_id] = run_id
    log.info(f"[Flows.Engine] ⏸ Pause requested for run='{run_id}' (flow='{flow_id}')")
    return True


def resume_run(run_id: str) -> bool:
    """Resume a paused flow from the exact next node."""
    with _pause_lock:
        ev = _paused_runs.pop(run_id, None)
        for fid in [k for k, v in _paused_flows.items() if v == run_id]:
            _paused_flows.pop(fid, None)
        if ev is not None:
            ev.set()
            log.info(f"[Flows.Engine] ▶ Resumed run='{run_id}'")
            return True
    return False


def is_run_paused(run_id: str) -> bool:
    with _pause_lock:
        ev = _paused_runs.get(run_id)
        return ev is not None and not ev.is_set()


def get_all_paused_runs() -> Dict[str, str]:
    with _pause_lock:
        return dict(_paused_flows)


def wait_if_paused(run_id: str, emit=None, flow_id: str = "", next_step_id: str = "") -> bool:
    """Block cleanly while run is paused; returns False immediately if aborted while paused."""
    emitted = False
    while True:
        if is_run_aborted(run_id):
            return False
        with _pause_lock:
            ev = _paused_runs.get(run_id)
        if ev is None or ev.is_set():
            if emitted and emit:
                import datetime
                emit(run_id, {
                    "type": "flow_resumed",
                    "run_id": run_id,
                    "flow_id": flow_id,
                    "step_id": next_step_id,
                    "ts": datetime.datetime.now().isoformat(),
                })
            return True
        if not emitted:
            emitted = True
            log.info(f"[Flows.Engine] ⏸ Flow '{flow_id}' paused before step '{next_step_id}' (run={run_id})")
            if emit:
                import datetime
                emit(run_id, {
                    "type": "flow_paused",
                    "run_id": run_id,
                    "flow_id": flow_id,
                    "step_id": next_step_id,
                    "ts": datetime.datetime.now().isoformat(),
                })
        ev.wait(timeout=0.1)


def _inject_exception(thread_id: int, exc_type: type) -> bool:
    """Use ctypes to raise an exception in the target thread."""
    ret = ctypes.pythonapi.PyThreadState_SetAsyncExc(
        ctypes.c_ulong(thread_id),
        ctypes.py_object(exc_type)
    )
    if ret == 0:
        log.warning(f"[Flows.Engine] _inject_exception: thread {thread_id} not found.")
        return False
    elif ret > 1:
        ctypes.pythonapi.PyThreadState_SetAsyncExc(ctypes.c_ulong(thread_id), None)
        log.error(f"[Flows.Engine] _inject_exception: unexpected result {ret}, reverted.")
        return False
    return True


def abort_run(run_id: str, grace_sec: float = 0.4):
    """
    Cooperative-first abort for a running flow:
      1. Sets abort flag, unblocks pause & input gates, silences audio, cascades to children.
      2. Gives tracked threads up to `grace_sec` to exit cooperatively (clean locks/files).
      3. Falls back to `PyThreadState_SetAsyncExc` ONLY for threads still stuck after grace.
    """
    _aborted_runs.add(run_id)

    # Unblock any pause gate so paused flows exit immediately
    with _pause_lock:
        ev = _paused_runs.pop(run_id, None)
        for fid in [k for k, v in _paused_flows.items() if v == run_id]:
            _paused_flows.pop(fid, None)
        if ev is not None:
            ev.set()

    # Cascade: abort all child sub-runs first
    with _run_children_lock:
        children = set(_run_children.get(run_id, set()))
    for child_run_id in children:
        log.info(f"[Flows.Engine] ☠️ Cascade aborting child run '{child_run_id}' (parent={run_id})")
        abort_run(child_run_id, grace_sec=grace_sec)

    # Stop active audio immediately (no trailing SFX after stop)
    _silence_audio_playback()

    # Unblock any pending input gate so the thread can exit cleanly
    from .input_gate import _cancel_pending_input
    _cancel_pending_input(run_id)

    # Cooperative grace wait for tracked threads to unwind cleanly
    with _run_threads_lock:
        worker_objs = list(_run_worker_objs.get(run_id, ()))
        parent_obj = _run_thread_objs.get(run_id)
        cur_tid = threading.current_thread().ident
    all_objs = [t for t in worker_objs + ([parent_obj] if parent_obj else []) if t and t.ident != cur_tid]
    if all_objs and grace_sec > 0:
        deadline = time.monotonic() + float(grace_sec)
        for t in all_objs:
            rem = deadline - time.monotonic()
            if rem <= 0:
                break
            if t.is_alive():
                t.join(timeout=rem)

    # Last-resort forceful interrupt ONLY for threads that ignored cooperative abort
    with _run_threads_lock:
        worker_ids = list(_run_worker_threads.get(run_id, ()))
        parent_id = _run_threads.get(run_id)
        still_alive_workers = {t.ident for t in _run_worker_objs.get(run_id, ()) if t.is_alive()}
        parent_alive = bool(_run_thread_objs.get(run_id) and _run_thread_objs[run_id].is_alive())

    for wid in worker_ids:
        if wid == cur_tid:
            continue
        if wid in still_alive_workers or not all_objs:
            _inject_exception(wid, FlowAbortException)
            log.warning(f"[Flows.Engine] Force-killed unresponsive worker thread {wid} (run={run_id})")

    if parent_id is not None and parent_id != cur_tid and (parent_alive or not all_objs):
        _inject_exception(parent_id, FlowAbortException)
        log.warning(f"[Flows.Engine] Force-killed unresponsive parent thread {parent_id} (run={run_id})")


def is_run_aborted(run_id: str) -> bool:
    return run_id in _aborted_runs


def get_active_run(flow_id: str) -> Optional[str]:
    """Return the current run_id for flow_id, or None if not running."""
    with _active_runs_lock:
        return _active_runs.get(flow_id)


def _register_active_run(flow_id: str, run_id: str):
    cur_t = threading.current_thread()
    with _active_runs_lock:
        _active_runs[flow_id] = run_id
    with _run_threads_lock:
        _run_threads[run_id] = cur_t.ident
        _run_thread_objs[run_id] = cur_t


def _unregister_active_run(flow_id: str, run_id: str):
    with _active_runs_lock:
        if _active_runs.get(flow_id) == run_id:
            del _active_runs[flow_id]
    with _run_threads_lock:
        _run_threads.pop(run_id, None)
        _run_thread_objs.pop(run_id, None)
        _run_worker_threads.pop(run_id, None)
        _run_worker_objs.pop(run_id, None)
    with _pause_lock:
        ev = _paused_runs.pop(run_id, None)
        if ev is not None:
            ev.set()
        for fid in [k for k, v in _paused_flows.items() if v == run_id]:
            _paused_flows.pop(fid, None)
    _aborted_runs.discard(run_id)
    with _run_children_lock:
        _run_children.pop(run_id, None)
        for parent_children in _run_children.values():
            parent_children.discard(run_id)
    from .input_gate import _cancel_pending_input
    _cancel_pending_input(run_id)


def register_child_run(parent_run_id: str, child_run_id: str):
    """Link a child sub-run to its parent so abort_run() can cascade."""
    with _run_children_lock:
        if parent_run_id not in _run_children:
            _run_children[parent_run_id] = set()
        _run_children[parent_run_id].add(child_run_id)
    log.info(f"[Flows.Engine] 🔗 Registered child run '{child_run_id}' under parent '{parent_run_id}'")


def get_all_active_runs() -> Dict[str, str]:
    """Return a snapshot of all currently active {flow_id: run_id} pairs."""
    with _active_runs_lock:
        return dict(_active_runs)


def abort_all_runs() -> list:
    """Emergency panic-stop: abort every active flow run (and silence active SFX playback)."""
    snapshot = get_all_active_runs()
    stopped = []
    for fid, rid in snapshot.items():
        try:
            abort_run(rid)
            stopped.append({"flow_id": fid, "run_id": rid})
        except Exception as exc:
            log.error(f"[Flows.Engine] Failed aborting '{fid}' (run={rid}): {exc}")

    _silence_audio_playback()
    try:
        from .temporal_handlers import cancel_all_flow_timers
        cancel_all_flow_timers()
    except Exception:
        pass
    log.info(f"[Flows.Engine] 🛑 Panic Stop All executed — aborted {len(stopped)} active run(s).")
    return stopped
