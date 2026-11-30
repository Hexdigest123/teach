# The verifier holds trusted code only. It never runs code from a template or a learner.
FROM python:3.14-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_COMPILE_BYTECODE=0 \
    VERIFIER_HOST=0.0.0.0 \
    VERIFIER_PORT=8001

RUN pip install --no-cache-dir uv==0.13.10

WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY src ./src
RUN uv sync --frozen --no-dev && chmod -R a+rX /app

RUN useradd --system --uid 10001 --no-create-home verifier
USER verifier

EXPOSE 8001
CMD ["/app/.venv/bin/python", "-m", "verifier"]
