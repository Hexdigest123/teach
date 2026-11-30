"""Checker primitives that compare with a stored key or with reference outputs.

``choice``, ``ordering`` and ``gaps`` give verdicts with source ``key``. ``code_io`` compares the
outputs that the runner returned for hidden inputs with the reference outputs, source ``tests``.
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from typing import Any

import numpy as np

from .checks import Job, verdict
from .errors import AnswerError, SpecError

MAX_ITEMS = 200


def _ids(value: Any, what: str, error: type[Exception]) -> list[str]:
    items = value if isinstance(value, list) else [value]
    if len(items) > MAX_ITEMS:
        raise error(f"Too many {what}")
    result: list[str] = []
    for item in items:
        if isinstance(item, bool) or not isinstance(item, (str, int)):
            raise error(f"Each of the {what} is a text or a whole number")
        result.append(str(item))
    return result


def _partial(job: Job) -> str:
    rule = job.option("partial", "none")
    if rule not in ("none", "proportional"):
        raise SpecError("'partial' is 'none' or 'proportional'")
    return str(rule)


def check_choice(job: Job, answer: Any) -> dict[str, Any]:
    expected = set(_ids(job.required("expected"), "expected options", SpecError))
    if not expected:
        raise SpecError("'expected' lists at least one option")
    chosen_list = _ids(answer, "chosen options", AnswerError)
    chosen = set(chosen_list)
    if len(chosen) != len(chosen_list):
        raise AnswerError("An option was chosen twice")
    if chosen == expected:
        return verdict(True)
    score = 0.0
    if _partial(job) == "proportional":
        score = max(0.0, (len(chosen & expected) - len(chosen - expected)) / len(expected))
    return verdict(False, score=score, selected=len(chosen), right=len(chosen & expected))


def check_ordering(job: Job, answer: Any) -> dict[str, Any]:
    expected = _ids(job.required("expected"), "expected items", SpecError)
    given = _ids(answer, "ordered items", AnswerError)
    if len(set(given)) != len(given):
        raise AnswerError("An item appears twice")
    if given == expected:
        return verdict(True)
    in_place = sum(1 for a, b in zip(given, expected) if a == b)
    score = in_place / len(expected) if _partial(job) == "proportional" and expected else 0.0
    return verdict(False, score=score, in_place=in_place)


def _normal(text: str, case_sensitive: bool) -> str:
    text = " ".join(text.split())
    return text if case_sensitive else text.casefold()


def check_gaps(job: Job, answer: Any) -> dict[str, Any]:
    raw = job.required("expected")
    if not isinstance(raw, list) or not raw or len(raw) > MAX_ITEMS:
        raise SpecError("'expected' lists the accepted fillings of each gap")
    case_sensitive = bool(job.option("case_sensitive", False))
    accepted: list[set[str]] = []
    for entry in raw:
        options = entry if isinstance(entry, list) else [entry]
        if not options or not all(isinstance(o, (str, int)) and not isinstance(o, bool) for o in options):
            raise SpecError("Each gap needs text or a list of accepted texts")
        accepted.append({_normal(str(o), case_sensitive) for o in options})
    if not isinstance(answer, list) or len(answer) > MAX_ITEMS:
        raise AnswerError("Expected a list with one filling per gap")
    fills = [_normal(str(a), case_sensitive) if isinstance(a, (str, int)) and not isinstance(a, bool) else None for a in answer]
    if len(fills) != len(accepted):
        raise AnswerError(f"There are {len(accepted)} gaps")
    results = [fill is not None and fill in options for fill, options in zip(fills, accepted)]
    if all(results):
        return verdict(True, gaps=results)
    score = sum(results) / len(results) if _partial(job) == "proportional" else 0.0
    return verdict(False, score=score, gaps=results)


# -- code_io -----------------------------------------------------------------------------


def _tolerances(job: Job) -> tuple[float, float]:
    tolerance = job.option("tolerance", {"abs": 1e-9, "rel": 1e-9})
    if not isinstance(tolerance, Mapping):
        raise SpecError("'tolerance' is an object with 'abs' and 'rel'")
    try:
        absolute, relative = float(tolerance.get("abs", 0.0)), float(tolerance.get("rel", 0.0))
    except (TypeError, ValueError) as error:
        raise SpecError("'tolerance' must hold numbers") from error
    if absolute < 0 or relative < 0:
        raise SpecError("'tolerance' cannot be negative")
    return absolute, relative


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _same_output(a: Any, b: Any, absolute: float, relative: float, depth: int = 0) -> bool:
    if depth > 24:
        return False
    if _is_number(a) and _is_number(b):
        if isinstance(a, int) and isinstance(b, int):
            return a == b
        if math.isnan(a) and math.isnan(b):
            return True
        if math.isinf(a) or math.isinf(b):
            return a == b
        return bool(np.isclose(a, b, rtol=relative, atol=absolute))
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(_same_output(x, y, absolute, relative, depth + 1) for x, y in zip(a, b))
    if isinstance(a, Mapping) and isinstance(b, Mapping):
        return set(a) == set(b) and all(_same_output(a[k], b[k], absolute, relative, depth + 1) for k in a)
    if isinstance(a, (str, bool)) or a is None:
        return type(a) is type(b) and a == b
    return False


def check_code_io(job: Job, answer: Any) -> dict[str, Any]:
    expected = job.required("expected")
    if not isinstance(expected, list) or not expected or len(expected) > 500:
        raise SpecError("'expected' lists the reference output of every hidden input")
    if not isinstance(answer, list):
        raise AnswerError("Expected a list with one output per input")
    absolute, relative = _tolerances(job)
    if len(answer) != len(expected):
        return verdict(False, reason="count", message="The number of outputs differs", cases=[False] * len(expected))
    cases = [_same_output(a, b, absolute, relative) for a, b in zip(answer, expected)]
    if all(cases):
        return verdict(True, cases=cases)
    score = sum(cases) / len(cases) if _partial(job) == "proportional" else 0.0
    return verdict(False, score=score, cases=cases)
