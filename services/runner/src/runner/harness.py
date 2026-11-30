"""Runs inside the sandbox. Single file on purpose: it is passed to the sandboxed
interpreter as source (`python -I -c`), so it cannot import the runner package.

Protocol. The parent writes one JSON line on stdin:
    {"code": str, "entry": str, "inputs": [[value, ...], ...], "limits": {...}}
The harness answers with JSON lines on its original stdout, which is moved to a
private descriptor before any learner code runs:
    {"event": "loaded"}
    {"event": "result", "index": int, "ok": bool, "value"|"error", "stdout", ...}
    {"event": "done", "cpuMs": float}
    {"event": "load_error", "error": {...}}
Whatever the learner's program does, it can only change what it itself returns.
Expected outputs never enter this process, so there is nothing to leak and no
verdict to forge. The parent treats every line as untrusted data.

Values are tagged JSON so that integers and floats survive the trip exactly:
    null, true/false, "text", {"int": "123"}, {"float": "1.5"}, {"list": [...]},
    {"tuple": [...]}, {"set": [...]}, {"dict": [[key, value], ...]},
    {"bytes": "<base64>"}, {"object": {"type": "...", "repr": "..."}}
"""

from __future__ import annotations

import base64
import builtins
import io
import json
import os
import signal
import sys
import time

MAX_DEPTH = 40
MAX_NODES = 200_000
MAX_REPR = 2_000


class InputTimeout(BaseException):
    """Raised by the per-input timer. A BaseException so ordinary `except Exception`
    in learner code does not swallow it. The wall-clock limit in the parent is the
    backstop for code that swallows it anyway."""


class ValueError_(Exception):
    pass


def encode(value, _depth=0, _count=None):
    """Python value to tagged JSON. Never raises for exotic objects: they become
    an `object` node with a bounded repr."""
    if _count is None:
        _count = [0]
    _count[0] += 1
    if _count[0] > MAX_NODES:
        raise ValueError_("result has too many nodes")
    if _depth > MAX_DEPTH:
        raise ValueError_("result is nested too deeply")
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, str):
        return value
    if isinstance(value, int):
        return {"int": str(int(value))}
    if isinstance(value, float):
        return {"float": repr(float(value))}
    if isinstance(value, bytes | bytearray):
        return {"bytes": base64.b64encode(bytes(value)).decode("ascii")}
    nxt = _depth + 1
    if isinstance(value, list):
        return {"list": [encode(v, nxt, _count) for v in value]}
    if isinstance(value, tuple):
        return {"tuple": [encode(v, nxt, _count) for v in value]}
    if isinstance(value, set | frozenset):
        items = [encode(v, nxt, _count) for v in value]
        items.sort(key=lambda item: json.dumps(item, sort_keys=True))
        return {"set": items}
    if isinstance(value, dict):
        return {"dict": [[encode(k, nxt, _count), encode(v, nxt, _count)] for k, v in value.items()]}
    module = type(value).__module__ or ""
    if module.split(".")[0] == "numpy":
        if hasattr(value, "tolist"):
            return encode(value.tolist(), _depth, _count)
    return {"object": {"type": type(value).__name__, "repr": _bounded_repr(value)}}


def _bounded_repr(value):
    try:
        text = repr(value)
    except BaseException:  # noqa: BLE001 - a hostile __repr__ must not stop the run
        return "<repr failed>"
    return text if len(text) <= MAX_REPR else text[:MAX_REPR] + "..."


def decode(node, _depth=0):
    """Tagged JSON to Python value. Strict: anything else is an error."""
    if _depth > MAX_DEPTH:
        raise ValueError_("input is nested too deeply")
    if node is None or isinstance(node, bool | str):
        return node
    if isinstance(node, dict) and len(node) == 1:
        (tag, body), = node.items()
        nxt = _depth + 1
        if tag == "int" and isinstance(body, str):
            return int(body)
        if tag == "float" and isinstance(body, str):
            return float(body)
        if tag == "list" and isinstance(body, list):
            return [decode(v, nxt) for v in body]
        if tag == "tuple" and isinstance(body, list):
            return tuple(decode(v, nxt) for v in body)
        if tag == "set" and isinstance(body, list):
            return {_hashable(decode(v, nxt)) for v in body}
        if tag == "dict" and isinstance(body, list):
            return {_hashable(decode(k, nxt)): decode(v, nxt) for k, v in body}
        if tag == "bytes" and isinstance(body, str):
            return base64.b64decode(body, validate=True)
    raise ValueError_("input value is not a valid tagged value")


def _hashable(value):
    if isinstance(value, list):
        return tuple(_hashable(v) for v in value)
    return value


class _Capture(io.TextIOBase):
    """Collects what a call prints, up to a cap."""

    def __init__(self, cap):
        self.cap = cap
        self.parts = []
        self.size = 0
        self.truncated = False

    def writable(self):
        return True

    def write(self, text):
        if not isinstance(text, str):
            raise TypeError("write() argument must be str")
        room = self.cap - self.size
        if room <= 0:
            self.truncated = self.truncated or bool(text)
            return len(text)
        if len(text) > room:
            self.parts.append(text[:room])
            self.size += room
            self.truncated = True
        else:
            self.parts.append(text)
            self.size += len(text)
        return len(text)

    def flush(self):
        return None

    def value(self):
        return "".join(self.parts)


