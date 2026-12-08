# Container image for an always-running worker on a container host.
# The repository's worker.Dockerfile remains the preferred local image.
FROM python:3.15-slim@sha256:08a4c22c92b79ec821a7ad49768480039ee5b7accac3955228e75366e30abc8e
WORKDIR /app

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    HF_HOME=/models \
    HOME=/tmp \
    TMPDIR=/tmp \
    XDG_CACHE_HOME=/tmp/.cache \
    OPENCONTEXT_SKIP_DOTENV=1
RUN apt-get update \
    && apt-get upgrade -y \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /models \
    && groupadd --system --gid 10001 worker \
    && useradd --system --uid 10001 --gid worker --home-dir /home/worker worker \
    && mkdir -p /home/worker \
    && chown 10001:10001 /models \
    && chown 10001:10001 /home/worker \
    && chmod 0755 /models

COPY workers/processor/pyproject.toml workers/processor/README.md workers/processor/LICENSE ./
COPY workers/processor/src ./src
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install ".[local]" \
    && python -m pip uninstall -y pip setuptools \
    && chown -R worker:worker /app
RUN ln -s /app /home/worker/app

USER worker
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
    CMD python -c "from pathlib import Path; import time; p=Path('/tmp/oc-worker-health'); raise SystemExit(0 if p.is_file() and time.time() - p.stat().st_mtime <= 90 else 1)"
CMD ["python", "-m", "oc_worker.main"]
