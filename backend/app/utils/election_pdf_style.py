"""
Shared look for the election PDFs: the pre-meeting package, the paper
ballot and the certified results.

All three go to the same people and are filed together with the minutes,
so they share one letterhead (department logo, name, document kind,
election title), one grayscale palette, one shaded heading band, one table
style and one page footer. Keeping those in one place is what keeps the
documents from drifting apart.

The palette is grayscale on purpose: these pages are run off on whatever
office printer or copier the department has, often in black and white, and
a colour tint — or a dark filled header row — that looks fine on screen
turns into a muddy block or vanishes on a copy.
"""

import html
from io import BytesIO
from typing import Any, Callable, Dict, List, Optional, Tuple

from PIL import Image
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import inch
from reportlab.platypus import Flowable, FrameBreak
from reportlab.platypus import Image as PdfImage
from reportlab.platypus import KeepTogether, Paragraph, Spacer, Table

from app.utils.app_icons import decode_logo
from app.utils.pdf_fonts import (
    BODY_FONT,
    BOLD_FONT,
    ITALIC_FONT,
    body_table_style,
    document_stylesheet,
)
from app.utils.print_geometry import SAFE_EDGE

INK = colors.HexColor("#111827")
GRID = colors.HexColor("#9ca3af")
MUTED = colors.HexColor("#4b5563")
# Light enough to stay a pale band on a copier, dark enough to survive one.
BAND = colors.HexColor("#e5e7eb")
PANEL = colors.HexColor("#f3f4f6")

# SIDE_MARGIN plus the frame's 6pt padding puts the first ink 0.78" from each
# side: clear of a three-hole punch on the left and of every printer's
# unprintable border on the right (app.utils.print_geometry).
SIDE_MARGIN = 0.7 * inch
VERTICAL_MARGIN = 0.6 * inch
# The page footer sits between the print-safe edge and the frame: the footer
# baseline just above SAFE_EDGE, the "continues" note one line above it.
FOOTER_BASELINE = SAFE_EDGE + 3
_CONTINUED_BASELINE = FOOTER_BASELINE + 12
BOTTOM_MARGIN = _CONTINUED_BASELINE + 14
# Page width less the side margins and the frame's own 6pt padding each side.
CONTENT_WIDTH = letter[0] - 2 * SIDE_MARGIN - 12
LOGO_BOX = 0.9 * inch


def identity_style() -> ParagraphStyle:
    """The small muted line under a department's name."""
    return ParagraphStyle(
        "DepartmentIdentity",
        parent=document_stylesheet()["Normal"],
        fontSize=8.5,
        leading=11,
        textColor=MUTED,
    )


def esc(value: Any) -> str:
    return html.escape(str(value)) if value is not None else ""


def base_styles(prefix: str) -> Dict[str, ParagraphStyle]:
    """The paragraph styles both documents draw from.

    *prefix* keeps the style names distinct per document; reportlab does
    not require it, but it keeps a style dump readable.
    """
    base = document_stylesheet()
    return {
        "org": ParagraphStyle(
            f"{prefix}Org",
            parent=base["Title"],
            fontSize=17,
            leading=21,
            alignment=0,
            spaceAfter=0,
            textColor=INK,
        ),
        "kicker": ParagraphStyle(
            f"{prefix}Kicker",
            parent=base["Normal"],
            fontName=BOLD_FONT,
            fontSize=11,
            leading=14,
            textColor=INK,
        ),
        "election": ParagraphStyle(
            f"{prefix}Election",
            parent=base["Normal"],
            fontSize=12,
            leading=15,
            textColor=MUTED,
        ),
        "contest": ParagraphStyle(
            f"{prefix}Contest",
            parent=base["Normal"],
            fontName=BOLD_FONT,
            fontSize=13,
            leading=16,
            textColor=INK,
        ),
        "note": ParagraphStyle(
            f"{prefix}Note",
            parent=base["Normal"],
            fontName=ITALIC_FONT,
            fontSize=9,
            leading=12,
            textColor=INK,
        ),
        "panel": ParagraphStyle(
            f"{prefix}Panel",
            parent=base["Normal"],
            fontSize=9.5,
            leading=13,
            textColor=INK,
        ),
        "footer": ParagraphStyle(
            f"{prefix}Footer",
            parent=base["Normal"],
            fontSize=8,
            leading=11,
            textColor=MUTED,
            alignment=1,
        ),
    }


