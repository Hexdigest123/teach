import pytest

from lean_service.compose import (
    SpecError,
    compose_assembled,
    compose_claims,
    compose_prove,
    parse_claims,
    parse_statement,
    split_statement,
)


def statement(source: str = "theorem t (x : ℕ) (h : 0 < x) : 1 ≤ x", **extra: object):
    return parse_statement({"imports": ["Mathlib.Tactic.Linarith"], "source": source, **extra})


def test_statement_is_split_at_the_colon_outside_brackets() -> None:
    assert split_statement("theorem t (f : ℕ → ℕ) {a : ℕ} [Fintype α] : f a = a") == (
        "t",
        "(f : ℕ → ℕ) {a : ℕ} [Fintype α]",
        "f a = a",
    )
    assert split_statement("theorem t : ∀ x : ℕ, x = x")[2] == "∀ x : ℕ, x = x"


@pytest.mark.parametrize(
    "source",
    [
        "lemma_without_theorem (x : ℕ) : x = x",
        "theorem t (x : ℕ) : x = x := rfl",
        "theorem t (x : ℕ) x = x",
        "theorem t : sorry",
        "theorem t : 1 = 1\ndef evil := 1",
        "theorem t : True /- c -/",
    ],
)
def test_bad_statements_are_refused(source: str) -> None:
    with pytest.raises(SpecError):
        statement(source)


@pytest.mark.parametrize("module", ["Lean", "Lean.Elab", "Init", "Std.Data", "mathlib", "Mathlib/../x", "Mathlib.X;import Lean"])
def test_only_mathlib_family_imports(module: str) -> None:
    with pytest.raises(SpecError):
        parse_statement({"imports": [module], "source": "theorem t : True"})


def test_opens_are_restricted() -> None:
    with pytest.raises(SpecError):
        statement(opens=["open Lean in"])
    assert statement(opens=["open Finset", "open scoped BigOperators"]).opens


def test_prove_layout_maps_lines() -> None:
    composed = compose_prove(statement(), "intro\nomega")
    lines = composed.source.split("\n")
    proof = composed.segments[0]
    assert lines[proof.start - 1].startswith("theorem t")
    assert lines[proof.end - 1] == "  omega"
    assert lines[composed.audit_line - 1] == "#print axioms t"
    assert lines[composed.end_line - 1] == "#print axioms teach_end_marker"


def test_auto_implicit_is_off() -> None:
    assert "set_option autoImplicit false" in compose_prove(statement(), "omega").source


def test_claims_become_independent_examples() -> None:
    steps = parse_claims(
        [
            {"claim": "0 < x + 1", "tactic": "omega"},
            {"claim": "1 ≤ x + 1", "tactic": "linarith", "facts": ["step_1"]},
            {"claim": "1 ≤ x", "tactic": None},
        ]
    )
    composed = compose_claims(statement(), steps)
    ids = [s.id for s in composed.segments]
    assert ids == ["step_1:type", "step_1:proof", "step_2:type", "step_2:proof", "step_3:type"]
    assert "(step_1 : 0 < x + 1)" in composed.source
    assert "linarith [step_1]" in composed.source
    refuted = compose_claims(statement(), steps[:1], refute=True, tactic="omega")
    assert "¬ (0 < x + 1)" in refuted.source


def test_excluded_claim_is_not_a_hypothesis() -> None:
    steps = parse_claims([{"claim": "bad", "tactic": "omega"}, {"claim": "True", "tactic": "trivial"}])
    composed = compose_claims(statement(), steps, exclude=frozenset({1}))
    assert "(step_1" not in composed.source


@pytest.mark.parametrize(
    "steps",
    [
        [],
        [{"claim": "x = 1", "tactic": "sorry"}],
        [{"claim": "x = 1", "tactic": "exact?"}],
        [{"claim": "x = 1", "tactic": "omega", "facts": ["step_1"]}],
        [{"claim": "x = 1", "tactic": "linarith", "facts": ["step_2"]}],
        [{"claim": "x = 1", "tactic": "linarith", "facts": ["foo bar"]}],
        [{"claim": "x = 1", "tactic": "exact", "facts": []}],
        [{"claim": "x = 1\n#eval 1", "tactic": "omega"}],
        [{"claim": "x = 1", "tactic": None, "facts": ["Nat.add_comm"]}],
        [{"claim": "x = 1", "tactic": "omega", "extra": 1}],
        [{"claim": "x := 1", "tactic": "omega"}],
    ],
)
def test_claims_that_leave_the_protocol_are_refused(steps: list[dict[str, object]]) -> None:
    with pytest.raises(SpecError):
        parse_claims(steps)


def test_a_proof_with_a_gap_is_never_assembled() -> None:
    steps = parse_claims([{"claim": "True", "tactic": None}])
    with pytest.raises(SpecError):
        compose_assembled(statement(), steps)
