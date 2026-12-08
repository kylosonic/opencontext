from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest

from oc_worker.sdk import OpenContextApiError, OpenContextClient

API_KEY = "oc_live_" + "a" * 43


def _client(handler) -> OpenContextClient:
    transport = httpx.MockTransport(handler)
    return OpenContextClient(
        "https://app.test",
        API_KEY,
        client=httpx.Client(transport=transport),
    )


def test_import_url_sends_bearer_and_scope_payload() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/imports/url"
        assert request.headers["authorization"] == f"Bearer {API_KEY}"
        assert json.loads(request.content) == {
            "url": "https://media.test/demo.mp4",
            "detailLevel": "HIGH",
        }
        return httpx.Response(201, json={"id": "job-1"})

    with _client(handler) as client:
        assert client.import_url("https://media.test/demo.mp4", detail_level="HIGH") == "job-1"


def test_api_errors_are_typed() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            403, json={"error": {"code": "FORBIDDEN", "message": "No access"}}
        )

    with _client(handler) as client:
        with pytest.raises(OpenContextApiError) as caught:
            client.get_job("job-1")
    assert caught.value.status_code == 403
    assert caught.value.code == "FORBIDDEN"
    assert str(caught.value) == "No access"


def test_small_upload_omits_key_for_presigned_storage(tmp_path: Path) -> None:
    media = tmp_path / "demo.mp4"
    media.write_bytes(b"video")
    calls: list[tuple[str, str, str | None]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(
            (str(request.url), request.method, request.headers.get("authorization"))
        )
        if request.url.path == "/api/uploads":
            return httpx.Response(
                201,
                json={
                    "uploadId": "upload-1",
                    "method": "PUT",
                    "url": "https://storage.test/signed",
                    "headers": {"Content-Type": "video/mp4"},
                    "expiresAt": "2026-11-29T12:00:00Z",
                },
            )
        if str(request.url) == "https://storage.test/signed":
            return httpx.Response(200)
        return httpx.Response(201, json={"id": "job-1", "status": "QUEUED"})

    with _client(handler) as client:
        result = client.upload_file(media)

    assert result["id"] == "job-1"
    assert calls[1] == ("https://storage.test/signed", "PUT", None)
    assert calls[2][2] == f"Bearer {API_KEY}"


def test_large_upload_sends_numbered_chunks(tmp_path: Path) -> None:
    media = tmp_path / "large.mp4"
    media.write_bytes(b"abcd")
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(f"{request.method} {request.url.path}")
        if request.url.path == "/api/uploads/multipart":
            return httpx.Response(
                201,
                json={
                    "uploadId": "upload-2",
                    "chunkSizeBytes": 2,
                    "totalParts": 2,
                    "expiresAt": "2026-11-29T12:00:00Z",
                },
            )
        if "/chunks/" in request.url.path:
            return httpx.Response(200, json={"partNumber": 1})
        return httpx.Response(201, json={"id": "job-2", "status": "QUEUED"})

    with _client(handler) as client:
        result = client.upload_file(media, multipart_threshold=1, chunk_size=2)

    assert result["id"] == "job-2"
    assert calls == [
        "POST /api/uploads/multipart",
        "POST /api/uploads/upload-2/chunks/1/sign",
        "PUT /api/uploads/upload-2/chunks/1",
        "POST /api/uploads/upload-2/chunks/2/sign",
        "PUT /api/uploads/upload-2/chunks/2",
        "POST /api/uploads/upload-2/complete",
    ]


def test_large_upload_uses_direct_signed_part_and_confirm(tmp_path: Path) -> None:
    media = tmp_path / "direct.mp4"
    media.write_bytes(b"abcde")
    calls: list[tuple[str, str, str | None]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(
            (str(request.url), request.method, request.headers.get("authorization"))
        )
        if request.url.path == "/api/uploads/multipart":
            return httpx.Response(
                201,
                json={
                    "uploadId": "upload-s3",
                    "chunkSizeBytes": 5,
                    "totalParts": 1,
                    "expiresAt": "2026-11-29T12:00:00Z",
                },
            )
        if request.url.path.endswith("/chunks/1/sign"):
            return httpx.Response(
                200, json={"url": "https://storage.test/part-1", "expiresInSec": 900}
            )
        if str(request.url) == "https://storage.test/part-1":
            return httpx.Response(200)
        if request.url.path.endswith("/chunks/1/confirm"):
            return httpx.Response(
                200, json={"partNumber": 1, "etag": '"etag"', "sizeBytes": 5}
            )
        return httpx.Response(201, json={"id": "job-s3", "status": "QUEUED"})

    with _client(handler) as client:
        result = client.upload_file(media, multipart_threshold=1, chunk_size=5)

    assert result["id"] == "job-s3"
    assert calls[2] == ("https://storage.test/part-1", "PUT", None)
    assert calls[3] == (
        "https://app.test/api/uploads/upload-s3/chunks/1/confirm",
        "POST",
        f"Bearer {API_KEY}",
    )


def test_cloud_cli_submits_url_and_waits_without_printing_key(monkeypatch, capsys) -> None:
    from oc_worker import cli

    calls: list[tuple[str, ...]] = []

    class FakeClient:
        def __init__(self, base_url: str, api_key: str) -> None:
            calls.append(("init", base_url, api_key))

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

        def import_url(self, url: str, **kwargs):
            calls.append(("import", url, kwargs["detail_level"]))
            return "job-1"

        def get_job(self, job_id: str):
            calls.append(("get", job_id))
            return {"id": job_id, "status": "QUEUED"}

        def wait_for_job(self, job_id: str):
            calls.append(("wait", job_id))
            return {"id": job_id, "status": "COMPLETED", "progress": 100}

    monkeypatch.setattr(cli, "OpenContextClient", FakeClient)
    code = cli.main(
        [
            "cloud",
            "submit",
            "https://media.test/demo.mp4",
            "--api-key",
            API_KEY,
            "--base-url",
            "https://api.test",
            "--wait",
        ]
    )

    assert code == 0
    assert calls == [
        ("init", "https://api.test", API_KEY),
        ("import", "https://media.test/demo.mp4", "MEDIUM"),
        ("wait", "job-1"),
    ]
    output = capsys.readouterr()
    assert API_KEY not in output.out
    assert json.loads(output.out)["status"] == "COMPLETED"
