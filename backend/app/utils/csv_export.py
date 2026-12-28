"""
CSV Export Utilities

Formula-injection-safe CSV writing. Exported CSVs are opened in Excel /
Google Sheets, which execute cells beginning with =, +, -, @ (and treat
leading tab/CR specially). Free-text fields (course names, instructors,
external-provider data) are attacker-influenceable, so every cell written
to an export must be neutralized.
"""

import csv
import io
from typing import (
    Any,
    AsyncIterable,
    AsyncIterator,
    Iterable,
    Mapping,
    Sequence,
)

# Characters that make spreadsheet applications interpret a cell as a formula
FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")

UTF8_BOM = "\ufeff"


def csv_safe_cell(value: Any) -> Any:
    """Neutralize a cell value against spreadsheet formula injection.

    String values starting with a formula-trigger character are prefixed
    with a single quote (the standard spreadsheet escape, rendered
    invisibly by Excel/Sheets). Non-string values pass through unchanged.
    """
    if isinstance(value, str) and value.startswith(FORMULA_PREFIXES):
        return f"'{value}"
    return value


class SafeCsvWriter:
    """Drop-in replacement for ``csv.writer`` that sanitizes every cell.

    Use this instead of ``csv.writer`` for any CSV that leaves the system
    (member exports, compliance reports, audit hand-offs).
    """

    def __init__(self, output, **kwargs: Any):
        self._writer = csv.writer(output, **kwargs)

    def writerow(self, row: Iterable[Any]) -> None:
        self._writer.writerow([csv_safe_cell(cell) for cell in row])

    def writerows(self, rows: Iterable[Iterable[Any]]) -> None:
        for row in rows:
            self.writerow(row)


class SafeDictCsvWriter:
    """Drop-in replacement for ``csv.DictWriter`` that sanitizes every cell.

    Same reasoning as ``SafeCsvWriter`` — use this for any dict-keyed CSV that
    leaves the system (e.g. NFIRS state submissions), never a bare
    ``csv.DictWriter``. Field names (the header) come from the caller and are
    trusted; every data value is neutralized against formula injection.
    """

    def __init__(self, output, fieldnames: Sequence[str], **kwargs: Any):
        self._writer = csv.DictWriter(output, fieldnames=fieldnames, **kwargs)

    def writeheader(self) -> None:
        self._writer.writeheader()

    def writerow(self, row: Mapping[str, Any]) -> None:
        self._writer.writerow({k: csv_safe_cell(v) for k, v in row.items()})

    def writerows(self, rows: Iterable[Mapping[str, Any]]) -> None:
        for row in rows:
            self.writerow(row)


class SafeCsvChunks:
    """A ``SafeCsvWriter`` whose output is taken away in pieces.

    For a streamed export: write a batch of rows, ``drain()`` the text they
    produced and yield it, and the buffer starts empty again. Memory is bounded
    by the batch rather than by the whole file, which is the point -- a
    department's complete history no longer has to fit in one string before
    the first byte is sent.
    """

    def __init__(self, **kwargs: Any):
        self._buffer = io.StringIO()
        self._writer = SafeCsvWriter(self._buffer, **kwargs)

    def writerow(self, row: Iterable[Any]) -> None:
        self._writer.writerow(row)

    def writerows(self, rows: Iterable[Iterable[Any]]) -> None:
        self._writer.writerows(rows)

    def drain(self) -> str:
        text = self._buffer.getvalue()
        self._buffer.seek(0)
        self._buffer.truncate(0)
        return text


async def collect_csv(chunks: AsyncIterable[str]) -> str:
    """Join a streamed export back into one string.

    For callers that genuinely need the whole document at once -- an email
    attachment, a test -- not for an HTTP download, which should hand the
    iterator to ``StreamingResponse`` instead.
    """
    return "".join([chunk async for chunk in chunks])


def for_excel(text: str) -> str:
    """Mark a CSV a person will open as UTF-8.

    Excel on Windows reads a CSV without a byte order mark in the machine's
    legacy code page and garbles accented names. Every importer here decodes
    ``utf-8-sig``, so a marked file can be uploaded again. A file another
    program reads (the QuickBooks journal) goes out unmarked, since a mark can
    become part of its first heading.
    """
    return UTF8_BOM + text


async def stream_for_excel(
    chunks: AsyncIterable[str] | Iterable[str],
) -> AsyncIterator[str]:
    """``for_excel`` for a streamed export: the mark, then every chunk."""
    yield UTF8_BOM
    if isinstance(chunks, AsyncIterable):
        async for chunk in chunks:
            yield chunk
    else:
        for chunk in chunks:
            yield chunk
