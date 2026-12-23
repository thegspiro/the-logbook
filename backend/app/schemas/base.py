"""
Shared base classes for Pydantic response schemas.

MySQL DATETIME columns do not store timezone information, so SQLAlchemy
returns naive ``datetime`` objects.  Pydantic serialises these without a
``Z`` or offset (e.g. ``"2024-01-15T14:00:00"``), and browsers'
``new Date()`` interprets such strings as **local** time — not UTC.
This causes the frontend to display raw UTC values instead of converting
them to the user's timezone.

``UTCResponseBase`` fixes this globally: a ``model_validator`` stamps
every naive ``datetime`` field with ``tzinfo=UTC`` so the JSON response
carries an explicit timezone marker (``"2024-01-15T14:00:00Z"``).  All
API *response* schemas should inherit from ``UTCResponseBase`` instead
of plain ``BaseModel``.

``as_utc`` (and the ``UTCDateTime`` field type built on it) is the
request-side counterpart, for datetimes a request writes.
"""

from datetime import datetime, timedelta, timezone
from typing import Annotated, Any, ClassVar, NoReturn, Optional, overload

from pydantic import (
    AfterValidator,
    BaseModel,
    ValidationInfo,
    field_validator,
    model_validator,
)


@overload
def as_utc(value: datetime) -> datetime:
    """A datetime in, a UTC datetime out."""


@overload
def as_utc(value: None) -> None:
    """No time in, no time out."""


def as_utc(value: Optional[datetime]) -> Optional[datetime]:
    """Convert an aware datetime to UTC; read an offset-less one as UTC.

    Apply it to every request datetime that is written to a DATETIME column.

    An **aware** value is converted rather than passed through. MySQL DATETIME
    keeps no offset and the driver formats a datetime by its wall clock —
    pymysql renders ``18:00-04:00`` as ``'... 18:00:00'`` — so storing it
    unchanged saves 18:00, which is read back as 18:00 UTC and shown four hours
    early on every surface that reads it.

    A **naive** value is read as UTC, the project-wide wire convention. A JSON
    body can mix the two forms, and comparing them raises ``TypeError``, which
    Pydantic v2 does not turn into a validation error: a mixed pair reaching a
    cross-field check escapes as a 500 instead of a 422.
    """
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


# A request datetime normalised by ``as_utc`` at validation time. Annotate a
# field with it (``Optional[UTCDateTime]`` for an optional one) instead of
# writing a per-field validator, so a new schema cannot forget the conversion.
UTCDateTime = Annotated[datetime, AfterValidator(as_utc)]


class UTCResponseBase(BaseModel):
    """BaseModel subclass that ensures naive datetimes carry UTC tzinfo.

    Inherit from this class (instead of ``BaseModel``) for every Pydantic
    schema that is used as a FastAPI **response** model.
    """

    @model_validator(mode="after")
    def _stamp_naive_datetimes_utc(self) -> "UTCResponseBase":
        # Read model_fields off the class, not the instance: Pydantic 2.11
        # deprecated instance access and removes it in v3.
        for name in type(self).model_fields:
            val = getattr(self, name)
            if isinstance(val, datetime) and val.tzinfo is None:
                object.__setattr__(self, name, val.replace(tzinfo=timezone.utc))
        return self


class RefusesNull(BaseModel):
    """Base for an update schema that refuses an explicit ``null`` on some fields.

    Update schemas type every field ``Optional`` so a request can omit it, and the
    handlers dump with ``exclude_unset``, so a ``null`` that survives to the write is
    an explicit "clear this". For a field whose column is NOT NULL, or whose response
    field cannot hold ``None``, clearing it is not a state the row can be in: the write
    fails at the flush, or is stored and then makes the row unreadable (a 500 on every
    later read). Refusing it here answers 422 before anything is written. An omitted
    key is untouched, because a validator does not run for a key that was not sent.

    A subclass names its fields in ``null_refused``.
    """

    null_refused: ClassVar[frozenset[str]] = frozenset()

    @field_validator("*")
    @classmethod
    def _refuse_null(cls, value: Any, info: ValidationInfo) -> Any:
        if value is None and info.field_name in cls.null_refused:
            raise ValueError(
                f"{info.field_name} cannot be null; leave the field out to keep "
                "its current value"
            )
        return value


def refuse_attachment_writes(upload_route: str) -> NoReturn:
    """Refuse a request body's ``attachments``, whatever it holds.

    A training record's or submission's attachment entry is a dict the
    server writes, carrying a ``file_path`` no client ever sees, so nothing a
    client sends can stand in for one. Accepting the field let a body replace
    the stored list with bare names: each file it named was orphaned, and a
    fake name satisfied a department's required-evidence setting. Call it
    from a ``mode="before"`` validator on the field, so the 422 is located at
    ``body.attachments``; it runs only for a key that was sent, null and
    ``[]`` included. Never put that validator on a schema a response
    inherits, which has to carry the stored list.
    """
    raise ValueError(
        f"attachments cannot be set here; add a file by uploading it to "
        f"{upload_route}"
    )


# A public submitter's repeat key (EV2-64): the public form page sends 32 hex
# characters; API callers may send any URL-safe token in this range. Long
# enough that guessing another submitter's key is hopeless, short enough to
# fit the String(64) columns that hold it.
SUBMISSION_KEY_PATTERN = r"^[A-Za-z0-9_-]{16,64}$"


# An event's default length, bounded at 30 days. The upper bound is not
# cosmetic: `event_duration_minutes` feeds this straight into
# `timedelta(minutes=...)` in `resolve_confirmed_end`, and a large enough value
# raises OverflowError there — a 500 on every attempt to schedule or postpone a
# request without an explicit end time. 30 days clears any real event (a
# multi-day fair included) by a wide margin, so nothing legitimate is refused.
MAX_EVENT_DURATION_MINUTES = 30 * 24 * 60

EVENT_TOO_LONG = "An event cannot be longer than 30 days. Check the end date."


def check_event_length(start: datetime, end: datetime) -> None:
    """Refuse an event longer than 30 days (EV2-96).

    An end typed with the wrong year kept check-in open for the whole span,
    and attendance did not finalize itself until it passed.
    """
    if end - start > timedelta(minutes=MAX_EVENT_DURATION_MINUTES):
        raise ValueError(EVENT_TOO_LONG)
