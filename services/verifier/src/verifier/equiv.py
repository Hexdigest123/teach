"""Equality of sympy expressions: symbolic first, numeric agreement when that cannot decide."""

from __future__ import annotations

import random
import signal
import threading
import time
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any

import sympy
from sympy import Rational
from sympy.core.relational import Relational

from .errors import SoftTimeout, SpecError

SAMPLE_SEED = 20240611
MIN_POINTS = 5
MAX_ATTEMPTS = 48
WANTED_POINTS = 14
REL_TOL = 1e-9


_deadlines: list[float] = []


def _arm() -> None:
    if _deadlines:
        signal.setitimer(signal.ITIMER_REAL, max(min(_deadlines) - time.monotonic(), 0.001))
    else:
        signal.setitimer(signal.ITIMER_REAL, 0)


@contextmanager
def soft_deadline(seconds: float) -> Iterator[None]:
    """Raise SoftTimeout in the current thread after ``seconds``. Scopes nest; the earliest wins.

    Only works in the main thread of a process, which is where worker processes run checks.
    """
    if threading.current_thread() is not threading.main_thread() or seconds <= 0:
        yield
        return

    def fire(_signum: int, _frame: Any) -> None:
        raise SoftTimeout

    previous = signal.signal(signal.SIGALRM, fire)
    _deadlines.append(time.monotonic() + seconds)
    _arm()
    try:
        yield
    finally:
        _deadlines.pop()
        _arm()
        if not _deadlines:
            signal.signal(signal.SIGALRM, previous)


@dataclass
class Ctx:
    """What a primitive needs besides the answer and the specification."""

    budget: float = 1.5
    domain: Mapping[str, Sequence[Any]] = field(default_factory=dict)
    assumptions: Mapping[str, Sequence[str]] = field(default_factory=dict)

    @property
    def soft(self) -> float:
        """Share of the budget a single simplification may use."""
        return max(0.1, self.budget * 0.4)


@dataclass(frozen=True)
class Equiv:
    equal: bool | None  # None: undecided
    method: str  # structural | symbolic | numeric | exact


def _bounds(symbol: sympy.Symbol, ctx: Ctx) -> tuple[Rational, Rational, bool]:
    declared = ctx.domain.get(symbol.name)
    if declared is not None:
        from .mathjson import parse_decimal

        try:
            lo, hi = (parse_decimal(str(x)) for x in declared)
        except Exception as error:
            raise SpecError(f"The domain of '{symbol.name}' must be two numbers") from error
        if lo >= hi:
            raise SpecError(f"The domain of '{symbol.name}' is empty")
        return lo, hi, bool(symbol.is_integer)
    lo, hi = Rational(-3), Rational(3)
    if symbol.is_positive or symbol.is_nonnegative:
        lo, hi = Rational(1, 10), Rational(5)
    elif symbol.is_negative or symbol.is_nonpositive:
        lo, hi = Rational(-5), Rational(-1, 10)
    return lo, hi, bool(symbol.is_integer)


def sample_points(symbols: Sequence[sympy.Symbol], ctx: Ctx, count: int) -> Iterator[dict[Any, Any]]:
    rng = random.Random(SAMPLE_SEED)
    ranges = {s: _bounds(s, ctx) for s in symbols}
    for _ in range(count):
        point: dict[Any, Any] = {}
        for symbol, (lo, hi, integral) in ranges.items():
            if integral:
                point[symbol] = sympy.Integer(rng.randint(int(sympy.ceiling(lo)), int(sympy.floor(hi))))
            else:
                fraction = Rational(rng.randint(1, 10_000), 10_001)
                point[symbol] = lo + (hi - lo) * fraction
        yield point


def _value(expression: Any, point: Mapping[Any, Any]) -> complex | None:
    try:
        evaluated = expression.subs(point).evalf(30)
        if not evaluated.is_number or evaluated.has(sympy.nan, sympy.zoo, sympy.oo, -sympy.oo):
            return None
        result = complex(evaluated)
    except (TypeError, ValueError, ZeroDivisionError, OverflowError):
        return None
    if result != result or abs(result) == float("inf"):
        return None
    return result


def _close(a: complex, b: complex) -> bool:
    scale = max(1.0, abs(a), abs(b))
    return abs(a - b) <= REL_TOL * scale


def numeric_agreement(a: Any, b: Any, ctx: Ctx) -> Equiv:
    """Compare at fixed pseudo-random rational points. A mismatch is definite."""
    symbols = sorted(a.free_symbols | b.free_symbols, key=lambda s: s.name)
    compared = 0
    for point in sample_points(symbols, ctx, MAX_ATTEMPTS):
        va, vb = _value(a, point), _value(b, point)
        if va is None or vb is None:
            continue
        if not _close(va, vb):
            return Equiv(False, "numeric")
        compared += 1
        if compared >= WANTED_POINTS:
            break
    return Equiv(True if compared >= MIN_POINTS else None, "numeric")


