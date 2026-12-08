"""Standalone OpenContext CLI.

The command runs the same media extraction, provider, aggregation, and
context-export code used by the worker, without requiring the web API or a
database. It is intended for local analysis and CI fixtures.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import math
import os
import re
import sys
import tempfile
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

import httpx

from oc_worker import aggregation, context, package_version
from oc_worker.agent import build_implementation_brief, load_context_payload
from oc_worker.config import Settings, load_local_env
from oc_worker.doctor import (
    _provider_checks as _doctor_provider_checks,
)
from oc_worker.doctor import (
    run_doctor as _run_doctor_impl,
)
from oc_worker.errors import PermanentFailure, TransientFailure
from oc_worker.evaluation import evaluate_context
from oc_worker.ffmpeg import extract_audio, extract_frames, extract_image_frame, probe
from oc_worker.frame_dedup import deduplicate_similar_frames
from oc_worker.models import (
    DetailLevel,
    OCRObservation,
    VisualObservation,
    enforce_analysis_limits,
)
from oc_worker.pdf import extract_pdf_pages
from oc_worker.pipeline import (
    MAX_DURATION_SECONDS,
    NOT_A_VIDEO_MESSAGE,
    NOT_AN_AUDIO_MESSAGE,
    NOT_AN_IMAGE_MESSAGE,
    TOO_LONG_MESSAGE,
)
from oc_worker.plugins import (
    apply_context_plugins,
    apply_frame_plugins,
    describe_entry_points,
    describe_plugins,
    load_plugins,
    parse_plugin_specs,
)
from oc_worker.providers import build_ocr, build_text, build_transcription, build_vision
from oc_worker.providers.http_status import provider_session
from oc_worker.replay import replay_context, validate_context
from oc_worker.sdk import OpenContextApiError, OpenContextClient, result_summary

log = logging.getLogger("oc_worker.cli")


@dataclass
class AnalysisRuntime:
    """Providers and plugins reused across one CLI batch."""

    transcription: Any
    vision: Any
    ocr: Any
    text: Any
    plugins: list[Any] = field(default_factory=list)

    def close(self) -> None:
        seen: set[int] = set()
        for provider in (self.transcription, self.vision, self.ocr, self.text):
            client = getattr(provider, "_client", None)
            if client is None or id(client) in seen:
                continue
            seen.add(id(client))
            close = getattr(client, "close", None)
            if callable(close):
                close()


def build_analysis_runtime(settings: Settings, *, needs_vision: bool) -> AnalysisRuntime:
    return AnalysisRuntime(
        transcription=build_transcription(settings),
        vision=build_vision(settings) if needs_vision else None,
        ocr=build_ocr(settings),
        text=build_text(settings),
        plugins=load_plugins(
            parse_plugin_specs(settings.plugins),
            include_entry_points=settings.load_entrypoint_plugins,
        ),
    )

SUPPORTED_VIDEO_EXTENSIONS = {".mp4", ".mov", ".webm", ".mkv"}
SUPPORTED_IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}
SUPPORTED_PDF_EXTENSIONS = {".pdf"}
SUPPORTED_AUDIO_EXTENSIONS = {".mp3", ".m4a", ".wav", ".ogg", ".aac", ".flac"}
SUPPORTED_EXTENSIONS = (
    SUPPORTED_VIDEO_EXTENSIONS
    | SUPPORTED_IMAGE_EXTENSIONS
    | SUPPORTED_PDF_EXTENSIONS
    | SUPPORTED_AUDIO_EXTENSIONS
)


def _expand_inputs(inputs: list[Path]) -> list[Path]:
    """Expand directories into a stable list of supported media files."""
    videos: list[Path] = []
    for item in inputs:
        if item.is_dir():
            videos.extend(
                candidate
                for candidate in sorted(item.rglob("*"))
                if candidate.is_file()
                and candidate.suffix.lower() in SUPPORTED_EXTENSIONS
            )
        else:
            # Preserve missing paths so each one becomes a reported failure.
            videos.append(item)
    return videos


def _output_base(output_dir: Path, source: Path, used: set[str]) -> Path:
    """Return a stable, collision-safe stem for one input's outputs."""
    stem = re.sub(r"[^A-Za-z0-9._-]+", "-", source.stem).strip("-._") or "video"
    candidate = stem
    counter = 2
    while candidate.casefold() in used:
        candidate = f"{stem}-{counter}"
        counter += 1
    used.add(candidate.casefold())
    return output_dir / candidate


