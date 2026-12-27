"""
Hecos Flows — SSE Event Bus & Thread Abort
==========================================
Manages a lightweight pub/sub bus for streaming real-time execution events
to SSE clients, and provides cooperative & forceful thread-abort primitives.
"""

import ctypes
import threading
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
    """

    def __init__(self):
        self._queues: Dict[str, list] = {}
        self._lock = threading.Lock()

    def subscribe(self, run_id: str) -> list:
        with self._lock:
            if run_id not in self._queues:
                self._queues[run_id] = []
            return self._queues[run_id]

    def unsubscribe(self, run_id: str):
        # We no longer aggressively pop the queue here, because multiple clients 
        # (or reconnections) might need the history of the run.
        pass

    def emit(self, run_id: str, event: Dict[str, Any]):
        with self._lock:
            if run_id not in self._queues:
                self._queues[run_id] = []
            self._queues[run_id].append(event)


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
_run_worker_threads: Dict[str, set] = {}  # run_id → {parallel/timeout worker thread idents}
_run_threads_lock = threading.Lock()
_run_children: Dict[str, set] = {}        # parent_run_id → {child_run_ids}
_run_children_lock = threading.Lock()
_paused_runs: Dict[str, threading.Event] = {}  # run_id → Event (cleared while paused)
_paused_flows: Dict[str, str] = {}             # flow_id → run_id (for fast UI polling)
_pause_lock = threading.Lock()


def register_worker_thread(run_id: str, thread_id: Optional[int] = None) -> None:
    """Track a parallel or timeout worker thread so abort_run() kills it instantly."""
    tid = thread_id if thread_id is not None else threading.current_thread().ident
    if tid is None:
        return
    with _run_threads_lock:
        _run_worker_threads.setdefault(run_id, set()).add(tid)


def unregister_worker_thread(run_id: str, thread_id: Optional[int] = None) -> None:
    tid = thread_id if thread_id is not None else threading.current_thread().ident
    if tid is None:
        return
    with _run_threads_lock:
        workers = _run_worker_threads.get(run_id)
        if workers:
            workers.discard(tid)
            if not workers:
                _run_worker_threads.pop(run_id, None)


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


def abort_run(run_id: str):
    """Immediately kill a running flow, ALL its parallel/timeout worker threads, audio, and children."""
    _aborted_runs.add(run_id)

    # Unblock any pause gate so paused flows die immediately
    with _pause_lock:
        ev = _paused_runs.pop(run_id, None)
        for fid in [k for k, v in _paused_flows.items() if v == run_id]:
            _paused_flows.pop(fid, None)
        if ev is not None:
            ev.set()

    # ── Cascade: abort all child sub-runs first ────────────────────────────────
    with _run_children_lock:
        children = set(_run_children.get(run_id, set()))
    for child_run_id in children:
        log.info(f"[Flows.Engine] ☠️ Cascade aborting child run '{child_run_id}' (parent={run_id})")
        abort_run(child_run_id)

    # ── Kill ALL worker threads (parallel branches & timeout pools) ────────────
    with _run_threads_lock:
        worker_ids = list(_run_worker_threads.get(run_id, ()))
        parent_id = _run_threads.get(run_id)
    for wid in worker_ids:
        _inject_exception(wid, FlowAbortException)
        log.info(f"[Flows.Engine] ☠️ Killed worker thread {wid} (run={run_id})")

    # ── Kill the parent thread ─────────────────────────────────────────────────
    if parent_id is not None:
        _inject_exception(parent_id, FlowAbortException)
        log.info(f"[Flows.Engine] ☠️ Killed parent thread {parent_id} (run={run_id})")

    # ── Stop active audio immediately (no trailing SFX after kill) ─────────────
    _silence_audio_playback()

    # Unblock any pending input gate so the thread can exit cleanly
    from .input_gate import _cancel_pending_input
    _cancel_pending_input(run_id)


def is_run_aborted(run_id: str) -> bool:
    return run_id in _aborted_runs


def get_active_run(flow_id: str) -> Optional[str]:
    """Return the current run_id for flow_id, or None if not running."""
    with _active_runs_lock:
        return _active_runs.get(flow_id)


def _register_active_run(flow_id: str, run_id: str):
    with _active_runs_lock:
        _active_runs[flow_id] = run_id
    with _run_threads_lock:
        _run_threads[run_id] = threading.current_thread().ident


def _unregister_active_run(flow_id: str, run_id: str):
    with _active_runs_lock:
        if _active_runs.get(flow_id) == run_id:
            del _active_runs[flow_id]
    with _run_threads_lock:
        _run_threads.pop(run_id, None)
        _run_worker_threads.pop(run_id, None)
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
