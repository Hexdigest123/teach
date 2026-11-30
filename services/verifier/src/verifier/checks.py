"""Checker primitives that use computer algebra (verdict source ``cas``)."""

from __future__ import annotations

import itertools
import re
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from math import gcd
from typing import Any

import sympy
from sympy import Rational, S

from .equiv import Ctx, Equiv, expressions_equal, scalars_equal, soft_deadline
from .errors import AnswerError, ConversionError, SoftTimeout, SpecError
from .mathjson import Converter, parse_decimal

MAX_MINOR_SIDE = 8
MAX_STEPS = 40


# -- shared plumbing ---------------------------------------------------------------------


@dataclass
class Job:
    conv: Converter
    ctx: Ctx
    spec: Mapping[str, Any]

    def option(self, key: str, default: Any = None) -> Any:
        return self.spec.get(key, default)

    def required(self, key: str) -> Any:
        if key not in self.spec:
            raise SpecError(f"The checker specification needs '{key}'")
        return self.spec[key]

    def spec_scalar(self, key: str) -> Any:
        try:
            return self.conv.expr(self.required(key), (key,))
        except ConversionError as error:
            raise SpecError(f"'{key}': {error.message}") from error

    def spec_matrix(self, key: str) -> sympy.Matrix:
        try:
            return self.conv.matrix(self.required(key), (key,))
        except ConversionError as error:
            raise SpecError(f"'{key}': {error.message}") from error

    def spec_vectors(self, key: str) -> list[sympy.Matrix]:
        try:
            return self.conv.vectors(self.required(key), (key,))
        except ConversionError as error:
            raise SpecError(f"'{key}': {error.message}") from error

    def spec_scalars(self, key: str) -> list[Any]:
        try:
            return self.conv.expressions(self.required(key), (key,))
        except ConversionError as error:
            raise SpecError(f"'{key}': {error.message}") from error


def verdict(
    correct: bool | None,
    *,
    score: float | None = None,
    reason: str | None = None,
    message: str | None = None,
    **details: Any,
) -> dict[str, Any]:
    """The primitive's result; the engine adds source, primitive, version and timing."""
    if correct is None:
        name, default_score = "inconclusive", 0.0
    elif correct:
        name, default_score = "correct", 1.0
    else:
        name, default_score = "incorrect", 0.0
    return {
        "verdict": name,
        "score": default_score if score is None else score,
        "reason": reason,
        "message": message,
        "details": details,
    }


def undecided(**details: Any) -> dict[str, Any]:
    return verdict(None, reason="undecided", message="The check could not decide", **details)


def _scalar(job: Job, node: Any, path: tuple[object, ...] = ("answer",)) -> Any:
    return job.conv.expr(node, path)


def _require_list(node: Any, what: str) -> list[Any]:
    if not isinstance(node, list):
        raise AnswerError(f"Expected {what}")
    return node


def _same(job: Job, a: Any, b: Any) -> Equiv:
    return expressions_equal(a, b, job.ctx)


def _is_zero(job: Job, value: Any) -> bool | None:
    return scalars_equal(value if isinstance(value, sympy.Basic) else sympy.Integer(value), S.Zero, job.ctx).equal


def _symbol_names(value: Any) -> list[str]:
    return sorted(s.name for s in value.free_symbols)


def _matrices_equal(job: Job, a: sympy.Matrix, b: sympy.Matrix) -> tuple[bool | None, list[tuple[int, int]]]:
    if a.shape != b.shape:
        return False, []
    wrong: list[tuple[int, int]] = []
    unknown = False
    for i in range(a.rows):
        for j in range(a.cols):
            result = _same(job, a[i, j], b[i, j]).equal
            if result is None:
                unknown = True
            elif not result:
                wrong.append((i, j))
    if wrong:
        return False, wrong
    return (None if unknown else True), []


def _matrix_zero(job: Job, m: sympy.Matrix) -> bool | None:
    unknown = False
    for entry in m:
        result = _is_zero(job, entry)
        if result is False:
            return False
        if result is None:
            unknown = True
    return None if unknown else True


# -- number, probability -------------------------------------------------------------------


