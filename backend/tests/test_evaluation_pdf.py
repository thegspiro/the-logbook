"""The finalized evaluation PDF prints the record in words, escapes what
members typed, states that an acknowledgement is not agreement, and leaves
out what was recorded for audit only."""

import re
from io import BytesIO

import pytest
from pypdf import PdfReader

from app.services.evaluation_document_service import (
    excluded_line,
    figure_detail,
    format_figure,
)
from app.utils.evaluation_pdf import (
    render_evaluation_pdf,
    render_evaluation_preview_pdf,
)

pytestmark = [pytest.mark.unit]

RECORD = {
    "org_name": "Falls Church VFD",
    "logo": None,
    "title": "Operational Annual",
    "member_name": "Pat Rivera-Núñez",
    "evaluator_name": "Jordan Captain",
    "period": "2025 Annual · Jan 1, 2025 – Dec 31, 2025",
    "coverage": "Feb 1, 2025 – Dec 31, 2025",
    "excluded": ["Leave of absence, 2025-06-01 – 2025-06-30"],
    "figures": [("Training hours", "42.5 h"), ("Business meeting attendance", "75%")],
    "sections": [
        {
            "title": "Core duties",
            "items": [
                {
                    "label": "Training",
                    "evaluator": {
                        "answer": "Exceeds",
                        "notes": [
                            (
                                "Why the rating differs from the figures",
                                "Led <every> drill & more",
                            )
                        ],
                    },
                    "self": {"answer": "Meets", "notes": []},
                }
            ],
        }
    ],
    "overall": "75% (weighted)",
    "overall_comment": "A strong year.",
    "self_status": "Submitted",
    "self_comment": None,
    "signatures": [
        {
            "label": "Member acknowledgement",
            "name": "Pat Rivera-Núñez",
            "disposition": "Refused to sign",
            "comment": "I dispute the training rating.",
            "signed_at": "Jan 20, 2026 9:15 AM EST",
        }
    ],
    "content_hash": "a" * 64,
    "generated_at": "Jan 20, 2026 9:15 AM EST",
}


def _text(pdf: bytes) -> str:
    return " ".join(page.extract_text() for page in PdfReader(BytesIO(pdf)).pages)


def test_it_prints_the_record():
    pdf = render_evaluation_pdf(RECORD)
    assert pdf.startswith(b"%PDF")
    text = " ".join(_text(pdf).split())
    for expected in (
        "Falls Church VFD",
        "MEMBER PERFORMANCE EVALUATION",
        "Pat Rivera-Núñez",
        "Jordan Captain",
        "42.5 h",
        "Leave of absence",
        "Exceeds",
        "Led <every> drill & more",
        "75% (weighted)",
        "Refused to sign",
        "I dispute the training rating.",
        "does not mean they agree",
        "a" * 64,
    ):
        assert expected in text, expected


PREVIEW = {
    **RECORD,
    "member_name": "Sample member",
    "evaluator_name": None,
    "content_hash": None,
    "signatures": [
        {
            "label": "Chief's approval",
            "name": "Fire Chief",
            "disposition": "Not signed",
            "comment": None,
            "signed_at": "—",
        }
    ],
    "preview": {"form": "the evaluator's form"},
}


def _pages(pdf: bytes) -> list[str]:
    return [
        " ".join(page.extract_text().split()) for page in PdfReader(BytesIO(pdf)).pages
    ]


def test_a_preview_says_so_on_every_page_and_claims_no_fingerprint():
    # Enough sections to run past the first page.
    record = {**PREVIEW, "sections": RECORD["sections"] * 30}
    pages = _pages(render_evaluation_preview_pdf(record))

    assert len(pages) > 1
    for page in pages:
        # The banner, the footer and the diagonal mark each carry it.
        assert page.count("NOT A RECORD") >= 3, page
        assert "PREVIEW" in page
    text = " ".join(pages)
    assert "Preview of the evaluator's form" in text
    assert "Operational Annual" in text
    assert "Chief's approval" in text
    assert "Nobody has signed this preview" in text
    assert "has no record fingerprint" in text
    assert "Record fingerprint (SHA-256)" not in text
    assert "on the record fingerprinted below" not in text


