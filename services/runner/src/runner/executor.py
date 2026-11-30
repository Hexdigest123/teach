"""Runs one execution: untrusted code, one entry point, a list of inputs.

The result is data: per-input outputs or errors, captured stdout, exit status and
timing. The executor has no notion of expected values and never returns a verdict.
"""

from __future__ import annotations

import json
import os
import selectors
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass, fields
from pathlib import Path
from typing import Any

from .isolation import Isolation

HARNESS_SOURCE = Path(__file__).with_name("harness.py").read_text(encoding="utf-8")


@dataclass(frozen=True)
class Limits:
    wall_seconds: float = 10.0  # whole execution, enforced by the parent
    cpu_seconds: int = 5  # RLIMIT_CPU of the sandboxed process
    input_seconds: float = 2.0  # one call, enforced by a timer in the harness
    memory_mb: int = 768  # RLIMIT_AS
    processes: int = 16  # tasks (processes and threads) the code may add
    file_size_kb: int = 4096  # RLIMIT_FSIZE, one file
    tmp_kb: int = 16384  # whole writable area (bubblewrap tmpfs size)
    open_files: int = 64
    output_bytes: int = 1_048_576  # all result lines together
    stdout_bytes: int = 16_384  # captured per input
    stderr_bytes: int = 16_384
    max_inputs: int = 1000
    max_code_bytes: int = 200_000

    @classmethod
    def from_request(
        cls, requested: dict[str, Any] | None, defaults: Limits, ceiling: Limits
    ) -> Limits:
        """Defaults, overridden by the request, never above the ceiling."""
        values = {f.name: getattr(defaults, f.name) for f in fields(cls)}
        for key, raw in (requested or {}).items():
            if key not in values:
                raise ValueError(f"unknown limit: {key}")
            if isinstance(raw, bool) or not isinstance(raw, int | float) or raw <= 0:
                raise ValueError(f"limit {key} must be a positive number")
            if raw > getattr(ceiling, key):
                raise ValueError(f"limit {key} is above the maximum of {getattr(ceiling, key)}")
            values[key] = type(values[key])(raw)
        return cls(**values)

    @classmethod
    def ceiling(cls) -> Limits:
        """The most a request may ask for."""
        return cls(
            wall_seconds=60.0,
            cpu_seconds=30,
            input_seconds=30.0,
            memory_mb=2048,
            processes=64,
            file_size_kb=65_536,
            tmp_kb=131_072,
            open_files=256,
            output_bytes=8_388_608,
            stdout_bytes=262_144,
            stderr_bytes=65_536,
            max_inputs=5000,
            max_code_bytes=1_000_000,
        )


# JSON names of the limits in the request, as the harness reads them.
def _harness_limits(limits: Limits) -> dict[str, Any]:
    return {
        "cpuSeconds": limits.cpu_seconds,
        "inputSeconds": limits.input_seconds,
        "memoryMb": limits.memory_mb,
        "processes": limits.processes,
        "fileSizeKb": limits.file_size_kb,
        "openFiles": limits.open_files,
        "stdoutBytes": limits.stdout_bytes,
    }


def _signal_name(returncode: int) -> str | None:
    if returncode >= 0:
        return None
    try:
        return signal.Signals(-returncode).name
    except ValueError:
        return f"SIG{-returncode}"


def _kill_group(proc: subprocess.Popen[bytes]) -> None:
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass
    try:
        proc.kill()
    except ProcessLookupError:
        pass


