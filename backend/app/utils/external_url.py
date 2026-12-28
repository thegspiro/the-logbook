"""Validation helpers for URLs that will be presented as browser links."""

from typing import Any
from urllib.parse import urlsplit


def validate_external_http_url(value: Any) -> Any:
    """Accept blank values or absolute HTTP(S) URLs with a hostname.

    This validator is for navigational links, not server-side fetch targets. It
    prevents stored executable schemes from reaching an anchor while leaving
    SSRF protections to the code that performs outbound requests.
    """
    if value is None or not isinstance(value, str):
        return value

    cleaned = value.strip()
    if not cleaned:
        return None

    parsed = urlsplit(cleaned)
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.hostname:
        raise ValueError("URL must be an absolute HTTP or HTTPS URL")
    return cleaned


def validate_picture_url(value: Any) -> Any:
    """Accept blank values, absolute HTTP(S) URLs, or a path within the app.

    A picture may be one the app serves (``/api/...``). A path starting ``//``
    names another host, and browsers read ``/\\`` the same way, so neither
    counts as within the app.
    """
    if isinstance(value, str):
        cleaned = value.strip()
        if cleaned.startswith("/") and cleaned[1:2] not in ("/", "\\"):
            return cleaned
    return validate_external_http_url(value)


def safe_external_url(value: Any) -> Any:
    """*value* if it is an absolute HTTP(S) URL with a hostname, else None.

    For reading stored values that were never validated on the way in: an
    unsafe one is withheld from the response rather than raised on, so one
    bad legacy row does not fail the whole listing.
    """
    try:
        return validate_external_http_url(value) if isinstance(value, str) else None
    except ValueError:
        return None
