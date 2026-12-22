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


@pytest.fixture
def music(monkeypatch: pytest.MonkeyPatch) -> types.ModuleType:
    # Only the render environment has numpy; writing the notes does not use it.
    numpy = types.ModuleType("numpy")
    numpy.ndarray = None  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "numpy", numpy)
    return _load("music")


PLAN = {
    "duration": 60.0,
    "scenes": [
        {"id": "s01", "start": 0},
        {"id": "s02", "start": 8.0},
        {"id": "s02", "start": 11.0},
        {"id": "s03", "start": 17.0},
    ],
}


def test_music_enters_with_the_logo_and_ends_before_the_video(
    music: types.ModuleType,
) -> None:
    bar, starts, last_bar = music.tempo(PLAN)
    assert bar == 2.0
    # The second half of a scene does not move where it begins.
    assert starts == {"s01": 0, "s02": 4, "s03": 8}
    # The last chord has at least RING_OUT seconds to fade: 28 bars is 56 s.
    assert last_bar == 28


def test_music_plays_the_same_every_time_and_stays_in_midi_range(
    music: types.ModuleType,
) -> None:
    starts = {"s03": 9, "s06": 19, "s08": 28, "s11": 41, "s12": 47, "s14": 56}
    first, second = music.compose(starts, 59), music.compose(starts, 59)
    assert first.notes == second.notes
    for part, notes in first.notes.items():
        assert notes, f"{part} never plays"
        assert max(at for at, *_ in notes) <= (59 * 4 + 0.1) * music.TICKS
        assert all(0 <= note <= 127 and 1 <= v <= 127 for _, _, note, v in notes)


def test_midi_track_states_its_own_length(music: types.ModuleType) -> None:
    data = music.midi([(0, 480, 60, 90), (480, 480, 62, 90)], "piano", 2.0)
    assert data[:4] == b"MThd"
    assert data[14:18] == b"MTrk"
    assert int.from_bytes(data[18:22], "big") == len(data) - 22
    # Half a second a beat, as microseconds.
    assert b"\x00\xff\x51\x03" + (500000).to_bytes(3, "big") in data
    assert music.varint(480) == b"\x83\x60"
