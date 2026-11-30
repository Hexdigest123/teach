"""Against the pinned Lean and Mathlib. Skipped where the toolchain, or both gVisor and bubblewrap, are missing. Run under runsc they\ncheck the gVisor level; elsewhere they check bubblewrap.

Hostile files are compiled directly by the kernel (the scan would refuse them first), to
show that the sandbox contains what the scan does not see, and through the service to show
that what Lean accepts is still audited."""

from __future__ import annotations

import pytest

from conftest import make_service

pytestmark = pytest.mark.real_lean

STATEMENT = {
    "imports": ["Mathlib.Tactic.Linarith"],
    "source": "theorem t2 (x : ℤ) (h : 2 * x + 1 = 7) : x = 3",
}


@pytest.fixture
def service(real_kernel):
    return make_service(real_kernel)


def test_a_true_proof_is_accepted_with_classical_axioms_only(service) -> None:
    r = service.prove({"statement": STATEMENT, "proof": "omega", "timeout_ms": 120000})
    assert r["accepted"] and set(r["axioms"]) <= {"propext", "Classical.choice", "Quot.sound"}


def test_a_failing_tactic_is_an_error(service) -> None:
    r = service.prove({"statement": STATEMENT, "proof": "simp", "timeout_ms": 120000})
    assert not r["accepted"] and r["reason"] == "error"


def test_an_incomplete_proof_is_not_accepted(service) -> None:
    r = service.prove({"statement": STATEMENT, "proof": "intro y", "timeout_ms": 120000})
    assert not r["accepted"]


def test_claims_per_step(service) -> None:
    steps = [
        {"claim": "2 * x = 6", "tactic": "omega"},
        {"claim": "x = 4", "tactic": "omega"},
        {"claim": "x + bogus = 1", "tactic": "omega"},
        {"claim": "x = 3", "tactic": None},
    ]
    r = service.claims({"statement": STATEMENT, "steps": steps, "timeout_ms": 120000})
    assert [s["status"] for s in r["steps"]] == ["closed", "failed", "elab_error", "gap"]
    refuted = service.claims({"statement": STATEMENT, "steps": steps[1:2], "refute": "omega", "timeout_ms": 120000})
    assert refuted["steps"][0]["status"] == "refuted"


def test_probe_finds_trivial_automation(service) -> None:
    r = service.probe({"statement": STATEMENT, "trivial": ["omega", "decide"], "contradiction": ["omega"], "timeout_ms": 120000})
    closed = {(p["kind"], p["tactic"]): p["closed"] for p in r["probes"]}
    assert closed[("trivial", "omega")] is True and closed[("contradiction", "omega")] is False


def kernel_run(real_kernel, source: str, seconds: float = 20):
    return real_kernel.run("import Mathlib.Tactic.Linarith\n" + source, timeout_s=seconds)


def texts(output) -> str:
    return " ".join(m.text for m in output.messages)


def test_an_extra_axiom_shows_in_the_audit_of_the_kernel(real_kernel) -> None:
    output = kernel_run(real_kernel, "axiom evil : False\ntheorem t : False := evil\n#print axioms t\n")
    assert "evil" in texts(output)


def test_native_decide_adds_an_axiom_that_the_audit_names(real_kernel) -> None:
    output = kernel_run(real_kernel, "theorem t : 2 + 2 = 4 := by native_decide\n#print axioms t\n")
    # The axiom is named after the theorem, so only an allow-list of three names catches it.
    assert "native_decide" in texts(output)
    assert "native_decide" not in {"propext", "Classical.choice", "Quot.sound"}


def test_reading_a_file_during_elaboration_finds_nothing(real_kernel) -> None:
    if real_kernel.isolation.is_gvisor:
        # Under gVisor the root is the container's own image: /etc/passwd is that image's
        # file, world-readable and without secrets. What must stay out of reach is
        # anything privileged and anything of the host.
        output = kernel_run(real_kernel, '#eval do IO.println (← IO.FS.readFile "/etc/shadow")\n')
        assert "root:" not in texts(output)
        assert any(m.severity == "error" for m in output.messages)
        output = kernel_run(real_kernel, '#eval do IO.println (← System.FilePath.pathExists "/home/user")\n')
        assert "true" not in texts(output)
        return
    output = kernel_run(real_kernel, '#eval do IO.println (← IO.FS.readFile "/etc/passwd")\n')
    assert "root:" not in texts(output)


def test_writing_a_file_during_elaboration_fails(real_kernel) -> None:
    output = kernel_run(real_kernel, '#eval do IO.FS.writeFile "/pwned.txt" "x"\n')
    assert any(m.severity == "error" for m in output.messages)


def test_the_network_is_not_reachable(real_kernel) -> None:
    output = kernel_run(
        real_kernel,
        '#eval do let o ← IO.Process.output {cmd := "curl", args := #["-sS", "-m", "5", "https://example.com"]}; IO.println o.stdout\n',
    )
    assert "Example Domain" not in texts(output)


def test_the_environment_of_the_host_is_not_visible(real_kernel) -> None:
    output = kernel_run(real_kernel, '#eval do IO.println ((← IO.getEnv "DATABASE_URL").getD "unset")\n')
    assert "postgres" not in texts(output)


def test_an_endless_loop_is_killed_at_the_timeout(real_kernel) -> None:
    output = kernel_run(real_kernel, "#eval (do let mut i := 0; while true do i := i + 1; IO.println i : IO Unit)\n", seconds=6)
    assert output.timed_out or output.output_capped


def test_native_decide_through_the_service_is_not_accepted_by_the_audit(service) -> None:
    # The scan refuses the word; this proves the second layer on its own by driving the audit.
    from lean_service.comparator import audit_messages
    from lean_service.compose import compose_prove, parse_statement

    statement = parse_statement({"imports": ["Mathlib.Tactic.Linarith"], "source": "theorem t : 2 + 2 = 4"})
    composed = compose_prove(statement, "decide")
    composed.source = composed.source.replace("  decide", "  native_decide")
    run = service.kernel.run(composed.source, timeout_s=60)
    audit = audit_messages(composed, run.messages, finished=True)
    assert not audit.accepted and audit.reason == "axiom"


def test_endless_output_is_capped(real_kernel) -> None:
    output = kernel_run(real_kernel, '#eval (do while true do IO.println "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" : IO Unit)\n', seconds=30)
    assert output.output_capped or output.timed_out or output.crashed


def test_every_check_is_a_fresh_process(real_kernel) -> None:
    first = kernel_run(real_kernel, "theorem leftover : True := trivial\n")
    second = kernel_run(real_kernel, "#check leftover\n")
    assert any(m.severity == "error" for m in second.messages) and not first.timed_out


def test_prove_step_with_earlier_claims_as_hypotheses(service) -> None:
    steps = [{"claim": "2 * x = 6", "tactic": "omega"}, {"claim": "x = 3", "tactic": "omega"}]
    ok = service.prove_step({"statement": STATEMENT, "steps": steps, "index": 2, "proof": "omega", "timeout_ms": 120000})
    assert ok["accepted"]
    bad = service.prove_step({"statement": STATEMENT, "steps": [{"claim": "x = 4", "tactic": "omega"}], "index": 1, "proof": "omega", "timeout_ms": 120000})
    assert not bad["accepted"]
