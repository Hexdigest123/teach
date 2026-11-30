"""Assembles Lean files from checked parts.

Nothing from outside is compiled as a file. A request carries parts (imports, opens, the
statement, a tactic body, claims), each part is scanned for its role, and this module
builds the file around them with the service's own header, so that the layout is known to
the line: a message from Lean is mapped to the part that caused it by its line number.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from .scan import Finding, scan_body, scan_term, scan_text

# What a statement may import. The service has the Mathlib build and nothing else.
IMPORT_NAME = re.compile(r"^(Mathlib|Batteries|Aesop|Plausible)(\.[A-Z][A-Za-z0-9_]*)*$")
OPEN_LINE = re.compile(r"^open( scoped)?( [A-Z][A-Za-z0-9_.]*)+$")
NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
STATEMENT_HEAD = re.compile(r"^(theorem|lemma) +([A-Za-z_][A-Za-z0-9_]*)(?=[\s({\[⦃:])")
FACT = re.compile(r"^[A-Za-z_][A-Za-z0-9_'.₀-₉]*$")

HEADER_OPTIONS = (
    "set_option autoImplicit false",
    "set_option relaxedAutoImplicit false",
    "set_option linter.unusedVariables false",
    "set_option linter.unusedTactic false",
    "set_option linter.unreachableTactic false",
)

# Tactics a claim may be justified with: automation only, on the context of the claim.
# `facts` says whether a list of names may follow; `exact` and `apply` take exactly one.
CLAIM_TACTICS: dict[str, str] = {
    "omega": "none",
    "decide": "none",
    "tauto": "none",
    "positivity": "none",
    "rfl": "none",
    "trivial": "none",
    "ring": "none",
    "field_simp": "none",
    "aesop": "none",
    "simp": "list",
    "simp_all": "list",
    "norm_num": "list",
    "linarith": "list",
    "nlinarith": "list",
    "exact": "one",
    "apply": "one",
}
# Automation that may refute a claim by proving its negation.
REFUTE_TACTICS = ("omega", "decide", "simp", "norm_num", "linarith", "nlinarith", "positivity", "plausible")
# The automation that the sanity checks of an authored statement try.
TRIVIAL_TACTICS = ("decide", "simp", "omega", "norm_num", "trivial", "aesop")
CONTRADICTION_TACTICS = ("simp_all", "omega", "linarith", "norm_num", "aesop", "tauto")
MAX_STEPS = 40
MAX_FACTS = 12

END_MARKER = "teach_end_marker"


class SpecError(ValueError):
    """The request is wrong in a way the caller must fix. It is a 422, never a verdict."""

    def __init__(self, code: str, message: str, findings: list[Finding] | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.findings = findings or []


@dataclass(frozen=True)
class Statement:
    imports: tuple[str, ...]
    opens: tuple[str, ...]
    source: str
    name: str
    binders: str
    conclusion: str


@dataclass
class Segment:
    """A run of lines of the file that answers for one claim, probe or proof."""

    id: str
    kind: str
    start: int
    end: int
    index: int = 0


@dataclass
class Composed:
    source: str
    segments: list[Segment] = field(default_factory=list)
    header_lines: int = 0
    end_line: int = 0  # line of `#print axioms` of the end marker
    audit_line: int = 0  # line of `#print axioms` of the theorem; 0 when there is none
    theorem: str = ""


def split_statement(source: str) -> tuple[str, str, str]:
    """(name, binders, conclusion) of `theorem name binders : conclusion`. The conclusion
    starts at the first `:` outside every bracket."""
    head = STATEMENT_HEAD.match(source)
    if not head:
        raise SpecError("statement_form", "a statement starts with `theorem name`")
    rest = source[head.end() :]
    depth = 0
    pairs = {"(": ")", "[": "]", "{": "}", "⟨": "⟩", "⦃": "⦄", "⟦": "⟧"}
    closers = set(pairs.values())
    for index, ch in enumerate(rest):
        if ch in pairs:
            depth += 1
        elif ch in closers:
            depth -= 1
        elif ch == ":" and depth == 0:
            if rest[index + 1 : index + 2] == "=":
                raise SpecError("statement_form", "a statement has no `:=`")
            binders, conclusion = rest[:index].strip(), rest[index + 1 :].strip()
            if not conclusion:
                raise SpecError("statement_form", "the statement has no conclusion")
            return head.group(2), binders, conclusion
    raise SpecError("statement_form", "the statement has no `:` before its conclusion")


def parse_statement(spec: object) -> Statement:
    if not isinstance(spec, dict):
        raise SpecError("statement_form", "statement must be an object")
    imports, opens, source = spec.get("imports"), spec.get("opens", []), spec.get("source")
    if not isinstance(imports, list) or not imports or len(imports) > 12:
        raise SpecError("imports", "imports must be a list of one to twelve modules")
    for module in imports:
        if not isinstance(module, str) or not IMPORT_NAME.match(module):
            raise SpecError("imports", "imports are Mathlib, Batteries or Aesop modules")
    if not isinstance(opens, list) or len(opens) > 12:
        raise SpecError("opens", "opens must be a list of `open ...` lines")
    for line in opens:
        if not isinstance(line, str) or not OPEN_LINE.match(line):
            raise SpecError("opens", "an open line is `open A B` or `open scoped A`")
    if not isinstance(source, str):
        raise SpecError("statement_form", "source must be text")
    source = source.strip()
    head = STATEMENT_HEAD.match(source)
    if not head:
        raise SpecError("statement_form", "a statement starts with `theorem name`")
    if ":=" in source:
        raise SpecError("statement_form", "a statement has no `:=`")
    findings = scan_text(source[head.end() :])
    if findings:
        raise SpecError("statement_scan", "the statement contains a construct that is not allowed", findings)
    name, binders, conclusion = split_statement(source)
    return Statement(tuple(imports), tuple(opens), source, name, binders, conclusion)


def header_of(statement: Statement) -> list[str]:
    lines = [f"import {module}" for module in statement.imports]
    lines += list(HEADER_OPTIONS)
    lines += list(statement.opens)
    return lines


class _Writer:
    def __init__(self, header: list[str]) -> None:
        self.lines: list[str] = list(header)
        self.segments: list[Segment] = []

    @property
    def next_line(self) -> int:
        return len(self.lines) + 1

    def add(self, text: str, segment: tuple[str, str] | None = None) -> None:
        start = self.next_line
        block = text.split("\n")
        self.lines.extend(block)
        if segment:
            self.segments.append(Segment(segment[0], segment[1], start, start + len(block) - 1))

    def finish(self, header_lines: int) -> Composed:
        # The end marker: a message at its line proves that Lean got through the whole file.
        self.add(f"theorem {END_MARKER} : True := trivial")
        end_line = self.next_line
        self.add(f"#print axioms {END_MARKER}")
        return Composed("\n".join(self.lines) + "\n", self.segments, header_lines, end_line)


def _indent(text: str, by: str = "  ") -> str:
    return "\n".join(by + line if line.strip() else line for line in text.split("\n"))


def compose_elaborate(statement: Statement) -> Composed:
    writer = _Writer(header_of(statement))
    header_lines = len(writer.lines)
    writer.add(f"{statement.source} := by\n  sorry", ("statement", "statement"))
    composed = writer.finish(header_lines)
    composed.theorem = statement.name
    return composed


def compose_prove(statement: Statement, proof: str) -> Composed:
    findings = scan_body(proof)
    if findings:
        raise SpecError("proof_scan", "the proof contains a construct that is not allowed", findings)
    writer = _Writer(header_of(statement))
    header_lines = len(writer.lines)
    writer.add(f"{statement.source} := by\n{_indent(proof.strip(chr(10)))}", ("proof", "proof"))
    audit = writer.next_line
    writer.add(f"#print axioms {statement.name}")
    composed = writer.finish(header_lines)
    composed.audit_line = audit
    composed.theorem = statement.name
    return composed


@dataclass(frozen=True)
class Claim:
    """One step of a learner's proof as one claim. `tactic` None marks a gap: the translator
    needed something the learner did not write."""

    claim: str
    tactic: str | None
    facts: tuple[str, ...] = ()


def parse_claims(raw: object) -> list[Claim]:
    if not isinstance(raw, list) or not raw or len(raw) > MAX_STEPS:
        raise SpecError("steps", f"steps must be a list of one to {MAX_STEPS} claims")
    claims: list[Claim] = []
    for position, item in enumerate(raw, start=1):
        if not isinstance(item, dict) or set(item) - {"claim", "tactic", "facts"}:
            raise SpecError("steps", f"step {position}: a step has claim, tactic and facts")
        claim, tactic, facts = item.get("claim"), item.get("tactic"), item.get("facts", [])
        if not isinstance(claim, str):
            raise SpecError("steps", f"step {position}: the claim must be text")
        findings = scan_term(claim)
        if findings:
            raise SpecError("claim_scan", f"step {position}: the claim contains a construct that is not allowed", findings)
        if not isinstance(facts, list) or len(facts) > MAX_FACTS:
            raise SpecError("steps", f"step {position}: at most {MAX_FACTS} facts")
        names: list[str] = []
        for fact in facts:
            if not isinstance(fact, str) or not FACT.match(fact):
                raise SpecError("steps", f"step {position}: a fact is the name of a lemma or an earlier step")
            findings = scan_term(fact)
            if findings:
                raise SpecError("claim_scan", f"step {position}: a fact is not allowed", findings)
            match = re.fullmatch(r"step_(\d+)", fact)
            if match and not 1 <= int(match.group(1)) < position:
                raise SpecError("steps", f"step {position}: a step may only cite an earlier step")
            names.append(fact)
        if tactic is not None:
            if not isinstance(tactic, str) or tactic not in CLAIM_TACTICS:
                raise SpecError("tactic", f"step {position}: the justification must be one of the allowed automation tactics")
            allowed = CLAIM_TACTICS[tactic]
            if allowed == "none" and names:
                raise SpecError("tactic", f"step {position}: {tactic} takes no facts")
            if allowed == "one" and len(names) != 1:
                raise SpecError("tactic", f"step {position}: {tactic} takes exactly one fact")
        elif names:
            raise SpecError("steps", f"step {position}: a gap has no facts")
        claims.append(Claim(claim.strip(), tactic, tuple(names)))
    return claims


def render_tactic(tactic: str, facts: tuple[str, ...]) -> str:
    kind = CLAIM_TACTICS.get(tactic, "none")
    if kind == "one":
        return f"{tactic} {facts[0]}"
    if kind == "list" and facts:
        return f"{tactic} [{', '.join(facts)}]"
    return tactic


def _hypotheses(claims: list[Claim], upto: int, exclude: frozenset[int] = frozenset()) -> str:
    return " ".join(
        f"(step_{j} : {claims[j - 1].claim})" for j in range(1, upto) if j not in exclude
    )


def compose_claims(
    statement: Statement,
    claims: list[Claim],
    *,
    refute: bool = False,
    tactic: str | None = None,
    exclude: frozenset[int] = frozenset(),
) -> Composed:
    """Two `example`s per step: the binders of the statement, every earlier claim as a
    hypothesis, and as the goal the claim. The first fills the goal with a hole and only
    asks whether the claim is well-formed (`step_i:type`); the second carries the
    justification (`step_i:proof`), and is left out for a gap. A step then stands or falls
    on its own: a false or ill-typed step does not stop the others from being checked.
    With `refute` the goal of the second is the negation of the claim and the
    justification is `tactic`; the service writes the hole, nobody else does. A claim in
    `exclude` is not a hypothesis of the later steps: it did not elaborate, and a step that
    cites it would fail for that reason alone."""
    if refute and tactic not in REFUTE_TACTICS:
        raise SpecError("tactic", "refutation uses one of the listed automation tactics")
    writer = _Writer(header_of(statement))
    header_lines = len(writer.lines)
    for position, claim in enumerate(claims, start=1):
        given = f"{statement.binders} {_hypotheses(claims, position, exclude)}".strip()
        writer.add(
            f"example {given} : {claim.claim} := by\n  sorry", (f"step_{position}:type", "type")
        )
        if refute:
            writer.add(
                f"example {given} : ¬ ({claim.claim}) := by\n  {tactic}",
                (f"step_{position}:proof", "refute"),
            )
        elif claim.tactic is not None:
            writer.add(
                f"example {given} : {claim.claim} := by\n  {render_tactic(claim.tactic, claim.facts)}",
                (f"step_{position}:proof", "claim"),
            )
    return writer.finish(header_lines)


def compose_assembled(statement: Statement, claims: list[Claim]) -> Composed:
    """The whole proof for the approved statement: every claim as a `have`, then the last
    claim closes the goal. Only built when no step is a gap."""
    if any(c.tactic is None for c in claims):
        raise SpecError("gap", "a proof with a gap is never assembled")
    lines = []
    for position, claim in enumerate(claims, start=1):
        lines.append(f"have step_{position} : {claim.claim} := by")
        lines.append(f"  {render_tactic(claim.tactic or '', claim.facts)}")
    lines.append(f"exact step_{len(claims)}")
    return compose_prove(statement, "\n".join(lines))


STEP_THEOREM = "teach_step"


def compose_step_proof(statement: Statement, claims: list[Claim], index: int, proof: str) -> Composed:
    """A proof of one claim of a learner's proof, given every earlier claim as a hypothesis:
    the formaliser's own proof (T6). It is a theorem of its own so that its axioms can be
    audited; it says nothing about how the learner justified the step."""
    if not 1 <= index <= len(claims):
        raise SpecError("steps", "index is outside the steps")
    findings = scan_body(proof)
    if findings:
        raise SpecError("proof_scan", "the proof contains a construct that is not allowed", findings)
    given = f"{statement.binders} {_hypotheses(claims, index)}".strip()
    writer = _Writer(header_of(statement))
    header_lines = len(writer.lines)
    writer.add(
        f"theorem {STEP_THEOREM} {given} : {claims[index - 1].claim} := by\n"
        f"{_indent(proof.strip(chr(10)))}",
        ("proof", "proof"),
    )
    audit = writer.next_line
    writer.add(f"#print axioms {STEP_THEOREM}")
    composed = writer.finish(header_lines)
    composed.audit_line = audit
    composed.theorem = STEP_THEOREM
    return composed


def compose_probes(statement: Statement, trivial: tuple[str, ...], contradiction: tuple[str, ...]) -> Composed:
    writer = _Writer(header_of(statement))
    header_lines = len(writer.lines)
    for tactic in trivial:
        if tactic not in TRIVIAL_TACTICS:
            raise SpecError("tactic", "a probe uses one of the listed automation tactics")
        writer.add(f"example {statement.binders} : {statement.conclusion} := by\n  {tactic}", (f"trivial:{tactic}", "trivial"))
    for tactic in contradiction:
        if tactic not in CONTRADICTION_TACTICS:
            raise SpecError("tactic", "a probe uses one of the listed automation tactics")
        writer.add(f"example {statement.binders} : False := by\n  {tactic}", (f"contradiction:{tactic}", "contradiction"))
    return writer.finish(header_lines)
