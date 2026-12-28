"""
The Reports page's downloads: an export table rendered as PDF, CSV or Excel.

The PDF is laid out on the shared report kit (letterhead, parameter strip,
headline figures, a table whose header repeats on every page, and a footer
with the department, "Page X of Y", who generated it and when, in the
department's time zone). The CSV keeps the columns, order and cell spelling the
page's browser export used, so a spreadsheet built on it keeps working; it is
written through ``SafeCsvWriter``, which neutralises formula cells. The Excel
workbook carries the same columns as typed cells -- numbers as numbers, calendar
dates as dates -- under a frozen, filterable header, and opens in Excel and in
Google Sheets alike.
"""

import io
import math
import re
from datetime import date
from typing import Any, Dict, List, Optional, Sequence, Tuple

from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter
from reportlab.lib.units import inch
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.platypus import Paragraph, Spacer

from app.services.report_tables import (
    ExportColumn,
    ExportTable,
    csv_value,
    display_value,
    is_numeric_column,
)
from app.utils.csv_export import FORMULA_PREFIXES, SafeCsvWriter, for_excel
from app.utils.pdf_fonts import BODY_FONT, BOLD_FONT
from app.utils.pdf_report_kit import (
    CONFIDENTIAL_MEMBER_RECORDS,
    ReportMeta,
    cell,
    column_bands,
    data_table,
    kpi_strip,
    num,
    render_report,
)

# Above this many columns a portrait page cannot hold the table legibly.
_LANDSCAPE_FROM = 7
# Call volume's leading columns (date and total); its call types follow, and
# a department with many types is printed in bands rather than cramped.
_CALL_VOLUME_FIXED = 2
_TYPE_COLUMN_WIDTH = 0.9 * inch


def export_filename(title: str, today: date, extension: str) -> str:
    """``member_roster_2026-11-15.pdf``: the page's browser-export naming.

    A saved report's name is free text. Anything but letters, digits and
    hyphens becomes an underscore, so it cannot put a path separator or a
    quote into the header.
    """
    stem = re.sub(r"[^\w-]+", "_", title).strip("_")[:80].lower() or "report"
    return f"{stem}_{today.isoformat()}.{extension}"


def _csv_cell(value: Any) -> Any:
    # Numbers go to the writer as numbers: SafeCsvWriter neutralises a string
    # starting with "-", which would turn "-5 days until expiry" into "'-5".
    if isinstance(value, bool):
        return csv_value(value)
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, (int, float)):
        return value
    return csv_value(value)


def render_report_csv(table: ExportTable) -> bytes:
    out = io.StringIO()
    writer = SafeCsvWriter(out, lineterminator="\n")
    writer.writerow([c.header for c in table.columns])
    for row in table.rows:
        writer.writerow([_csv_cell(row.get(c.key)) for c in table.columns])
    return for_excel(out.getvalue()).encode("utf-8")


XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

_ISO_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
# The contract's calendar-date columns. Only these become date cells: a
# membership number, certificate number or event title can also read
# "2026-01-05", and turned into a date serial it no longer matches the same
# text in an exact lookup. A date column added to the contract later exports
# as text until it is named here, which is the safe direction.
XLSX_DATE_COLUMNS = frozenset(
    {
        "applied_at",
        "completion_date",
        "date",
        "enrolled_at",
        "event_date",
        "expiration_date",
        "joined_date",
        "last_audit_date",
        "last_inspection_date",
        "next_inspection_due",
        "target_completion",
    }
)
# Excel refuses a sheet name over 31 characters, holding any of these,
# starting or ending with an apostrophe, or reading "History" in any case.
_SHEET_NAME_FORBIDDEN = re.compile(r"[\[\]:*?/\\]")
_SHEET_NAME_RESERVED = "history"
_SHEET_NAME_MAX = 31
# Column widths in characters, bounded so one long note cannot take the sheet.
_XLSX_MIN_WIDTH = 8
_XLSX_MAX_WIDTH = 60