def _long_section(items: int) -> dict:
    """One section too tall for what is left of page one, shorter than a page."""
    return {
        "title": "Core duties",
        "description": "What every member is rated on.",
        "items": [
            {
                "label": f"Duty {n}",
                "evaluator": {
                    "answer": "—",
                    "notes": [
                        ("Guidance", f"What to look for in duty {n}."),
                        ("Rated", "Below, Meets or Exceeds"),
                        ("Comment", f"Optional for duty {n}"),
                    ],
                },
                "self": None,
            }
            for n in range(1, items + 1)
        ],
    }


def _page_of(pages: list[str], text: str) -> int:
    found = [number for number, page in enumerate(pages, 1) if text in page]
    assert len(found) == 1, (text, found)
    return found[0]


def test_a_preview_section_starts_where_the_last_ended_and_breaks_between_items():
    record = {**PREVIEW, "sections": [_long_section(5)]}
    pages = _pages(render_evaluation_preview_pdf(record))

    # Not pushed whole to page two, leaving most of page one empty.
    assert "Core duties" in pages[0]
    assert _page_of(pages, "What every member is rated on.") == 1
    assert _page_of(pages, "Core duties (continued)") == 2
    assert _page_of(pages, "Duty 1 ") == 1
    assert _page_of(pages, "Duty 5 ") == 2
    # A break falls between items, never inside one.
    for n in range(1, 6):
        on = _page_of(pages, f"Duty {n} ")
        assert _page_of(pages, f"What to look for in duty {n}.") == on
        assert _page_of(pages, f"Optional for duty {n}") == on


def test_a_preview_section_that_runs_on_is_headed_continued_on_each_later_page():
    record = {**PREVIEW, "sections": [_long_section(14), _long_section(1)]}
    pages = _pages(render_evaluation_preview_pdf(record))

    # Fourteen items run over four pages; the one-item section then starts
    # on the fourth under its own heading.
    assert [page.count("Core duties (continued)") for page in pages[:4]] == [0, 1, 1, 1]
    for page in pages[1:4]:
        # At the top of the page, before its first item.
        assert page.index("Core duties (continued)") < page.index("Duty ")
    last = pages[3]
    assert last.index("Duty 14 ") < last.index("What every member is rated on.")
    assert " ".join(pages).count("(continued)") == 3


def _section_with_a_long_item(options: int, first: bool = False) -> dict:
    """A section holding one item with *options* long checklist options."""
    block = _long_section(1 if first else 2)
    block["items"][-1]["evaluator"]["notes"] = [
        ("Guidance", "Look for this. " * 60),
        *[("Option", f"choice{n} " + "and more " * 14) for n in range(options)],
    ]
    return block


def _choices_by_page(pages: list[str]) -> list[int]:
    return [page.count("choice") for page in pages]


@pytest.mark.parametrize("first", [False, True])
def test_a_preview_item_longer_than_a_page_spills_under_a_continued_heading(first):
    record = {**PREVIEW, "sections": [_section_with_a_long_item(40, first)]}
    pages = _pages(render_evaluation_preview_pdf(record))

    spread = [n for n, count in enumerate(_choices_by_page(pages)) if count]
    assert len(spread) >= 2, spread
    assert sum(_choices_by_page(pages)) == 40
    for n in spread[1:]:
        # The page the item runs onto says which section it belongs to,
        # before the first of the options on it.
        page = pages[n]
        assert page.count("Core duties (continued)") == 1, page
        assert page.index("Core duties (continued)") < page.index("choice")


@pytest.mark.parametrize("options", range(8, 16))
def test_no_preview_page_carries_part_of_a_section_without_its_heading(options):
    # Across the lengths where the item goes from fitting a page to not.
    record = {**PREVIEW, "sections": [_section_with_a_long_item(options)]}
    pages = _pages(render_evaluation_preview_pdf(record))

    assert sum(_choices_by_page(pages)) == options
    for page in pages:
        if "choice" in page or "Duty " in page:
            assert "Core duties" in page, page


def test_a_preview_section_that_fits_its_page_has_no_continued_heading():
    record = {**PREVIEW, "sections": [_long_section(2)]}
    text = " ".join(_pages(render_evaluation_preview_pdf(record)))

    assert "(continued)" not in text