def execute(
    *,
    code: str,
    entry: str,
    inputs: list[list[Any]],
    limits: Limits,
    isolation: Isolation,
    python: str | None = None,
) -> dict[str, Any]:
    """Run `entry` of `code` on each input in a fresh sandboxed process."""
    request = json.dumps(
        {
            "code": code,
            "entry": entry,
            "inputs": inputs,
            "limits": _harness_limits(limits),
        },
        separators=(",", ":"),
    )
    workdir = tempfile.mkdtemp(prefix="runner-")
    os.chmod(workdir, 0o700)
    argv = [python or sys.executable, "-I", "-c", HARNESS_SOURCE]
    command = isolation.command(argv, memory_tmp_kb=limits.tmp_kb)
    env = {
        "PATH": "/usr/bin:/bin",
        "LANG": "C.UTF-8",
        "PYTHONDONTWRITEBYTECODE": "1",
        "OPENBLAS_NUM_THREADS": "1",
        "OMP_NUM_THREADS": "1",
        "MKL_NUM_THREADS": "1",
        "RUNNER_WORKDIR": workdir,
        "HOME": workdir,
        "TMPDIR": workdir,
    }
    started = time.monotonic()
    status = "ok"
    results: dict[int, dict[str, Any]] = {}
    load_error: dict[str, Any] | None = None
    load_stdout = ""
    cpu_ms: float | None = None
    done = False
    stdout_buf = b""
    stderr_buf = b""
    stderr_truncated = False
    received = 0
    try:
        proc = subprocess.Popen(
            command,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            cwd=workdir,
            env=env,
            start_new_session=True,
            close_fds=True,
        )
        assert proc.stdin is not None and proc.stdout is not None and proc.stderr is not None
        try:
            proc.stdin.write(request.encode("utf-8") + b"\n")
            proc.stdin.close()
        except BrokenPipeError:
            pass
        selector = selectors.DefaultSelector()
        os.set_blocking(proc.stdout.fileno(), False)
        os.set_blocking(proc.stderr.fileno(), False)
        selector.register(proc.stdout, selectors.EVENT_READ, "out")
        selector.register(proc.stderr, selectors.EVENT_READ, "err")
        deadline = started + limits.wall_seconds
        open_streams = 2
        drain_deadline: float | None = None
        while open_streams:
            if done and drain_deadline is None:
                # Finished: give the pipes a moment to empty, but do not wait for a
                # process the code left behind that holds them open.
                drain_deadline = time.monotonic() + 0.3
            if drain_deadline is not None and time.monotonic() >= drain_deadline:
                break
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                status = "timeout"
                _kill_group(proc)
                break
            for key, _ in selector.select(timeout=min(remaining, 0.25)):
                chunk = os.read(key.fileobj.fileno(), 65536)  # type: ignore[union-attr]
                if not chunk:
                    selector.unregister(key.fileobj)
                    open_streams -= 1
                    continue
                if key.data == "err":
                    room = limits.stderr_bytes - len(stderr_buf)
                    if room > 0:
                        stderr_buf += chunk[:room]
                    if len(chunk) > room:
                        stderr_truncated = True
                else:
                    received += len(chunk)
                    stdout_buf += chunk
                    if received > limits.output_bytes:
                        status = "output_limit"
                        _kill_group(proc)
                        open_streams = 0
                        break
                    while b"\n" in stdout_buf:
                        line, stdout_buf = stdout_buf.split(b"\n", 1)
                        event = _parse_event(line)
                        if event is None:
                            continue
                        kind = event.get("event")
                        if kind == "result" and isinstance(event.get("index"), int):
                            results[event["index"]] = _clean_result(event)
                        elif kind == "load_error":
                            load_error = event
                        elif kind == "done":
                            done = True
                            cpu = event.get("cpuMs")
                            cpu_ms = float(cpu) if isinstance(cpu, int | float) else None
        # The process may still be running after its pipes closed: give it a moment.
        try:
            grace = 2.0 if done else max(0.1, deadline - time.monotonic())
            returncode = proc.wait(timeout=grace)
        except subprocess.TimeoutExpired:
            if status == "ok":
                status = "timeout"
            _kill_group(proc)
            returncode = proc.wait()
        # Anything the code left behind in its own process group goes too.
        _kill_group_quietly(proc.pid)
        for stream in (proc.stdout, proc.stderr):
            stream.close()
    finally:
        shutil.rmtree(workdir, ignore_errors=True)
    wall_ms = round((time.monotonic() - started) * 1000, 3)
    sig = _signal_name(returncode)
    if sig is None and returncode > 128:
        # bubblewrap reports a signalled child as 128 + signal.
        sig = _signal_name(-(returncode - 128))

    if load_error is not None:
        status = "load_error"
    elif status == "ok" and not done:
        status = _status_from_exit(returncode, sig)

    per_input: list[dict[str, Any]] = []
    for index in range(len(inputs)):
        if index in results:
            per_input.append(results[index])
        else:
            per_input.append(
                {
                    "index": index,
                    "ok": False,
                    "error": {"type": "NotRun", "message": f"the execution ended ({status}) before this input ran"},
                    "stdout": "",
                    "stdoutTruncated": False,
                    "wallMs": 0,
                    "cpuMs": 0,
                }
            )
    response: dict[str, Any] = {
        "status": status,
        "results": per_input,
        "stderr": stderr_buf.decode("utf-8", errors="replace"),
        "stderrTruncated": stderr_truncated,
        "exitCode": returncode if returncode >= 0 else None,
        "signal": sig,
        "timing": {"wallMs": wall_ms, "cpuMs": cpu_ms},
        "isolation": {"name": isolation.name, "level": isolation.level},
    }
    if load_error is not None:
        response["loadError"] = {
            "error": load_error.get("error"),
            "stdout": load_error.get("stdout", ""),
        }
    return response


def _kill_group_quietly(pgid: int) -> None:
    try:
        os.killpg(pgid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass


def _parse_event(line: bytes) -> dict[str, Any] | None:
    try:
        event = json.loads(line)
    except (ValueError, UnicodeDecodeError):
        return None
    return event if isinstance(event, dict) else None


_RESULT_KEYS = ("index", "ok", "value", "error", "stdout", "stdoutTruncated", "wallMs", "cpuMs")


def _clean_result(event: dict[str, Any]) -> dict[str, Any]:
    """Keep only the fields of the contract, whatever the code printed."""
    cleaned = {key: event[key] for key in _RESULT_KEYS if key in event}
    cleaned["ok"] = cleaned.get("ok") is True
    cleaned.setdefault("stdout", "")
    cleaned.setdefault("stdoutTruncated", False)
    cleaned.setdefault("wallMs", 0)
    cleaned.setdefault("cpuMs", 0)
    if cleaned["ok"]:
        cleaned.pop("error", None)
        cleaned.setdefault("value", None)
    else:
        cleaned.pop("value", None)
        if not isinstance(cleaned.get("error"), dict):
            cleaned["error"] = {"type": "Error", "message": "unknown error"}
    return cleaned


def _status_from_exit(returncode: int, sig: str | None) -> str:
    """The execution ended without reporting that it finished."""
    if sig == "SIGXCPU":
        return "cpu_limit"  # the soft CPU limit
    if sig == "SIGKILL":
        return "killed"  # hard CPU limit or the kernel's memory killer
    if sig is not None or returncode != 0:
        return "crashed"
    return "exited_early"  # the code ended the process itself
