"""Text for a label printer's built-in font, which has only ASCII letters.

An accented letter used to be dropped, so a label for José read "Jos". Each
character is replaced by the nearest the printer has, and only one with no
near equivalent (a degree sign, an emoji) is left out: sent as it is, it would
print as garbage.
"""

import re
import unicodedata

# Characters Unicode does not decompose into an ASCII letter.
_NEAREST = str.maketrans(
    {
        "ß": "ss",
        "Æ": "AE",
        "æ": "ae",
        "Œ": "OE",
        "œ": "oe",
        "Ø": "O",
        "ø": "o",
        "Ł": "L",
        "ł": "l",
        "Đ": "D",
        "đ": "d",
        "Ð": "D",
        "ð": "d",
        "Þ": "Th",
        "þ": "th",
        "ı": "i",
        "‘": "'",
        "’": "'",
        "′": "'",
        "“": '"',
        "”": '"',
        "″": '"',
        "‐": "-",
        "‑": "-",
        "‒": "-",
        "–": "-",
        "—": "-",
        "−": "-",
        "×": "x",
        "•": "-",
        "⁄": "/",
    }
)

# "2½" decomposes to "21/2", which reads as a different size.
_DIGIT_BEFORE_FRACTION = re.compile(r"(?<=\d)(?=[¼-¾⅐-⅞])")


def printable_ascii(text: str) -> str:
    spaced = _DIGIT_BEFORE_FRACTION.sub(" ", text)
    # Before decomposing as well as after: "″" decomposes to two primes, and
    # "½" to digits around a fraction slash.
    plain = unicodedata.normalize("NFKD", spaced.translate(_NEAREST))
    return "".join(ch for ch in plain.translate(_NEAREST) if 32 <= ord(ch) < 127)
