"""Tests for place_videos.py, against a throwaway repository tree."""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

import pytest

_SPEC = importlib.util.spec_from_file_location(
    "place_videos", Path(__file__).resolve().parent.parent / "place_videos.py"
)
assert _SPEC
assert _SPEC.loader
pv = importlib.util.module_from_spec(_SPEC)
sys.modules["place_videos"] = pv
_SPEC.loader.exec_module(pv)

PAGE = """# Member ID Cards

Intro.

## Managing cards

Cards are managed here.

## Tap log

Every tap.
"""

SITE = """# Videos

Video walkthroughs are on their way.
"""


def _video(root: Path, kind: str, vid: str, title: str, series: str) -> None:
    folder = root / "video-production" / kind / vid
    folder.mkdir(parents=True)
    (folder / "shots.json").write_text(
        json.dumps(
            {
                "title": title,
                "series": series,
                "script": f"docs/youtube-scripts/{series}.md — CHAPTER 1",
            }
        )
    )


@pytest.fixture
def repo(tmp_path: Path) -> Path:
    _video(tmp_path, "guides", "03-admin-15-id-cards", "Managing ID Cards", "IT")
    _video(tmp_path, "shorts", "8bo-new-badge-code", "Your Badge [New]", "Tips")
    (tmp_path / "wiki").mkdir()
    (tmp_path / "wiki" / "Member-ID-Cards.md").write_text(PAGE)
    (tmp_path / "docs").mkdir()
    (tmp_path / "docs-site" / "content").mkdir(parents=True)
    (tmp_path / "docs-site" / "content" / "videos.md").write_text(SITE)
    _placements(
        tmp_path,
        {
            "03-admin-15-id-cards": [
                {"file": "wiki/Member-ID-Cards.md", "heading": "## Managing cards"}
            ],
            "8bo-new-badge-code": [
                {"file": "wiki/Member-ID-Cards.md", "heading": "## Managing cards"},
                {"file": "wiki/Member-ID-Cards.md", "heading": "## Tap log"},
            ],
        },
    )
    return tmp_path


def _placements(root: Path, data: dict) -> None:
    (root / "video-production" / "placements.json").write_text(json.dumps(data))


def _links(root: Path, rows: str) -> None:
    (root / "video-production" / "youtube-links.csv").write_text(
        "file,youtube\n" + rows
    )


def _page(root: Path) -> str:
    return (root / "wiki" / "Member-ID-Cards.md").read_text()


def test_markers_go_under_their_headings_named_by_file(repo: Path) -> None:
    pv.run(repo, check=False)
    assert _page(repo) == (
        "# Member ID Cards\n\nIntro.\n\n## Managing cards\n\n"
        "<!-- video: 03-admin-15-id-cards.mp4 -->\n<!-- /video -->\n\n"
        "<!-- video: 8bo-new-badge-code-vertical.mp4 -->\n<!-- /video -->\n\n"
        "Cards are managed here.\n\n## Tap log\n\n"
        "<!-- video: 8bo-new-badge-code-vertical.mp4 -->\n<!-- /video -->\n\n"
        "Every tap.\n"
    )


def test_a_second_run_changes_nothing(repo: Path) -> None:
    pv.run(repo, check=False)
    first = _page(repo)
    assert pv.run(repo, check=True) == []
    pv.run(repo, check=False)
    assert _page(repo) == first


def test_check_reports_a_stale_page_without_writing_it(repo: Path) -> None:
    assert "wiki/Member-ID-Cards.md" in pv.run(repo, check=True)
    assert _page(repo) == PAGE


def test_a_link_fills_every_marker_for_that_file(repo: Path) -> None:
    _links(
        repo,
        "03-admin-15-id-cards.mp4,https://www.youtube.com/watch?v=AbCdEfGhIjK&t=4\n"
        "8bo-new-badge-code-horizontal.mp4,https://youtube.com/shorts/ZyXwVuTsRqP\n",
    )
    pv.run(repo, check=False)
    page = _page(repo)
    assert (
        "<!-- video: 03-admin-15-id-cards.mp4 -->\n\n"
        "> **Video:** [Managing ID Cards](https://www.youtube.com/watch?v=AbCdEfGhIjK)"
        "\n\n<!-- /video -->"
    ) in page
    short = (
        "> **Short:** [Your Badge \\[New\\]]"
        "(https://www.youtube.com/shorts/ZyXwVuTsRqP)"
    )
    assert page.count(short) == 2


