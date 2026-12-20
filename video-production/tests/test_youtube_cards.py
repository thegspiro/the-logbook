"""Tests for youtube-cards.json and the thumbnails cards.cjs renders from it."""

from __future__ import annotations

import json
import os
import shutil
import struct
import subprocess
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent.parent
CONFIG = json.loads((HERE / "youtube-cards.json").read_text("utf-8"))
GUIDES = sorted(p.parent.name for p in (HERE / "guides").glob("*/shots.json"))


def _series(guide_id: str) -> str:
    return str(int(guide_id.split("-")[0]))


def _shots(guide_id: str) -> dict:
    return json.loads((HERE / "guides" / guide_id / "shots.json").read_text("utf-8"))


def test_every_guide_series_has_a_playlist() -> None:
    missing = sorted({_series(g) for g in GUIDES} - set(CONFIG["playlists"]))
    assert missing == []


@pytest.mark.parametrize("series", sorted(CONFIG["playlists"]))
def test_every_playlist_is_complete_and_has_guides(series: str) -> None:
    playlist = CONFIG["playlists"][series]
    assert set(playlist) == {"name", "tag", "description"}
    assert all(isinstance(v, str) and v.strip() for v in playlist.values())
    assert any(_series(g) == series for g in GUIDES)


@pytest.mark.parametrize("guide_id", sorted(CONFIG["thumbnails"]))
def test_every_thumbnail_names_a_guide_and_one_of_its_shots(guide_id: str) -> None:
    card = CONFIG["thumbnails"][guide_id]
    assert guide_id in GUIDES
    assert set(card) <= {"title", "shot"}
    assert card, "an entry with nothing in it changes nothing; remove it"
    if "title" in card:
        assert card["title"].strip()
    if "shot" in card:
        assert card["shot"] in {s["id"] for s in _shots(guide_id)["shots"]}


def _node_with_playwright() -> bool:
    """True when node can launch the Chromium cards.cjs would use."""
    if not shutil.which("node"):
        return False
    launch = (
        "const p = process.env.PLAYWRIGHT_CHROMIUM_PATH;"
        "require('playwright').chromium"
        ".launch(p ? { executablePath: p } : {})"
        ".then((b) => b.close(), () => process.exit(1));"
    )
    probe = subprocess.run(
        ["node", "-e", launch],
        capture_output=True,
        check=False,
        cwd=HERE,
        timeout=60,
    )
    return probe.returncode == 0


needs_browser = pytest.mark.skipif(
    not _node_with_playwright(),
    reason="needs node with a Chromium playwright can launch",
)


def _png_size(path: Path) -> tuple[int, int]:
    head = path.read_bytes()[:24]
    assert head[:8] == b"\x89PNG\r\n\x1a\n"
    return struct.unpack(">II", head[16:24])


@needs_browser
def test_a_thumbnail_renders_at_youtube_size(tmp_path: Path) -> None:
    result = subprocess.run(
        ["node", str(HERE / "lib" / "cards.cjs"), "07-secretary-09-weekly"],
        capture_output=True,
        text=True,
        check=False,
        env={**os.environ, "VIDEO_CARDS_OUT": str(tmp_path)},
        timeout=60,
    )
    assert result.returncode == 0, result.stderr
    assert _png_size(tmp_path / "thumbnails" / "07-secretary-09-weekly.png") == (
        1280,
        720,
    )


@needs_browser
def test_an_unknown_guide_is_refused_by_name(tmp_path: Path) -> None:
    result = subprocess.run(
        ["node", str(HERE / "lib" / "cards.cjs"), "99-no-such-guide"],
        capture_output=True,
        text=True,
        check=False,
        env={**os.environ, "VIDEO_CARDS_OUT": str(tmp_path)},
        timeout=60,
    )
    assert result.returncode == 1
    assert "no guide named 99-no-such-guide" in result.stderr
    assert not (tmp_path / "thumbnails").exists()
