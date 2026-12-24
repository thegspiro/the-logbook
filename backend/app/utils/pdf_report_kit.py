"""
Shared layout for tabular operational reports (training, equipment checks).

The election documents have their own letterhead module
(:mod:`app.utils.election_pdf_style`); this kit reuses its palette, logo
handling and escaping, and adds what a *report* needs and a ballot does not:

* a parameter strip stating what the report covers (period, filters), so a
  printed page read weeks later still says what it is;
* a summary strip of headline figures above the detail;
* every page footed with the department, the report, when and by whom it
  was generated (in the department's time zone), a confidentiality notice,
  and "Page X of Y" — reports are handed round as loose pages;
* tables whose header row repeats on every page, whose cells wrap rather
  than truncate, and which split a matrix too wide for the page into column
  bands instead of dropping the columns that do not fit;
* document metadata (title, author, subject, language) and outline entries,
  which a screen reader and the reader's sidebar both use.

Grayscale throughout, for the reason the election module gives: these are
run off on whatever copier the station has.

Text placement rule — the one that keeps both injection and mojibake out:
a reportlab ``Paragraph`` parses its text as markup, so user text going into
one must be escaped; a bare string table cell prints literally, so text
going into one must *not* be. :func:`cell` and :func:`num` always produce an
escaped ``Paragraph``, and the table helpers here only take those, so a
caller never has to decide.
"""

import re
from functools import lru_cache
from io import BytesIO
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import landscape, letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import inch
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.platypus import (
    Flowable,
    KeepTogether,
    Paragraph,
    Spacer,
    Table,
)

from app.utils.election_pdf_style import (
    BAND,
    GRID,
    INK,
    LOGO_BOX,
    MUTED,
    PANEL,
    base_styles,
    esc,
    identity_style,
    logo_flowable,
)
from app.utils.pdf_fonts import BODY_FONT, BOLD_FONT, body_table_style
from app.utils.pdf_running_header import HeadedDocTemplate, RunningHeader, clip_to
from app.utils.print_geometry import BINDING_EDGE, SAFE_EDGE

CONFIDENTIAL_MEMBER_RECORDS = (
    "Confidential: contains member records. Do not post or forward."
)

# The frame's own padding, each side. Margins below are set so the frame's
# inner edge — where the first rule or character can fall — sits exactly on
# the print-safe edge from app.utils.print_geometry.
_FRAME_PAD = 6
# Portrait pages keep a little more than the safe edge at the top, so the
# letterhead does not crowd the paper's edge.
_PORTRAIT_TOP = 0.6 * inch
# The footer's three lines (rule, identity, generated) sit between the
# safe edge and the frame; the lowest descender clears SAFE_EDGE.
_FOOTER_BASELINE = SAFE_EDGE + 3
_FOOTER_LINE = 10.5
_FOOTER_RULE = _FOOTER_BASELINE + 2 * _FOOTER_LINE - 1
BOTTOM_MARGIN = _FOOTER_RULE + 4

# A Table cell's default 6pt side padding, used when sizing column bands.
_CELL_PAD = 6


def page_margins(wide: bool) -> Tuple[float, float, float]:
    """``(left, right, top)`` document margins for a portrait or a wide page.

    Portrait pages bind on the left. A landscape page goes into a portrait
    binder with its top edge at the rings, so it binds along the top and
    keeps only the safe edge at its sides.
    """
    if wide:
        return (
            SAFE_EDGE - _FRAME_PAD,
            SAFE_EDGE - _FRAME_PAD,
            BINDING_EDGE - _FRAME_PAD,
        )
    return (BINDING_EDGE - _FRAME_PAD, SAFE_EDGE - _FRAME_PAD, _PORTRAIT_TOP)


def content_width(pagesize: Tuple[float, float], wide: bool = False) -> float:
    left, right, _ = page_margins(wide)
    return pagesize[0] - left - right - 2 * _FRAME_PAD


