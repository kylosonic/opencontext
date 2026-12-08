"""Thin Python SDK for the OpenContext developer API."""

from __future__ import annotations

import json
import math
import re
import time
from collections.abc import Mapping
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any
from urllib.parse import quote, urljoin, urlsplit

import httpx

_API_KEY_RE = re.compile(r"oc_live_[A-Za-z0-9_-]{32,256}")
_TERMINAL = {"COMPLETED", "PARTIAL", "FAILED"}
_FATAL_SSE_STATUSES = {401, 403, 404}
_FATAL_SSE_CODES = {"DELETED", "ACCESS_REVOKED", "NOT_FOUND"}


class OpenContextApiError(RuntimeError):
    """Typed non-2xx response or transport failure from the API."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        retry_after: float | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.retry_after = retry_after


def _origin(url: str) -> tuple[str, str, int | None]:
    parts = urlsplit(url)
    scheme = parts.scheme.lower()
    default_port = 443 if scheme == "https" else 80 if scheme == "http" else None
    return scheme, (parts.hostname or "").lower(), parts.port or default_port


def _retry_after(response: httpx.Response) -> float | None:
    raw = response.headers.get("retry-after", "").strip()
    if not raw:
        return None
    try:
        seconds = float(raw)
    except ValueError:
        try:
            retry_at = parsedate_to_datetime(raw)
            seconds = retry_at.timestamp() - time.time()
        except (TypeError, ValueError, OverflowError):
            return None
    if not math.isfinite(seconds):
        return None
    return min(60.0, max(0.0, seconds))


def _error_from_response(response: httpx.Response) -> OpenContextApiError:
    if 300 <= response.status_code < 400:
        return OpenContextApiError(
            response.status_code,
            "UNEXPECTED_REDIRECT",
            f"OpenContext API returned unexpected redirect ({response.status_code})",
        )
    try:
        payload = response.json()
        error = payload.get("error", {}) if isinstance(payload, dict) else {}
        code = str(error.get("code") or "HTTP_ERROR")
        message = str(error.get("message") or f"HTTP {response.status_code}")
    except ValueError:
        code = "HTTP_ERROR"
        message = f"HTTP {response.status_code}"
    return OpenContextApiError(
        response.status_code,
        code,
        message,
        _retry_after(response),
    )


class OpenContextClient:
    """API-key client for imports, uploads, jobs, waits, usage, and search."""

    def __init__(
        self,
        base_url: str,
        api_key: str,
        *,
        timeout: float = 60.0,
        poll_interval: float = 2.0,
        max_retries: int = 3,
        retry_base_delay: float = 0.25,
        client: httpx.Client | None = None,
    ) -> None:
        normalized = base_url.rstrip("/")
        parts = urlsplit(normalized)
        if parts.scheme.lower() not in {"http", "https"} or not parts.hostname:
            raise ValueError("base_url must be an HTTP(S) URL")
        if parts.username is not None or parts.password is not None:
            raise ValueError("base_url must not contain embedded credentials")
        if not _API_KEY_RE.fullmatch(api_key):
            raise ValueError("api_key must use the oc_live_ format")
        self.base_url = normalized
        self.api_key = api_key
        self.timeout = max(1.0, float(timeout))
        self.poll_interval = max(0.1, poll_interval)
        self.max_retries = max(0, int(max_retries))
        self.retry_base_delay = max(0.01, float(retry_base_delay))
        self._client = client or httpx.Client(timeout=self.timeout, follow_redirects=False)
        self._owns_client = client is None

    def close(self) -> None:
        if self._owns_client:
            self._client.close()

    def __enter__(self) -> OpenContextClient:
        return self

    def __exit__(self, *_args: object) -> None:
        self.close()

    @property
    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.api_key}"}

    @property
    def _json_headers(self) -> dict[str, str]:
        return {**self._headers, "Content-Type": "application/json"}

    @staticmethod
    def _job_path(job_id: str, suffix: str = "") -> str:
        return f"/api/jobs/{quote(job_id, safe='')}{suffix}"

    @staticmethod
    def _upload_path(upload_id: str, suffix: str = "") -> str:
        return f"/api/uploads/{quote(upload_id, safe='')}{suffix}"

    def _request(
        self,
        method: str,
        path: str,
        *,
        json_body: Any = None,
        content: bytes | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> httpx.Response:
        for attempt in range(self.max_retries + 1):
            try:
                response = self._client.request(
                    method,
                    f"{self.base_url}{path}",
                    json=json_body,
                    content=content,
                    headers=headers or self._headers,
                )
            except (httpx.TransportError, OSError) as exc:
                if attempt >= self.max_retries:
                    raise OpenContextApiError(0, "NETWORK", str(exc)) from exc
                time.sleep(self.retry_base_delay * (2**attempt))
                continue
            if 300 <= response.status_code < 400:
                raise _error_from_response(response)
            if response.status_code == 429 or response.status_code >= 500:
                error = _error_from_response(response)
                if attempt < self.max_retries:
                    delay = error.retry_after
                    if delay is None:
                        delay = self.retry_base_delay * (2**attempt)
                    time.sleep(delay)
                    continue
                raise error
            if response.status_code >= 400:
                raise _error_from_response(response)
            return response
        raise AssertionError("retry loop exhausted without a result")

    def import_url(
        self,
        url: str,
        *,
        detail_level: str = "MEDIUM",
        workspace_id: str | None = None,
    ) -> str:
        body = {"url": url, "detailLevel": detail_level}
        if workspace_id:
            body["workspaceId"] = workspace_id
        response = self._request(
            "POST", "/api/imports/url", json_body=body, headers=self._json_headers
        )
        return str(response.json()["id"])

    def get_job(self, job_id: str) -> dict[str, Any]:
        return self._request("GET", self._job_path(job_id)).json()

    def list_jobs(
        self,
        *,
        q: str | None = None,
        status: str | None = None,
        workspace_id: str | None = None,
        source_kind: str | None = None,
    ) -> list[dict[str, Any]]:
        params = {
            key: value
            for key, value in {
                "q": q,
                "status": status,
                "workspaceId": workspace_id,
                "sourceKind": source_kind,
            }.items()
            if value
        }
        suffix = f"?{httpx.QueryParams(params)}" if params else ""
        payload = self._request("GET", f"/api/jobs{suffix}").json()
        return payload if isinstance(payload, list) else []

    def rename_job(self, job_id: str, display_name: str) -> dict[str, Any]:
        return self._request(
            "PATCH",
            self._job_path(job_id),
            json_body={"displayName": display_name},
            headers=self._json_headers,
        ).json()

    def delete_job(self, job_id: str) -> None:
        self._request("DELETE", self._job_path(job_id))

    def retry_job(self, job_id: str) -> dict[str, Any]:
        return self._request("POST", self._job_path(job_id, "/retry")).json()

    def rerun_job(self, job_id: str, detail_level: str) -> dict[str, Any]:
        return self._request(
            "POST",
            self._job_path(job_id, "/rerun"),
            json_body={"detailLevel": detail_level},
            headers=self._json_headers,
        ).json()

    def get_usage(
        self,
        *,
        workspace_id: str | None = None,
        days: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, str | int] = {}
        if workspace_id:
            params["workspaceId"] = workspace_id
        if days:
            params["days"] = days
        suffix = f"?{httpx.QueryParams(params)}" if params else ""
        payload = self._request("GET", f"/api/usage{suffix}").json()
        return payload if isinstance(payload, dict) else {}

    def search_evidence(
        self,
        query: str,
        *,
        workspace_id: str | None = None,
        source: str = "all",
        limit: int = 20,
        cursor: str | None = None,
    ) -> dict[str, Any]:
        params: dict[str, str | int] = {
            "q": query,
            "source": source,
            "limit": limit,
        }
        if workspace_id:
            params["workspaceId"] = workspace_id
        if cursor:
            params["cursor"] = cursor
        payload = self._request("GET", f"/api/search?{httpx.QueryParams(params)}").json()
        return payload if isinstance(payload, dict) else {}

    def upload_file(
        self,
        path: str | Path,
        *,
        detail_level: str = "MEDIUM",
        workspace_id: str | None = None,
        chunk_size: int | None = None,
        multipart_threshold: int = 5 * 1024 * 1024,
    ) -> dict[str, Any]:
        source = Path(path)
        if not source.is_file():
            raise FileNotFoundError(source)
        body: dict[str, Any] = {
            "filename": source.name,
            "sizeBytes": source.stat().st_size,
            "mime": _mime_for(source),
            "detailLevel": detail_level,
        }
        if workspace_id:
            body["workspaceId"] = workspace_id

        if source.stat().st_size > multipart_threshold:
            if chunk_size:
                body["chunkSizeBytes"] = chunk_size
            intent = self._request(
                "POST", "/api/uploads/multipart", json_body=body, headers=self._json_headers
            ).json()
            upload_id = str(intent["uploadId"])
            self._upload_multipart(source, upload_id, intent)
        else:
            intent = self._request(
                "POST", "/api/uploads", json_body=body, headers=self._json_headers
            ).json()
            upload_id = str(intent["uploadId"])
            self._upload_single(source, intent)

        return self._request(
            "POST",
            self._upload_path(upload_id, "/complete"),
            content=b"{}",
            headers=self._json_headers,
        ).json()

    def upload_image_set(
        self,
        paths: list[str | Path],
        *,
        detail_level: str = "MEDIUM",
        workspace_id: str | None = None,
    ) -> dict[str, Any]:
        if not 2 <= len(paths) <= 10:
            raise ValueError("An image set requires between 2 and 10 files")
        sources = [Path(path) for path in paths]
        for source in sources:
            if not source.is_file():
                raise FileNotFoundError(source)
            if source.suffix.lower() not in {".png", ".jpg", ".jpeg", ".webp"}:
                raise ValueError("Image sets accept PNG, JPG, JPEG, or WebP only")
        upload_ids: list[str] = []
        try:
            for source in sources:
                body = {
                    "filename": source.name,
                    "sizeBytes": source.stat().st_size,
                    "mime": _mime_for(source),
                    "detailLevel": detail_level,
                    **({"workspaceId": workspace_id} if workspace_id else {}),
                }
                intent = self._request(
                    "POST", "/api/uploads", json_body=body, headers=self._json_headers
                ).json()
                upload_id = str(intent["uploadId"])
                upload_ids.append(upload_id)
                self._upload_single(source, intent)
            batch_body: dict[str, Any] = {
                "uploadIds": upload_ids,
                "detailLevel": detail_level,
            }
            if workspace_id:
                batch_body["workspaceId"] = workspace_id
            return self._request(
                "POST",
                "/api/uploads/batch/complete",
                json_body=batch_body,
                headers=self._json_headers,
            ).json()
        except BaseException:
            for upload_id in upload_ids:
                try:
                    self.cancel_upload(upload_id)
                except OpenContextApiError:
                    pass
            raise

    def cancel_upload(self, upload_id: str) -> None:
        self._request("DELETE", self._upload_path(upload_id, ""))

    def _upload_single(self, source: Path, intent: dict[str, Any]) -> None:
        target = urljoin(f"{self.base_url}/", str(intent["url"]))
        headers = dict(intent.get("headers") or {})
        if _origin(target) == _origin(self.base_url):
            headers.update(self._headers)
        for attempt in range(self.max_retries + 1):
            try:
                with source.open("rb") as handle:
                    response = self._client.request(
                        str(intent["method"]),
                        target,
                        content=handle,
                        headers=headers,
                        timeout=self.timeout,
                    )
            except (httpx.TransportError, OSError) as exc:
                if attempt >= self.max_retries:
                    raise OpenContextApiError(0, "UPLOAD_FAILED", str(exc)) from exc
                time.sleep(self.retry_base_delay * (2**attempt))
                continue
            if 300 <= response.status_code < 400:
                raise OpenContextApiError(
                    response.status_code,
                    "UNEXPECTED_REDIRECT",
                    "Upload target returned an unexpected redirect",
                )
            if response.status_code == 429 or response.status_code >= 500:
                if attempt < self.max_retries:
                    delay = _retry_after(response)
                    time.sleep(delay if delay is not None else self.retry_base_delay * (2**attempt))
                    continue
            if response.status_code >= 400:
                raise OpenContextApiError(
                    response.status_code,
                    "UPLOAD_FAILED",
                    f"Media upload failed ({response.status_code})",
                )
            return

    def _upload_multipart(
        self,
        source: Path,
        upload_id: str,
        intent: dict[str, Any],
    ) -> None:
        chunk_size = int(intent["chunkSizeBytes"])
        with source.open("rb") as handle:
            for part_number in range(1, int(intent["totalParts"]) + 1):
                chunk = handle.read(chunk_size)
                for attempt in range(self.max_retries + 1):
                    try:
                        signed = self._request(
                            "POST",
                            self._upload_path(upload_id, f"/chunks/{part_number}/sign"),
                        ).json()
                        target_url = signed.get("url")
                        if target_url:
                            self._upload_signed_part(str(target_url), chunk)
                            self._request(
                                "POST",
                                self._upload_path(
                                    upload_id,
                                    f"/chunks/{part_number}/confirm",
                                ),
                            )
                        else:
                            self._request(
                                "PUT",
                                self._upload_path(upload_id, f"/chunks/{part_number}"),
                                content=chunk,
                                headers={
                                    **self._headers,
                                    "Content-Type": "application/octet-stream",
                                },
                            )
                        break
                    except OpenContextApiError:
                        if self._part_completed(upload_id, part_number):
                            break
                        if attempt >= self.max_retries:
                            raise
                        time.sleep(self.retry_base_delay * (2**attempt))

    def _part_completed(self, upload_id: str, part_number: int) -> bool:
        try:
            status = self._request(
                "GET", self._upload_path(upload_id, "/status")
            ).json()
        except OpenContextApiError:
            return False
        parts = status.get("uploadedParts") if isinstance(status, dict) else []
        return isinstance(parts, list) and any(
            isinstance(item, dict) and int(item.get("partNumber") or 0) == part_number
            for item in parts
        )

    def _upload_signed_part(self, url: str, chunk: bytes) -> None:
        for attempt in range(self.max_retries + 1):
            try:
                response = self._client.put(url, content=chunk, timeout=self.timeout)
            except (httpx.TransportError, OSError) as exc:
                if attempt >= self.max_retries:
                    raise OpenContextApiError(0, "UPLOAD_FAILED", str(exc)) from exc
                time.sleep(self.retry_base_delay * (2**attempt))
                continue
            if 300 <= response.status_code < 400:
                raise OpenContextApiError(
                    response.status_code,
                    "UNEXPECTED_REDIRECT",
                    "Signed upload returned an unexpected redirect",
                )
            if response.status_code == 429 or response.status_code >= 500:
                if attempt < self.max_retries:
                    delay = _retry_after(response)
                    time.sleep(delay if delay is not None else self.retry_base_delay * (2**attempt))
                    continue
            if response.status_code >= 400:
                raise OpenContextApiError(
                    response.status_code,
                    "UPLOAD_FAILED",
                    f"Multipart storage upload failed ({response.status_code})",
                )
            return

    def wait_for_job(
        self,
        job_id: str,
        *,
        timeout: float = 30 * 60,
        poll_interval: float | None = None,
    ) -> dict[str, Any]:
        deadline = time.monotonic() + timeout
        try:
            return self._wait_for_events(job_id, deadline)
        except OpenContextApiError as exc:
            if exc.status_code in _FATAL_SSE_STATUSES or exc.code in _FATAL_SSE_CODES:
                raise
        return self._poll_for_job(job_id, deadline, poll_interval)

    def _wait_for_events(self, job_id: str, deadline: float) -> dict[str, Any]:
        event = ""
        data_lines: list[str] = []
        with self._client.stream(
            "GET",
            f"{self.base_url}{self._job_path(job_id, '/events')}",
            headers={**self._headers, "Accept": "text/event-stream"},
            timeout=httpx.Timeout(self.timeout, read=min(30.0, self.timeout)),
        ) as response:
            if 300 <= response.status_code < 400:
                raise _error_from_response(response)
            if response.status_code >= 400:
                response.read()
                raise _error_from_response(response)
            for line in response.iter_lines():
                if time.monotonic() >= deadline:
                    raise TimeoutError(f"Timed out waiting for job {job_id}")
                if line.startswith("event:"):
                    event = line.removeprefix("event:").strip()
                elif line.startswith("data:"):
                    data_lines.append(line.removeprefix("data:").lstrip())
                elif not line:
                    if event == "deleted":
                        raise OpenContextApiError(404, "DELETED", "Job was deleted")
                    if event == "access-revoked":
                        raise OpenContextApiError(403, "ACCESS_REVOKED", "Job access was revoked")
                    if event == "job" and data_lines:
                        job = json.loads("\n".join(data_lines))
                        if isinstance(job, dict) and job.get("status") in _TERMINAL:
                            return job
                    event = ""
                    data_lines = []
        raise TimeoutError(f"SSE stream ended before job {job_id} became terminal")

    def _poll_for_job(
        self,
        job_id: str,
        deadline: float,
        poll_interval: float | None,
    ) -> dict[str, Any]:
        interval = max(0.1, poll_interval if poll_interval is not None else self.poll_interval)
        while time.monotonic() < deadline:
            job = self.get_job(job_id)
            if job.get("status") in _TERMINAL:
                return job
            time.sleep(interval)
        raise TimeoutError(f"Timed out waiting for job {job_id}")

    def export_markdown(self, job_id: str) -> str:
        return self._request(
            "GET", self._job_path(job_id, "/export?format=markdown")
        ).text

    def export_json(self, job_id: str) -> dict[str, Any]:
        return self._request(
            "GET", self._job_path(job_id, "/export?format=json")
        ).json()


def _mime_for(path: Path) -> str:
    return {
        ".mp4": "video/mp4",
        ".mov": "video/quicktime",
        ".webm": "video/webm",
        ".mkv": "video/x-matroska",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".pdf": "application/pdf",
        ".mp3": "audio/mpeg",
        ".m4a": "audio/mp4",
        ".wav": "audio/wav",
        ".ogg": "audio/ogg",
        ".aac": "audio/aac",
        ".flac": "audio/flac",
    }.get(path.suffix.lower(), "application/octet-stream")


def result_summary(job: dict[str, Any]) -> str:
    """Render a stable one-line command result without dumping source metadata."""
    return json.dumps(
        {
            key: job.get(key)
            for key in ("id", "status", "progress", "detailLevel", "error")
            if key in job
        },
        sort_keys=True,
    )
