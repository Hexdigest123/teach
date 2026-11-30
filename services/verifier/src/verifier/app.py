"""HTTP API: ``POST /check`` takes an answer and a checker specification and returns a verdict."""

from __future__ import annotations

import asyncio
import json
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from . import engine
from .pool import WorkerPool

MAX_BODY_BYTES = 256 * 1024


class CheckRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    answer: Any = None
    checker_spec: dict[str, Any]
    timeout_ms: int | None = Field(default=None, ge=100, le=60_000)


class CheckResult(BaseModel):
    verdict: str
    score: float
    reason: str | None
    message: str | None
    details: dict[str, Any]
    primitive: str
    source: str
    engine: str
    elapsed_ms: float


def create_app(pool: WorkerPool | None = None) -> FastAPI:
    owned = pool is None

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        workers = pool or WorkerPool(
            size=int(os.environ.get("VERIFIER_WORKERS", "4")),
            memory_mb=int(os.environ.get("VERIFIER_MEMORY_MB", "2048")),
            max_timeout_s=int(os.environ.get("VERIFIER_MAX_TIMEOUT_MS", "10000")) / 1000,
        )
        if owned or not workers.idle:
            await asyncio.to_thread(workers.start)
        app.state.pool = workers
        try:
            yield
        finally:
            workers.close()

    app = FastAPI(title="teach verifier", version=engine.ENGINE, lifespan=lifespan, docs_url=None, redoc_url=None)

    def error(status: int, code: str, message: str) -> JSONResponse:
        return JSONResponse({"error": {"code": code, "message": message}}, status_code=status)

    @app.exception_handler(RequestValidationError)
    async def invalid(_: Request, exc: RequestValidationError) -> JSONResponse:
        first = exc.errors()[0] if exc.errors() else {}
        where = ".".join(str(p) for p in first.get("loc", ())[1:])
        return error(422, "invalid_request", f"{where}: {first.get('msg', 'invalid')}".strip(": "))

    @app.get("/health")
    async def health(request: Request) -> dict[str, Any]:
        pool_: WorkerPool = request.app.state.pool
        return {
            "status": "ok",
            "engine": engine.ENGINE,
            "workers": {"size": pool_.size, "idle": pool_.idle, "restarts": pool_.restarts},
        }

    @app.get("/primitives")
    async def primitives() -> dict[str, Any]:
        return {"engine": engine.ENGINE, "primitives": {**{name: src for name, (_, src) in engine.PRIMITIVES.items()}, "set_equal": "cas"}}

    @app.post("/check", response_model=CheckResult, responses={422: {}, 413: {}})
    async def check(request: Request) -> Any:
        raw = await request.body()
        if len(raw) > MAX_BODY_BYTES:
            return error(413, "too_large", "The request is too large")
        try:
            body = CheckRequest.model_validate(json.loads(raw))
        except (ValueError, TypeError) as exc:
            if isinstance(exc, ValueError) and hasattr(exc, "errors"):
                first = exc.errors()[0]  # type: ignore[attr-defined]
                where = ".".join(str(p) for p in first.get("loc", ()))
                return error(422, "invalid_request", f"{where}: {first.get('msg', 'invalid')}")
            return error(422, "invalid_request", "The body is not valid JSON")
        pool_: WorkerPool = request.app.state.pool
        timeout = body.timeout_ms / 1000 if body.timeout_ms else None
        outcome = await asyncio.to_thread(pool_.run, {"answer": body.answer, "checker_spec": body.checker_spec}, timeout)
        if outcome["status"] == "spec_error":
            return error(422, "invalid_spec", outcome["message"])
        return outcome["result"]

    return app


def main() -> None:
    import uvicorn

    uvicorn.run(
        create_app(),
        host=os.environ.get("VERIFIER_HOST", "127.0.0.1"),
        port=int(os.environ.get("VERIFIER_PORT", "8001")),
        log_level=os.environ.get("VERIFIER_LOG_LEVEL", "info"),
    )
