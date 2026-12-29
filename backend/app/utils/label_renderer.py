"""
Shared barcode-label renderer.

Module-neutral: it renders a list of :class:`LabelSpec` (a title, a resolved
barcode value, optional asset/serial subtitles and one extra info line) to a
print-ready PDF. Each domain (inventory, apparatus, members, ...) builds its
own specs from its own records, so the rendering/format logic lives in one
place. Supports Avery sheet layout and thermal/roll-fed label sizes (Dymo,
Rollo, generic), with auto-rotation for roll-fed printers.
"""

import math
import re
from dataclasses import dataclass, field
from io import BytesIO
from typing import Any, Dict, List, Optional, Tuple

from app.utils.print_geometry import print_at_actual_size

# 5 mil is the minimum X-dimension commonly readable by handheld scanners and
# one dot at 203 dpi thermal resolution — narrower cannot be printed at all.
# Public because the ZPL renderer sizes against the same physical floor; two
# copies of this number would be free to drift into disagreeing about which
# labels are printable.
MIN_BAR_WIDTH_INCH = 0.005

# Symbologies a label can carry. Code 128 is the default and what the scan
# lookup has always read; QR earns its place on small square stock, where a
# Code 128 long enough to hold an asset id does not physically fit (a 10-char
# value needs ~1.65" of width at a scannable module size).
SYMBOLOGY_CODE128 = "code128"
SYMBOLOGY_QR = "qr"
SYMBOLOGIES = (SYMBOLOGY_CODE128, SYMBOLOGY_QR)

# Error-correction level for QR. M recovers ~15% of the symbol, which is the
# usual trade for a label that will live on equipment that gets scuffed —
# without the size penalty H (~30%) costs on a small tag.
QR_ERROR_CORRECTION = "M"

# Below this the symbol stops being reliably readable by a phone camera.
MIN_QR_SIZE_INCH = 0.3

# Code 128 symbol geometry, in modules, using subset B (11 modules per
# character). Encoders auto-switch to subset C for digit pairs, which is
# *narrower* — so sizing against subset B never overflows a label, it only
# leaves a numeric barcode fractionally left of centre.
#
# This lives here rather than in a language renderer because it is a property
# of the symbology, not of ZPL or ESC/POS: both size their barcodes from it,
# and two copies would be free to disagree about which values fit.
_MODULES_PER_CHAR = 11
_MODULES_START_STOP = 11 + 13  # start (11) + stop pattern with terminator (13)
_MODULES_CHECKSUM = 11
_QUIET_ZONE_MODULES = 10  # per side, the Code 128 spec minimum


# QR symbol sizes: (module count per side, byte-mode capacity at error
# correction M). Byte mode rather than alphanumeric because a barcode value may
# carry lowercase or punctuation, which alphanumeric mode cannot hold — so this
# never under-estimates the symbol.
#
# Shared for the same reason as the Code 128 geometry below: it is a property
# of the symbology, and both renderers size their symbols from it.
_QR_VERSIONS = (
    (21, 14),
    (25, 26),
    (29, 42),
    (33, 62),
    (37, 84),
    (41, 106),
    (45, 122),
    (49, 152),
    (53, 180),
    (57, 213),
)

# The QR spec's quiet zone is 4 modules per side, narrower than Code 128's 10.
_QR_QUIET_MODULES = 4


def qr_modules_for(value: str) -> int:
    """Module count per side for *value*, quiet zone included."""
    length = len(value.encode("utf-8"))
    for modules, capacity in _QR_VERSIONS:
        if length <= capacity:
            return modules + 2 * _QR_QUIET_MODULES
    raise ValueError(f"Value {value!r} is too long to encode as a QR code on a label")


def code128_width_dots(value: str, module_dots: int) -> int:
    """Printed width of a Code 128 symbol, quiet zones included."""
    modules = (
        _MODULES_START_STOP
        + _MODULES_CHECKSUM
        + _MODULES_PER_CHAR * len(value)
        + 2 * _QUIET_ZONE_MODULES
    )
    return modules * module_dots


