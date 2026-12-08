"""Bounded subprocess execution for parsing untrusted media.

Media tools run in a new process group, inherit only an explicit source file
descriptor, receive an environment allow-list, execute in a temporary working
directory, and apply OS resource limits before execing the real binary.
"""

from __future__ import annotations

import json
import os
import signal
import subprocess
import sys
import tempfile
import threading
import time
from collections.abc import Sequence
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from oc_worker.errors import current_abort

INPUT_FD_PLACEHOLDER = "{opencontext_input_fd}"
POSIX = os.name == "posix"
MAX_CAPTURE_BYTES = 2 * 1024 * 1024


class SandboxTimeout(TimeoutError):
    """A sandboxed command exceeded its hard wall-clock limit."""


class SandboxOutputLimit(SandboxTimeout):
    """A sandboxed command emitted more output than the worker can retain."""


@dataclass(frozen=True)
class ResourceLimits:
    cpu_seconds: int
    memory_bytes: int
    file_size_bytes: int
    process_count: int
    timeout_seconds: float
    open_files: int = 64


# FFmpeg already runs with multiple decode/encode threads, so keep a generous
# per-process ceiling while still bounding a malicious media parser.
FFMPEG_LIMITS = ResourceLimits(
    cpu_seconds=240,
    memory_bytes=2 * 1024**3,
    file_size_bytes=2 * 1024**3,
    process_count=4096,
    timeout_seconds=300,
)
PROBE_LIMITS = ResourceLimits(
    cpu_seconds=30,
    memory_bytes=512 * 1024**2,
    file_size_bytes=64 * 1024**2,
    process_count=4096,
    timeout_seconds=30,
    open_files=32,
)
PDF_LIMITS = ResourceLimits(
    cpu_seconds=120,
    memory_bytes=2 * 1024**3,
    file_size_bytes=512 * 1024**2,
    process_count=4096,
    timeout_seconds=180,
    open_files=64,
)
TESSERACT_LIMITS = ResourceLimits(
    cpu_seconds=25,
    memory_bytes=768 * 1024**2,
    file_size_bytes=64 * 1024**2,
    process_count=4096,
    timeout_seconds=30,
    open_files=32,
)

_SAFE_ENV_KEYS = (
    "PATH",
    "LANG",
    "LANGUAGE",
    "LC_ALL",
    "LC_CTYPE",
    "TZ",
    "SYSTEMROOT",
    "WINDIR",
    "COMSPEC",
    "PATHEXT",
)


def supports_fd_input() -> bool:
    """Return whether the platform can pass a seekable source descriptor."""
    return POSIX


def media_input_args(source: str | Path) -> tuple[list[str], Path | None]:
    """Build input arguments plus the file used for descriptor passing.

    POSIX receives the source through one inherited descriptor and allows only
    FFmpeg's ``fd`` protocol. Nested playlists therefore cannot open arbitrary
    ``file:`` paths or network resources. Windows lacks ``pass_fds``, so it
    retains the existing path-based fallback with demuxer safe mode enabled.
    """
    if supports_fd_input():
        return (
            [
                "-protocol_whitelist",
                "fd",
                "-fd",
                INPUT_FD_PLACEHOLDER,
                "-i",
                "fd:",
            ],
            Path(source).resolve(),
        )
    return (
        [
            "-safe",
            "1",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            str(Path(source).resolve()),
        ],
        None,
    )


def resolve_executable(command: str) -> Path:
    """Resolve a configured executable without invoking a shell."""
    candidate = Path(command).expanduser()
    if candidate.is_file():
        return candidate.resolve()
    resolved = None if candidate.parent != Path(".") else _which(command)
    if resolved is None:
        raise FileNotFoundError(command)
    return Path(resolved).resolve()


def _which(command: str) -> str | None:
    from shutil import which

    return which(command)


def _scrubbed_environment(workdir: Path) -> dict[str, str]:
    env = {key: os.environ[key] for key in _SAFE_ENV_KEYS if key in os.environ}
    env.update(
        {
            "HOME": str(workdir),
            "TMPDIR": str(workdir),
            "TEMP": str(workdir),
            "TMP": str(workdir),
            "XDG_CACHE_HOME": str(workdir / ".cache"),
            "PYTHONNOUSERSITE": "1",
            "PYTHONDONTWRITEBYTECODE": "1",
            "PYTHONUTF8": "1",
            "OPENCONTEXT_SKIP_DOTENV": "1",
        }
    )
    return env


def _replace_input_descriptor(args: Sequence[str], descriptor: int) -> list[str]:
    return [
        str(arg).replace(INPUT_FD_PLACEHOLDER, str(descriptor)) for arg in args
    ]


def _kill_process_group(process: subprocess.Popen[Any]) -> None:
    try:
        if POSIX:
            os.killpg(process.pid, signal.SIGKILL)
        else:
            process.kill()
    except (ProcessLookupError, PermissionError):
        return