def flattened_logo(stored: Optional[str]) -> Optional[Image.Image]:
    """The stored logo as an opaque RGB image, or ``None``.

    ``decode_logo`` reads only ``data:`` URIs (never fetches a URL) and
    returns ``None`` for anything it cannot render. Transparent pixels are
    composited onto white: left transparent they print black on some PDF
    viewers and drivers, and an archival (PDF/A) file may not carry them.
    """
    logo = decode_logo(stored)
    if logo is None:
        return None
    flat = Image.new("RGB", logo.size, (255, 255, 255))
    flat.paste(logo, mask=logo.split()[-1])
    return flat


def logo_flowable(stored: Optional[str]) -> Optional[PdfImage]:
    """The department logo sized for the letterhead, or ``None``.

    ``decode_logo`` reads only ``data:`` URIs (never fetches a URL) and
    returns ``None`` for anything it cannot render, so a missing or broken
    logo leaves a text-only letterhead rather than failing the print.
    """
    flat = flattened_logo(stored)
    if flat is None:
        return None
    scale = LOGO_BOX / max(flat.width, flat.height)
    png = BytesIO()
    flat.save(png, format="PNG")
    png.seek(0)
    return PdfImage(
        png,
        width=flat.width * scale,
        height=flat.height * scale,
    )


def department_identity(organization: Any) -> str:
    """The department's address, phone and FDID on one line, or "".

    Formal letterhead carries them under the name (owner decision,
    2026-11-21), and the organization record already holds them. Blank
    fields are skipped, so a department that has filled in only part of its
    record gets no stray separators.
    """
    if organization is None:
        return ""

    def field(name: str) -> str:
        return str(getattr(organization, name, None) or "").strip()

    street = ", ".join(
        part
        for part in (field("mailing_address_line1"), field("mailing_address_line2"))
        if part
    )
    state_zip = " ".join(
        part for part in (field("mailing_state"), field("mailing_zip")) if part
    )
    address = ", ".join(
        part for part in (street, field("mailing_city"), state_zip) if part
    )
    fdid = field("fdid")
    return " · ".join(
        part
        for part in (address, field("phone"), f"FDID {fdid}" if fdid else "")
        if part
    )


def beside_logo(lines: List[Any], logo: Optional[str], width: float) -> List[Any]:
    """*lines* with the department logo to their left, as one letterhead.

    For documents that set their own page-1 heading. With no usable logo
    the lines are returned unchanged, so the heading reads as it did.
    """
    image = logo_flowable(logo)
    if image is None:
        return lines
    # A heading centred on the page reads as adrift once a logo sits to its
    # left; set beside the logo, every line starts at the same edge.
    for line in lines:
        if isinstance(line, Paragraph) and line.style.alignment != 0:
            line.style = ParagraphStyle(
                f"{line.style.name}BesideLogo", parent=line.style, alignment=0
            )
    gap = 0.2 * inch
    return [
        Table(
            [[image, lines]],
            colWidths=[LOGO_BOX + gap, width - LOGO_BOX - gap],
            style=body_table_style(
                [
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ]
            ),
        )
    ]