def _xlsx_value(value: Any, date_column: bool = False) -> Any:
    """A cell as Excel should hold it: numbers, booleans and, in a date
    column, calendar dates typed, so a column sorts and sums; anything else as
    the CSV spells it."""
    if value is None:
        return None
    if isinstance(value, bool):
        return value
    if isinstance(value, float) and not math.isfinite(value):
        # openpyxl writes NaN and infinity as an empty or non-numeric value in
        # a numeric cell, which Excel reports as a damaged file.
        return None
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, (int, float)):
        return value
    if date_column and isinstance(value, str) and _ISO_DATE.fullmatch(value):
        try:
            return date.fromisoformat(value)
        except ValueError:
            return value
    # The XML a workbook is written in cannot carry most control characters,
    # and openpyxl refuses the whole file on one.
    return _xml_text(csv_value(value))


def _xml_text(text: str) -> str:
    """Text the workbook's XML can carry. A saved report's name and a
    department's call-type labels are typed by people, and openpyxl refuses
    the whole file on one control character in a title or a header."""
    # openpyxl ships no type hints, so the pattern's sub() reads as Any.
    cleaned: str = ILLEGAL_CHARACTERS_RE.sub("", text)
    return cleaned


def _sheet_name(title: str) -> str:
    name = _SHEET_NAME_FORBIDDEN.sub(" ", _xml_text(title)).strip()[:_SHEET_NAME_MAX]
    name = name.strip().strip("'").strip()
    if not name or name.casefold() == _SHEET_NAME_RESERVED:
        return "Report"
    return name


def render_report_xlsx(table: ExportTable) -> bytes:
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = _sheet_name(table.title)
    workbook.properties.title = _xml_text(table.title)
    workbook.properties.creator = "The Logbook"

    bold = Font(bold=True)
    for index, column in enumerate(table.columns, start=1):
        header = sheet.cell(row=1, column=index, value=_xml_text(column.header))
        header.data_type = "s"
        header.font = bold

    for row_index, row in enumerate(table.rows, start=2):
        for col_index, column in enumerate(table.columns, start=1):
            value = _xlsx_value(row.get(column.key), column.key in XLSX_DATE_COLUMNS)
            cell = sheet.cell(row=row_index, column=col_index, value=value)
            if isinstance(value, date):
                cell.number_format = "yyyy-mm-dd"
            elif isinstance(value, str):
                # openpyxl stores any string starting with "=" as a live
                # formula. Forcing the text type keeps every value inert, and
                # the quote prefix keeps it text if somebody edits the cell --
                # the workbook's equivalent of SafeCsvWriter's apostrophe.
                cell.data_type = "s"
                if value.startswith(FORMULA_PREFIXES):
                    cell.quotePrefix = True

    if table.columns:
        last = get_column_letter(len(table.columns))
        sheet.freeze_panes = "A2"
        sheet.auto_filter.ref = f"A1:{last}{len(table.rows) + 1}"
        sample = table.rows[:_SAMPLE_ROWS]
        for index, column in enumerate(table.columns, start=1):
            longest = max(
                [len(column.header)]
                + [len(csv_value(row.get(column.key))) for row in sample]
            )
            # Two characters of room for the filter button in the header.
            width = min(_XLSX_MAX_WIDTH, max(_XLSX_MIN_WIDTH, longest + 2))
            sheet.column_dimensions[get_column_letter(index)].width = width

    out = io.BytesIO()
    workbook.save(out)
    return out.getvalue()


# A column's natural width: its longest header word (bold) or its typical
# value, measured in the table's own 8.5pt faces, plus the cell's 6pt padding
# each side. Bounded so one long note cannot take the page.
_FONT_SIZE = 8.5
_CELL_PADDING = 12
_MIN_WIDTH = 0.45 * inch
_MAX_WIDTH = 2.4 * inch
_SAMPLE_ROWS = 200


# A header this short ("Member #", "Total Calls") is kept on one line; a
# longer one may wrap between its words.
_ONE_LINE_HEADER = 12


