"""Clean the signature an equipment check is submitted with.

The form's signature pad sends a PNG ``data:`` URI with no metadata of its
own. A direct API call can send one carrying text or EXIF chunks, so it goes
through the same stripper as a photo (owner decision 2026-12-15).
"""

import base64
import binascii
from typing import Optional

from fastapi import HTTPException

from app.utils.photo_metadata import PNG_SIGNATURE, strip_photo_metadata

_PREFIX = "data:image/png;base64,"
NOT_A_SIGNATURE = "The signature could not be read. Clear it and sign again."


def clean_signature_data(value: Optional[str]) -> Optional[str]:
    """*value* as a PNG data URI without metadata; None or blank unchanged.

    Raises ``ValueError`` for anything that is not a readable PNG, which a
    schema validator reports as a 422 on the field.
    """
    if not value:
        return value
    if not value.startswith(_PREFIX):
        raise ValueError(NOT_A_SIGNATURE)
    try:
        content = base64.b64decode(value[len(_PREFIX) :], validate=True)
    except (binascii.Error, ValueError):
        raise ValueError(NOT_A_SIGNATURE) from None
    if not content.startswith(PNG_SIGNATURE):
        raise ValueError(NOT_A_SIGNATURE)
    try:
        stripped = strip_photo_metadata(content, "image/png")
    except HTTPException:
        raise ValueError(NOT_A_SIGNATURE) from None
    return _PREFIX + base64.b64encode(stripped).decode("ascii")