def letterhead(
    org_name: Any,
    kicker: str,
    lines: List[Paragraph],
    logo: Optional[str],
    styles: Dict[str, ParagraphStyle],
    fallback_title: str,
    identity: Optional[str] = None,
) -> Table:
    """Logo beside the department name, the document kind and *lines*.

    *identity* (:func:`department_identity`) is set small under the name.
    Without a usable logo the text takes the full width.
    """
    heading_text: List[Any] = [
        Paragraph(esc(org_name) or fallback_title, styles["org"]),
        *([Paragraph(esc(identity), identity_style())] if identity else []),
        Spacer(1, 3),
        Paragraph(kicker, styles["kicker"]),
        *lines,
    ]
    image = logo_flowable(logo)
    if image is not None:
        return Table(
            [[image, heading_text]],
            colWidths=[LOGO_BOX + 0.2 * inch, CONTENT_WIDTH - LOGO_BOX - 0.2 * inch],
            style=body_table_style(
                [
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ]
            ),
        )
    return Table(
        [[heading_text]],
        colWidths=[CONTENT_WIDTH],
        style=body_table_style([("LEFTPADDING", (0, 0), (-1, -1), 0)]),
    )


def heading_band(
    heading: str, notes: List[str], styles: Dict[str, ParagraphStyle]
) -> Table:
    """A shaded band under a heavy rule: *heading* in bold, *notes* below."""
    cells: List[List[Any]] = [[Paragraph(heading, styles["contest"])]]
    cells.extend([[Paragraph(note, styles["note"])] for note in notes])
    return Table(
        cells,
        colWidths=[CONTENT_WIDTH],
        style=body_table_style(
            [
                ("BACKGROUND", (0, 0), (-1, -1), BAND),
                ("LINEABOVE", (0, 0), (-1, 0), 1.5, INK),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("TOPPADDING", (0, 0), (-1, 0), 6),
                ("TOPPADDING", (0, 1), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
                ("BOTTOMPADDING", (0, -1), (-1, -1), 6),
            ]
        ),
    )


def panel(paragraphs: List[Paragraph]) -> Table:
    """A pale boxed panel, for instructions and notices."""
    return Table(
        [[p] for p in paragraphs],
        colWidths=[CONTENT_WIDTH],
        style=body_table_style(
            [
                ("BACKGROUND", (0, 0), (-1, -1), PANEL),
                ("BOX", (0, 0), (-1, -1), 0.75, GRID),
                ("LEFTPADDING", (0, 0), (-1, -1), 10),
                ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                ("TOPPADDING", (0, 0), (-1, -1), 7),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
            ]
        ),
    )


class _RowNamingTable(Table):
    """A ruled table whose rows still say what they are after a page break.

    A row taller than a page is broken inside itself, and ReportLab prints
    each short cell once: the later pages carry the long cell alone, under
    the column headings, with nothing naming the row it belongs to. This
    table puts the cells a caller supplies for that row into those gaps.

    ``_continued`` holds, for each row, a callable returning the row's cells
    for a later page (``None`` where a column stays as ReportLab left it), or
    ``None`` for a row with nothing to repeat. ReportLab builds the pieces of
    a split table itself and copies no attribute of ours to them, so each
    split hands the list on, cut to match the piece's rows.
    """

    _continued: Optional[List[Optional[Callable[[], List[Any]]]]] = None
    # True of what a break left for the pages after it.
    _rest = False

    # Table's own, which the reportlab stubs leave out. Declared, not
    # assigned, so the names still resolve to Table's at run time.
    _calc: Callable[[float, float], None]
    _getFirstPossibleSplitRowPosition: Callable[..., int]
    _splitRows: Callable[..., List[Any]]
    _rowHeights: List[float]
    _cellStyles: List[List[Any]]
    _colWidths: List[float]
    _width: float

    def split(self, availWidth: float, availHeight: float) -> List[Any]:
        if not self.splitInRow:
            return super().split(availWidth, availHeight)
        self._calc(availWidth, availHeight)
        if self._width > availWidth:
            return super().split(availWidth, availHeight)
        # ReportLab breaks between rows first and, failing that, inside one.
        # It fails whenever the first row left does not fit the space left on
        # the page, so a row that would fit the next page whole was cut in
        # two, the second part under column headings of its own. What is left
        # of a table after a break therefore breaks a row only when the row
        # is too tall for any page, and otherwise moves on. The table as it
        # was built keeps ReportLab's order: it stands under its heading
        # band, which it must not leave behind by moving on alone.
        order = [False, True]
        frame = getattr(self, "_frame", None)
        if frame is not None:
            row = self._getFirstPossibleSplitRowPosition(availHeight, ignoreSpans=1)
            headings = sum(self._rowHeights[: self.repeatRows])
            if (
                self.repeatRows <= row < len(self._rowHeights)
                and headings + self._rowHeights[row] > frame._aH
            ):
                order = [True, False]
            elif self._rest:
                order = [False]
        for in_row in order:
            pieces = self._split_naming_rows(availHeight, in_row)
            if pieces:
                return pieces
        if True in order:
            # Two cells of one row are each too tall for a page. Broken
            # anywhere is better than not printed.
            return self._split_naming_rows(availHeight, True, whole_names=False)
        return []

    def _split_naming_rows(
        self, availHeight: float, in_row: bool, whole_names: bool = True
    ) -> List[Any]:
        if in_row:
            # A row is centred, and ReportLab centres a broken row across
            # the break: the short cells print beside the foot of the first
            # page instead of beside the first line of the long one.
            row = self._getFirstPossibleSplitRowPosition(availHeight, ignoreSpans=1)
            if row < len(self._cellStyles):
                for style in self._cellStyles[row]:
                    style.valign = "TOP"
        pieces = self._splitRows(availHeight, doInRowSplit=int(in_row))
        if len(pieces) != 2:
            return pieces
        head, tail = pieces
        if in_row and whole_names:
            # Near the foot of a page the break can fall inside a short cell
            # too: a signer's wrapped name, half on each page. Refuse, so the
            # row starts on the next page, where its short cells fit whole.
            if sum(1 for cell in tail._cellvalues[self.repeatRows] if cell) > 1:
                return []
        head._rest, tail._rest = self._rest, True
        continued = self._continued
        repeated: int = self.repeatRows
        emptied = in_row and not any(tail._cellvalues[repeated])
        if emptied:
            # The break fell after the row's last line, and only the row's
            # bottom padding went over. That is not a row to print, least of
            # all under the names of who signed it.
            if len(tail._cellvalues) == repeated + 1:
                pieces = [head]
            else:
                tail._argH[repeated] = 0
        if continued is None:
            return pieces
        kept = len(head._cellvalues)
        first = kept - 1 if in_row else kept
        head._continued = continued[:kept]
        tail._continued = continued[:repeated] + continued[first:]
        again = continued[first] if in_row and not emptied else None
        cells = again() if again is not None else []
        if cells and self._names_fit(cells, availHeight):
            for column, cell in enumerate(cells):
                if cell is not None and not tail._cellvalues[repeated][column]:
                    tail._cellvalues[repeated][column] = (cell,)
            # ReportLab fixed this row's height from the long cell's
            # remainder; a repeated cell that wraps may need more.
            tail._argH[repeated] = None
        return pieces

    def _names_fit(self, cells: List[Any], availHeight: float) -> bool:
        """Whether a row's repeated cells leave a page room for the row.

        Each later page of a row starts with them. Cells taller than a page
        would be broken in turn and repeated again on the page after, and the
        row would never end; nothing a member or a step is called comes
        near half a page, and past that the row goes unnamed.
        """
        frame = getattr(self, "_frame", None)
        page = frame._aH if frame is not None else availHeight
        widths: List[float] = self._colWidths
        return all(
            cell is None or cell.wrap(width, page)[1] <= page / 2
            for cell, width in zip(cells, widths)
        )


def ruled_table(
    data: List[List[Any]],
    fractions: List[float],
    bold_rows: List[int],
    split_rows: bool = False,
    continued: Optional[List[Optional[Callable[[], List[Any]]]]] = None,
) -> Table:
    """A ruled table under a bold header row, columns sized as fractions.

    No dark header fill and no vertical grid: both print as heavy blocks on
    a black-and-white copier. The section's gray band sits directly above,
    so the header row itself stays white to read as separate from it.
    *bold_rows* (data indexes, header is 0) mark the rows a reader is
    looking for, such as the winners.

    *split_rows* lets a cell taller than a page break inside itself, as in
    :func:`padded`. *continued* then names such a row on its later pages: one
    entry per row of *data*, each a callable returning the cells to print
    there (``None`` to leave a column alone), or ``None`` for a row with
    nothing to repeat.
    """
    commands: List[Any] = [
        ("FONTNAME", (0, 0), (-1, 0), BOLD_FONT),
        ("FONTSIZE", (0, 0), (-1, -1), 10),
        ("TEXTCOLOR", (0, 0), (-1, -1), INK),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LINEBELOW", (0, 0), (-1, 0), 1, INK),
        ("LINEBELOW", (0, 1), (-1, -2), 0.5, GRID),
        ("LINEBELOW", (0, -1), (-1, -1), 1, INK),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
        ("LEFTPADDING", (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
    ]
    for row in bold_rows:
        commands.append(("FONTNAME", (0, row), (-1, row), BOLD_FONT))
    table = _RowNamingTable(
        data,
        colWidths=[CONTENT_WIDTH * f for f in fractions],
        repeatRows=1,
        style=body_table_style(commands),
        splitInRow=1 if split_rows else 0,
    )
    table._continued = continued
    return table


def key_value_table(rows: List[List[Any]], label_fraction: float = 0.35) -> Table:
    """Bold labels beside their values, ruled like :func:`ruled_table`."""
    return Table(
        rows,
        colWidths=[
            CONTENT_WIDTH * label_fraction,
            CONTENT_WIDTH * (1 - label_fraction),
        ],
        style=body_table_style(
            [
                ("FONTSIZE", (0, 0), (-1, -1), 10),
                ("TEXTCOLOR", (0, 0), (-1, -1), INK),
                ("FONTNAME", (0, 0), (0, -1), BOLD_FONT),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LINEBELOW", (0, 0), (-1, -2), 0.5, GRID),
                ("LINEBELOW", (0, -1), (-1, -1), 1, INK),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
            ]
        ),
    )


def padded(
    paragraphs: List[Paragraph], lead: bool = True, split_rows: bool = False
) -> Table:
    """Body text inset to line up with the heading and table text above.

    *lead* is the space that sets the text off from a heading band; a block
    that continues one already under its heading passes ``False``.

    A table breaks across pages between its rows, so one paragraph taller
    than a page cannot be laid out at all. *split_rows* lets such a paragraph
    break inside itself, for text whose length the document does not control;
    the table still breaks between rows wherever it can.
    """
    commands: List[Any] = [("LEFTPADDING", (0, 0), (-1, -1), 8)]
    if lead:
        commands.append(("TOPPADDING", (0, 0), (-1, 0), 8))
    return Table(
        [[p] for p in paragraphs],
        colWidths=[CONTENT_WIDTH],
        style=body_table_style(commands),
        splitInRow=1 if split_rows else 0,
    )


class SectionPart(Flowable):
    """Part of a preview section: one item, under a heading where it needs one.

    The section's first part prints *heading* wherever it falls. A later part
    prints the heading *continued* builds only when it is first on its page,
    so a page a section runs onto says which section it carries on, and an
    item that follows another on the same page gives no room to a heading.

    A part is moved to the next page whole when it does not fit where it
    stands. One too long for a page of its own is split there, and what is
    left over is again a part, so it gets the continued heading too.

    The other documents' sections use it for each thing under their band, with
    *keep_whole* off: such a part breaks where it stands, as its table would.
    """

    # The gap a heading band has before the text under it (see ``padded``).
    _GAP = 8

    def __init__(
        self,
        body: Any,
        continued: Callable[[], Any],
        heading: Optional[Any] = None,
        gap: float = _GAP,
        keep_whole: bool = True,
    ) -> None:
        super().__init__()
        self._keep_whole = keep_whole
        self._body = body
        self._continued = continued
        self._heading = heading
        self._gap = gap
        # A subheading set to stay with what follows it still does. It is
        # copied, not asked for each time: the layout clears it on a flowable
        # it has already bound to the next, and would bind this one for ever.
        self.keepWithNext = body.getKeepWithNext()
        self._band: Optional[Any] = None
        self._band_height = 0.0

    def _at_top(self) -> bool:
        # The frame is known only while it places or splits this flowable.
        frame = getattr(self, "_frame", None)
        return bool(frame is not None and frame._atTop)

    def wrap(self, availWidth: float, availHeight: float) -> Tuple[float, float]:
        self._band = self._heading or (self._continued() if self._at_top() else None)
        self._band_height = 0.0
        if self._band is not None:
            self._band_height = (
                self._band.wrapOn(self.canv, availWidth, availHeight)[1] + self._gap
            )
        width, height = self._body.wrapOn(self.canv, availWidth, availHeight)
        self.width, self.height = width, height + self._band_height
        return self.width, self.height

    def split(self, availWidth: float, availHeight: float) -> List[Any]:
        at_top = self._at_top()
        if self._keep_whole and not at_top:
            return []
        self.wrap(availWidth, availHeight)
        # Lower on the page nothing stands above the body, so it can be told
        # its frame and decide from it, as it would standing there alone.
        # Under a heading the frame overstates the room a fresh page gives.
        if not at_top:
            self._body._frame = getattr(self, "_frame", None)
        try:
            pieces = self._body.split(availWidth, availHeight - self._band_height)
        finally:
            if not at_top:
                del self._body._frame
        # One piece is all of it: a table whose last row lost only its
        # bottom padding to the break leaves nothing for the next page.
        if not pieces or (len(pieces) < 2 and not isinstance(self._body, Table)):
            return []
        return [
            SectionPart(piece, self._continued, heading, self._gap, self._keep_whole)
            for piece, heading in zip(pieces, [self._heading, *[None] * len(pieces)])
        ]

    def getSpaceBefore(self) -> float:
        return float(self._body.getSpaceBefore())

    def getSpaceAfter(self) -> float:
        return float(self._body.getSpaceAfter())

    def draw(self) -> None:
        if self._band is not None:
            self._band.drawOn(self.canv, 0, self.height - self._band_height + self._gap)
        self._body.drawOn(self.canv, 0, 0)


class _SectionGap(Spacer):
    """The space between two things in a section, when both are on a page.

    First on a page it separates nothing, and it would stand between the
    top of the page and what follows it: that would no longer count as
    first there, and would go without the section's continued heading.
    """

    def wrap(self, availWidth: float, availHeight: float) -> Tuple[float, float]:
        frame = getattr(self, "_frame", None)
        if frame is not None and frame._atTop:
            return self.width, 0
        return self.width, self.height


class RoomToStart(Spacer):
    """Moves a list to the next page when it cannot start on this one.

    It stands before a list's *subheading* and takes no room. Where the page
    has too little left for the subheading, the column headings and the
    first rows of *table*, it ends the page, so a subheading is never left
    at the foot of one with its list on the next. The rows are measured as
    they will print: a first row with a long reason needs more than three
    short ones do.
    """

    _ROWS = 3

    def __init__(self, subheading: Any, table: Table) -> None:
        super().__init__(0, 0)
        self._subheading = subheading
        self._table = table

    def wrap(self, availWidth: float, availHeight: float) -> Tuple[float, float]:
        frame = getattr(self, "_frame", None)
        # A fresh page is as much room as there is: ending it would only
        # produce another, and another.
        if frame is None or frame._atTop:
            return 0, 0
        needed = (
            self._subheading.getSpaceBefore()
            + self._subheading.wrapOn(self.canv, availWidth, availHeight)[1]
            + self._subheading.getSpaceAfter()
        )
        self._table.wrapOn(self.canv, availWidth, availHeight)
        heights: List[float] = getattr(self._table, "_rowHeights", None) or []
        needed += sum(heights[: self._table.repeatRows + self._ROWS])
        if needed > availHeight:
            frame.add_generated_content(FrameBreak)
        return 0, 0


def continued_band(
    heading: str, styles: Dict[str, ParagraphStyle]
) -> Callable[[], Any]:
    """What builds the band a section prints on a page it runs onto."""

    def continued() -> Any:
        return heading_band(f"{heading} (continued)", [], styles)

    return continued


def section(
    heading: str, body: List[Any], styles: Dict[str, ParagraphStyle]
) -> KeepTogether:
    """A heading band and what follows it.

    A section that fits a page stays on one. One that does not runs on, and
    each later page it reaches begins with its heading, marked "(continued)":
    these pages are filed and handed round loose, and a page that begins
    part-way through a table does not otherwise say which table.
    """
    continued = continued_band(heading, styles)
    return KeepTogether(
        [
            heading_band(heading, [], styles),
            *[under_heading(part, continued) for part in body],
            Spacer(1, 14),
        ]
    )


def under_heading(part: Any, continued: Callable[[], Any]) -> Any:
    """*part* of a section, able to head a page it is first on.

    ``section`` passes its body through this. A document that sets more out
    under a section's band than it hands to ``section`` (a list that runs
    for pages and is not to be kept whole) passes the rest through it too.
    """
    if isinstance(part, Spacer):
        return _SectionGap(part.width, part.height)
    # Whatever is first on a page says which section it belongs to: what a
    # break leaves of a table, and equally a note that follows a table which
    # ended at the foot of the page before.
    gap = _gap_under_band(part) if isinstance(part, Table) else SectionPart._GAP
    return SectionPart(part, continued, gap=gap, keep_whole=False)


def _gap_under_band(table: Table) -> float:
    """The space a continued heading needs above what is left of *table*.

    A ruled table repeats its column headings, which carry their own space,
    on each page. Padded text has that space only above its first line.
    """
    return 0 if table.repeatRows else SectionPart._GAP


def page_footer(
    label: str, total_pages: Optional[int] = None
) -> Callable[[Any, Any], None]:
    """A page callback printing "*label* · Page N of Y" at the foot of each page.

    These documents are filed and handed round as loose pages, so each page
    names what it belongs to and where it falls in the set: "Page 2" cannot
    say whether a page 3 exists or has gone missing. The caller lays the
    document out once with no *total_pages* (printing "Page N") to learn the
    count, then again with it.
    """

    def draw(canvas: Any, document: Any) -> None:
        canvas.saveState()
        canvas.setFont(BODY_FONT, 8)
        canvas.setFillColor(MUTED)
        canvas.drawCentredString(
            letter[0] / 2,
            FOOTER_BASELINE,
            f"{label} · Page {document.page}"
            + (f" of {total_pages}" if total_pages else ""),
        )
        canvas.restoreState()

    return draw


def page_of_footer(
    label: str, total_pages: int, continued_note: Optional[str] = None
) -> Callable[[Any, Any], None]:
    """A page callback printing "*label* · Page X of Y".

    The caller lays the document out once to learn *total_pages*, then again
    with this footer. Given a *continued_note*, it also prints that on every
    page but the last: a voter handed a two-page ballot must not fold it
    after the first page and leave the second unmarked.
    """

    def draw(canvas: Any, document: Any) -> None:
        canvas.saveState()
        canvas.setFont(BODY_FONT, 8)
        canvas.setFillColor(MUTED)
        canvas.drawCentredString(
            letter[0] / 2,
            FOOTER_BASELINE,
            f"{label} · Page {document.page} of {total_pages}",
        )
        if continued_note and document.page < total_pages:
            canvas.setFont(BOLD_FONT, 9)
            canvas.setFillColor(INK)
            canvas.drawCentredString(letter[0] / 2, _CONTINUED_BASELINE, continued_note)
        canvas.restoreState()

    return draw