def _natural_width(column: ExportColumn, sample: Sequence[Dict[str, Any]]) -> float:
    if len(column.header) <= _ONE_LINE_HEADER:
        header = stringWidth(column.header, BOLD_FONT, _FONT_SIZE)
    else:
        header = max(
            (
                stringWidth(word, BOLD_FONT, _FONT_SIZE)
                for word in column.header.split()
            ),
            default=0.0,
        )
    widths = sorted(
        stringWidth(display_value(row.get(column.key)), BODY_FONT, _FONT_SIZE)
        for row in sample
    )
    # The 90th percentile, so one outlier does not set the width.
    typical = widths[int(len(widths) * 0.9)] if widths else 0.0
    return min(_MAX_WIDTH, max(_MIN_WIDTH, header, typical)) + _CELL_PADDING


def _widths(
    columns: Sequence[ExportColumn],
    rows: Sequence[Dict[str, Any]],
    total: float,
) -> List[float]:
    """Each column at its natural width; when they do not fit, only the widest
    are narrowed, to a common cap, so a status or a date keeps its line while
    an email address wraps."""
    natural = [_natural_width(c, rows[:_SAMPLE_ROWS]) for c in columns]
    if sum(natural) <= total:
        scale = total / sum(natural)
        return [n * scale for n in natural]
    low, high = 0.0, max(natural)
    for _ in range(40):
        cap = (low + high) / 2
        if sum(min(n, cap) for n in natural) > total:
            high = cap
        else:
            low = cap
    return [min(n, low) for n in natural]


def _table_flowable(
    columns: Sequence[ExportColumn],
    rows: Sequence[Dict[str, Any]],
    width: float,
    widths: Optional[Sequence[float]] = None,
    caption: Optional[str] = None,
) -> Any:
    numeric = [is_numeric_column(rows, c.key) for c in columns]
    sized = list(widths) if widths else _widths(columns, rows, width)
    body = [
        [
            (
                num(display_value(row.get(c.key)))
                if is_num
                else cell(display_value(row.get(c.key)), fit_width=w - _CELL_PADDING)
            )
            for c, is_num, w in zip(columns, numeric, sized)
        ]
        for row in rows
    ]
    return data_table(
        [c.header for c in columns],
        body,
        sized,
        numeric_cols=tuple(i for i, is_num in enumerate(numeric) if is_num),
        zebra=True,
        caption=caption,
    )


def render_report_pdf(
    table: ExportTable,
    *,
    org_name: Optional[str],
    logo: Optional[str],
    generated_at: str,
    generated_by: Optional[str],
    parameters: Sequence[Tuple[str, str]],
    identity: Optional[str] = None,
    report_number: Optional[str] = None,
    signature_lines: bool = False,
) -> bytes:
    banded = table.report_type == "call_volume" and len(table.columns) > _LANDSCAPE_FROM
    meta = ReportMeta(
        table.title,
        org_name,
        generated_at,
        logo=logo,
        generated_by=generated_by,
        parameters=list(parameters),
        subject=f"{table.title} report",
        # Aggregate operational reports carry no member records to warn about.
        confidentiality=(
            CONFIDENTIAL_MEMBER_RECORDS if table.contains_member_data else None
        ),
        wide=banded or len(table.columns) >= _LANDSCAPE_FROM,
        identity=identity,
        report_number=report_number,
        signature_lines=signature_lines,
    )
    width = meta.width

    def body(styles: Dict[str, Any]) -> List[Any]:
        story: List[Any] = []
        if table.kpis:
            story += [kpi_strip(table.kpis, width), Spacer(1, 12)]
        if not table.rows:
            story.append(
                Paragraph("Nothing to report for these settings.", styles["body"])
            )
            return story
        if not banded:
            story.append(_table_flowable(table.columns, table.rows, width))
            return story
        fixed = list(table.columns[:_CALL_VOLUME_FIXED])
        types = list(table.columns[_CALL_VOLUME_FIXED:])
        fixed_width = 1.6 * inch
        bands = column_bands(len(types), width, fixed_width, _TYPE_COLUMN_WIDTH)
        for start, stop in bands:
            band = fixed + types[start:stop]
            widths = [fixed_width / 2, fixed_width / 2] + [_TYPE_COLUMN_WIDTH] * (
                stop - start
            )
            story.append(
                _table_flowable(
                    band,
                    table.rows,
                    width,
                    widths,
                    caption=f"Call types {start + 1}–{stop} of {len(types)}",
                )
            )
            story.append(Spacer(1, 12))
        return story

    return render_report(meta, body)
