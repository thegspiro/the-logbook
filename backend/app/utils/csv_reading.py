"""Shared reading rules for the CSV files the import screens accept."""

import csv
from collections.abc import Iterator, Sequence
from contextlib import contextmanager


@contextmanager
def readable_csv() -> Iterator[None]:
    """Refuse a file the CSV parser cannot read, with a reason.

    The parser's own refusals (a cell over its 128 KiB field limit, a NUL
    byte) are ``csv.Error``, not ``ValueError``, so an upload route answered a
    bare 500 rather than saying something was wrong with the file.
    """
    try:
        yield
    except csv.Error as exc:
        raise ValueError(
            "The file could not be read as CSV: a cell may be too large, or the "
            "file may not be plain text. Save it again as CSV and upload that."
        ) from exc


def surplus_values_problem(
    where: str, cells: Sequence[str], columns: int
) -> str | None:
    """What is wrong with a row that has values past its last column, or None.

    The usual cause is a comma in an unquoted value, which moves every later
    value one column to the right, so the row is refused rather than trimmed.
    Empty cells past the end, which spreadsheets add, lose nothing.
    """
    if not any(cell.strip() for cell in cells[columns:]):
        return None
    return (
        f"{where} has more values than the header has columns, so some would be "
        "lost or read under the wrong heading. Put double quotes around any "
        "value that contains a comma."
    )
