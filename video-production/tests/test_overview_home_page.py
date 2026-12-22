"""Tests for the home page overview's caption file and word timing."""

from __future__ import annotations

import importlib.util
import json
import sys
import types
from pathlib import Path
from types import SimpleNamespace

import pytest

OVERVIEW = Path(__file__).resolve().parent.parent / "overviews" / "overview-home-page"


def _load(name: str) -> types.ModuleType:
    spec = importlib.util.spec_from_file_location(name, OVERVIEW / f"{name}.py")
    assert spec
    assert spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def timing(monkeypatch: pytest.MonkeyPatch) -> types.ModuleType:
    # lib/speech.py loads the speech model's package, which only the render
    # environment has; the arithmetic tested here does not use it.
    speech = types.ModuleType("speech")
    speech.decode = speech.load_model = None  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "speech", speech)
    return _load("timing")


def test_srt_numbers_and_times_each_caption() -> None:
    captions = [
        {"start": 0.45, "end": 2.0, "text": "One."},
        {"start": 61.5, "end": 3661.25, "text": "Two."},
    ]
    assert _load("finish").srt(captions) == (
        "1\n00:00:00,450 --> 00:00:02,000\nOne.\n\n"
        "2\n00:01:01,500 --> 01:01:01,250\nTwo.\n"
    )


def test_a_misheard_word_sits_between_its_neighbours(timing: types.ModuleType) -> None:
    heard = [
        SimpleNamespace(word=" This", start=0.0),
        SimpleNamespace(word=" coat", start=1.0),
        SimpleNamespace(word=" nardiers,", start=1.4),
        SimpleNamespace(word=" today.", start=3.0),
    ]
    said = ["This", "coat", "Nadia's,", "today."]
    assert timing.word_starts(said, heard, 4.0) == [0.0, 1.0, 2.0, 3.0]


def test_the_captions_say_exactly_what_the_voice_does() -> None:
    shots = json.loads((OVERVIEW / "shots.json").read_text(encoding="utf-8"))["shots"]
    for shot in shots:
        assert " ".join(shot["captions"]) == shot["say"], shot["id"]
