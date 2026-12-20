"""
The finalized member performance evaluation, as a PDF.

It shares the election documents' letterhead (department logo and name),
grayscale palette and heading bands, so a department's formal documents look
like one set and survive a black-and-white copier. The renderer takes plain,
already-formatted data: what the record says, and in which words, is decided
by ``EvaluationDocumentService``; this module only lays it out.

What it never prints: calibration (hidden from the member), drafts, and the
IP address or user agent recorded with a signature (kept for audit, not for
circulation).

The same layout also prints a template builder's preview
(:func:`render_evaluation_preview_pdf`), so what leadership reviews before a
form is published is laid out as the record will be. A preview is marked as
one on every page and carries no fingerprint, since nothing was signed.
"""

from io import BytesIO
from typing import Any, Callable, Dict, List, Optional, Tuple

from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Flowable, KeepTogether, Paragraph, Spacer, Table

from app.utils.election_pdf_style import (
    BOTTOM_MARGIN,
    MUTED,
    SIDE_MARGIN,
    VERTICAL_MARGIN,
    base_styles,
    esc,
    heading_band,
    key_value_table,
    letterhead,
    padded,
    page_footer,
    ruled_table,
)
from app.utils.pdf_fonts import BODY_FONT, BOLD_FONT
from app.utils.pdf_running_header import (
    HeadedDocTemplate,
    RunningHeader,
    page_mark,
)
from app.utils.pdfa import to_pdfa

PREVIEW_MARK = "PREVIEW"
PREVIEW_NOTICE = "NOT A RECORD"
# A preview is passed round on paper and by email, away from the builder that
# said what it was, and it is laid out exactly as a signed evaluation is; with
# a member's figures in it, a page without the mark could be taken for that
# member's record.
_draw_preview_mark = page_mark(PREVIEW_MARK, PREVIEW_NOTICE)


class _SectionPart(Flowable):
    """Part of a preview section: one item, under a heading where it needs one.

    The section's first part prints *heading* wherever it falls. A later part
    prints the heading *continued* builds only when it is first on its page,
    so a page a section runs onto says which section it carries on, and an
    item that follows another on the same page gives no room to a heading.

    A part is moved to the next page whole when it does not fit where it
    stands. One too long for a page of its own is split there, and what is
    left over is again a part, so it gets the continued heading too.

    A record's sections use it for what a break leaves of their tables, with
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
        if len(pieces) < 2:
            return []
        return [
            _SectionPart(piece, self._continued, heading, self._gap, self._keep_whole)
            for piece, heading in zip(pieces, [self._heading, *[None] * len(pieces)])
        ]

    def draw(self) -> None:
        if self._band is not None:
            self._band.drawOn(self.canv, 0, self.height - self._band_height + self._gap)
        self._body.drawOn(self.canv, 0, 0)


class _SectionBody(Flowable):
    """A table of a record's section, as it stands under the section's heading.

    It is the table in every way but one: when it breaks across pages, what
    goes to the later pages goes as ``_SectionPart``, and so prints the
    section's continued heading at the top of each.
    """

    def __init__(self, body: Any, continued: Callable[[], Any], gap: float) -> None:
        super().__init__()
        self._body = body
        self._continued = continued
        self._gap = gap

    def wrap(self, availWidth: float, availHeight: float) -> Tuple[float, float]:
        self.width, self.height = self._body.wrapOn(self.canv, availWidth, availHeight)
        return self.width, self.height

    def split(self, availWidth: float, availHeight: float) -> List[Any]:
        # The table decides how to break from the page it is on, and the
        # frame is told only to the flowable it holds: this one.
        self._body._frame = getattr(self, "_frame", None)
        try:
            pieces = self._body.split(availWidth, availHeight)
        finally:
            del self._body._frame
        if len(pieces) < 2:
            return []
        return [
            pieces[0],
            *[
                _SectionPart(piece, self._continued, gap=self._gap, keep_whole=False)
                for piece in pieces[1:]
            ],
        ]

    def draw(self) -> None:
        self._body.drawOn(self.canv, 0, 0)


def _section(heading: str, body: List[Any], styles: Dict[str, Any]) -> KeepTogether:
    """A heading band and what follows it, as ``section`` lays them out.

    A section that fits a page stays on one. One that does not runs on, and
    each later page it reaches begins with its heading, marked "(continued)":
    these pages are filed and handed round loose, and a page that begins
    part-way through a table does not otherwise say which table.
    """

    def continued() -> Any:
        return heading_band(f"{heading} (continued)", [], styles)

    return KeepTogether(
        [
            heading_band(heading, [], styles),
            *[_under_heading(part, continued) for part in body],
            Spacer(1, 14),
        ]
    )


def _under_heading(part: Any, continued: Callable[[], Any]) -> Any:
    """*part* of a record's section, able to head a page it is first on."""
    if isinstance(part, Table):
        return _SectionBody(part, continued, _gap_under_band(part))
    if isinstance(part, Spacer):
        return part
    # A note under a table is the section's too. When the table ends at the
    # foot of a page the note starts the next, and says what it is a note on.
    return _SectionPart(part, continued, keep_whole=False)


