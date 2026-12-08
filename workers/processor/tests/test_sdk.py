from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest

from oc_worker.sdk import OpenContextApiError, OpenContextClient

API_KEY = "oc_live_" + "a" * 43


def _client(handler, **options) -> OpenContextClient:
    transport = httpx.MockTransport(handler)
    return OpenContextClient(
        "https://app.test",
        API_KEY,
        client=httpx.Client(transport=transport),
        **options,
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


def test_api_key_and_origin_validation_are_strict() -> None:
    with pytest.raises(ValueError, match="oc_live_"):
        OpenContextClient("https://app.test", "oc_live_short")
    with pytest.raises(ValueError, match="credentials"):
        OpenContextClient("https://user:pass@app.test", API_KEY)


def test_job_and_upload_paths_url_encode_ids() -> None:
    paths: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        paths.append(request.url.raw_path.decode())
        return httpx.Response(200, json={"id": "job", "status": "QUEUED"})

    with _client(handler) as client:
        client.get_job("a/b?c")
        client.cancel_upload("u/1?x")

    assert paths == ["/api/jobs/a%2Fb%3Fc", "/api/uploads/u%2F1%3Fx"]


def test_redirects_are_rejected_explicitly() -> None:
    response = lambda _request: httpx.Response(  # noqa: E731 - concise transport fake
        302,
        headers={"Location": "/elsewhere"},
    )
    with _client(response) as client:
        with pytest.raises(OpenContextApiError) as caught:
            client.get_job("job-1")
    assert caught.value.code == "UNEXPECTED_REDIRECT"


def test_transport_errors_are_typed_after_bounded_retries() -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if calls == 1:
            raise httpx.ConnectError("connection reset", request=request)
        return httpx.Response(200, json={"id": "job-1", "status": "QUEUED"})

    with _client(handler, retry_base_delay=0.001) as client:
        assert client.get_job("job-1")["id"] == "job-1"
    assert calls == 2

    def always_fails(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("offline", request=request)

    with _client(always_fails, max_retries=1, retry_base_delay=0.001) as client:
        with pytest.raises(OpenContextApiError) as caught:
            client.get_job("job-1")
    assert caught.value.code == "NETWORK"


def test_wait_for_job_uses_sse_terminal_event() -> None:
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        return httpx.Response(
            200,
            text='event: job\ndata: {"id":"job-1","status":"COMPLETED","progress":100}\n\n',
            headers={"Content-Type": "text/event-stream"},
        )

    with _client(handler) as client:
        result = client.wait_for_job("job-1", timeout=2)

    assert result["status"] == "COMPLETED"
    assert calls == ["/api/jobs/job-1/events"]


def test_wait_for_job_fails_fast_on_deleted_event() -> None:
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        return httpx.Response(
            200,
            text='event: deleted\ndata: {"id":"job-1"}\n\n',
            headers={"Content-Type": "text/event-stream"},
        )

    with _client(handler) as client:
        with pytest.raises(OpenContextApiError) as caught:
            client.wait_for_job("job-1", timeout=2)
    assert caught.value.code == "DELETED"
    assert calls == ["/api/jobs/job-1/events"]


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


def test_upload_image_set_creates_all_intents_before_batch_complete(tmp_path: Path) -> None:
    first = tmp_path / "one.png"
    second = tmp_path / "two.png"
    first.write_bytes(b"one")
    second.write_bytes(b"two")
    intent_count = 0
    batch_body: dict[str, object] | None = None

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal intent_count, batch_body
        if request.url.path == "/api/uploads":
            intent_count += 1
            return httpx.Response(
                201,
                json={
                    "uploadId": f"image-{intent_count}",
                    "method": "PUT",
                    "url": f"https://storage.test/image-{intent_count}",
                    "headers": {},
                    "expiresAt": "2026-11-29T12:00:00Z",
                },
            )
        if request.url.host == "storage.test":
            return httpx.Response(200)
        if request.url.path == "/api/uploads/batch/complete":
            batch_body = json.loads(request.content)
            return httpx.Response(201, json={"id": "image-job", "status": "QUEUED"})
        raise AssertionError(request.url)

    with _client(handler) as client:
        result = client.upload_image_set([first, second])

    assert result["id"] == "image-job"
    assert intent_count == 2
    assert batch_body == {"uploadIds": ["image-1", "image-2"], "detailLevel": "MEDIUM"}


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


def test_cloud_cli_status_list_export_and_delete(monkeypatch, capsys, tmp_path: Path) -> None:
    from oc_worker import cli

    calls: list[tuple[str, object]] = []

    class FakeClient:
        def __init__(self, _base_url: str, _api_key: str) -> None:
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

        def get_job(self, job_id: str):
            calls.append(("status", job_id))
            return {"id": job_id, "status": "COMPLETED"}

        def list_jobs(self, **kwargs):
            calls.append(("list", kwargs))
            return [{"id": "job-1", "status": "QUEUED"}]

        def export_markdown(self, job_id: str):
            calls.append(("export", job_id))
            return "# Brief\n"

        def delete_job(self, job_id: str):
            calls.append(("delete", job_id))

    monkeypatch.setattr(cli, "OpenContextClient", FakeClient)
    common = ["--api-key", API_KEY, "--base-url", "https://api.test"]
    assert cli.main(["cloud", "status", "job-1", *common]) == 0
    assert cli.main(["cloud", "list", "--workspace", "team-1", *common]) == 0
    output = tmp_path / "brief.md"
    assert cli.main(["cloud", "export", "job-1", "--out", str(output), *common]) == 0
    assert cli.main(["cloud", "delete", "job-1", *common]) == 0
    assert output.read_text(encoding="utf-8") == "# Brief\n"
    assert ("delete", "job-1") in calls
    assert ("status", "job-1") in calls
    assert (
        "list",
        {
            "q": None,
            "status": None,
            "workspace_id": "team-1",
            "source_kind": None,
        },
    ) in calls
