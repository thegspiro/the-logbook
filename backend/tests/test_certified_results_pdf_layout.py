"""
Certified-results layout: the same letterhead as the paper ballot, page
numbers on every page, and nothing the restyle dropped from the record.

The results document used a dark filled header row and amber warnings,
neither of which survives a black-and-white copier. It now shares the
ballot's grayscale letterhead and section bands (``election_pdf_style``).
"""

import base64
from io import BytesIO

import pytest
from PIL import Image
from pypdf import PdfReader

from app.utils.certified_results_pdf import render_certified_results_pdf

pytestmark = pytest.mark.unit


def _data(**election):
    return {
        "election": {
            "title": "Annual Election",
            "closed_display": "2026-10-16 21:00",
            "closed_by_display": "Alice Anderson",
            "tie_policy": "runoff",
            **election,
        },
        "results": {
            "total_eligible_voters": 20,
            "total_votes": 12,
            "voter_turnout_percentage": 60.0,
            "results_by_position": [
                {
                    "position": "Chief",
                    "candidates": [
                        {
                            "candidate_name": "Casey Cole",
                            "vote_count": 8,
                            "percentage": 66.7,
                            "is_winner": True,
                        },
                        {
                            "candidate_name": "Drew Dunn",
                            "vote_count": 4,
                            "percentage": 33.3,
                        },
                    ],
                },
                {
                    "position": "Captain",
                    "is_tie": True,
                    "candidates": [
                        {
                            "candidate_name": "Pat Quinn",
                            "vote_count": 6,
                            "percentage": 50.0,
                            "is_tied": True,
                        },
                        {
                            "candidate_name": "Sam Rivera",
                            "vote_count": 6,
                            "percentage": 50.0,
                            "is_tied": True,
                        },
                    ],
                },
            ],
        },
        "stats": {"electronic_votes": 10, "manual_votes": 2},
        "batches": [
            {
                "status": "pending",
                "total_ballots": 2,
                "recorded_by_name": "Bob Brown",
                "attester_names": [],
            }
        ],
        "integrity": {"integrity_status": "PASS", "total_votes": 12},
    }


def _logo_uri() -> str:
    image = Image.new("RGBA", (64, 32), (153, 27, 27, 255))
    out = BytesIO()
    image.save(out, format="PNG")
    return "data:image/png;base64," + base64.b64encode(out.getvalue()).decode()


def _render(data=None, **meta) -> PdfReader:
    buf = render_certified_results_pdf(
        data or _data(), {"org_name": "Test FD", "generated_at": "today", **meta}
    )
    return PdfReader(BytesIO(buf.getvalue()))


def _text(reader: PdfReader) -> str:
    return "\n".join(page.extract_text() for page in reader.pages)


def _image_count(reader: PdfReader) -> int:
    return sum(len(page.images) for page in reader.pages)


def test_letterhead_names_the_department_and_document():
    text = _text(_render())
    assert "Test FD" in text
    assert "CERTIFIED ELECTION RESULTS" in text
    assert "Annual Election" in text
    assert "Election closed 2026-10-16 21:00 by Alice Anderson" in text


def test_logo_is_drawn_in_the_letterhead():
    # Page 1 only: later pages repeat the logo in their running header.
    assert len(_render(logo=_logo_uri()).pages[0].images) == 1


@pytest.mark.parametrize(
    "logo", [None, "", "https://example.com/logo.png", "data:image/png;base64,x"]
)
def test_missing_or_unusable_logo_still_renders(logo):
    reader = _render(logo=logo)
    assert _image_count(reader) == 0
    assert "CERTIFIED ELECTION RESULTS" in _text(reader)


def test_every_page_is_numbered_and_names_the_election():
    # Enough contests to run past one page.
    data = _data()
    data["results"]["results_by_position"] *= 6
    reader = _render(data)
    assert len(reader.pages) > 1
    for number, page in enumerate(reader.pages, start=1):
        assert (
            f"Certified Election Results · Annual Election · Page {number}"
            in page.extract_text()
        )


def test_record_content_survives_the_restyle():
    # Table cells now wrap rather than overflow, so a long status can break
    # across lines in the extracted text.
    text = " ".join(_text(_render()).split())
    for expected in (
        "Results — Chief",
        "Casey Cole",
        "WINNER",
        "TIED",
        "UNRESOLVED TIE for Captain",
        "NEVER ATTESTED — excluded from results",
        "PASS",
        "President",
        "Secretary",
    ):
        assert expected in text, expected


def test_revisions_print_before_the_results():
    data = _data(revisions_display=["Results revised by Alice: a vote was voided"])
    text = _text(_render(data))
    assert text.index("Results revised by Alice") < text.index("Results — Chief")


def test_the_vote_total_is_labelled_votes_not_ballots():
    """W50-76: ``total_votes`` counts votes, one per race a ballot marked, so
    "Ballots cast 11" overstated a 3-ballot election. It reads Votes cast."""
    text = _text(_render())
    assert "Votes cast" in text
    assert "Ballots cast" not in text


def test_a_results_table_names_its_contest_on_each_page_it_runs_onto():
    # These pages are filed and handed round loose. A page that begins
    # part-way through a table of candidates has to say which contest's.
    data = _data()
    data["results"]["results_by_position"][0]["candidates"] = [
        {"candidate_name": f"Cand {n}", "vote_count": n, "percentage": 1.0}
        for n in range(120)
    ]
    pages = [page.extract_text() for page in _render(data).pages]
    carrying = [page for page in pages if "Cand 119" in page or "Cand 60" in page]

    assert len(carrying) == 2
    for page in carrying:
        assert "Results — Chief (continued)" in page
    # The page the table starts on has the heading as it always was.
    start = next(page for page in pages if "Cand 0 " in page)
    assert "(continued)" not in start


def test_a_section_that_fits_its_page_is_not_marked_continued():
    assert "(continued)" not in _text(_render())


def test_batch_ballots_column_prints_the_attested_sheet_count():
    """A batch's ``total_ballots`` sums every race's tally, so a four-sheet
    batch over three offices printed "Ballots 11". The Ballots column is the
    attested sheet count; the vote total sits beside it as Votes."""
    data = _data()
    data["batches"] = [
        {
            "status": "confirmed",
            "ballots_cast": 4,
            "total_ballots": 11,
            "recorded_by_name": "Bob Brown",
            "attester_names": ["Alice Anderson"],
        }
    ]
    text = _text(_render(data))
    section = text[text.index("Paper-Ballot Batches") :]
    assert "Votes" in section
    row = section[section.index("Confirmed") : section.index("Bob Brown")]
    assert row.split() == ["Confirmed", "4", "11"]


def test_batch_without_an_attested_count_prints_a_dash_for_ballots():
    data = _data()
    data["batches"][0]["ballots_cast"] = None
    text = _text(_render(data))
    section = text[text.index("Paper-Ballot Batches") :]
    start = section.index("from results") + len("from results")
    row = section[start : section.index("Bob Brown")]
    assert row.split() == ["—", "2"]


def test_void_reason_ending_in_a_full_stop_is_not_doubled():
    data = _data()
    data["integrity"]["voids"] = [
        {"count": 1, "voided_by_name": "Alice Anderson", "reason": "Cast twice."}
    ]
    text = _text(_render(data))
    assert "Cast twice. Voided votes are kept" in " ".join(text.split())
    assert "Cast twice.." not in text
