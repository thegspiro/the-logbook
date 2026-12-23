"""History rules the 2026-12-23 review corrected, with no database: a year
given for an end covers the whole year, names and files the import read wrongly,
damaged PDFs, camera data left inside a PDF, and the Word export's link runs."""

import io
import zlib
from datetime import date
from types import SimpleNamespace

import pytest
from docx import Document as WordDocument
from PIL import Image
from pypdf import PdfReader, PdfWriter
from pypdf.errors import LimitReachedError
from pypdf.generic import (
    ArrayObject,
    DictionaryObject,
    NameObject,
    NumberObject,
    StreamObject,
)
from reportlab.pdfgen import canvas

from app.models.history import DatePrecision
from app.services import history_document_files as files
from app.services import history_import_engine as engine
from app.services.history_article_export import _word_paragraph
from app.services.history_event_service import HistoryEventService
from app.services.history_import_service import HistoryImportService
from app.services.history_service import HistoryService
from app.services.history_timeline_service import decade_counts

pytestmark = pytest.mark.unit


class TestAnEndGivenOnlyAsAYear:
    def _event(self, end, precision):
        return SimpleNamespace(
            start_date=date(1952, 6, 14),
            start_precision=DatePrecision.DAY,
            end_date=end,
            end_precision=precision,
        )

    def test_an_event_may_end_in_the_year_it_began(self):
        item = self._event(date(1952, 1, 1), DatePrecision.YEAR)
        HistoryEventService._settle_dates(item)
        assert item.end_date == date(1952, 1, 1)

    def test_an_event_still_cannot_end_in_an_earlier_year(self):
        item = self._event(date(1951, 1, 1), DatePrecision.YEAR)
        with pytest.raises(ValueError, match="cannot end before"):
            HistoryEventService._settle_dates(item)

    @pytest.mark.parametrize(
        "values",
        [
            {"last_name": "Smith", "joined": "June 1952", "left": "1952"},
            {"last_name": "Smith", "birth_date": "2 March 1929", "death_date": "1929"},
        ],
    )
    def test_a_roster_line_may_end_in_the_year_it_began(self, values):
        assert engine.parse_row(values).issues == []

    def test_a_roster_line_that_runs_backwards_is_still_reported(self):
        row = engine.parse_row(
            {
                "last_name": "Smith",
                "joined": "June 1952",
                "left": "1951",
                "birth_date": "1929",
                "death_date": "1928-12-31",
            }
        )
        assert row.issues == [
            "Left is before Joined",
            "Death date is before birth date",
        ]

    def test_a_person_cannot_die_before_they_were_born(self):
        person = SimpleNamespace(
            birth_date=date(1929, 3, 2),
            birth_date_precision=DatePrecision.DAY,
            death_date=date(1928, 1, 1),
            death_date_precision=DatePrecision.YEAR,
        )
        with pytest.raises(ValueError, match="death date is before the birth date"):
            HistoryService._settle_dates(person)
        person.death_date = date(1929, 1, 1)
        HistoryService._settle_dates(person)


class TestImportNames:
    @pytest.mark.parametrize(
        "full", ["Smith, John, Jr.", "Smith Jr., John", "Smith, John Jr."]
    )
    def test_a_suffix_is_found_wherever_the_roster_puts_it(self, full):
        assert engine.split_full_name(full) == {
            "last_name": "Smith",
            "first_name": "John",
            "suffix": "Jr.",
        }

    def test_a_suffix_after_a_middle_name(self):
        assert engine.split_full_name("O'Brien, Mary Ann, III") == {
            "last_name": "O'Brien",
            "first_name": "Mary",
            "middle_name": "Ann",
            "suffix": "III",
        }

    def test_a_windows_file_keeps_its_curly_apostrophes(self):
        assert engine.decode_upload("O’Brien – café".encode("cp1252")) == (
            "O’Brien – café"
        )

    def test_a_byte_windows_does_not_define_is_still_read(self):
        assert engine.decode_upload(b"caf\xe9 \x81") == "café \x81"


class TestImportBlockers:
    def _state(self, decision, problems=()):
        return SimpleNamespace(
            row=SimpleNamespace(decision=decision), problems=list(problems)
        )

    def test_one_and_several_read_as_english(self):
        from app.models.history import HistoryImportDecision as Decision

        one = HistoryImportService._blockers(
            [self._state(None), self._state(Decision.CREATE, ["No last name"])],
            [{"status": "unresolved"}],
        )
        assert one == [
            "1 row still needs a decision",
            "1 row has a problem to correct, or can be skipped",
            "1 title still needs an answer",
        ]
        several = HistoryImportService._blockers(
            [self._state(None)] * 2 + [self._state(Decision.CREATE, ["x"])] * 2,
            [{"status": "unresolved"}] * 2,
        )
        assert several == [
            "2 rows still need a decision",
            "2 rows have a problem to correct, or can be skipped",
            "2 titles still need an answer",
        ]


class TestDecadeCounts:
    def test_an_entry_running_on_counts_in_every_decade_it_is_listed_in(self):
        entries = [
            {"date": date(1938, 5, 1), "end_date": date(1951, 1, 1)},
            {"date": date(1951, 6, 1), "end_date": None},
        ]
        assert decade_counts(entries) == [
            {"decade": 1930, "count": 1},
            {"decade": 1940, "count": 1},
            {"decade": 1950, "count": 2},
        ]


# ----------------------------------------------------------------------
# PDFs
# ----------------------------------------------------------------------

_SECRET = b"GPSSECRET"


