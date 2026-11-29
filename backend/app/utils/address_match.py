"""Whether two typed street addresses name the same place, for CRR repeat visits.

Owner decision, 2026-11-29: the same street address in the same ZIP code,
compared after tidying the differences a person typing an address makes —
case, punctuation, spacing, and the common abbreviations (Street/St,
Apartment/Apt/#). It is a key for an exact match, not a fuzzy one: a typo in
the house number is a different address, which is the safer mistake for a
record that counts visits to a home.
"""

import re
from typing import Optional

# USPS Publication 28's standard abbreviations for the suffixes, directions
# and unit words seen in residential addresses. Both spellings map to one.
_WORDS = {
    "street": "st",
    "avenue": "ave",
    "av": "ave",
    "road": "rd",
    "drive": "dr",
    "lane": "ln",
    "court": "ct",
    "boulevard": "blvd",
    "place": "pl",
    "terrace": "ter",
    "circle": "cir",
    "parkway": "pkwy",
    "highway": "hwy",
    "square": "sq",
    "trail": "trl",
    "way": "way",
    "north": "n",
    "south": "s",
    "east": "e",
    "west": "w",
    "northeast": "ne",
    "northwest": "nw",
    "southeast": "se",
    "southwest": "sw",
    # Every unit designator reads as one word, so "Apt 2", "Unit 2", "#2" and
    # "Suite 2" match: a person rarely knows which one the building uses.
    "apartment": "unit",
    "apt": "unit",
    "suite": "unit",
    "ste": "unit",
    "number": "unit",
    "no": "unit",
}

_PUNCTUATION = re.compile(r"[^\w\s]")


def normalize_street(street_address: Optional[str]) -> Optional[str]:
    """The tidied form of a street address, or None when there is nothing to match."""
    if not street_address:
        return None
    text = street_address.lower().replace("#", " unit ")
    text = _PUNCTUATION.sub(" ", text)
    words = [_WORDS.get(word, word) for word in text.split()]
    # "Unit unit 2" from "Apt #2" collapses to one designator.
    tidied: list[str] = []
    for word in words:
        if word == "unit" and tidied and tidied[-1] == "unit":
            continue
        tidied.append(word)
    return " ".join(tidied) or None


def zip5(zip_code: Optional[str]) -> Optional[str]:
    """The five-digit ZIP an address is matched within, or None without one."""
    digits = (zip_code or "").strip()[:5]
    return digits if len(digits) == 5 and digits.isdigit() else None


def address_key(
    street_address: Optional[str], zip_code: Optional[str]
) -> Optional[tuple[str, str]]:
    """(ZIP, street) identifying a home, or None when either half is missing.

    Both halves are required: a street with no ZIP could be the same name in
    another town, and counting it as a repeat would join two households.
    """
    street = normalize_street(street_address)
    zip_part = zip5(zip_code)
    if street is None or zip_part is None:
        return None
    return zip_part, street
