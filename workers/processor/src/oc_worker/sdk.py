"""Thin Python SDK for the OpenContext developer API."""

from __future__ import annotations

import json
import time
from collections.abc import Mapping
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlsplit

import httpx


class OpenContextApiError(RuntimeError):
    """Typed non-2xx response from the OpenContext API."""

    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code


class OpenContextClient:
    """API-key client for imports, uploads, jobs, waits, and exports."""

    def __init__(
        self,
        base_url: str,
        api_key: str,
        *,
        timeout: float = 60.0,
        poll_interval: float = 2.0,
        client: httpx.Client | None = None,
    ) -> None:
        normalized = base_url.rstrip("/")
        if not normalized.startswith(("http://", "https://")):
            raise ValueError("base_url must be an HTTP(S) URL")
        if not api_key.startswith("oc_live_") or len(api_key) < 40:
            raise ValueError("api_key must use the oc_live_ format")
        self.base_url = normalized
        self.api_key = api_key
        self.poll_interval = max(0.1, poll_interval)
        self._client = client or httpx.Client(timeout=timeout)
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

    def _request(
        self,
        method: str,
        path: str,
        *,
        json_body: Any = None,
        content: bytes | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> httpx.Response:
        response = self._client.request(
            method,
            f"{self.base_url}{path}",
            json=json_body,
            content=content,
            headers=headers or self._headers,
        )
        if response.status_code < 400:
            return response
        try:
            payload = response.json()
            error = payload.get("error", {}) if isinstance(payload, dict) else {}
            code = str(error.get("code") or "HTTP_ERROR")
            message = str(error.get("message") or f"HTTP {response.status_code}")
        except ValueError:
            code = "HTTP_ERROR"
            message = f"HTTP {response.status_code}"
        raise OpenContextApiError(response.status_code, code, message)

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
        response = self._request("GET", f"/api/jobs/{job_id}")
        return response.json()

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
        size = source.stat().st_size
        body: dict[str, Any] = {
            "filename": source.name,
            "sizeBytes": size,
            "mime": _mime_for(source),
            "detailLevel": detail_level,
        }
        if workspace_id:
            body["workspaceId"] = workspace_id

        if size > multipart_threshold:
            if chunk_size:
                body["chunkSizeBytes"] = chunk_size
            intent_response = self._request(
                "POST", "/api/uploads/multipart", json_body=body, headers=self._json_headers
            )
            intent = intent_response.json()
            upload_id = str(intent["uploadId"])
            resolved_chunk_size = int(intent["chunkSizeBytes"])
            with source.open("rb") as handle:
                for part_number in range(1, int(intent["totalParts"]) + 1):
                    chunk = handle.read(resolved_chunk_size)
                    signed = self._request(
                        "POST",
                        f"/api/uploads/{upload_id}/chunks/{part_number}/sign",
                    ).json()
                    target_url = signed.get("url")
                    if target_url:
                        upload = self._client.put(str(target_url), content=chunk)
                        if upload.status_code >= 400:
                            raise OpenContextApiError(
                                upload.status_code,
                                "UPLOAD_FAILED",
                                f"Multipart storage upload failed ({upload.status_code})",
                            )
                        self._request(
                            "POST",
                            f"/api/uploads/{upload_id}/chunks/{part_number}/confirm",
                        )
                    else:
                        self._request(
                            "PUT",
                            f"/api/uploads/{upload_id}/chunks/{part_number}",
                            content=chunk,
                            headers={
                                **self._headers,
                                "Content-Type": "application/octet-stream",
                            },
                        )
        else:
            intent_response = self._request(
                "POST", "/api/uploads", json_body=body, headers=self._json_headers
            )
            intent = intent_response.json()
            upload_id = str(intent["uploadId"])
            target = urljoin(f"{self.base_url}/", str(intent["url"]))
            target_parts = urlsplit(target)
            base_parts = urlsplit(self.base_url)
            same_origin = (
                target_parts.scheme,
                target_parts.hostname,
                target_parts.port,
            ) == (base_parts.scheme, base_parts.hostname, base_parts.port)
            headers = dict(intent.get("headers") or {})
            if same_origin:
                headers.update(self._headers)
            with source.open("rb") as handle:
                upload_response = self._client.request(
                    str(intent["method"]),
                    target,
                    content=handle.read(),
                    headers=headers,
                )
            if upload_response.status_code >= 400:
                raise OpenContextApiError(
                    upload_response.status_code,
                    "UPLOAD_FAILED",
                    f"Media upload failed ({upload_response.status_code})",
                )

        completed = self._request(
            "POST",
            f"/api/uploads/{upload_id}/complete",
            content=b"{}",
            headers=self._json_headers,
        )
        return completed.json()

    def wait_for_job(
        self,
        job_id: str,
        *,
        timeout: float = 30 * 60,
        poll_interval: float | None = None,
    ) -> dict[str, Any]:
        deadline = time.monotonic() + timeout
        interval = poll_interval if poll_interval is not None else self.poll_interval
        while time.monotonic() < deadline:
            job = self.get_job(job_id)
            if job.get("status") in {"COMPLETED", "PARTIAL", "FAILED"}:
                return job
            time.sleep(max(0.1, interval))
        raise TimeoutError(f"Timed out waiting for job {job_id}")

    def export_markdown(self, job_id: str) -> str:
        response = self._request("GET", f"/api/jobs/{job_id}/export?format=markdown")
        return response.text

    def export_json(self, job_id: str) -> dict[str, Any]:
        response = self._request("GET", f"/api/jobs/{job_id}/export?format=json")
        return response.json()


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
