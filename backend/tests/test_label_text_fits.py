"""Every line of text on a printed label stays inside the label."""

from types import SimpleNamespace

import pytest
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen.canvas import Canvas

from app.services.inventory_service import _build_extra_lines
from app.utils.label_renderer import LabelSpec, render_labels

pytestmark = pytest.mark.unit

LONG = LabelSpec(
    name="WMWMWM WILDLAND HELMET WITH COMMUNICATIONS MOUNT",
    barcode_value="INV-1",
    asset_tag="WMWMWMWMWMWMWMWMWMWMWMWM-ASSET",
    serial_number="WMWMWMWMWMWMWMWMWMWMWMWM-SERIAL",
    extra="WAREHOUSE MEZZANINE > WALL CABINET WMWMWM > SHELF 14",
)


@pytest.fixture
def drawn(monkeypatch):
    """(text, points wide) for every line drawn."""
    lines = []

    def record(original):
        def draw(self, x, y, text, *args, **kwargs):
            width = stringWidth(text, self._fontname, self._fontsize)
            lines.append((text, width))
            return original(self, x, y, text, *args, **kwargs)

        return draw

    for method in ("drawString", "drawCentredString"):
        monkeypatch.setattr(Canvas, method, record(getattr(Canvas, method)))
    return lines


@pytest.mark.parametrize(
    ("label_format", "label_width_in"),
    [("letter", 2.625), ("dymo_30252", 3.5), ("rollo_2x1", 2), ("zebra_2x1", 2)],
)
def test_no_line_is_wider_than_its_label(drawn, label_format, label_width_in):
    render_labels([LONG], label_format)
    # Two name lines, the code's value, the identifiers and the extra line.
    assert len(drawn) == 5
    for text, width in drawn:
        assert width <= label_width_in * 72, text


def test_a_name_that_fits_is_not_cut(drawn):
    name = "Fill-in little illicit filter kit, 1 1/2 in"
    render_labels([LabelSpec(name=name, barcode_value="INV-1")], "letter")
    assert " ".join(line[0] for line in drawn[:-1]) == name


def test_a_place_with_no_known_name_is_left_off_rather_than_printed_as_an_id():
    item = SimpleNamespace(
        location=None, location_id="loc-1", category=None, category_id="cat-1", size="L"
    )
    assert _build_extra_lines(item, ["location", "category", "size"]) == "L"
