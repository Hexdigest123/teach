"""`python -m lean_service`: start-up check, self-test, then serve."""

from __future__ import annotations

import sys

from .config import ConfigError, load_settings
from .isolation import IsolationError, banner, select_isolation
from .kernel import FakeKernel, LeanKernel
from .server import LeanServer
from .service import LeanService


def main() -> int:
    try:
        settings = load_settings()
        isolation = select_isolation(require_sandbox=settings.require_sandbox)
    except (ConfigError, IsolationError) as exc:
        sys.stderr.write(f"lean: cannot start: {exc}\n")
        return 78  # EX_CONFIG
    sys.stderr.write(banner(isolation) + "\n")
    if settings.kernel == "fake":
        kernel: FakeKernel | LeanKernel = FakeKernel()
        sys.stderr.write("lean: FAKE KERNEL. Results are decided by markers, not by Lean.\n")
    else:
        kernel = LeanKernel(
            lean_bin=settings.lean_bin,
            project_dir=settings.project_dir,
            isolation=isolation,
            memory_mb=settings.memory_mb,
        )
        if not kernel.available():
            sys.stderr.write("lean: cannot start: the Lean binary or the Mathlib build is missing\n")
            return 78
    service = LeanService(
        kernel,
        default_timeout_ms=settings.timeout_ms,
        max_timeout_ms=settings.max_timeout_ms,
        isolation=isolation.name,
    )
    if settings.kernel != "fake":
        probe = service.prove(
            {
                "statement": {
                    "imports": ["Mathlib.Tactic.Linarith"],
                    "source": "theorem self_test (a b : Nat) (h : a < b) : a + 1 ≤ b",
                },
                "proof": "omega",
                "timeout_ms": 120_000,
            }
        )
        if not probe["accepted"]:
            sys.stderr.write(f"lean: cannot start: the self-test failed ({probe['reason']})\n")
            return 70
    server = LeanServer((settings.host, settings.port), service, concurrency=settings.concurrency, queue_wait_s=settings.queue_wait_s)
    host, port = server.server_address[:2]
    sys.stderr.write(f"lean: listening on {host}:{port}; {service.engine()}\n")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