def validate_symbology(symbology: str) -> str:
    """Return *symbology* if supported, else raise ValueError."""
    if symbology not in SYMBOLOGIES:
        raise ValueError(
            f"Unknown barcode symbology: {symbology}. "
            f"Supported: {', '.join(SYMBOLOGIES)}"
        )
    return symbology


def draw_qr(
    canvas_obj,
    value: str,
    x: float,
    y: float,
    size: float,
    quiet_modules: int = _QR_QUIET_MODULES,
) -> None:
    """Draw a QR symbol with its lower-left corner at (x, y), *size* square.

    QrCodeWidget reports its own natural bounds, so the drawing is scaled to
    the requested square rather than the module count being guessed at.
    """
    from reportlab.graphics import renderPDF
    from reportlab.graphics.barcode import qr
    from reportlab.graphics.shapes import Drawing

    widget = qr.QrCodeWidget(
        value, barLevel=QR_ERROR_CORRECTION, barBorder=quiet_modules
    )
    bounds = widget.getBounds()
    natural_w = bounds[2] - bounds[0]
    natural_h = bounds[3] - bounds[1]
    drawing = Drawing(
        size, size, transform=[size / natural_w, 0, 0, size / natural_h, 0, 0]
    )
    drawing.add(widget)
    renderPDF.draw(drawing, canvas_obj, x, y)


def sanitize_barcode_value(raw: str) -> str:
    """Normalize a Code128 value without changing its identity.

    Returning an empty string for any non-ASCII input prevents a label from
    encoding only part of a stored identifier, which would not scan back to
    the originating record.
    """
    value = raw.strip()
    return value if value and all(ord(ch) < 128 for ch in value) else ""


def printable_label_value(
    barcode: Optional[str], asset_tag: Optional[str], serial_number: Optional[str]
) -> str:
    """The value an inventory label encodes: the first Code128-safe identifier.

    One definition, because two callers must agree on it: the label PDF prints
    this value, and ``InventoryItem``'s update listener clears the item's
    printed-label mark when it changes — the physical label then no longer
    scans to the item. Returns ``""`` when none of the three is printable.
    """
    for candidate in (barcode, asset_tag, serial_number):
        if candidate:
            value = sanitize_barcode_value(str(candidate))
            if value:
                return value
    return ""


def fit_code128(
    code128, value: str, initial_width: float, max_width: float, bar_height: float
):
    """Build a barcode without shrinking modules below the scanner-safe floor.

    Quiet zones are pinned to the Code 128 spec minimum of 10 modules per
    side; reportlab's default is max(0.25", 10 modules), and a quarter inch
    per side consumes half of a 1x1" thermal label before any bars print.
    ``barcode.width`` therefore reflects the true printed footprint, so
    callers compare it against the label's usable width directly.
    """
    from reportlab.lib.units import inch

    minimum_width = MIN_BAR_WIDTH_INCH * inch

    def build(bar_width: float):
        return code128.Code128(
            value,
            barWidth=bar_width,
            barHeight=bar_height,
            quiet=1,
            lquiet=10 * bar_width,
            rquiet=10 * bar_width,
        )

    bar_width = max(initial_width, minimum_width)
    barcode = build(bar_width)
    while barcode.width > max_width and bar_width > minimum_width:
        bar_width = max(minimum_width, bar_width - 0.001 * inch)
        barcode = build(bar_width)
    if barcode.width > max_width:
        raise ValueError(
            f"Barcode value {value!r} is too long for the selected label size"
        )
    return barcode


def fit_text(text: str, font: str, size: float, width: float) -> str:
    """``text``, ended with "..." where it would run past ``width`` points.

    Measured in the font it is drawn in: a count of characters lets a name in
    capitals run off the label and cuts a narrow one short.
    """
    from reportlab.pdfbase.pdfmetrics import stringWidth

    if stringWidth(text, font, size) <= width:
        return text
    cut = text
    while cut and stringWidth(cut + "...", font, size) > width:
        cut = cut[:-1]
    return cut.rstrip() + "..."


