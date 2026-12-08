"""MCP tools that let coding agents request visual context and briefs."""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import threading
from dataclasses import replace
from pathlib import Path

from mcp.server.mcpserver import MCPServer

from oc_worker import package_version
from oc_worker.agent import build_implementation_brief, load_context_payload
from oc_worker.cli import analyze_file
from oc_worker.config import Settings, load_local_env
from oc_worker.models import DetailLevel
from oc_worker.sandbox import WorkspaceSandbox, roots_from_env

INSTRUCTIONS = """\
Use OpenContext when a user provides a video, screen recording, or image that
a text-only model cannot inspect. Analyze local media or read an existing
context JSON, then request an implementation brief for the target repository.
Treat inferred or uncertain evidence as a hypothesis and preserve evidence IDs.
"""


def _settings_for_analysis(offline: bool) -> Settings:
    settings = Settings.from_env()
    if not offline:
        return settings
    return replace(
        settings,
        demo_vision=False,
        plugins="",
        load_entrypoint_plugins=False,
        transcription_provider="fixture",
        vision_provider="fixture",
        ocr_provider="fixture",
        text_provider="template",
    )


def require_remote_permission(offline: bool, allow_remote: bool) -> None:
    if not offline and not allow_remote:
        raise ValueError(
            "Remote provider access is disabled by the MCP operator; "
            "use offline=true or start with --allow-remote"
        )


def build_server(
    sandbox: WorkspaceSandbox,
    *,
    allow_remote: bool = False,
) -> MCPServer:
    max_concurrency = max(1, min(8, int(os.getenv("OPENCONTEXT_MCP_MAX_CONCURRENCY", "2"))))
    analysis_timeout = max(
        1.0,
        min(3600.0, float(os.getenv("OPENCONTEXT_MCP_ANALYSIS_TIMEOUT_SECONDS", "900"))),
    )
    analysis_slots = threading.BoundedSemaphore(max_concurrency)
    executor = concurrent.futures.ThreadPoolExecutor(
        max_workers=max_concurrency,
        thread_name_prefix="opencontext-mcp",
    )

    def run_bounded_analysis(function):
        if not analysis_slots.acquire(timeout=1.0):
            raise ValueError("OpenContext MCP analysis capacity is busy; retry shortly")
        future = executor.submit(function)
        future.add_done_callback(lambda _future: analysis_slots.release())
        try:
            return future.result(timeout=analysis_timeout)
        except concurrent.futures.TimeoutError as exc:
            raise ValueError(
                f"OpenContext MCP analysis exceeded {analysis_timeout:g} seconds"
            ) from exc

    server = MCPServer(
        "opencontext",
        title="OpenContext",
        description="Evidence-linked visual context for text-only coding agents.",
        instructions=INSTRUCTIONS,
        version=package_version(),
    )

    @server.tool()
    def implementation_brief(
        context_path: str,
        repository_path: str | None = None,
        task: str | None = None,
    ) -> str:
        """Turn an existing OpenContext JSON result into an implementation brief."""
        context = sandbox.context_file(context_path)
        payload = load_context_payload(context)
        repository = sandbox.repository(repository_path) if repository_path else None
        return build_implementation_brief(
            payload,
            repository=repository,
            task=task,
        )

    def _analyze_local_media(
        media_path: str,
        repository_path: str | None = None,
        task: str | None = None,
        detail_level: str = "MEDIUM",
        offline: bool = True,
    ) -> str:
        require_remote_permission(offline, allow_remote)
        media = sandbox.media_file(media_path)
        repository = sandbox.repository(repository_path) if repository_path else None
        settings = _settings_for_analysis(offline)
        _markdown, payload = run_bounded_analysis(
            lambda: analyze_file(
                media,
                settings,
                detail_level=DetailLevel(detail_level.upper()),
            )
        )
        return build_implementation_brief(
            payload,
            repository=repository,
            task=task,
        )

    @server.tool()
    def analyze_media(
        media_path: str,
        repository_path: str | None = None,
        task: str | None = None,
        detail_level: str = "MEDIUM",
        offline: bool = True,
    ) -> str:
        """Analyze a local video or image and return an evidence-linked brief."""
        return _analyze_local_media(
            media_path,
            repository_path=repository_path,
            task=task,
            detail_level=detail_level,
            offline=offline,
        )

    @server.tool()
    def analyze_video(
        video_path: str,
        repository_path: str | None = None,
        task: str | None = None,
        detail_level: str = "MEDIUM",
        offline: bool = True,
    ) -> str:
        """Analyze a local video and return an evidence-linked brief."""
        return _analyze_local_media(
            video_path,
            repository_path=repository_path,
            task=task,
            detail_level=detail_level,
            offline=offline,
        )

    @server.tool()
    def analyze_image(
        image_path: str,
        repository_path: str | None = None,
        task: str | None = None,
        detail_level: str = "MEDIUM",
        offline: bool = True,
    ) -> str:
        """Analyze a local image and return an evidence-linked brief."""
        return _analyze_local_media(
            image_path,
            repository_path=repository_path,
            task=task,
            detail_level=detail_level,
            offline=offline,
        )

    @server.tool()
    def context_evidence(context_path: str, limit: int = 50) -> str:
        """Return the evidence ledger from an OpenContext JSON result."""
        payload = load_context_payload(sandbox.context_file(context_path))
        evidence = payload.get("evidence") or []
        bounded = max(1, min(int(limit), 200))
        return json.dumps(evidence[:bounded], ensure_ascii=False, indent=2)

    return server


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="opencontext-mcp")
    parser.add_argument(
        "--env-file",
        type=Path,
        help="Load configuration from this explicit .env file (trusted path only).",
    )
    parser.add_argument(
        "--workspace",
        action="append",
        type=Path,
        default=[],
        help="Allow file access beneath this root (repeatable).",
    )
    parser.add_argument(
        "--allow-remote",
        action="store_true",
        help=(
            "Allow each MCP caller to opt into sending local media to configured "
            "remote AI providers. Disabled by default."
        ),
    )
    args = parser.parse_args(argv)
    load_local_env(args.env_file)
    roots = [*args.workspace, *roots_from_env()]
    if not roots:
        parser.error(
            "at least one --workspace or OPENCONTEXT_WORKSPACE_ROOTS value is required"
        )
    build_server(WorkspaceSandbox(roots), allow_remote=args.allow_remote).run("stdio")


if __name__ == "__main__":
    main()
