"""Runs one check inside a worker process and turns every outcome into a result."""

from __future__ import annotations

import logging
import time
from collections.abc import Callable, Mapping
from typing import Any

import sympy

from . import __version__
from . import checks, keycheck
from .checks import Job, verdict
from .equiv import Ctx, soft_deadline
from .errors import AnswerError, ConversionError, SoftTimeout, SpecError
from .mathjson import Converter

log = logging.getLogger("verifier")

ENGINE = f"teach-verifier/{__version__} sympy/{sympy.__version__}"
DEFAULT_TIMEOUT_S = 1.5

Primitive = Callable[[Job, Any], dict[str, Any]]

# name -> (function, verdict source)
PRIMITIVES: dict[str, tuple[Primitive, str]] = {
    "number": (checks.check_number, "cas"),
    "probability": (lambda job, answer: checks.check_number(job, answer, probability=True), "cas"),
    "expression": (checks.check_expression, "cas"),
    "function": (checks.check_expression, "cas"),
    "number_set": (lambda job, answer: checks.check_set(job, answer, "number"), "cas"),
    "expression_set": (lambda job, answer: checks.check_set(job, answer, "expression"), "cas"),
    "interval": (checks.check_interval, "cas"),
    "matrix": (checks.check_matrix, "cas"),
    "span": (checks.check_span, "cas"),
    "basis": (checks.check_basis, "cas"),
    "eigenpairs": (checks.check_eigenpairs, "cas"),
    "factorisation": (checks.check_factorisation, "cas"),
    "property": (checks.check_property, "cas"),
    "distribution": (checks.check_distribution, "cas"),
    "gradient": (checks.check_gradient, "cas"),
    "steps": (checks.check_steps, "cas"),
    "choice": (keycheck.check_choice, "key"),
    "ordering": (keycheck.check_ordering, "key"),
    "gaps": (keycheck.check_gaps, "key"),
    "code_io": (keycheck.check_code_io, "tests"),
}

# the content pipeline writes set checks as {primitive: set_equal, element: number|expression}
SET_ALIASES = {"number": "number_set", "expression": "expression_set"}


def _resolve(spec: Mapping[str, Any]) -> tuple[str, Primitive, str]:
    name = spec.get("primitive")
    if name == "set_equal":
        name = SET_ALIASES.get(str(spec.get("element", "expression")))
    if not isinstance(name, str) or name not in PRIMITIVES:
        raise SpecError(f"Unknown checker primitive '{str(name)[:40]}'")
    function, source = PRIMITIVES[name]
    return name, function, source


def _build_job(spec: Mapping[str, Any], budget: float) -> Job:
    domain = spec.get("domain") or {}
    assumptions = spec.get("assumptions") or {}
    if not isinstance(domain, Mapping) or not isinstance(assumptions, Mapping):
        raise SpecError("'domain' and 'assumptions' map variable names to values")
    try:
        conv = Converter(assumptions)
    except ConversionError as error:
        raise SpecError(error.message) from error
    return Job(conv=conv, ctx=Ctx(budget=budget, domain=domain, assumptions=assumptions), spec=spec)


def run_check(request: Mapping[str, Any], budget: float = DEFAULT_TIMEOUT_S) -> dict[str, Any]:
    """Returns ``{"status": "ok", "result": {...}}`` or ``{"status": "spec_error", "message": ...}``."""
    started = time.perf_counter()
    spec: Mapping[str, Any] = request.get("checker_spec") or {}
    primitive = str(spec.get("primitive", ""))
    source = "cas"
    try:
        primitive, function, source = _resolve(spec)
        job = _build_job(spec, budget)
        with soft_deadline(budget * 0.85):
            outcome = function(job, request.get("answer"))
    except SpecError as error:
        return {"status": "spec_error", "message": error.message}
    except AnswerError as error:
        outcome = verdict(None, reason="invalid_answer", message=error.message, path=list(error.path))
    except SoftTimeout:
        outcome = verdict(None, reason="timeout", message="The check used up its time")
    except MemoryError:
        outcome = verdict(None, reason="resource_limit", message="The check needed too much memory")
    except RecursionError:
        outcome = verdict(None, reason="undecided", message="The expression is too deeply nested to decide")
    except Exception:  # noqa: BLE001 - a bug in a primitive is never a verdict
        log.exception("check failed: %s", primitive)
        outcome = verdict(None, reason="internal_error", message="The check failed")
    outcome.update(
        primitive=primitive,
        source=source,
        engine=ENGINE,
        elapsed_ms=round((time.perf_counter() - started) * 1000, 1),
    )
    return {"status": "ok", "result": outcome}
