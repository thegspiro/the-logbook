"""
What the department's own website address may look like (W06-6).

Onboarding and Settings both write ``organizations.website``, which email
footers print and the public portal API returns. An address typed without a
scheme gets ``https://``; anything that is not a web address is refused.
"""

import re
from typing import Optional
from urllib.parse import urlsplit

_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
_HOST = re.compile(rf"(?:{_LABEL}\.)+(?=[a-z0-9-]*[a-z]){_LABEL}", re.IGNORECASE)
MAX_LENGTH = 255  # organizations.website

INVALID_WEBSITE_MESSAGE = "Enter a valid website address, like www.department.org."


def validate_website(
    value: Optional[str], stored: Optional[str] = None
) -> Optional[str]:
    """Return the address to store, or raise ``ValueError``.

    Blank clears it (``None``). A value equal to what is already stored passes
    untouched, so a save of the rest of the profile is never refused over it.
    """
    cleaned = (value or "").strip()
    if not cleaned:
        return None
    if stored is not None and cleaned == stored.strip():
        return stored
    if not re.match(r"^https?://", cleaned, re.IGNORECASE):
        cleaned = f"https://{cleaned}"
    try:
        host = urlsplit(cleaned).hostname or ""
        # An accented name is checked in the ASCII form a browser looks up
        # ("www.café.org" is "www.xn--caf-dma.org") and stored as it was typed.
        host = host.encode("idna").decode("ascii")
    except ValueError:  # UnicodeError, for a name with no such form, is one
        host = ""
    if re.search(r"\s", cleaned) or not _HOST.fullmatch(host):
        raise ValueError(INVALID_WEBSITE_MESSAGE)
    if len(cleaned) > MAX_LENGTH:
        raise ValueError(f"The website address is over {MAX_LENGTH} characters.")
    return cleaned
