"""
App review B19 pass 7: a CSV the parser cannot read is refused as such.

``read_csv`` let ``csv.Error`` escape — a cell over the module's 128 KiB field
limit, or a NUL byte — and it is not a ``ValueError``, so the upload route
answered a bare 500 "An unexpected error occurred" instead of saying what was
wrong with the file.
"""

import pytest

from app.services import historical_import_service, history_import_engine
from app.services.shift_history_import_service import read_csv

pytestmark = pytest.mark.unit


def test_an_oversized_cell_is_refused_with_a_reason():
    text = "date,member\n2026-01-01," + "x" * 200_000 + "\n"

    with pytest.raises(ValueError, match="could not be read as CSV"):
        read_csv(text)


def test_an_oversized_header_cell_is_refused_with_a_reason():
    with pytest.raises(ValueError, match="could not be read as CSV"):
        read_csv("x" * 200_000 + "\n")


def test_an_ordinary_file_still_reads():
    headers, rows = read_csv("date,member\n2026-01-01,Sam Ortiz\n")

    assert headers == ["date", "member"]
    assert rows == [(2, {"date": "2026-01-01", "member": "Sam Ortiz"})]


def test_blank_lines_do_not_shift_the_line_numbers():
    """Every message names a row by "Line N", which has to be the line the
    reader finds in the file."""
    text = "date,member\n2026-01-01,Sam\n\n,\n2026-01-02,Lee\n"

    assert [line for line, _ in read_csv(text)[1]] == [2, 5]
    assert [line for line, _ in historical_import_service.read_csv(text)[1]] == [2, 5]


@pytest.mark.parametrize(
    "reader", [historical_import_service.read_csv, history_import_engine.read_csv]
)
@pytest.mark.parametrize(
    "text",
    ["Last Name\n" + "x" * 200_000 + "\n", "x" * 200_000 + "\n"],
    ids=["cell", "header"],
)
def test_the_other_imports_refuse_an_unreadable_file_with_a_reason(reader, text):
    with pytest.raises(ValueError, match="could not be read as CSV"):
        reader(text)
