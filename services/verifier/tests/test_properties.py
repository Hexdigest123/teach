"""Property-based tests: equivalent forms are accepted, perturbed answers are rejected."""

from __future__ import annotations

from typing import Any

import sympy
from hypothesis import HealthCheck, assume, given, settings
from hypothesis import strategies as st

from helpers import check, mat_mj, to_mj, vecs_mj

SETTINGS = settings(max_examples=40, deadline=None, suppress_health_check=[HealthCheck.too_slow])

x, y = sympy.symbols("x y")
small = st.integers(min_value=-6, max_value=6)
nonzero = st.integers(min_value=-6, max_value=6).filter(lambda n: n != 0)


# -- expression ----------------------------------------------------------------------------


@st.composite
def unexpanded(draw: st.DrawFn) -> sympy.Expr:
    """A sum of products of linear factors, kept unexpanded."""
    terms = []
    for _ in range(draw(st.integers(1, 3))):
        factors = [
            sympy.Add(draw(nonzero) * x, draw(small) * y, draw(small), evaluate=False)
            for _ in range(draw(st.integers(1, 3)))
        ]
        terms.append(draw(nonzero) * sympy.Mul(*factors, evaluate=False))
    return sympy.Add(*terms, evaluate=False)


@SETTINGS
@given(unexpanded())
def test_expression_equivalent_forms_are_accepted(expr: sympy.Expr) -> None:
    spec = {"primitive": "expression", "expected": to_mj(sympy.expand(expr))}
    forms = [
        to_mj(sympy.expand(expr)),
        to_mj(expr),
        ["Add", to_mj(expr), ["Multiply", 0, "x"]],
        ["Subtract", ["Add", to_mj(expr), ["Power", "x", 2]], ["Power", "x", 2]],
        ["Multiply", 1, to_mj(sympy.expand(expr))],
    ]
    for form in forms:
        assert check(spec, form)["verdict"] == "correct", form


@SETTINGS
@given(unexpanded(), nonzero, st.sampled_from(["x", "y"]))
def test_expression_perturbed_answers_are_rejected(expr: sympy.Expr, delta: int, var: str) -> None:
    expanded = sympy.expand(expr)
    spec = {"primitive": "expression", "expected": to_mj(expanded)}
    for wrong in (
        sympy.expand(expanded + delta),
        sympy.expand(expanded + delta * sympy.Symbol(var)),
        sympy.expand(expanded * (1 + sympy.Rational(1, 7 * abs(delta)))) if expanded != 0 else expanded + delta,
    ):
        assume(sympy.expand(wrong - expanded) != 0)
        assert check(spec, to_mj(wrong))["verdict"] == "incorrect", wrong


@SETTINGS
@given(st.integers(-5, 5), st.integers(-5, 5))
def test_expression_trigonometric_identities(a: int, b: int) -> None:
    spec = {"primitive": "expression", "expected": ["Add", ["Multiply", a, ["Power", ["Sin", "x"], 2]], ["Multiply", a, ["Power", ["Cos", "x"], 2]], b]}
    assert check(spec, a + b)["verdict"] == "correct"
    assert check(spec, a + b + 1)["verdict"] == "incorrect"


# -- matrix --------------------------------------------------------------------------------


@st.composite
def int_matrices(draw: st.DrawFn, max_side: int = 4) -> sympy.Matrix:
    rows, cols = draw(st.integers(1, max_side)), draw(st.integers(1, max_side))
    return sympy.Matrix(rows, cols, draw(st.lists(small, min_size=rows * cols, max_size=rows * cols)))


@SETTINGS
@given(int_matrices(), st.data())
def test_matrix_equal_forms_accepted_and_perturbations_rejected(m: sympy.Matrix, data: st.DataObject) -> None:
    spec = {"primitive": "matrix", "expected": mat_mj(m)}
    rewritten = [[["Subtract", ["Add", to_mj(m[i, j]), "x"], "x"] for j in range(m.cols)] for i in range(m.rows)]
    assert check(spec, rewritten)["verdict"] == "correct"
    assert check(spec, ["Matrix", ["List", *[["List", *r] for r in mat_mj(m)]]])["verdict"] == "correct"

    i, j = data.draw(st.integers(0, m.rows - 1)), data.draw(st.integers(0, m.cols - 1))
    wrong = m.copy()
    wrong[i, j] += data.draw(nonzero)
    result = check(spec, mat_mj(wrong))
    assert result["verdict"] == "incorrect"
    assert result["details"]["wrong_entries"] == [[i, j]]
    if m.rows != m.cols:
        assert check(spec, mat_mj(m.T))["verdict"] == "incorrect"


