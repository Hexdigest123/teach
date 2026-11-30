# The runner image. Run it with the gVisor runtime (see compose.yaml); without it
# the start-up check refuses to serve unless REQUIRE_SANDBOX=false.
FROM python:3.14-slim-trixie

COPY --from=ghcr.io/astral-sh/uv:0.13 /uv /usr/local/bin/uv

ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY src ./src
RUN uv sync --frozen --no-dev

# Unprivileged user; the only writable place at run time is the /work tmpfs.
RUN useradd --uid 10001 --no-create-home --shell /usr/sbin/nologin runner \
 && mkdir /work && chown 10001:10001 /work
USER 10001

ENV PATH=/app/.venv/bin:/usr/local/bin:/usr/bin:/bin \
    RUNNER_HOST=0.0.0.0 \
    RUNNER_PORT=8002 \
    TMPDIR=/work

EXPOSE 8002
CMD ["python", "-I", "-m", "runner"]
