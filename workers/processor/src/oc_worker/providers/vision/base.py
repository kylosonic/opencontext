"""Base contract for vision providers."""

from __future__ import annotations

from typing import Any, Protocol


def sniff_image_mime(data: bytes) -> str:
    """Return a conservative MIME type from image magic bytes."""
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return "application/octet-stream"


class VisionProvider(Protocol):
    """Analyze one video frame or still image into an observation dict.

    Contract fields: certainty (OBSERVED|INFERRED|UNCERTAIN), sceneTitle,
    visualDescription, uiElements, visibleText, interactions (always
    INFERRED), layoutDescription, designObservations, importantChanges.
    """

    name: str

    def analyze(self, frame_bytes: bytes, context: dict[str, Any]) -> dict[str, Any]:
        """Return an observation dict for one frame."""
        ...
