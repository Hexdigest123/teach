"""The comparator: does this file prove the approved statement and nothing else?

The toolchain's own comparator (leanprover/comparator) compares the compiled challenge and
solution modules and rejects extra axioms, `sorry` and redefinitions. It needs `landrun`
and `lean4export`, which are not part of this service yet (OPEN, see docs/07). This module
does the same job at two points, both implemented here:

* before Lean runs, on the text: the file is the service's header, then the approved
  statement byte for byte, then the proof, every line of it indented, then the audit lines.
  No other command can sit between them, nothing is redefined because nothing but the
  theorem is declared, and the proof is scanned again.
* after Lean ran, on its messages: no error, no use of `sorry`, and `#print axioms` of the
  theorem names only the three axioms of classical mathematics in Lean (`propext`,
  `Classical.choice`, `Quot.sound`). That catches `native_decide`, an axiom brought in
  through a name the scan did not know, and `sorryAx` in any disguise.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from .compose import END_MARKER, Composed, Statement, header_of
from .kernel import Message
from .scan import Finding, scan_body

ALLOWED_AXIOMS = frozenset({"propext", "Classical.choice", "Quot.sound"})
_AXIOMS_LINE = re.compile(r"depends on axioms: \[(.*)\]", re.S)


def check_assembled(statement: Statement, composed: Composed) -> list[Finding]:
    """The structural check of the file that is about to be compiled."""
    lines = composed.source.split("\n")
    header = header_of(statement)
    if lines[: len(header)] != header:
        return [Finding("comparator_header", "the header is not the approved header")]
    statement_lines = statement.source.split("\n")
    start = len(header)
    block = lines[start : start + len(statement_lines)]
    expected = [*statement_lines[:-1], statement_lines[-1] + " := by"]
    if block != expected:
        return [Finding("comparator_statement", "the statement is not the approved statement")]
    proof_start = start + len(statement_lines)
    audit_index = composed.audit_line - 1
    if composed.audit_line == 0:
        return [Finding("comparator_audit", "there is no axiom audit")]
    proof = lines[proof_start:audit_index]
    if not proof or any(line.strip() and not line.startswith("  ") for line in proof):
        return [Finding("comparator_layout", "every line of the proof is indented")]
    findings = scan_body("\n".join(proof))
    if findings:
        return findings
    tail = lines[audit_index:]
    if tail != [
        f"#print axioms {statement.name}",
        f"theorem {END_MARKER} : True := trivial",
        f"#print axioms {END_MARKER}",
        "",
    ]:
        return [Finding("comparator_tail", "the file does not end with the audit")]
    if statement.name == END_MARKER:
        return [Finding("comparator_name", "the theorem has a reserved name")]
    return []


@dataclass
class Audit:
    accepted: bool
    reason: str  # "ok" | "error" | "sorry" | "axiom" | "no_audit" | "incomplete"
    axioms: list[str]
    detail: str = ""


def audit_messages(composed: Composed, messages: list[Message], *, finished: bool) -> Audit:
    """Decides on what Lean said. Only the message at the audit line counts for the axioms;
    a message that the proof itself could produce is never trusted for it."""
    errors = [m for m in messages if m.severity == "error"]
    if errors:
        first = errors[0]
        return Audit(False, "error", [], f"line {first.line}: {first.text[:300]}")
    if any("sorry" in m.text.lower() for m in messages if m.severity != "information"):
        return Audit(False, "sorry", [], "the proof uses sorry")
    if not finished:
        return Audit(False, "incomplete", [], "Lean did not reach the end of the file")
    at_audit = [m for m in messages if m.line == composed.audit_line and m.severity == "information"]
    if len(at_audit) != 1:
        return Audit(False, "no_audit", [], "the axiom audit is missing")
    text = at_audit[0].text
    if "does not depend on any axioms" in text and composed.theorem in text:
        return Audit(True, "ok", [])
    match = _AXIOMS_LINE.search(text)
    if not match or f"'{composed.theorem}'" not in text:
        return Audit(False, "no_audit", [], "the axiom audit is unreadable")
    axioms = [a.strip() for a in match.group(1).split(",") if a.strip()]
    extra = [a for a in axioms if a not in ALLOWED_AXIOMS]
    if extra:
        return Audit(False, "axiom", axioms, "the proof depends on " + ", ".join(extra[:5]))
    return Audit(True, "ok", axioms)
