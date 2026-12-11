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

from app.services.report_export import XLSX_DATE_COLUMNS, render_report_xlsx
from app.services.report_tables import ExportColumn, ExportTable, export_spec

pytestmark = pytest.mark.unit


def _table(rows, title="Member Roster", report_type="member_roster"):
    return ExportTable(
        report_type=report_type,
        title=title,
        columns=[
            ExportColumn("name", "First Name"),
            ExportColumn("hours", "Hours"),
            ExportColumn("joined_date", "Join Date"),
            ExportColumn("active", "Active"),
            ExportColumn("tags", "Tags"),
            ExportColumn("membership_number", "Member #"),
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
        "Member #",
    ]
    assert all(c.font.bold for c in sheet[1])
    assert sheet.freeze_panes == "A2"
    assert sheet.auto_filter.ref == "A1:F3"
    assert sheet.title == "Member Roster"


def test_numbers_booleans_and_calendar_dates_are_typed_cells():
    sheet = _sheet(
        render_report_xlsx(
            _table(
                [
                    {
                        "name": "Ann",
                        "hours": 12.0,
                        "joined_date": "2024-03-05",
                        "active": True,
                        "tags": ["EMT", "Driver"],
                    },
                    {"name": "Bo", "hours": 7.5, "joined_date": None, "active": False},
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
    assert [c.value for c in sheet[3]] == ["Bo", 7.5, None, False, None, None]


def test_a_date_shaped_value_that_is_not_a_date_stays_text():
    sheet = _sheet(render_report_xlsx(_table([{"joined_date": "2024-13-45"}])))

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
    assert sheet.auto_filter.ref == "A1:F1"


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


def test_a_date_shaped_identifier_stays_text_beside_a_real_date():
    sheet = _sheet(
        render_report_xlsx(
            _table([{"joined_date": "2026-01-05", "membership_number": "2026-01-05"}])
        )
    )

    assert sheet["C2"].value == datetime(2026, 1, 5)
    assert sheet["F2"].value == "2026-01-05"
    assert sheet["F2"].data_type == "s"


def test_an_event_title_that_reads_as_a_date_stays_text():
    table = ExportTable(
        report_type="event_attendance",
        title="Event Attendance",
        columns=[
            ExportColumn("event_title", "Event"),
            ExportColumn("event_date", "Date"),
        ],
        rows=[{"event_title": "2026-07-04", "event_date": "2026-07-04"}],
    )
    sheet = _sheet(render_report_xlsx(table))

    assert sheet["A2"].value == "2026-07-04"
    assert sheet["B2"].value == datetime(2026, 7, 4)


def test_every_date_column_named_is_a_column_of_the_contract():
    contract_keys = {
        column["key"] for spec in export_spec().values() for column in spec["columns"]
    }

    assert XLSX_DATE_COLUMNS <= contract_keys


@pytest.mark.parametrize("reserved", ["History", "HISTORY", " history "])
def test_excels_reserved_sheet_name_falls_back(reserved):
    assert _sheet(render_report_xlsx(_table([], title=reserved))).title == "Report"


@pytest.mark.parametrize(
    ("title", "expected"),
    [
        ("'Quarterly'", "Quarterly"),
        ("O'Brien's roster", "O'Brien's roster"),
        ("'", "Report"),
        ("Roster for the department, 2026'", "Roster for the department, 2026"),
    ],
)
def test_a_sheet_name_never_starts_or_ends_with_an_apostrophe(title, expected):
    assert _sheet(render_report_xlsx(_table([], title=title))).title == expected


def test_a_control_character_in_the_title_does_not_refuse_the_file():
    # A saved report's name is any text up to 255 characters, and it is the
    # workbook's title and sheet name. openpyxl refused the whole file on one
    # control character there, so the download answered 500 (RPT2-76).
    content = render_report_xlsx(_table([{"name": "Ann"}], title="Q1\x0broster\x01"))
    workbook = load_workbook(io.BytesIO(content))

    assert workbook.active.title == "Q1roster"
    assert workbook.properties.title == "Q1roster"


def test_a_control_character_in_a_header_does_not_refuse_the_file():
    # Call Volume's columns are the department's own call-type labels.
    table = ExportTable(
        report_type="call_volume",
        title="Call Volume",
        columns=[ExportColumn("date", "Date"), ExportColumn("type_x", "Fire\x07")],
        rows=[{"date": "2026-01-05", "type_x": 2}],
    )

    sheet = _sheet(render_report_xlsx(table))

    assert [c.value for c in sheet[1]] == ["Date", "Fire"]
    assert sheet["B2"].value == 2


@pytest.mark.parametrize("value", [float("nan"), float("inf"), float("-inf")])
def test_a_non_finite_number_is_a_blank_cell_not_a_corrupt_one(value):
    # openpyxl writes NaN as an empty numeric value, which Excel reports as a
    # damaged file and offers to repair.
    content = render_report_xlsx(_table([{"name": "Ann", "hours": value}]))

    assert _sheet(content)["B2"].value is None
    assert '<c r="B2" t="n"><v></v></c>' not in _sheet_xml(content)
    assert "inf" not in _sheet_xml(content).lower()