def _provider_checks(
    settings: Settings,
    *,
    offline: bool,
    check_network: bool,
) -> list[dict[str, str]]:
    return _doctor_provider_checks(
        settings,
        offline=offline,
        check_network=check_network,
        http_get=httpx.get,
    )


def run_doctor(
    settings: Settings,
    *,
    offline: bool = False,
    check_network: bool = False,
    json_output: bool = False,
) -> int:
    """Print dependency readiness without exposing credentials."""
    return _run_doctor_impl(
        settings,
        offline=offline,
        check_network=check_network,
        json_output=json_output,
        http_get=httpx.get,
    )


def _analyze_file_impl(
    source: Path,
    settings: Settings,
    *,
    detail_level: DetailLevel = DetailLevel.MEDIUM,
    runtime: AnalysisRuntime,
) -> tuple[str, dict[str, Any]]:
    """Analyze one local video, image set, or PDF and return Markdown/JSON."""
    if not source.is_file():
        raise PermanentFailure(f"Media not found: {source}")

    source_kind = (
        "image"
        if source.suffix.lower() in SUPPORTED_IMAGE_EXTENSIONS
        else "pdf"
        if source.suffix.lower() in SUPPORTED_PDF_EXTENSIONS
        else "audio"
        if source.suffix.lower() in SUPPORTED_AUDIO_EXTENSIONS
        else "video"
    )
    probed: dict[str, Any] = {}
    duration = 0.0
    if source_kind == "video":
        probed = probe(str(source), settings.ffmpeg_path or None)
        if not probed.get("video_present"):
            raise PermanentFailure(NOT_A_VIDEO_MESSAGE)
        duration_value = probed.get("duration")
        duration = float(duration_value) if duration_value is not None else math.nan
        if (
            not math.isfinite(duration)
            or duration <= 0
            or duration > MAX_DURATION_SECONDS
        ):
            raise PermanentFailure(TOO_LONG_MESSAGE)
    elif source_kind == "audio":
        probed = probe(str(source), settings.ffmpeg_path or None)
        if not probed.get("audio_present"):
            raise PermanentFailure(NOT_AN_AUDIO_MESSAGE)
        duration_value = probed.get("duration")
        duration = float(duration_value) if duration_value is not None else math.nan
        if (
            not math.isfinite(duration)
            or duration <= 0
            or duration > MAX_DURATION_SECONDS
        ):
            raise PermanentFailure("Audio is longer than the 30-minute limit")
    elif source_kind == "image":
        probed = probe(str(source), settings.ffmpeg_path or None)
        if not probed.get("video_present"):
            raise PermanentFailure(NOT_AN_IMAGE_MESSAGE)
        width = int(probed.get("width") or 0)
        height = int(probed.get("height") or 0)
        if width <= 0 or height <= 0:
            raise PermanentFailure(NOT_AN_IMAGE_MESSAGE)
        if width * height > 40_000_000:
            raise PermanentFailure(
                "Image dimensions are too large — the limit is 40 megapixels"
            )
    else:
        probed = {"video_present": True, "audio_present": False}

    needs_vision = source_kind != "audio"
    transcription = runtime.transcription
    vision = runtime.vision
    ocr_provider = runtime.ocr
    text = runtime.text
    if needs_vision and vision is None:
        raise PermanentFailure(
            f"No vision provider configured (VISION_PROVIDER={settings.vision_provider})"
        )

    with tempfile.TemporaryDirectory(
        prefix="opencontext-cli-", ignore_cleanup_errors=True
    ) as tmp:
        workdir = Path(tmp)
        session_id = "opencontext-" + hashlib.sha256(
            str(source.resolve()).encode("utf-8")
        ).hexdigest()[:16]
        audio_path = workdir / "audio.wav"
        segments = []
        if source_kind in ("video", "audio") and probed.get("audio_present"):
            if not extract_audio(
                str(source), str(audio_path), settings.ffmpeg_path or None
            ):
                probed["audio_present"] = False
                audio_path = None
            elif transcription is None:
                raise PermanentFailure(
                    "Audio is present but no transcription provider is configured "
                    f"(TRANSCRIPTION_PROVIDER={settings.transcription_provider})"
                )
            if audio_path is not None:
                with provider_session(session_id):
                    segments = transcription.transcribe(str(audio_path))

        if source_kind == "image":
            frames = [
                {
                    **extract_image_frame(
                        str(source),
                        workdir / "frames" / "frame_000001.jpg",
                        ffmpeg_path=settings.ffmpeg_path or None,
                    ),
                    "sourceKind": "image",
                    "sourceIndex": 0,
                    "sourceName": source.name,
                    "frameId": "image-01",
                }
            ]
        elif source_kind == "pdf":
            frames = [
                {
                    "timestamp": 0.0,
                    "path": page["path"],
                    "sourceKind": "pdf",
                    "sourceIndex": int(page["pageNumber"]) - 1,
                    "sourceName": f"PDF page {page['pageNumber']}",
                    "frameId": f"pdf-page-{int(page['pageNumber']):02d}",
                    "embeddedText": page.get("text") or "",
                }
                for page in extract_pdf_pages(source, workdir / "pages")
            ]
        elif source_kind == "video":
            candidate_limit = aggregation.candidate_frame_ceiling(
                settings.vision_max_frames
            )
            frame_fps = aggregation.target_frame_fps(
                duration, detail_level, candidate_limit
            )
            sampling_kwargs = (
                {
                    "sampling_mode": "hybrid",
                    "scene_threshold": settings.scene_change_threshold,
                }
                if settings.frame_sampling_mode == "hybrid"
                else {}
            )
            frames = extract_frames(
                str(source),
                workdir / "frames",
                fps=frame_fps,
                max_frames=candidate_limit,
                ffmpeg_path=settings.ffmpeg_path or None,
                **sampling_kwargs,
            )
            for frame in frames:
                frame.update(
                    {
                        "sourceKind": "video",
                        "sourceName": source.name,
                        "frameId": None,
                        # extract_frames already enforced the detail cap at a
                        # fractional fps; timestamp stride would drop most.
                        "boundedSampling": True,
                    }
                )
        else:
            frames = []
        selected_frames = list(frames)
        active_plugins = runtime.plugins
        if active_plugins:
            selected_frames = apply_frame_plugins(
                active_plugins,
                selected_frames,
                {
                    "sourceKind": source_kind,
                    "durationSec": float(duration),
                    "sourceName": source.name,
                },
                workdir,
            )
        frames_before_dedup = len(selected_frames)
        if source_kind == "video" and settings.frame_sampling_mode == "hybrid":
            dedup = deduplicate_similar_frames(
                selected_frames,
                max_hash_distance=settings.frame_dedup_hash_distance,
                max_rms=settings.frame_dedup_pixel_rms,
                max_tile_rms=settings.frame_dedup_tile_rms,
            )
            selected_frames = dedup.frames
            if dedup.fingerprint_errors:
                log.warning(
                    "stage=ANALYZING frame_dedup_fingerprint_errors=%d",
                    dedup.fingerprint_errors,
                )
        selected_frames = aggregation.limit_frames(
            selected_frames, settings.vision_max_frames
        )
        frames_saved = frames_before_dedup - len(selected_frames)
        log.info(
            "stage=ANALYZING frames_selected=%d frames_deduplicated=%d "
            "vision_calls_saved=%d frames_scheduled=%d",
            frames_before_dedup,
            frames_saved,
            frames_saved,
            len(selected_frames),
        )
        observations = []
        ocr = []
        for frame in selected_frames:
            timestamp = max(
                0.0,
                min(
                    float(frame["timestamp"]),
                    float(duration) if duration > 0 else math.inf,
                ),
            )
            if (
                frame.get("sourceKind") == "video"
                and not frame.get("boundedSampling")
                and not aggregation.frame_selected(timestamp, detail_level)
            ):
                continue
            with provider_session(session_id):
                raw = vision.analyze(
                    Path(frame["path"]).read_bytes(),
                    {
                        "timestampSec": timestamp,
                        "detailLevel": detail_level.value,
                        "sourceName": frame.get("sourceName") or source.name,
                        "durationSec": duration,
                        "sourceKind": source_kind,
                        "sessionId": session_id,
                    },
                )
            aggregation.mark_interaction_certainty(raw)
            raw["timestampSec"] = timestamp
            raw["frameId"] = frame.get("frameId")
            if frame.get("sourceKind") in ("image", "pdf"):
                raw["sourceIndex"] = frame.get("sourceIndex")
            raw["provider"] = vision.name
            observation = VisualObservation.model_validate(raw)
            observations.append(observation)
            for line in str(frame.get("embeddedText") or "").splitlines():
                if line.strip():
                    ocr.append(
                        OCRObservation(
                            timestampSec=timestamp,
                            frameId=frame.get("frameId"),
                            sourceIndex=frame.get("sourceIndex"),
                            text=line.strip(),
                            provider="pdf_text",
                        )
                    )
            if settings.ocr_provider.strip().lower() == "off":
                pass
            elif ocr_provider is None:
                for text_item in observation.visibleText:
                    if text_item.strip():
                        ocr.append(
                            OCRObservation(
                                timestampSec=timestamp,
                                frameId=frame.get("frameId"),
                                sourceIndex=frame.get("sourceIndex"),
                                text=text_item.strip(),
                                provider=vision.name,
                            )
                        )
            else:
                recognized = ocr_provider.extract(
                    Path(frame["path"]).read_bytes(),
                    {
                        "timestampSec": timestamp,
                        "sourceName": frame.get("sourceName") or source.name,
                        "sourceKind": source_kind,
                    },
                )
                for item in recognized:
                    text_value = str(item.get("text") or "").strip()
                    if not text_value:
                        continue
                    ocr.append(
                        OCRObservation(
                            timestampSec=timestamp,
                            frameId=frame.get("frameId"),
                            sourceIndex=frame.get("sourceIndex"),
                            text=text_value,
                            confidence=item.get("confidence"),
                            provider=ocr_provider.name,
                        )
                    )

        observations, ocr = enforce_analysis_limits(observations, ocr)
        timeline = aggregation.build_timeline(observations, float(duration))
        markdown, payload = context.build_context(
            source_name=source.name,
            duration_sec=float(duration),
            detail_level=detail_level,
            segments=segments,
            observations=observations,
            ocr=ocr,
            timeline=timeline,
            audio_present=bool(probed.get("audio_present")),
            source_kind=source_kind,
            session_id=session_id,
            source_assets=[
                {
                    "name": frame.get("sourceName") or source.name,
                    "kind": source_kind,
                    "order": index,
                }
                for index, frame in enumerate(frames)
            ],
            text_provider=text,
            compression_mode=settings.context_compression_mode,
            max_context_tokens=settings.context_max_tokens,
        )
        if active_plugins:
            payload, markdown = apply_context_plugins(active_plugins, payload, markdown)
            report = validate_context(payload)
            if not report["ok"]:
                first = (report.get("errors") or [{}])[0]
                raise PermanentFailure(
                    "Context plugin produced invalid output: "
                    f"{first.get('path', 'payload')}: {first.get('message', 'invalid schema')}"
                )
        return markdown, payload