def test_a_record_keeps_a_section_on_one_page():
    record = {**RECORD, "sections": [_long_section(5)]}
    pages = _pages(render_evaluation_pdf(record))

    assert _page_of(pages, "Core duties") == 2
    assert _page_of(pages, "Duty 1 ") == 2
    assert _page_of(pages, "Optional for duty 5") == 2


def _numbered_words(prefix: str, length: int) -> str:
    """*length* characters of distinct words, so the last can be looked for."""
    words: list[str] = []
    while len(" ".join(words)) < length:
        words.append(f"{prefix}{len(words) + 1}")
    return " ".join(words[:-1])


# The longest text each field accepts: MAX_ANSWER_TEXT for an answer, a
# summary and a written response, 2000 for a sign-off and an amendment.
_LONG_ANSWER = _numbered_words("w", 5000)
_LONG_REASON = _numbered_words("r", 2000)


@pytest.mark.parametrize(
    ("field", "text"),
    [
        (
            {
                "sections": [
                    {
                        "title": "Core duties",
                        "items": [
                            {
                                "label": "Training",
                                "evaluator": {
                                    "answer": "Meets",
                                    "notes": [("Comment", _LONG_ANSWER)],
                                },
                                "self": None,
                            }
                        ],
                    }
                ]
            },
            _LONG_ANSWER,
        ),
        ({"overall_comment": _LONG_ANSWER}, _LONG_ANSWER),
        ({"self_comment": _LONG_ANSWER}, _LONG_ANSWER),
        (
            {"response": {"text": _LONG_ANSWER, "submitted_at": "Jan 22, 2026"}},
            _LONG_ANSWER,
        ),
        (
            {"signatures": [{**RECORD["signatures"][0], "comment": _LONG_REASON}]},
            _LONG_REASON,
        ),
        (
            {
                "amendments": [
                    {
                        "revision": "2",
                        "by": "Jordan Captain",
                        "at": "Jan 21, 2026",
                        "reason": _LONG_REASON,
                    }
                ]
            },
            _LONG_REASON,
        ),
    ],
    ids=[
        "item comment",
        "overall comment",
        "member's comments",
        "written response",
        "sign-off reason",
        "amendment reason",
    ],
)
def test_a_record_prints_text_longer_than_a_page_in_full(field, text):
    # One paragraph of the longest text a field accepts is taller than a
    # page. It used to stop the PDF being made at all.
    pages = _pages(render_evaluation_pdf({**RECORD, **field}))
    words = " ".join(pages).split()

    first, last = text.split()[0], text.split()[-1]
    assert words.count(first) == 1
    assert words.count(last) == 1
    assert _page_of(pages, f" {first} ") < _page_of(pages, f" {last}")


def test_a_record_prints_a_list_figure_longer_than_a_page_in_full():
    # A waiver history is one line per request with no cap, and a list figure
    # is one cell of the Figures table. A busy year made that cell taller
    # than a page and the PDF could not be made.
    lines = [
        f"Request{n}: Jan {n % 28 + 1}, 2025, Monthly drill, approved by "
        "Jordan Captain, category work conflict, attachment on file"
        for n in range(60)
    ]
    figure = ("Training session waiver history", "; ".join(lines))
    pages = _pages(render_evaluation_pdf({**RECORD, "figures": [figure]}))
    words = " ".join(pages).split()

    assert words.count("Request0:") == 1
    assert words.count("Request59:") == 1
    assert _page_of(pages, "Request0:") < _page_of(pages, "Request59:")


def _many(prefix: str, count: int) -> list[str]:
    return [f"{prefix}{n}" for n in range(1, count + 1)]


