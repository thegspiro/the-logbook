"""A training CSV upload is checked whole, but its rows are not all held.

The upload is read through once to catch a malformed file before anything
is matched or saved, and then row by row. Keeping every parsed row instead
cost about 25 times the file's size: an 8 MB export of 64 columns grew the
process by more than 200 MB, on a deployment whose backend has 384 MiB.
"""

import csv
import io
import tracemalloc

import pytest
from fastapi import HTTPException

from app.api.v1.endpoints.training import _read_csv_rows
from app.schemas.training import MAX_TRAINING_CSV_ROWS

pytestmark = pytest.mark.unit

COLUMNS = 64


def _export(rows: int) -> str:
    header = ",".join(f"column_{n}" for n in range(COLUMNS))
    line = ",".join(f"v{n}" for n in range(COLUMNS))
    return header + "\n" + "\n".join(line for _ in range(rows)) + "\n"


def test_checking_a_large_export_does_not_hold_its_rows():
    # The largest export an upload accepts; a longer one is refused before
    # its rows are read (test_training_import_row_limit.py).
    text = _export(MAX_TRAINING_CSV_ROWS)

    tracemalloc.start()
    try:
        fieldnames, rows = _read_csv_rows(text)
        seen = sum(1 for _ in rows)
        _current, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()

    assert len(fieldnames) == COLUMNS
    assert seen == MAX_TRAINING_CSV_ROWS
    assert peak < len(text)


def test_rows_are_read_in_file_order_after_the_check():
    fieldnames, rows = _read_csv_rows("a,b\n1,2\n3,4\n")

    assert fieldnames == ["a", "b"]
    assert list(rows) == [{"a": "1", "b": "2"}, {"a": "3", "b": "4"}]


@pytest.mark.parametrize(
    "text",
    [
        'a,b\r\n1,"two\r\nlines"\r\n3,4',
        'a,b\n1,"x\ny"\n\n3,4\n',
        "",
        "a,b\n",
    ],
)
def test_rows_match_what_the_csv_reader_gave_from_the_whole_text(text):
    expected = list(csv.DictReader(io.StringIO(text)))

    _fieldnames, rows = _read_csv_rows(text)

    assert list(rows) == expected


def test_a_file_the_csv_reader_refuses_is_a_400_naming_where():
    """Bare carriage-return line endings were never readable: the csv
    reader refuses them, as it did when given the whole text."""
    with pytest.raises(HTTPException) as raised:
        _read_csv_rows("a,b\r1,2\r")

    assert raised.value.status_code == 400
    assert "at the header" in raised.value.detail


def test_a_blank_line_is_not_counted_as_a_data_row():
    """The preview numbers rows as the csv DictReader yields them, and it
    skips blank lines, so the refusal must count them the same way."""
    oversize = "9" * 200_000
    with pytest.raises(HTTPException) as raised:
        _read_csv_rows(f"a,b\n1,2\n\n\n3,{oversize}\n")

    assert "data row 2:" in raised.value.detail
