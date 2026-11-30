"""Worker processes with a time limit.

Every check runs in a separate process that has imported sympy already. When a check does not
answer within its time limit, the process is killed and replaced, and the result is
``inconclusive`` with reason ``timeout``. A timeout is never a pass.
"""

from __future__ import annotations

import logging
import multiprocessing as mp
import queue
import resource
import threading
import time
from multiprocessing.connection import Connection
from collections.abc import Callable
from typing import Any

from .checks import verdict
from . import engine

log = logging.getLogger("verifier")

START_TIMEOUT_S = 60.0


def _worker_main(conn: Connection, memory_bytes: int) -> None:
    try:
        resource.setrlimit(resource.RLIMIT_AS, (memory_bytes, memory_bytes))
    except (ValueError, OSError):
        pass
    engine.run_check({"checker_spec": {"primitive": "number", "expected": 1}, "answer": 1})  # warm up imports
    conn.send("ready")
    while True:
        try:
            request, budget = conn.recv()
        except EOFError:
            return
        try:
            conn.send(engine.run_check(request, budget))
        except BaseException:  # noqa: BLE001 - report and keep serving
            conn.send({"status": "ok", "result": _failure("internal_error", "The check failed")})


def _failure(reason: str, message: str) -> dict[str, Any]:
    result = verdict(None, reason=reason, message=message)
    result.update(primitive="", source="cas", engine=engine.ENGINE, elapsed_ms=0.0)
    return result


class _Worker:
    def __init__(self, context: Any, memory_bytes: int, target: Callable[..., None]) -> None:
        parent, child = context.Pipe()
        self.conn: Connection = parent
        self.process = context.Process(target=target, args=(child, memory_bytes), daemon=True)
        self.process.start()
        child.close()

    def wait_ready(self, timeout: float) -> bool:
        return self.conn.poll(timeout) and self.conn.recv() == "ready"

    def kill(self) -> None:
        try:
            self.process.kill()
            self.process.join(2)
        finally:
            self.conn.close()


class WorkerPool:
    def __init__(
        self,
        size: int = 4,
        memory_mb: int = 2048,
        max_timeout_s: float = 10.0,
        worker_target: Callable[..., None] = _worker_main,
    ) -> None:
        self._target = worker_target
        self.size = size
        self.max_timeout_s = max_timeout_s
        self._memory = memory_mb * 1024 * 1024
        self._context = mp.get_context("spawn")
        self._idle: queue.Queue[_Worker] = queue.Queue()
        self._lock = threading.Lock()
        self._closed = False
        self.restarts = 0
        self._starting = 0

    # lifecycle ---------------------------------------------------------------------------

    def start(self) -> None:
        workers = [_Worker(self._context, self._memory, self._target) for _ in range(self.size)]
        for worker in workers:
            if not worker.wait_ready(START_TIMEOUT_S):
                worker.kill()
                raise RuntimeError("A verifier worker did not start")
            self._idle.put(worker)

    def close(self) -> None:
        self._closed = True
        while True:
            try:
                self._idle.get_nowait().kill()
            except queue.Empty:
                return

    def _replace(self) -> None:
        def start_one() -> None:
            with self._lock:
                self._starting += 1
            try:
                worker = _Worker(self._context, self._memory, self._target)
                if self._closed or not worker.wait_ready(START_TIMEOUT_S):
                    worker.kill()
                    return
                self._idle.put(worker)
            finally:
                with self._lock:
                    self._starting -= 1

        self.restarts += 1
        threading.Thread(target=start_one, daemon=True).start()

    @property
    def idle(self) -> int:
        return self._idle.qsize()

    # checks ------------------------------------------------------------------------------

    def run(self, request: dict[str, Any], timeout_s: float | None = None) -> dict[str, Any]:
        limit = min(timeout_s if timeout_s is not None else engine.DEFAULT_TIMEOUT_S, self.max_timeout_s)
        deadline = time.monotonic() + limit
        try:
            worker = self._idle.get(timeout=limit)
        except queue.Empty:
            return {"status": "ok", "result": _failure("busy", "No worker was free in time")}

        remaining = max(0.05, deadline - time.monotonic())
        try:
            # the soft limit inside the worker is a share of what is left
            worker.conn.send((request, remaining))
            if not worker.conn.poll(remaining + 0.15):
                worker.kill()
                self._replace()
                return {"status": "ok", "result": _failure("timeout", "The check used up its time")}
            response = worker.conn.recv()
        except (EOFError, OSError, BrokenPipeError):
            worker.kill()
            self._replace()
            return {"status": "ok", "result": _failure("internal_error", "The check failed")}
        self._idle.put(worker)
        return response
