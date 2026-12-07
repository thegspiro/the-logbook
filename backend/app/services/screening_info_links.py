"""Private links to the physicals information page for applicants (2026-12-05).

A prospective member cannot sign in, so the screening-scheduled email they get
carries a link that proves itself: an HMAC-SHA256, under a key derived from
``SECRET_KEY`` for this purpose alone, over the department, the applicant and
an expiry 90 days out. The same shape as ``history_public_links``.

Why not the applicant's status-page token: that token also withdraws the
application. A physicals email is the kind a member forwards to a spouse or a
clinic without a second thought, and it must not carry the power to end
somebody's application. This link opens one read-only page and its forms,
and nothing else.

A valid signature only says the link was issued. Whoever serves it must still
check, on every request, that the applicant is still in the pipeline and the
department still runs the module, so a withdrawn applicant's link stops
working at once rather than when it expires.
"""

import base64
import hashlib
import hmac
import json
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Optional

from app.core.config import settings
from app.models.membership_pipeline import ProspectStatus
from app.utils.constant_time import text_equals

LINK_LIFETIME = timedelta(days=90)
#: Longer than any token :func:`sign` makes; anything past it is refused
#: before it is decoded.
MAX_TOKEN_LENGTH = 300
#: The applicant's page in the app. The frontend reads the token from the path.
PAGE_PATH = "/physicals/"

_PURPOSE = b"screening-info-page/v1"

#: Statuses of an applicant still in the pipeline: who is emailed a link, and
#: whose link still opens. An approved applicant is awaiting conversion and may
#: still have a screening to attend; a rejected, withdrawn, inactive or
#: transferred one has left.
OPEN_PROSPECT_STATUSES = frozenset(
    {
        ProspectStatus.ACTIVE.value,
        ProspectStatus.ON_HOLD.value,
        ProspectStatus.APPROVED.value,
    }
)


@dataclass(frozen=True)
class InfoPageClaim:
    organization_id: str
    prospect_id: str
    expires: int


def _key() -> bytes:
    return hmac.new(
        settings.SECRET_KEY.encode("utf-8"), _PURPOSE, hashlib.sha256
    ).digest()


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def sign(
    organization_id: str, prospect_id: str, *, now: Optional[datetime] = None
) -> str:
    """A token opening the physicals page for one applicant, for 90 days."""
    expires = int(((now or datetime.now(timezone.utc)) + LINK_LIFETIME).timestamp())
    payload = _b64(
        json.dumps(
            [str(organization_id), str(prospect_id), expires], separators=(",", ":")
        ).encode("utf-8")
    )
    signature = _b64(hmac.new(_key(), payload.encode("ascii"), hashlib.sha256).digest())
    return f"{payload}.{signature}"


def page_url(organization_id: str, prospect_id: str) -> str:
    """The full link an applicant's email carries."""
    return f"{settings.FRONTEND_URL}{PAGE_PATH}{sign(organization_id, prospect_id)}"


def verify(token: str, *, now: Optional[datetime] = None) -> Optional[InfoPageClaim]:
    """The claim a token makes, or None when it is malformed, forged or expired."""
    # A token is URL-safe base64; anything else is refused here, before the
    # ASCII encode and compare_digest below, both of which raise on it.
    if (
        not token
        or len(token) > MAX_TOKEN_LENGTH
        or not token.isascii()
        or token.count(".") != 1
    ):
        return None
    payload, signature = token.split(".")
    expected = _b64(hmac.new(_key(), payload.encode("ascii"), hashlib.sha256).digest())
    if not text_equals(expected, signature):
        return None
    try:
        organization_id, prospect_id, expires = json.loads(_unb64(payload))
    except (ValueError, TypeError):
        return None
    if (
        not isinstance(organization_id, str)
        or not isinstance(prospect_id, str)
        or not isinstance(expires, int)
    ):
        return None
    if expires <= int((now or datetime.now(timezone.utc)).timestamp()):
        return None
    return InfoPageClaim(organization_id, prospect_id, expires)
