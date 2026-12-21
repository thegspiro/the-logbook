"""
Pre-meeting package layout: the same letterhead as the ballot and the
certified results, page numbers on every page, and table text printed as
written rather than as escape codes.

Plain table cells print their text literally, so the old renderer's escaped
values reached the page as "&gt;50%"; values now go in wrapping paragraphs
that are escaped once.
"""

import base64
from datetime import datetime
from io import BytesIO

import pytest
from PIL import Image
from pypdf import PdfReader

from app.utils.pre_meeting_package_pdf import render_pre_meeting_package_pdf

pytestmark = pytest.mark.unit


def _data(**election):
    return {
        "election": {
            "title": "Annual Election",
            "voting_method": "simple_majority",
            "victory_condition": "majority",
            **election,
        },
        "meeting": {
            "title": "Q&A <Town Hall>",
            "meeting_type": "Business",
            "date_display": "August 1, 2026",
            "location": "Station 1",
        },
        "ballot_items": [
            {"id": "chief", "title": "Fire Chief", "position": "Chief"},
        ],
        "candidates": [{"name": "Casey Cole", "position": "Chief"}],
        "roster": {
            "total_members": 2,
            "total_eligible": 2,
            "eligible": [
                {"full_name": "Casey Cole", "membership_type": "active"},
                {"full_name": "Drew Dunn", "membership_type": "life"},
            ],
        },
    }


def _meta(**extra):
    return {
        "org_name": "Test FD",
        "generated_at": datetime(2026, 10, 17, 9, 0),
        **extra,
    }


def _logo_uri() -> str:
    image = Image.new("RGBA", (64, 32), (153, 27, 27, 255))
    out = BytesIO()
    image.save(out, format="PNG")
    return "data:image/png;base64," + base64.b64encode(out.getvalue()).decode()


def _reader(data=None, **meta) -> PdfReader:
    buf = render_pre_meeting_package_pdf(data or _data(), _meta(**meta))
    return PdfReader(BytesIO(buf.getvalue()))


def _text(reader: PdfReader) -> str:
    return " ".join(" ".join(page.extract_text().split()) for page in reader.pages)


def _image_count(reader: PdfReader) -> int:
    return sum(len(page.images) for page in reader.pages)


def test_letterhead_names_the_department_and_document():
    text = _text(_reader())
    assert "Test FD" in text
    assert "PRE-MEETING PACKAGE" in text
    assert "Annual Election" in text
    assert "Generated October 17, 2026 at 09:00 AM" in text


def test_logo_is_drawn_in_the_letterhead():
    # Page 1 only: later pages repeat the logo in their running header.
    assert len(_reader(logo=_logo_uri()).pages[0].images) == 1


@pytest.mark.parametrize(
    "logo", [None, "", "https://example.com/logo.png", "data:image/png;base64,x"]
)
def test_missing_or_unusable_logo_still_renders(logo):
    reader = _reader(logo=logo)
    assert _image_count(reader) == 0
    assert "PRE-MEETING PACKAGE" in _text(reader)


def test_table_values_print_as_written_not_as_escape_codes():
    text = _text(_reader())
    assert "Majority (>50% of votes cast)" in text
    assert "Q&A <Town Hall>" in text
    assert "&gt;" not in text
    assert "&amp;" not in text


def test_every_page_is_numbered_and_names_the_election():
    data = _data()
    data["roster"]["eligible"] = [
        {"full_name": f"Member {n}", "membership_type": "active"} for n in range(80)
    ]
    reader = _reader(data)
    assert len(reader.pages) > 1
    for number, page in enumerate(reader.pages, start=1):
        assert (
            f"Pre-Meeting Package · Annual Election · Page {number}"
            in page.extract_text()
        )


def _pages(data, **kwargs) -> list[str]:
    buf = render_pre_meeting_package_pdf(data, _meta(), **kwargs)
    return [
        " ".join(page.extract_text().split())
        for page in PdfReader(BytesIO(buf.getvalue())).pages
    ]


def test_a_voter_list_names_its_section_on_each_page_it_runs_onto():
    # The lists under Voter Eligibility run for pages, and each page is
    # handed round loose: a page of names has to say what the names are.
    data = _data()
    data["roster"]["eligible"] = [
        {"full_name": f"Member {n}", "membership_type": "active"} for n in range(150)
    ]
    data["roster"]["ineligible"] = [
        {"full_name": f"Out {n}", "reason": "Dues unpaid"} for n in range(150)
    ]
    pages = _pages(data, include_ineligibility_detail=True)
    start = next(n for n, page in enumerate(pages) if "Active members" in page)

    assert len(pages) > start + 4
    assert "Voter Eligibility (continued)" not in pages[start]
    for page in pages[start + 1 :]:
        assert "Voter Eligibility (continued)" in page