def _is_zero_number(value: Any) -> bool | None:
    if value == 0:
        return True
    if value.is_number:
        try:
            magnitude = abs(complex(value.evalf(60)))
        except (TypeError, ValueError, OverflowError):
            return None
        if magnitude > 1e-30:
            return False
        return None
    return None


def scalars_equal(a: Any, b: Any, ctx: Ctx) -> Equiv:
    """Are two scalar expressions equal as functions of their variables?"""
    if a == b:
        return Equiv(True, "structural")
    difference = a - b
    if not difference.free_symbols:
        zero = _is_zero_number(sympy.expand(difference))
        if zero is True:
            return Equiv(True, "exact")
        if zero is False:
            return Equiv(False, "exact")
        try:
            with soft_deadline(ctx.soft):
                if sympy.simplify(difference) == 0:
                    return Equiv(True, "symbolic")
        except SoftTimeout:
            pass
        # nothing but the digits to go on: agreement to 60 places
        return Equiv(True if _digits_agree(difference) else None, "numeric")

    try:
        if sympy.expand(difference) == 0:
            return Equiv(True, "symbolic")
    except (RecursionError, ValueError):
        pass
    numeric = numeric_agreement(a, b, ctx)
    if numeric.equal is False:
        return numeric
    try:
        with soft_deadline(ctx.soft):
            reduced = sympy.simplify(difference)
        if reduced == 0:
            return Equiv(True, "symbolic")
    except SoftTimeout:
        pass
    except (RecursionError, ValueError):
        pass
    return numeric


def _digits_agree(difference: Any) -> bool:
    try:
        return abs(complex(difference.evalf(60))) < 1e-40
    except (TypeError, ValueError, OverflowError):
        return False


def _normal_relation(relation: Relational) -> tuple[str, Any]:
    """('eq'|'ne'|'gt'|'ge', expression) with the relation read as ``expression REL 0``."""
    lhs, rhs = relation.lhs, relation.rhs
    if isinstance(relation, sympy.Eq):
        return "eq", lhs - rhs
    if isinstance(relation, sympy.Ne):
        return "ne", lhs - rhs
    if isinstance(relation, sympy.Gt):
        return "gt", lhs - rhs
    if isinstance(relation, sympy.Ge):
        return "ge", lhs - rhs
    if isinstance(relation, sympy.Lt):
        return "gt", rhs - lhs
    if isinstance(relation, sympy.Le):
        return "ge", rhs - lhs
    raise SpecError("Unsupported relation")


def relations_equal(a: Relational, b: Relational, ctx: Ctx) -> Equiv:
    """Same relation up to a constant factor (positive for inequalities)."""
    kind_a, ea = _normal_relation(a)
    kind_b, eb = _normal_relation(b)
    if kind_a != kind_b:
        return Equiv(False, "symbolic")
    if ea == 0 or eb == 0:
        return Equiv(ea == eb, "structural")
    symbols = sorted(ea.free_symbols | eb.free_symbols, key=lambda s: s.name)
    ratios: list[complex] = []
    for point in sample_points(symbols, ctx, MAX_ATTEMPTS):
        va, vb = _value(ea, point), _value(eb, point)
        if va is None or vb is None or abs(vb) < 1e-12:
            continue
        ratios.append(va / vb)
        if len(ratios) >= WANTED_POINTS:
            break
    if len(ratios) < MIN_POINTS:
        return Equiv(None, "numeric")
    first = ratios[0]
    if any(not _close(first, r) for r in ratios):
        return Equiv(False, "numeric")
    if abs(first) < 1e-12:
        return Equiv(False, "numeric")
    if kind_a in ("gt", "ge") and (abs(first.imag) > 1e-9 or first.real <= 0):
        return Equiv(False, "numeric")
    return Equiv(True, "numeric")


def expressions_equal(a: Any, b: Any, ctx: Ctx) -> Equiv:
    """Scalars or relations. A relation never equals a scalar."""
    a_rel, b_rel = isinstance(a, Relational), isinstance(b, Relational)
    if a_rel != b_rel:
        return Equiv(False, "structural")
    if a_rel:
        return relations_equal(a, b, ctx)
    if isinstance(a, sympy.Basic) and isinstance(b, sympy.Basic):
        return scalars_equal(a, b, ctx)
    return Equiv(False, "structural")