# Each case runs one section of the record past a page: the fields that make
# it long, the section's heading, and a word from its first and last lines.
@pytest.mark.parametrize(
    ("field", "heading", "first", "last"),
    [
        (
            {"excluded": [f"Leave {n}" for n in _many("x", 60)]},
            "Details",
            "x1",
            "x60",
        ),
        (
            {"figures": [(f"Figure {n}", "1") for n in _many("f", 60)]},
            "Figures",
            "f1",
            "f60",
        ),
        ({"sections": [_long_section(14)]}, "Core duties", "Duty 1", "duty 14"),
        ({"overall_comment": _LONG_ANSWER}, "Summary", "w1", "w1017"),
        (
            {
                "signatures": [
                    {**RECORD["signatures"][0], "name": name, "comment": "No. " * 60}
                    for name in _many("Signer", 18)
                ]
            },
            "Signatures",
            "Signer1",
            "Signer18",
        ),
        (
            {
                "amendments": [
                    {
                        "revision": "2",
                        "by": "Alex Amender",
                        "at": "Jan 21, 2026",
                        "reason": _LONG_REASON,
                    }
                ]
            },
            "Amendments",
            "r1",
            "r421",
        ),
        (
            {"response": {"text": _LONG_ANSWER, "submitted_at": "Jan 22, 2026"}},
            "Member's written response",
            "w1",
            "w1017",
        ),
    ],
    ids=[
        "details",
        "figures",
        "form section",
        "summary",
        "signatures",
        "amendments",
        "written response",
    ],
)
def test_a_record_section_names_itself_on_each_page_it_runs_onto(
    field, heading, first, last
):
    # A filed record is handed round as loose pages. A page a section runs
    # onto began with whatever came next, under no heading at all.
    pages = _pages(render_evaluation_pdf({**RECORD, **field}))
    begun = re.compile(re.escape(heading) + r"(?! \(continued\))")
    start = next(n for n, page in enumerate(pages, 1) if begun.search(page))
    end = _page_of(pages, f" {last}")

    assert _page_of(pages, f" {first} ") in (start, start + 1)
    assert end > start
    assert f"{heading} (continued)" not in pages[start - 1]
    for page in pages[start:end]:
        assert f"{heading} (continued)" in page
    assert " ".join(pages).count(f"{heading} (continued)") == end - start


@pytest.mark.parametrize("lines", range(84, 100))
@pytest.mark.parametrize(
    ("heading", "note"),
    [
        ("Signatures", "It does not mean they agree with it."),
        ("Amendments", "The text of each earlier revision was not kept"),
    ],
)
def test_a_note_under_a_table_is_never_alone_under_no_heading(heading, note, lines):
    # Each table is followed by a note on what it records. When the table
    # ends at the foot of a page the note starts the next one, and it is
    # part of the section like any row.
    long = "\n".join(f"line{n}" for n in range(lines))
    record = {
        **RECORD,
        "signatures": [{**RECORD["signatures"][0], "comment": long}],
        "amendments": [
            {"revision": "2", "by": "Alex Amender", "at": "Jan 21", "reason": long}
        ],
    }
    pages = _pages(render_evaluation_pdf(record))
    page = pages[_page_of(pages, note) - 1]

    assert heading in page


@pytest.mark.parametrize("lines", range(40, 56))
@pytest.mark.parametrize("signers", [1, 2])
def test_a_sign_off_row_that_ends_at_a_page_break_leaves_no_empty_row(lines, signers):
    # A break after a reason's last line sends only the row's padding over.
    # That printed as a row naming the signer again, with nothing signed.
    first = {
        **RECORD["signatures"][0],
        "comment": "\n".join(f"line{n}" for n in range(lines)),
    }
    second = {**RECORD["signatures"][0], "label": "Chief review", "name": "Lee Later"}
    record = {**RECORD, "signatures": [first, second][:signers]}
    pages = _pages(render_evaluation_pdf(record))
    last = _page_of(pages, f"line{lines - 1}")

    for page in pages[last:]:
        assert "acknowledgement (continued)" not in page
    if signers == 2:
        assert "Lee Later" in "".join(pages)


def test_a_record_section_that_fits_its_page_is_not_marked_continued():
    record = {
        **RECORD,
        "sections": [_long_section(5)],
        "amendments": [
            {"revision": "2", "by": "A", "at": "Jan 21, 2026", "reason": "Typo."}
        ],
        "response": {"text": "Noted.", "submitted_at": "Jan 22, 2026"},
    }

    assert "(continued)" not in " ".join(_pages(render_evaluation_pdf(record)))


def _reason_pages(pages: list[str], prefix: str) -> list[str]:
    """The pages carrying any of a reason's numbered words."""
    return [
        page
        for page in pages
        if any(re.fullmatch(prefix + r"\d+", word) for word in page.split())
    ]


