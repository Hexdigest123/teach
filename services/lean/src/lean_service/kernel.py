"""The kernel: what turns a Lean file into messages.

`LeanKernel` runs the pinned `lean` in a fresh process for every file, inside the isolation,
with the file on stdin so that nothing is written. `FakeKernel` is for tests and for
machines without the toolchain: it decides by markers in the text, never by mathematics, and
the service reports `kernel: "fake"` so that no result of it can be mistaken for Lean's.
"""

from __future__ import annotations

import json
import os
import re
import resource
import signal
import subprocess
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol

from .isolation import Isolation

MAX_OUTPUT_BYTES = 2 * 1024 * 1024
MAX_MESSAGE_CHARS = 1500
MAX_MESSAGES = 400


@dataclass
class Message:
    severity: str  # "error" | "warning" | "information"
    line: int
    column: int
    end_line: int
    text: str

    def as_dict(self) -> dict[str, Any]:
        return {
            "severity": self.severity,
            "line": self.line,
            "column": self.column,
            "end_line": self.end_line,
            "text": self.text,
        }


@dataclass
class KernelOutput:
    messages: list[Message] = field(default_factory=list)
    exit_code: int | None = 0
    timed_out: bool = False
    output_capped: bool = False
    elapsed_ms: int = 0
    stderr_tail: str = ""
    crashed: bool = False


class Kernel(Protocol):
    name: str

    def run(self, source: str, *, timeout_s: float) -> KernelOutput: ...

    def versions(self) -> dict[str, str]: ...


def parse_json_lines(raw: str) -> list[Message]:
    """One JSON object per line, as `lean --json` writes them. Lines that are not JSON (a
    panic message, for instance) are kept as errors at line 0 so that they are not lost."""
    out: list[Message] = []
    for line in raw.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            obj = json.loads(line)
            pos = obj.get("pos") or {}
            end = obj.get("endPos") or pos
            out.append(
                Message(
                    str(obj.get("severity", "error")),
                    int(pos.get("line", 0)),
                    int(pos.get("column", 0)),
                    int(end.get("line", pos.get("line", 0))),
                    str(obj.get("data", ""))[:MAX_MESSAGE_CHARS],
                )
            )
        except (ValueError, TypeError, AttributeError):
            out.append(Message("error", 0, 0, 0, "unreadable output: " + line[:200]))
        if len(out) >= MAX_MESSAGES:
            break
    return out


class LeanKernel:
    name = "lean"

    def __init__(
        self,
        *,
        lean_bin: str,
        project_dir: str,
        isolation: Isolation,
        memory_mb: int,
        threads: int = 2,
    ) -> None:
        self.lean_bin = str(Path(lean_bin).resolve())
        self.sysroot = str(Path(self.lean_bin).parent.parent)
        self.project_dir = str(Path(project_dir).resolve())
        self.isolation = isolation
        self.memory_mb = memory_mb
        self.threads = threads
        self.lean_path = self._lean_path()

    def _lean_path(self) -> list[str]:
        paths = []
        packages = Path(self.project_dir) / ".lake" / "packages"
        if packages.is_dir():
            for entry in sorted(packages.iterdir()):
                lib = entry / ".lake" / "build" / "lib" / "lean"
                if lib.is_dir():
                    paths.append(str(lib))
        return paths

    def versions(self) -> dict[str, str]:
        version = "unknown"
        try:
            done = subprocess.run([self.lean_bin, "--version"], capture_output=True, text=True, timeout=20, check=False)
            match = re.search(r"version (\S+?),", done.stdout)
            version = match.group(1) if match else done.stdout.strip()[:60]
        except (OSError, subprocess.SubprocessError):
            pass
        return {"lean": version, "mathlib": mathlib_rev(self.project_dir)}

    def available(self) -> bool:
        return Path(self.lean_bin).is_file() and bool(self.lean_path)

    def run(self, source: str, *, timeout_s: float) -> KernelOutput:
        env = {
            "PATH": "/usr/bin:/bin",
            "HOME": "/tmp",
            "TMPDIR": "/tmp",
            "LANG": "C.UTF-8",
            "LEAN_PATH": ":".join(self.lean_path),
        }
        argv = [
            self.lean_bin, "--stdin", "--json", f"--memory={self.memory_mb}",
            f"--threads={self.threads}",
        ]
        command = self.isolation.command(
            argv, readonly=[self.sysroot, *self.lean_path], env=env, tmp_kb=64 * 1024
        )
        started = time.monotonic()
        cpu = int(timeout_s) + 10

        def limits() -> None:
            resource.setrlimit(resource.RLIMIT_CPU, (cpu, cpu))
            resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
            resource.setrlimit(resource.RLIMIT_NOFILE, (512, 512))

        proc = subprocess.Popen(  # noqa: S603
            command,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=env if self.isolation.bwrap is None else {"PATH": "/usr/bin:/bin"},
            cwd="/tmp",
            start_new_session=True,
            preexec_fn=limits,  # noqa: PLW1509
        )
        chunks: list[bytes] = []
        size = 0
        capped = threading.Event()

        def drain() -> None:
            nonlocal size
            assert proc.stdout is not None
            while True:
                block = proc.stdout.read(65536)
                if not block:
                    return
                size += len(block)
                if size > MAX_OUTPUT_BYTES:
                    capped.set()
                    _kill(proc)
                    return
                chunks.append(block)

        tail: list[bytes] = []

        def drain_err() -> None:
            assert proc.stderr is not None
            data = proc.stderr.read(8192)
            tail.append(data)

        threads = [threading.Thread(target=drain, daemon=True), threading.Thread(target=drain_err, daemon=True)]
        for t in threads:
            t.start()
        try:
            assert proc.stdin is not None
            proc.stdin.write(source.encode("utf-8"))
            proc.stdin.close()
        except (BrokenPipeError, OSError):
            pass
        timed_out = False
        try:
            proc.wait(timeout=timeout_s)
        except subprocess.TimeoutExpired:
            timed_out = True
            _kill(proc)
            proc.wait()
        for t in threads:
            t.join(timeout=5)
        text = b"".join(chunks).decode("utf-8", errors="replace")
        code = proc.returncode
        # Exit code 1 is "Lean reported errors", which is a normal result. A signal, or
        # anything else without messages, is a crash of the process.
        crashed = (code is not None and code < 0 and not timed_out and not capped.is_set()) or (
            code not in (0, 1, None) and not timed_out and not capped.is_set()
        )
        return KernelOutput(
            messages=parse_json_lines(text),
            exit_code=code,
            timed_out=timed_out,
            output_capped=capped.is_set(),
            elapsed_ms=int((time.monotonic() - started) * 1000),
            stderr_tail=b"".join(tail).decode("utf-8", errors="replace")[-400:],
            crashed=crashed,
        )


