"""Which isolation the Lean service starts with, and the command that applies it.

Lean executes code at elaboration time, so the service has the isolation of the runner:

* ``gvisor``: the container runs under gVisor (``runsc``), the network is the Compose
  network without a route out, the root filesystem is read-only. The only level allowed when
  REQUIRE_SANDBOX is true, which is the default.
* ``bubblewrap``: development only. Fresh user, pid, network, ipc and uts namespaces, a
  read-only view of the toolchain and the Mathlib build, a size-limited tmpfs as the only
  writable place. It shares the host kernel, so it is not a security boundary against a
  kernel exploit.

If neither is available the service refuses to start. There is no level without isolation.
"""

from __future__ import annotations

import ctypes
import ctypes.util
import os
import shutil
import subprocess
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path

# gVisor's /proc/version carries a "-gvisor" marker, independent of the host kernel.
# Observed under runsc release 20261123.2: "Linux version 4.19.0-gvisor #1 SMP Sun Jan 10
# 15:06:54 PST 2016". The marker is the stable part; the version number has moved before.
GVISOR_PROC_MARKER = "-gvisor"


class IsolationError(RuntimeError):
    """Start-up must stop: the required isolation is not there."""


@dataclass(frozen=True)
class Isolation:
    name: str  # "gvisor" | "bubblewrap" | "none" (tests only)
    level: str  # "gvisor" | "weak"
    detail: str
    bwrap: str | None = None

    @property
    def is_gvisor(self) -> bool:
        return self.level == "gvisor"

    def command(self, argv: Sequence[str], *, readonly: Sequence[str], env: dict[str, str], tmp_kb: int) -> list[str]:
        """The command line that runs `argv` under this isolation. `readonly` are the
        directories of the toolchain and the Mathlib build that must be visible."""
        if self.bwrap is None:
            return list(argv)
        args = [
            self.bwrap, "--unshare-all", "--die-with-parent", "--new-session", "--cap-drop", "ALL",
            "--clearenv", *_system_mounts(),
        ]
        for path in dict.fromkeys(readonly):
            args += ["--ro-bind", path, path]
        args += [
            "--proc", "/proc", "--dev", "/dev", "--size", str(tmp_kb * 1024), "--tmpfs", "/tmp",
            "--remount-ro", "/", "--chdir", "/tmp", "--hostname", "sandbox",
        ]
        for key, value in env.items():
            args += ["--setenv", key, value]
        return [*args, "--", *argv]


def _system_mounts() -> list[str]:
    args: list[str] = []
    for top in ("/usr", "/bin", "/sbin", "/lib", "/lib64"):
        path = Path(top)
        if path.is_symlink():
            args += ["--symlink", os.readlink(top), top]
        elif path.is_dir():
            args += ["--ro-bind", top, top]
    if Path("/etc/ld.so.cache").exists():
        args += ["--ro-bind", "/etc/ld.so.cache", "/etc/ld.so.cache"]
    return args


def detect_gvisor() -> bool:
    """True when this process runs under gVisor.

    /proc/version is checked for gVisor's "-gvisor" marker (validated against runsc
    release 20261123.2); the kernel log is the fallback for older builds.
    """
    try:
        text = Path("/proc/version").read_text(encoding="utf-8", errors="replace").strip()
        if GVISOR_PROC_MARKER in text.lower():
            return True
    except OSError:
        pass
    try:
        libc = ctypes.CDLL(ctypes.util.find_library("c") or "libc.so.6", use_errno=True)
        buf = ctypes.create_string_buffer(65536)
        size = libc.klogctl(3, buf, len(buf))
        if size > 0 and b"gVisor" in buf.raw[:size]:
            return True
    except (OSError, AttributeError):
        pass
    return False


def probe_bubblewrap(path: str | None = None) -> str | None:
    exe = path or shutil.which("bwrap")
    if exe is None:
        return None
    candidate = Isolation(name="bubblewrap", level="weak", detail="", bwrap=exe)
    try:
        done = subprocess.run(
            candidate.command(["/usr/bin/true"], readonly=[], env={"PATH": "/usr/bin"}, tmp_kb=1024),
            capture_output=True, timeout=20, check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    return exe if done.returncode == 0 else None


def select_isolation(
    *,
    require_sandbox: bool,
    gvisor: Callable[[], bool] = detect_gvisor,
    bubblewrap: Callable[[], str | None] = probe_bubblewrap,
) -> Isolation:
    """The start-up check. Raises IsolationError when the service must not start."""
    if gvisor():
        return Isolation("gvisor", "gvisor", "running under gVisor; the container supplies the network and filesystem limits")
    if require_sandbox:
        raise IsolationError(
            "REQUIRE_SANDBOX is true and this process does not run under gVisor (runsc). "
            "Refusing to start. For local development only, set REQUIRE_SANDBOX=false."
        )
    exe = bubblewrap()
    if exe is None:
        raise IsolationError(
            "REQUIRE_SANDBOX is false, but bubblewrap (bwrap) is missing or cannot create "
            "namespaces here, so there is no isolation at all. Refusing to start."
        )
    return Isolation(
        "bubblewrap", "weak",
        "development isolation: namespaces on the host kernel, NOT gVisor. Never use this for real learners.",
        bwrap=exe,
    )


def banner(isolation: Isolation) -> str:
    if isolation.is_gvisor:
        return f"lean isolation: gvisor. {isolation.detail}"
    bar = "!" * 78
    return "\n".join([
        bar, "!! LEAN SERVICE STARTED WITH WEAK ISOLATION (REQUIRE_SANDBOX=false)",
        f"!! active: {isolation.name}. {isolation.detail}",
        "!! gVisor (runsc) is not in use. Do not run this configuration in production.", bar,
    ])
