"""The codes that let a member check themselves in to an event (EV2-10).

An event's QR code used to carry only the event id, so any member could check
in from anywhere. Owner decision 2026-12-16: self check-in uses a rotating QR
code. Four values, all HMAC-SHA256 under a key derived from ``SECRET_KEY`` for
this purpose alone, so nothing is stored and no two can stand in for each
other:

- **Display code** — in the QR code on the event's screen or the room's kiosk.
  Changes every minute and is accepted for two to three, so a photographed
  code is soon useless. Shown only to people running the event, and on the
  room's public kiosk.
- **Event tag key** and **room tag key** — written on an NFC tag, which cannot
  change by itself. They do not expire. A room key works for whatever event is
  held in that room.
- **Pass** — what a scan of any of these is exchanged for: this member, this
  event, fifteen minutes. A member who has scanned can then read the page and
  answer a warning without racing the display code.

Changing ``SECRET_KEY`` ends all of them, tags included.
"""

import base64
import hashlib
import hmac
from datetime import datetime, timedelta, timezone
from typing import Optional

from app.core.config import settings
from app.models.event import Event
from app.utils.constant_time import text_equals

CODE_PERIOD_SECONDS = 60
#: How many earlier codes still work. The screens refresh every 30 seconds and
#: a phone has to load the page, so the code scanned is often the last one.
EARLIER_CODES_ACCEPTED = 2
PASS_LIFETIME = timedelta(minutes=15)
#: Longer than anything made here.
MAX_CODE_LENGTH = 64

SCAN_REQUIRED = (
    "Scan the code on display at the event to check in. If you cannot scan it, "
    "ask the person running the event to check you in."
)

_PURPOSE = b"event-self-check-in/v1"
_DISPLAY = "q"
_EVENT_TAG = "e"
_ROOM_TAG = "r"


def _signature(*parts: object) -> str:
    key = hmac.new(
        settings.SECRET_KEY.encode("utf-8"), _PURPOSE, hashlib.sha256
    ).digest()
    message = "|".join(str(part) for part in parts).encode("utf-8")
    # 128 bits keeps the QR code coarse enough to scan across a room.
    digest = hmac.new(key, message, hashlib.sha256).digest()[:16]
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def _timestamp(now: Optional[datetime]) -> int:
    return int((now or datetime.now(timezone.utc)).timestamp())


def _display_code_at(organization_id: str, event_id: str, period: int) -> str:
    return _DISPLAY + _signature(_DISPLAY, organization_id, event_id, period)


def display_code(
    organization_id: str, event_id: str, *, now: Optional[datetime] = None
) -> str:
    """The code to show right now."""
    return _display_code_at(
        organization_id, event_id, _timestamp(now) // CODE_PERIOD_SECONDS
    )


def event_tag_key(organization_id: str, event_id: str) -> str:
    return _EVENT_TAG + _signature(_EVENT_TAG, organization_id, event_id)


def room_tag_key(organization_id: str, location_id: str) -> str:
    return _ROOM_TAG + _signature(_ROOM_TAG, organization_id, location_id)


def admits(code: str, event: Event, *, now: Optional[datetime] = None) -> bool:
    """Whether a scanned code or tag key is good for this event now."""
    if not code or len(code) > MAX_CODE_LENGTH:
        return False
    organization_id, event_id = str(event.organization_id), str(event.id)
    if code.startswith(_DISPLAY):
        period = _timestamp(now) // CODE_PERIOD_SECONDS
        return any(
            text_equals(
                _display_code_at(organization_id, event_id, period - earlier), code
            )
            for earlier in range(EARLIER_CODES_ACCEPTED + 1)
        )
    if code.startswith(_EVENT_TAG):
        return text_equals(event_tag_key(organization_id, event_id), code)
    if code.startswith(_ROOM_TAG) and event.location_id:
        return text_equals(room_tag_key(organization_id, str(event.location_id)), code)
    return False


def issue_pass(event_id: str, user_id: str, *, now: Optional[datetime] = None) -> str:
    expires = _timestamp(now) + int(PASS_LIFETIME.total_seconds())
    return f"{expires}.{_signature('pass', event_id, user_id, expires)}"


def pass_is_valid(
    check_in_pass: Optional[str],
    event_id: str,
    user_id: str,
    *,
    now: Optional[datetime] = None,
) -> bool:
    if not check_in_pass or len(check_in_pass) > MAX_CODE_LENGTH:
        return False
    expires, _, signature = check_in_pass.partition(".")
    if not expires.isdecimal():
        return False
    if not text_equals(_signature("pass", event_id, user_id, int(expires)), signature):
        return False
    return int(expires) > _timestamp(now)
