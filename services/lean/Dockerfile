# The Lean service. Run it with the gVisor runtime (see compose.yaml); without it the start-up
# check refuses to serve unless REQUIRE_SANDBOX=false. The toolchain and the Mathlib build are
# pinned by services/lean/project (lean-toolchain, lake-manifest.json) and are fetched at build
# time only: the running container has no route out.
# The cache extracts files as mode 600 and the service runs as uid 10001, hence the chmod below.
FROM python:3.14-slim-trixie AS build

RUN apt-get update && apt-get install -y --no-install-recommends git curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ENV ELAN_HOME=/opt/elan PATH=/opt/elan/bin:$PATH
ARG ELAN_VERSION=latest
RUN curl -sSfL https://github.com/leanprover/elan/releases/${ELAN_VERSION}/download/elan-x86_64-unknown-linux-gnu.tar.gz | tar xz -C /tmp \
 && /tmp/elan-init -y --no-modify-path --default-toolchain none
WORKDIR /lean/project
COPY project/lean-toolchain project/lakefile.toml project/lake-manifest.json project/TeachLean.lean ./
RUN mkdir TeachLean && elan toolchain install "$(cat lean-toolchain)" \
 && lake exe cache get TeachLean \
 && rm -rf .lake/packages/*/.git \
 && chmod -R a+rX /lean/project /opt/elan/toolchains

FROM python:3.14-slim-trixie
RUN apt-get update && apt-get install -y --no-install-recommends bubblewrap \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --uid 10001 --no-create-home --shell /usr/sbin/nologin lean
COPY --from=build /opt/elan/toolchains /opt/elan/toolchains
COPY --from=build /lean/project /app/project
COPY src /app/src
RUN ln -s "$(ls -d /opt/elan/toolchains/*/bin/lean)" /usr/local/bin/lean
USER 10001
WORKDIR /app
ENV PYTHONPATH=/app/src LEAN_HOST=0.0.0.0 LEAN_PORT=8003 LEAN_BIN=/usr/local/bin/lean \
    LEAN_PROJECT_DIR=/app/project TMPDIR=/tmp
EXPOSE 8003
CMD ["python3", "-I", "-m", "lean_service"]
