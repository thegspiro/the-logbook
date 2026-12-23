"""A section's banner is gone before the next section's banner appears."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))

import compose  # noqa: E402


def test_a_short_opening_section_gives_way_to_the_next_banner() -> None:
    shots = [
        {"id": "hook", "section": "Start with what you have"},
        {"id": "account", "section": "Somebody with an account"},
        {"id": "manual"},
        {"id": "dates", "section": "When they served"},
    ]
    at = {"hook": 0.0, "account": 5.6, "manual": 20.0, "dates": 40.0}

    assert compose.banner_windows(shots, at) == [
        ("sec-hook.png", compose.TITLE_CARD, 5.6),
        ("sec-account.png", 5.6, 5.6 + compose.BANNER),
        ("sec-dates.png", 40.0, 40.0 + compose.BANNER),
    ]
