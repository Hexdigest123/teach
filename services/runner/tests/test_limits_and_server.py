import json
import threading
import urllib.error
import urllib.request

import pytest

from runner.executor import Limits
from runner.server import RunnerServer

from conftest import tag_int


def test_requested_limits_are_clamped_by_rejection():
    defaults, ceiling = Limits(), Limits.ceiling()
    assert Limits.from_request({"wall_seconds": 3}, defaults, ceiling).wall_seconds == 3
    with pytest.raises(ValueError, match="above the maximum"):
        Limits.from_request({"memory_mb": 10**6}, defaults, ceiling)
    with pytest.raises(ValueError, match="unknown limit"):
        Limits.from_request({"nope": 1}, defaults, ceiling)
    with pytest.raises(ValueError, match="positive"):
        Limits.from_request({"cpu_seconds": 0}, defaults, ceiling)
    with pytest.raises(ValueError, match="positive"):
        Limits.from_request({"cpu_seconds": True}, defaults, ceiling)


@pytest.fixture
def server(isolation):
    srv = RunnerServer(("127.0.0.1", 0), isolation, concurrency=2)
    thread = threading.Thread(target=srv.serve_forever, daemon=True)
    thread.start()
    yield srv
    srv.shutdown()
    srv.server_close()


def call(server, path, body=None, method=None):
    url = f"http://127.0.0.1:{server.server_address[1]}{path}"
    data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
    req = urllib.request.Request(url, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            return res.status, json.loads(res.read())
    except urllib.error.HTTPError as err:
        return err.code, json.loads(err.read())


def test_health_reports_the_active_isolation(server, isolation):
    status, body = call(server, "/health")
    assert status == 200
    assert body["isolation"] == {"name": isolation.name, "level": isolation.level}


def test_run_returns_outputs_and_no_verdict(server):
    status, body = call(
        server, "/run", {"code": "def f(a, b):\n    return a + b\n", "entry": "f", "inputs": [[tag_int(1), tag_int(2)]]}
    )
    assert status == 200
    assert body["status"] == "ok"
    assert body["results"][0]["value"] == tag_int(3)
    forbidden = {"verdict", "passed", "correct", "score"}
    assert not forbidden & set(body)
    assert not forbidden & set(body["results"][0])


@pytest.mark.parametrize(
    "body, fragment",
    [
        ({"code": 1, "entry": "f", "inputs": []}, "code must be a string"),
        ({"code": "", "entry": "f; import os", "inputs": []}, "identifier"),
        ({"code": "", "entry": "f", "inputs": [1]}, "argument lists"),
        ({"code": "", "entry": "f", "inputs": [], "extra": 1}, "unknown field"),
        ({"code": "", "entry": "f", "inputs": [], "limits": {"memory_mb": 10**9}}, "above the maximum"),
        ([], "JSON object"),
    ],
)
def test_bad_requests_are_400(server, body, fragment):
    status, out = call(server, "/run", body)
    assert status == 400 and fragment in out["error"]["message"]


def test_unknown_routes_and_methods(server):
    assert call(server, "/nope")[0] == 404
