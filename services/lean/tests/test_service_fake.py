"""The operations against the fake kernel: how Lean's messages are read, not what Lean knows."""

from __future__ import annotations

import pytest

from conftest import make_service
from lean_service.compose import SpecError
from lean_service.kernel import FakeKernel, KernelOutput, Message


def stmt(source: str = "theorem t2 (x : ℤ) (h : 2 * x + 1 = 7) : x = 3", **extra: object):
    return {"imports": ["Mathlib.Tactic.Linarith"], "source": source, **extra}


def test_elaborate_ok(fake_service) -> None:
    r = fake_service.elaborate({"statement": stmt()})
    assert r["ok"] and r["engine"]["kernel"] == "fake"


def test_elaborate_reports_an_unknown_name(fake_service) -> None:
    r = fake_service.elaborate({"statement": stmt("theorem t (x : ℤ) : bad_thing x")})
    assert not r["ok"] and r["messages"][0]["severity"] == "error"


def test_prove_accepts_a_clean_proof(fake_service) -> None:
    r = fake_service.prove({"statement": stmt(), "proof": "omega"})
    assert r["accepted"] and r["reason"] == "ok"


def test_prove_rejects_what_the_scan_refuses(fake_service) -> None:
    with pytest.raises(SpecError) as caught:
        fake_service.prove({"statement": stmt(), "proof": "sorry"})
    assert caught.value.code == "proof_scan"
    assert fake_service.kernel.calls == 0


def test_an_axiom_the_scan_did_not_know_is_caught_after_compilation() -> None:
    service = make_service(FakeKernel())
    r = service.prove({"statement": stmt(), "proof": "exact stealth_ax"})
    assert not r["accepted"] and r["reason"] == "axiom"


def test_classical_axioms_are_allowed() -> None:
    r = make_service(FakeKernel()).prove({"statement": stmt(), "proof": "exact Classical.choice"})
    assert r["accepted"] and "Classical.choice" in r["axioms"]


def test_a_sorry_warning_is_never_accepted() -> None:
    def script(source: str) -> list[Message]:
        lines = source.split("\n")
        audit = next(i for i, l in enumerate(lines, 1) if l.startswith("#print axioms t2"))
        end = next(i for i, l in enumerate(lines, 1) if l.startswith("#print axioms teach_end"))
        return [
            Message("warning", 9, 0, 9, "declaration uses `sorry`"),
            Message("information", audit, 0, audit, "'t2' does not depend on any axioms"),
            Message("information", end, 0, end, "'teach_end_marker' does not depend on any axioms"),
        ]

    r = make_service(FakeKernel(script)).prove({"statement": stmt(), "proof": "omega"})
    assert not r["accepted"] and r["reason"] == "sorry"


def test_a_missing_audit_is_not_accepted() -> None:
    r = make_service(FakeKernel(lambda source: [])).prove({"statement": stmt(), "proof": "omega"})
    assert not r["accepted"] and r["status"] == "incomplete"


def test_an_audit_of_another_name_is_not_accepted() -> None:
    def script(source: str) -> list[Message]:
        lines = source.split("\n")
        audit = next(i for i, l in enumerate(lines, 1) if l.startswith("#print axioms t2"))
        end = next(i for i, l in enumerate(lines, 1) if l.startswith("#print axioms teach_end"))
        return [
            Message("information", audit, 0, audit, "'other' does not depend on any axioms"),
            Message("information", end, 0, end, "'teach_end_marker' does not depend on any axioms"),
        ]

    r = make_service(FakeKernel(script)).prove({"statement": stmt(), "proof": "omega"})
    assert not r["accepted"]


def test_timeout_is_a_status_not_an_acceptance() -> None:
    r = make_service(FakeKernel(delay_s=2.5)).prove(
        {"statement": stmt(), "proof": "omega", "timeout_ms": 1000}
    )
    assert r["status"] == "timeout" and not r["accepted"] and r["reason"] == "timeout"


def test_claims_are_reported_per_step(fake_service) -> None:
    steps = [
        {"claim": "2 * x = 6", "tactic": "omega"},
        {"claim": "false_claim x", "tactic": "omega"},
        {"claim": "bad_claim x", "tactic": "omega"},
        {"claim": "x = 3", "tactic": None},
    ]
    r = fake_service.claims({"statement": stmt(), "steps": steps})
    assert [s["status"] for s in r["steps"]] == ["closed", "failed", "elab_error", "gap"]


def test_refutation_closes_only_a_false_claim(fake_service) -> None:
    steps = [{"claim": "false_claim x", "tactic": "omega"}, {"claim": "x = 3", "tactic": "omega"}]
    r = fake_service.claims({"statement": stmt(), "steps": steps, "refute": "omega"})
    assert [s["status"] for s in r["steps"]] == ["refuted", "not_refuted"]


def test_a_refutation_tactic_outside_the_list_is_refused(fake_service) -> None:
    with pytest.raises(SpecError):
        fake_service.claims({"statement": stmt(), "steps": [{"claim": "x = 3", "tactic": "omega"}], "refute": "sorry"})


def test_assemble_never_takes_a_gap(fake_service) -> None:
    with pytest.raises(SpecError):
        fake_service.assemble({"statement": stmt(), "steps": [{"claim": "x = 3", "tactic": None}]})
    ok = fake_service.assemble({"statement": stmt(), "steps": [{"claim": "x = 3", "tactic": "omega"}]})
    assert ok["accepted"]


def test_probe_reports_each_tactic(fake_service) -> None:
    r = fake_service.probe({"statement": stmt(), "trivial": ["decide"], "contradiction": ["omega"]})
    assert [(p["kind"], p["tactic"]) for p in r["probes"]] == [("trivial", "decide"), ("contradiction", "omega")]


def test_a_crashed_kernel_is_never_accepted() -> None:
    class Crashing(FakeKernel):
        def run(self, source, *, timeout_s):
            return KernelOutput(exit_code=-9, crashed=True)

    r = make_service(Crashing()).prove({"statement": stmt(), "proof": "omega"})
    assert r["status"] == "crashed" and not r["accepted"]


def test_a_bad_timeout_is_a_spec_error(fake_service) -> None:
    with pytest.raises(SpecError):
        fake_service.elaborate({"statement": stmt(), "timeout_ms": 5})


def test_prove_step_audits_its_own_theorem(fake_service) -> None:
    steps = [{"claim": "2 * x = 6", "tactic": "omega"}, {"claim": "x = 3", "tactic": "omega"}]
    r = fake_service.prove_step({"statement": stmt(), "steps": steps, "index": 2, "proof": "omega"})
    assert r["accepted"] and r["index"] == 2
    with pytest.raises(SpecError):
        fake_service.prove_step({"statement": stmt(), "steps": steps, "index": 3, "proof": "omega"})
    with pytest.raises(SpecError):
        fake_service.prove_step({"statement": stmt(), "steps": steps, "index": 1, "proof": "sorry"})