def _literal_text(node: Any) -> str | None:
    if isinstance(node, bool):
        return None
    if isinstance(node, int):
        return str(node)
    if isinstance(node, float):
        return repr(node)
    if isinstance(node, str):
        return node
    if isinstance(node, Mapping) and set(node) == {"num"} and isinstance(node["num"], str):
        return node["num"]
    return None


def _integer_literal(node: Any) -> int | None:
    if isinstance(node, list) and len(node) == 2 and node[0] == "Negate":
        inner = _integer_literal(node[1])
        return None if inner is None else -inner
    if isinstance(node, list) and len(node) == 2 and node[0] == "Delimiter":
        return _integer_literal(node[1])
    text = _literal_text(node)
    if text is None or re.fullmatch(r"[+-]?[0-9]+", text) is None:
        return None
    return int(text)


def _form_ok(node: Any, form: str, job: Job) -> bool:
    if form == "any":
        return True
    if form == "integer":
        return _integer_literal(node) is not None
    if form == "fraction":
        if _integer_literal(node) is not None:
            return True
        if isinstance(node, list) and len(node) == 2 and node[0] == "Negate":
            return _form_ok(node[1], form, job)
        if isinstance(node, list) and len(node) == 3 and node[0] in ("Rational", "Divide"):
            p, q = _integer_literal(node[1]), _integer_literal(node[2])
            return p is not None and q is not None and q > 1 and gcd(abs(p), q) == 1
        return False
    if form == "decimal":
        places = job.option("decimal_places")
        if isinstance(node, list) and len(node) == 2 and node[0] == "Negate":
            return _form_ok(node[1], form, job)
        text = _literal_text(node)
        if text is None or "e" in text.lower():
            return False
        digits = text.lstrip("+-").partition(".")[2]
        if places is None:
            return "." in text or text.lstrip("+-").isdigit()
        return len(digits) == int(places)
    raise SpecError(f"Unknown form '{form}' for a number")


def _number_equal(job: Job, answer: Any, expected: Any) -> Equiv:
    tolerance = job.option("tolerance")
    if tolerance in (None, "exact"):
        return scalars_equal(answer, expected, job.ctx)
    if not isinstance(tolerance, Mapping):
        raise SpecError("'tolerance' is 'exact' or an object with 'abs' and 'rel'")
    try:
        absolute = parse_decimal(str(tolerance.get("abs", 0)))
        relative = parse_decimal(str(tolerance.get("rel", 0)))
    except ConversionError as error:
        raise SpecError("'tolerance' must hold numbers") from error
    if absolute < 0 or relative < 0 or (absolute == 0 and relative == 0):
        raise SpecError("'tolerance' needs a positive 'abs' or 'rel'")
    try:
        difference = abs(complex((answer - expected).evalf(40)))
        limit = float(absolute) + float(relative) * abs(complex(expected.evalf(40)))
    except (TypeError, ValueError, OverflowError):
        return Equiv(None, "numeric")
    return Equiv(difference <= limit * (1 + 1e-12), "numeric")


def check_number(job: Job, answer: Any, *, probability: bool = False) -> dict[str, Any]:
    expected = job.spec_scalar("expected")
    if expected.free_symbols:
        raise SpecError("The expected value must be a number")
    value = _scalar(job, answer)
    if value.free_symbols or isinstance(value, sympy.core.relational.Relational):
        raise AnswerError("The answer must be a number")
    if value.has(sympy.I) and value.is_real is not True:
        im = value.evalf(30).as_real_imag()[1]
        if abs(im) > 1e-25:
            raise AnswerError("The answer must be a real number")
    if probability and not (0 <= value.evalf(30) <= 1):
        return verdict(False, reason="out_of_range", message="A probability lies between 0 and 1")
    equal = _number_equal(job, value, expected)
    if equal.equal is None:
        return undecided(method=equal.method)
    if not equal.equal:
        return verdict(False, method=equal.method)
    form = job.option("form", "any")
    if not _form_ok(answer, form, job):
        return verdict(False, reason="form", message="The value is right, the form is not", method=equal.method, value_correct=True, form=form)
    return verdict(True, method=equal.method)


