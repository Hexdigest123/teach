"""HTTP front of the Lean service. Standard library only.

POST /v1/elaborate   A2: does the statement elaborate
POST /v1/prove       A3, T6: does this tactic proof close the approved statement
POST /v1/claims      T3, T4, T6: one result per claim of a learner's proof (or a refutation)
POST /v1/assemble    T7: the assembled proof against the approved statement
POST /v1/prove_step  T6: the formaliser's own proof of one claim
POST /v1/probe       A4: is the statement closed by trivial automation, is it contradictory
GET  /health, GET /version
"""

from __future__ import annotations

import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from .compose import SpecError
from .service import LeanService

MAX_BODY_BYTES = 512 * 1024
ROUTES = {
    "/v1/elaborate": "elaborate",
    "/v1/prove": "prove",
    "/v1/claims": "claims",
    "/v1/assemble": "assemble",
    "/v1/prove_step": "prove_step",
    "/v1/probe": "probe",
}


class LeanServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address: tuple[str, int], service: LeanService, *, concurrency: int, queue_wait_s: float) -> None:
        super().__init__(address, Handler)
        self.service = service
        self.slots = threading.BoundedSemaphore(concurrency)
        self.queue_wait_s = queue_wait_s


class Handler(BaseHTTPRequestHandler):
    server: LeanServer
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        # One line per request on stderr; never the Lean text.
        sys.stderr.write(f"lean: {self.command} {self.path} {format % args}\n")

    def _send(self, status: int, body: dict[str, Any]) -> None:
        data = json.dumps(body, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _problem(self, status: int, code: str, message: str, findings: list[dict[str, Any]] | None = None) -> None:
        error: dict[str, Any] = {"code": code, "message": message}
        if findings:
            error["findings"] = findings
        self._send(status, {"error": error})

    def do_GET(self) -> None:  # noqa: N802
        service = self.server.service
        if self.path == "/health":
            self._send(200, {"status": "ok", "isolation": service.isolation, "kernel": service.kernel.name})
        elif self.path == "/version":
            self._send(200, service.engine())
        else:
            self._problem(404, "not_found", "no such route")

    def do_POST(self) -> None:  # noqa: N802
        operation = ROUTES.get(self.path)
        if operation is None:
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
        except ValueError:
            self._problem(400, "invalid_request", "body is not JSON")
            return
        if not isinstance(body, dict):
            self._problem(400, "invalid_request", "body must be a JSON object")
            return
        if not self.server.slots.acquire(timeout=self.server.queue_wait_s):
            self._problem(503, "busy", "all Lean slots are in use")
            return
        try:
            result = getattr(self.server.service, operation)(body)
        except SpecError as exc:
            self._problem(422, exc.code, str(exc), [f.as_dict() for f in exc.findings])
            return
        except Exception as exc:  # noqa: BLE001
            sys.stderr.write(f"lean: {operation} failed: {type(exc).__name__}\n")
            self._problem(500, "execution_failed", "the check could not be run")
            return
        finally:
            self.server.slots.release()
        self._send(200, result)
