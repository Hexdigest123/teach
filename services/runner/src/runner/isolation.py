"""Which isolation the runner starts with, and the command that applies it.

Two levels exist:

* ``gvisor``: the container runs under gVisor (``runsc``). The kernel the
  untrusted code talks to is gVisor's, the network is the Compose network without
  a route out, the root filesystem is read-only. This is the only level that is
  allowed when REQUIRE_SANDBOX is true, which is the default.
* ``bubblewrap``: development only. Fresh user, pid, network, ipc and uts
  namespaces, a read-only view of the interpreter, a size-limited tmpfs as the
  only writable place. It shares the host kernel, so it is not a security
  boundary against a kernel exploit. It exists so the sandbox suite can run on a
  machine without ``runsc``.

If neither is available the runner refuses to start. There is no level without
isolation.
"""

from __future__ import annotations

import ctypes
import ctypes.util
import os
import shutil
import subprocess
import sys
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
    name: str  # "gvisor" | "bubblewrap"
    level: str  # "gvisor" | "weak"
    detail: str
    bwrap: str | None = None

    @property
    def is_gvisor(self) -> bool:
        return self.level == "gvisor"

    def command(self, argv: Sequence[str], *, memory_tmp_kb: int) -> list[str]:
        """The command line that runs `argv` under this isolation. For bubblewrap
        the working directory is a tmpfs of at most `memory_tmp_kb`; under gVisor
        the caller's own temporary directory is the working directory."""
        if self.bwrap is None:
            return list(argv)
        return [
            self.bwrap,
            "--unshare-all",
            "--die-with-parent",
            "--new-session",
            "--cap-drop",
            "ALL",
            "--clearenv",
            *_readonly_mounts(),
            "--proc",
            "/proc",
            "--dev",
            "/dev",
            "--size",
            str(memory_tmp_kb * 1024),
            "--tmpfs",
            "/tmp",
            "--remount-ro",
            "/",
            "--chdir",
            "/tmp",
            "--hostname",
            "sandbox",
            *_environment(),
            "--",
            *argv,
        ]


def _environment() -> list[str]:
    values = {
        "PATH": "/usr/bin:/bin",
        "HOME": "/tmp",
        "TMPDIR": "/tmp",
        "LANG": "C.UTF-8",
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHONUNBUFFERED": "1",
        "OPENBLAS_NUM_THREADS": "1",
        "OMP_NUM_THREADS": "1",
        "MKL_NUM_THREADS": "1",
        "RUNNER_WORKDIR": "/tmp",
    }
    out: list[str] = []
    for key, value in values.items():
        out += ["--setenv", key, value]
    return out


def interpreter_paths() -> list[str]:
    """Directories the sandboxed interpreter needs to start, sympy and numpy
    included. Nothing else of the host is visible."""
    paths = {sys.prefix, sys.base_prefix}
    return sorted(p for p in paths if p and Path(p).exists())


def _readonly_mounts() -> list[str]:
    args: list[str] = []
    for top in ("/usr", "/bin", "/sbin", "/lib", "/lib64"):
        path = Path(top)
        if path.is_symlink():
            args += ["--symlink", os.readlink(top), top]
        elif path.is_dir():
            args += ["--ro-bind", top, top]
    if Path("/etc/ld.so.cache").exists():
        args += ["--ro-bind", "/etc/ld.so.cache", "/etc/ld.so.cache"]
    for path in interpreter_paths():
        if not path.startswith(("/usr", "/lib", "/bin", "/sbin")):
            args += ["--ro-bind", path, path]
    for target, link in symlinks_on_path(sys.executable):
        if not link.startswith(("/usr", "/lib", "/bin", "/sbin")):
            args += ["--symlink", target, link]
    return args


def symlinks_on_path(path: str) -> list[tuple[str, str]]:
    """(target, link) for every symbolic link met while resolving `path`, so the
    sandbox can recreate the ones that point outside the mounted directories (uv
    names its interpreter directories through a version symlink)."""
    found: list[tuple[str, str]] = []
    seen: set[str] = set()
    pending = [path]
    while pending:
        current = pending.pop()
        probe = "/"
        for part in Path(current).parts[1:]:
            probe = os.path.join(probe, part)
            if os.path.islink(probe) and probe not in seen:
                seen.add(probe)
                target = os.readlink(probe)
                found.append((target, probe))
                pending.append(os.path.normpath(os.path.join(os.path.dirname(probe), target)))
                break
    return found


def _proc_version_is_gvisor(text: str) -> bool:
    return GVISOR_PROC_MARKER in text.lower()


def detect_gvisor() -> bool:
    """True when this process runs under gVisor.

    /proc/version is checked for gVisor's "-gvisor" marker (validated against runsc
    release 20261123.2); the kernel log is the fallback for older builds.
    """
    try:
        text = Path("/proc/version").read_text(encoding="utf-8", errors="replace").strip()
        if _proc_version_is_gvisor(text):
            return True
    except OSError:
        pass
    try:
        libc = ctypes.CDLL(ctypes.util.find_library("c") or "libc.so.6", use_errno=True)
        buf = ctypes.create_string_buffer(65536)
        size = libc.klogctl(3, buf, len(buf))  # SYSLOG_ACTION_READ_ALL
        if size > 0 and b"gVisor" in buf.raw[:size]:
            return True
    except (OSError, AttributeError):
        pass
    return False


def probe_bubblewrap(path: str | None = None) -> str | None:
    """The bwrap binary if it can build the namespaces here, else None."""
    exe = path or shutil.which("bwrap")
    if exe is None:
        return None
    candidate = Isolation(name="bubblewrap", level="weak", detail="", bwrap=exe)
    try:
        done = subprocess.run(
            candidate.command([sys.executable, "-I", "-c", "pass"], memory_tmp_kb=1024),
            capture_output=True,
            timeout=20,
            check=False,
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
    """The start-up check. Raises IsolationError when the runner must not start."""
    if gvisor():
        return Isolation(
            name="gvisor",
            level="gvisor",
            detail="running under gVisor; the container supplies the network and filesystem limits",
        )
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
        name="bubblewrap",
        level="weak",
        detail=(
            "development isolation: namespaces and rlimits on the host kernel, "
            "NOT gVisor. Never use this for real learners."
        ),
        bwrap=exe,
    )


def banner(isolation: Isolation) -> str:
    if isolation.is_gvisor:
        return f"runner isolation: gvisor. {isolation.detail}"
    bar = "!" * 78
    return "\n".join(
        [
            bar,
            "!! RUNNER STARTED WITH WEAK ISOLATION (REQUIRE_SANDBOX=false)",
            f"!! active: {isolation.name}. {isolation.detail}",
            "!! gVisor (runsc) is not in use. Do not run this configuration in production.",
            bar,
        ]
    )