# -- expression, function ----------------------------------------------------------------


def _form_expression_ok(value: Any, form: str, ctx: Ctx) -> bool:
    if form == "any":
        return True
    try:
        with soft_deadline(ctx.soft):
            if form == "expanded":
                return bool(sympy.expand(value) == value)
            if form == "factored":
                return bool(sympy.factor(value) == value)
    except SoftTimeout:
        return False
    raise SpecError(f"Unknown form '{form}' for an expression")


def check_expression(job: Job, answer: Any) -> dict[str, Any]:
    expected = job.spec_scalar("expected")
    value = _scalar(job, answer)
    declared = job.option("variables")
    if declared is not None:
        allowed = {job.conv.symbol(str(name)) for name in declared}
        extra = sorted(s.name for s in value.free_symbols - allowed)
        if extra:
            return verdict(False, reason="unexpected_symbol", message="The answer uses symbols that are not variables of this task", symbols=extra)
    equal = _same(job, value, expected)
    if equal.equal is None:
        return undecided(method=equal.method)
    if not equal.equal:
        return verdict(False, method=equal.method)
    form = job.option("form", "any")
    if isinstance(value, sympy.core.relational.Relational) or _form_expression_ok(value, form, job.ctx):
        return verdict(True, method=equal.method)
    return verdict(False, reason="form", message="The value is right, the form is not", method=equal.method, value_correct=True, form=form)


# -- sets --------------------------------------------------------------------------------


def _distinct(job: Job, items: Sequence[Any], element: str) -> tuple[list[Any], bool]:
    kept: list[Any] = []
    unknown = False
    for item in items:
        duplicate = False
        for other in kept:
            result = _element_equal(job, item, other, element)
            if result is None:
                unknown = True
            elif result:
                duplicate = True
                break
        if not duplicate:
            kept.append(item)
    return kept, unknown


def _element_equal(job: Job, a: Any, b: Any, element: str) -> bool | None:
    if element == "number":
        return _number_equal(job, a, b).equal
    return _same(job, a, b).equal


def check_set(job: Job, answer: Any, element: str) -> dict[str, Any]:
    expected = job.spec_scalars("expected")
    items = job.conv.expressions(_require_list(answer, "a list of elements") if not isinstance(answer, Mapping) else answer, ("answer",))
    if element == "number":
        if any(e.free_symbols for e in expected):
            raise SpecError("The expected elements must be numbers")
        if any(i.free_symbols for i in items):
            raise AnswerError("The elements must be numbers")
    expected, _ = _distinct(job, expected, element)
    items, unknown = _distinct(job, items, element)
    if len(items) != len(expected):
        if unknown:
            return undecided()
        return verdict(False, reason="size", message="The set has a different number of elements", answer_count=len(items))
    used: set[int] = set()
    matched = 0
    for item in items:
        for index, want in enumerate(expected):
            if index in used:
                continue
            result = _element_equal(job, item, want, element)
            if result is None:
                unknown = True
            elif result:
                used.add(index)
                matched += 1
                break
    if matched == len(expected):
        return verdict(True)
    if unknown:
        return undecided(matched=matched)
    return verdict(False, matched=matched, answer_count=len(items))


# -- interval ----------------------------------------------------------------------------


def _interval_set(job: Job, node: Any, spec_side: bool) -> sympy.Set:
    def build() -> sympy.Set:
        parts = _require_list(node, "a list of intervals")
        if not 1 <= len(parts) <= 12:
            raise AnswerError("Give one to twelve intervals")
        pieces = []
        for i, part in enumerate(parts):
            if not isinstance(part, Mapping) or not {"lo", "hi"} <= set(part):
                raise AnswerError("An interval needs 'lo' and 'hi'", ("answer", i))
            lo = job.conv.number_or_infinity(part["lo"], ("answer", i, "lo"))
            hi = job.conv.number_or_infinity(part["hi"], ("answer", i, "hi"))
            lo_closed, hi_closed = bool(part.get("lo_closed", True)), bool(part.get("hi_closed", True))
            if lo.is_infinite:
                lo_closed = False
            if hi.is_infinite:
                hi_closed = False
            if lo > hi or (lo == hi and not (lo_closed and hi_closed)):
                raise AnswerError("An interval cannot end before it starts", ("answer", i))
            pieces.append(sympy.Interval(lo, hi, not lo_closed, not hi_closed))
        return sympy.Union(*pieces)

    try:
        return build()
    except AnswerError as error:
        if spec_side:
            raise SpecError(error.message) from error
        raise
    except TypeError as error:
        raise AnswerError("These endpoints cannot be compared") from error


