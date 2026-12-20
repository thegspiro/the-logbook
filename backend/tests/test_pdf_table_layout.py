"""Table cells read cleanly when printed.

Three things a reader noticed on paper:

* an email address cut mid-word where the column ended
  ("example-departme / nt.org") — it now breaks at its ``@`` or a dot;
* a short column header such as "Member #" wrapped onto two lines;
* a band of a wide matrix (call types, training requirements) that ran onto
  the next page lost the label saying which band it was.
"""

from io import BytesIO
from typing import List

import pytest
from pypdf import PdfReader

from app.services.report_export import render_report_pdf
from app.services.report_tables import build_export_table
from app.utils.pdf_fonts import BODY_FONT
from app.utils.pdf_report_kit import fit_token
from tests import test_pdf_print_safety as safety

pytestmark = pytest.mark.unit

EMAIL = "alexandria10@example-department.org"


def _render(report_type: str, data) -> bytes:
    return render_report_pdf(
        build_export_table(report_type, data),
        org_name="Falls Church Volunteer Fire Department",
        logo=None,
        generated_at="2026-11-16 10:00 EST",
        generated_by="Chief Ames",
        parameters=[("Period", "2026-01-01 to 2026-06-30")],
    )


def _lines(pdf: bytes) -> List[str]:
    lines: List[str] = []
    for page in PdfReader(BytesIO(pdf)).pages:
        lines += page.extract_text().splitlines()
    return lines


@pytest.mark.parametrize(
    ("report_type", "data", "figures"),
    [
        (
            "admin_hours",
            {"summary": {"total_hours": 0.75, "total_entries": 3}},
            ["0.75 Total Hours"],
        ),
        (
            "annual_training",
            {
                "summary": {"total_combined_hours": 19.5},
                "entries": [
                    {"training_hours": 0.25, "shift_hours": 1.5},
                    {"training_hours": 2.25, "shift_hours": 3.5},
                ],
            },
            ["7.5 Total Hours"],
        ),
        (
            "training_summary",
            {"entries": [{}, {}]},
            ["2 Members Tracked"],
        ),
        (
            "compliance_status",
            {"not_applicable_count": 3, "overall_compliance_rate": 62.5},
            ["3 Not Applicable", "62.5% Overall Program Progress"],
        ),
        (
            "event_attendance",
            {"events": [{"attended": 4}, {"attended": 5}]},
            ["9 Total Attended"],
        ),
        (
            "pipeline_overview",
            {
                "rejected_count": 3,
                "withdrawn_count": 4,
                "on_hold_count": 5,
                "avg_days_to_convert": 6.5,
            },
            ["3 Rejected", "4 Withdrawn", "5 On Hold", "6.5 Avg Days to Convert"],
        ),
    ],
)
def test_pdf_prints_the_report_dialogs_headline_figures(report_type, data, figures):
    text = "".join("".join(_lines(_render(report_type, data))).split())
    for figure in figures:
        assert "".join(figure.split()) in text


def test_program_progress_omits_not_applicable_when_everyone_is_graded():
    lines = _lines(
        _render(
            "compliance_status",
            {"not_applicable_count": 0, "overall_compliance_rate": 91.5},
        )
    )
    assert "NotApplicable" not in "".join("".join(lines).split())


def test_a_long_address_breaks_after_its_punctuation():
    markup = fit_token(EMAIL, 70, BODY_FONT, 8.5)
    pieces = markup.split("<br/>")
    assert len(pieces) > 1
    assert "".join(pieces) == EMAIL
    for piece in pieces[:-1]:
        assert piece[-1] in "@.-", pieces


def test_a_value_that_fits_is_left_alone_and_escaped():
    assert fit_token("A & B", 500, BODY_FONT, 8.5) == "A &amp; B"


def test_roster_emails_are_never_cut_mid_word():
    pdf = _render("member_roster", safety._ROSTER)
    cut = [
        line
        for line in _lines(pdf)
        if "example" in line or "@" in line
        if not line.rstrip().endswith(("@", ".", "-", ".org"))
        and not line.rstrip().endswith("org")
    ]
    assert cut == []


def test_a_short_header_stays_on_one_line():
    pdf = _render("member_roster", safety._ROSTER)
    assert any(text.strip() == "Member #" for *_rest, text in safety._runs(pdf))


def test_a_band_continued_on_the_next_page_keeps_its_label():
    pdf = _render("call_volume", safety._CALLS)
    pages = PdfReader(BytesIO(pdf)).pages
    assert len(pages) > 2
    labels = [
        [line for line in page.extract_text().splitlines() if "Call types" in line]
        for page in pages
    ]
    # The first band starts on page 1 and runs onto page 2, where its label
    # is printed again above the repeated header.
    assert any("Call types 1–9 of 14" in line for line in labels[0])
    assert any("Call types 1–9 of 14" in line for line in labels[1])


def test_a_row_taller_than_a_page_continues_on_the_next():
    # A member's list of the events that counted toward a requirement can
    # run past a page; the row used to fail the whole PDF with a LayoutError.
    titles = "; ".join(
        f"Weekly drill {i} at Station {i % 4} with a long descriptive title"
        for i in range(400)
    )
    pdf = _render(
        "event_requirements",
        {
            "summary": {"requirements": 1, "members": 1, "met": 1, "not_met": 0},
            "entries": [
                {
                    "member_name": "Pat Doe",
                    "requirement_name": "Drills",
                    "period_start": "2026-01-01",
                    "period_end": "2026-12-31",
                    "attended_count": 400,
                    "target": 40,
                    "status_label": "Met",
                    "events_text": titles,
                }
            ],
        },
    )

    text = "\n".join(_lines(pdf))
    assert len(PdfReader(BytesIO(pdf)).pages) > 1
    assert "Weekly drill 399" in text.replace("\n", " ")