def _top_of(pdf: bytes, page_number: int, word: str) -> float:
    """How high on a page, in points from its foot, *word* is first printed."""
    found: list[float] = []

    def visit(text, cm, tm, _font, _size):
        if word in text.split():
            found.append(cm[5] + tm[5])

    PdfReader(BytesIO(pdf)).pages[page_number - 1].extract_text(visitor_text=visit)
    return max(found)


# 2000 characters is the longest reason a field accepts and fills two
# pages. The longer one is not reachable through the API; it is here because
# a row that breaks twice is where the later pages lose track of their row.
@pytest.mark.parametrize("length", [2000, 6000])
def test_each_page_of_a_long_sign_off_reason_names_who_gave_it(length):
    # A filed record is handed round as loose pages. A refusal reason on a
    # page that does not say who refused is a statement nobody made.
    reason = _numbered_words("r", length)
    record = {
        **RECORD,
        "signatures": [
            {**RECORD["signatures"][0], "label": "Evaluator sign-off"},
            {
                "label": "Chief review",
                "name": "Sam Signer",
                "disposition": "Refused to sign",
                "comment": reason,
                "signed_at": "Jan 22, 2026 9:15 AM EST",
            },
        ],
    }
    pdf = render_evaluation_pdf(record)
    carrying = _reason_pages(_pages(pdf), "r")

    assert len(carrying) >= 2
    assert "Chief review" in carrying[0]
    assert "Sam Signer" in carrying[0]
    assert "Chief review (continued)" not in carrying[0]
    for page in carrying[1:]:
        assert "Chief review (continued)" in page
        assert "Sam Signer" in page
    assert " ".join(carrying).split().count("r1") == 1
    # One set of column headings to a page: a row too tall for any page is
    # broken where it stands, not restarted under headings of its own.
    assert all(page.count("Signed by") == 1 for page in carrying)


@pytest.mark.parametrize("length", [2000, 6000])
def test_each_page_of_a_long_amendment_reason_names_its_revision(length):
    reason = _numbered_words("r", length)
    record = {
        **RECORD,
        "amendments": [
            {
                "revision": "2",
                "by": "Alex Amender",
                "at": "Jan 21, 2026",
                "reason": reason,
            }
        ],
    }
    carrying = _reason_pages(_pages(render_evaluation_pdf(record)), "r")

    assert len(carrying) >= 2
    assert "Alex Amender" in carrying[0]
    assert "(continued)" not in carrying[0]
    for page in carrying[1:]:
        assert "2 Alex Amender (continued)" in page


@pytest.mark.parametrize("lines_before", range(40, 50))
def test_a_long_reason_never_starts_beside_part_of_a_name(lines_before):
    # A row too tall for a page starts in the space left on the current one.
    # With only a line or two left, the break fell inside the author's
    # wrapped name as well: the page the reason began on named half of them.
    author = "María Fernanda de los Ángeles Hernández de la Cruz"
    record = {
        **RECORD,
        "amendments": [
            {
                "revision": "2",
                "by": "Jordan Captain",
                "at": "Jan 21, 2026",
                "reason": "\n".join(f"a{n}" for n in range(lines_before)),
            },
            {
                "revision": "3",
                "by": author,
                "at": "Jan 22, 2026",
                "reason": "\n".join(f"b{n}" for n in range(65)),
            },
        ],
    }
    carrying = _reason_pages(_pages(render_evaluation_pdf(record)), "b")

    assert len(carrying) >= 2
    assert author in carrying[0]
    assert f"{author} (continued)" not in carrying[0]
    for page in carrying[1:]:
        assert f"{author} (continued)" in page


def test_a_name_taller_than_a_page_is_printed_once_and_not_repeated():
    # Nothing the API accepts is this long. The renderer takes what it is
    # given, though, and repeating a name that itself runs past a page on
    # every later page of its row never finished laying the row out.
    name = _numbered_words("n", 5000)
    reason = _numbered_words("r", 6000)
    record = {
        **RECORD,
        "signatures": [
            {
                "label": "Chief review",
                "name": name,
                "disposition": "Refused to sign",
                "comment": reason,
                "signed_at": "Jan 22, 2026 9:15 AM EST",
            }
        ],
    }
    words = " ".join(_pages(render_evaluation_pdf(record))).split()

    assert words.count("n1") == 1
    assert words.count(name.split()[-1]) == 1
    assert words.count(reason.split()[-1]) == 1


