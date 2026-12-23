"""Shared reading rules for the CSV files the import screens accept."""

import csv
from collections.abc import Iterator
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
