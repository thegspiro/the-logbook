"""The Reports page's Excel download: the CSV's columns as typed cells.

A workbook opened in Excel or Google Sheets must sort and sum a numeric column,
treat a calendar date as a date, and never run a cell as a formula -- openpyxl
stores any string beginning with "=" as one unless told otherwise.
"""

import io
import zipfile
from datetime import datetime

import pytest
from openpyxl import load_workbook

from app.services.report_export import render_report_xlsx
from app.services.report_tables import ExportColumn, ExportTable

pytestmark = pytest.mark.unit


def _table(rows, title="Member Roster", report_type="member_roster"):
    return ExportTable(
        report_type=report_type,
        title=title,
        columns=[
            ExportColumn("name", "First Name"),
            ExportColumn("hours", "Hours"),
            ExportColumn("joined", "Join Date"),
            ExportColumn("active", "Active"),
            ExportColumn("tags", "Tags"),
        ],
        rows=rows,
    )


def _sheet(content: bytes):
    return load_workbook(io.BytesIO(content)).active


def _sheet_xml(content: bytes) -> str:
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        return archive.read("xl/worksheets/sheet1.xml").decode("utf-8")


def test_the_header_is_the_tables_columns_bold_frozen_and_filterable():
    sheet = _sheet(render_report_xlsx(_table([{"name": "Ann"}, {"name": "Bo"}])))

    assert [c.value for c in sheet[1]] == [
        "First Name",
        "Hours",
        "Join Date",
        "Active",
        "Tags",
    ]
    assert all(c.font.bold for c in sheet[1])
    assert sheet.freeze_panes == "A2"
    assert sheet.auto_filter.ref == "A1:E3"
    assert sheet.title == "Member Roster"


def test_numbers_booleans_and_calendar_dates_are_typed_cells():
    sheet = _sheet(
        render_report_xlsx(
            _table(
                [
                    {
                        "name": "Ann",
                        "hours": 12.0,
                        "joined": "2024-03-05",
                        "active": True,
                        "tags": ["EMT", "Driver"],
                    },
                    {"name": "Bo", "hours": 7.5, "joined": None, "active": False},
                ]
            )
        )
    )

    first = [c.value for c in sheet[2]]
    assert first[0] == "Ann"
    assert first[1] == 12
    assert isinstance(first[1], int)
    # openpyxl reads a date cell back as a midnight datetime.
    assert first[2] == datetime(2024, 3, 5)
    assert sheet["C2"].number_format == "yyyy-mm-dd"
    assert first[3] is True
    assert first[4] == "EMT; Driver"
    assert [c.value for c in sheet[3]] == ["Bo", 7.5, None, False, None]


def test_a_date_shaped_value_that_is_not_a_date_stays_text():
    sheet = _sheet(render_report_xlsx(_table([{"joined": "2024-13-45"}])))

    assert sheet["C2"].value == "2024-13-45"
    assert sheet["C2"].data_type == "s"


@pytest.mark.parametrize(
    "hostile", ["=HYPERLINK(1)", "+1+1", "-2+3", "@SUM(A1)", "=cmd|' /C calc'!A0"]
)
def test_a_formula_shaped_value_is_stored_as_inert_text(hostile):
    content = render_report_xlsx(_table([{"name": hostile}]))
    sheet = _sheet(content)

    assert sheet["A2"].value == hostile
    assert sheet["A2"].data_type == "s"
    assert sheet["A2"].quotePrefix is True
    # The file itself must hold no formula element anywhere.
    assert "<f>" not in _sheet_xml(content)


def test_a_negative_number_is_a_number_not_neutralised_text():
    sheet = _sheet(render_report_xlsx(_table([{"hours": -5}])))

    assert sheet["B2"].value == -5
    assert sheet["B2"].data_type == "n"


def test_control_characters_are_dropped_rather_than_refusing_the_file():
    sheet = _sheet(render_report_xlsx(_table([{"name": "An\x00n\x07e\tB"}])))

    # Tab is legal XML and stays; NUL and BEL are not.
    assert sheet["A2"].value == "Anne\tB"


def test_an_empty_report_is_a_header_only_workbook():
    sheet = _sheet(render_report_xlsx(_table([])))

    assert sheet.max_row == 1
    assert sheet.auto_filter.ref == "A1:E1"


def test_a_sheet_name_obeys_excels_limits():
    sheet = _sheet(
        render_report_xlsx(
            _table([], title="Training: Q1/Q2 [draft] for the whole department?")
        )
    )

    assert len(sheet.title) <= 31
    for forbidden in "[]:*?/\\":
        assert forbidden not in sheet.title
    assert sheet.title.startswith("Training  Q1 Q2")


def test_a_title_made_only_of_forbidden_characters_falls_back():
    assert _sheet(render_report_xlsx(_table([], title="[]:*?"))).title == "Report"


def test_columns_are_sized_to_their_contents_within_bounds():
    sheet = _sheet(
        render_report_xlsx(_table([{"name": "x" * 300, "hours": 1, "tags": "ab"}]))
    )

    assert sheet.column_dimensions["A"].width == 60
    # "Hours" plus room for the filter button, above the floor of 8.
    assert sheet.column_dimensions["B"].width == 8
    assert sheet.column_dimensions["C"].width == 11


def test_the_workbook_is_attributed_to_the_application():
    workbook = load_workbook(
        io.BytesIO(render_report_xlsx(_table([], title="Event Attendance")))
    )

    assert workbook.properties.creator == "The Logbook"
    assert workbook.properties.title == "Event Attendance"