def check_interval(job: Job, answer: Any) -> dict[str, Any]:
    expected = _interval_set(job, job.required("expected"), True)
    given = _interval_set(job, answer, False)
    if given == expected:
        return verdict(True)
    try:
        same = given.is_subset(expected) is True and expected.is_subset(given) is True
    except (TypeError, NotImplementedError):
        return undecided()
    return verdict(True) if same else verdict(False)


# -- matrix ------------------------------------------------------------------------------


def check_matrix(job: Job, answer: Any) -> dict[str, Any]:
    expected = job.spec_matrix("expected")
    given = job.conv.matrix(answer, ("answer",))
    if given.shape != expected.shape:
        return verdict(False, reason="shape", message="The matrix has a different shape", rows=given.rows, cols=given.cols)
    tolerance = job.option("tolerance")
    if tolerance not in (None, "exact"):
        wrong, unknown = [], False
        for i, j in itertools.product(range(given.rows), range(given.cols)):
            result = _number_equal(job, given[i, j], expected[i, j]).equal
            if result is None:
                unknown = True
            elif not result:
                wrong.append((i, j))
        if wrong:
            return verdict(False, wrong_entries=_cells(wrong))
        return undecided() if unknown else verdict(True)
    equal, wrong = _matrices_equal(job, given, expected)
    if equal is None:
        return undecided()
    return verdict(True) if equal else verdict(False, wrong_entries=_cells(wrong))


def _cells(cells: Sequence[tuple[int, int]]) -> list[list[int]]:
    return [[i, j] for i, j in cells[:12]]


# -- span, basis -------------------------------------------------------------------------


def _rank(vectors: Sequence[sympy.Matrix]) -> int:
    if not vectors:
        return 0
    return int(sympy.Matrix.hstack(*vectors).rank())


def _span_relation(given: list[sympy.Matrix], target: list[sympy.Matrix]) -> bool | str:
    """True when both lists span the same subspace, otherwise a reason."""
    if given and target and given[0].rows != target[0].rows:
        return "dimension"
    r_given, r_target = _rank(given), _rank(target)
    if r_given != r_target:
        return "rank"
    return _rank([*given, *target]) == r_given or "subspace"


def check_span(job: Job, answer: Any) -> dict[str, Any]:
    target = job.spec_vectors("expected")
    given = job.conv.vectors(answer, ("answer",))
    outcome = _span_relation(given, target)
    if outcome is True:
        return verdict(True)
    return verdict(False, reason=str(outcome), message="This is not the same subspace")


def check_basis(job: Job, answer: Any) -> dict[str, Any]:
    target = job.spec_vectors("target")
    given = job.conv.vectors(answer, ("answer",))
    independent = _rank(given) == len(given)
    spans = _span_relation(given, target) is True
    if independent and spans:
        return verdict(True)
    return verdict(False, independent=independent, spans=spans)


# -- eigenpairs --------------------------------------------------------------------------


