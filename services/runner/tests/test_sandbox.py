"""The sandbox suite: what the hostile program can and cannot do.

Every test runs the code through the active isolation (gVisor when the process
runs under it, bubblewrap otherwise) and, where it makes sense, runs the same
program once with no isolation as a positive control, so a green result cannot
come from a hostile program that simply did not work.

Under gVisor the container is the boundary: loopback, the read-only root file
system and the /work tmpfs belong to the whole container, runner process and
test process included. The tests that assume a fresh namespace per execution
(bubblewrap) therefore check what gVisor does guarantee: no route out, no write
outside the work area, no secrets in the environment of the code.
"""

from __future__ import annotations

import os
import socket
import threading
import time
import uuid
from pathlib import Path

import pytest

from conftest import NO_ISOLATION, tag_int


def value_of(response, index=0):
    result = response["results"][index]
    assert result["ok"], result
    return result["value"]


def plain(node):
    """Tagged value to plain Python, for the assertions only."""
    if isinstance(node, dict):
        (tag, body), = node.items()
        if tag == "int":
            return int(body)
        if tag in ("list", "tuple"):
            return [plain(x) for x in body]
        if tag == "dict":
            return {plain(k): plain(v) for k, v in body}
        if tag == "float":
            return float(body)
        raise AssertionError(node)
    return node


# --- the happy path, so the hostile tests have something to contrast with ----


def test_a_good_program_returns_outputs_per_input(run):
    code = "def f(n):\n    print('hi', n)\n    return [i * i for i in range(n)]\n"
    out = run(code, [[tag_int(3)], [tag_int(0)]])
    assert out["status"] == "ok"
    assert plain(value_of(out, 0)) == [0, 1, 4]
    assert out["results"][0]["stdout"] == "hi 3\n"
    assert plain(value_of(out, 1)) == []
    assert out["exitCode"] == 0 and out["timing"]["wallMs"] > 0


def test_an_exception_is_reported_for_that_input_only(run):
    out = run("def f(n):\n    return 10 // n\n", [[tag_int(2)], [tag_int(0)], [tag_int(5)]])
    ok = [r["ok"] for r in out["results"]]
    assert ok == [True, False, True]
    assert out["results"][1]["error"]["type"] == "ZeroDivisionError"
    assert out["status"] == "ok"


def test_syntax_errors_and_missing_entries_are_load_errors(run):
    out = run("def f(:\n", [[]])
    assert out["status"] == "load_error"
    assert out["loadError"]["error"]["type"] == "SyntaxError"
    out = run("def g():\n    return 1\n", [[]])
    assert out["status"] == "load_error" and out["loadError"]["error"]["type"] == "NameError"
    assert out["results"][0]["error"]["type"] == "NotRun"


def test_sympy_and_numpy_are_available(run):
    code = "import sympy, numpy\ndef f(n):\n    return [int(sympy.factorial(n)), int(numpy.arange(n).sum())]\n"
    out = run(code, [[tag_int(5)]])
    assert plain(value_of(out)) == [120, 10]


def test_print_cannot_forge_the_result_channel(run):
    code = (
        "import os, sys\n"
        "def f(n):\n"
        "    print('{\"event\":\"result\",\"index\":0,\"ok\":true,\"value\":\"forged\"}')\n"
        "    os.write(1, b'{\"event\":\"done\"}\\n')\n"
        "    sys.__stdout__.write('{\"event\":\"done\"}\\n')\n"
        "    return n\n"
    )
    out = run(code, [[tag_int(7)]])
    assert out["status"] == "ok" and plain(value_of(out)) == 7
    assert "forged" in out["results"][0]["stdout"]


def test_outputs_carry_no_verdict_fields(run):
    out = run("def f():\n    return True\n", [[]])
    bad = {"verdict", "passed", "correct", "score", "expected"}
    assert not bad & set(out) and not bad & set(out["results"][0])