def _camera_jpeg() -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (8, 8), "red").save(out, format="JPEG")
    data = out.getvalue()
    body = b"Exif\x00\x00" + _SECRET
    return data[:2] + b"\xff\xe1" + (len(body) + 2).to_bytes(2, "big") + body + data[2:]


def _image(writer: PdfWriter, *, two_filters: bool = False):
    stream = StreamObject()
    jpeg = _camera_jpeg()
    stream._data = zlib.compress(jpeg) if two_filters else jpeg
    stream.update(
        {
            NameObject("/Type"): NameObject("/XObject"),
            NameObject("/Subtype"): NameObject("/Image"),
            NameObject("/Width"): NumberObject(8),
            NameObject("/Height"): NumberObject(8),
            NameObject("/BitsPerComponent"): NumberObject(8),
            NameObject("/ColorSpace"): NameObject("/DeviceRGB"),
            NameObject("/Filter"): (
                ArrayObject([NameObject("/FlateDecode"), NameObject("/DCTDecode")])
                if two_filters
                else NameObject("/DCTDecode")
            ),
        }
    )
    return writer._add_object(stream)


def _drawing(writer: PdfWriter, image, **extra):
    """A form or pattern stream whose own resources hold the image."""
    stream = StreamObject()
    stream._data = b"q 10 0 0 10 0 0 cm /Im0 Do Q"
    stream[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/XObject"): DictionaryObject({NameObject("/Im0"): image})}
    )
    stream[NameObject("/BBox")] = _box()
    for key, value in extra.items():
        stream[NameObject(f"/{key}")] = value
    return writer._add_object(stream)


def _box():
    return ArrayObject([NumberObject(n) for n in (0, 0, 10, 10)])


def _blank() -> PdfWriter:
    out = io.BytesIO()
    page = canvas.Canvas(out)
    page.drawString(72, 750, "Dear Chief,")
    page.save()
    return PdfWriter(clone_from=PdfReader(io.BytesIO(out.getvalue())))


def _bytes(writer: PdfWriter) -> bytes:
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def _every_stream(pdf: bytes) -> bytes:
    """Every byte of the file, with the outer compression of each image
    undone, so camera data cannot hide behind it."""
    found = [pdf]
    reader = PdfReader(io.BytesIO(pdf))
    for number in range(1, reader.trailer["/Size"]):
        try:
            obj = reader.get_object(number)
        except Exception:
            continue
        if isinstance(obj, StreamObject):
            data = obj._data
            found.append(data)
            if files._filters(obj)[:1] == ["/FlateDecode"]:
                found.append(zlib.decompress(data))
    return b"".join(found)


class TestCameraDataInsideAPdf:
    def _page_image(self, writer, image):
        resources = writer.pages[0]["/Resources"].get_object()
        resources[NameObject("/XObject")] = DictionaryObject(
            {NameObject("/Im0"): image}
        )

    def test_an_image_compressed_twice_is_cleaned(self):
        writer = _blank()
        self._page_image(writer, _image(writer, two_filters=True))
        source = _bytes(writer)
        assert _SECRET in _every_stream(source)
        copies = files.make_pdf_copies(source)
        assert _SECRET not in _every_stream(copies.cleaned)
        # Still a picture a viewer can draw.
        page = PdfReader(io.BytesIO(copies.cleaned)).pages[0]
        assert page.images[0].image.size == (8, 8)

    def test_an_image_in_an_annotations_appearance_is_cleaned(self):
        writer = _blank()
        form = _drawing(writer, _image(writer), Subtype=NameObject("/Form"))
        writer.pages[0][NameObject("/Annots")] = ArrayObject(
            [
                writer._add_object(
                    DictionaryObject(
                        {
                            NameObject("/Type"): NameObject("/Annot"),
                            NameObject("/Subtype"): NameObject("/Stamp"),
                            NameObject("/Rect"): _box(),
                            NameObject("/AP"): DictionaryObject(
                                {
                                    NameObject("/N"): DictionaryObject(
                                        {NameObject("/On"): form}
                                    )
                                }
                            ),
                        }
                    )
                )
            ]
        )
        source = _bytes(writer)
        assert _SECRET in _every_stream(source)
        assert _SECRET not in _every_stream(files.make_pdf_copies(source).cleaned)

    def test_an_image_in_a_pattern_is_cleaned(self):
        writer = _blank()
        pattern = _drawing(writer, _image(writer), PatternType=NumberObject(1))
        resources = writer.pages[0]["/Resources"].get_object()
        resources[NameObject("/Pattern")] = DictionaryObject(
            {NameObject("/P0"): pattern}
        )
        source = _bytes(writer)
        assert _SECRET in _every_stream(source)
        assert _SECRET not in _every_stream(files.make_pdf_copies(source).cleaned)


class TestADamagedPdf:
    @pytest.mark.parametrize(
        "error", [LimitReachedError("too many"), RecursionError(), IndexError("x")]
    )
    def test_whatever_the_reader_trips_on_is_reported_as_unreadable(
        self, monkeypatch, error
    ):
        def fail(reader):
            raise error

        monkeypatch.setattr(files, "_rebuild", fail)
        with pytest.raises(files.UnreadableDocument, match="could not be read"):
            files.make_pdf_copies(_bytes(_blank()))


class TestWordLinks:
    def test_a_bold_italic_links_properties_are_in_the_order_word_requires(self):
        paragraph = _word_paragraph(
            WordDocument(),
            '<b><i><a href="https://example.org">Minutes</a></i></b>',
        )
        (properties,) = paragraph._p.xpath("w:hyperlink/w:r/w:rPr")
        assert [child.tag.split("}")[1] for child in properties] == [
            "b",
            "i",
            "color",
            "u",
        ]
