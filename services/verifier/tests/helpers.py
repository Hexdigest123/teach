"""Shared helpers: run a check in-process and build MathJSON from sympy objects."""

from __future__ import annotations

from typing import Any

import sympy

from verifier import engine


def check(spec: dict[str, Any], answer: Any, budget: float = 3.0) -> dict[str, Any]:
    """Run one check in this process. A bad specification raises, so tests cannot hide it."""
    outcome = engine.run_check({"checker_spec": spec, "answer": answer}, budget)
    if outcome["status"] != "ok":
        raise AssertionError(f"specification rejected: {outcome['message']}")
    return outcome["result"]


def to_mj(e: Any) -> Any:
    """MathJSON for a sympy expression (the shapes the tests generate)."""
    if isinstance(e, sympy.Integer):
        return int(e)
    if isinstance(e, sympy.Rational):
        return ["Rational", int(e.p), int(e.q)]
    if isinstance(e, sympy.Symbol):
        return e.name
    if isinstance(e, sympy.Add):
        return ["Add", *[to_mj(a) for a in e.args]]
    if isinstance(e, sympy.Mul):
        return ["Multiply", *[to_mj(a) for a in e.args]]
    if isinstance(e, sympy.Pow):
        return ["Power", to_mj(e.base), to_mj(e.exp)]
    raise TypeError(f"cannot serialise {e!r}")


def mat_mj(m: sympy.Matrix) -> list[list[Any]]:
    return [[to_mj(m[i, j]) for j in range(m.cols)] for i in range(m.rows)]


def vecs_mj(vectors: list[sympy.Matrix]) -> list[list[Any]]:
    return [[to_mj(v[i]) for i in range(v.rows)] for v in vectors]