def wrap_name(text: str, font: str, size: float, width: float) -> List[str]:
    """``text`` on at most two lines, the second ended with "..." if cut.

    Breaks where the browser does: at spaces and after hyphens, and inside a
    word only when the word alone is wider than the label.
    """
    from reportlab.pdfbase.pdfmetrics import stringWidth

    text = " ".join(text.split())
    if stringWidth(text, font, size) <= width:
        return [text]
    first = ""
    for piece in re.findall(r"[^\s-]*-+|[^\s-]+|\s", text):
        if stringWidth((first + piece).rstrip(), font, size) > width:
            break
        first += piece
    if not first.strip():
        first = text[:1]
        while stringWidth(text[: len(first) + 1], font, size) <= width:
            first = text[: len(first) + 1]
    rest = text[len(first) :].strip()
    return [first.strip(), fit_text(rest, font, size, width)]


def _fit_label_code128(value: str, style: "LabelStyle", max_width: float) -> float:
    """Module width in points for *value* on a label.

    A module is a whole number of printer dots, as the browser print draws it
    (barcodeGeometry.ts), so every bar keeps its exact width on a thermal head.
    A value too long at the last whole-dot width that a scanner reads falls
    back to the 5 mil minimum before being refused.
    """
    from reportlab.graphics.barcode import code128
    from reportlab.lib.units import inch

    def width_of(module: float) -> float:
        bars = code128.Code128(
            value, barWidth=module, quiet=1, lquiet=10 * module, rquiet=10 * module
        )
        return float(bars.width)

    dot = inch / style.dpi
    fewest = max(1, round(MIN_BAR_WIDTH_INCH * style.dpi))
    wanted = max(fewest, math.floor(style.module_px / 96 * style.dpi + 0.5))
    modules = [dots * dot for dots in range(wanted, fewest - 1, -1)]
    if modules[-1] > MIN_BAR_WIDTH_INCH * inch:
        modules.append(MIN_BAR_WIDTH_INCH * inch)
    for module in modules:
        if width_of(module) <= max_width:
            return module
    raise ValueError(f"Barcode value {value!r} is too long for the selected label size")


def fit_qr_size(available_height: float, available_width: float) -> float:
    """Largest square that fits the space left for the symbol.

    A QR version 2 symbol is 25 modules plus 4 modules of quiet zone per side;
    at the 10 mil module a phone camera needs, that is a hair over 0.3", which
    is the floor below which the symbol is refused rather than printed
    unreadably small.
    """
    from reportlab.lib.units import inch

    size = min(available_height, available_width)
    if size < MIN_QR_SIZE_INCH * inch:
        raise ValueError(
            "Label is too small for a QR code. Use a larger label, remove the "
            "extra info line, or switch to Code 128."
        )
    return size


