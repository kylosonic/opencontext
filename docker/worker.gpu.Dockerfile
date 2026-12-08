# syntax=docker/dockerfile:1.7

FROM python:3.13-slim-bullseye@sha256:e98b521460ee75bca92175c16247bdf7275637a8faaeb2bcfa19d879ae5c4b9a AS python-runtime

FROM nvidia/cuda:12.9.2-cudnn-runtime-ubuntu22.04@sha256:43bf3575d247027db9fa362721f1fcd9286dc8acefbbb337397523d8b10ed6fd
WORKDIR /app

# The CUDA base image does not ship Python 3.13. Copy the official CPython
# runtime from a digest-pinned image so the worker's minimum Python version is
# identical to hosted and local builds.
COPY --from=python-runtime /usr/local /usr/local

RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg \
      ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN python3.13 --version | grep -Eq '^Python 3\.13\.'

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    HF_HOME=/models \
    HOME=/tmp \
    TMPDIR=/tmp \
    XDG_CACHE_HOME=/tmp/.cache \
    OPENCONTEXT_SKIP_DOTENV=1 \
    WORKER_DEVICE=cuda \
    WHISPER_COMPUTE_TYPE=float16

RUN useradd --create-home --uid 10001 worker \
    && mkdir -p /models \
    && chown worker:worker /models

COPY workers/processor/pyproject.toml workers/processor/README.md workers/processor/LICENSE ./
COPY workers/processor/src ./src

RUN --mount=type=cache,target=/root/.cache/pip \
    python3.13 -m pip install ".[local]" \
    && chown -R worker:worker /app

USER worker
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=10s --start-period=45s --retries=3 \
    CMD python3.13 -c "from pathlib import Path; import time; p=Path('/tmp/oc-worker-health'); raise SystemExit(0 if p.is_file() and time.time() - p.stat().st_mtime <= 90 else 1)"
CMD ["python3.13", "-m", "oc_worker.main"]
