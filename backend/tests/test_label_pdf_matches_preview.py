"""The label PDF is laid out as the on-screen preview shows it.

The preview (React) and the PDF (reportlab) are separate renderers. They had
drifted: the PDF put the name on one 5pt line pinned to the top of a 2" x 1"
label while the preview showed two centred 7pt lines.
"""

import re
from pathlib import Path

import pytest
from reportlab.lib.units import inch
from reportlab.pdfgen.canvas import Canvas

from app.utils.label_renderer import (
    _NAME_GAP_PX,
    LABEL_FORMATS,
    LABEL_STYLES,
    SYMBOLOGY_QR,
    LabelSpec,
    custom_label_style,
    render_labels,
    wrap_name,
)

pytestmark = pytest.mark.unit

_SRC = Path(__file__).resolve().parents[2] / "frontend" / "src"
_PRESET_FILES = (
    _SRC / "components/labels/labelPresets.ts",
    _SRC / "modules/inventory/pages/InventoryBarcodePrintPage.tsx",
)
JACKET = LabelSpec(
    name="3-Season Jacket — 3XL — Blue — Unisex Long Sleeve",
    barcode_value="INV-000048",
)


@pytest.fixture
def drawn(monkeypatch):
    """(text, font, size, baseline) for every centred line drawn."""
    lines = []
    original = Canvas.drawCentredString

    def record(self, x, y, text, *args, **kwargs):
        lines.append((text, self._fontname, self._fontsize, y))
        return original(self, x, y, text, *args, **kwargs)

    monkeypatch.setattr(Canvas, "drawCentredString", record)
    return lines


def _presets(path: Path) -> dict:
    source = path.read_text(encoding="utf-8")
    block = source[source.index("LABEL_PRESETS: LabelPreset[] = [") :]
    block = block[: block.index("\n];")]
    found = {}
    for entry in block.split("\n  {")[1:]:
        fields = dict(re.findall(r"^\s+(\w+): '?(.*?)'?,$", entry, re.MULTILINE))
        found[fields["id"]] = fields
    return found


@pytest.mark.parametrize("path", _PRESET_FILES, ids=lambda p: p.name)
def test_every_preview_size_has_the_same_numbers_here(path):
    presets = _presets(path)
    assert len(presets) >= 8
    for key, preset in presets.items():
        style = LABEL_STYLES[key]
        padding = [float(p.rstrip("in")) for p in preset["padding"].split()]
        assert (
            style.name_pt,
            style.subtitle_pt,
            style.bar_height_px,
            style.module_px,
            style.caption_px,
            style.padding_y_in,
            style.padding_x_in,
        ) == (
            float(preset["nameFontSize"].rstrip("pt")),
            float(preset["subtitleFontSize"].rstrip("pt")),
            float(preset["barcodeHeight"]),
            float(preset["barcodeWidth"]),
            float(preset["barcodeFontSize"]),
            padding[0],
            padding[-1],
        ), key


def test_every_format_has_a_style():
    assert set(LABEL_STYLES) == set(LABEL_FORMATS)


def test_a_long_name_takes_two_lines_at_the_preview_size(drawn):
    render_labels([JACKET], "rollo_2x1")
    assert [line[:3] for line in drawn] == [
        ("3-Season Jacket — 3XL — Blue —", "Helvetica-Bold", 7),
        ("Unisex Long Sleeve", "Helvetica-Bold", 7),
        ("INV-000048", "Helvetica", 6),
    ]


def test_the_block_is_centred_with_the_name_against_the_bars(drawn):
    render_labels([JACKET], "rollo_2x1")
    second_name_line, value = drawn[1][3], drawn[2][3]
    # A 4px gap and 32px of bars, plus the descent below the name and the
    # value's own ascent. The old layout left the bars 0.3" below the name.
    assert second_name_line - value == pytest.approx(36 * 0.75 + 7.1, abs=0.5)
    top_gap = inch - (drawn[0][3] + 7 * 0.92)
    bottom_gap = value - 6 * 0.2
    assert top_gap == pytest.approx(bottom_gap, abs=0.7)


def test_the_gap_above_the_bars_is_the_preview_gap():
    source = (_SRC / "components/labels/barcodeGeometry.ts").read_text(encoding="utf-8")
    assert f"NAME_GAP_CSS_PX = {_NAME_GAP_PX};" in source


def test_a_custom_size_follows_the_preview():
    # buildCustomPreset(2, 1.0625): 1.0625 * 8 = 8.5, which JavaScript rounds
    # up and Python's round() would take down to 8.
    style = custom_label_style(2, 1.0625)
    assert (style.name_pt, style.subtitle_pt) == (9, 6)
    assert (style.bar_height_px, style.caption_px) == (38, 10)


def test_identifiers_and_extra_print_under_the_code_as_previewed(drawn):
    spec = LabelSpec(
        name="Radio",
        barcode_value="INV-1",
        asset_tag="AT-7",
        serial_number="S9",
        extra="Station 1",
    )
    render_labels([spec], "zebra_4x2")
    texts = [line[0] for line in drawn]
    assert texts == ["Radio", "INV-1", "Asset: AT-7 | S/N: S9", "Station 1"]


@pytest.mark.parametrize("label_format", sorted(LABEL_FORMATS))
@pytest.mark.parametrize("symbology", ["code128", SYMBOLOGY_QR])
def test_a_full_label_keeps_every_line_inside_every_size(
    drawn, label_format, symbology
):
    spec = LabelSpec(
        name=JACKET.name,
        barcode_value="INV-000048",
        asset_tag="AT-1",
        serial_number="S-1",
        extra="Shelf 4",
    )
    render_labels([spec], label_format, symbology=symbology)
    height = LABEL_FORMATS[label_format].get("height", 1.0) * inch
    page_top = 10.5 * inch if label_format == "letter" else height
    assert drawn[-1][0] == "Shelf 4"
    for text, _, size, baseline in drawn:
        assert baseline + size * 0.75 <= page_top, text
        assert baseline - size * 0.22 >= page_top - height, text


def test_a_value_that_fitted_at_the_5_mil_minimum_still_prints():
    render_labels([LabelSpec("Hose", "ABCDEFGHIJKLMNOPQRSTUVWXYZ")], "dymo_30336")


def test_one_word_wider_than_the_label_is_broken_across_two_lines():
    lines = wrap_name("W" * 40, "Helvetica-Bold", 7, 100)
    assert len(lines) == 2
    assert lines[1].endswith("...")
