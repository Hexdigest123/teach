"""The operations of the service: what each endpoint asks Lean and how the answer is read."""

from __future__ import annotations

from typing import Any

from .comparator import audit_messages, check_assembled
from .compose import (
    CONTRADICTION_TACTICS,
    END_MARKER,
    TRIVIAL_TACTICS,
    Composed,
    Segment,
    SpecError,
    compose_assembled,
    compose_claims,
    compose_elaborate,
    compose_probes,
    compose_step_proof,
    compose_prove,
    parse_claims,
    parse_statement,
)
from .kernel import Kernel, KernelOutput, Message

MAX_MESSAGES_PER_SEGMENT = 6


def _segment_messages(segment: Segment, messages: list[Message]) -> list[Message]:
    return [m for m in messages if segment.start <= m.line <= segment.end]


def _finished(composed: Composed, run: KernelOutput) -> bool:
    return any(
        m.line == composed.end_line and END_MARKER in m.text and m.severity == "information"
        for m in run.messages
    )


def _global_messages(composed: Composed, run: KernelOutput) -> list[Message]:
    """Messages that belong to no part: a failing import, a panic, a line-0 message."""
    inside = [(s.start, s.end) for s in composed.segments]
    return [
        m
        for m in run.messages
        if m.severity == "error"
        and not any(a <= m.line <= b for a, b in inside)
        and m.line != composed.audit_line
        and m.line < composed.end_line - 1
    ]