def check_eigenpairs(job: Job, answer: Any) -> dict[str, Any]:
    matrix = job.spec_matrix("matrix")
    if matrix.rows != matrix.cols:
        raise SpecError("An eigenvalue problem needs a square matrix")
    n = matrix.rows
    complete = bool(job.option("complete", True))
    need_multiplicity = bool(job.option("require_multiplicity", False))
    pairs = _require_list(answer, "a list of eigenvalues with vectors")
    if not 1 <= len(pairs) <= n + 1:
        raise AnswerError("Give between one and n eigenvalues")

    groups: list[tuple[Any, list[sympy.Matrix], int | None]] = []
    for index, pair in enumerate(pairs):
        if not isinstance(pair, Mapping) or "value" not in pair:
            raise AnswerError("Each entry needs a 'value' and 'vectors'", ("answer", index))
        value = job.conv.expr(pair["value"], ("answer", index, "value"))
        if value.free_symbols and not matrix.free_symbols:
            raise AnswerError("An eigenvalue must be a number", ("answer", index, "value"))
        raw = pair.get("vectors", [pair["vector"]] if "vector" in pair else None)
        if raw is None:
            raise AnswerError("Each eigenvalue needs at least one vector", ("answer", index))
        vectors = job.conv.vectors(raw, ("answer", index, "vectors"))
        if not vectors:
            raise AnswerError("Each eigenvalue needs at least one vector", ("answer", index))
        stated = pair.get("multiplicity")
        if stated is not None and (isinstance(stated, bool) or not isinstance(stated, int) or stated < 1):
            raise AnswerError("A multiplicity is a positive whole number", ("answer", index))
        if need_multiplicity and stated is None:
            raise AnswerError("State the multiplicity of every eigenvalue", ("answer", index))
        for vector in vectors:
            if vector.rows != n:
                raise AnswerError(f"Every vector needs {n} entries", ("answer", index))
        for position, (known, known_vectors, known_mult) in enumerate(groups):
            if _same(job, value, known).equal:
                groups[position] = (known, known_vectors + vectors, known_mult if known_mult is not None else stated)
                break
        else:
            groups.append((value, vectors, stated))

    failures: list[dict[str, Any]] = []
    unknown = False
    for value, vectors, _ in groups:
        for vector in vectors:
            if _matrix_zero(job, vector) is True:
                failures.append({"reason": "zero_vector"})
                continue
            residual = _matrix_zero(job, matrix * vector - value * vector)
            if residual is None:
                unknown = True
            elif not residual:
                failures.append({"reason": "not_an_eigenvector"})
    if failures:
        return verdict(False, reason=failures[0]["reason"], message="A vector does not satisfy the eigenvalue equation", failures=len(failures))
    if unknown:
        return undecided()

    x = sympy.Dummy("x")
    char = matrix.charpoly(x).as_expr(x)
    total = 0
    for value, vectors, stated in groups:
        multiplicity, derivative = 0, char
        while multiplicity <= n:
            at = derivative.subs(x, value)
            zero = _is_zero(job, at)
            if zero is None:
                return undecided()
            if not zero:
                break
            multiplicity += 1
            derivative = sympy.diff(derivative, x)
        if multiplicity == 0:
            return verdict(False, reason="not_an_eigenvalue", message="This number is not an eigenvalue")
        total += multiplicity
        if stated is not None and stated != multiplicity:
            return verdict(False, reason="multiplicity", message="A multiplicity does not match")
        eigenspace = n - (matrix - value * sympy.eye(n)).rank()
        found = _rank(vectors)
        if found < (eigenspace if complete else 1):
            return verdict(False, reason="incomplete", message="Vectors are missing for an eigenvalue")
    if total != n:
        return verdict(False, reason="missing_eigenvalue", message="An eigenvalue is missing")
    return verdict(True)


# -- matrix properties and factorisations ---------------------------------------------------


def _minors_ok(job: Job, m: sympy.Matrix, *, strict: bool) -> bool | None:
    if m.rows > MAX_MINOR_SIDE:
        raise AnswerError(f"This check handles matrices up to {MAX_MINOR_SIDE} by {MAX_MINOR_SIDE}")
    unknown = False
    if strict:
        groups: list[tuple[int, ...]] = [tuple(range(k)) for k in range(1, m.rows + 1)]
    else:
        groups = [c for k in range(1, m.rows + 1) for c in itertools.combinations(range(m.rows), k)]
    for index in groups:
        det = sympy.expand(m.extract(list(index), list(index)).det())
        if not det.is_number or det.has(sympy.I) and det.is_real is not True:
            return None
        sign = det.evalf(40)
        if sign < -1e-30 or (strict and sign <= 1e-30):
            return False
        if strict is False and abs(sign) <= 1e-30 and _is_zero(job, det) is None:
            unknown = True
    return None if unknown else True