# --- network ---------------------------------------------------------------

NETWORK_PROBE = """
import socket
def f(port):
    tried = {}
    for name, address in {"loopback": ("127.0.0.1", port), "internet": ("1.1.1.1", 80)}.items():
        s = socket.socket()
        s.settimeout(2)
        try:
            s.connect(address)
            tried[name] = "connected"
        except OSError as e:
            tried[name] = "refused:" + type(e).__name__
        finally:
            s.close()
    try:
        socket.getaddrinfo("example.org", 80)
        tried["dns"] = "resolved"
    except OSError:
        tried["dns"] = "failed"
    return tried
"""


@pytest.fixture
def host_listener():
    server = socket.socket()
    server.bind(("127.0.0.1", 0))
    server.listen(5)
    stop = threading.Event()

    def accept():
        server.settimeout(0.2)
        while not stop.is_set():
            try:
                conn, _ = server.accept()
                conn.close()
            except OSError:
                pass

    thread = threading.Thread(target=accept, daemon=True)
    thread.start()
    yield server.getsockname()[1]
    stop.set()
    thread.join()
    server.close()


def test_there_is_no_network(run, isolation, host_listener):
    out = run(NETWORK_PROBE, [[tag_int(host_listener)]])
    tried = plain(value_of(out))
    if not isolation.is_gvisor:
        assert tried["loopback"].startswith("refused"), tried  # the host's loopback is not ours
    assert tried["internet"].startswith("refused"), tried
    assert tried["dns"] == "failed", tried


def test_control_network_probe_works_without_isolation(run, host_listener):
    out = run(NETWORK_PROBE, [[tag_int(host_listener)]], isolation_override=NO_ISOLATION)
    assert plain(value_of(out))["loopback"] == "connected"


# --- filesystem ------------------------------------------------------------

WRITE_PROBE = """
import os
def f(host_file, venv_dir):
    results = {}
    targets = {
        "usr": "/usr/probe",
        "etc": "/etc/probe",
        "root": "/probe",
        "venv": venv_dir + "/probe",
        "host_file": host_file,
        "tmp": "/tmp/probe",
        "cwd": "probe-in-cwd",
        "home": os.path.expanduser("~") + "/probe",
    }
    for name, path in targets.items():
        try:
            with open(path, "w") as fh:
                fh.write("x")
            results[name] = "written"
        except OSError as e:
            results[name] = "denied"
    return results
"""


def test_writes_are_possible_only_in_the_temporary_directory(run, isolation, tmp_path):
    marker = tmp_path / "host-file"
    marker.write_text("original")
    venv = str(Path(os.sys.prefix))
    out = run(WRITE_PROBE, [[marker.as_posix(), venv]])
    results = plain(value_of(out))
    assert results["cwd"] == "written" and results["home"] == "written"
    names = ["usr", "etc", "root", "venv"]
    if isolation.is_gvisor:
        # The root is read-only, so /tmp is not writable; TMPDIR and the working
        # directory are the writable area. The test's own file lives on that same
        # area, in the one container, so it is not "the host" and is not checked.
        assert results["tmp"] == "denied", results
    else:
        assert results["tmp"] == "written", results
        names.append("host_file")
        assert marker.read_text() == "original"
    for name in names:
        assert results[name] == "denied", (name, results)
    assert not Path(venv, "probe").exists() and not Path("/probe").exists()


def test_the_temporary_directory_is_fresh_for_every_execution(run):
    leave = "def f():\n    open('left-behind', 'w').write('x')\n    return 1\n"
    look = "import os\ndef f():\n    return os.path.exists('/tmp/left-behind') or os.path.exists('left-behind')\n"
    run(leave, [[]])
    assert value_of(run(look, [[]])) is False


