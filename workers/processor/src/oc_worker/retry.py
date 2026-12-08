"""Bounded retry policy shared by worker API calls and model providers."""

from __future__ import annotations

import logging
import time
from collections.abc import Callable

from oc_worker.errors import TransientFailure, current_abort

log = logging.getLogger("oc_worker.retry")

DEFAULT_RETRIES = 3
DEFAULT_BACKOFFS = (2.0, 8.0, 20.0)


def run_with_retry[T](
    fn: Callable[[], T],
    *,
    retries: int = DEFAULT_RETRIES,
    backoffs: tuple[float, ...] = DEFAULT_BACKOFFS,
    max_inline_retry_after_seconds: float = 30.0,
    on_retry: Callable[[Exception, float], None] | None = None,
) -> T:
    """Retry transient failures with bounded, abort-aware backoff.

    API 429 responses are retried inline when their ``Retry-After`` value is
    short enough. Long provider quota windows are deferred to the durable job
    queue so a worker does not hold a lease while idle.
    """
    last_exc: TransientFailure | None = None
    for attempt in range(retries + 1):
        try:
            return fn()
        except TransientFailure as exc:
            last_exc = exc
            if (
                exc.retry_after_seconds is not None
                and exc.retry_after_seconds > max_inline_retry_after_seconds
            ):
                log.info(
                    "transient_failure=%s deferred_retry_after=%.1fs",
                    exc,
                    exc.retry_after_seconds,
                )
                raise
            if attempt >= retries:
                break
            backoff = backoffs[min(attempt, len(backoffs) - 1)]
            delay = max(backoff, exc.retry_after_seconds or 0.0)
            log.debug(
                "transient_failure=%s attempt=%d/%d retry_in=%.1fs",
                exc,
                attempt + 1,
                retries + 1,
                delay,
            )
            if on_retry is not None:
                on_retry(exc, delay)
            abort = current_abort()
            if abort is not None:
                abort.sleep(delay)
            else:
                time.sleep(delay)
    assert last_exc is not None
    raise last_exc