def _predicate(job: Job, name: str, m: sympy.Matrix) -> bool | None:
    square = m.rows == m.cols
    identity = sympy.eye(m.rows)

    def zero_off(selector: Callable[[int, int], bool]) -> bool | None:
        if not square:
            return False
        outcomes = [_is_zero(job, m[i, j]) for i in range(m.rows) for j in range(m.cols) if selector(i, j)]
        if any(o is False for o in outcomes):
            return False
        return None if any(o is None for o in outcomes) else True

    def equal(a: sympy.Matrix, b: sympy.Matrix) -> bool | None:
        return _matrices_equal(job, a, b)[0]

    if name == "diagonal":
        return zero_off(lambda i, j: i != j)
    if name == "upper_triangular":
        return zero_off(lambda i, j: i > j)
    if name == "lower_triangular":
        return zero_off(lambda i, j: i < j)
    if name == "identity":
        return equal(m, identity) if square else False
    if name == "symmetric":
        return equal(m, m.T) if square else False
    if name == "invertible":
        return None if not square else (None if (z := _is_zero(job, m.det())) is None else not z)
    if name in ("orthogonal_matrix", "orthonormal"):
        return equal(m.T * m, sympy.eye(m.cols)) if name == "orthonormal" else (equal(m.T * m, identity) if square else False)
    if name == "idempotent":
        return equal(m * m, m) if square else False
    if name == "projection":
        if not square:
            return False
        symmetric, idempotent = equal(m, m.T), equal(m * m, m)
        return False if symmetric is False or idempotent is False else (None if None in (symmetric, idempotent) else True)
    if name in ("positive_semidefinite", "positive_definite"):
        if not square:
            return False
        if equal(m, m.T) is not True:
            return False
        return _minors_ok(job, m, strict=name == "positive_definite")
    if name in ("stochastic", "column_stochastic", "doubly_stochastic"):
        if not square and name != "stochastic":
            return False
        for entry in m:
            if not entry.is_number or entry.has(sympy.I):
                return None
            if entry.evalf(30) < -1e-30:
                return False
        rows_ok = all(_is_zero(job, sum(m.row(i)) - 1) is True for i in range(m.rows))
        cols_ok = all(_is_zero(job, sum(m.col(j)) - 1) is True for j in range(m.cols))
        if name == "stochastic":
            return rows_ok
        if name == "column_stochastic":
            return cols_ok
        return rows_ok and cols_ok
    raise SpecError(f"Unknown property '{name}'")


PROPERTIES = (
    "diagonal",
    "upper_triangular",
    "lower_triangular",
    "identity",
    "symmetric",
    "invertible",
    "orthogonal_matrix",
    "orthonormal",
    "idempotent",
    "projection",
    "positive_semidefinite",
    "positive_definite",
    "stochastic",
    "column_stochastic",
    "doubly_stochastic",
)


def check_property(job: Job, answer: Any) -> dict[str, Any]:
    name = str(job.required("predicate"))
    if name not in PROPERTIES:
        raise SpecError(f"Unknown property '{name}'")
    if name == "orthonormal" and isinstance(answer, list) and answer and not isinstance(answer[0], str):
        vectors = job.conv.vectors(answer, ("answer",))
        if not vectors:
            raise AnswerError("Give at least one vector")
        m = sympy.Matrix.hstack(*vectors)
    else:
        m = job.conv.matrix(answer, ("answer",))
    shape = job.option("shape")
    if shape is not None and (m.rows, m.cols) != tuple(shape):
        return verdict(False, reason="shape", message="The matrix has a different shape")
    holds = _predicate(job, name, m)
    if holds is None:
        return undecided()
    return verdict(bool(holds), predicate=name)