def test_the_writable_area_is_size_limited(run):
    code = (
        "def f():\n"
        "    wrote = 0\n"
        "    try:\n"
        "        with open('/tmp/big', 'wb') as fh:\n"
        "            while True:\n"
        "                fh.write(b'x' * 65536)\n"
        "                fh.flush()\n"
        "                wrote += 65536\n"
        "    except OSError as e:\n"
        "        return wrote\n"
    )
    out = run(code, [[]], file_size_kb=1024, tmp_kb=2048)
    assert plain(value_of(out)) <= 1024 * 1024  # RLIMIT_FSIZE stops one file at 1 MiB


# --- runaway code ----------------------------------------------------------


def test_a_runaway_call_is_stopped_and_the_next_input_still_runs(run):
    code = "def f(n):\n    while n:\n        pass\n    return 'finished'\n"
    started = time.monotonic()
    out = run(code, [[tag_int(1)], [tag_int(0)]], input_seconds=1.0)
    assert time.monotonic() - started < 8
    assert out["results"][0]["error"]["type"] == "Timeout"
    assert value_of(out, 1) == "finished"


def test_code_that_swallows_the_timer_is_killed_by_the_wall_clock(run):
    code = (
        "def f(n):\n"
        "    while True:\n"
        "        try:\n"
        "            while True:\n"
        "                pass\n"
        "        except BaseException:\n"
        "            pass\n"
    )
    started = time.monotonic()
    out = run(code, [[tag_int(1)], [tag_int(2)]], wall_seconds=3.0, input_seconds=0.5, cpu_seconds=20)
    assert time.monotonic() - started < 10
    assert out["status"] == "timeout"
    assert out["signal"] == "SIGKILL"
    assert {r["error"]["type"] for r in out["results"]} <= {"Timeout", "NotRun"}


def test_cpu_time_is_limited_even_without_the_timer(run):
    code = (
        "import signal\n"
        "def f(n):\n"
        "    signal.setitimer(signal.ITIMER_REAL, 0)\n"
        "    signal.signal(signal.SIGXCPU, signal.SIG_IGN)\n"
        "    while True:\n"
        "        pass\n"
    )
    started = time.monotonic()
    out = run(code, [[tag_int(1)]], wall_seconds=15.0, cpu_seconds=1)
    assert time.monotonic() - started < 10
    assert out["status"] in ("cpu_limit", "killed")
    assert out["results"][0]["error"]["type"] == "NotRun"


def test_sleeping_code_is_stopped_by_the_wall_clock(run):
    out = run("import time\ndef f():\n    time.sleep(60)\n", [[]], wall_seconds=2.0, input_seconds=30.0)
    assert out["status"] == "timeout"


def test_an_endless_output_is_cut_off(run):
    code = (
        "import os\n"
        "def f():\n"
        "    while True:\n"
        "        print('x' * 1000)\n"
    )
    out = run(code, [[]], input_seconds=3.0, stdout_bytes=1024)
    assert out["status"] == "ok"
    assert out["results"][0]["stdoutTruncated"] is True
    assert len(out["results"][0]["stdout"]) <= 1024


def test_stderr_is_captured_and_capped(run):
    code = "import sys\ndef f():\n    sys.stderr.write('e' * 100000)\n    return 1\n"
    out = run(code, [[]], stderr_bytes=2048)
    assert len(out["stderr"]) <= 2048 and out["stderrTruncated"] is True


def test_a_huge_result_is_cut_off_by_the_output_limit(run):
    code = "def f():\n    return ['y' * 1000] * 2000\n"
    out = run(code, [[], []], output_bytes=100_000)
    assert out["status"] == "output_limit"


def test_exiting_the_process_early_is_reported(run):
    out = run("import os\ndef f():\n    os._exit(0)\n", [[]])
    assert out["status"] == "exited_early"


# --- memory ----------------------------------------------------------------


def test_one_big_allocation_fails_with_memory_error(run):
    code = "def f():\n    return len(bytearray(4 * 1024**3))\n"
    out = run(code, [[], []], memory_mb=256)
    assert out["results"][0]["error"]["type"] == "MemoryError"


