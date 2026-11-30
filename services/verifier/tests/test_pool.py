"""Worker processes: a runaway check is stopped and is never a pass."""

from __future__ import annotations

import threading
import time
from collections.abc import Iterator
from typing import Any

import pytest

import hang_worker
from verifier.pool import WorkerPool

SIDE = 12
# 12 by 12 matrix of distinct symbols: its determinant takes far longer than any budget
HOSTILE = [["List", *[f"a{i}_{j}" for j in range(SIDE)]] for i in range(SIDE)]


def request(spec: dict[str, Any], answer: Any) -> dict[str, Any]:
    return {"checker_spec": spec, "answer": answer}


@pytest.fixture(scope="module")
def pool() -> Iterator[WorkerPool]:
    workers = WorkerPool(size=2)
    workers.start()
    yield workers
    workers.close()


@pytest.fixture
def hanging_pool() -> Iterator[WorkerPool]:
    workers = WorkerPool(size=1, worker_target=hang_worker.worker_main)
    workers.start()
    yield workers
    workers.close()


def test_a_check_returns_a_verdict(pool: WorkerPool) -> None:
    out = pool.run(request({"primitive": "number", "expected": 4}, ["Add", 2, 2]))
    assert out["status"] == "ok"
    assert out["result"]["verdict"] == "correct"
    assert out["result"]["source"] == "cas"


def test_a_runaway_computation_is_cut_off_inside_the_worker(pool: WorkerPool) -> None:
    started = time.perf_counter()
    out = pool.run(request({"primitive": "property", "predicate": "invertible"}, HOSTILE), timeout_s=0.8)
    elapsed = time.perf_counter() - started
    result = out["result"]
    assert result["verdict"] == "inconclusive"
    assert result["reason"] == "timeout"
    assert result["verdict"] != "correct"
    assert elapsed < 1.5
    # the worker survived and still answers
    assert pool.run(request({"primitive": "number", "expected": 1}, 1))["result"]["verdict"] == "correct"


def test_a_worker_that_cannot_be_interrupted_is_killed_and_replaced(hanging_pool: WorkerPool) -> None:
    started = time.perf_counter()
    out = hanging_pool.run(request({"primitive": "number", "expected": 1}, "hang"), timeout_s=0.4)
    assert time.perf_counter() - started < 1.0
    assert out["result"]["verdict"] == "inconclusive"
    assert out["result"]["reason"] == "timeout"
    assert hanging_pool.restarts == 1
    deadline = time.monotonic() + 30
    while hanging_pool.idle == 0 and time.monotonic() < deadline:
        time.sleep(0.05)
    again = hanging_pool.run(request({"primitive": "number", "expected": 1}, 1), timeout_s=2)
    assert again["result"]["verdict"] == "correct"


def test_a_crashing_worker_is_inconclusive_and_replaced(hanging_pool: WorkerPool) -> None:
    out = hanging_pool.run(request({"primitive": "number", "expected": 1}, "crash"), timeout_s=2)
    assert out["result"]["verdict"] == "inconclusive"
    assert out["result"]["reason"] == "internal_error"
    deadline = time.monotonic() + 30
    while hanging_pool.idle == 0 and time.monotonic() < deadline:
        time.sleep(0.05)
    assert hanging_pool.run(request({"primitive": "number", "expected": 2}, 2), timeout_s=2)["result"]["verdict"] == "correct"


def test_no_free_worker_in_time_is_reported_as_busy(hanging_pool: WorkerPool) -> None:
    blocker = threading.Thread(target=lambda: hanging_pool.run(request({"primitive": "number", "expected": 1}, "hang"), timeout_s=1.0))
    blocker.start()
    time.sleep(0.2)
    out = hanging_pool.run(request({"primitive": "number", "expected": 1}, 1), timeout_s=0.3)
    blocker.join()
    assert out["result"]["verdict"] == "inconclusive"
    assert out["result"]["reason"] == "busy"


def test_spec_errors_are_reported_separately(pool: WorkerPool) -> None:
    out = pool.run(request({"primitive": "unknown"}, 1))
    assert out["status"] == "spec_error"
