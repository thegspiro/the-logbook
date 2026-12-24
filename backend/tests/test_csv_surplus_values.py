"""
A CSV row with more values than the header has columns is refused, not trimmed.

The usual cause is a comma inside a value that was not quoted, which moves
every later value one column to the right. The imports dropped the values past
the last column without a word and read the rest under the wrong headings.
"""

import pytest
from fastapi import HTTPException

from app.api.v1.endpoints.training import _read_csv_rows
from app.services import (
    historical_import_service,
    history_import_engine,
    shift_history_import_service,
)
from app.services.event_service import EventService
from app.utils.csv_reading import surplus_values_problem

pytestmark = pytest.mark.unit

SHIFTED = "Last Name,Street,City\nLee,1 Main St,Troy\nOrtiz,2 Elm St, Apt 4,Troy\n"
TRAILING_COMMAS = "Last Name,Street,City\nLee,1 Main St,Troy,,\n"

READERS = [
    historical_import_service.read_csv,
    history_import_engine.read_csv,
    shift_history_import_service.read_csv,
]


@pytest.mark.parametrize("reader", READERS)
def test_a_history_import_names_the_line_with_too_many_values(reader):
    with pytest.raises(ValueError, match="Line 3 has more values than"):
        reader(SHIFTED)


@pytest.mark.parametrize("reader", READERS)
def test_empty_trailing_cells_lose_nothing_and_are_accepted(reader):
    _, rows = reader(TRAILING_COMMAS)

    assert rows == [(2, {"Last Name": "Lee", "Street": "1 Main St", "City": "Troy"})]


def test_the_event_import_names_the_line_with_too_many_values():
    with pytest.raises(ValueError, match="Line 3 has more values than"):
        EventService.parse_csv_file(SHIFTED.encode())


def test_the_event_import_accepts_empty_trailing_cells():
    [row] = EventService.parse_csv_file(TRAILING_COMMAS.encode())

    assert row == {"last_name": "Lee", "street": "1 Main St", "city": "Troy"}


def test_the_training_import_names_the_row_with_too_many_values():
    with pytest.raises(HTTPException) as refused:
        _read_csv_rows(SHIFTED)

    assert refused.value.status_code == 400
    assert "Data row 2 has more values than" in str(refused.value.detail)


def test_the_training_import_accepts_empty_trailing_cells():
    headers, rows = _read_csv_rows(TRAILING_COMMAS)

    assert headers == ["Last Name", "Street", "City"]
    assert next(rows)["City"] == "Troy"


def test_the_problem_says_how_to_fix_it():
    assert surplus_values_problem("Row 4", ["a", "b"], 2) is None
    assert surplus_values_problem("Row 4", ["a", "b", " "], 2) is None
    assert surplus_values_problem("Row 4", ["a", "b", "c"], 2) == (
        "Row 4 has more values than the header has columns, so some would be "
        "lost or read under the wrong heading. Put double quotes around any "
        "value that contains a comma."
    )
