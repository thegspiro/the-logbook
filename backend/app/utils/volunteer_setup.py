"""The volunteer setup time of an outreach event (owner decision, 2026-12-17).

An outreach event has two times. The public is told when it starts.
The members staffing it are asked to arrive some minutes earlier to set up,
so their signup sheet starts that much before the event and ends when the
event does. This module is the one place that turns "event start and setup
minutes" into "when volunteers arrive", so opening a sheet, moving it with its
event and checking that it is still on its event's time cannot disagree.
"""

from datetime import datetime, timedelta, timezone
from typing import Any, Optional

# Eight hours. A longer lead is a different shift, not a setup time.
MAX_VOLUNTEER_SETUP_MINUTES = 480


def setup_minutes(value: Any) -> int:
    """Stored setup minutes as a number: NULL, junk and negatives are none."""
    if isinstance(value, bool) or not isinstance(value, int):
        return 0
    return min(max(value, 0), MAX_VOLUNTEER_SETUP_MINUTES)


def owner_setup_minutes(owner: Any) -> int:
    """The setup minutes of an event or an event request.

    Read with ``getattr``: the staffing helpers are also handed plain
    stand-ins that carry only the fields a caller has to hand, as
    ``EventService._move_own_staffing`` notes, and one without this column has
    no setup time.
    """
    return setup_minutes(getattr(owner, "volunteer_setup_minutes", None))


def volunteer_arrival(start: datetime, minutes: Any) -> datetime:
    """When volunteers are asked to arrive for an event starting at ``start``.

    Timezone-aware in, timezone-aware out; a naive ``start`` is read as UTC,
    as the callers that load one from MySQL already do.
    """
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    return start - timedelta(minutes=setup_minutes(minutes))


def arrival_if_earlier(start: Optional[datetime], minutes: Any) -> Optional[datetime]:
    """The arrival time when there is a setup time, else None.

    For the screens and emails that add a "volunteers arrive" line only when
    it says something the start time does not.
    """
    if start is None or setup_minutes(minutes) == 0:
        return None
    return volunteer_arrival(start, minutes)


def credited_from(event: Any, rsvp: Any) -> Optional[datetime]:
    """The earliest moment attendance at an event counts for one RSVP.

    The scheduled start, for everybody but a volunteer from the signup sheet
    of an event with a setup time: they are asked to arrive earlier and are
    working from then, so their time counts from the arrival time. Any other
    attendee who turns up early is still credited from the start.
    """
    start = getattr(event, "start_datetime", None)
    if start is None:
        return None
    if getattr(rsvp, "is_volunteer", False) is True:
        return volunteer_arrival(start, owner_setup_minutes(event))
    return volunteer_arrival(start, 0)