# Supported label formats. ``type`` is "sheet" (Avery grid) or "thermal"
# (one label per page at the exact size). ``auto_rotate`` is the default for
# roll-fed printers that feed narrow-edge first.
LABEL_FORMATS: Dict[str, Dict[str, Any]] = {
    "letter": {
        "description": "Standard letter (8.5x11) - Avery 5160, 3x10 grid",
        "type": "sheet",
        "auto_rotate": False,
    },
    "dymo_30252": {
        "description": "Dymo 30252 Address Label (1.125 x 3.5 in)",
        "width": 3.5,
        "height": 1.125,
        "type": "thermal",
        "auto_rotate": False,
    },
    "dymo_30256": {
        "description": "Dymo 30256 Shipping Label (2.3125 x 4 in)",
        "width": 4.0,
        "height": 2.3125,
        "type": "thermal",
        "auto_rotate": False,
    },
    "dymo_30334": {
        "description": "Dymo 30334 Multi-Purpose Label (2.25 x 1.25 in)",
        "width": 2.25,
        "height": 1.25,
        "type": "thermal",
        "auto_rotate": False,
    },
    "dymo_30336": {
        "description": "Dymo 30336 Small Multipurpose Label (2.125 x 1 in)",
        "width": 2.125,
        "height": 1.0,
        "type": "thermal",
        "auto_rotate": False,
    },
    "rollo_4x6": {
        "description": "Rollo 4x6 Shipping Label (4 x 6 in)",
        "width": 4.0,
        "height": 6.0,
        "type": "thermal",
        "auto_rotate": True,
    },
    "rollo_2x1": {
        "description": "Rollo / Thermal 2x1 Label (2 x 1 in)",
        "width": 2.0,
        "height": 1.0,
        "type": "thermal",
        "auto_rotate": True,
    },
    # Zebra stock. Sizes overlap the Rollo entries on purpose: a preset is
    # picked by matching the box the labels came in, and a quartermaster
    # holding Zebra 2x1 stock should not have to know it is the same size as
    # a Rollo roll. These are also the sizes the ZPL path prints natively.
    "zebra_2x1": {
        "description": "Zebra 2x1 Asset Label (2 x 1 in)",
        "width": 2.0,
        "height": 1.0,
        "type": "thermal",
        "auto_rotate": True,
    },
    "zebra_3x1": {
        "description": "Zebra 3x1 Label (3 x 1 in)",
        "width": 3.0,
        "height": 1.0,
        "type": "thermal",
        "auto_rotate": True,
    },
    "zebra_4x2": {
        "description": "Zebra 4x2 Label (4 x 2 in)",
        "width": 4.0,
        "height": 2.0,
        "type": "thermal",
        "auto_rotate": True,
    },
    "zebra_4x6": {
        "description": "Zebra 4x6 Shipping Label (4 x 6 in)",
        "width": 4.0,
        "height": 6.0,
        "type": "thermal",
        "auto_rotate": True,
    },
    "thermal_1x1": {
        "description": "Thermal 1x1 Square Label (1 x 1 in)",
        "width": 1.0,
        "height": 1.0,
        "type": "thermal",
        "auto_rotate": True,
    },
}


def is_known_label_format(label_format: str) -> bool:
    return label_format == "custom" or label_format in LABEL_FORMATS


@dataclass
class LabelSpec:
    """One label to print, already resolved to display-ready values.

    ``barcode_value`` must be non-empty (callers resolve a fallback). ``extra``
    is a single pre-built info line (e.g. "Station 1 | PPE"). ``asset_tag`` and
    ``serial_number`` are shown as "Asset:"/"S/N:" sub-identifiers only when they
    differ from the barcode value. ``show_name`` False leaves the name line off
    altogether, giving its height to the code on a small tag; the name is still
    used in error messages. ``record_id`` is the record the label is for, which
    the print page sends back; it is never printed.
    """

    name: str
    barcode_value: str
    asset_tag: Optional[str] = None
    serial_number: Optional[str] = None
    extra: Optional[str] = None
    meta: Dict[str, Any] = field(default_factory=dict)
    show_name: bool = True
    record_id: Optional[str] = None

    def identifier_line(self) -> Optional[str]:
        """ "Asset: AT-7 | S/N: 123", omitting a value the code already shows."""
        code = sanitize_barcode_value(self.barcode_value)
        parts = []
        if self.asset_tag and self.asset_tag != code:
            parts.append(f"Asset: {self.asset_tag}")
        if self.serial_number and self.serial_number != code:
            parts.append(f"S/N: {self.serial_number}")
        return " | ".join(parts) or None


@dataclass(frozen=True)
class LabelStyle:
    """Text and bar sizes for one label size.

    These are the on-screen preview's own numbers (LABEL_PRESETS in
    frontend/src/components/labels/labelPresets.ts, and the inventory page's
    copy), so the PDF prints what the preview shows. ``tests/
    test_label_pdf_matches_preview.py`` fails if the two drift apart. ``*_px``
    values are CSS pixels, 1/96 inch, as the preview states them.
    """

    name_pt: float
    subtitle_pt: float
    bar_height_px: float
    module_px: float
    caption_px: float
    padding_y_in: float
    padding_x_in: float
    dpi: int = 203