def _gap_under_band(table: Table) -> float:
    """The space a continued heading needs above what is left of *table*.

    A ruled table repeats its column headings, which carry their own space,
    on each page. Padded text has that space only above its first line.
    """
    return 0 if table.repeatRows else _SectionPart._GAP


def _multiline(text: Any) -> str:
    return esc(text).replace("\n", "<br/>")


def _row_named_again(
    what: Any, who: Any, styles: Dict[str, Any], mark: int = 0
) -> Callable[[], List[Any]]:
    """The first two cells of a sign-off or amendment row, for a later page.

    These pages are filed and handed round loose. A reason that runs onto a
    second page must still say whose it is, or it reads as a statement
    nobody made. *mark* is the cell that says "(continued)": the revision
    column is too narrow to hold the word unbroken.
    """

    def cells() -> List[Any]:
        texts = [esc(what), esc(who)]
        texts[mark] += " (continued)"
        return [Paragraph(text, styles["cell"]) for text in texts]

    return cells


def _layout(record: Dict[str, Any], total_pages: Optional[int]) -> Tuple[bytes, int]:
    """One layout pass: the PDF bytes, before PDF/A, and its page count.

    *record* keys: ``org_name``, ``logo``, ``title``, ``member_name``,
    ``evaluator_name``, ``period``, ``coverage``, ``excluded`` (list of
    text), ``figures`` (list of ``(label, value)``), ``sections`` (each
    ``{"title", "items": [{"label", "evaluator", "self"}]}`` where each
    answer is ``{"answer", "notes": [(label, text)]}`` or None),
    ``overall``, ``overall_override`` (``{"label", "reason"}`` when the
    evaluator changed a calculated overall grade, else None), ``grade_rows``
    (``(section, weight, grade)`` for a form graded by section, else empty),
    each section's ``grade`` (``{"calculated", "override", "reason"}`` or
    None), ``overall_comment``, ``self_status``, ``self_comment``,
    ``signatures`` (each ``{"label", "name", "disposition", "comment",
    "signed_at"}``), ``amendments`` (each ``{"revision", "by", "at",
    "reason"}``, absent or empty when never amended), ``response`` (``{"text",
    "submitted_at"}`` for the PDF that carries the member's written response,
    else None), ``content_hash``, ``generated_at``.

    A builder's preview adds ``preview`` (``{"form"}``, which form it shows,
    in words) and may give a section a ``description`` and leave
    ``signatures`` as None for a form nobody signs.
    """
    preview = record.get("preview")
    buf = BytesIO()
    doc = HeadedDocTemplate(
        buf,
        running_header=RunningHeader(
            record.get("org_name"),
            "Member Performance Evaluation",
            record.get("title") if preview else record.get("member_name"),
            record.get("logo"),
        ),
        banner=(
            f"{PREVIEW_MARK} – {PREVIEW_NOTICE} · {record.get('title') or ''} · "
            f"Generated {record.get('generated_at') or ''}"
            if preview
            else None
        ),
        overlay=_draw_preview_mark if preview else None,
        # The canvas otherwise declares Helvetica, never embedded, on every page.
        initialFontName=BODY_FONT,
        pagesize=letter,
        topMargin=VERTICAL_MARGIN,
        bottomMargin=BOTTOM_MARGIN,
        leftMargin=SIDE_MARGIN,
        rightMargin=SIDE_MARGIN,
        title="Member Performance Evaluation",
        author=str(record.get("org_name") or ""),
    )
    styles = base_styles("Eval")
    styles["body"] = ParagraphStyle(
        "EvalBody", parent=styles["panel"], fontSize=10, leading=14
    )
    styles["cell"] = ParagraphStyle(
        "EvalCell", parent=styles["panel"], fontSize=10, leading=12
    )
    styles["item"] = ParagraphStyle(
        "EvalItem",
        parent=styles["body"],
        fontName=BOLD_FONT,
        spaceBefore=8,
    )
    styles["small"] = ParagraphStyle(
        "EvalSmall", parent=styles["panel"], fontSize=9, leading=12, textColor=MUTED
    )

    heading_lines = [
        Paragraph(esc(record.get("title")), styles["election"]),
        Paragraph(f"Generated {esc(record.get('generated_at'))}", styles["small"]),
    ]
    if preview:
        heading_lines.append(
            Paragraph(
                f"Preview of {esc(preview.get('form'))}. Not a record of any "
                "member's evaluation.",
                styles["small"],
            )
        )
    story: List[Any] = [
        letterhead(
            record.get("org_name"),
            "MEMBER PERFORMANCE EVALUATION",
            heading_lines,
            record.get("logo"),
            styles,
            "Member Performance Evaluation",
            identity=record.get("identity"),
        ),
        Spacer(1, 10),
    ]

    # Values are Paragraphs because a bare table cell prints its text
    # literally: an escaped string there puts "O&#x27;Brien" on the page,
    # while an unescaped one in a Paragraph would be parsed as markup.
    def value(text: Any) -> Paragraph:
        return Paragraph(esc(text), styles["cell"])

    details = [
        ["Member", value(record.get("member_name"))],
        ["Evaluator", value(record.get("evaluator_name") or "—")],
        ["Review period", value(record.get("period"))],
        ["Measured over", value(record.get("coverage") or "—")],
    ]
    for line in record.get("excluded") or []:
        details.append(["Left out", value(line)])
    story.append(_section("Details", [key_value_table(details)], styles))

    figures = record.get("figures") or []
    if figures:
        rows: List[List[Any]] = [["Figure", "Value"]]
        rows.extend(
            [
                Paragraph(esc(label), styles["cell"]),
                Paragraph(esc(value), styles["cell"]),
            ]
            for label, value in figures
        )
        story.append(
            _section(
                "Figures",
                [ruled_table(rows, [0.55, 0.45], [], split_rows=True)],
                styles,
            )
        )

    for block in record.get("sections") or []:
        # One group per item, so a preview can break a page between two items
        # and never inside one.
        groups: List[List[Any]] = [[]]
        if block.get("description"):
            groups[0].append(
                Paragraph(_multiline(block.get("description")), styles["small"])
            )
        for item in block.get("items") or []:
            body: List[Any] = [Paragraph(esc(item.get("label")), styles["item"])]
            groups.append(body)
            for who, answer in (
                ("Evaluator", item.get("evaluator")),
                ("Self", item.get("self")),
            ):
                if not answer:
                    continue
                body.append(
                    Paragraph(
                        f"<b>{who}:</b> {_multiline(answer.get('answer'))}",
                        styles["body"],
                    )
                )
                for label, text in answer.get("notes") or []:
                    body.append(
                        Paragraph(
                            f"<i>{esc(label)}:</i> {_multiline(text)}", styles["body"]
                        )
                    )
        grade = block.get("grade")
        if grade:
            body = groups[-1]
            body.append(
                Paragraph(
                    f"<b>Section grade:</b> {esc(grade.get('calculated'))}",
                    styles["body"],
                )
            )
            if grade.get("confirmed"):
                body.append(
                    Paragraph(
                        f"<i>{esc(grade.get('confirmed')).capitalize()}.</i>",
                        styles["body"],
                    )
                )
            if grade.get("override"):
                body.append(
                    Paragraph(
                        f"<b>Evaluator's grade:</b> {esc(grade.get('override'))}",
                        styles["body"],
                    )
                )
                body.append(
                    Paragraph(
                        f"<i>Why:</i> {_multiline(grade.get('reason'))}", styles["body"]
                    )
                )
        heading = esc(block.get("title"))
        # The description stays with the first item, so a page never ends on
        # a heading and its description alone.
        if len(groups) > 1:
            groups[:2] = [groups[0] + groups[1]]
        # A builder's preview carries unsaved edits, so a section can arrive
        # with nothing under its heading yet; reportlab refuses a table with
        # no rows, so such a section prints its heading alone.
        if not preview:
            paragraphs = [p for group in groups for p in group]
            story.append(
                _section(
                    heading,
                    [padded(paragraphs, split_rows=True)] if paragraphs else [],
                    styles,
                )
            )
            continue

        # A record keeps each section on one page. A preview is read for the
        # form's wording, and each item prints its guidance, scale and comment
        # rule, so a section kept whole would often leave most of a page
        # empty above it.
        def continued(heading: str = heading) -> Any:
            return heading_band(f"{heading} (continued)", [], styles)

        if groups[0]:
            story.append(
                _SectionPart(
                    padded(groups[0], lead=False, split_rows=True),
                    continued,
                    heading_band(heading, [], styles),
                )
            )
        else:
            story.append(heading_band(heading, [], styles))
        story.extend(
            _SectionPart(padded(group, lead=False, split_rows=True), continued)
            for group in groups[1:]
        )
        story.append(Spacer(1, 14))

    summary: List[Any] = []
    # Beside the padded summary rather than inside it, as the figures table
    # is: padding added to a full-width table pushes it past the margin.
    grade_table: List[Any] = []
    grade_rows = record.get("grade_rows") or []
    if grade_rows:
        rows = [["Section", "Weight", "Grade"]]
        rows.extend(
            [
                Paragraph(esc(title), styles["cell"]),
                Paragraph(esc(weight), styles["cell"]),
                Paragraph(esc(grade), styles["cell"]),
            ]
            for title, weight, grade in grade_rows
        )
        grade_table.append(ruled_table(rows, [0.4, 0.15, 0.45], []))
    if record.get("overall"):
        summary.append(
            Paragraph(f"<b>Overall:</b> {esc(record.get('overall'))}", styles["body"])
        )
    override = record.get("overall_override")
    if override:
        summary.append(
            Paragraph(
                f"<b>Evaluator's overall grade:</b> {esc(override.get('label'))}",
                styles["body"],
            )
        )
        summary.append(
            Paragraph(
                f"<i>Why:</i> {_multiline(override.get('reason'))}", styles["body"]
            )
        )
    if record.get("overall_comment"):
        summary.append(
            Paragraph(
                f"<b>Evaluator's summary:</b> {_multiline(record.get('overall_comment'))}",
                styles["body"],
            )
        )
    summary.append(
        Paragraph(
            f"<b>Self-evaluation:</b> {esc(record.get('self_status'))}", styles["body"]
        )
    )
    if record.get("self_comment"):
        summary.append(
            Paragraph(
                f"<b>Member's comments:</b> {_multiline(record.get('self_comment'))}",
                styles["body"],
            )
        )
    story.append(
        _section("Summary", [*grade_table, padded(summary, split_rows=True)], styles)
    )

    # Only a preview leaves the signatures out: a self-evaluation is
    # submitted, not signed. A record always prints the table, empty or not.
    if not (preview and record.get("signatures") is None):
        signature_rows: List[List[Any]] = [["Step", "Signed by", "Signature", "Date"]]
        signature_continued: List[Optional[Callable[[], List[Any]]]] = [None]
        for sig in record.get("signatures") or []:
            signature_continued.append(
                _row_named_again(sig.get("label"), sig.get("name"), styles)
            )
            disposition = esc(sig.get("disposition"))
            if sig.get("comment"):
                disposition += f"<br/><i>Reason:</i> {_multiline(sig.get('comment'))}"
            signature_rows.append(
                [
                    Paragraph(esc(sig.get("label")), styles["cell"]),
                    Paragraph(esc(sig.get("name")), styles["cell"]),
                    Paragraph(disposition, styles["cell"]),
                    Paragraph(esc(sig.get("signed_at")), styles["cell"]),
                ]
            )
        signature_note = (
            "These are the signatures this form's workflow collects, in "
            "order. Nobody has signed this preview. A member's "
            "acknowledgement records that they received the evaluation. It "
            "does not mean they agree with it."
            if preview
            else "A member's acknowledgement records that they received this "
            "evaluation. It does not mean they agree with it. Each "
            "signature was given by the signer, signed in and having "
            "re-confirmed their identity, on the record fingerprinted below."
        )
        story.append(
            _section(
                "Signatures",
                [
                    ruled_table(
                        signature_rows,
                        [0.22, 0.24, 0.32, 0.22],
                        [],
                        split_rows=True,
                        continued=signature_continued,
                    ),
                    Spacer(1, 6),
                    Paragraph(signature_note, styles["small"]),
                ],
                styles,
            )
        )
    amendments = record.get("amendments") or []
    if amendments:
        amendment_rows: List[List[Any]] = [["Revision", "Amended by", "Date", "Reason"]]
        amendment_continued: List[Optional[Callable[[], List[Any]]]] = [None]
        for amendment in amendments:
            amendment_continued.append(
                _row_named_again(
                    amendment.get("revision"), amendment.get("by"), styles, mark=1
                )
            )
            amendment_rows.append(
                [
                    Paragraph(esc(amendment.get("revision")), styles["cell"]),
                    Paragraph(esc(amendment.get("by")), styles["cell"]),
                    Paragraph(esc(amendment.get("at")), styles["cell"]),
                    Paragraph(_multiline(amendment.get("reason")), styles["cell"]),
                ]
            )
        story.append(
            _section(
                "Amendments",
                [
                    ruled_table(
                        amendment_rows,
                        [0.12, 0.22, 0.22, 0.44],
                        [],
                        split_rows=True,
                        continued=amendment_continued,
                    ),
                    Spacer(1, 6),
                    Paragraph(
                        "This evaluation was reopened after it was finalized. "
                        "The text of each earlier revision was not kept; the "
                        "signatures above are those given on this revision.",
                        styles["small"],
                    ),
                ],
                styles,
            )
        )
    response = record.get("response")
    if response:
        story.append(
            _section(
                "Member's written response",
                [
                    padded(
                        [
                            Paragraph(_multiline(response.get("text")), styles["body"]),
                            Paragraph(
                                f"Submitted {esc(response.get('submitted_at'))}, after "
                                "the evaluation was final. The signatures above were "
                                "given on the evaluation before this response; the "
                                "fingerprint below does not cover it.",
                                styles["small"],
                            ),
                        ],
                        split_rows=True,
                    )
                ],
                styles,
            )
        )
    story.append(
        Paragraph(
            (
                "This preview was made from a form as it stood in the template "
                "builder, which may differ from any published version. It is "
                "stored nowhere and has no record fingerprint."
                if preview
                else f"Record fingerprint (SHA-256): {esc(record.get('content_hash'))}"
            ),
            styles["small"],
        )
    )

    footer = page_footer(
        (
            f"{PREVIEW_MARK} – {PREVIEW_NOTICE} · {record.get('title') or ''}"
            if preview
            else f"Member performance evaluation · {record.get('member_name') or ''}"
        ),
        total_pages,
    )
    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    return buf.getvalue(), doc.page


def render_evaluation_pdf(record: Dict[str, Any]) -> bytes:
    """Lay out a finalized evaluation and return the PDF bytes.

    See :func:`_layout` for the *record* keys.
    """
    # Laid out twice: the footer is drawn on the canvas, outside the frame, so
    # it cannot change the layout, and the first pass's page count is the
    # second's total.
    _, pages = _layout(record, None)
    pdf, _ = _layout(record, pages)
    # The finalized evaluation is a personnel record: archival PDF/A-2b.
    return to_pdfa(pdf)


def render_evaluation_preview_pdf(record: Dict[str, Any]) -> bytes:
    """Lay out a template builder's preview and return the PDF bytes.

    *record* is :func:`_layout`'s, with ``preview`` set. Not converted to
    PDF/A: that profile is for records a department keeps, which a preview
    is not.
    """
    if not record.get("preview"):
        raise ValueError("A preview record must say which form it shows.")
    _, pages = _layout(record, None)
    pdf, _ = _layout(record, pages)
    return pdf
