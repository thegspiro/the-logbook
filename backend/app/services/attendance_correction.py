"""Whether a corrected attendance time needs a second look before it saves.

An officer's Edit Times and an approved attendance request both record a
check-in and a check-out and credit the time between them. A date typed one
day early credited a member with a day of hours for a two-hour drill, and
nothing questioned it (owner decision 2026-12-16, EV2-98). Times off the
event's own day, or longer than the event ran, now need the officer to say
they are meant. They are not refused: the officer may know the member set up
early or stayed late.
"""

from datetime import datetime, timedelta
from typing import Any, Optional
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.utils.org_timezone import resolve_scheduling_timezone
from app.utils.volunteer_setup import as_utc, credited_from

# Marks a service error the client may confirm and send again.
CORRECTION_CONFIRM_PREFIX = "CORRECTION_CONFIRM::"
CORRECTION_WARNING_TYPE = "correction_outside_event"


class CorrectionNeedsConfirmation(ValueError):
    """The times are unusual for this event and nobody has confirmed them."""


def _length(minutes: int) -> str:
    hours, rest = divmod(minutes, 60)
    in_hours = f"{hours} hour{'' if hours == 1 else 's'}"
    in_minutes = f"{rest} minute{'' if rest == 1 else 's'}"
    if not hours:
        return in_minutes
    return f"{in_hours} {in_minutes}" if rest else in_hours


async def correction_warning(
    db: AsyncSession,
    organization_id: UUID | str,
    event: Any,
    rsvp: Any,
    check_in: Optional[datetime],
    check_out: Optional[datetime],
    minutes: Optional[int] = None,
) -> Optional[str]:
    """What is unusual about crediting ``check_in`` to ``check_out``, if
    anything.

    The event runs from the earlier of its scheduled and recorded starts (a
    volunteer's from when they were asked to arrive) to the later of its two
    ends, so a drill that ran late is not measured against the plan alone.
    ``minutes`` is a length the officer typed, which is credited in place of
    the span between the two times.
    """
    starts = [
        as_utc(value)
        for value in (
            getattr(event, "start_datetime", None),
            getattr(event, "actual_start_time", None),
            credited_from(event, rsvp),
        )
        if value is not None
    ]
    ends = [
        as_utc(value)
        for value in (
            getattr(event, "end_datetime", None),
            getattr(event, "actual_end_time", None),
        )
        if value is not None
    ]
    if not starts or not ends:
        return None
    first, last = min(starts), max(ends)
    times = [as_utc(value) for value in (check_in, check_out) if value is not None]

    # The department's day is only looked up for a time off the event's hours:
    # one within them is on its day by definition.
    if any(not first <= value <= last for value in times):
        tz = await resolve_scheduling_timezone(db, organization_id)
        first_day = first.astimezone(tz).date()
        last_day = last.astimezone(tz).date()
        if any(
            not first_day <= value.astimezone(tz).date() <= last_day for value in times
        ):
            day = f"{first_day:%B} {first_day.day}, {first_day.year}"
            if last_day != first_day:
                day += f" to {last_day:%B} {last_day.day}, {last_day.year}"
            return f"These times are not on the day of the event, which was {day}."

    if minutes is None and len(times) == 2:
        minutes = int((times[1] - times[0]).total_seconds() // 60)
    ran = int((last - first) / timedelta(minutes=1))
    if minutes is not None and minutes > ran:
        return (
            f"This credits {_length(minutes)} for an event that ran " f"{_length(ran)}."
        )
    return None
