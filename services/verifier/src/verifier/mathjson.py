"""MathJSON to sympy, with a fixed whitelist.

Nothing here parses text with sympy's parsers, which evaluate their input as Python. The
converter walks a JSON tree, accepts a fixed list of operators and builds sympy objects
through their constructors. Every other node is rejected with a message the learner can act on.

Accepted node forms (the subset of MathJSON that the math editor produces):

- a JSON number, or a string or ``{"num": "..."}`` that spells a decimal number
- a string or ``{"sym": "x"}``: a symbol; ``Pi``, ``ExponentialE`` and ``ImaginaryUnit`` are constants
- ``["Head", arg, ...]`` or ``{"fn": ["Head", arg, ...]}``

``Log`` with one argument is the base 10 logarithm and ``Ln`` the natural logarithm, as in the
Compute Engine that sits behind the math editor.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping, Sequence
from fractions import Fraction
from typing import Any

import sympy
from sympy import Rational, S, Symbol

from .errors import ConversionError

MAX_DEPTH = 48
MAX_NODES = 1500
MAX_DIGITS = 120
MAX_EXPONENT_10 = 120
MAX_SYMBOLIC_EXPONENT = 10_000
MAX_POWER_BITS = 50_000
MAX_FACTORIAL = 200
MAX_MATRIX_SIDE = 12

_NUMBER = re.compile(r"([+-]?)([0-9]*)(?:\.([0-9]*))?(?:[eE]([+-]?[0-9]+))?")
_SYMBOL = re.compile(r"[A-Za-z][A-Za-z0-9_]{0,31}")

ASSUMPTIONS = {
    "real": "real",
    "positive": "positive",
    "negative": "negative",
    "nonnegative": "nonnegative",
    "nonpositive": "nonpositive",
    "nonzero": "nonzero",
    "integer": "integer",
    "rational": "rational",
}

CONSTANTS: dict[str, sympy.Expr] = {
    "Pi": S.Pi,
    "ExponentialE": S.Exp1,
    "ImaginaryUnit": S.ImaginaryUnit,
}

_INFINITY = {"PositiveInfinity": S.Infinity, "NegativeInfinity": S.NegativeInfinity}

_UNARY: dict[str, Callable[[Any], Any]] = {
    "Sin": sympy.sin,
    "Cos": sympy.cos,
    "Tan": sympy.tan,
    "Cot": sympy.cot,
    "Sec": sympy.sec,
    "Csc": sympy.csc,
    "Arcsin": sympy.asin,
    "Arccos": sympy.acos,
    "Arctan": sympy.atan,
    "Arccot": sympy.acot,
    "Sinh": sympy.sinh,
    "Cosh": sympy.cosh,
    "Tanh": sympy.tanh,
    "Arsinh": sympy.asinh,
    "Arcosh": sympy.acosh,
    "Artanh": sympy.atanh,
    "Exp": sympy.exp,
    "Ln": sympy.log,
    "Lb": lambda x: sympy.log(x, 2),
    "Lg": lambda x: sympy.log(x, 10),
    "Sqrt": sympy.sqrt,
    "Square": lambda x: sympy.Pow(x, 2),
    "Abs": sympy.Abs,
    "Floor": sympy.floor,
    "Ceil": sympy.ceiling,
    "Sign": sympy.sign,
    "Negate": lambda x: sympy.Mul(S.NegativeOne, x),
    "Conjugate": sympy.conjugate,
}

_RELATIONS: dict[str, Callable[[Any, Any], Any]] = {
    "Equal": lambda a, b: sympy.Eq(a, b, evaluate=False),
    "NotEqual": lambda a, b: sympy.Ne(a, b, evaluate=False),
    "Less": lambda a, b: sympy.Lt(a, b, evaluate=False),
    "LessEqual": lambda a, b: sympy.Le(a, b, evaluate=False),
    "Greater": lambda a, b: sympy.Gt(a, b, evaluate=False),
    "GreaterEqual": lambda a, b: sympy.Ge(a, b, evaluate=False),
}

OPERATORS = (
    set(_UNARY)
    | set(_RELATIONS)
    | {
        "Add",
        "Subtract",
        "Multiply",
        "Divide",
        "Rational",
        "Power",
        "Root",
        "Log",
        "Max",
        "Min",
        "Factorial",
        "Binomial",
        "Atan2",
        "Delimiter",
        "Which",
        "And",
        "Or",
        "Not",
    }
)

_CONTAINERS = {"List", "Tuple", "Vector", "Matrix", "Delimiter"}


def parse_decimal(text: str, path: tuple[object, ...] = ()) -> sympy.Rational:
    """An exact rational for a decimal literal such as ``-1.25`` or ``3e-2``."""
    match = _NUMBER.fullmatch(text.strip())
    if match is None or not (match.group(2) or match.group(3)):
        raise ConversionError(f"'{text[:30]}' is not a number", path)
    sign, whole, fraction, exponent = match.groups()
    fraction = fraction or ""
    if len(whole) + len(fraction) > MAX_DIGITS:
        raise ConversionError("The number has too many digits", path)
    exp10 = int(exponent) if exponent else 0
    if abs(exp10) > MAX_EXPONENT_10:
        raise ConversionError("The exponent of the number is too large", path)
    value = Fraction(int((whole or "0") + fraction), 10 ** len(fraction)) * Fraction(10) ** exp10
    if sign == "-":
        value = -value
    return Rational(value.numerator, value.denominator)


def is_number_text(text: str) -> bool:
    match = _NUMBER.fullmatch(text.strip())
    return match is not None and bool(match.group(2) or match.group(3))


class Converter:
    """Builds sympy objects from MathJSON. One converter per check, so all symbols agree."""

    def __init__(self, assumptions: Mapping[str, Sequence[str]] | None = None) -> None:
        self._assumptions: dict[str, dict[str, bool]] = {}
        for name, flags in (assumptions or {}).items():
            if not _SYMBOL.fullmatch(name):
                raise ConversionError(f"'{name}' is not a valid variable name")
            chosen: dict[str, bool] = {}
            for flag in flags:
                if flag not in ASSUMPTIONS:
                    raise ConversionError(f"Unknown assumption '{flag}' for '{name}'")
                chosen[ASSUMPTIONS[flag]] = True
            self._assumptions[name] = chosen
        self._symbols: dict[str, Symbol] = {}
        self._nodes = 0

    # Symbols -----------------------------------------------------------------------------

    def symbol(self, name: str, path: tuple[object, ...] = ()) -> Symbol:
        if not _SYMBOL.fullmatch(name):
            raise ConversionError(f"'{name[:30]}' is not a valid variable name", path)
        found = self._symbols.get(name)
        if found is None:
            found = Symbol(name, **self._assumptions.get(name, {}))
            self._symbols[name] = found
        return found

    # Scalars -----------------------------------------------------------------------------

    def expr(self, node: Any, path: tuple[object, ...] = ()) -> Any:
        """Any scalar expression or relation. Rejects results that are undefined."""
        self._nodes = 0
        value = self._convert(node, path, 0)
        if value.has(S.ComplexInfinity, S.NaN):
            raise ConversionError("The expression is not defined (division by zero?)", path)
        return value

    def number_or_infinity(self, node: Any, path: tuple[object, ...] = ()) -> Any:
        if isinstance(node, str) and node in _INFINITY:
            return _INFINITY[node]
        if isinstance(node, Mapping) and node.get("sym") in _INFINITY:
            return _INFINITY[node["sym"]]
        value = self.expr(node, path)
        if value.free_symbols:
            raise ConversionError("An endpoint must be a number", path)
        return value

    def _convert(self, node: Any, path: tuple[object, ...], depth: int) -> Any:
        self._nodes += 1
        if self._nodes > MAX_NODES:
            raise ConversionError("The expression is too large", path)
        if depth > MAX_DEPTH:
            raise ConversionError("The expression is nested too deeply", path)

        if isinstance(node, bool) or node is None:
            raise ConversionError("This value is not part of an expression", path)
        if isinstance(node, int):
            if len(str(abs(node))) > MAX_DIGITS:
                raise ConversionError("The number has too many digits", path)
            return sympy.Integer(node)
        if isinstance(node, float):
            if node != node or node in (float("inf"), float("-inf")):
                raise ConversionError("The number is not finite", path)
            return parse_decimal(repr(node), path)
        if isinstance(node, str):
            return self._leaf(node, path)
        if isinstance(node, Mapping):
            if set(node) == {"num"} and isinstance(node["num"], str):
                return parse_decimal(node["num"], path)
            if set(node) == {"sym"} and isinstance(node["sym"], str):
                return self._leaf(node["sym"], path, symbol_only=True)
            if set(node) == {"fn"} and isinstance(node["fn"], list):
                return self._apply(node["fn"], path, depth)
            raise ConversionError("This node is not part of the supported notation", path)
        if isinstance(node, list):
            return self._apply(node, path, depth)
        raise ConversionError("This value is not part of an expression", path)

    def _leaf(self, text: str, path: tuple[object, ...], symbol_only: bool = False) -> Any:
        if text in CONSTANTS:
            return CONSTANTS[text]
        if text in ("True", "False"):
            return sympy.true if text == "True" else sympy.false
        if not symbol_only and is_number_text(text):
            return parse_decimal(text, path)
        if text in _INFINITY or text in ("NaN", "ComplexInfinity"):
            raise ConversionError("Infinity is not allowed here", path)
        if text.startswith("'") or text.startswith('"'):
            raise ConversionError("Text is not part of a mathematical answer", path)
        return self.symbol(text, path)

    def _apply(self, node: list[Any], path: tuple[object, ...], depth: int) -> Any:
        if not node or not isinstance(node[0], str):
            raise ConversionError("A list is not an expression here", path)
        head, args = node[0], node[1:]
        here = (*path, head)

        def sub(index: int) -> Any:
            return self._convert(args[index], (*here, index), depth + 1)

        def arity(low: int, high: int | None = None) -> None:
            high = low if high is None else high
            if not low <= len(args) <= high:
                raise ConversionError(
                    f"'{head}' takes {low if low == high else f'{low} to {high}'} argument(s)", here
                )

        if head in _UNARY:
            arity(1)
            return _UNARY[head](sub(0))
        if head in _RELATIONS:
            arity(2)
            return _RELATIONS[head](sub(0), sub(1))
        if head == "Delimiter":
            arity(1)
            return sub(0)
        if head == "Add":
            arity(1, 200)
            return sympy.Add(*[sub(i) for i in range(len(args))])
        if head == "Multiply":
            arity(1, 200)
            return sympy.Mul(*[sub(i) for i in range(len(args))])
        if head == "Subtract":
            arity(2)
            return sympy.Add(sub(0), sympy.Mul(S.NegativeOne, sub(1)))
        if head == "Divide":
            arity(2)
            numerator, denominator = sub(0), sub(1)
            if denominator == 0:
                raise ConversionError("Division by zero", here)
            return sympy.Mul(numerator, sympy.Pow(denominator, S.NegativeOne))
        if head == "Rational":
            arity(2)
            p, q = sub(0), sub(1)
            if not (p.is_Integer and q.is_Integer) or q == 0:
                raise ConversionError("A rational number needs two integers", here)
            return Rational(p, q)
        if head == "Power":
            arity(2)
            return self._power(sub(0), sub(1), here)
        if head == "Root":
            arity(2)
            base, index = sub(0), sub(1)
            if index == 0:
                raise ConversionError("The index of a root cannot be zero", here)
            return self._power(base, sympy.Pow(index, S.NegativeOne), here)
        if head == "Log":
            arity(1, 2)
            if len(args) == 1:
                return sympy.log(sub(0), 10)
            base = sub(1)
            if base in (0, 1):
                raise ConversionError("A logarithm needs a base other than 0 and 1", here)
            return sympy.log(sub(0), base)
        if head in ("Max", "Min"):
            arity(1, 50)
            values = [sub(i) for i in range(len(args))]
            return sympy.Max(*values) if head == "Max" else sympy.Min(*values)
        if head == "Atan2":
            arity(2)
            return sympy.atan2(sub(0), sub(1))
        if head in ("Factorial", "Binomial"):
            arity(1 if head == "Factorial" else 2)
            values = [sub(i) for i in range(len(args))]
            for value in values:
                if value.is_Integer and (value < 0 or value > MAX_FACTORIAL):
                    raise ConversionError("This integer is out of range here", here)
            return sympy.factorial(values[0]) if head == "Factorial" else sympy.binomial(*values)
        if head == "Which":
            if len(args) < 2 or len(args) % 2:
                raise ConversionError("'Which' needs pairs of condition and value", here)
            pieces = [(sub(i + 1), sub(i)) for i in range(0, len(args), 2)]
            return sympy.Piecewise(*pieces)
        if head in ("And", "Or"):
            arity(2, 20)
            values = [sub(i) for i in range(len(args))]
            return sympy.And(*values) if head == "And" else sympy.Or(*values)
        if head == "Not":
            arity(1)
            return sympy.Not(sub(0))
        if head in _CONTAINERS:
            raise ConversionError("A list or matrix is not allowed here", here)
        raise ConversionError(f"'{head[:40]}' is not supported", here)

    def _power(self, base: Any, exponent: Any, path: tuple[object, ...]) -> Any:
        if exponent.is_Integer:
            if abs(exponent) > MAX_SYMBOLIC_EXPONENT:
                raise ConversionError("The exponent is too large", path)
            if base.is_Number and base not in (0, 1, -1) and abs(exponent) * max(1, int(abs(base.p)).bit_length()) > MAX_POWER_BITS:
                raise ConversionError("The power is too large to evaluate", path)
        elif exponent.is_Rational and base.is_Number and base not in (0, 1, -1):
            if abs(exponent.p) * max(1, int(abs(base.p)).bit_length()) > MAX_POWER_BITS:
                raise ConversionError("The power is too large to evaluate", path)
        if base == 0 and (exponent.is_negative or exponent == 0):
            raise ConversionError("This power is not defined", path)
        return sympy.Pow(base, exponent)

    # Vectors and matrices ----------------------------------------------------------------

    def _items(self, node: Any, path: tuple[object, ...]) -> list[Any] | None:
        """The entries of a container node, or None when the node is not a container."""
        if isinstance(node, Mapping) and set(node) == {"fn"} and isinstance(node["fn"], list):
            node = node["fn"]
        if not isinstance(node, list):
            return None
        if node and isinstance(node[0], str):
            head = node[0]
            if head not in _CONTAINERS:
                return None
            if head in ("Matrix", "Delimiter"):
                if len(node) < 2:
                    raise ConversionError("The matrix is empty", path)
                return self._items(node[1], (*path, 1))
            return node[1:]
        return node

    def vector(self, node: Any, path: tuple[object, ...] = ()) -> sympy.Matrix:
        items = self._items(node, path)
        if items is None:
            raise ConversionError("A vector is a list of numbers", path)
        if not 1 <= len(items) <= MAX_MATRIX_SIDE:
            raise ConversionError(f"A vector has 1 to {MAX_MATRIX_SIDE} entries", path)
        return sympy.Matrix([[self.expr(item, (*path, i))] for i, item in enumerate(items)])

    def matrix(self, node: Any, path: tuple[object, ...] = ()) -> sympy.Matrix:
        items = self._items(node, path)
        if items is None or not items:
            raise ConversionError("A matrix is a list of rows", path)
        rows = [self._items(item, (*path, i)) for i, item in enumerate(items)]
        if any(row is None for row in rows):
            # a flat list is a column vector
            return self.vector(node, path)
        width = len(rows[0] or [])
        if not 1 <= len(rows) <= MAX_MATRIX_SIDE or not 1 <= width <= MAX_MATRIX_SIDE:
            raise ConversionError(f"A matrix has 1 to {MAX_MATRIX_SIDE} rows and columns", path)
        if any(len(row or []) != width for row in rows):
            raise ConversionError("All rows of a matrix need the same number of entries", path)
        return sympy.Matrix(
            [[self.expr(entry, (*path, i, j)) for j, entry in enumerate(row or [])] for i, row in enumerate(rows)]
        )

    def vectors(self, node: Any, path: tuple[object, ...] = ()) -> list[sympy.Matrix]:
        """A list of column vectors; the empty list is allowed (the zero subspace)."""
        items = self._items(node, path)
        if items is None:
            raise ConversionError("Expected a list of vectors", path)
        if len(items) > MAX_MATRIX_SIDE:
            raise ConversionError("Too many vectors", path)
        result = [self.vector(item, (*path, i)) for i, item in enumerate(items)]
        if len({v.rows for v in result}) > 1:
            raise ConversionError("All vectors need the same number of entries", path)
        return result

    def expressions(self, node: Any, path: tuple[object, ...] = (), limit: int = 60) -> list[Any]:
        items = self._items(node, path)
        if items is None:
            raise ConversionError("Expected a list", path)
        if len(items) > limit:
            raise ConversionError("The list is too long", path)
        return [self.expr(item, (*path, i)) for i, item in enumerate(items)]
