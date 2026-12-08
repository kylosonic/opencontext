"""Consistent HTTP failure classification for model providers."""

from __future__ import annotations

import math
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from urllib.parse import urlsplit

import httpx

from oc_worker.errors import (
    PermanentFailure,
    TransientFailure,
    check_abort,
    current_abort,
)

_provider_session: ContextVar[str | None] = ContextVar(
    "opencontext_provider_session", default=None
)


@contextmanager
def provider_session(session_id: str | None):
    """Scope OpenCode session headers to one job/media analysis call."""
    token = _provider_session.set(session_id)
    try:
        yield
    finally:
        _provider_session.reset(token)


def openai_compatible_headers(
    api_key: str,
    base_url: str,
    session_id: str | None = None,
) -> dict[str, str]:
    headers = {"Authorization": f"Bearer {api_key}"}
    hostname = (urlsplit(base_url).hostname or "").lower()
    if hostname == "opencode.ai" or hostname.endswith(".opencode.ai"):
        headers["x-opencode-session"] = (
            _provider_session.get() or session_id or "opencontext-local"
        )
        headers["User-Agent"] = "opencontext-video"
    return headers


def raise_for_provider_status(provider: str, response: httpx.Response) -> None:
    """Raise a retryable or permanent failure for an unsuccessful response."""
    check_abort()
    status = response.status_code
    if 300 <= status < 400:
        raise PermanentFailure(
            f"{provider} provider returned an unexpected redirect ({status})"
        )
    if status < 400:
        return
    if status == 501:
        raise PermanentFailure(f"{provider} provider does not support this operation (501)")
    if status in (408, 409, 425, 429) or status >= 500:
        rate_limited = status == 429
        provider_retry_after = retry_after_seconds(response)
        raise TransientFailure(
            f"{provider} provider returned {status}",
            # Some gateways omit Retry-After on a quota response. A
            # conservative cooldown is safer than immediately hammering the
            # same exhausted window.
            retry_after_seconds=(
                provider_retry_after
                if provider_retry_after is not None
                else 60.0
                if rate_limited
                else None
            ),
            rate_limited=rate_limited,
        )
    if status in (401, 403):
        raise PermanentFailure(f"{provider} provider rejected credentials ({status})")
    raise PermanentFailure(f"{provider} provider rejected the request ({status})")


def retry_after_seconds(response: httpx.Response) -> float | None:
    """Parse the standard Retry-After header without allowing an unbounded wait."""
    raw = response.headers.get("retry-after", "").strip()
    if not raw:
        return None
    try:
        seconds = float(raw)
    except ValueError:
        try:
            try:
                retry_at = parsedate_to_datetime(raw)
            except (TypeError, ValueError):
                retry_at = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            if retry_at.tzinfo is None:
                retry_at = retry_at.replace(tzinfo=UTC)
            seconds = (retry_at - datetime.now(UTC)).total_seconds()
        except (TypeError, ValueError):
            return None
    if not math.isfinite(seconds):
        return None
    return min(900.0, max(0.0, seconds))


def provider_request_timeout(default: float) -> float:
    """Never let one provider request outlive the current job deadline."""
    abort = current_abort()
    remaining = abort.remaining_seconds() if abort is not None else None
    if remaining is None:
        return default
    return max(0.05, min(default, remaining))