def test_a_long_sign_off_reason_starts_beside_who_gave_it():
    # The row is centred when it fits a page. Centred across a page break,
    # the signer printed beside the foot of the first page of the reason.
    record = {
        **RECORD,
        "signatures": [
            {
                "label": "Chief review",
                "name": "Sam Signer",
                "disposition": "Refused to sign",
                "comment": _LONG_REASON,
                "signed_at": "Jan 22, 2026 9:15 AM EST",
            }
        ],
    }
    pdf = render_evaluation_pdf(record)
    pages = _pages(pdf)
    first = pages.index(_reason_pages(pages, "r")[0]) + 1

    assert abs(_top_of(pdf, first, "Signer") - _top_of(pdf, first, "Refused")) < 2


def test_a_sign_off_row_that_fits_a_page_is_never_broken():
    # Enough rows to fill several pages, none of them taller than one. A row
    # that did not fit the foot of a page was cut in two there, the second
    # part under a repeat of the column headings.
    signatures = [
        {**RECORD["signatures"][0], "comment": "Disagrees with the rating. " * times}
        for times in (1, 6, 20)
    ] * 6
    pages = _pages(render_evaluation_pdf({**RECORD, "signatures": signatures}))
    carrying = [page for page in pages if "Signed by" in page]

    assert len(carrying) >= 3
    assert all(page.count("Signed by") == 1 for page in carrying)
    assert sum(page.count("Refused to sign") for page in carrying) == 18
    assert "acknowledgement (continued)" not in " ".join(pages)


def test_a_preview_of_a_form_nobody_signs_has_no_signature_table():
    record = {
        **PREVIEW,
        "signatures": None,
        "preview": {"form": "the self-evaluation form"},
    }
    text = " ".join(_pages(render_evaluation_preview_pdf(record)))

    assert "Preview of the self-evaluation form" in text
    assert "Signatures" not in text
    assert "Signed by" not in text


def test_a_preview_of_a_draft_section_with_no_items_yet_prints_its_heading():
    # The builder previews unsaved edits, and a section just added has no
    # items and no description; publishing refuses it, previewing must not.
    # reportlab refuses a table with no rows, which reached the builder as a
    # 400 naming a Table object.
    record = {
        **PREVIEW,
        "sections": [
            *RECORD["sections"],
            {"title": "Section still being written", "items": [], "grade": None},
        ],
    }
    text = " ".join(_pages(render_evaluation_preview_pdf(record)))

    assert "Section still being written" in text
    assert "Training" in text


def test_a_record_is_never_marked_a_preview():
    text = " ".join(_pages(render_evaluation_pdf(RECORD)))

    assert "PREVIEW" not in text
    assert "NOT A RECORD" not in text
    assert "Record fingerprint (SHA-256)" in text
    assert "Signed by" in text


def test_the_preview_renderer_refuses_a_record():
    with pytest.raises(ValueError, match="which form it shows"):
        render_evaluation_preview_pdf(RECORD)


def test_a_member_cannot_inject_markup():
    record = {**RECORD, "overall_comment": "<b>bold</b> <font size=40>x</font>"}
    text = _text(render_evaluation_pdf(record))
    assert "<b>bold</b>" in text


@pytest.mark.parametrize(
    ("entry", "unit", "expected"),
    [
        ({"available": True, "value": 66.7}, "percent", "66.7%"),
        ({"available": True, "value": 11.5}, "hours", "11.5 h"),
        ({"available": True, "value": 4.2}, "rating", "4.2 / 5"),
        ({"available": True, "value": 12}, "count", "12"),
        (
            {"available": False, "value": None, "note": "Call tracking is off."},
            "percent",
            "Call tracking is off.",
        ),
        (
            {
                "available": True,
                "value": [{"label": "EMT", "expires_on": "2027-03-01"}],
            },
            "list",
            "EMT (expires Mar 1, 2027)",
        ),
        ({"available": True, "value": []}, "list", "None"),
        (None, "count", "Not measured"),
    ],
)
def test_figures_read_as_the_screens_show_them(entry, unit, expected):
    assert format_figure(entry, unit) == expected


