"""Tests for lib/band.py and for the ads' scripts and music, which share a beat."""

from __future__ import annotations

import importlib.util
import json
import sys
import types
from pathlib import Path

import pytest

VIDEO = Path(__file__).resolve().parent.parent
AD = VIDEO / "overviews" / "ad-30-seconds"
STORY_AD = VIDEO / "overviews" / "ad-60-seconds"


def _load(path: Path) -> types.ModuleType:
    spec = importlib.util.spec_from_file_location(path.stem, path)
    assert spec
    assert spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture(autouse=True)
def _no_numpy(monkeypatch: pytest.MonkeyPatch) -> None:
    # Only the render environment has numpy; writing the notes does not use it.
    numpy = types.ModuleType("numpy")
    numpy.ndarray = None  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "numpy", numpy)


def test_midi_track_states_its_own_length() -> None:
    band = _load(VIDEO / "lib" / "band.py")
    score = band.Score({"piano": (0, 1.0, 0.0, 0)})
    score.notes["piano"] = [(0, 480, 60, 90), (480, 480, 62, 90)]
    data = band.midi(score, "piano", 2.0)
    assert data[:4] == b"MThd"
    assert data[14:18] == b"MTrk"
    assert int.from_bytes(data[18:22], "big") == len(data) - 22
    # Half a second a beat, as microseconds.
    assert b"\x00\xff\x51\x03" + (500000).to_bytes(3, "big") in data
    assert band.varint(480) == b"\x83\x60"


@pytest.mark.parametrize("ad", [AD, STORY_AD], ids=lambda ad: ad.name)
def test_the_ads_shots_fill_its_bars_without_a_gap(ad: Path) -> None:
    script = json.loads((ad / "shots.json").read_text(encoding="utf-8"))
    at = 0
    for shot in script["shots"]:
        assert shot["beat"] == at, shot["word"]
        at += shot["beats"]
    assert at == script["bars"] * 4
    # music.py changes the tune on these, a bar at a time.
    claims = [s for s in script["shots"] if s["kind"] == "claim"]
    for shot in script["shots"]:
        if shot["kind"] in ("logo", "close", "beach", "lost") or shot in claims[-1:]:
            assert shot["beat"] % 4 == 0, shot["word"]


@pytest.mark.parametrize("name", ["music.py", "music_drumline.py"])
def test_the_ads_tune_runs_from_the_logo_to_the_first_claim(name: str) -> None:
    music = _load(AD / name)
    shots = json.loads((AD / "shots.json").read_text(encoding="utf-8"))["shots"]
    logo = next(s for s in shots if s["kind"] == "logo")
    claim = next(s for s in shots if s["kind"] == "claim")
    assert len(music.TUNE) * 4 == claim["beat"] - logo["beat"]
    score = music.compose(shots)
    assert all(score.notes[part] for part in music.BAND)
    assert score.notes == music.compose(shots).notes


def test_the_story_ads_tune_runs_from_the_logo_to_the_beach() -> None:
    music = _load(STORY_AD / "music.py")
    text = (STORY_AD / "shots.json").read_text(encoding="utf-8")
    shots = json.loads(text)["shots"]
    start = {shot["kind"]: shot["beat"] for shot in shots}
    assert len(music.TUNE) * 4 == start["beach"] - start["logo"]
    # Every scene before the logo has a chord, and no chord is left over.
    assert list(music.STORY) == [s["kind"] for s in shots if s["beat"] < start["logo"]]
    score = music.compose(shots)
    assert all(score.notes[part] for part in music.BAND)
    assert score.notes == music.compose(shots).notes
    # The roll into the logo ends on it: nothing of the story sounds past it.
    story_only = ("solo piano", "cello", "marimba", "shaking strings", "sad trombone")
    logo = start["logo"] * sys.modules["band"].TICKS
    for part in story_only:
        last = max(at + length for at, length, _, _ in score.notes[part])
        assert last <= logo + 40, part