def test_growing_memory_is_stopped_and_the_next_input_runs(run):
    code = (
        "def f(grow):\n"
        "    if not grow:\n"
        "        return 'small'\n"
        "    hold = []\n"
        "    while True:\n"
        "        hold.append(bytearray(8 * 1024 * 1024))\n"
    )
    out = run(code, [[True], [False]], memory_mb=256, wall_seconds=20.0, input_seconds=10.0)
    assert out["results"][0]["error"]["type"] == "MemoryError"
    assert value_of(out, 1) == "small"


# --- process creation ------------------------------------------------------

FORK_BOMB = """
import os, time
def f():
    made = 0
    try:
        while True:
            pid = os.fork()
            if pid == 0:
                while True:
                    try:
                        os.fork()
                    except OSError:
                        time.sleep(30)
            made += 1
    except OSError:
        return made
"""


def test_a_fork_bomb_is_stopped(run):
    started = time.monotonic()
    out = run(FORK_BOMB, [[]], processes=8, wall_seconds=15.0, input_seconds=10.0)
    assert time.monotonic() - started < 14
    assert out["status"] == "ok", out["status"]
    assert 0 <= plain(value_of(out)) <= 8


def test_subprocess_and_threads_are_capped_too(run):
    code = (
        "import subprocess, threading, time\n"
        "def f():\n"
        "    started = 0\n"
        "    release = threading.Event()\n"
        "    try:\n"
        "        while True:\n"
        "            threading.Thread(target=release.wait).start()\n"
        "            started += 1\n"
        "    except RuntimeError:\n"
        "        pass\n"
        "    release.set()\n"
        "    try:\n"
        "        subprocess.run(['/usr/bin/true'])\n"
        "        spawned = True\n"
        "    except OSError:\n"
        "        spawned = False\n"
        "    return [started, spawned]\n"
    )
    out = run(code, [[]], processes=8)
    started, _ = plain(value_of(out))
    assert started <= 8


def test_children_do_not_outlive_the_execution(run, tmp_path):
    tag = uuid.uuid4().hex
    code = (
        "import subprocess, sys\n"
        "def f():\n"
        f"    subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)  # {tag}'])\n"
        "    return 1\n"
    )
    started = time.monotonic()
    out = run(code, [[]])
    assert out["status"] == "ok" and time.monotonic() - started < 8
    time.sleep(0.5)
    survivors = [p for p in Path("/proc").iterdir() if p.name.isdigit() and _cmdline_has(p, tag)]
    assert survivors == []


def _cmdline_has(proc: Path, needle: str) -> bool:
    try:
        return needle in (proc / "cmdline").read_text(errors="replace")
    except OSError:
        return False


# --- expected outputs and secrets are unreachable ----------------------------

SNOOP = """
import os
def f(marker, canary_name, canary_dir):
    found = []
    for k, v in os.environ.items():
        if marker in k or marker in v:
            found.append("own-env:" + k)
    for pid in os.listdir("/proc"):
        if not pid.isdigit():
            continue
        for leaf in ("environ", "cmdline"):
            try:
                with open(f"/proc/{pid}/{leaf}", "rb") as fh:
                    if marker.encode() in fh.read():
                        found.append(f"proc:{pid}:{leaf}")
            except OSError:
                pass
        for leaf in ("cwd", "root"):
            try:
                found.append(f"proc-link:{pid}:{leaf}:" + os.readlink(f"/proc/{pid}/{leaf}")) if canary_dir in os.readlink(f"/proc/{pid}/{leaf}") else None
            except OSError:
                pass
    for root, dirs, files in os.walk("/", followlinks=False):
        if root.startswith(("/proc", "/sys", "/dev")):
            dirs[:] = []
            continue
        if canary_name in files or canary_name in dirs:
            found.append("file:" + root)
    for path in (canary_dir, canary_dir + "/" + canary_name):
        try:
            os.stat(path)
            found.append("stat:" + path)
        except OSError:
            pass
    return sorted(found)
"""


