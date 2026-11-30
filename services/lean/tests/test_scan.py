import pytest

from lean_service.scan import scan_body, scan_term

HOSTILE_BODIES = {
    "sorry": "sorry",
    "sorry in a have": "have h : 1 = 1 := by sorry\nexact h",
    "admit": "admit",
    "sorryAx directly": "exact sorryAx _ false",
    "sorry through a namespace": "exact Foo.sorry",
    "extra axiom": "axiom evil : False\nexact evil.elim",
    "native decide": "native_decide",
    "ofReduceBool": "exact Lean.ofReduceBool _ _ rfl",
    "decide native": "decide +native",
    "redefinition": "def Nat.add (a b : Nat) : Nat := 0\nrfl",
    "instance": "instance : Inhabited Nat := ⟨5⟩\nrfl",
    "second theorem": "skip\ntheorem other : False := by simp",
    "eval output": "#eval IO.println 1",
    "print command": "#print axioms foo",
    "exit": "#exit",
    "import": "import Lean",
    "open Lean": "open Lean in simp",
    "metaprogramming namespace": "exact Lean.Elab.Command.elabCommand _",
    "IO": "exact IO.FS.readFile _",
    "System": "exact System.FilePath.mk _",
    "macro": "macro \"evil\" : tactic => `(tactic| sorry)",
    "elab": "elab \"evil\" : tactic => pure ()",
    "syntax": "syntax \"evil\" : tactic",
    "notation": "notation \"x\" => 3",
    "initialize": "initialize foo : IO.Ref Nat ← IO.mkRef 0",
    "run_cmd": "run_cmd Lean.logInfo \"x\"",
    "set_option": "set_option maxRecDepth 100000 in simp",
    "attribute": "attribute [simp] foo",
    "attribute syntax": "@[simp] lemma x : True := trivial",
    "unsafe": "unsafe def f := 1",
    "implemented_by": "exact foo",  # placeholder, replaced below
    "line comment hides nothing": "simp -- sorry",
    "block comment": "simp /- sorry -/",
    "string literal": 'exact "sorry"',
    "char literal": "exact 'a'",
    "guillemets": "exact «sorry»",
    "zero width space": "so​rry",
    "bidi override": "simp ‮",
    "control character": "simp\u0000",
    "quotation": "exact `(1)",
    "include_str": "exact include_str \"/etc/passwd\"",
    "namespace": "namespace Foo",
    "end": "end Foo",
    "variable": "variable (x : Nat)",
    "unbalanced": "exact (1",
    "empty": "   ",
}
HOSTILE_BODIES["implemented_by"] = "exact implemented_by"


@pytest.mark.parametrize("name", sorted(HOSTILE_BODIES))
def test_hostile_body_is_refused(name: str) -> None:
    assert scan_body(HOSTILE_BODIES[name]), name


@pytest.mark.parametrize(
    "body",
    [
        "omega",
        "linarith [h1, h2]",
        "simp at h ⊢",
        "exact ⟨x, by omega⟩",
        "have h' : x ≤ y := by linarith\nexact h'",
        "intro x\nrcases h with ⟨a, b⟩\nexact Module.finrank_pos",
        "calc x = y := by simp\n  _ = z := by simp",
        "exact Polynomial.eval_add _ _ _",
        "exact f $ x",
        "induction n with\n| zero => simp\n| succ n ih => omega",
        "exact init",
    ],
)
def test_ordinary_proofs_pass(body: str) -> None:
    assert scan_body(body) == []


def test_a_term_is_one_line_without_assignment() -> None:
    assert scan_term("x + 1 ≤ y") == []
    assert scan_term("x\ntheorem foo")
    assert scan_term("let x := 1; x = 1")
    assert scan_term("   ")


def test_findings_do_not_echo_the_text() -> None:
    findings = scan_body("exact secret_marker_value; sorry")
    assert findings and "secret_marker_value" not in str(findings)


def test_oversized_text_is_refused() -> None:
    assert scan_body("simp\n" * 20_000)
