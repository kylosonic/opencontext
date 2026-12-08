"""Error types shared across the worker.

`PermanentFailure` never retries (jobs.md B6); `TransientFailure` is
retried automatically with backoff and stays invisible to the user
unless the attempts are exhausted (jobs.md B7). `StageFailure` carries
the failure kind so a caller can map a stage error onto the API fail
payload `{stage, error, failureKind, retryable}`.
"""

from __future__ import annotations

import threading
import time


class PermanentFailure(Exception):
    """A failure that must never be retried."""


class ProcessingCancelled(PermanentFailure):
    """Cooperative cancellation, classified by its originating condition."""

    def __init__(self, message: str, *, kind: str = "deadline") -> None:
        super().__init__(message)
        self.kind = kind


class TransientFailure(Exception):
    """A failure worth a bounded number of automatic retries."""

    def __init__(
        self,
        message: str = "",
        *,
        retry_after_seconds: float | None = None,
        rate_limited: bool = False,
    ) -> None:
        super().__init__(message)
        self.retry_after_seconds = retry_after_seconds
        self.rate_limited = rate_limited


_abort_local = threading.local()


class JobAbort:
    """Cooperative abort signal for provider work and aggregate stages."""

    def __init__(
        self,
        reason: str = "Processing exceeded the worker job time limit",
        *,
        parent: JobAbort | None = None,
    ) -> None:
        self._event = threading.Event()
        self.reason = reason
        self.kind = "deadline"
        self.parent = parent
        self._deadline = 0.0

    def abort(self, *, kind: str = "deadline", reason: str | None = None) -> None:
        if not self._event.is_set():
            self.kind = kind
            if reason is not None:
                self.reason = reason
        self._event.set()

    def set_deadline(self, seconds: float) -> None:
        self._deadline = seconds

    def check_deadline(self) -> None:
        if self.parent is not None:
            self.parent.check_deadline()
            if self.parent.aborted:
                self.abort(kind=self.parent.kind, reason=self.parent.reason)
        if self._deadline > 0 and time.monotonic() >= self._deadline:
            self.abort(kind="deadline")

    @property
    def aborted(self) -> bool:
        return self._event.is_set()

    def check(self) -> None:
        if self.parent is not None and self.parent.aborted:
            self.abort(kind=self.parent.kind, reason=self.parent.reason)
        self.check_deadline()
        if self.aborted:
            raise ProcessingCancelled(self.reason, kind=self.kind)

    def remaining_seconds(self) -> float | None:
        if self.parent is not None:
            remaining = self.parent.remaining_seconds()
            if remaining is not None:
                return remaining
        if self._deadline <= 0:
            return None
        return max(0.0, self._deadline - time.monotonic())

    def sleep(self, seconds: float) -> None:
        """Sleep interruptibly and raise promptly when the deadline expires."""
        self.check()
        if seconds <= 0:
            return
        self._event.wait(seconds)
        self.check()


def bind_abort(signal: JobAbort | None) -> JobAbort | None:
    """Bind the active abort to the current worker thread."""
    previous = getattr(_abort_local, "signal", None)
    _abort_local.signal = signal
    return previous


def current_abort() -> JobAbort | None:
    return getattr(_abort_local, "signal", None)


def check_abort() -> None:
    signal = current_abort()
    if signal is not None:
        signal.check()


class ProviderConfigurationError(ValueError):
    """Invalid provider settings that need operator action."""


class StageFailure(Exception):
    """A stage-level failure carrying the failure kind."""

    def __init__(self, message: str, failure_kind: str) -> None:
        super().__init__(message)
        self.failure_kind = failure_kind