# Dymo LabelWriters and office printers (letter) are 300 dpi, the rest 203:
# the same assumption the browser print makes (barcodeGeometry.ts).
LABEL_STYLES: Dict[str, LabelStyle] = {
    "letter": LabelStyle(8, 6.5, 35, 1.2, 8, 0.05, 0.1, dpi=300),
    "dymo_30252": LabelStyle(9, 7, 40, 1.5, 10, 0.06, 0.1, dpi=300),
    "dymo_30256": LabelStyle(11, 8, 50, 1.8, 14, 0.08, 0.12, dpi=300),
    "dymo_30334": LabelStyle(8, 6.5, 35, 1.1, 9, 0.05, 0.08, dpi=300),
    "dymo_30336": LabelStyle(7, 6, 30, 1, 8, 0.04, 0.08, dpi=300),
    "rollo_4x6": LabelStyle(14, 10, 60, 2, 16, 0.12, 0.2),
    "rollo_2x1": LabelStyle(7, 6, 32, 1, 8, 0.04, 0.08),
    "zebra_2x1": LabelStyle(7, 6, 32, 1, 8, 0.04, 0.08),
    "zebra_3x1": LabelStyle(8, 6.5, 34, 1.3, 9, 0.04, 0.1),
    "zebra_4x2": LabelStyle(11, 8, 48, 1.8, 12, 0.08, 0.12),
    "zebra_4x6": LabelStyle(14, 10, 60, 2, 16, 0.12, 0.2),
    "thermal_1x1": LabelStyle(6, 5, 24, 0.8, 6, 0.03, 0.03),
}


def custom_label_style(width_in: float, height_in: float) -> LabelStyle:
    """The style ``buildCustomPreset`` gives the preview for a typed-in size."""

    def scaled(value: float, low: float, high: float) -> int:
        # Half rounds up, as JavaScript's Math.round does; Python's round()
        # would go to the even number and disagree with the preview.
        return math.floor(max(low, min(high, value)) + 0.5)

    return LabelStyle(
        name_pt=scaled(height_in * 8, 6, 12),
        subtitle_pt=scaled(height_in * 6, 5, 10),
        bar_height_px=scaled(height_in * 36, 20, 70),
        module_px=1.2,
        caption_px=scaled(min(width_in, height_in) * 9, 6, 14),
        padding_y_in=0.05,
        padding_x_in=0.08,
    )


# Avery 5160: the only sheet format, and the one the print pages lay out.
SHEET_COLUMNS = 3
SHEET_LABELS_PER_PAGE = 30
# Avery's published 5160 geometry, in inches. Columns sit 2.75" apart — a
# 2.625" label plus a 0.125" gutter — from a 0.1875" side margin. Laying the
# columns edge to edge instead (as this renderer did until 2026-11-09) centres
# the middle column but prints the outer two 1/8" off their labels.
SHEET_LABEL_WIDTH_IN = 2.625
SHEET_LABEL_HEIGHT_IN = 1.0
SHEET_COLUMN_PITCH_IN = 2.75
SHEET_SIDE_MARGIN_IN = 0.1875
SHEET_TOP_MARGIN_IN = 0.5


