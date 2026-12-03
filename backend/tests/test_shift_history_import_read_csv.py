"""
App review B19 pass 7: a CSV the parser cannot read is refused as such.

``read_csv`` let ``csv.Error`` escape — a cell over the module's 128 KiB field
limit, or a NUL byte — and it is not a ``ValueError``, so the upload route
answered a bare 500 "An unexpected error occurred" instead of saying what was
wrong with the file.
"""

import pytest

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
    assert rows == [{"date": "2026-01-01", "member": "Sam Ortiz"}]
