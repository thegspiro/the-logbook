"""Frames captured before the page was painted are left out of the video."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))

from compose import without_half_drawn  # noqa: E402


def frames(*times: float) -> list[dict]:
    return [{"file": f"frames/{i:05}.jpg", "t": t} for i, t in enumerate(times)]


def test_a_blank_flash_during_a_scroll_is_dropped():
    shot = frames(0, 0.3, 0.6, 0.9, 1.2)
    assert without_half_drawn(shot, [500, 510, 90, 505, 500]) == [
        shot[0],
        shot[1],
        shot[3],
        shot[4],
    ]


def test_a_plain_page_the_viewer_reads_is_kept():
    shot = frames(0, 0.3, 0.6, 3.6, 3.9)
    assert without_half_drawn(shot, [500, 510, 90, 505, 500]) == shot


def test_a_page_that_stays_simple_is_kept():
    shot = frames(0, 0.3, 0.6, 0.9, 1.2, 1.5)
    assert without_half_drawn(shot, [500, 500, 100, 100, 100, 100]) == shot


def test_the_first_and_last_frames_are_kept():
    shot = frames(0, 0.3, 0.6)
    assert without_half_drawn(shot, [90, 500, 90]) == shot