def render_labels(
    specs: list,
    label_format: str = "letter",
    custom_width: Optional[float] = None,
    custom_height: Optional[float] = None,
    auto_rotate: Optional[bool] = None,
    symbology: str = SYMBOLOGY_CODE128,
    start_position: int = 1,
) -> BytesIO:
    """Render label specs to a PDF for the given format.

    ``start_position`` (1-based) is where the first label lands on a sheet
    format, so a partly used sheet can be fed back in rather than thrown
    away. A roll has no positions, so thermal formats ignore it.

    Raises ValueError on an unknown format or missing custom dimensions.
    """
    if not specs:
        raise ValueError("At least one label is required")
    validate_symbology(symbology)
    if not 1 <= start_position <= SHEET_LABELS_PER_PAGE:
        raise ValueError(
            f"start_position must be between 1 and {SHEET_LABELS_PER_PAGE}"
        )
    for spec in specs:
        if not sanitize_barcode_value(str(spec.barcode_value).strip()):
            raise ValueError(
                f"Label {spec.name!r} has no Code128-compatible barcode value"
            )

    if label_format == "custom":
        if custom_width is None or custom_height is None:
            raise ValueError(
                "custom_width and custom_height are required for custom format"
            )
        if not 0.5 <= custom_width <= 8 or not 0.5 <= custom_height <= 11:
            raise ValueError(
                "custom label dimensions must be 0.5-8 inches wide and "
                "0.5-11 inches high"
            )
        rotate = auto_rotate if auto_rotate is not None else True
        return _render_thermal(
            specs,
            custom_width,
            custom_height,
            custom_label_style(custom_width, custom_height),
            rotate,
            symbology,
        )

    fmt = LABEL_FORMATS.get(label_format)
    if not fmt:
        raise ValueError(
            f"Unknown label format: {label_format}. "
            f"Available: {', '.join(LABEL_FORMATS.keys())}, custom"
        )

    if fmt["type"] == "sheet":
        return _render_sheet(specs, symbology, start_position - 1)
    rotate = auto_rotate if auto_rotate is not None else fmt.get("auto_rotate", False)
    return _render_thermal(
        specs,
        fmt["width"],
        fmt["height"],
        LABEL_STYLES[label_format],
        rotate,
        symbology,
    )


# Bars shorter than this are hard to hit with a handheld scanner.
_MIN_BAR_HEIGHT_IN = 0.2
_CSS_PX = 0.75  # points per CSS pixel
# Space between the name and the bars: NAME_GAP_CSS_PX in barcodeGeometry.ts.
_NAME_GAP_PX = 4


def _draw_label(
    c: Any,
    spec: LabelSpec,
    box: Tuple[float, float, float, float],
    style: LabelStyle,
    symbology: str,
) -> None:
    """Draw one label in *box* (x, y, width, height), laid out as the preview.

    Name on up to two lines, the code, its value, the asset/serial line, then
    the extra line: one block, centred both ways. The preview clips a block
    taller than the label; a printed label must not lose its value, so here
    the bars give up height first and then the name its second line.
    """
    from reportlab.graphics.barcode import code128
    from reportlab.lib.units import inch

    x, y, width, height = box
    usable_w = width - 2 * style.padding_x_in * inch
    usable_h = height - 2 * style.padding_y_in * inch
    centre = x + width / 2
    value = sanitize_barcode_value(spec.barcode_value)
    is_qr = symbology == SYMBOLOGY_QR

    # (text, font, size, line height) below the code, top to bottom.
    below: List[Tuple[str, str, float, float]] = []
    caption = style.subtitle_pt if is_qr else style.caption_px * _CSS_PX
    below.append((value, "Helvetica", caption, caption * 1.1))
    identifiers = spec.identifier_line()
    if identifiers:
        size = style.subtitle_pt
        below.append((identifiers, "Helvetica", size, size * 1.1 + _CSS_PX))
    if spec.extra:
        size = style.subtitle_pt - 1
        below.append((spec.extra, "Helvetica", size, size * 1.1 + _CSS_PX))
    below_h = sum(line[3] for line in below)

    name_line_h = style.name_pt * 1.15
    names = (
        wrap_name(spec.name, "Helvetica-Bold", style.name_pt, usable_w)
        if spec.show_name
        else []
    )
    if is_qr:
        floor = MIN_QR_SIZE_INCH * inch
        wanted = max(floor, min(height * 0.5, width * 0.8, 1.5 * inch))
    else:
        floor = _MIN_BAR_HEIGHT_IN * inch
        wanted = style.bar_height_px * _CSS_PX

    room = usable_h - below_h - len(names) * name_line_h
    if room < floor and len(names) > 1:
        names = [fit_text(spec.name, "Helvetica-Bold", style.name_pt, usable_w)]
        room = usable_h - below_h - name_line_h
    gap = 0.0  # a QR carries its own quiet zone
    if is_qr:
        code_h = min(wanted, fit_qr_size(room, usable_w))
    else:
        if room <= 0:
            raise ValueError(
                "Label is too small for the selected content. Use a larger "
                "label or print fewer lines."
            )
        code_h = min(wanted, room)
        if names:
            gap = min(_NAME_GAP_PX * _CSS_PX, room - code_h)

    block_h = len(names) * name_line_h + gap + code_h + below_h
    top = y + (height + block_h) / 2

    def write(text: str, font: str, size: float, line_h: float) -> None:
        nonlocal top
        # Arial and Helvetica sit 0.905 above and 0.212 below the baseline;
        # CSS splits what is left of the line height evenly around them.
        baseline = top - (line_h - 1.117 * size) / 2 - 0.905 * size
        c.setFont(font, size)
        c.drawCentredString(centre, baseline, fit_text(text, font, size, usable_w))
        top -= line_h

    for line in names:
        write(line, "Helvetica-Bold", style.name_pt, name_line_h)
    top -= gap + code_h
    if is_qr:
        # Two quiet modules, as the preview draws it: the blank label around the
        # symbol supplies the rest, and the modules print larger.
        draw_qr(c, value, centre - code_h / 2, top, code_h, quiet_modules=2)
    else:
        module = _fit_label_code128(value, style, usable_w)
        bars = code128.Code128(
            value,
            barWidth=module,
            barHeight=code_h,
            quiet=1,
            lquiet=10 * module,
            rquiet=10 * module,
        )
        bars.drawOn(c, centre - bars.width / 2, top)
    for text, font, size, line_h in below:
        write(text, font, size, line_h)


