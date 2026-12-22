"""How compose.py shortens silent waits and lists a guide's chapters."""

from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest

_SPEC = importlib.util.spec_from_file_location(
    "compose", Path(__file__).resolve().parent.parent / "lib" / "compose.py"
)
assert _SPEC
assert _SPEC.loader
compose = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(compose)

SPOKEN = 4.0 + compose.VOICE_LEAD


def _capture(times: list[float], second: float, end: float) -> dict:
    return {
        "frames": [{"file": f"{i}.jpg", "t": t} for i, t in enumerate(times)],
        "marks": {"one": 100.0, "two": second, "end": end},
    }


def _trim(cap: dict) -> dict:
    return compose.trim_quiet(cap, {"one": 4.0, "two": 4.0}, ["one", "two"])


def test_a_silent_wait_between_two_lines_is_cut_to_the_hold() -> None:
    trimmed = _trim(_capture([100.0, 110.1], second=110.0, end=115.0))
    assert trimmed["marks"]["two"] == pytest.approx(100.0 + SPOKEN + compose.QUIET_HOLD)
    # Everything after the cut moves with it, by the same amount.
    assert trimmed["marks"]["end"] - trimmed["marks"]["two"] == pytest.approx(5.0)
    assert trimmed["frames"][1]["t"] - trimmed["marks"]["two"] == pytest.approx(0.1)


def test_a_still_screen_is_kept_while_the_line_is_spoken() -> None:
    cap = _capture([100.0], second=104.5, end=109.0)
    assert _trim(cap) == cap


def test_movement_after_the_line_is_kept() -> None:
    moving = [100.0 + i / 2 for i in range(20)]
    cap = _capture(moving, second=110.0, end=115.0)
    assert _trim(cap) == cap


def test_the_last_shot_is_left_alone() -> None:
    cap = _capture([100.0, 104.4], second=104.5, end=130.0)
    assert _trim(cap)["marks"]["end"] == 130.0


def test_a_section_too_soon_for_a_chapter_joins_the_one_before(tmp_path: Path) -> None:
    spec = {
        "shots": [
            {"id": "a", "section": "First"},
            {"id": "b", "section": "Too soon"},
            {"id": "c"},
            {"id": "d", "section": "Second"},
            {"id": "e", "section": "Third"},
        ]
    }
    at = {"a": 0.0, "b": 9.9, "c": 12.0, "d": 18.0, "e": 28.0}
    out = tmp_path / "chapters.txt"
    compose.write_chapters(spec, at, out)
    assert out.read_text("utf-8") == "0:00 First\n0:18 Second\n0:28 Third\n"