@lru_cache(maxsize=1)
def report_styles() -> Dict[str, ParagraphStyle]:
    """The report paragraph styles. Built once and shared: a report renders
    thousands of cells, and rebuilding the stylesheet per cell dominated the
    render time. Treat the returned styles as read-only."""
    styles = base_styles("Report")
    styles["cell"] = ParagraphStyle(
        "ReportCell", parent=styles["panel"], fontSize=8.5, leading=10.5
    )
    styles["cell_bold"] = ParagraphStyle(
        "ReportCellBold", parent=styles["cell"], fontName=BOLD_FONT
    )
    styles["cell_muted"] = ParagraphStyle(
        "ReportCellMuted", parent=styles["cell"], fontSize=7.5, textColor=MUTED
    )
    styles["num"] = ParagraphStyle(
        "ReportNum", parent=styles["cell"], alignment=TA_RIGHT
    )
    styles["head"] = ParagraphStyle(
        "ReportHead", parent=styles["cell"], fontName=BOLD_FONT
    )
    styles["head_num"] = ParagraphStyle(
        "ReportHeadNum", parent=styles["head"], alignment=TA_RIGHT
    )
    styles["section"] = ParagraphStyle(
        "ReportSection",
        parent=styles["contest"],
        fontSize=11.5,
        leading=14,
        spaceBefore=4,
    )
    styles["kpi_value"] = ParagraphStyle(
        "ReportKpiValue",
        parent=styles["panel"],
        fontName=BOLD_FONT,
        fontSize=15,
        leading=18,
    )
    styles["kpi_label"] = ParagraphStyle(
        "ReportKpiLabel",
        parent=styles["panel"],
        fontSize=8,
        leading=10,
        textColor=MUTED,
    )
    styles["body"] = ParagraphStyle(
        "ReportBody", parent=styles["panel"], fontSize=9.5, leading=13
    )
    return styles


# Where a long unbroken value (an email, a web address, a file name) may be
# split across lines, after the character.
_BREAK_AFTER = re.compile(r"(?<=[@./_-])")


def fit_token(text: str, width: float, font: str, size: float) -> str:
    """*text* as escaped markup, with any word too wide for *width* broken
    after an ``@``, ``.``, ``/``, ``_`` or ``-`` rather than mid-word.

    Reportlab wraps only at spaces and otherwise cuts a long word wherever
    the column ends ("example-departme / nt.org"); a zero-width space is not
    a break point to it. The column's width is known when the table is
    built, so the break is chosen here. A piece that still does not fit is
    left for reportlab to cut, as before.
    """
    words = []
    for word in text.split(" "):
        if stringWidth(word, font, size) <= width:
            words.append(esc(word))
            continue
        lines: List[str] = []
        line = ""
        for piece in _BREAK_AFTER.split(word):
            if line and stringWidth(line + piece, font, size) > width:
                lines.append(line)
                line = piece
            else:
                line += piece
        lines.append(line)
        words.append("<br/>".join(esc(part) for part in lines))
    return " ".join(words)


def cell(
    value: Any,
    style: Optional[ParagraphStyle] = None,
    fit_width: Optional[float] = None,
) -> Paragraph:
    """User or record text for a table cell: escaped, wrapped, never cut.

    *fit_width*, the room inside the cell, lets a long address break at its
    punctuation instead of mid-word (:func:`fit_token`).
    """
    style = style or report_styles()["cell"]
    raw = "" if value is None else str(value)
    lines = raw.replace("\r\n", "\n").split("\n")
    if fit_width is None:
        text = "<br/>".join(esc(line) for line in lines)
    else:
        text = "<br/>".join(
            fit_token(line, fit_width, style.fontName, style.fontSize) for line in lines
        )
    return Paragraph(text, style)


def num(value: Any, style: Optional[ParagraphStyle] = None) -> Paragraph:
    """A figure, right-aligned so its digits line up down the column."""
    return Paragraph(esc(value), style or report_styles()["num"])


class _Bookmark(Flowable):
    """An invisible marker adding an outline (sidebar) entry at its page."""

    def __init__(self, title: str, key: str, level: int = 0):
        super().__init__()
        self.title = title
        self.key = key
        self.level = level

    def wrap(self, availWidth: float, availHeight: float) -> Tuple[float, float]:
        return (0, 0)

    def draw(self) -> None:
        self.canv.bookmarkPage(self.key)
        self.canv.addOutlineEntry(self.title, self.key, level=self.level)
        self.canv.showOutline()


def bookmark(title: str, key: str, level: int = 0) -> Flowable:
    return _Bookmark(title, key, level)


def section_heading(text: str, styles: Dict[str, ParagraphStyle]) -> Paragraph:
    return Paragraph(esc(text), styles["section"])


