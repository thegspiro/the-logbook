"""The fire station look's colors and drawings.

A department names four colors: its garage door, and its engine's body, cab
and stripe. Any color is allowed, so nothing here may assume a dark or a light
one. Each is only ever painted on a drawing; every color that text is painted
in, or that carries meaning, is worked out from them here and held to 7:1
(WCAG AAA), whatever the department chose.
"""

import math
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

from jinja2 import Environment, FileSystemLoader

from app.models.public_site import PublicSiteSettings

COLOR = re.compile(r"#[0-9a-f]{6}")

#: The colors to start from, and the first of them is what a department that
#: has chosen none is shown.
PRESETS: tuple[dict[str, str], ...] = (
    {
        "value": "red-white",
        "label": "Red with a white cab",
        "door_color": "#b3151d",
        "apparatus_color": "#b3151d",
        "apparatus_cab_color": "#f1f4f4",
        "apparatus_stripe_color": "#f1f4f4",
    },
    {
        "value": "red",
        "label": "All red",
        "door_color": "#8f1017",
        "apparatus_color": "#b3151d",
        "apparatus_cab_color": "#b3151d",
        "apparatus_stripe_color": "#f1f4f4",
    },
    {
        "value": "black-red",
        "label": "Red with a black cab",
        "door_color": "#7e0c12",
        "apparatus_color": "#b3151d",
        "apparatus_cab_color": "#23282b",
        "apparatus_stripe_color": "#f2c230",
    },
    {
        "value": "lime",
        "label": "Lime yellow",
        "door_color": "#23282b",
        "apparatus_color": "#cbdd2a",
        "apparatus_cab_color": "#f1f4f4",
        "apparatus_stripe_color": "#c8202a",
    },
    {
        "value": "blue-white",
        "label": "Blue with a white cab",
        "door_color": "#1f3f77",
        "apparatus_color": "#1f3f77",
        "apparatus_cab_color": "#f1f4f4",
        "apparatus_stripe_color": "#f2c230",
    },
    {
        "value": "white",
        "label": "All white",
        "door_color": "#1f3f77",
        "apparatus_color": "#f1f4f4",
        "apparatus_cab_color": "#f1f4f4",
        "apparatus_stripe_color": "#c8202a",
    },
    {
        "value": "yellow",
        "label": "Yellow",
        "door_color": "#b3151d",
        "apparatus_color": "#f2c230",
        "apparatus_cab_color": "#f2c230",
        "apparatus_stripe_color": "#1b1716",
    },
    {
        "value": "green",
        "label": "Green with a white cab",
        "door_color": "#1d4d36",
        "apparatus_color": "#1d5c3f",
        "apparatus_cab_color": "#f1f4f4",
        "apparatus_stripe_color": "#f2c230",
    },
)

_DEFAULT = PRESETS[0]

#: The settings columns that hold a color.
COLOR_FIELDS = (
    "door_color",
    "apparatus_color",
    "apparatus_cab_color",
    "apparatus_stripe_color",
)

INK = "#1b1716"
WHITE = "#ffffff"
#: The backgrounds the look paints accent-colored text on; the same values as
#: the theme's --page-bg and --surface-bg, which its test compares.
PAPER = (WHITE, "#eceeec")

_AAA = 7.0
#: How far a painted part must stand off the dark bay behind it to be seen as
#: a shape at all. Not a text ratio: the drawing is decoration.
_VISIBLE = 1.6


def _channels(color: str) -> tuple[int, int, int]:
    return int(color[1:3], 16), int(color[3:5], 16), int(color[5:7], 16)


def _mix(color: str, other: str, share: float) -> str:
    """``color`` with ``share`` (0 to 1) of ``other`` stirred in."""
    mixed = (
        round(a + (b - a) * share)
        for a, b in zip(_channels(color), _channels(other), strict=True)
    )
    return "#" + "".join(f"{channel:02x}" for channel in mixed)


def _luminance(color: str) -> float:
    linear = [
        c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
        for c in (channel / 255 for channel in _channels(color))
    ]
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]


def contrast(first: str, second: str) -> float:
    """The WCAG contrast ratio between two colors."""
    lighter, darker = sorted((_luminance(first), _luminance(second)), reverse=True)
    return (lighter + 0.05) / (darker + 0.05)


