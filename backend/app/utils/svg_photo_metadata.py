"""Remove the location and other metadata from photos embedded in an SVG.

Owner decision of 2026-12-15: an SVG stays accepted on email templates, and a
photo embedded in one as a ``data:`` URI is stripped as an uploaded photo is
(``app/utils/photo_metadata.py``).

The drawing is edited in place rather than parsed and written out again, so
its markup, prefixes and comments stay as its author saved them. XML can
spell one URI many ways (character references, percent-encoding, UTF-16), and
no pattern over the raw bytes finds them all. So the edited drawing is then
parsed, and every ``data:`` URI a viewer would see is checked: a photo that
would still lose something to the stripper means one was missed, and the
drawing is refused rather than stored with it.
"""

import base64
import binascii
import re
from typing import Iterator, Optional
from urllib.parse import unquote_to_bytes

import defusedxml.ElementTree as safe_etree
from defusedxml.common import DefusedXmlException
from loguru import logger

from app.core.error_codes import CodedHTTPException, ErrorCode
from app.utils.mime_validation import detect_mime_type
from app.utils.photo_metadata import STRIPPABLE_TYPES, strip_photo_metadata

SVG_TYPE = "image/svg+xml"
UNREADABLE = (
    "We couldn't check this SVG for photo locations. Save it again as a plain "
    "SVG and retry."
)

#: An SVG inside an SVG inside an SVG: no drawing program writes this many.
_MAX_NESTING = 3

#: A base64 data URI as drawing programs write it. The character references
#: are the line breaks some of them put in a long attribute. The quantifiers
#: are possessive: a plain ``+`` keeps a backtracking state for every character
#: of the photo, which came to over a gigabyte for one of a few megabytes.
_RAW_DATA_URI = re.compile(
    rb"(data:[^,<>\"'()\s]{0,200};base64,)"
    rb"((?:[A-Za-z0-9+/=\s]++|&#(?:9|10|13|x0*[9AaDd]);)++)",
    re.IGNORECASE,
)
_CHARACTER_REFERENCE = re.compile(rb"&#[0-9A-Za-z]+;")
#: A CSS escape: a code point in hex with one space after it, a line break
#: that is not there, or any other character standing for itself.
_CSS_ESCAPE = re.compile(r"\\(?:([0-9A-Fa-f]{1,6})(?:\r\n|\s)?|(\r\n|.))", re.DOTALL)
_DATA_URI = re.compile(r"data:([^,]{0,200}),([^\"'()<>]*)", re.IGNORECASE)


def _refusal(reason: str) -> CodedHTTPException:
    # Only the fixed label: anything more would describe the member's file.
    logger.warning("SVG refused while removing photo metadata: {}", reason)
    return CodedHTTPException(
        status_code=400,
        detail=UNREADABLE,
        error_code=ErrorCode.UPLD_TYPE_NOT_ALLOWED,
    )


def _decode_base64(text: bytes) -> Optional[bytes]:
    compact = b"".join(text.split()).rstrip(b"=")
    try:
        return base64.b64decode(compact + b"=" * (-len(compact) % 4), validate=True)
    except (binascii.Error, ValueError):
        return None


def _strip_match(match: "re.Match[bytes]") -> bytes:
    content = _decode_base64(_CHARACTER_REFERENCE.sub(b"", match.group(2)))
    if not content:
        return match.group(0)
    # The type is what the bytes are, never what the URI says they are.
    detected = detect_mime_type(content)
    if detected not in STRIPPABLE_TYPES:
        return match.group(0)
    stripped = strip_photo_metadata(content, detected)
    if stripped == content:
        return match.group(0)
    return match.group(1) + base64.b64encode(stripped)


def _css_character(match: "re.Match[str]") -> str:
    if match.group(1):
        code = int(match.group(1), 16)
        return chr(code) if 0 < code <= 0x10FFFF else "\ufffd"
    return "" if match.group(2) in ("\n", "\r\n", "\f") else match.group(2)


def _readings(value: str) -> Iterator[str]:
    """*value* as written and, where it has escapes, as a style sheet reads it."""
    yield value
    if "\\" in value:
        yield _CSS_ESCAPE.sub(_css_character, value)


def _values(content: bytes) -> Iterator[str]:
    """Every attribute and run of text in the drawing, as a viewer reads it."""
    try:
        root = safe_etree.fromstring(content)
    except (safe_etree.ParseError, DefusedXmlException, ValueError, LookupError):
        raise _refusal("svg-not-parsed") from None
    for element in root.iter():
        for value in (*element.attrib.values(), element.text, element.tail):
            if value:
                yield from _readings(value)


def _assert_no_photo_metadata(content: bytes, depth: int = 0) -> None:
    if depth > _MAX_NESTING:
        raise _refusal("svg-nested-too-deep")
    for value in _values(content):
        for match in _DATA_URI.finditer(value):
            embedded = unquote_to_bytes(match.group(2))
            if match.group(1).lower().rstrip().endswith("base64"):
                decoded = _decode_base64(embedded)
                if decoded is None:
                    raise _refusal("svg-bad-base64")
                embedded = decoded
            if not embedded:
                continue
            detected = detect_mime_type(embedded)
            if detected == SVG_TYPE:
                _assert_no_photo_metadata(embedded, depth + 1)
            elif detected in STRIPPABLE_TYPES and (
                strip_photo_metadata(embedded, detected) != embedded
            ):
                raise _refusal("svg-photo-not-stripped")


def strip_svg_photo_metadata(content: bytes) -> bytes:
    """*content*, an SVG, with the metadata of every embedded JPEG, PNG, WebP
    or GIF removed; or a 400 when one cannot be read or reached."""
    stripped = _RAW_DATA_URI.sub(_strip_match, content)
    _assert_no_photo_metadata(stripped)
    return stripped
