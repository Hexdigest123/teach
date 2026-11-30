"""Golden suite: for every primitive, answers that must be accepted and answers that must be rejected."""

from __future__ import annotations

from typing import Any

import pytest

from helpers import check

X, Y = "x", "y"
sq = lambda a: ["Power", a, 2]  # noqa: E731


def mat(*rows: list[Any]) -> list[Any]:
    return [list(r) for r in rows]


# Each case: (id, spec, accepted answers, rejected answers)
GOLDEN: list[tuple[str, dict[str, Any], list[Any], list[Any]]] = [
    (
        "number-rational",
        {"primitive": "number", "expected": ["Rational", 1, 3]},
        [["Divide", 1, 3], ["Rational", 2, 6], ["Divide", ["Negate", 1], ["Negate", 3]], ["Power", 3, -1], ["Divide", 100, 300]],
        [0.333, 0.33333333, ["Divide", 1, 2], 1, ["Rational", 1, 4], 0],
    ),
    (
        "number-surd",
        {"primitive": "number", "expected": ["Sqrt", 2]},
        [["Power", 2, ["Rational", 1, 2]], ["Divide", 2, ["Sqrt", 2]], ["Multiply", ["Sqrt", 2], 1], ["Sqrt", 2]],
        [1.41421356, 1.4142, ["Sqrt", 3], ["Multiply", 2, ["Sqrt", 2]]],
    ),
    (
        "number-decimal-literal",
        {"primitive": "number", "expected": ["Rational", 1, 2]},
        [0.5, "0.5", {"num": "0.50"}, ["Divide", 3, 6]],
        [0.51, 0.4999, "0.5000001"],
    ),
    (
        "number-tolerance",
        {"primitive": "number", "expected": ["Divide", 1, 3], "tolerance": {"abs": 0.005}},
        [0.33, 0.334, ["Divide", 1, 3], 0.3333333],
        [0.3, 0.34, 1],
    ),
    (
        "number-relative-tolerance",
        {"primitive": "number", "expected": 1000, "tolerance": {"rel": 0.01}},
        [1000, 1005, 995.5],
        [1011, 980, 0],
    ),
    (
        "number-form-fraction",
        {"primitive": "number", "expected": ["Rational", 1, 2], "form": "fraction"},
        [["Rational", 1, 2], ["Divide", 1, 2]],
        [0.5, ["Divide", 2, 4], ["Divide", 1, 3]],
    ),
    (
        "number-form-decimal",
        {"primitive": "number", "expected": ["Rational", 1, 4], "form": "decimal", "decimal_places": 2},
        [0.25, "0.25"],
        [0.3, "0.250", ["Rational", 1, 4], 0.26],
    ),
    (
        "probability",
        {"primitive": "probability", "expected": ["Rational", 1, 4]},
        [0.25, ["Rational", 1, 4], ["Divide", 25, 100]],
        [0.3, 1.25, ["Rational", 1, 3], -0.25],
    ),
    (
        "expression-polynomial",
        {"primitive": "expression", "expected": ["Multiply", ["Subtract", X, 1], ["Add", X, 1]]},
        [["Subtract", sq(X), 1], ["Multiply", ["Add", X, 1], ["Subtract", X, 1]], ["Add", sq(X), -1], ["Subtract", ["Multiply", X, X], 1]],
        [["Add", sq(X), 1], ["Add", ["Subtract", sq(X), 1], ["Rational", 1, 1000]], ["Multiply", 2, ["Subtract", sq(X), 1]], X, 0],
    ),
    (
        "expression-trig",
        {"primitive": "expression", "expected": ["Sin", ["Multiply", 2, X]]},
        [["Multiply", 2, ["Sin", X], ["Cos", X]], ["Sin", ["Add", X, X]]],
        [["Multiply", 2, ["Sin", X]], ["Cos", ["Multiply", 2, X]], ["Sin", X]],
    ),
    (
        "expression-logarithm-assumptions",
        {"primitive": "expression", "expected": ["Ln", ["Multiply", "a", "b"]], "assumptions": {"a": ["positive"], "b": ["positive"]}},
        [["Add", ["Ln", "a"], ["Ln", "b"]]],
        [["Multiply", ["Ln", "a"], ["Ln", "b"]], ["Ln", "a"]],
    ),
    (
        "expression-logarithm-without-assumptions",
        {"primitive": "expression", "expected": ["Ln", ["Multiply", "a", "b"]]},
        [["Ln", ["Multiply", "b", "a"]]],
        [["Add", ["Ln", "a"], ["Ln", "b"]]],
    ),
    (
        "expression-form-expanded",
        {"primitive": "expression", "expected": ["Add", sq(X), ["Multiply", 2, X], 1], "form": "expanded"},
        [["Add", sq(X), ["Multiply", 2, X], 1], ["Add", 1, X, X, sq(X)]],
        [sq(["Add", X, 1]), ["Add", sq(X), 1]],
    ),
    (
        "expression-form-factored",
        {"primitive": "expression", "expected": ["Multiply", ["Subtract", X, 1], ["Add", X, 1]], "form": "factored"},
        [["Multiply", ["Add", X, 1], ["Subtract", X, 1]]],
        [["Subtract", sq(X), 1], ["Add", sq(X), 1]],
    ),
    (
        "expression-equation",
        {"primitive": "expression", "expected": ["Equal", ["Add", ["Multiply", 2, X], 4], 6]},
        [["Equal", ["Add", X, 2], 3], ["Equal", X, 1], ["Equal", 6, ["Add", ["Multiply", 2, X], 4]]],
        [["Equal", X, 2], ["Equal", ["Add", X, 2], 4], ["Less", X, 1]],
    ),
    (
        "expression-variables",
        {"primitive": "expression", "expected": ["Multiply", 2, X], "variables": ["x"]},
        [["Add", X, X], ["Multiply", X, 2]],
        [["Multiply", 2, Y], ["Add", X, Y]],
    ),
    (
        "function-piecewise",
        {"primitive": "function", "expected": ["Which", ["Less", X, 0], ["Negate", X], "True", X], "domain": {"x": [-4, 4]}},
        [["Abs", X], ["Sqrt", sq(X)], ["Which", ["GreaterEqual", X, 0], X, "True", ["Negate", X]]],
        [X, ["Negate", X], sq(X)],
    ),
    (
        "function-on-domain",
        {"primitive": "function", "expected": X, "domain": {"x": [1, 5]}},
        [["Sqrt", sq(X)], X],
        [["Negate", X], sq(X)],
    ),
    (
        "number-set",
        {"primitive": "number_set", "expected": [1, 3]},
        [[3, 1], [["Divide", 6, 2], 1], [1, 3, 3], [1.0, 3.0]],
        [[1], [1, 2], [1, 3, 5], [1, -3], [], [3, 3]],
    ),
    (
        "expression-set",
        {"primitive": "expression_set", "expected": [["Add", X, 1], ["Subtract", X, 1]]},
        [[["Subtract", X, 1], ["Subtract", X, -1]], [["Add", 1, X], ["Add", X, -1]]],
        [[["Add", X, 1]], [["Add", X, 1], ["Add", X, 2]], [["Add", X, 1], ["Subtract", X, 1], X]],
    ),
    (
        "set-equal-alias",
        {"primitive": "set_equal", "element": "number", "tolerance": "exact", "expected": [2, 5]},
        [[5, 2]],
        [[2, 4]],
    ),
    (
        "interval-union",
        {"primitive": "interval", "expected": [{"lo": 0, "hi": 1, "hi_closed": False}, {"lo": 2, "hi": "PositiveInfinity", "lo_closed": False}]},
        [
            [{"lo": 0, "hi": 1, "hi_closed": False}, {"lo": 2, "hi": "PositiveInfinity", "lo_closed": False}],
            [{"lo": 2, "hi": "PositiveInfinity", "lo_closed": False}, {"lo": 0, "hi": 0.5}, {"lo": 0.5, "hi": 1, "lo_closed": False, "hi_closed": False}],
            [{"lo": 0, "hi": ["Divide", 2, 2], "hi_closed": False}, {"lo": 2, "hi": "PositiveInfinity", "lo_closed": False}],
        ],
        [
            [{"lo": 0, "hi": 1}, {"lo": 2, "hi": "PositiveInfinity", "lo_closed": False}],
            [{"lo": 0, "hi": 1, "hi_closed": False, "lo_closed": False}, {"lo": 2, "hi": "PositiveInfinity", "lo_closed": False}],
            [{"lo": 0, "hi": 1, "hi_closed": False}],
            [{"lo": 0, "hi": 1, "hi_closed": False}, {"lo": 2, "hi": 3}],
        ],
    ),
    (
        "interval-surd-endpoints",
        {"primitive": "interval", "expected": [{"lo": "NegativeInfinity", "hi": ["Sqrt", 8], "hi_closed": True}]},
        [[{"lo": "NegativeInfinity", "hi": ["Multiply", 2, ["Sqrt", 2]]}]],
        [[{"lo": "NegativeInfinity", "hi": 2.8}], [{"lo": "NegativeInfinity", "hi": ["Sqrt", 8], "hi_closed": False}]],
    ),
    (
        "matrix",
        {"primitive": "matrix", "expected": mat([1, 2], [3, 4])},
        [mat([1, 2], [3, 4]), ["Matrix", ["List", ["List", 1, 2], ["List", 3, 4]]], mat([["Divide", 2, 2], 2], [3, ["Multiply", 2, 2]]), ["List", ["List", 1, 2], ["List", 3, 4]]],
        [mat([1, 2], [3, 5]), mat([1, 3], [2, 4]), mat([1, 2]), mat([1, 2, 0], [3, 4, 0]), mat([0, 0], [0, 0])],
    ),
    (
        "matrix-symbolic",
        {"primitive": "matrix", "expected": mat([["Add", X, 1], 0], [0, ["Multiply", 2, X]])},
        [mat([["Add", 1, X], 0], [0, ["Add", X, X]])],
        [mat([["Add", 1, X], 0], [0, ["Multiply", 3, X]])],
    ),
    (
        "matrix-tolerance",
        {"primitive": "matrix", "expected": mat([1, 2], [3, 4]), "tolerance": {"abs": 0.01}},
        [mat([1.001, 2], [3, 3.999])],
        [mat([1.1, 2], [3, 4])],
    ),
    (
        "span",
        {"primitive": "span", "expected": [[1, 0, 0], [0, 1, 0]]},
        [[[1, 1, 0], [1, -1, 0]], [[1, 0, 0], [0, 1, 0], [2, 3, 0]], [[0, 5, 0], [7, 0, 0]], [[1, 0, 0], [0, 1, 0]]],
        [[[1, 0, 0]], [[1, 0, 0], [0, 0, 1]], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[1, 0], [0, 1]], [], [[0, 0, 0]]],
    ),
    (
        "span-zero-subspace",
        {"primitive": "span", "expected": [[0, 0]]},
        [[[0, 0]], [], [[0, 0], [0, 0]]],
        [[[1, 0]]],
    ),
    (
        "basis",
        {"primitive": "basis", "target": [[1, 0, 0], [0, 1, 0], [1, 1, 0]]},
        [[[1, 0, 0], [0, 1, 0]], [[1, 1, 0], [1, -1, 0]], [[2, 0, 0], [0, 3, 0]]],
        [[[1, 0, 0], [0, 1, 0], [1, 1, 0]], [[1, 0, 0]], [[1, 0, 0], [0, 0, 1]], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[1, 0, 0], [2, 0, 0]]],
    ),
    (
        "eigenpairs-distinct",
        {"primitive": "eigenpairs", "matrix": mat([4, 1], [2, 3])},
        [
            [{"value": 5, "vectors": [[1, 1]]}, {"value": 2, "vectors": [[1, -2]]}],
            [{"value": 2, "vectors": [[-3, 6]]}, {"value": 5, "vectors": [[7, 7]]}],
            [{"value": 5, "vector": [["Rational", 1, 2], ["Rational", 1, 2]]}, {"value": ["Subtract", 3, 1], "vectors": [[2, -4]]}],
        ],
        [
            [{"value": 5, "vectors": [[1, 2]]}, {"value": 2, "vectors": [[1, -2]]}],
            [{"value": 5, "vectors": [[1, 1]]}],
            [{"value": 5, "vectors": [[0, 0]]}, {"value": 2, "vectors": [[1, -2]]}],
            [{"value": 5, "vectors": [[1, 1]]}, {"value": 3, "vectors": [[1, -2]]}],
            [{"value": 5, "vectors": [[1, 1]]}, {"value": 5, "vectors": [[2, 2]]}],
            [{"value": 5, "vectors": [[1, 1]]}, {"value": 2, "vectors": [[1, -2]]}, {"value": 7, "vectors": [[1, 1]]}],
        ],
    ),
    (
        "eigenpairs-repeated",
        {"primitive": "eigenpairs", "matrix": mat([2, 0], [0, 2])},
        [[{"value": 2, "vectors": [[1, 0], [0, 1]]}], [{"value": 2, "vectors": [[1, 1], [1, -1]], "multiplicity": 2}]],
        [[{"value": 2, "vectors": [[1, 0]]}], [{"value": 2, "vectors": [[1, 0], [2, 0]]}], [{"value": 2, "vectors": [[1, 0], [0, 1]], "multiplicity": 1}]],
    ),
    (
        "eigenpairs-defective",
        {"primitive": "eigenpairs", "matrix": mat([2, 1], [0, 2])},
        [[{"value": 2, "vectors": [[1, 0]], "multiplicity": 2}], [{"value": 2, "vectors": [[5, 0]]}]],
        [[{"value": 2, "vectors": [[0, 1]]}], [{"value": 2, "vectors": [[1, 0]], "multiplicity": 1}], [{"value": 2, "vectors": [[1, 0], [0, 1]]}]],
    ),
    (
        "eigenpairs-complex",
        {"primitive": "eigenpairs", "matrix": mat([0, -1], [1, 0])},
        [[{"value": "ImaginaryUnit", "vectors": [[1, ["Negate", "ImaginaryUnit"]]]}, {"value": ["Negate", "ImaginaryUnit"], "vectors": [[1, "ImaginaryUnit"]]}]],
        [[{"value": "ImaginaryUnit", "vectors": [[1, "ImaginaryUnit"]]}, {"value": ["Negate", "ImaginaryUnit"], "vectors": [[1, "ImaginaryUnit"]]}], [{"value": 1, "vectors": [[1, 0]]}]],
    ),
    (
        "eigenpairs-one-vector-is-enough-when-incomplete",
        {"primitive": "eigenpairs", "matrix": mat([2, 0], [0, 2]), "complete": False},
        [[{"value": 2, "vectors": [[1, 0]]}]],
        [[{"value": 2, "vectors": [[0, 0]]}]],
    ),
    (
        "factorisation-diagonalisation",
        {"primitive": "factorisation", "target": mat([2, 1], [1, 2]), "factors": ["invertible", "diagonal", "invertible"]},
        [
            [mat([1, 1], [1, -1]), mat([3, 0], [0, 1]), mat([["Rational", 1, 2], ["Rational", 1, 2]], [["Rational", 1, 2], ["Rational", -1, 2]])],
            [mat([1, 1], [-1, 1]), mat([1, 0], [0, 3]), mat([["Rational", 1, 2], ["Rational", -1, 2]], [["Rational", 1, 2], ["Rational", 1, 2]])],
        ],
        [
            [mat([1, 1], [1, -1]), mat([3, 1], [0, 1]), mat([["Rational", 1, 2], ["Rational", 1, 2]], [["Rational", 1, 2], ["Rational", -1, 2]])],
            [mat([1, 1], [1, -1]), mat([1, 0], [0, 3]), mat([["Rational", 1, 2], ["Rational", 1, 2]], [["Rational", 1, 2], ["Rational", -1, 2]])],
            [mat([1, 1], [1, 1]), mat([3, 0], [0, 1]), mat([1, 0], [0, 1])],
            [mat([2, 1], [1, 2])],
        ],
    ),
    (
        "property-orthonormal",
        {"primitive": "property", "predicate": "orthonormal"},
        [[[1, 0], [0, 1]], [[["Divide", ["Sqrt", 2], 2], ["Divide", ["Sqrt", 2], 2]], [["Negate", ["Divide", ["Sqrt", 2], 2]], ["Divide", ["Sqrt", 2], 2]]], [[1, 0, 0]]],
        [[[1, 1], [0, 1]], [[1, 0], [1, 0]], [[2, 0]]],
    ),
    (
        "property-positive-semidefinite",
        {"primitive": "property", "predicate": "positive_semidefinite"},
        [mat([2, -1], [-1, 2]), mat([1, 1], [1, 1]), mat([0, 0], [0, 0])],
        [mat([1, 2], [2, 1]), mat([1, 0], [1, 1]), mat([-1, 0], [0, 1])],
    ),
    (
        "property-positive-definite",
        {"primitive": "property", "predicate": "positive_definite"},
        [mat([2, -1], [-1, 2])],
        [mat([1, 1], [1, 1]), mat([1, 2], [2, 1])],
    ),
    (
        "property-stochastic",
        {"primitive": "property", "predicate": "stochastic"},
        [mat([["Rational", 1, 2], ["Rational", 1, 2]], [0, 1]), mat([0.5, 0.5], [0.25, 0.75])],
        [mat([0.5, 0.6], [0.5, 0.5]), mat([-0.5, 1.5], [0.5, 0.5]), mat([0.5, 0.5], [0.5, 0.4])],
    ),
    (
        "property-others",
        {"primitive": "property", "predicate": "orthogonal_matrix"},
        [mat([0, 1], [-1, 0]), mat([1, 0], [0, 1])],
        [mat([1, 1], [0, 1]), mat([2, 0], [0, 2])],
    ),
    (
        "distribution-normal",
        {"primitive": "distribution", "expected": {"family": "normal", "params": {"mean": 0, "variance": 4}}},
        [{"family": "normal", "params": {"mean": 0, "variance": 4}}, {"family": "normal", "params": {"mu": 0, "sd": 2}}, {"family": "normal", "params": {"mean": ["Subtract", 1, 1], "sigma": 2}}],
        [{"family": "normal", "params": {"mean": 0, "sd": 4}}, {"family": "normal", "params": {"mean": 1, "sd": 2}}, {"family": "exponential", "params": {"rate": 2}}],
    ),
    (
        "distribution-exponential",
        {"primitive": "distribution", "expected": {"family": "exponential", "params": {"rate": 2}}},
        [{"family": "exponential", "params": {"scale": ["Rational", 1, 2]}}, {"family": "exponential", "params": {"lambda": 2}}],
        [{"family": "exponential", "params": {"scale": 2}}, {"family": "poisson", "params": {"lambda": 2}}],
    ),
    (
        "gradient",
        {"primitive": "gradient", "function": ["Add", ["Multiply", sq(X), Y], ["Sin", Y]], "variables": ["x", "y"]},
        [[["Multiply", 2, X, Y], ["Add", sq(X), ["Cos", Y]]], [[["Multiply", 2, X, Y]], [["Add", ["Cos", Y], sq(X)]]]],
        [[["Multiply", 2, X, Y], sq(X)], [["Multiply", X, Y], ["Add", sq(X), ["Cos", Y]]], [["Add", sq(X), ["Cos", Y]], ["Multiply", 2, X, Y]], [1, 2, 3]],
    ),
    (
        "gradient-hessian",
        {"primitive": "gradient", "function": ["Add", sq(X), ["Multiply", X, Y]], "variables": ["x", "y"], "shape": "hessian"},
        [mat([2, 1], [1, 0])],
        [mat([2, 0], [0, 0]), mat([2, 1])],
    ),
    (
        "gradient-jacobian",
        {"primitive": "gradient", "function": [["Multiply", X, Y], ["Add", X, Y]], "variables": ["x", "y"], "shape": "jacobian"},
        [[["List", Y, X], ["List", 1, 1]]],
        [[["List", X, Y], ["List", 1, 1]]],
    ),
    (
        "steps-expression-chain",
        {"primitive": "steps", "kind": "expression", "expected": ["Add", sq(X), ["Multiply", 2, X], 1]},
        [
            [sq(["Add", X, 1]), ["Multiply", ["Add", X, 1], ["Add", X, 1]], ["Add", sq(X), ["Multiply", 2, X], 1]],
            [["Add", sq(X), ["Multiply", 2, X], 1]],
        ],
        [
            [sq(["Add", X, 1]), ["Add", sq(X), 1]],
            [sq(["Add", X, 1]), ["Add", sq(X), ["Multiply", 2, X], 1], ["Add", sq(X), ["Multiply", 3, X], 1]],
        ],
    ),
    (
        "steps-equation-chain",
        {"primitive": "steps", "kind": "equation", "expected": 3},
        [
            [["Equal", ["Add", ["Multiply", 2, X], 4], 10], ["Equal", ["Multiply", 2, X], 6], ["Equal", X, 3]],
            [["Equal", ["Add", ["Multiply", 2, X], 4], 10], ["Equal", X, 3]],
        ],
        [
            [["Equal", ["Add", ["Multiply", 2, X], 4], 10], ["Equal", ["Multiply", 2, X], 14], ["Equal", X, 7]],
            [["Equal", ["Add", ["Multiply", 2, X], 4], 10], ["Equal", ["Multiply", 2, X], 6], ["Equal", X, 2]],
        ],
    ),
    (
        "choice-single",
        {"primitive": "choice", "expected": "b"},
        ["b", ["b"]],
        ["a", ["a", "b"], [], ["c"]],
    ),
    (
        "choice-multiple",
        {"primitive": "choice", "expected": ["a", "c"]},
        [["c", "a"], ["a", "c"]],
        [["a"], ["a", "b", "c"], ["b"], []],
    ),
    (
        "ordering",
        {"primitive": "ordering", "expected": ["p1", "p2", "p3"]},
        [["p1", "p2", "p3"]],
        [["p2", "p1", "p3"], ["p3", "p2", "p1"], ["p1", "p2"]],
    ),
    (
        "gaps",
        {"primitive": "gaps", "expected": ["injective", ["surjective", "onto"], "2"]},
        [["injective", "surjective", "2"], ["Injective", "onto", 2], ["  injective ", "ONTO", "2"]],
        [["surjective", "injective", "2"], ["injective", "surjective", "3"], ["injective", "", "2"]],
    ),
    (
        "code-io",
        {"primitive": "code_io", "expected": [3, [1.0, 2.5], {"a": "x", "ok": True}, None, "text"]},
        [[3, [1.0000000001, 2.5], {"a": "x", "ok": True}, None, "text"]],
        [[4, [1.0, 2.5], {"a": "x", "ok": True}, None, "text"], [3, [1.0, 2.6], {"a": "x", "ok": True}, None, "text"], [3, [1.0, 2.5], {"a": "x", "ok": 1}, None, "text"], [3, [1.0, 2.5], {"a": "x", "ok": True}, 0, "text"], [3, [1.0, 2.5]], [3, [1.0, 2.5], {"error": "boom"}, None, "text"]],
    ),
]


def _cases() -> list[Any]:
    cases = []
    for name, spec, accepted, rejected in GOLDEN:
        for i, answer in enumerate(accepted):
            cases.append(pytest.param(spec, answer, "correct", id=f"{name}-accept-{i}"))
        for i, answer in enumerate(rejected):
            cases.append(pytest.param(spec, answer, "incorrect", id=f"{name}-reject-{i}"))
    return cases


@pytest.mark.parametrize(("spec", "answer", "expected"), _cases())
def test_golden(spec: dict[str, Any], answer: Any, expected: str) -> None:
    result = check(spec, answer)
    assert result["verdict"] == expected, result


def test_every_primitive_has_a_golden_case() -> None:
    from verifier.engine import PRIMITIVES

    covered = {spec["primitive"] for _, spec, _, _ in GOLDEN}
    covered |= {"number_set", "expression_set"} if "set_equal" in covered else set()
    assert set(PRIMITIVES) - covered == set()