def _shifted(color: str, toward: str, enough_on: tuple[str, ...], ratio: float) -> str:
    """``color`` moved toward ``toward`` no further than it takes to reach
    ``ratio`` on every color of ``enough_on``."""
    for step in range(0, 101, 4):
        moved = _mix(color, toward, step / 100)
        if all(contrast(moved, behind) >= ratio for behind in enough_on):
            return moved
    return toward


def _chosen(row: PublicSiteSettings, column: str) -> str:
    value = getattr(row, column)
    # The value is written into a stylesheet, so a stored one that is not a
    # color, however it came to be there, is the default and never copied.
    if isinstance(value, str) and COLOR.fullmatch(value):
        return value
    return _DEFAULT[column]


def color_properties(row: PublicSiteSettings) -> dict[str, str]:
    """The custom properties the look's stylesheet is painted with."""
    door = _chosen(row, "door_color")
    # A very dark part is drawn a little lighter, or a black cab in an unlit
    # bay is a row of windows with nothing round them.
    cab = _shifted(_chosen(row, "apparatus_cab_color"), WHITE, (INK,), _VISIBLE)
    return {
        "accent": _shifted(door, "#000000", PAPER, _AAA),
        "door": door,
        # The panels are drawn by these two edges, so each must differ from
        # the door itself even when that is black or white.
        "door-shade": _mix(door, "#000000", 0.34),
        "door-light": _mix(door, WHITE, 0.12 if _luminance(door) > 0.02 else 0.24),
        "engine-body": _shifted(
            _chosen(row, "apparatus_color"), WHITE, (INK,), _VISIBLE
        ),
        "engine-cab": cab,
        "engine-stripe": _chosen(row, "apparatus_stripe_color"),
        "engine-lettering": (
            INK if contrast(INK, cab) >= contrast(WHITE, cab) else WHITE
        ),
    }


def color_rule(row: PublicSiteSettings) -> str:
    """The stylesheet rule that sets them, for the page's ``<body>``."""
    lines = "".join(
        f"  --{name}: {value};\n" for name, value in color_properties(row).items()
    )
    return f"body.theme-station {{\n{lines}}}\n"


@dataclass(frozen=True)
class GaugeDrawing:
    """The two paths of the pressure gauge that move with the figure."""

    arc: Optional[str]
    needle: str


def gauge_drawing(percent: int) -> GaugeDrawing:
    """A share of a goal, on a dial that runs 240 degrees from empty to full."""
    share = min(max(percent, 0), 100)
    # Must match the dial's ticks in _station_drawings.html.
    x, y, radius = 210, 150, 94
    start, turn = -210.0, 240.0 * share / 100

    def at(distance: float, degrees: float) -> str:
        angle = math.radians(degrees)
        return (
            f"{x + distance * math.cos(angle):.1f} "
            f"{y + distance * math.sin(angle):.1f}"
        )

    needle = start + turn
    return GaugeDrawing(
        arc=(
            f"M{at(radius, start)}A{radius} {radius} 0 "
            f"{1 if turn > 180 else 0} 1 {at(radius, needle)}"
            if share
            else None
        ),
        needle=f"M{at(-22, needle)}L{at(78, needle)}",
    )


_drawings = Environment(
    loader=FileSystemLoader(
        str(Path(__file__).resolve().parents[1] / "templates" / "public_site")
    ),
    autoescape=True,
    trim_blocks=True,
    lstrip_blocks=True,
)


def engine_preview(row: PublicSiteSettings) -> str:
    """The department's engine under its door, as an SVG image of its own.

    For the settings screen, so that what somebody sees while choosing is the
    drawing the website uses, not a second one kept in step with it by hand.
    """
    colors = color_properties(row)
    svg = _drawings.get_template("apparatus_preview.svg").render(
        lettering=row.apparatus_lettering
    )
    for name, attribute in (
        ("engine-body", f'fill="{colors["engine-body"]}"'),
        ("engine-cab", f'fill="{colors["engine-cab"]}"'),
        ("engine-stripe", f'fill="{colors["engine-stripe"]}"'),
        ("engine-lamp", 'fill="#fff3cc"'),
        ("door-fill", f'fill="{colors["door"]}"'),
        ("door-line", f'stroke="{colors["door-shade"]}"'),
        (
            "engine-lettering",
            f'fill="{colors["engine-lettering"]}" font-family="sans-serif" '
            'font-size="36" font-weight="800"',
        ),
    ):
        svg = svg.replace(f'class="{name}"', attribute)
    return svg.strip()