def data_table(
    header: Sequence[str],
    rows: Sequence[Sequence[Any]],
    widths: Sequence[float],
    numeric_cols: Sequence[int] = (),
    emphasis_rows: Sequence[int] = (),
    zebra: bool = False,
    caption: Optional[str] = None,
) -> Table:
    """A ruled table whose header row repeats on every page.

    *caption*, when given, is a heading spanning the table that repeats with
    the header row.

    *widths* are absolute points. *numeric_cols* right-align their header to
    sit over the figures. *emphasis_rows* (data indexes, first data row is 0)
    get a pale band — the rows a reader is looking for, such as failures —
    which survives a black-and-white copy where a red tint would not.
    Light horizontal rules only: no vertical grid, no dark header fill.
    """
    styles = report_styles()
    head = [
        Paragraph(esc(h), styles["head_num"] if i in numeric_cols else styles["head"])
        for i, h in enumerate(header)
    ]
    # A caption rides above the header row and repeats with it, so a band of
    # a wide matrix that runs onto the next page still says which band it is.
    top: List[List[Any]] = []
    if caption:
        top.append(
            [Paragraph(esc(caption), styles["section"])] + [""] * (len(header) - 1)
        )
    h = len(top)
    commands: List[Any] = [
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LINEBELOW", (0, h), (-1, h), 1, INK),
        ("LINEBELOW", (0, h + 1), (-1, -2), 0.4, GRID),
        ("LINEBELOW", (0, -1), (-1, -1), 1, INK),
        ("TOPPADDING", (0, 0), (-1, -1), 3.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
        ("LEFTPADDING", (0, 0), (-1, -1), _CELL_PAD),
        ("RIGHTPADDING", (0, 0), (-1, -1), _CELL_PAD),
    ]
    if caption:
        commands += [
            ("SPAN", (0, 0), (-1, 0)),
            ("LEFTPADDING", (0, 0), (-1, 0), 0),
            ("TOPPADDING", (0, 0), (-1, 0), 6),
        ]
    if zebra and len(rows) > 1:
        commands.append(("ROWBACKGROUNDS", (0, h + 1), (-1, -1), [None, PANEL]))
    for index in emphasis_rows:
        commands.append(("BACKGROUND", (0, index + h + 1), (-1, index + h + 1), BAND))
    return Table(
        [*top, head, *[list(r) for r in rows]],
        colWidths=list(widths),
        repeatRows=h + 1,
        # A row taller than a page (a member's list of events that counted,
        # say) continues on the next page rather than failing the whole
        # document with a LayoutError. Rows that fit are laid out as before.
        splitInRow=1,
        hAlign="LEFT",
        style=body_table_style(commands),
    )


def column_bands(
    total_columns: int, available: float, fixed: float, column_width: float
) -> List[Tuple[int, int]]:
    """Split *total_columns* variable columns into page-width bands.

    Returns ``(start, stop)`` index ranges. Each band is printed as its own
    table repeating the fixed (identifying) columns, so a matrix wider than
    the page is printed in full across several tables rather than having its
    right-hand columns silently dropped.
    """
    per_band = max(1, int((available - fixed) // column_width))
    return [
        (start, min(start + per_band, total_columns))
        for start in range(0, total_columns, per_band)
    ] or [(0, 0)]


def kpi_strip(figures: Sequence[Tuple[str, Any]], width: float) -> Table:
    """Headline figures in a row of boxes, read before the detail tables."""
    styles = report_styles()
    count = max(1, len(figures))
    return Table(
        [
            [
                [
                    Paragraph(esc(value), styles["kpi_value"]),
                    Paragraph(esc(label), styles["kpi_label"]),
                ]
                for label, value in figures
            ]
        ],
        colWidths=[width / count] * count,
        style=body_table_style(
            [
                ("BACKGROUND", (0, 0), (-1, -1), PANEL),
                ("BOX", (0, 0), (-1, -1), 0.75, GRID),
                ("LINEAFTER", (0, 0), (-2, -1), 0.75, GRID),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 10),
                ("TOPPADDING", (0, 0), (-1, -1), 7),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
            ]
        ),
    )


class ReportMeta:
    """What a report says about itself, outside its body.

    ``generated_at`` arrives already formatted in the department's time
    zone, with the zone named: the server's clock is UTC and must not reach
    the page (CLAUDE.md, date/time handling).
    """

    def __init__(
        self,
        title: str,
        org_name: Optional[str],
        generated_at: str,
        *,
        logo: Optional[str] = None,
        generated_by: Optional[str] = None,
        parameters: Sequence[Tuple[str, Any]] = (),
        subtitle: Optional[str] = None,
        confidentiality: Optional[str] = CONFIDENTIAL_MEMBER_RECORDS,
        subject: Optional[str] = None,
        lang: str = "en-US",
        wide: bool = False,
        identity: Optional[str] = None,
        report_number: Optional[str] = None,
        signature_lines: bool = False,
    ):
        self.title = title
        self.org_name = org_name
        self.generated_at = generated_at
        self.logo = logo
        self.generated_by = generated_by
        self.parameters = list(parameters)
        self.subtitle = subtitle
        self.confidentiality = confidentiality
        self.subject = subject or title
        self.lang = lang
        self.wide = wide
        self.pagesize = landscape(letter) if wide else letter
        # The department's address line and this copy's number
        # (app.utils.report_number): page 1 shows both, and every later page
        # carries the number in its running header.
        self.identity = identity
        self.report_number = report_number
        # Asked for at download (owner decision, 2026-11-21): a report going
        # up the chain is signed on paper; a working copy is not.
        self.signature_lines = signature_lines

    @property
    def width(self) -> float:
        return content_width(self.pagesize, self.wide)


def _letterhead(meta: ReportMeta, styles: Dict[str, ParagraphStyle]) -> List[Any]:
    text: List[Any] = [
        Paragraph(esc(meta.org_name) or "Report", styles["org"]),
        *([Paragraph(esc(meta.identity), identity_style())] if meta.identity else []),
        Spacer(1, 3),
        Paragraph(esc(meta.title).upper(), styles["kicker"]),
    ]
    if meta.subtitle:
        text.append(Paragraph(esc(meta.subtitle), styles["election"]))
    image = logo_flowable(meta.logo)
    if image is not None:
        head: Any = Table(
            [[image, text]],
            colWidths=[LOGO_BOX + 0.2 * inch, meta.width - LOGO_BOX - 0.2 * inch],
            style=body_table_style(
                [
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ]
            ),
        )
    else:
        head = Table(
            [[text]],
            colWidths=[meta.width],
            style=body_table_style([("LEFTPADDING", (0, 0), (-1, -1), 0)]),
        )
    flowables: List[Any] = [head, Spacer(1, 8)]
    # The report information block: which copy this is, who made it and as
    # of when, then what it covers. The fields of a formal report's
    # documentation page, in one strip (owner decision, 2026-11-21).
    facts: List[Tuple[str, Any]] = [
        (label, value)
        for label, value in (
            ("Report No.", meta.report_number),
            ("Prepared by", meta.generated_by),
            ("Data as of", meta.generated_at),
        )
        if value
    ] + list(meta.parameters)
    if facts:
        # A grid, three pairs to a row, so a label is never wrapped away from
        # its value as it was in a single running line.
        per_row = 3
        # Paragraphs, then blank strings padding out the last row.
        cells: List[Any] = [
            Paragraph(f"<b>{esc(label)}:</b> {esc(value)}", styles["panel"])
            for label, value in facts
        ]
        cells += [""] * (-len(cells) % per_row)
        rows = [cells[i : i + per_row] for i in range(0, len(cells), per_row)]
        flowables.append(
            Table(
                rows,
                colWidths=[meta.width / per_row] * per_row,
                style=body_table_style(
                    [
                        ("LINEABOVE", (0, 0), (-1, 0), 1.5, INK),
                        ("LINEBELOW", (0, -1), (-1, -1), 0.5, GRID),
                        ("VALIGN", (0, 0), (-1, -1), "TOP"),
                        ("LEFTPADDING", (0, 0), (-1, -1), 0),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                        ("TOPPADDING", (0, 0), (-1, -1), 4),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ]
                ),
            )
        )
        flowables.append(Spacer(1, 10))
    return flowables


def _header_detail(meta: ReportMeta) -> str:
    return ", ".join(f"{label}: {value}" for label, value in meta.parameters)


def _footer(meta: ReportMeta, total_pages: int) -> Callable[[Any, Any], None]:
    page_w = meta.pagesize[0]
    left_margin, right_margin, _ = page_margins(meta.wide)
    left = left_margin + _FRAME_PAD
    right = page_w - right_margin - _FRAME_PAD
    ident_y = _FOOTER_BASELINE + _FOOTER_LINE
    # Footer text is drawn straight onto the canvas: no markup is parsed, so
    # it is not escaped. Both lines are clipped to the room left by what is
    # drawn at their right, so a long name cannot run under it.
    size = 7.5
    gap = 12.0
    room = right - left - gap
    page_room = stringWidth(f"Page {total_pages} of {total_pages}", BODY_FONT, size)
    ident = clip_to(
        " · ".join(p for p in (meta.org_name, meta.title) if p),
        BODY_FONT,
        size,
        room - page_room,
    )
    generated = f"Generated: {meta.generated_at}"
    if meta.generated_by:
        generated += f" by {meta.generated_by}"
    notice_room = (
        stringWidth(meta.confidentiality, BOLD_FONT, size)
        if meta.confidentiality
        else 0
    )
    generated = clip_to(generated, BODY_FONT, size, room - notice_room)

    def draw(canvas: Any, document: Any) -> None:
        canvas.saveState()
        canvas.setStrokeColor(GRID)
        canvas.setLineWidth(0.5)
        canvas.line(left, _FOOTER_RULE, right, _FOOTER_RULE)
        canvas.setFillColor(MUTED)
        canvas.setFont(BODY_FONT, size)
        canvas.drawString(left, ident_y, ident)
        canvas.drawRightString(right, ident_y, f"Page {document.page} of {total_pages}")
        canvas.drawString(left, _FOOTER_BASELINE, generated)
        if meta.confidentiality:
            canvas.setFont(BOLD_FONT, size)
            canvas.setFillColor(INK)
            canvas.drawRightString(right, _FOOTER_BASELINE, meta.confidentiality)
        canvas.restoreState()

    return draw


_SIGNATURE_ROLES = ("Prepared by", "Reviewed by", "Approved by")
_SIGNATURE_ROW = 30


def signature_block(
    meta: ReportMeta, styles: Dict[str, ParagraphStyle]
) -> KeepTogether:
    """Prepared by / Reviewed by / Approved by, each a signature line and a
    date line, kept together at the end of the report.

    The preparer's name and rank go under the first line, since the report
    already knows them; the reviewer and approver are whoever signs.
    """
    width = meta.width
    label_w, date_label_w, date_w = 1.0 * inch, 0.45 * inch, 1.4 * inch
    # Capped so a landscape page does not draw a line across its full width.
    sign_w = min(width - label_w - date_label_w - date_w - 12, 3.5 * inch)
    rows = []
    for role in _SIGNATURE_ROLES:
        under = meta.generated_by if role == "Prepared by" else None
        rows.append(
            [
                Paragraph(esc(role), styles["cell_bold"]),
                "",
                Paragraph("Date", styles["cell"]),
                "",
            ]
        )
        rows.append(
            [
                "",
                Paragraph(esc(under), styles["cell_muted"]) if under else "",
                "",
                "",
            ]
        )
    table = Table(
        rows,
        colWidths=[label_w, sign_w, date_label_w + 12, date_w],
        rowHeights=[_SIGNATURE_ROW, 14] * len(_SIGNATURE_ROLES),
        hAlign="LEFT",
        style=body_table_style(
            [
                ("VALIGN", (0, 0), (-1, -1), "BOTTOM"),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
            ]
            # Even rows hold the lines; odd rows the name printed under one.
            + [
                ("LINEBELOW", (col, row), (col, row), 0.75, INK)
                for row in range(0, len(rows), 2)
                for col in (1, 3)
            ]
            + [("VALIGN", (0, row), (-1, row), "TOP") for row in range(1, len(rows), 2)]
        ),
    )
    return KeepTogether([table])


def render_report(
    meta: ReportMeta, body: Callable[[Dict[str, ParagraphStyle]], List[Any]]
) -> bytes:
    """Lay the report out and return the PDF bytes.

    *body* builds the flowables after the letterhead. It is called once per
    layout pass — platypus consumes flowables as it splits them — and the
    first pass only counts pages so every footer can say "of Y".
    """

    left_margin, right_margin, top_margin = page_margins(meta.wide)

    def build(on_page: Callable[[Any, Any], None]) -> bytes:
        styles = report_styles()
        buf = BytesIO()
        doc = HeadedDocTemplate(
            buf,
            running_header=RunningHeader(
                meta.org_name,
                meta.title,
                _header_detail(meta),
                meta.logo,
                reference=meta.report_number,
            ),
            banner=meta.confidentiality,
            # The canvas otherwise declares Helvetica, never embedded, on every page.
            initialFontName=BODY_FONT,
            pagesize=meta.pagesize,
            leftMargin=left_margin,
            rightMargin=right_margin,
            topMargin=top_margin,
            bottomMargin=BOTTOM_MARGIN,
            title=meta.title,
            author=meta.org_name or "",
            subject=meta.subject,
            creator="The Logbook",
            lang=meta.lang,
            displayDocTitle=True,
        )
        story = [*_letterhead(meta, styles), *body(styles)]
        if meta.signature_lines:
            story += [Spacer(1, 24), signature_block(meta, styles)]
        doc.build(story, onFirstPage=on_page, onLaterPages=on_page)
        return buf.getvalue()

    pages = {"count": 0}

    def count(canvas: Any, document: Any) -> None:
        pages["count"] = document.page

    build(count)
    return build(_footer(meta, pages["count"]))


def keep(flowables: List[Any]) -> KeepTogether:
    """A heading and the start of what it introduces, on one page."""
    return KeepTogether(flowables)
