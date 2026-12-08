"""Base contract for text providers (developer-context refinement)."""

from __future__ import annotations

import re
from typing import Any, Protocol

_EVIDENCE_MARKER = re.compile(
    r"\[E\d{4,} · \d{2,}:\d{2} · (?:Observed|Inferred|Uncertain)\]"
)
_TIMELINE_RANGE = re.compile(
    r"(?P<tick>`?)\[\d{2,}:\d{2}[-–]\d{2,}:\d{2}\](?P=tick)"
)
_HEADING = re.compile(r"^#{1,6}\s+\S")
MAX_REFINEMENT_INPUT_CHARS = 1_500_000


def anchored_lines(markdown: str) -> tuple[str, ...]:
    """Lines whose claims or timeline ranges must remain unchanged."""
    return tuple(
        line
        for line in markdown.splitlines()
        if _EVIDENCE_MARKER.search(line) or _TIMELINE_RANGE.search(line)
    )


def bounded_refinement_input(payload_json: str, protected_lines: str) -> None:
    """Refuse to send an unbounded or absurdly large context payload."""
    if len(payload_json) + len(protected_lines) > MAX_REFINEMENT_INPUT_CHARS:
        raise ValueError("text refinement input exceeds the configured size ceiling")


def refinement_is_safe(baseline: str, refined: str) -> bool:
    """Require headings and every evidence/timeline anchor to survive intact."""
    if len(refined) > max(20_000, len(baseline) * 2):
        return False
    baseline_headings = tuple(
        line.strip() for line in baseline.splitlines() if _HEADING.match(line.strip())
    )
    refined_headings = tuple(
        line.strip() for line in refined.splitlines() if _HEADING.match(line.strip())
    )
    if baseline_headings != refined_headings:
        return False
    baseline_anchors = anchored_lines(baseline)
    if anchored_lines(refined) != baseline_anchors:
        return False
    # A refinement may polish prose, but it may not introduce a fabricated
    # citation or timeline range that was absent from the evidence baseline.
    if len(re.findall(r"\[E\d{4,}", refined)) != len(
        re.findall(r"\[E\d{4,}", baseline)
    ):
        return False
    return True


class TextProvider(Protocol):
    """Refine the structured analysis into developer-context markdown."""

    name: str

    def refine(self, payload: dict[str, Any], baseline_markdown: str) -> str:
        """Return refined markdown; callers fall back to the baseline on error."""
        ...
