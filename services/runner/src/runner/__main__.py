"""`python -m runner`: start-up check, self-test, then serve."""

from __future__ import annotations

import sys

from .config import ConfigError, load_settings
from .executor import Limits, execute
from .isolation import IsolationError, banner, select_isolation
from .server import RunnerServer

SELF_TEST_CODE = "def probe(x):\n    return x + 1\n"


def main() -> int:
    try:
        settings = load_settings()
        isolation = select_isolation(require_sandbox=settings.require_sandbox)
    except (ConfigError, IsolationError) as exc:
        sys.stderr.write(f"runner: cannot start: {exc}\n")
        return 78  # EX_CONFIG
    sys.stderr.write(banner(isolation) + "\n")
    probe = execute(
        code=SELF_TEST_CODE,
        entry="probe",
        inputs=[[{"int": "41"}]],
        limits=Limits(),
        isolation=isolation,
    )
    ok = probe["status"] == "ok" and probe["results"][0].get("value") == {"int": "42"}
    if not ok:
        sys.stderr.write(f"runner: cannot start: the self-test failed ({probe['status']})\n")
        return 70
    server = RunnerServer(
        (settings.host, settings.port), isolation, concurrency=settings.concurrency
    )
    host, port = server.server_address[:2]
    sys.stderr.write(f"runner: listening on {host}:{port}\n")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
