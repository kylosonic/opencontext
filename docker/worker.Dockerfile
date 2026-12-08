# syntax=docker/dockerfile:1.7

FROM python:3.15-slim@sha256:08a4c22c92b79ec821a7ad49768480039ee5b7accac3955228e75366e30abc8e
WORKDIR /app

# Named volumes inherit the directory metadata from the image on first use.
RUN apt-get update \
    && apt-get upgrade -y \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /models \
    && chown 10001:10001 /models \
    && chmod 0755 /models

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    HF_HOME=/models \
    HOME=/tmp \
    TMPDIR=/tmp \
    XDG_CACHE_HOME=/tmp/.cache \
    OPENCONTEXT_SKIP_DOTENV=1
RUN useradd --create-home --uid 10001 worker \
    && mkdir -p /models \
    && chown worker:worker /models
COPY workers/processor/pyproject.toml workers/processor/README.md workers/processor/LICENSE ./
COPY workers/processor/src ./src
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install ".[local]" \
    && python -m pip uninstall -y pip setuptools \
    && chown -R worker:worker /app
USER worker
STOPSIGNAL SIGTERM
CMD ["python", "-m", "oc_worker.main"]