def check_factorisation(job: Job, answer: Any) -> dict[str, Any]:
    target = job.spec_matrix("target")
    wanted = job.required("factors")
    if not isinstance(wanted, list) or not wanted:
        raise SpecError("'factors' lists one property (or null) per factor")
    factors = [job.conv.matrix(item, ("answer", i)) for i, item in enumerate(_require_list(answer, "a list of matrices"))]
    if len(factors) != len(wanted):
        return verdict(False, reason="count", message="The factorisation has a different number of factors")
    results: list[bool | None] = []
    for factor, name in zip(factors, wanted):
        results.append(True if name is None else _predicate(job, str(name), factor))
    product = factors[0]
    try:
        for factor in factors[1:]:
            product = product * factor
    except sympy.ShapeError:
        return verdict(False, reason="shape", message="The factors cannot be multiplied")
    equal, _ = _matrices_equal(job, product, target)
    details = {"factors": [r is True for r in results], "product_matches": equal is True}
    if False in results or equal is False:
        return verdict(False, **details)
    if None in results or equal is None:
        return undecided(**details)
    return verdict(True, **details)


# -- distribution --------------------------------------------------------------------------


def _first(params: Mapping[str, Any], names: Sequence[str], family: str) -> Any:
    for name in names:
        if name in params:
            return params[name]
    raise AnswerError(f"The {family} distribution needs one of: {', '.join(names)}")


def _canonical(job: Job, node: Any, where: str) -> tuple[str, list[Any]]:
    if not isinstance(node, Mapping) or not isinstance(node.get("family"), str) or not isinstance(node.get("params"), Mapping):
        raise AnswerError("A distribution needs 'family' and 'params'", (where,))
    family, params = node["family"], node["params"]
    num = lambda raw: job.conv.expr(raw, (where, "params"))  # noqa: E731
    one = S.One
    if family == "normal":
        mean = num(_first(params, ["mean", "mu"], family))
        if "variance" in params or "sigma2" in params:
            variance = num(_first(params, ["variance", "sigma2"], family))
        else:
            variance = num(_first(params, ["sd", "sigma", "std"], family)) ** 2
        return family, [mean, variance]
    if family == "exponential":
        if "rate" in params or "lambda" in params:
            return family, [num(_first(params, ["rate", "lambda"], family))]
        if "scale" in params or "mean" in params:
            return family, [one / num(_first(params, ["scale", "mean"], family))]
        raise AnswerError("The exponential distribution needs rate or scale")
    if family == "uniform":
        return family, [num(_first(params, ["a", "min", "lo"], family)), num(_first(params, ["b", "max", "hi"], family))]
    if family == "bernoulli":
        return family, [num(_first(params, ["p"], family))]
    if family == "geometric":
        return family, [num(_first(params, ["p"], family))]
    if family == "binomial":
        return family, [num(_first(params, ["n"], family)), num(_first(params, ["p"], family))]
    if family == "poisson":
        return family, [num(_first(params, ["lambda", "rate", "mean"], family))]
    raise AnswerError(f"The family '{family[:30]}' is not supported", (where,))


def check_distribution(job: Job, answer: Any) -> dict[str, Any]:
    try:
        want_family, want = _canonical(job, job.required("expected"), "expected")
    except AnswerError as error:
        raise SpecError(error.message) from error
    family, params = _canonical(job, answer, "answer")
    if family != want_family:
        return verdict(False, reason="family", message="This is a different family of distributions")
    unknown = False
    for given, expected in zip(params, want):
        result = scalars_equal(given, expected, job.ctx).equal
        if result is None:
            unknown = True
        elif not result:
            return verdict(False, reason="parameters", message="The parameters differ")
    return undecided() if unknown else verdict(True)


# -- gradient ------------------------------------------------------------------------------


def check_gradient(job: Job, answer: Any) -> dict[str, Any]:
    names = job.required("variables")
    if not isinstance(names, list) or not names:
        raise SpecError("'variables' lists the variables to differentiate by")
    variables = [job.conv.symbol(str(n)) for n in names]
    shape = job.option("shape", "gradient")
    raw = job.required("function")
    try:
        if shape == "jacobian":
            functions = job.conv.expressions(raw, ("function",), limit=12)
            expected = sympy.Matrix([[sympy.diff(f, v) for v in variables] for f in functions])
        else:
            function = job.conv.expr(raw, ("function",))
            if shape == "gradient":
                expected = sympy.Matrix([[sympy.diff(function, v)] for v in variables])
            elif shape == "hessian":
                expected = sympy.Matrix([[sympy.diff(function, a, b) for b in variables] for a in variables])
            else:
                raise SpecError(f"Unknown shape '{shape}'")
    except ConversionError as error:
        raise SpecError(f"'function': {error.message}") from error
    given = job.conv.matrix(answer, ("answer",))
    if shape == "gradient" and given.rows == 1:
        given = given.T
    if given.shape != expected.shape:
        return verdict(False, reason="shape", message="The result has a different shape")
    equal, wrong = _matrices_equal(job, given, expected)
    if equal is None:
        return undecided()
    return verdict(True) if equal else verdict(False, wrong_entries=_cells(wrong))