class LeanService:
    def __init__(self, kernel: Kernel, *, default_timeout_ms: int, max_timeout_ms: int, isolation: str) -> None:
        self.kernel = kernel
        self.default_timeout_ms = default_timeout_ms
        self.max_timeout_ms = max_timeout_ms
        self.isolation = isolation

    # -- shared ---------------------------------------------------------------------------
    def timeout_of(self, request: dict[str, Any]) -> float:
        raw = request.get("timeout_ms", self.default_timeout_ms)
        if not isinstance(raw, int) or isinstance(raw, bool) or raw < 1000:
            raise SpecError("timeout", "timeout_ms must be an integer of at least 1000")
        return min(raw, self.max_timeout_ms) / 1000.0

    def engine(self) -> dict[str, str]:
        return {**self.kernel.versions(), "kernel": self.kernel.name, "isolation": self.isolation}

    def _execute(self, composed: Composed, request: dict[str, Any]) -> tuple[KernelOutput, bool]:
        run = self.kernel.run(composed.source, timeout_s=self.timeout_of(request))
        return run, _finished(composed, run)

    def _envelope(self, composed: Composed, run: KernelOutput, finished: bool) -> dict[str, Any]:
        status = "done"
        if run.timed_out:
            status = "timeout"
        elif run.output_capped:
            status = "output_limit"
        elif run.crashed:
            status = "crashed"
        elif not finished:
            status = "incomplete"
        glob = _global_messages(composed, run)
        return {
            "status": status,
            "finished": finished,
            "elapsed_ms": run.elapsed_ms,
            "engine": self.engine(),
            "global": [m.as_dict() for m in glob[:MAX_MESSAGES_PER_SEGMENT]],
        }

    @staticmethod
    def _segment_status(segment: Segment, composed: Composed, run: KernelOutput, finished: bool) -> tuple[str, list[dict[str, Any]]]:
        mine = _segment_messages(segment, run.messages)
        shown = [m.as_dict() for m in mine if m.severity != "information"][:MAX_MESSAGES_PER_SEGMENT]
        if any(m.severity == "error" for m in mine):
            return "error", shown
        if not finished:
            return "unknown", shown
        if any("sorry" in m.text.lower() for m in mine):
            return "sorry", shown
        return "closed", shown

    # -- A2 -------------------------------------------------------------------------------
    def elaborate(self, request: dict[str, Any]) -> dict[str, Any]:
        statement = parse_statement(request.get("statement"))
        composed = compose_elaborate(statement)
        run, finished = self._execute(composed, request)
        body = self._envelope(composed, run, finished)
        status, shown = self._segment_status(composed.segments[0], composed, run, finished)
        # The `sorry` is the service's own: the statement elaborates when nothing else is wrong.
        ok = finished and status in ("sorry", "closed") and not body["global"]
        return {**body, "ok": ok, "messages": shown, "name": statement.name}

    # -- A3, T6, T7 -----------------------------------------------------------------------
    def prove(self, request: dict[str, Any]) -> dict[str, Any]:
        statement = parse_statement(request.get("statement"))
        proof = request.get("proof")
        if not isinstance(proof, str):
            raise SpecError("proof", "proof must be text")
        composed = compose_prove(statement, proof)
        return self._prove_composed(statement, composed, request)

    def _prove_composed(self, statement: Any, composed: Composed, request: dict[str, Any]) -> dict[str, Any]:
        findings = check_assembled(statement, composed)
        if findings:
            raise SpecError("comparator", "the file does not match the approved statement", findings)
        run, finished = self._execute(composed, request)
        body = self._envelope(composed, run, finished)
        audit = audit_messages(composed, run.messages, finished=finished)
        accepted = audit.accepted and body["status"] == "done" and not body["global"]
        if accepted:
            reason = "ok"
        elif body["status"] in ("timeout", "output_limit", "crashed"):
            reason = body["status"]
        elif audit.reason != "ok":
            reason = audit.reason
        else:
            reason = "error"
        shown = [m.as_dict() for m in run.messages if m.severity != "information"][:MAX_MESSAGES_PER_SEGMENT]
        return {
            **body,
            "accepted": accepted,
            "reason": "ok" if accepted else reason,
            "axioms": audit.axioms,
            "detail": audit.detail if not accepted else "",
            "messages": shown,
            "name": statement.name,
        }

    # -- T3, T4, T6 -----------------------------------------------------------------------
    def claims(self, request: dict[str, Any]) -> dict[str, Any]:
        statement = parse_statement(request.get("statement"))
        claims = parse_claims(request.get("steps"))
        refute = request.get("refute")
        if refute is not None and not isinstance(refute, str):
            raise SpecError("tactic", "refute names a tactic")
        # A claim that does not elaborate would make every later step fail with it as a
        # hypothesis. Run again without it until no new ill-formed claim turns up.
        bad: frozenset[int] = frozenset()
        for _ in range(4):
            composed = compose_claims(
                statement, claims, refute=refute is not None, tactic=refute, exclude=bad
            )
            run, finished = self._execute(composed, request)
            found = frozenset(
                position
                for position in range(1, len(claims) + 1)
                if self._segment_status(
                    next(s for s in composed.segments if s.id == f"step_{position}:type"),
                    composed, run, finished,
                )[0]
                == "error"
            )
            if found <= bad or not finished:
                break
            bad = bad | found
        body = self._envelope(composed, run, finished)
        by_id = {s.id: s for s in composed.segments}
        steps: list[dict[str, Any]] = []
        for position, claim in enumerate(claims, start=1):
            type_status, type_messages = self._segment_status(by_id[f"step_{position}:type"], composed, run, finished)
            proof_segment = by_id.get(f"step_{position}:proof")
            if type_status == "error":
                steps.append({"index": position, "status": "elab_error", "messages": type_messages})
                continue
            if refute is not None:
                status, shown = self._segment_status(proof_segment, composed, run, finished)  # type: ignore[arg-type]
                label = {"closed": "refuted", "error": "not_refuted", "unknown": "unknown", "sorry": "unknown"}[status]
                steps.append({"index": position, "status": label, "messages": shown})
            elif proof_segment is None:
                steps.append({"index": position, "status": "gap" if finished else "unknown", "messages": []})
            else:
                status, shown = self._segment_status(proof_segment, composed, run, finished)
                label = {"closed": "closed", "error": "failed", "unknown": "unknown", "sorry": "unknown"}[status]
                steps.append({"index": position, "status": label, "messages": shown})
            del claim
        return {**body, "steps": steps}

    # -- T7 -------------------------------------------------------------------------------
    def assemble(self, request: dict[str, Any]) -> dict[str, Any]:
        statement = parse_statement(request.get("statement"))
        claims = parse_claims(request.get("steps"))
        composed = compose_assembled(statement, claims)
        return self._prove_composed(statement, composed, request)

    # -- T6 -------------------------------------------------------------------------------
    def prove_step(self, request: dict[str, Any]) -> dict[str, Any]:
        statement = parse_statement(request.get("statement"))
        claims = parse_claims(request.get("steps"))
        index, proof = request.get("index"), request.get("proof")
        if not isinstance(index, int) or isinstance(index, bool) or not isinstance(proof, str):
            raise SpecError("proof", "index must be a number and proof must be text")
        composed = compose_step_proof(statement, claims, index, proof)
        run, finished = self._execute(composed, request)
        body = self._envelope(composed, run, finished)
        audit = audit_messages(composed, run.messages, finished=finished)
        accepted = audit.accepted and body["status"] == "done" and not body["global"]
        reason = "ok" if accepted else (body["status"] if body["status"] != "done" else audit.reason)
        return {**body, "accepted": accepted, "reason": reason, "axioms": audit.axioms, "index": index}

    # -- A4 -------------------------------------------------------------------------------
    def probe(self, request: dict[str, Any]) -> dict[str, Any]:
        statement = parse_statement(request.get("statement"))
        trivial = tuple(request.get("trivial", TRIVIAL_TACTICS))
        contradiction = tuple(request.get("contradiction", CONTRADICTION_TACTICS))
        composed = compose_probes(statement, trivial, contradiction)
        run, finished = self._execute(composed, request)
        body = self._envelope(composed, run, finished)
        probes = []
        for segment in composed.segments:
            status, shown = self._segment_status(segment, composed, run, finished)
            kind, _, tactic = segment.id.partition(":")
            probes.append(
                {
                    "kind": kind,
                    "tactic": tactic,
                    "closed": True if status == "closed" else (False if status == "error" else None),
                    "messages": shown[:1],
                }
            )
        return {**body, "probes": probes}
