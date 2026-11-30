"""Source-level scan of text that a model or a person wrote and that goes into a Lean file.

Compiling Lean runs code: macros, `#eval`, `initialize`, `run_cmd` and the like execute at
elaboration time, and `import` reads files. The service therefore never compiles text it
has not scanned, and it never takes a whole file from outside: it assembles the file from
parts (imports, opens, the approved statement, a tactic body or claims) and scans each part
for its role.

The scan is a deny-list on a conservative reading of the text, so it is the first of three
layers and not the only one: the second is the sandbox (no network, read-only filesystem,
resource limits), the third is the audit after compilation (`#print axioms` on the
theorem, no `sorry`, no error). Where the scan and Lean could disagree about the extent of
a comment or a string, the scan refuses the construct instead of interpreting it: comments,
strings, character literals, guillemets and control characters do not appear in scanned
text at all.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

MAX_PART_BYTES = 64 * 1024

# A word, or a component of a dotted name, that never appears. Compared case-sensitively as
# Lean spells it (`Module` is the algebra class, `module` is a keyword), after splitting
# identifiers at dots, so `x.sorry` and `Nat.sorryAx` are both caught. `#eval`, `#print` and
# the other `#` commands are refused as a character rule, not as words.
FORBIDDEN_WORDS = frozenset(
    {
        # proof holes and added axioms
        "sorry", "sorryAx", "admit", "axiom", "opaque", "constant", "unsafe", "partial",
        "implemented_by", "extern", "export", "noncomputable", "native_decide", "ofReduceBool",
        "reduceBool", "reduceNat", "native",
        # code that runs at elaboration time
        "macro", "macro_rules", "syntax", "elab", "elab_rules", "declare_syntax_cat", "notation",
        "infix", "infixl", "infixr", "prefix", "postfix", "initialize", "builtin_initialize",
        "run_cmd", "run_tac", "run_elab", "run_meta", "by_elab", "unif_hint", "attribute",
        "deriving", "compile_inductive", "derive_handler", "register_option",
        "register_simp_attr", "simproc", "dsimproc", "add_decl_doc",
        # input and output, files, the process
        "include_str", "include", "import", "dbg_trace", "dbgTrace", "dbgTraceIfShared",
        "dbgSleep", "panic", "unreachable", "assert", "unsafeCast", "ptrAddrUnsafe",
        # structure of a file: the service owns it
        "namespace", "section", "end", "variable", "universe", "open", "set_option", "def",
        "abbrev", "instance", "structure", "class", "inductive", "mutual", "theorem", "lemma",
        "example", "local", "scoped", "private", "protected", "meta", "public", "module",
        "prelude", "builtin", "where", "alias", "irreducible_def",
    }
)

# Namespaces that give access to the metaprogramming layer and the runtime. Only the first
# component of a dotted name counts, and only with this capitalisation (`init` stays a name).
FORBIDDEN_NAMESPACES = frozenset(
    {"Lean", "Std", "Init", "IO", "System", "Batteries", "Aesop", "Plausible", "Qq", "ImportGraph"}
)

# `'` is part of an identifier (`h'`, `x'`); a `'` that opens a character literal is not.
_WORD = re.compile(r"[A-Za-z_Ͱ-Ͽἀ-῿℀-⅏\U0001d400-\U0001d7ff][\w'!?₀-₉ₐ-ₜ]*")
_STRUCTURAL_BRACKETS = {"(": ")", "[": "]", "{": "}", "⟨": "⟩", "⦃": "⦄", "⟦": "⟧"}
_CLOSERS = {v: k for k, v in _STRUCTURAL_BRACKETS.items()}


@dataclass(frozen=True)
class Finding:
    """One reason to refuse a text. `code` is stable; `detail` never echoes much of the text."""

    code: str
    detail: str
    line: int = 0

    def as_dict(self) -> dict[str, object]:
        return {"code": self.code, "detail": self.detail, "line": self.line}


def _bad_character(ch: str) -> bool:
    if ch in "\n\t ":
        return False
    category = unicodedata.category(ch)
    # Control, format (zero-width, bidirectional marks), surrogates, private use, unassigned.
    return category in {"Cc", "Cf", "Cs", "Co", "Cn"} or ch in "   "


def _scan_characters(text: str) -> list[Finding]:
    findings: list[Finding] = []
    if len(text.encode("utf-8")) > MAX_PART_BYTES:
        findings.append(Finding("too_large", "text is longer than the limit"))
        return findings
    line = 1
    for ch in text:
        if ch == "\n":
            line += 1
        elif _bad_character(ch):
            findings.append(Finding("bad_character", f"U+{ord(ch):04X} is not allowed", line))
            break
    return findings


def _scan_literals(text: str) -> list[Finding]:
    """No comments, doc comments, strings, character literals, guillemets or raw strings."""
    findings: list[Finding] = []
    line = 1
    previous = ""
    for index, ch in enumerate(text):
        if ch == "\n":
            line += 1
        pair = text[index : index + 2]
        if pair == "--":
            findings.append(Finding("comment", "comments are not allowed", line))
        elif pair in ("/-", "-/"):
            findings.append(Finding("comment", "block comments are not allowed", line))
        elif ch == '"':
            findings.append(Finding("string", "string literals are not allowed", line))
        elif ch in "«»":
            findings.append(Finding("guillemet", "escaped names are not allowed", line))
        elif ch == "'" and not (previous and (previous.isalnum() or previous in "_'")):
            findings.append(Finding("char_literal", "character literals are not allowed", line))
        elif ch == "#" and text[index + 1 : index + 2] not in ("", " ", "\n"):
            # `#eval`, `#print`, `#check`, `#reduce`, `#exit`, and `#[` arrays are all refused;
            # a lone `#` never appears in what the service accepts.
            findings.append(Finding("hash_command", "commands that start with # are not allowed", line))
        elif ch == "%" and text[index + 1 : index + 2] == "[":
            findings.append(Finding("macro_syntax", "quotation syntax is not allowed", line))
        elif pair in ("`(", "``") or ch == "`":
            findings.append(Finding("quotation", "name and syntax quotations are not allowed", line))
        elif ch == "@" and text[index + 1 : index + 2] == "[":
            findings.append(Finding("attribute", "attributes are not allowed", line))
        previous = ch
        if len(findings) >= 5:
            break
    return findings


def words_of(text: str) -> list[tuple[str, int, bool]]:
    """The words of `text`: (word, line, first component of its dotted name)."""
    out: list[tuple[str, int, bool]] = []
    line = 1
    pos = 0
    while pos < len(text):
        ch = text[pos]
        if ch == "\n":
            line += 1
            pos += 1
            continue
        match = _WORD.match(text, pos)
        if not match:
            pos += 1
            continue
        end = match.end()
        first = True
        out.append((match.group(0), line, first))
        # A dotted name continues across dots with no space around them.
        while end < len(text) and text[end] == ".":
            nxt = _WORD.match(text, end + 1)
            if not nxt:
                break
            out.append((nxt.group(0), line, False))
            end = nxt.end()
        pos = end
    return out


def _scan_words(text: str) -> list[Finding]:
    findings: list[Finding] = []
    for word, line, first in words_of(text):
        base = word.rstrip("'!?")
        if base in FORBIDDEN_WORDS or "sorry" in base.lower() or "axiom" in base.lower():
            findings.append(Finding("forbidden_word", f"`{base[:40]}` is not allowed", line))
        elif first and base in FORBIDDEN_NAMESPACES:
            findings.append(Finding("forbidden_namespace", f"`{base}` is not allowed", line))
        if len(findings) >= 5:
            break
    return findings


def _scan_brackets(text: str) -> list[Finding]:
    stack: list[str] = []
    line = 1
    for ch in text:
        if ch == "\n":
            line += 1
        elif ch in _STRUCTURAL_BRACKETS:
            stack.append(ch)
        elif ch in _CLOSERS:
            if not stack or stack.pop() != _CLOSERS[ch]:
                return [Finding("brackets", "brackets do not match", line)]
    if stack:
        return [Finding("brackets", "brackets are not closed", line)]
    return []


def scan_text(text: str, *, allow_newlines: bool = True) -> list[Finding]:
    """Every part is scanned with this. An empty list means nothing was found."""
    if not isinstance(text, str):
        return [Finding("not_text", "expected text")]
    findings = _scan_characters(text)
    if findings:
        return findings
    if not allow_newlines and "\n" in text:
        return [Finding("newline", "a single line is required")]
    findings = _scan_literals(text)
    if findings:
        return findings
    findings = _scan_words(text)
    if findings:
        return findings
    return _scan_brackets(text)


def scan_body(text: str) -> list[Finding]:
    """A tactic body that is placed after `:= by`. Every line is indented by the service, so a
    line that starts a command cannot come out of this text; the scan has already refused the
    command words. `:=` is not refused: `have h : t := by simp` is ordinary."""
    findings = scan_text(text)
    if findings:
        return findings
    if not text.strip():
        return [Finding("empty", "the proof is empty")]
    return []


def scan_term(text: str) -> list[Finding]:
    """A claim or another term on one line."""
    findings = scan_text(text, allow_newlines=False)
    if findings:
        return findings
    if not text.strip():
        return [Finding("empty", "the claim is empty")]
    if ":=" in text:
        return [Finding("assignment", "`:=` does not appear in a term")]
    return []
