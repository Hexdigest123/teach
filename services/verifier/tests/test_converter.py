"""The converter accepts a fixed whitelist and rejects everything else with a message."""

from __future__ import annotations

import ast
from pathlib import Path
from typing import Any

import pytest
import sympy
from hypothesis import given, settings
from hypothesis import strategies as st

from helpers import check
from verifier.errors import ConversionError
from verifier.mathjson import OPERATORS, Converter, parse_decimal

SOURCE = Path(__file__).parent.parent / "src" / "verifier"


def convert(node: Any) -> Any:
    return Converter().expr(node)


def test_builds_expected_objects() -> None:
    x = sympy.Symbol("x")
    assert convert(["Add", "x", 1]) == x + 1
    assert convert(["Divide", 1, 2]) == sympy.Rational(1, 2)
    assert convert({"fn": ["Sqrt", {"sym": "x"}]}) == sympy.sqrt(x)
    assert convert({"num": "1.25"}) == sympy.Rational(5, 4)
    assert convert(["Power", "ExponentialE", "x"]) == sympy.exp(x)
    assert convert(["Log", 100]) == 2
    assert convert(["Ln", "ExponentialE"]) == 1
    assert convert(["Delimiter", ["Add", 1, 2]]) == 3


@settings(max_examples=200)
@given(st.from_regex(r"[A-Za-z][A-Za-z0-9]{0,12}", fullmatch=True).filter(lambda name: name not in OPERATORS))
def test_every_operator_outside_the_whitelist_is_rejected(name: str) -> None:
    with pytest.raises(ConversionError) as caught:
        convert([name, 1, 2])
    assert "not supported" in caught.value.message


@pytest.mark.parametrize(
    "node",
    [
        ["__import__", "os"],
        ["Eval", "1+1"],
        ["Sympify", "x"],
        ["Function", "f", "x"],
        ["Lambda", "x", "x"],
        ["Integrate", "x", "x"],
        ["Limit", "x", 0],
        ["Sum", "x", ["Limits", "x", 1, 3]],
        "__import__('os').system('true')",
        "x; y",
        "x.y",
        "lambda: 1",
        "x y",
        "1+1",
        "x**2",
        "'text'",
        '"text"',
        "",
        "a" * 40,
        "9x",
        "NaN",
        "ComplexInfinity",
        "PositiveInfinity",
        {"fn": "Add"},
        {"num": "1+1"},
        {"num": "0x10"},
        {"num": "1e999"},
        {"num": "1" * 200},
        {"sym": "x", "extra": 1},
        {"str": "x"},
        {"unknown": 1},
        [],
        [1, 2],
        [["Add", 1, 2]],
        True,
        None,
        float("inf"),
        float("nan"),
        10**200,
        ["Power", 9, ["Power", 9, ["Power", 9, 9]]],
        ["Power", 2, 10**9],
        ["Power", "x", 10**6],
        ["Power", 0, -1],
        ["Divide", 1, 0],
        ["Divide", 1, ["Subtract", 2, 2]],
        ["Rational", 1, 0],
        ["Rational", 1.5, 2],
        ["Factorial", 10**6],
        ["Add"],
        ["Sin", 1, 2],
        ["Log", 5, 1],
        ["List", 1, 2],
        ["Matrix", ["List", ["List", 1]]],
    ],
)
def test_hostile_or_unsupported_nodes_are_rejected(node: Any) -> None:
    with pytest.raises(ConversionError) as caught:
        convert(node)
    assert caught.value.message


def test_depth_and_size_are_limited() -> None:
    deep: Any = "x"
    for _ in range(80):
        deep = ["Negate", deep]
    with pytest.raises(ConversionError, match="nested too deeply"):
        convert(deep)
    wide = ["Add", *[["Add", *["x"] * 100] for _ in range(20)]]
    with pytest.raises(ConversionError, match="too large"):
        convert(wide)


def test_rejection_message_names_the_path() -> None:
    with pytest.raises(ConversionError) as caught:
        convert(["Add", 1, ["Multiply", 2, ["Frobnicate", "x"]]])
    assert caught.value.path == ("Add", "Multiply", "Frobnicate") or "Frobnicate" in caught.value.path


def test_checks_report_rejections_as_invalid_answer_not_as_a_verdict() -> None:
    result = check({"primitive": "expression", "expected": "x"}, ["Eval", "x"])
    assert result["verdict"] == "inconclusive"
    assert result["reason"] == "invalid_answer"
    assert "'Eval' is not supported" in result["message"]


def test_assumptions_are_whitelisted() -> None:
    with pytest.raises(ConversionError):
        Converter({"x": ["__class__"]})
    with pytest.raises(ConversionError):
        Converter({"x y": ["positive"]})


def test_decimal_literals_are_exact() -> None:
    assert parse_decimal("0.1") + parse_decimal("0.2") == parse_decimal("0.3")
    assert parse_decimal("-1.5e2") == -150
    assert parse_decimal(".5") == sympy.Rational(1, 2)
    for bad in ("", ".", "1e", "e5", "1.2.3", "١٢"):
        with pytest.raises(ConversionError):
            parse_decimal(bad)


def test_no_text_is_ever_evaluated_as_python() -> None:
    forbidden_calls = {"sympify", "parse_expr", "parse_latex", "eval", "exec", "compile", "__import__", "system", "Popen", "loads"}
    offenders: list[str] = []
    for path in SOURCE.glob("*.py"):
        for node in ast.walk(ast.parse(path.read_text())):
            if isinstance(node, ast.Call):
                target = node.func
                name = target.id if isinstance(target, ast.Name) else target.attr if isinstance(target, ast.Attribute) else ""
                is_regex = isinstance(target, ast.Attribute) and isinstance(target.value, ast.Name) and target.value.id == "re"
                if name in forbidden_calls and not is_regex and not (path.name == "app.py" and name == "loads"):
                    offenders.append(f"{path.name}:{node.lineno}:{name}")
            if isinstance(node, (ast.Import, ast.ImportFrom)):
                module = getattr(node, "module", None) or ""
                names = [alias.name for alias in node.names]
                if "sympy.parsing" in module or any("sympy.parsing" in n or n in ("pickle", "subprocess") or (n == "os" and path.name != "app.py") for n in names):
                    offenders.append(f"{path.name}:{node.lineno}:import")
    assert offenders == []