def test_relinking_replaces_the_old_link(repo: Path) -> None:
    _links(repo, "03-admin-15-id-cards,AbCdEfGhIjK\n")
    pv.run(repo, check=False)
    _links(repo, "03-admin-15-id-cards,https://youtu.be/NewNewNew11\n")
    pv.run(repo, check=False)
    assert "AbCdEfGhIjK" not in _page(repo)
    assert _page(repo).count("NewNewNew11") == 1


def test_a_removed_placement_removes_its_marker(repo: Path) -> None:
    pv.run(repo, check=False)
    _placements(repo, {})
    pv.run(repo, check=False)
    assert _page(repo) == PAGE


def test_catalog_lists_every_file_and_its_placements(repo: Path) -> None:
    _links(repo, "8bo-new-badge-code,ZyXwVuTsRqP\n")
    pv.run(repo, check=False)
    catalog = (repo / "docs" / "VIDEOS.md").read_text()
    assert "- `03-admin-15-id-cards.mp4`: Managing ID Cards" in catalog
    assert (
        "  - Placed in [Member-ID-Cards.md](../wiki/Member-ID-Cards.md) › Tap log"
        in catalog
    )
    assert "  - YouTube: [`ZyXwVuTsRqP`](https://youtu.be/ZyXwVuTsRqP)" in catalog
    assert "2 videos, 1 with a link." in catalog


def test_catalog_shows_which_generated_files_are_uploaded(repo: Path) -> None:
    _links(repo, "8bo-new-badge-code,ZyXwVuTsRqP\n")
    pv.run(repo, check=False)
    catalog = (repo / "docs" / "VIDEOS.md").read_text()
    status = catalog.split("## Generated so far\n", 1)[1].split("\n## ", 1)[0]
    assert "- [ ] `03-admin-15-id-cards.mp4`: Managing ID Cards\n" in status
    assert (
        "- [x] `8bo-new-badge-code-vertical.mp4`: Your Badge [New]"
        " ([`ZyXwVuTsRqP`](https://youtu.be/ZyXwVuTsRqP))\n"
    ) in status


@pytest.mark.parametrize("video_id", ["_mSMqeXZKQU", "PAQM-Ibk_Gk", "ZyXwVuTsRqP"])
def test_catalog_writes_an_id_as_code_so_prettier_leaves_it(
    repo: Path, video_id: str
) -> None:
    # As plain text an id's "_" was escaped or unescaped by Prettier
    # depending on its neighbours, and --check then called the catalog stale.
    _links(repo, f"8bo-new-badge-code,{video_id}\n")
    pv.run(repo, check=False)
    catalog = (repo / "docs" / "VIDEOS.md").read_text()
    assert f"([`{video_id}`](https://youtu.be/{video_id}))\n" in catalog
    assert f"  - YouTube: [`{video_id}`](https://youtu.be/{video_id})\n" in catalog


def test_site_page_embeds_only_linked_videos_and_keeps_its_intro(repo: Path) -> None:
    pv.run(repo, check=False)
    site = (repo / "docs-site" / "content" / "videos.md").read_text()
    assert site.startswith(SITE)
    assert "!youtube" not in site
    _links(repo, "8bo-new-badge-code,ZyXwVuTsRqP\n")
    pv.run(repo, check=False)
    site = (repo / "docs-site" / "content" / "videos.md").read_text()
    assert site.startswith(SITE)
    assert "!youtube-short ZyXwVuTsRqP Your Badge [New]" in site
    assert site.count(pv.SITE_BEGIN) == 1


def test_site_page_puts_one_blank_line_between_series(repo: Path) -> None:
    # The commit hook's prettier collapses a second blank line, which would leave
    # the committed page failing --check.
    _links(
        repo,
        "03-admin-15-id-cards.mp4,AbCdEfGhIjK\n"
        "8bo-new-badge-code-vertical.mp4,ZyXwVuTsRqP\n",
    )
    pv.run(repo, check=False)
    site = (repo / "docs-site" / "content" / "videos.md").read_text()
    assert "Managing ID Cards\n\n## Tips\n\n!youtube-short" in site
    assert "\n\n\n" not in site


