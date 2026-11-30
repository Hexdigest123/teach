"""A worker target for tests: hangs on the answer 'hang' in a way no signal can interrupt softly."""

from __future__ import annotations

import os
import resource
import time
from multiprocessing.connection import Connection

from verifier import engine


def worker_main(conn: Connection, memory_bytes: int) -> None:
    resource.setrlimit(resource.RLIMIT_AS, (memory_bytes, memory_bytes))
    engine.run_check({"checker_spec": {"primitive": "number", "expected": 1}, "answer": 1})
    conn.send("ready")
    while True:
        request, budget = conn.recv()
        if request["answer"] == "hang":
            while True:
                time.sleep(60)
        if request["answer"] == "crash":
            os._exit(3)
        conn.send(engine.run_check(request, budget))