# -- span ----------------------------------------------------------------------------------


@st.composite
def unimodular(draw: st.DrawFn, n: int) -> sympy.Matrix:
    u = sympy.eye(n)
    for _ in range(draw(st.integers(0, 6))):
        a, b = draw(st.integers(0, n - 1)), draw(st.integers(0, n - 1))
        if a != b:
            u[:, a] = u[:, a] + draw(st.integers(-3, 3)) * u[:, b]
        elif draw(st.booleans()):
            u[:, a] = -u[:, a]
    return u


@st.composite
def vector_lists(draw: st.DrawFn) -> list[sympy.Matrix]:
    n = draw(st.integers(2, 4))
    k = draw(st.integers(1, n))
    return [sympy.Matrix(draw(st.lists(small, min_size=n, max_size=n))) for _ in range(k)]


@SETTINGS
@given(vector_lists(), st.data())
def test_span_same_subspace_accepted_other_rejected(vectors: list[sympy.Matrix], data: st.DataObject) -> None:
    k, n = len(vectors), vectors[0].rows
    spec = {"primitive": "span", "expected": vecs_mj(vectors)}
    base = sympy.Matrix.hstack(*vectors)

    same = base * data.draw(unimodular(k))
    answer = [same[:, c] for c in range(k)]
    combination = base * sympy.Matrix(data.draw(st.lists(small, min_size=k, max_size=k)))
    assert check(spec, vecs_mj(answer))["verdict"] == "correct"
    assert check(spec, vecs_mj([*answer, combination]))["verdict"] == "correct"

    unit = sympy.zeros(n, 1)
    unit[data.draw(st.integers(0, n - 1))] = 1
    outside = base.rank() < sympy.Matrix.hstack(base, unit).rank()
    assume(outside)
    assert check(spec, vecs_mj([*vectors, unit]))["verdict"] == "incorrect"
    assert check(spec, vecs_mj([unit]))["verdict"] == "incorrect"
    if k > 1:
        reduced = [base[:, c] for c in range(1, k)]
        if sympy.Matrix.hstack(*reduced).rank() < base.rank():
            assert check(spec, vecs_mj(reduced))["verdict"] == "incorrect"


# -- eigenpairs ----------------------------------------------------------------------------


@st.composite
def diagonalisable(draw: st.DrawFn) -> tuple[sympy.Matrix, list[int], sympy.Matrix]:
    n = draw(st.integers(2, 3))
    values = draw(st.lists(st.integers(-5, 5), min_size=n, max_size=n, unique=True))
    p = draw(unimodular(n))
    return p * sympy.diag(*values) * p.inv(), values, p


@SETTINGS
@given(diagonalisable(), st.data())
def test_eigenpairs_any_scaling_accepted_perturbations_rejected(case: tuple[sympy.Matrix, list[int], sympy.Matrix], data: st.DataObject) -> None:
    a, values, p = case
    n = a.rows
    spec = {"primitive": "eigenpairs", "matrix": mat_mj(a)}
    scales = [data.draw(nonzero) for _ in range(n)]
    pairs: list[dict[str, Any]] = [{"value": values[i], "vectors": vecs_mj([p[:, i] * scales[i]])} for i in range(n)]
    shuffled = data.draw(st.permutations(pairs))
    assert check(spec, list(shuffled))["verdict"] == "correct"

    i = data.draw(st.integers(0, n - 1))
    wrong_value = [dict(q) for q in pairs]
    wrong_value[i]["value"] = values[i] + data.draw(nonzero)
    assert check(spec, wrong_value)["verdict"] == "incorrect"

    other = (i + 1) % n
    swapped = [dict(q) for q in pairs]
    swapped[i]["vectors"] = vecs_mj([p[:, other]])
    assert check(spec, swapped)["verdict"] == "incorrect"

    assert check(spec, [q for k, q in enumerate(pairs) if k != i])["verdict"] == "incorrect"

    shifted = p[:, i].copy()
    shifted[data.draw(st.integers(0, n - 1))] += data.draw(nonzero)
    is_still_eigen = (a * shifted - values[i] * shifted).is_zero_matrix and not shifted.is_zero_matrix
    assume(not is_still_eigen)
    broken = [dict(q) for q in pairs]
    broken[i]["vectors"] = vecs_mj([shifted])
    assert check(spec, broken)["verdict"] == "incorrect"
