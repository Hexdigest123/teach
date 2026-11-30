from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from lean_service.isolation import Isolation, detect_gvisor, probe_bubblewrap  # noqa: E402
from lean_service.kernel import FakeKernel, LeanKernel  # noqa: E402
from lean_service.service import LeanService  # noqa: E402

STATEMENT = {
    "imports": ["Mathlib.Tactic.Linarith"],
    "source": "theorem t2 (x : ℤ) (h : 2 * x + 1 = 7) : x = 3",
}


def make_service(kernel: object) -> LeanService:
    return LeanService(kernel, default_timeout_ms=5000, max_timeout_ms=10000, isolation="test")  # type: ignore[arg-type]


@pytest.fixture
def statement() -> dict[str, object]:
    return dict(STATEMENT)


@pytest.fixture
def fake_service() -> LeanService:
    return make_service(FakeKernel())


def _lean_bin() -> str | None:
    explicit = os.environ.get("LEAN_BIN")
    if explicit and Path(explicit).is_file():
        return explicit
    found = shutil.which("lean")
    return found


@pytest.fixture(scope="session")
def real_kernel() -> LeanKernel:
    lean = _lean_bin()
    if detect_gvisor():
        isolation = Isolation("gvisor", "gvisor", "test")
    else:
        bwrap = probe_bubblewrap()
        isolation = Isolation("bubblewrap", "weak", "test", bwrap=bwrap) if bwrap else None
    if lean is None or isolation is None:
        pytest.skip("the pinned Lean toolchain, or gVisor and bubblewrap, are not available here")
    kernel = LeanKernel(
        lean_bin=lean,
        project_dir=str(ROOT / "project"),
        isolation=isolation,
        memory_mb=4096,
    )
    if not kernel.available():
        pytest.skip("the Mathlib build is missing under services/lean/project/.lake")
    return kernel