def analyze_file(
    source: Path,
    settings: Settings,
    *,
    detail_level: DetailLevel = DetailLevel.MEDIUM,
    runtime: AnalysisRuntime | None = None,
) -> tuple[str, dict[str, Any]]:
    """Analyze one file, reusing an optional batch runtime and closing owned clients."""
    owned = runtime is None
    if runtime is None:
        runtime = build_analysis_runtime(
            settings,
            needs_vision=source.suffix.lower() not in SUPPORTED_AUDIO_EXTENSIONS,
        )
    try:
        return _analyze_file_impl(
            source,
            settings,
            detail_level=detail_level,
            runtime=runtime,
        )
    finally:
        if owned:
            runtime.close()


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="opencontext",
        description="Turn a video or image into evidence-linked developer context.",
    )
    parser.add_argument(
        "--version",
        action="version",
        version=f"%(prog)s {package_version()}",
    )
    parser.add_argument(
        "--env-file",
        type=Path,
        help="Load configuration from this explicit .env file (trusted path only).",
    )
    commands = parser.add_subparsers(dest="command", required=True)
    analyze = commands.add_parser(
        "analyze",
        help="Analyze videos, images, multiple files, or a directory",
    )
    analyze.add_argument("files", nargs="+", type=Path)
    analyze.add_argument("--out", type=Path, help="Write Markdown to this path")
    analyze.add_argument("--json", type=Path, dest="json_out", help="Write JSON to this path")
    analyze.add_argument(
        "--output-dir",
        type=Path,
        help="Write one Markdown/JSON pair per input to this directory",
    )
    analyze.add_argument(
        "--quiet",
        action="store_true",
        help="Suppress the per-item JSON batch summary.",
    )
    analyze.add_argument(
        "--detail-level",
        choices=[level.value for level in DetailLevel],
        default=DetailLevel.MEDIUM.value,
    )
    analyze.add_argument("--transcription-provider")
    analyze.add_argument("--transcription-model")
    analyze.add_argument("--vision-provider")
    analyze.add_argument("--vision-model")
    analyze.add_argument("--ocr-provider")
    analyze.add_argument("--ocr-language")
    analyze.add_argument("--tesseract-path")
    analyze.add_argument("--text-provider")
    analyze.add_argument("--ffmpeg-path")
    analyze.add_argument(
        "--sampling-mode",
        choices=["fixed", "hybrid"],
        help="Frame sampling mode: fixed cadence or adaptive hybrid scene selection.",
    )
    analyze.add_argument(
        "--scene-threshold",
        type=float,
        help="Scene change threshold for hybrid sampling (0.05–0.95).",
    )
    analyze.add_argument(
        "--compress",
        choices=["none", "compact", "aggressive"],
        help="Context compression mode (dedup/merge redundant frames and segments).",
    )
    analyze.add_argument(
        "--max-context-tokens",
        type=int,
        help="Optional estimated token budget ceiling for compressed context.",
    )
    analyze.add_argument(
        "--plugin",
        action="append",
        dest="plugins",
        default=[],
        help="Worker plugin spec (`module.path:attribute`), repeatable.",
    )
    analyze.add_argument(
        "--device",
        choices=["auto", "cpu", "cuda"],
        help="Compute accelerator preference for local speech transcription.",
    )
    analyze.add_argument(
        "--offline",
        action="store_true",
        help="Use deterministic fixture transcription and vision output.",
    )
    brief = commands.add_parser(
        "brief",
        help="Turn a context JSON result into a repository-aware agent brief",
    )
    brief.add_argument("context", type=Path)
    brief.add_argument(
        "--repo",
        type=Path,
        help="Target repository to inspect for language and technology signals",
    )
    brief.add_argument("--task", help="Requested implementation task")
    brief.add_argument("--out", type=Path, help="Write the brief to this path")
    replay = commands.add_parser(
        "replay",
        help="Validate captured context and regenerate its brief without source media",
    )
    replay.add_argument("context", type=Path)
    replay.add_argument(
        "--repo",
        type=Path,
        help="Target repository to inspect for language and technology signals",
    )
    replay.add_argument("--task", help="Requested implementation task")
    replay.add_argument("--out", type=Path, help="Write the replayed brief to this path")
    replay.add_argument(
        "--report",
        type=Path,
        help="Write a machine-readable replay validation report",
    )
    evaluate = commands.add_parser(
        "evaluate",
        help="Score a context JSON against a ground-truth evaluation item",
    )
    evaluate.add_argument("prediction", type=Path)
    evaluate.add_argument("--truth", type=Path, required=True)
    evaluate.add_argument("--model-name", required=True)
    evaluate.add_argument("--model-version", required=True)
    evaluate.add_argument(
        "--measurement-kind",
        choices=["fixture-baseline", "smoke", "measured"],
        required=True,
    )
    evaluate.add_argument("--out", type=Path)
    doctor = commands.add_parser(
        "doctor",
        help="Check FFmpeg and configured provider readiness",
    )
    doctor_network = doctor.add_mutually_exclusive_group()
    doctor_network.add_argument(
        "--offline",
        action="store_true",
        help="Skip all network checks.",
    )
    doctor_network.add_argument(
        "--check-network",
        action="store_true",
        help="Make bounded requests to configured local/remote endpoints.",
    )
    doctor.add_argument(
        "--json",
        action="store_true",
        dest="json_output",
        help="Emit one machine-readable JSON readiness document.",
    )
    plugins_cmd = commands.add_parser(
        "plugins",
        help="Inspect registered OpenContext worker plugins",
    )
    plugins_sub = plugins_cmd.add_subparsers(dest="plugins_action", required=True)
    plugins_list = plugins_sub.add_parser("list", help="List loaded worker plugins")
    plugins_list.add_argument(
        "--plugin",
        action="append",
        dest="plugins",
        default=[],
        help="Additional plugin spec (`module.path:attribute`) to inspect.",
    )
    plugins_list.add_argument(
        "--json",
        action="store_true",
        dest="json_output",
        help="Emit plugin inventory as JSON.",
    )
    cloud = commands.add_parser(
        "cloud",
        help="Submit a local file or public URL to the hosted OpenContext API",
    )
    cloud_sub = cloud.add_subparsers(dest="cloud_action", required=True)
    submit = cloud_sub.add_parser(
        "submit",
        help="Upload/import media with an API key and print the resulting job",
    )
    submit.add_argument("source", help="Local media path or public HTTP(S) URL")
    submit.add_argument(
        "--api-key",
        help="API key (defaults to OPENCONTEXT_API_KEY; never printed).",
    )
    submit.add_argument(
        "--base-url",
        help="OpenContext API URL (defaults to OPENCONTEXT_API_URL).",
    )
    submit.add_argument(
        "--detail-level",
        choices=[level.value for level in DetailLevel],
        default=DetailLevel.MEDIUM.value,
    )
    submit.add_argument("--workspace", help="Optional workspace id")
    submit.add_argument(
        "--wait",
        action="store_true",
        help="Wait for a terminal job state before printing the result.",
    )
    status = cloud_sub.add_parser("status", help="Print one job's current state")
    status.add_argument("job_id")
    status.add_argument("--api-key")
    status.add_argument("--base-url")
    cloud_list = cloud_sub.add_parser("list", help="List accessible jobs")
    cloud_list.add_argument("--api-key")
    cloud_list.add_argument("--base-url")
    cloud_list.add_argument("--query")
    cloud_list.add_argument("--status")
    cloud_list.add_argument("--workspace")
    cloud_list.add_argument("--source-kind")
    export = cloud_sub.add_parser("export", help="Export a completed job")
    export.add_argument("job_id")
    export.add_argument("--format", choices=["markdown", "json"], default="markdown")
    export.add_argument("--out", type=Path)
    export.add_argument("--api-key")
    export.add_argument("--base-url")
    delete = cloud_sub.add_parser("delete", help="Delete one accessible job")
    delete.add_argument("job_id")
    delete.add_argument("--api-key")
    delete.add_argument("--base-url")
    return parser