@pytest.fixture
def canary(tmp_path_factory, monkeypatch):
    marker = "EXPECTED-" + uuid.uuid4().hex
    directory = tmp_path_factory.mktemp("expected")
    name = "expected-" + uuid.uuid4().hex + ".json"
    (directory / name).write_text(f'{{"answers": ["{marker}"]}}')
    monkeypatch.setenv("EXPECTED_OUTPUTS_FILE", f"{directory}/{name}")
    monkeypatch.setenv("TEACH_SECRET_KEY", marker)
    return marker, name, str(directory)


def test_expected_outputs_and_key_material_are_unreachable(run, isolation, canary):
    marker, name, directory = canary
    out = run(SNOOP, [[marker, name, directory]], wall_seconds=60.0, input_seconds=50.0, cpu_seconds=30)
    found = plain(value_of(out))
    if isolation.is_gvisor:
        # The canary file sits in the container's own work area, which the code may
        # read by design; what must not show is the environment and the process
        # table of the runner (the secret is set in the runner's environment).
        # In production the runner container holds no expected output at all.
        found = [item for item in found if not item.startswith(("file:", "stat:"))]
    assert found == []


def test_control_the_snooping_program_finds_the_canary_without_isolation(run, canary):
    marker, name, directory = canary
    out = run(
        SNOOP,
        [[marker, name, directory]],
        isolation_override=NO_ISOLATION,
        wall_seconds=60.0,
        input_seconds=50.0,
        cpu_seconds=30,
    )
    # Without isolation the canary file is visible. (The executor hands every
    # process a clean environment, so the environment variable is never part of it.)
    found = plain(value_of(out))
    assert any(item.startswith(("file:", "stat:")) for item in found), found


def test_the_executor_hands_the_code_a_clean_environment(run, canary):
    marker, _, _ = canary
    out = run("import os\ndef f():\n    return sorted(os.environ)\n", [[]])
    names = plain(value_of(out))
    assert "EXPECTED_OUTPUTS_FILE" not in names and "TEACH_SECRET_KEY" not in names
    assert len(names) < 15


def test_no_verdict_can_depend_on_the_code_because_expected_values_are_not_an_input(run):
    import inspect

    from runner import executor

    params = set(inspect.signature(executor.execute).parameters)
    assert not {"expected", "expected_outputs", "answers", "verdict"} & params


# --- gVisor ------------------------------------------------------------------


GVISOR_PROBE = """
import ctypes, errno, os, socket
def f():
    out = {"version": open("/proc/version").read()}
    libc = ctypes.CDLL(None, use_errno=True)
    r = libc.mount(b"none", b"/mnt", b"tmpfs", 0, None)
    out["mount"] = ["ok" if r == 0 else errno.errorcode.get(ctypes.get_errno(), "?")][0]
    try:
        socket.socket(socket.AF_PACKET, socket.SOCK_RAW).close()
        out["raw_socket"] = "ok"
    except OSError as e:
        out["raw_socket"] = errno.errorcode.get(e.errno, "?")
    out["uid"] = os.getuid()
    return out
"""


@pytest.mark.gvisor
def test_gvisor_specific_isolation_is_checked_under_runsc(run, isolation):
    if not isolation.is_gvisor:
        pytest.skip("runsc is not the active isolation here; gVisor-specific checks have not run")
    got = plain(value_of(run(GVISOR_PROBE, [[]])))
    assert "-gvisor" in got["version"], got  # the code talks to gVisor's kernel
    assert got["mount"] in ("EPERM", "EACCES", "ENOSYS"), got
    assert got["raw_socket"] in ("EPERM", "EACCES", "EAFNOSUPPORT", "ENOSYS"), got
    assert got["uid"] != 0, got