@pytest.mark.parametrize(
    "value",
    ["not-an-id", "https://evil.example/watch?v=", "AbCdEfGhIj", "<script>xx>"],
)
def test_a_malformed_youtube_id_is_refused(value: str) -> None:
    with pytest.raises(pv.PlacementError):
        pv.youtube_id(value)


def test_an_unknown_file_in_the_links_is_refused(repo: Path) -> None:
    _links(repo, "no-such-video.mp4,AbCdEfGhIjK\n")
    with pytest.raises(pv.PlacementError, match="no video named"):
        pv.run(repo, check=False)


def test_a_links_file_without_its_columns_is_refused(repo: Path) -> None:
    # A file exported with another header would otherwise read as empty and
    # strip every link already placed.
    (repo / "video-production" / "youtube-links.csv").write_text(
        "file;youtube\n03-admin-15-id-cards.mp4;AbCdEfGhIjK\n"
    )
    with pytest.raises(pv.PlacementError, match="expected the columns"):
        pv.run(repo, check=False)


def test_a_header_only_links_file_is_accepted(repo: Path) -> None:
    _links(repo, "")
    pv.run(repo, check=False)


def test_two_uploads_for_one_video_are_refused(repo: Path) -> None:
    _links(
        repo,
        "8bo-new-badge-code-vertical.mp4,AbCdEfGhIjK\n"
        "8bo-new-badge-code-horizontal.mp4,ZyXwVuTsRqP\n",
    )
    with pytest.raises(pv.PlacementError, match="line 2"):
        pv.run(repo, check=False)


def test_the_same_upload_named_twice_is_accepted(repo: Path) -> None:
    _links(
        repo,
        "8bo-new-badge-code-vertical.mp4,AbCdEfGhIjK\n"
        "8bo-new-badge-code,https://youtube.com/shorts/AbCdEfGhIjK\n",
    )
    pv.run(repo, check=False)
    assert "shorts/AbCdEfGhIjK" in _page(repo)


def test_a_missing_heading_is_refused(repo: Path) -> None:
    _placements(
        repo,
        {
            "03-admin-15-id-cards": [
                {"file": "wiki/Member-ID-Cards.md", "heading": "## Gone"}
            ]
        },
    )
    with pytest.raises(pv.PlacementError, match="not found"):
        pv.run(repo, check=False)


def test_a_repeated_heading_is_refused(repo: Path) -> None:
    (repo / "wiki" / "Member-ID-Cards.md").write_text(PAGE + "\n## Tap log\n")
    with pytest.raises(pv.PlacementError, match="found 2 times"):
        pv.run(repo, check=False)


@pytest.mark.parametrize(
    "file", ["frontend/src/App.tsx", "../outside.md", "docs/../README.md"]
)
def test_a_placement_outside_docs_and_wiki_is_refused(repo: Path, file: str) -> None:
    _placements(repo, {"03-admin-15-id-cards": [{"file": file, "heading": "# X"}]})
    with pytest.raises(pv.PlacementError, match="not a docs/ or wiki/ page"):
        pv.run(repo, check=False)


def test_an_overview_is_listed_apart_from_the_lesson_series(repo: Path) -> None:
    folder = repo / "video-production" / "overviews" / "overview-home-page"
    folder.mkdir(parents=True)
    (folder / "shots.json").write_text(json.dumps({"title": "In two minutes"}))
    links = repo / "video-production" / "youtube-links.csv"
    links.write_text("file,youtube\noverview-home-page.mp4,AAAAAAAAAAA\n")

    pv.run(repo, check=False)

    text = (repo / "docs" / "VIDEOS.md").read_text()
    listed = text.split("## Overview\n")[1].split("\n## ")[0]
    assert "`overview-home-page.mp4`: In two minutes" in listed
    assert "03-admin-15-id-cards" not in listed
    site = (repo / "docs-site" / "content" / "videos.md").read_text()
    # A wide video, so the site's 16:9 player and not the Short's.
    assert "## Overview\n\n!youtube AAAAAAAAAAA In two minutes" in site