def _capture_bounded(
    stream: Any,
    *,
    limit: int,
    output: bytearray,
    overflow: threading.Event,
) -> None:
    try:
        while True:
            chunk = stream.read(64 * 1024)
            if not chunk:
                return
            remaining = limit - len(output)
            if remaining > 0:
                output.extend(chunk[:remaining])
            if len(chunk) > remaining:
                overflow.set()
    finally:
        stream.close()


def run_sandboxed(
    args: Sequence[str],
    *,
    limits: ResourceLimits,
    input_path: str | Path | None = None,
    input_data: bytes | None = None,
    text: bool = False,
) -> subprocess.CompletedProcess[Any]:
    """Run one command with process-group, environment, filesystem, and rlimits.

    ``input_path`` is opened in the parent and passed as one explicit descriptor.
    The command can include ``INPUT_FD_PLACEHOLDER`` to receive its number. No
    other descriptors or parent environment variables survive into the child.
    """
    if input_path is not None and input_data is not None:
        raise ValueError("pass input_path or input_data, not both")
    if limits.timeout_seconds <= 0:
        raise ValueError("timeout_seconds must be positive")

    input_file = None
    descriptor: int | None = None
    pass_fds: tuple[int, ...] = ()
    try:
        if input_path is not None:
            input_file = Path(input_path).open("rb")
            descriptor = input_file.fileno()
            pass_fds = (descriptor,)

        needs_descriptor = any(
            INPUT_FD_PLACEHOLDER in str(arg) for arg in args
        )
        if needs_descriptor and descriptor is None:
            raise ValueError("input descriptor placeholder used without input_path")
        expanded = _replace_input_descriptor(args, descriptor or 0)

        with tempfile.TemporaryDirectory(
            prefix="oc-sandbox-", ignore_cleanup_errors=True
        ) as temporary:
            workdir = Path(temporary)
            environment = _scrubbed_environment(workdir)
            if POSIX:
                command = [
                    sys.executable,
                    "-m",
                    "oc_worker.process_sandbox_exec",
                    json.dumps(asdict(limits), separators=(",", ":")),
                    "--",
                    *expanded,
                ]
            else:
                command = expanded
            stdin_handle = None
            if input_data is not None:
                if len(input_data) > limits.file_size_bytes:
                    raise ValueError("sandboxed stdin exceeds its configured file limit")
                stdin_path = workdir / "stdin.bin"
                stdin_path.write_bytes(input_data)
                stdin_handle = stdin_path.open("rb")
            kwargs: dict[str, Any] = {
                "cwd": workdir,
                "env": environment,
                "stdin": stdin_handle or subprocess.DEVNULL,
                "stdout": subprocess.PIPE,
                "stderr": subprocess.PIPE,
                "close_fds": True,
            }
            if POSIX:
                kwargs.update({"pass_fds": pass_fds, "start_new_session": True})
            process = subprocess.Popen(command, **kwargs)
            overflow = threading.Event()
            stdout_buffer = bytearray()
            stderr_buffer = bytearray()
            readers = [
                threading.Thread(
                    target=_capture_bounded,
                    args=(process.stdout,),
                    kwargs={
                        "limit": MAX_CAPTURE_BYTES,
                        "output": stdout_buffer,
                        "overflow": overflow,
                    },
                    daemon=True,
                ),
                threading.Thread(
                    target=_capture_bounded,
                    args=(process.stderr,),
                    kwargs={
                        "limit": MAX_CAPTURE_BYTES,
                        "output": stderr_buffer,
                        "overflow": overflow,
                    },
                    daemon=True,
                ),
            ]
            for reader in readers:
                reader.start()
            deadline = time.monotonic() + limits.timeout_seconds
            try:
                while process.poll() is None:
                    abort = current_abort()
                    if abort is not None:
                        abort.check()
                    if overflow.is_set():
                        _kill_process_group(process)
                        raise SandboxOutputLimit(
                            f"sandboxed command exceeded {MAX_CAPTURE_BYTES} bytes of output"
                        )
                    if time.monotonic() >= deadline:
                        _kill_process_group(process)
                        raise SandboxTimeout(
                            f"sandboxed command exceeded {limits.timeout_seconds:g}s"
                        )
                    time.sleep(min(0.05, max(0.0, deadline - time.monotonic())))
            except BaseException:
                _kill_process_group(process)
                try:
                    process.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    pass
                raise
            finally:
                # Kill descendants even when the leader exited successfully.
                _kill_process_group(process)
                for reader in readers:
                    reader.join(timeout=2)
                if stdin_handle is not None:
                    stdin_handle.close()

            stdout = bytes(stdout_buffer)
            stderr = bytes(stderr_buffer)
            if overflow.is_set():
                raise SandboxOutputLimit(
                    f"sandboxed command exceeded {MAX_CAPTURE_BYTES} bytes of output"
                )

        if text:
            decoded_stdout = stdout.decode("utf-8", errors="replace")
            decoded_stderr = stderr.decode("utf-8", errors="replace")
        else:
            decoded_stdout = stdout
            decoded_stderr = stderr
        return subprocess.CompletedProcess(
            expanded,
            process.returncode,
            decoded_stdout,
            decoded_stderr,
        )
    finally:
        if input_file is not None:
            input_file.close()
