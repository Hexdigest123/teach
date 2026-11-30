"""A typical computer-algebra check completes within the two-second budget of the check path.

Measured through the worker pool, so process hand-over is included. Run with ``-s`` to see the table.
"""

from __future__ import annotations

import statistics
import time
from collections.abc import Iterator
from typing import Any

import pytest

from verifier.pool import WorkerPool

BUDGET_S = 2.0
ROUNDS = 5

X = "x"
CASES: list[tuple[str, dict[str, Any], Any]] = [
    ("number surd", {"primitive": "number", "expected": ["Sqrt", 8]}, ["Multiply", 2, ["Sqrt", 2]]),
    ("expression polynomial", {"primitive": "expression", "expected": ["Power", ["Add", X, 1], 6]}, ["Add", ["Power", X, 6], ["Multiply", 6, ["Power", X, 5]], ["Multiply", 15, ["Power", X, 4]], ["Multiply", 20, ["Power", X, 3]], ["Multiply", 15, ["Power", X, 2]], ["Multiply", 6, X], 1]),
    ("expression trigonometric", {"primitive": "expression", "expected": ["Cos", ["Multiply", 2, X]]}, ["Subtract", ["Power", ["Cos", X], 2], ["Power", ["Sin", X], 2]]),
    ("expression wrong", {"primitive": "expression", "expected": ["Exp", ["Add", X, 1]]}, ["Multiply", 2, ["Exp", X]]),
    ("matrix 3x3", {"primitive": "matrix", "expected": [[1, 2, 3], [4, 5, 6], [7, 8, 10]]}, [[1, 2, 3], [4, 5, 6], [7, 8, 10]]),
    ("span", {"primitive": "span", "expected": [[1, 2, 3], [4, 5, 6]]}, [[5, 7, 9], [1, 2, 3]]),
    ("eigenpairs 3x3", {"primitive": "eigenpairs", "matrix": [[2, 0, 0], [1, 3, 0], [0, 1, 4]]}, [{"value": 2, "vectors": [[2, -2, 1]]}, {"value": 3, "vectors": [[0, 1, -1]]}, {"value": 4, "vectors": [[0, 0, 1]]}]),
    ("positive semidefinite 4x4", {"primitive": "property", "predicate": "positive_semidefinite"}, [[4, 1, 0, 0], [1, 4, 1, 0], [0, 1, 4, 1], [0, 0, 1, 4]]),
    ("gradient", {"primitive": "gradient", "function": ["Add", ["Multiply", ["Power", X, 2], "y"], ["Sin", ["Multiply", X, "y"]]], "variables": ["x", "y"]}, [["Add", ["Multiply", 2, X, "y"], ["Multiply", "y", ["Cos", ["Multiply", X, "y"]]]], ["Add", ["Power", X, 2], ["Multiply", X, ["Cos", ["Multiply", X, "y"]]]]]),
    ("steps equation chain", {"primitive": "steps", "kind": "equation", "expected": 3}, [["Equal", ["Add", ["Multiply", 2, X], 4], 10], ["Equal", ["Multiply", 2, X], 6], ["Equal", X, 3]]),
]


@pytest.fixture(scope="module")
def pool() -> Iterator[WorkerPool]:
    workers = WorkerPool(size=2)
    workers.start()
    yield workers
    workers.close()


def test_typical_checks_fit_the_budget(pool: WorkerPool) -> None:
    rows = []
    for name, spec, answer in CASES:
        samples = []
        for _ in range(ROUNDS):
            started = time.perf_counter()
            outcome = pool.run({"checker_spec": spec, "answer": answer}, timeout_s=BUDGET_S)
            samples.append(time.perf_counter() - started)
            assert outcome["result"]["verdict"] in ("correct", "incorrect"), (name, outcome)
        rows.append((name, statistics.median(samples) * 1000, max(samples) * 1000))
    print("\n{:<28}{:>12}{:>12}".format("check", "median ms", "max ms"))
    for name, median, worst in rows:
        print(f"{name:<28}{median:>12.1f}{worst:>12.1f}")
    assert max(worst for _, _, worst in rows) < BUDGET_S * 1000