def _cmd_brief(args: argparse.Namespace) -> int:
    try:
        payload = load_context_payload(args.context)
        rendered = build_implementation_brief(
            payload,
            repository=args.repo,
            task=args.task,
        )
    except ValueError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(rendered, encoding="utf-8")
        log.info("Wrote %s", args.out)
    else:
        print(rendered)
    return 0


def _cmd_evaluate(args: argparse.Namespace) -> int:
    try:
        payload = load_context_payload(args.prediction)
        manifest = json.loads(args.truth.read_text(encoding="utf-8"))
        truth = manifest.get("item", manifest) if isinstance(manifest, dict) else None
        if not isinstance(truth, dict):
            raise ValueError("Evaluation truth must be an object")
        if isinstance(manifest, dict):
            for key in ("datasetId", "provenance", "license"):
                if key not in truth and key in manifest:
                    truth[key] = manifest[key]
        result = evaluate_context(
            payload,
            truth,
            model_name=args.model_name,
            model_version=args.model_version,
            measurement_kind=args.measurement_kind,
        )
    except (OSError, ValueError, TypeError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    rendered = json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True)
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(rendered + "\n", encoding="utf-8")
        log.info("Wrote %s", args.out)
    else:
        print(rendered)
    return 0


def _cmd_cloud_submit(args: argparse.Namespace, settings: Settings) -> int:
    api_key = args.api_key or os.getenv("OPENCONTEXT_API_KEY")
    base_url = (
        args.base_url
        or os.getenv("OPENCONTEXT_API_URL")
        or settings.worker_api_url
    )
    if not api_key:
        print("error: provide --api-key or OPENCONTEXT_API_KEY", file=sys.stderr)
        return 1
    try:
        with OpenContextClient(base_url, api_key) as client:
            if args.source.startswith(("http://", "https://")):
                job_id = client.import_url(
                    args.source,
                    detail_level=args.detail_level,
                    workspace_id=args.workspace,
                )
                job = (
                    client.wait_for_job(job_id)
                    if args.wait
                    else client.get_job(job_id)
                )
            else:
                job = client.upload_file(
                    Path(args.source).expanduser(),
                    detail_level=args.detail_level,
                    workspace_id=args.workspace,
                )
                if args.wait:
                    job = client.wait_for_job(str(job["id"]))
    except (OSError, ValueError, TimeoutError, OpenContextApiError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print(result_summary(job))
    return 0


def _cloud_values(args: argparse.Namespace, settings: Settings) -> tuple[str, str]:
    api_key = args.api_key or os.getenv("OPENCONTEXT_API_KEY")
    base_url = (
        args.base_url
        or os.getenv("OPENCONTEXT_API_URL")
        or settings.worker_api_url
    )
    if not api_key:
        raise ValueError("provide --api-key or OPENCONTEXT_API_KEY")
    return base_url, api_key


def _cmd_cloud_other(args: argparse.Namespace, settings: Settings) -> int:
    try:
        base_url, api_key = _cloud_values(args, settings)
        with OpenContextClient(base_url, api_key) as client:
            if args.cloud_action == "status":
                payload: object = client.get_job(args.job_id)
            elif args.cloud_action == "list":
                payload = client.list_jobs(
                    q=args.query,
                    status=args.status,
                    workspace_id=args.workspace,
                    source_kind=args.source_kind,
                )
            elif args.cloud_action == "export":
                payload = (
                    client.export_markdown(args.job_id)
                    if args.format == "markdown"
                    else client.export_json(args.job_id)
                )
            elif args.cloud_action == "delete":
                client.delete_job(args.job_id)
                payload = {"id": args.job_id, "status": "deleted"}
            else:
                raise ValueError(f"Unknown cloud action: {args.cloud_action}")
    except (OSError, ValueError, TimeoutError, OpenContextApiError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    if args.cloud_action == "export" and args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(payload, str):
            args.out.write_text(payload, encoding="utf-8")
        else:
            args.out.write_text(
                json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True),
                encoding="utf-8",
            )
        log.info("Wrote %s", args.out)
    elif isinstance(payload, str):
        print(payload, end="" if payload.endswith("\n") else "\n")
    else:
        print(json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True))
    return 0


