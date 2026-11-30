"""HTTP front of the runner: POST /run, GET /health. Standard library only."""

from __future__ import annotations

import json
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from .executor import Limits, execute
from .isolation import Isolation

ENTRY = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,99}$")
MAX_BODY_BYTES = 8 * 1024 * 1024


class RunnerServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(
        self,
        address: tuple[str, int],
        isolation: Isolation,
        *,
        defaults: Limits | None = None,
        ceiling: Limits | None = None,
        concurrency: int = 4,
        python: str | None = None,
    ) -> None:
        super().__init__(address, Handler)
        self.isolation = isolation
        self.defaults = defaults or Limits()
        self.ceiling = ceiling or Limits.ceiling()
        self.slots = threading.BoundedSemaphore(concurrency)
        self.python = python


class Handler(BaseHTTPRequestHandler):
    server: RunnerServer
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        # One line per request on stderr; never the code or the inputs.
        sys.stderr.write(f"runner: {self.command} {self.path} {format % args}\n")

    def _send(self, status: int, body: dict[str, Any]) -> None:
        data = json.dumps(body, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _problem(self, status: int, code: str, message: str) -> None:
        self._send(status, {"error": {"code": code, "message": message}})

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/health":
            iso = self.server.isolation
            self._send(
                200,
                {"status": "ok", "isolation": {"name": iso.name, "level": iso.level}},
            )
        else:
            self._problem(404, "not_found", "no such route")

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/run":
            self._problem(404, "not_found", "no such route")
            return
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            self._problem(411, "length_required", "Content-Length is required")
            return
        if length < 0 or length > MAX_BODY_BYTES:
            self._problem(413, "too_large", "request body is too large")
            return
        raw = self.rfile.read(length)
        try:
            body = json.loads(raw)
            code, entry, inputs, limits = self._validate(body)
        except ValueError as exc:
            self._problem(400, "invalid_request", str(exc))
            return
        if not self.server.slots.acquire(blocking=False):
            self._problem(503, "busy", "all execution slots are in use")
            return
        try:
            response = execute(
                code=code,
                entry=entry,
                inputs=inputs,
                limits=limits,
                isolation=self.server.isolation,
                python=self.server.python,
            )
        except Exception as exc:  # noqa: BLE001
            sys.stderr.write(f"runner: execution failed to start: {type(exc).__name__}\n")
            self._problem(500, "execution_failed", "the execution could not be started")
            return
        finally:
            self.server.slots.release()
        self._send(200, response)

    def _validate(self, body: Any) -> tuple[str, str, list[list[Any]], Limits]:
        if not isinstance(body, dict):
            raise ValueError("body must be a JSON object")
        code, entry, inputs = body.get("code"), body.get("entry"), body.get("inputs")
        extra = set(body) - {"code", "entry", "inputs", "limits"}
        if extra:
            raise ValueError(f"unknown field: {sorted(extra)[0]}")
        limits = Limits.from_request(body.get("limits"), self.server.defaults, self.server.ceiling)
        if not isinstance(code, str):
            raise ValueError("code must be a string")
        if len(code.encode("utf-8")) > limits.max_code_bytes:
            raise ValueError("code is too large")
        if not isinstance(entry, str) or not ENTRY.match(entry):
            raise ValueError("entry must be a Python identifier")
        if not isinstance(inputs, list) or not all(isinstance(i, list) for i in inputs):
            raise ValueError("inputs must be a list of argument lists")
        if len(inputs) > limits.max_inputs:
            raise ValueError(f"at most {limits.max_inputs} inputs per execution")
        return code, entry, inputs, limits