def test_the_ballot_preview_names_itself_on_each_page_it_runs_onto():
    data = _data()
    data["ballot_items"] = [
        {
            "id": f"item{n}",
            "title": f"Item {n}",
            "position": f"Office {n}",
            "description": "What this office does. " * 40,
        }
        for n in range(6)
    ]
    data["candidates"] = [
        {"name": f"Cand {n}", "position": f"Office {n}", "statement": "Serve. " * 90}
        for n in range(6)
    ]
    pages = _pages(data)
    start = next(n for n, page in enumerate(pages) if "Ballot Preview (6" in page)
    end = next(n for n, page in enumerate(pages) if "6. Item 5" in page)

    assert end > start
    for page in pages[start + 1 : end + 1]:
        assert "Ballot Preview (continued)" in page


def test_a_package_that_fits_its_pages_is_not_marked_continued():
    assert "(continued)" not in _text(_reader())


def test_two_thirds_prints_its_name_and_no_stale_percentage():
    # A two-thirds bar is an exact fraction. A percentage left over from an
    # earlier supermajority choice is not its bar and must not print as one.
    data = _data(victory_condition="two_thirds", victory_percentage=67)
    data["ballot_items"].append(
        {
            "id": "bylaws",
            "title": "Bylaw Amendment",
            "vote_type": "approval",
            "victory_condition": "two_thirds",
            "victory_percentage": 67,
        }
    )
    text = _text(_reader(data))
    assert "Two-thirds of votes cast" in text
    assert "Passes by: Two-thirds of votes cast" in text
    assert "67%" not in text


def test_a_supermajority_still_prints_its_percentage():
    data = _data(victory_condition="supermajority", victory_percentage=75)
    assert "Supermajority (75%)" in _text(_reader(data))


def _long_roster(items: int = 0):
    data = _data()
    data["roster"]["eligible"] = [
        {"full_name": f"Member {n}", "membership_type": "active"} for n in range(150)
    ]
    data["roster"]["items"] = [
        {"title": f"Question {n}", "eligible_count": 150} for n in range(items)
    ]
    return data


def test_a_voter_list_longer_than_a_page_starts_under_the_figures():
    # The list was kept whole with its subheading, so one longer than a page
    # was sent to the next page and left most of this one empty.
    pages = _pages(_long_roster())
    start = next(page for page in pages if "Active members" in page)

    assert "Eligible Voters (150)" in start
    assert "Member 0 " in start


@pytest.mark.parametrize("items", range(0, 30, 2))
def test_a_voter_list_subheading_is_never_left_at_the_foot_of_a_page(items):
    # Wherever the list starts, its subheading has the first names under it.
    pages = _pages(_long_roster(items))
    start = next(page for page in pages if "Eligible Voters (150)" in page)

    assert "Member 2 " in start


@pytest.mark.parametrize("lines", range(40, 60, 3))
def test_a_long_agenda_prints_to_its_last_line(lines):
    # An agenda near a page long is one paragraph. Under a continued heading
    # a page holds less, and a paragraph that cannot break fails the build.
    data = _data()
    data["meeting"]["agenda"] = "\n".join(f"agenda{n}" for n in range(lines))

    assert f"agenda{lines - 1}" in _text(_reader(data))


@pytest.mark.parametrize("lines", range(40, 60, 3))
def test_a_long_item_description_prints_to_its_last_word(lines):
    data = _data()
    data["ballot_items"][0]["description"] = " ".join(["word"] * lines * 18) + " end"

    assert "word end" in _text(_reader(data))


@pytest.mark.parametrize("voters", range(0, 40, 2))
def test_an_override_subheading_stays_with_a_long_first_row(voters):
    # The room a list needs to start is measured, not assumed: one override
    # with a long reason is taller than three short rows.
    data = _data()
    data["roster"]["eligible"] = [
        {"full_name": f"Member {n}", "membership_type": "active"} for n in range(voters)
    ]
    data["roster"]["overrides"] = [
        {"full_name": "Pat Quinn", "reason": "why " * 120, "overridden_by_name": "A"}
    ]
    pages = _pages(data, include_ineligibility_detail=True)
    start = next(page for page in pages if "Eligibility Overrides (1)" in page)

    assert "Pat Quinn why why" in start