def _cmd_replay(args: argparse.Namespace) -> int:
    report_path = args.report
    try:
        payload = load_context_payload(args.context)
        report, rendered = replay_context(
            payload,
            repository=str(args.repo) if args.repo else None,
            task=args.task,
        )
        report_text = json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True)
        if report_path:
            report_path.parent.mkdir(parents=True, exist_ok=True)
            report_path.write_text(report_text + "\n", encoding="utf-8")
    except (OSError, ValueError, TypeError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    if not report["ok"]:
        for error in report["errors"]:
            print(
                f"{error['path']}: {error['message']} ({error['code']})",
                file=sys.stderr,
            )
        return 1
    assert rendered is not None
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(rendered, encoding="utf-8")
        log.info("Wrote %s", args.out)
    else:
        print(rendered)
    return 0


def _cmd_analyze(args: argparse.Namespace, base: Settings) -> int:
    inputs = [Path(item) for item in args.files]
    batch = (
        args.output_dir is not None
        or len(inputs) > 1
        or any(item.is_dir() for item in inputs)
    )
    if batch and (args.out or args.json_out):
        print(
            "error: --out/--json apply to one input; use --output-dir for batch analysis",
            file=sys.stderr,
        )
        return 2

    transcription_provider = (
        "fixture"
        if args.offline
        else args.transcription_provider or base.transcription_provider
    )
    vision_provider = (
        "fixture" if args.offline else args.vision_provider or base.vision_provider
    )
    ocr_provider = "fixture" if args.offline else args.ocr_provider or base.ocr_provider
    text_provider = (
        "template" if args.offline else args.text_provider or base.text_provider
    )
    merged_plugins = parse_plugin_specs([base.plugins, *list(args.plugins or [])])
    settings = replace(
        base,
        demo_vision=False if args.offline else base.demo_vision,
        transcription_provider=transcription_provider,
        transcription_model=args.transcription_model or base.transcription_model,
        vision_provider=vision_provider,
        vision_model=args.vision_model or base.vision_model,
        ocr_provider=ocr_provider,
        ocr_language=args.ocr_language or base.ocr_language,
        tesseract_path=args.tesseract_path or base.tesseract_path,
        text_provider=text_provider,
        ffmpeg_path=args.ffmpeg_path or base.ffmpeg_path,
        frame_sampling_mode=args.sampling_mode or base.frame_sampling_mode,
        scene_change_threshold=(
            max(0.05, min(0.95, float(args.scene_threshold)))
            if args.scene_threshold is not None
            else base.scene_change_threshold
        ),
        context_compression_mode=args.compress or base.context_compression_mode,
        context_max_tokens=(
            max(0, min(500_000, int(args.max_context_tokens)))
            if args.max_context_tokens is not None
            else base.context_max_tokens
        ),
        plugins=",".join(merged_plugins),
        worker_device=args.device or base.worker_device,
    )
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    detail_level = DetailLevel(args.detail_level)
    if batch:
        videos = _expand_inputs(inputs)
        if not videos:
            log.error("No supported media files found")
            return 1
        output_dir = args.output_dir or Path("opencontext-output")
        output_dir.mkdir(parents=True, exist_ok=True)
        used: set[str] = set()
        results: list[dict[str, Any]] = []
        runtime = build_analysis_runtime(
            settings,
            needs_vision=any(
                video.suffix.lower() not in SUPPORTED_AUDIO_EXTENSIONS
                for video in videos
            ),
        )
        try:
            for video in videos:
                base_name = _output_base(output_dir, video, used)
                markdown_path = base_name.parent / f"{base_name.name}.md"
                json_path = base_name.parent / f"{base_name.name}.json"
                try:
                    markdown, payload = analyze_file(
                        video,
                        settings,
                        detail_level=detail_level,
                        runtime=runtime,
                    )
                    markdown_path.write_text(markdown, encoding="utf-8")
                    json_path.write_text(
                        json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True),
                        encoding="utf-8",
                    )
                except (PermanentFailure, TransientFailure, RuntimeError, ValueError) as exc:
                    log.error("%s: %s", video, exc)
                    results.append(
                        {
                            "input": str(video),
                            "status": "failed",
                            "error": str(exc),
                        }
                    )
                    continue
                results.append(
                    {
                        "input": str(video),
                        "status": "ok",
                        "markdown": str(markdown_path),
                        "json": str(json_path),
                        "evidenceCount": len(payload.get("evidence") or []),
                    }
                )
        finally:
            runtime.close()

        succeeded = sum(item["status"] == "ok" for item in results)
        summary = {
            "total": len(results),
            "succeeded": succeeded,
            "failed": len(results) - succeeded,
            "results": results,
        }
        if not args.quiet:
            print(json.dumps(summary, ensure_ascii=False, sort_keys=True))
        return 0 if summary["failed"] == 0 else 1

    video = inputs[0]
    try:
        markdown, payload = analyze_file(video, settings, detail_level=detail_level)
    except (PermanentFailure, TransientFailure, RuntimeError, ValueError) as exc:
        log.error("%s", exc)
        return 1

    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(markdown, encoding="utf-8")
        log.info("Wrote %s", args.out)
    else:
        print(markdown)

    if args.json_out:
        args.json_out.parent.mkdir(parents=True, exist_ok=True)
        args.json_out.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True),
            encoding="utf-8",
        )
        log.info("Wrote %s", args.json_out)
    return 0


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    try:
        load_local_env(args.env_file)
    except OSError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    base = Settings.from_env()
    if args.command == "brief":
        return _cmd_brief(args)
    if args.command == "evaluate":
        return _cmd_evaluate(args)
    if args.command == "replay":
        return _cmd_replay(args)
    if args.command == "doctor":
        return run_doctor(
            base,
            offline=args.offline,
            check_network=args.check_network,
            json_output=args.json_output,
        )
    if args.command == "plugins" and args.plugins_action == "list":
        specs = parse_plugin_specs([base.plugins, *list(args.plugins or [])])
        try:
            loaded = load_plugins(specs, include_entry_points=False)
        except (ImportError, ValueError, RuntimeError) as exc:
            print(f"error: {exc}", file=sys.stderr)
            return 1
        items = describe_entry_points() + describe_plugins(loaded)
        if args.json_output:
            print(json.dumps({"plugins": items}, sort_keys=True))
        elif not items:
            print("No worker plugins loaded.")
        else:
            for item in items:
                hooks = ", ".join(item["hooks"]) or "none"
                print(f"{item['name']} ({hooks})")
        return 0
    if args.command == "analyze":
        return _cmd_analyze(args, base)
    if args.command == "cloud":
        if args.cloud_action == "submit":
            return _cmd_cloud_submit(args, base)
        return _cmd_cloud_other(args, base)
    return 2


if __name__ == "__main__":
    sys.exit(main())
