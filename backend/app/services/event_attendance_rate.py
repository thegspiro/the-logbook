"""How an event's attendance rate is graded, and how rates are averaged.

The one definition of the W21-6 rule (owner decision), consumed by the events
dashboard (``EventService.get_analytics_summary``) and the event attendance
report (``ReportsService._generate_event_attendance``), which must agree
(CLAUDE.md Pitfall #29):

- An event's rate is members checked in over members who answered Going.
  A Not going or Maybe answer is not a no-show.
- Only an event that has ended and had anyone Going has a rate. An event
  still to come cannot have been missed, and one nobody said they would
  attend has no denominator.
- The average is the mean of the events that have a rate. The dashboard's
  Check-in Rate pools the same events instead (EV2-86), so a large event
  weighs more in it.

Rates are fractions (0 to 1); each caller scales and rounds for display.
"""

from datetime import datetime, timezone
from typing import Any, Iterable, Optional, Tuple

from sqlalchemy import and_, case, func

from app.models.event import Event, EventRSVP, RSVPStatus


def going_count() -> Any:
    """Per-event count of Going answers, for a query grouped by event."""
    return func.sum(case((EventRSVP.status == RSVPStatus.GOING, 1), else_=0))


def checked_in_count() -> Any:
    """Per-event count of check-ins, for a query grouped by event."""
    return func.sum(case((EventRSVP.checked_in.is_(True), 1), else_=0))


def ended_by(now: datetime) -> Any:
    """SQL form of "has ended", for a query that grades events in the database.
    Paired with ``HAVING going_count() > 0`` it selects exactly the events
    ``event_attendance_rate`` gives a rate to."""
    return Event.end_datetime <= now


def checked_in_share(going: int, checked_in: int) -> float:
    """Checked in over Going, for an event already known to be graded."""
    return checked_in / going


def event_attendance_rate(
    going: int, checked_in: int, ends_at: Optional[datetime], now: datetime
) -> Optional[float]:
    """The event's rate, or None when it has none under the rule above."""
    if not going or ends_at is None:
        return None
    if ends_at.tzinfo is None:
        ends_at = ends_at.replace(tzinfo=timezone.utc)
    if ends_at > now:
        return None
    return checked_in_share(going, checked_in)


def pooled_check_in_rate(events: Iterable[Tuple[int, int]]) -> float:
    """Every check-in over every Going answer, from ``(going, checked_in)``
    pairs of graded events; 0 when there is none."""
    pairs = list(events)
    going = sum(pair[0] for pair in pairs)
    return checked_in_share(going, sum(pair[1] for pair in pairs)) if going else 0.0


def members_own_tap_clause() -> Any:
    """SQL form of :func:`is_members_own_tap`, for a query joined to Event."""
    return and_(
        EventRSVP.checked_in.is_(True),
        EventRSVP.checked_in_at.is_not(None),
        EventRSVP.overridden_by.is_(None),
        EventRSVP.checked_in_at != Event.start_datetime,
    )


def is_members_own_tap(event: Any, rsvp: Any) -> bool:
    """Whether the stored check-in time says when the member arrived.

    An officer working through the list after the start stores the scheduled
    start itself (``check_in_attendee``), and a member an officer adds or
    corrects carries the officer's time. Averaged in, each pulled "minutes
    before the start" towards zero or past it (EV2-86). A real tap in the very
    second the event starts is left out too, and would have added nothing.
    """
    return bool(
        rsvp.checked_in
        and rsvp.checked_in_at is not None
        and rsvp.overridden_by is None
        and rsvp.checked_in_at != event.start_datetime
    )


def average_attendance_rate(rates: Iterable[Optional[float]]) -> float:
    """Mean of the rates that exist; 0 when no event has one."""
    graded = [rate for rate in rates if rate is not None]
    return sum(graded) / len(graded) if graded else 0.0
