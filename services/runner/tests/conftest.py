from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from runner.executor import Limits, execute  # noqa: E402
from runner.isolation import Isolation, detect_gvisor, probe_bubblewrap  # noqa: E402

NO_ISOLATION = Isolation(name="none", level="weak", detail="test control only")


def _active_isolation() -> Isolation | None:
    if detect_gvisor():
        return Isolation(name="gvisor", level="gvisor", detail="")
    exe = probe_bubblewrap()
    if exe is not None:
        return Isolation(name="bubblewrap", level="weak", detail="", bwrap=exe)
    return None


@pytest.fixture(scope="session")
def isolation() -> Isolation:
    found = _active_isolation()
    if found is None:
        pytest.skip("neither gVisor nor bubblewrap is available here")
    return found


@pytest.fixture
def run(isolation):
    def _run(code, inputs, entry="f", isolation_override=None, **limits):
        merged = Limits(**{**{"wall_seconds": 12.0}, **limits})
        return execute(
            code=code,
            entry=entry,
            inputs=inputs,
            limits=merged,
            isolation=isolation_override or isolation,
        )

    return _run


def tag_int(n: int) -> dict:
    return {"int": str(n)}