def _kill(proc: subprocess.Popen[bytes]) -> None:
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        try:
            proc.kill()
        except ProcessLookupError:
            pass


def mathlib_rev(project_dir: str) -> str:
    try:
        manifest = json.loads((Path(project_dir) / "lake-manifest.json").read_text(encoding="utf-8"))
        for package in manifest.get("packages", []):
            if package.get("name") == "mathlib":
                return str(package.get("rev", "unknown"))
    except (OSError, ValueError):
        pass
    return "unknown"


# A fake kernel. It reads the file the way the composer wrote it: commands start with
# `example`, `theorem` or `#print` at the start of a line.
_COMMAND = re.compile(r"^(example|theorem|#print axioms)\b", re.M)
_BAD_IDENT = re.compile(r"\bbad_\w+")
_FALSE_IDENT = re.compile(r"\bfalse_\w+")
Script = Callable[[str], list[Message]]


class FakeKernel:
    """Decides by markers. An identifier that starts with `bad_` does not exist (the claim
    does not elaborate); an identifier that starts with `false_` is a false statement that no
    automation proves and that automation refutes; `sorry` warns; `Classical.choice` is an
    allowed axiom, `stealth_ax` is not. Nothing else is ever refused."""

    name = "fake"

    def __init__(self, script: Script | None = None, *, delay_s: float = 0.0) -> None:
        self.script = script
        self.delay_s = delay_s
        self.calls = 0
        self.sources: list[str] = []

    def versions(self) -> dict[str, str]:
        return {"lean": "fake", "mathlib": "fake"}

    def run(self, source: str, *, timeout_s: float) -> KernelOutput:
        self.calls += 1
        self.sources.append(source)
        if self.delay_s:
            time.sleep(min(self.delay_s, timeout_s + 1))
            if self.delay_s > timeout_s:
                return KernelOutput(exit_code=None, timed_out=True, elapsed_ms=int(timeout_s * 1000))
        if self.script is not None:
            return KernelOutput(messages=self.script(source), exit_code=1 if any(m.severity == "error" for m in self.script(source)) else 0)
        messages = self._decide(source)
        return KernelOutput(messages=messages, exit_code=1 if any(m.severity == "error" for m in messages) else 0)

    def _decide(self, source: str) -> list[Message]:
        lines = source.split("\n")
        starts = [m.start() for m in _COMMAND.finditer(source)]
        out: list[Message] = []
        for index, start in enumerate(starts):
            end = starts[index + 1] if index + 1 < len(starts) else len(source)
            block = source[start:end].rstrip("\n")
            line = source.count("\n", 0, start) + 1
            height = block.count("\n")
            if block.startswith("#print axioms"):
                name = block.split()[2]
                axioms = []
                if "Classical.choice" in source:
                    axioms = ["propext", "Classical.choice", "Quot.sound"]
                if "stealth_ax" in source:
                    axioms.append("stealth_ax")
                text = (
                    f"'{name}' depends on axioms: [{', '.join(axioms)}]"
                    if axioms
                    else f"'{name}' does not depend on any axioms"
                )
                out.append(Message("information", line, 0, line, text))
                continue
            head, _, rest = block.partition(":= by")
            body = rest.strip()
            if _BAD_IDENT.search(head):
                out.append(Message("error", line, 0, line, "unknown identifier"))
                continue
            negated = "¬ (" in head
            false = bool(_FALSE_IDENT.search(head.split(" : ")[-1] if " : " in head else head))
            if body == "sorry":
                out.append(Message("warning", line, 0, line, "declaration uses `sorry`"))
            elif false and not negated:
                out.append(Message("error", line + min(1, height), 2, line + min(1, height), "tactic failed"))
            elif negated and not false:
                out.append(Message("error", line + min(1, height), 2, line + min(1, height), "tactic failed"))
            elif _BAD_IDENT.search(body):
                out.append(Message("error", line + min(1, height), 2, line + min(1, height), "unknown identifier"))
            elif "sorry" in body:
                out.append(Message("warning", line, 0, line, "declaration uses `sorry`"))
        del lines
        return out