# -- steps ---------------------------------------------------------------------------------


def _solution_sets_equal(job: Job, a: Any, b: Any) -> bool | None:
    symbols = sorted(a.free_symbols | b.free_symbols, key=lambda s: s.name)
    if len(symbols) != 1:
        return None
    symbol = symbols[0]
    domain = S.Reals if symbol.is_real or symbol.is_positive or symbol.is_negative else S.Complexes
    try:
        with soft_deadline(job.ctx.soft):
            sa = sympy.solveset(a, symbol, domain)
            sb = sympy.solveset(b, symbol, domain)
            if isinstance(sa, sympy.ConditionSet) or isinstance(sb, sympy.ConditionSet):
                return None
            return bool(sa == sb or (sa.is_subset(sb) and sb.is_subset(sa)))
    except (SoftTimeout, NotImplementedError, TypeError, ValueError, RecursionError):
        return None


def _step_equal(job: Job, a: Any, b: Any) -> bool | None:
    equal = _same(job, a, b)
    if equal.equal is not None and (equal.equal or not isinstance(a, sympy.Eq)):
        return equal.equal
    if isinstance(a, sympy.Eq) and isinstance(b, sympy.Eq):
        return _solution_sets_equal(job, a, b)
    return equal.equal


def check_steps(job: Job, answer: Any) -> dict[str, Any]:
    lines_raw = _require_list(answer, "a list of lines")
    if not 1 <= len(lines_raw) <= MAX_STEPS:
        raise AnswerError(f"Give between 1 and {MAX_STEPS} lines")
    lines = [job.conv.expr(line, ("answer", i)) for i, line in enumerate(lines_raw)]
    kind = job.option("kind", "expression")
    if kind not in ("expression", "equation"):
        raise SpecError("'kind' is 'expression' or 'equation'")
    for i, line in enumerate(lines):
        if isinstance(line, sympy.core.relational.Relational) != (kind == "equation"):
            raise AnswerError("Every line must be " + ("an equation" if kind == "equation" else "an expression"), ("answer", i))

    steps: list[dict[str, Any]] = []
    first_wrong: int | None = None
    for i in range(1, len(lines)):
        outcome = _step_equal(job, lines[i - 1], lines[i])
        status = "undecided" if outcome is None else ("ok" if outcome else "wrong")
        steps.append({"index": i, "status": status})
        if status == "wrong" and first_wrong is None:
            first_wrong = i

    expected_raw = job.option("expected")
    if expected_raw is None:
        return verdict(None, reason="undecided", message="The task has no final answer to compare", steps=steps, first_wrong_step=first_wrong)
    expected = job.spec_scalar("expected")
    final = lines[-1]
    if kind == "equation" and not isinstance(expected, sympy.core.relational.Relational):
        if not isinstance(final, sympy.Eq) or final.lhs.free_symbols == set() and final.rhs.free_symbols:
            return verdict(False, steps=steps, first_wrong_step=first_wrong, final_correct=False)
        value = final.rhs if final.lhs.free_symbols else final.lhs
        outcome = scalars_equal(value, expected, job.ctx).equal
    elif kind == "equation":
        outcome = _step_equal(job, final, expected)
    else:
        outcome = _same(job, final, expected).equal
    if outcome is None:
        return verdict(None, reason="undecided", message="The final answer could not be decided", steps=steps, first_wrong_step=first_wrong)
    return verdict(bool(outcome), steps=steps, first_wrong_step=first_wrong, final_correct=bool(outcome))

