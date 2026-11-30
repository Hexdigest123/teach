"""The HTTP API, against a real server process started the way production starts it."""

from __future__ import annotations

import os
import socket
import subprocess
import sys
import time
from collections.abc import Iterator
from typing import Any

import httpx
import pytest


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


@pytest.fixture(scope="module")
def server() -> Iterator[str]:
    port = free_port()
    env = {**os.environ, "VERIFIER_PORT": str(port), "VERIFIER_WORKERS": "2", "VERIFIER_LOG_LEVEL": "warning"}
    process = subprocess.Popen([sys.executable, "-m", "verifier"], env=env)
    base = f"http://127.0.0.1:{port}"
    try:
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            try:
                if httpx.get(f"{base}/health", timeout=1).status_code == 200:
                    break
            except httpx.TransportError:
                time.sleep(0.2)
        else:
            raise RuntimeError("the verifier did not start")
        yield base
    finally:
        process.terminate()
        process.wait(10)


def post(base: str, body: Any, **kwargs: Any) -> httpx.Response:
    return httpx.post(f"{base}/check", json=body, timeout=10, **kwargs)


def test_health_reports_the_workers(server: str) -> None:
    body = httpx.get(f"{server}/health").json()
    assert body["status"] == "ok"
    assert body["workers"]["size"] == 2
    assert body["engine"].startswith("teach-verifier/")


def test_primitives_list_the_verdict_source_of_each(server: str) -> None:
    primitives = httpx.get(f"{server}/primitives").json()["primitives"]
    assert primitives["expression"] == "cas"
    assert primitives["choice"] == "key"
    assert primitives["code_io"] == "tests"
    assert primitives["set_equal"] == "cas"


def test_check_returns_a_verdict_with_source_and_engine(server: str) -> None:
    body = {"checker_spec": {"primitive": "expression", "expected": ["Multiply", ["Subtract", "x", 1], ["Add", "x", 1]]}, "answer": ["Subtract", ["Power", "x", 2], 1]}
    response = post(server, body)
    assert response.status_code == 200
    result = response.json()
    assert result["verdict"] == "correct"
    assert result["source"] == "cas"
    assert result["primitive"] == "expression"
    assert result["score"] == 1.0
    assert "sympy/" in result["engine"]


def test_key_verdicts_have_source_key(server: str) -> None:
    result = post(server, {"checker_spec": {"primitive": "choice", "expected": "b"}, "answer": "a"}).json()
    assert result["verdict"] == "incorrect"
    assert result["source"] == "key"


def test_an_unreadable_answer_is_inconclusive_with_a_message(server: str) -> None:
    result = post(server, {"checker_spec": {"primitive": "expression", "expected": "x"}, "answer": ["Eval", "x"]}).json()
    assert result["verdict"] == "inconclusive"
    assert result["reason"] == "invalid_answer"
    assert "not supported" in result["message"]


def test_a_wrong_specification_is_a_422_with_an_error_code(server: str) -> None:
    response = post(server, {"checker_spec": {"primitive": "nope"}, "answer": 1})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_spec"
    response = post(server, {"checker_spec": {"primitive": "number"}, "answer": 1})
    assert response.status_code == 422
    assert "expected" in response.json()["error"]["message"]


@pytest.mark.parametrize("body", [{"answer": 1}, {"checker_spec": "number", "answer": 1}, {"checker_spec": {}, "answer": 1, "extra": 1}, {"checker_spec": {}, "timeout_ms": 5}])
def test_a_malformed_request_is_a_422(server: str, body: Any) -> None:
    response = post(server, body)
    assert response.status_code == 422
    assert response.json()["error"]["code"] in ("invalid_request", "invalid_spec")


def test_a_body_that_is_not_json_is_a_422(server: str) -> None:
    response = httpx.post(f"{server}/check", content=b"{nope", headers={"content-type": "application/json"})
    assert response.status_code == 422


def test_an_oversized_body_is_refused(server: str) -> None:
    response = post(server, {"checker_spec": {"primitive": "number", "expected": 1}, "answer": "1" * 300_000})
    assert response.status_code == 413


def test_the_time_limit_of_the_request_is_enforced(server: str) -> None:
    side = 12
    hostile = [["List", *[f"a{i}_{j}" for j in range(side)]] for i in range(side)]
    started = time.perf_counter()
    result = post(server, {"checker_spec": {"primitive": "property", "predicate": "invertible"}, "answer": hostile, "timeout_ms": 600}).json()
    assert time.perf_counter() - started < 2.0
    assert result["verdict"] == "inconclusive"
    assert result["reason"] == "timeout"
    assert post(server, {"checker_spec": {"primitive": "number", "expected": 1}, "answer": 1}).json()["verdict"] == "correct"
