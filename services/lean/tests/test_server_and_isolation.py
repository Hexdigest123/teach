from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request

import pytest

from conftest import make_service
from lean_service.config import ConfigError, load_settings
from lean_service.isolation import IsolationError, select_isolation
from lean_service.kernel import FakeKernel
from lean_service.server import LeanServer


@pytest.fixture
def server():
    srv = LeanServer(("127.0.0.1", 0), make_service(FakeKernel()), concurrency=1, queue_wait_s=0.2)
    thread = threading.Thread(target=srv.serve_forever, daemon=True)
    thread.start()
    yield srv
    srv.shutdown()
    srv.server_close()


def post(server, path: str, body: object, raw: bytes | None = None):
    url = f"http://127.0.0.1:{server.server_address[1]}{path}"
    data = raw if raw is not None else json.dumps(body).encode()
    request = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            return response.status, json.loads(response.read())
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read())


STATEMENT = {"imports": ["Mathlib.Tactic.Linarith"], "source": "theorem t2 (x : ℤ) : x = x"}


def test_health_names_the_kernel(server) -> None:
    with urllib.request.urlopen(f"http://127.0.0.1:{server.server_address[1]}/health", timeout=5) as r:
        assert json.loads(r.read())["kernel"] == "fake"


def test_prove_over_http(server) -> None:
    status, body = post(server, "/v1/prove", {"statement": STATEMENT, "proof": "rfl"})
    assert status == 200 and body["accepted"]


def test_hostile_proof_is_a_422_with_findings_and_no_echo(server) -> None:
    status, body = post(server, "/v1/prove", {"statement": STATEMENT, "proof": "exact secret_name_x; sorry"})
    assert status == 422 and body["error"]["code"] == "proof_scan"
    assert body["error"]["findings"] and "secret_name_x" not in json.dumps(body)


def test_malformed_requests(server) -> None:
    assert post(server, "/v1/prove", None, raw=b"not json")[0] == 400
    assert post(server, "/v1/prove", [1])[0] == 400
    assert post(server, "/v1/nothing", {})[0] == 404
    assert post(server, "/v1/prove", {"statement": 3, "proof": "rfl"})[0] == 422


def test_without_gvisor_the_service_refuses_to_start_by_default() -> None:
    with pytest.raises(IsolationError):
        select_isolation(require_sandbox=True, gvisor=lambda: False, bubblewrap=lambda: "/usr/bin/bwrap")


def test_no_isolation_at_all_is_refused_even_when_not_required() -> None:
    with pytest.raises(IsolationError):
        select_isolation(require_sandbox=False, gvisor=lambda: False, bubblewrap=lambda: None)


def test_gvisor_is_selected_when_detected() -> None:
    assert select_isolation(require_sandbox=True, gvisor=lambda: True).is_gvisor


def test_settings_fail_closed() -> None:
    assert load_settings({}).require_sandbox is True
    assert load_settings({"LEAN_CONCURRENCY": "2"}).concurrency == 2
    with pytest.raises(ConfigError):
        load_settings({"LEAN_KERNEL": "magic"})
    with pytest.raises(ConfigError):
        load_settings({"REQUIRE_SANDBOX": "maybe"})