def _apply_limits(limits):
    import resource

    cpu = max(1, int(limits["cpuSeconds"]))
    resource.setrlimit(resource.RLIMIT_CPU, (cpu, cpu + 1))
    memory = int(limits["memoryMb"]) * 1024 * 1024
    resource.setrlimit(resource.RLIMIT_AS, (memory, memory))
    fsize = int(limits["fileSizeKb"]) * 1024
    resource.setrlimit(resource.RLIMIT_FSIZE, (fsize, fsize))
    nofile = int(limits["openFiles"])
    resource.setrlimit(resource.RLIMIT_NOFILE, (nofile, nofile))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    # RLIMIT_NPROC counts every task of this user, not only ours, so the cap is
    # the number already running plus what the execution may add.
    nproc = _tasks_of_user() + int(limits["processes"])
    resource.setrlimit(resource.RLIMIT_NPROC, (nproc, nproc))


def _tasks_of_user():
    uid = os.geteuid()
    total = 0
    try:
        for name in os.listdir("/proc"):
            if not name.isdigit():
                continue
            try:
                if os.stat(f"/proc/{name}").st_uid != uid:
                    continue
                total += len(os.listdir(f"/proc/{name}/task"))
            except OSError:
                continue
    except OSError:
        return 64
    return total


def _error(exc):
    message = str(exc)
    return {
        "type": type(exc).__name__,
        "message": message if len(message) <= 500 else message[:500] + "...",
    }


def main():
    request = json.loads(sys.stdin.readline())
    # Move the result channel out of reach of print() and of os.write(1, ...).
    channel = os.fdopen(os.dup(1), "w", buffering=1, encoding="utf-8")
    devnull = os.open(os.devnull, os.O_WRONLY)
    os.dup2(devnull, 1)
    os.close(devnull)
    real_stdout, real_stderr = sys.stdout, sys.stderr

    def emit(event):
        channel.write(json.dumps(event, separators=(",", ":")) + "\n")
        channel.flush()

    limits = request["limits"]
    os.chdir(os.environ.get("RUNNER_WORKDIR", "/tmp"))
    _apply_limits(limits)
    signal.signal(signal.SIGPIPE, signal.SIG_DFL)

    stdout_cap = int(limits["stdoutBytes"])
    namespace = {"__name__": "learner", "__builtins__": builtins}
    capture = _Capture(stdout_cap)
    sys.stdout = capture
    try:
        code = compile(request["code"], "<learner>", "exec")
        exec(code, namespace)  # noqa: S102 - this is the point of the sandbox
        entry = namespace.get(request["entry"])
        if not callable(entry):
            raise NameError(f"the code does not define a function named {request['entry']}")
    except BaseException as exc:  # noqa: BLE001
        sys.stdout = real_stdout
        error = _error(exc)
        if isinstance(exc, SyntaxError):
            error["line"] = exc.lineno
        emit({"event": "load_error", "error": error, "stdout": capture.value()})
        return 0
    sys.stdout = real_stdout
    emit({"event": "loaded"})

    timeout = float(limits["inputSeconds"])

    def on_alarm(signum, frame):
        raise InputTimeout()

    signal.signal(signal.SIGALRM, on_alarm)

    for index, raw in enumerate(request["inputs"]):
        out = _Capture(stdout_cap)
        started = time.perf_counter()
        cpu_started = time.process_time()
        event = {"event": "result", "index": index}
        sys.stdout = out
        try:
            args = [decode(a) for a in raw]
            signal.setitimer(signal.ITIMER_REAL, timeout)
            try:
                value = entry(*args)
            finally:
                signal.setitimer(signal.ITIMER_REAL, 0)
            event["value"] = encode(value)
            event["ok"] = True
        except InputTimeout:
            event["ok"] = False
            event["error"] = {"type": "Timeout", "message": "the call took too long"}
        except MemoryError:
            event["ok"] = False
            event["error"] = {"type": "MemoryError", "message": "the call used too much memory"}
        except RecursionError:
            event["ok"] = False
            event["error"] = {"type": "RecursionError", "message": "maximum recursion depth exceeded"}
        except BaseException as exc:  # noqa: BLE001 - SystemExit and friends are the learner's error too
            event["ok"] = False
            event["error"] = _error(exc)
        finally:
            sys.stdout = real_stdout
        event["stdout"] = out.value()
        event["stdoutTruncated"] = out.truncated
        event["wallMs"] = round((time.perf_counter() - started) * 1000, 3)
        event["cpuMs"] = round((time.process_time() - cpu_started) * 1000, 3)
        emit(event)
    emit({"event": "done", "cpuMs": round(time.process_time() * 1000, 3)})
    return 0


if __name__ == "__main__":
    try:
        code = main()
    except BaseException as exc:  # noqa: BLE001
        sys.stderr.write(f"harness failure: {type(exc).__name__}: {exc}\n")
        code = 70
    try:
        sys.stderr.flush()
    except BaseException:  # noqa: BLE001
        pass
    os._exit(code)