def _render_sheet(
    specs: list, symbology: str = SYMBOLOGY_CODE128, skip: int = 0
) -> BytesIO:
    """Avery 5160 layout: 3 columns x 10 rows, each label 2.625" x 1".

    ``skip`` leaves that many positions blank at the top of the first sheet.
    """
    from reportlab.lib.pagesizes import letter
    from reportlab.lib.units import inch
    from reportlab.pdfgen import canvas

    buf = BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    print_at_actual_size(c)
    _, page_h = letter

    label_w = SHEET_LABEL_WIDTH_IN * inch
    label_h = SHEET_LABEL_HEIGHT_IN * inch

    for idx, spec in enumerate(specs, start=skip):
        if idx > skip and idx % SHEET_LABELS_PER_PAGE == 0:
            c.showPage()

        row, col = divmod(idx % SHEET_LABELS_PER_PAGE, SHEET_COLUMNS)
        x = (SHEET_SIDE_MARGIN_IN + col * SHEET_COLUMN_PITCH_IN) * inch
        y = page_h - SHEET_TOP_MARGIN_IN * inch - (row + 1) * label_h
        _draw_label(
            c, spec, (x, y, label_w, label_h), LABEL_STYLES["letter"], symbology
        )

    c.save()
    buf.seek(0)
    return buf


def _render_thermal(
    specs: list,
    width_in: float,
    height_in: float,
    style: LabelStyle,
    auto_rotate: bool = False,
    symbology: str = SYMBOLOGY_CODE128,
) -> BytesIO:
    """One label per page at the exact size. When ``auto_rotate`` and the label
    is landscape, the page is built portrait and content rotated 90° so it reads
    correctly on roll-fed printers that feed narrow-edge first."""
    from reportlab.lib.units import inch
    from reportlab.pdfgen import canvas

    content_w = width_in * inch
    content_h = height_in * inch
    needs_rotation = auto_rotate and width_in > height_in
    page_size = (content_h, content_w) if needs_rotation else (content_w, content_h)

    buf = BytesIO()
    c = canvas.Canvas(buf, pagesize=page_size)
    print_at_actual_size(c)

    for idx, spec in enumerate(specs):
        if idx > 0:
            c.showPage()
        if needs_rotation:
            c.saveState()
            c.translate(content_h, 0)
            c.rotate(90)
        _draw_label(c, spec, (0, 0, content_w, content_h), style, symbology)
        if needs_rotation:
            c.restoreState()

    c.save()
    buf.seek(0)
    return buf
