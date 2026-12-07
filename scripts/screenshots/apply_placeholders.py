#!/usr/bin/env python3
"""
Replace screenshot placeholders in the training guides with captured images.

Reads ``capture-report.json`` (written by ``capture.mjs``) and, for every shot
that captured successfully, swaps the corresponding placeholder block for a
markdown image tag.

A placeholder is an HTML comment, so a member reading the guide never sees a
request meant for whoever takes the screenshots:

    <!-- Screenshot needed:
    [Description of what to capture]
    -->

The block runs from the marker line through the line that closes the comment
(the same line, for a one-line comment).

The older blockquote shapes are still recognised, because branches written
before the comment form still carry them:

    > **Screenshot placeholder:**
    > _[Description of what to capture]_

    > **[SCREENSHOT NEEDED]:** _Description of what to capture_

A blockquote placeholder runs from the marker line through the last consecutive
``>`` line.  Replacements are applied bottom-up within each file so
earlier line numbers stay valid, and each one is verified against the marker
text before anything is written — a stale line number is reported, not guessed
at.

Usage:
    python scripts/screenshots/apply_placeholders.py [--dry-run]
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parent.parent
DOCS_DIR = REPO_ROOT / "docs" / "training"
REPORT = HERE / "capture-report.json"

# The `[` is optional and NOT followed by a required `]`: the release-lesson
# passes write the request inline as `**[SCREENSHOT NEEDED — what to capture]**`,
# and an earlier form of this pattern demanded `[SCREENSHOT NEEDED]` as a closed
# token. That made every descriptive marker invisible to both this script and
# status_report.py — 41 of them across 12 guides on 2026-08-17, while the
# tracker reported "421 of 423 filled". A marker nothing can see is a capture
# nobody schedules.
MARKER = re.compile(
    r"^[ \t]*(?:>\s*\*\*\[?|<!--\s*)(?:Screenshot placeholder|Screenshots? needed)",
    re.IGNORECASE,
)


def is_comment(line: str) -> bool:
    """Whether the marker on ``line`` opens the HTML-comment form."""
    return line.lstrip().startswith("<!--")


def indentation(line: str) -> str:
    return line[: len(line) - len(line.lstrip(" \t"))]


def block_end(lines: list[str], start: int) -> int:
    """Index one past the last line of the placeholder beginning at ``start``.

    Stops at the next marker as well as at the end of the blockquote. Guides
    routinely stack two or three requests in one quote, separated by a bare
    ``>``:

        > **[SCREENSHOT NEEDED — the tree]**
        >
        > **[SCREENSHOT NEEDED — the form]**

    Consuming to the end of the quote made the first replacement swallow its
    siblings — the image landed and the other requests were deleted, unshot and
    unrecorded. 11 markers across three guides were sitting in that position on
    2026-08-17, one of them lost exactly this way before the behavior was found.
    """
    if is_comment(lines[start]):
        # A comment ends where it closes. One that never closes would hide the
        # rest of the guide when rendered; stopping at the marker line keeps a
        # replacement from deleting everything below it.
        for end in range(start, len(lines)):
            if "-->" in lines[end]:
                return end + 1
        return start + 1

    prefix = indentation(lines[start]) + ">"
    end = start + 1
    while end < len(lines) and lines[end].startswith(prefix):
        if MARKER.match(lines[end]):
            break
        end += 1
    # Trailing bare `>` separators belong to the gap between two requests, not
    # to the request above them.
    while end - 1 > start and lines[end - 1].strip() in {">", ">​"}:
        end -= 1
    return end


def block_start(lines: list[str], start: int) -> int:
    """Index of the first line to replace, absorbing a dangling separator.

    A placeholder written as the last paragraph of a longer note sits below a
    bare ``>`` that separates it from the prose above. That separator belongs
    to the note, not the placeholder, so ``block_end`` never sees it — and
    swapping the placeholder for an image left the note ending on an empty
    quoted line.
    """
    prefix = indentation(lines[start]) + ">"
    if start > 0 and lines[start - 1].rstrip() == prefix and not is_comment(lines[start]):
        return start - 1
    return start


def demote_trailing_separator(lines: list[str], end: int) -> None:
    """Turn the bare ``>`` below a replaced marker into a blank line.

    ``block_end`` deliberately leaves that separator alone: while both
    neighbours are still requests it belongs to the gap between them, and
    consuming it is how the first replacement used to swallow its siblings.

    Once the request above has become an image, though, the separator is a
    quoted empty line sitting directly under it — the following marker's
    blockquote then opens with a blank first line. A real blank line is what
    separates an image from a quote, so the separator is demoted rather than
    deleted; the marker below keeps its own ``>`` and its own block.
    """
    if end < len(lines) and lines[end].strip() == ">":
        lines[end] = ""


def separated(lines: list[str], start: int, replacement: str) -> list[str]:
    """The replacement, preceded by a blank line if it would otherwise fuse.

    An image left directly under a blockquote's last prose line is a *lazy
    continuation* of that paragraph in CommonMark — it renders inside the quote
    rather than after it. The bare ``>`` that used to sit there was what kept
    them apart, so removing it means putting a real blank line in its place.
    """
    if start > 0 and lines[start - 1].startswith(indentation(replacement) + ">"):
        return ["", replacement]
    return [replacement]


def normalize(text: str) -> str:
    """Collapse whitespace and case so anchors survive re-wrapping."""
    return " ".join(text.lower().split())


def locate(lines: list[str], shot: dict) -> int | None:
    """Index of the placeholder this shot fills, or None if it is gone.

    ``line`` is only a hint. Replacing a placeholder removes several lines, so
    every recorded line number below it shifts — a manifest written against the
    original file goes stale the moment the first shot is applied. When the hint
    misses, fall back to the shot's ``anchor``: a distinctive phrase from the
    placeholder's own description, which does not move.
    """
    anchor = normalize(shot.get("anchor") or "")

    # The hint is only trusted when the placeholder it lands on is *this*
    # shot's. Accepting any marker at that line meant a stale number quietly
    # filled its neighbour: an edit to the prose above pushed the review-modal
    # placeholder down two lines, its old line number landed on the Flagged
    # placeholder, and the modal was stamped into the flagged section under a
    # caption about re-review buttons. Nothing reported it — the run counted
    # six replacements and every one of them looked like a success.
    index = shot["line"] - 1
    if 0 <= index < len(lines) and MARKER.match(lines[index]):
        block = normalize(" ".join(lines[index : block_end(lines, index)]))
        if not anchor or anchor in block:
            return index

    if not anchor:
        return None

    matches = [
        start
        for start, line in enumerate(lines)
        if MARKER.match(line)
        and anchor in normalize(" ".join(lines[start : block_end(lines, start)]))
    ]
    # Two placeholders sharing an anchor means the anchor is not distinctive
    # enough; guessing between them would put the image in the wrong section.
    return matches[0] if len(matches) == 1 else None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument(
        "--include-empty",
        action="store_true",
        help="also apply shots the capture flagged as showing an empty state",
    )
    args = parser.parse_args()

    if not REPORT.exists():
        print(f"No capture report at {REPORT}. Run capture.mjs first.", file=sys.stderr)
        return 1

    shots = [s for s in json.loads(REPORT.read_text()) if s.get("status") == "ok"]
    by_doc: dict[str, list[dict]] = {}
    held_back = 0
    withheld: list[str] = []
    for shot in shots:
        if not (shot.get("doc") and shot.get("line")):
            continue
        if shot.get("emptyState") and not args.include_empty:
            held_back += 1
            continue
        # An explicit hold-back is a judgement the manifest recorded about the
        # picture itself, not something --include-empty should override.
        if shot.get("holdBack"):
            withheld.append(f"{shot['id']}: {shot['holdBack']}")
            continue
        by_doc.setdefault(shot["doc"], []).append(shot)

    applied = 0
    skipped: list[str] = []
    for doc, doc_shots in sorted(by_doc.items()):
        path = DOCS_DIR / doc
        if not path.exists():
            skipped.append(f"{doc}: file not found")
            continue
        lines = path.read_text().splitlines()
        # Resolve every target before rewriting anything, then apply bottom-up
        # so each replacement leaves the indexes above it untouched.
        text = "\n".join(lines)
        located = [
            # A shot fills exactly one placeholder. Some guides repeat a
            # near-identical description twice; once the first has been applied,
            # the anchor search would match the leftover and stamp the same
            # image in a second place, which reads as a copy-paste slip.
            (None if f"./images/{shot['file']}" in text else locate(lines, shot), shot)
            for shot in doc_shots
        ]
        for index, shot in sorted(
            located, key=lambda pair: (pair[0] is None, pair[0] or 0), reverse=True
        ):
            if index is None:
                # Already replaced on a previous run, or the guide moved on.
                skipped.append(f"{doc}:{shot['line']}: no placeholder ({shot['id']})")
                continue
            replacement = (
                f"{indentation(lines[index])}![{shot['alt']}](./images/{shot['file']})"
            )
            start = block_start(lines, index)
            end = block_end(lines, index)
            demote_trailing_separator(lines, end)
            lines[start:end] = separated(lines, start, replacement)
            applied += 1
        if not args.dry_run:
            path.write_text("\n".join(lines) + "\n")

    print(f"{applied} placeholder(s) replaced across {len(by_doc)} guide(s).")
    for note in withheld:
        print(f"  - withheld {note}")
    if held_back:
        print(
            f"  - held back {held_back} shot(s) showing an empty state (use --include-empty to override)"
        )
    for note in skipped:
        print(f"  - skipped {note}")
    if args.dry_run:
        print("(dry run — nothing written)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
