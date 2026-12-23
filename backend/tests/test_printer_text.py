"""What a label printer's built-in font prints for text it has no letters for."""

import pytest

from app.utils.escpos_renderer import _clean
from app.utils.printer_text import printable_ascii
from app.utils.zpl_renderer import _clean_text


@pytest.mark.parametrize(
    ("stored", "printed"),
    [
        ("José Núñez", "Jose Nunez"),
        ("Søren Weiß", "Soren Weiss"),
        ("Łukasz Æsir", "Lukasz AEsir"),
        ("Chief’s “spare” coat – large", 'Chief\'s "spare" coat - large'),
        ("2½″ nozzle", '2 1/2" nozzle'),
        ("½ mask", "1/2 mask"),
        ("Hose 50° Nozzle", "Hose 50 Nozzle"),
        ("Glove\u00a0XL…", "Glove XL..."),
        ("Pouch 4×6", "Pouch 4x6"),
        ("☃", ""),
        ("Plain ASCII ^_~", "Plain ASCII ^_~"),
    ],
)
def test_letters_are_replaced_by_the_nearest_the_printer_has(stored, printed):
    assert printable_ascii(stored) == printed


@pytest.mark.parametrize("clean", [_clean, _clean_text])
def test_both_printer_languages_use_it(clean):
    assert clean(" José Núñez ") == "Jose Nunez"