@pytest.mark.parametrize(
    ("key", "entry", "expected"),
    [
        (
            "events.meeting_attendance_pct",
            {"available": True, "value": 75.0, "attended": 6, "held": 8},
            "6 of 8 meetings attended",
        ),
        (
            "training.requirements_met_pct",
            {"available": True, "value": 100.0, "met": 1, "total": 1},
            "1 of 1 requirement met",
        ),
        (
            "training.session_attendance_pct",
            {
                "available": True,
                "value": 90.0,
                "attended": 9,
                "held": 12,
                "excused": 2,
                "required_pct": 60.0,
                "requirement": "Drill attendance",
            },
            "9 of 10 sessions attended (2 excused); Drill attendance requires 60%",
        ),
        (
            "calls.response_pct",
            {
                "available": True,
                "value": 100.0,
                "responses": 130,
                "department_calls": 120,
                "capped": True,
            },
            "130 responses to 120 department calls; shown as 100% because shift "
            "call credit exceeds the department's call log",
        ),
        (
            "shifts.hours",
            {"available": True, "value": 40.0, "external_hours": 12.5},
            "Not included: 12.5 h for other agencies",
        ),
        (
            "shifts.hours",
            {"available": True, "value": 40.0, "external_hours": 0.0},
            None,
        ),
        (
            "shifts.hours",
            {
                "available": True,
                "value": 40.0,
                "external_hours": 12.5,
                "breakdown": "4 shifts",
            },
            "4 shifts. Not included: 12.5 h for other agencies",
        ),
        (
            "training.hours",
            {
                "available": True,
                "value": 68.75,
                "breakdown": "9 training records: Continuing Education 68.75 h",
            },
            "9 training records: Continuing Education 68.75 h",
        ),
        (
            "meetings.waivers_summary",
            {"available": True, "value": 3, "breakdown": "2 approved, 1 denied"},
            "2 approved, 1 denied",
        ),
        # A snapshot taken before a source stored its counts has no detail,
        # and an unavailable figure's note already says everything.
        ("events.meeting_attendance_pct", {"available": True, "value": 75.0}, None),
        ("calls.response_pct", {"available": False, "value": None, "note": "x"}, None),
    ],
)
def test_figure_details_state_the_counts_behind_the_value(key, entry, expected):
    assert figure_detail(key, entry) == expected


@pytest.mark.parametrize(
    ("excluded", "expected"),
    [
        (
            {"start": "2026-08-10", "end": "2026-12-31", "reason": "leave"},
            "Leave of absence, Aug 10, 2026 – Dec 31, 2026",
        ),
        (
            {"start": "2026-04-01", "end": "2026-06-30", "reason": "separation"},
            "Not a member, Apr 1, 2026 – Jun 30, 2026",
        ),
        # A value that is not a date is printed as stored, not dropped.
        (
            {"start": "soon", "end": None, "reason": "leave"},
            "Leave of absence, soon – —",
        ),
    ],
)
def test_left_out_ranges_print_dates_like_the_rest_of_the_page(excluded, expected):
    assert excluded_line(excluded) == expected


def test_detail_values_print_as_written_not_as_escape_codes():
    """The Details block is a table, and a bare table cell prints its text
    literally: escaping the value there put "O&#x27;Brien" on a member's
    permanent record."""
    record = {
        **RECORD,
        "member_name": "Sean O'Brien",
        "evaluator_name": "Lt. A & B <Ops>",
        "period": "Q1 & Q2",
        "coverage": "Jan – Jun",
        "excluded": ['Leave: "medical" & admin'],
    }
    text = " ".join(_text(render_evaluation_pdf(record)).split())
    for literal in (
        "Sean O'Brien",
        "Lt. A & B <Ops>",
        "Q1 & Q2",
        'Leave: "medical" & admin',
    ):
        assert literal in text
    for code in ("&amp;", "&#x27;", "&lt;", "&gt;", "&quot;"):
        assert code not in text
