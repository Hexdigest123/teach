"""Settings from the environment. REQUIRE_SANDBOX is true unless set to false."""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass


class ConfigError(ValueError):
    pass


@dataclass(frozen=True)
class Settings:
    host: str
    port: int
    require_sandbox: bool
    concurrency: int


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
    return Settings(
        host=env.get("RUNNER_HOST") or "127.0.0.1",
        port=_number(env.get("RUNNER_PORT"), default=8002, name="RUNNER_PORT", low=1, high=65535),
        # Fail closed: an unset REQUIRE_SANDBOX means the runner insists on gVisor.
        require_sandbox=_flag(env.get("REQUIRE_SANDBOX"), default=True, name="REQUIRE_SANDBOX"),
        concurrency=_number(
            env.get("RUNNER_CONCURRENCY"), default=4, name="RUNNER_CONCURRENCY", low=1, high=64
        ),
    )
