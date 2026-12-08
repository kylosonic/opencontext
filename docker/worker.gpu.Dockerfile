# syntax=docker/dockerfile:1.7

FROM python:3.13-slim-bookworm@sha256:f0fa218d5b06f9b9235024fa061cde2cb141f726de52134471053d2d9b5324a3 AS python-runtime

FROM nvidia/cuda:12.9.2-cudnn-runtime-ubuntu24.04@sha256:070f8f2672df1b05b84c0409a5fd1d54ddfd646e5b9d8dee7878131271b563fc
WORKDIR /app

# The CUDA base image does not ship Python 3.13. Copy the official CPython
# runtime from a digest-pinned image so the worker's minimum Python version is
# identical to hosted and local builds.
COPY --from=python-runtime /usr/local /usr/local

RUN apt-get update \
    && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends \
      ffmpeg \
      ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN python3.13 --version | grep -Eq '^Python 3\.13\.'
RUN python3.13 -c "import ssl; assert ssl.OPENSSL_VERSION"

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
    && python3.13 -m pip uninstall -y pip setuptools \
    && chown -R worker:worker /app

USER worker
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=10s --start-period=45s --retries=3 \
    CMD python3.13 -c "from pathlib import Path; import time; p=Path('/tmp/oc-worker-health'); raise SystemExit(0 if p.is_file() and time.time() - p.stat().st_mtime <= 90 else 1)"
CMD ["python3.13", "-m", "oc_worker.main"]
