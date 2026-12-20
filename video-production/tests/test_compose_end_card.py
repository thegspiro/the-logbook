"""How long compose.py holds the end card."""

from __future__ import annotations

import importlib.util
from pathlib import Path

_SPEC = importlib.util.spec_from_file_location(
    "compose", Path(__file__).resolve().parent.parent / "lib" / "compose.py"
)
assert _SPEC
assert _SPEC.loader
compose = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(compose)


def test_a_guide_end_card_is_fully_shown_for_youtubes_end_screen() -> None:
    held = compose.end_card_seconds({"kind": "guide"})
    assert held - compose.END_FADE >= 5.0


def test_a_short_keeps_the_brief_end_card() -> None:
    assert compose.end_card_seconds({}) == 2.5
