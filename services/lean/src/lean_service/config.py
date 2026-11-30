"""Settings from the environment. REQUIRE_SANDBOX is true unless set to false."""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path


class ConfigError(ValueError):
    pass


@dataclass(frozen=True)
class Settings:
    host: str
    port: int
    require_sandbox: bool
    concurrency: int
    kernel: str  # "lean" | "fake"
    lean_bin: str
    project_dir: str
    timeout_ms: int
    max_timeout_ms: int
    memory_mb: int
    queue_wait_s: int


def _flag(value: str | None, *, default: bool, name: str) -> bool:
    if value is None or value.strip() == "":
        return default
    text = value.strip().lower()
    if text in ("1", "true", "yes", "on"):
        return True
    if text in ("0", "false", "no", "off"):
        return False
    raise ConfigError(f"{name} must be true or false, got {value!r}")


def _number(value: str | None, *, default: int, name: str, low: int, high: int) -> int:
    if value is None or value.strip() == "":
        return default
    try:
        number = int(value)
    except ValueError:
        raise ConfigError(f"{name} must be an integer, got {value!r}") from None
    if not low <= number <= high:
        raise ConfigError(f"{name} must be between {low} and {high}")
    return number


def load_settings(env: Mapping[str, str] | None = None) -> Settings:
    env = os.environ if env is None else env
    here = Path(__file__).resolve().parents[2]
    kernel = (env.get("LEAN_KERNEL") or "lean").strip().lower()
    if kernel not in ("lean", "fake"):
        raise ConfigError("LEAN_KERNEL must be lean or fake")
    return Settings(
        host=env.get("LEAN_HOST") or "127.0.0.1",
        port=_number(env.get("LEAN_PORT"), default=8003, name="LEAN_PORT", low=1, high=65535),
        # Fail closed: an unset REQUIRE_SANDBOX means the service insists on gVisor.
        require_sandbox=_flag(env.get("REQUIRE_SANDBOX"), default=True, name="REQUIRE_SANDBOX"),
        concurrency=_number(env.get("LEAN_CONCURRENCY"), default=1, name="LEAN_CONCURRENCY", low=1, high=16),
        kernel=kernel,
        lean_bin=env.get("LEAN_BIN") or "lean",
        project_dir=env.get("LEAN_PROJECT_DIR") or str(here / "project"),
        timeout_ms=_number(env.get("LEAN_TIMEOUT_MS"), default=60_000, name="LEAN_TIMEOUT_MS", low=1000, high=600_000),
        max_timeout_ms=_number(env.get("LEAN_MAX_TIMEOUT_MS"), default=180_000, name="LEAN_MAX_TIMEOUT_MS", low=1000, high=900_000),
        memory_mb=_number(env.get("LEAN_MEMORY_MB"), default=6144, name="LEAN_MEMORY_MB", low=512, high=65536),
        queue_wait_s=_number(env.get("LEAN_QUEUE_WAIT_S"), default=30, name="LEAN_QUEUE_WAIT_S", low=0, high=600),
    )
