"""Who is on leave for a training session or business meeting.

Owner decisions, 2026-11-30 and 2026-12-01: a member on leave for an event's
day is shown "On leave" rather than asked whether they are going, and is not
sent RSVP reminders for it. It is derived, never stored: no RSVP is written,
and the member may still answer if they choose.

For the event's day in the department's scheduling timezone:

- an active leave of absence covering the day counts, for both kinds;
- for a training session, an active training waiver covering the day counts
  when it is blanket or names every requirement the session counts toward
  (owner decision 2026-12-16). That is the waiver card's rule, and this calls
  it (``attendance_waiver_service``), so a member is not shown "On leave"
  beside a card that still offers to excuse them (CLAUDE.md pitfall #29).

"Missed mandatory events" asks a different question and keeps its own answer:
a waiver naming any one of the session's requirements takes the session off
that list (``EventService._excused_by_training_waiver``, owner decision
2026-11-08), because responding could not clear it.

Any other event type is never "on leave".
"""

from dataclasses import dataclass
from datetime import date, datetime
from typing import Dict, Iterable, List, Optional, Sequence, Set, Tuple

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.event import EventType
from app.models.training import TrainingWaiver
from app.models.user import MemberLeaveOfAbsence
from app.utils.org_timezone import local_date, resolve_scheduling_timezone

LEAVE_EVENT_TYPES = frozenset(
    {EventType.TRAINING.value, EventType.BUSINESS_MEETING.value}
)


@dataclass(frozen=True)
class LeaveEvent:
    """The parts of an event the rule reads."""

    id: str
    event_type: Optional[str]
    start: Optional[datetime]


def as_leave_event(event) -> LeaveEvent:
    return LeaveEvent(
        id=str(event.id),
        event_type=getattr(event.event_type, "value", event.event_type),
        start=event.start_datetime,
    )


async def on_leave_by_event(
    db: AsyncSession,
    org_id: str,
    user_ids: Iterable[str],
    events: Sequence[LeaveEvent],
) -> Dict[str, Set[str]]:
    """``{event_id: {user_id, ...}}``: the members on leave for each event.

    A fixed number of reads however many members and events, plus a few for
    each member holding a waiver that names some of a session's requirements:
    which of them count is the member's own grading.
    """
    from app.services.attendance_waiver_service import (
        AttendanceWaiverService,
        waiver_covers_session,
    )
    from app.services.event_service import EventService

    org_id = str(org_id)
    members = sorted({str(u) for u in user_ids})
    relevant = [
        e for e in events if e.event_type in LEAVE_EVENT_TYPES and e.start is not None
    ]
    if not members or not relevant:
        return {}
    tz = await resolve_scheduling_timezone(db, org_id)
    days: Dict[str, date] = {}
    for e in relevant:
        if e.start is not None:
            days[e.id] = local_date(e.start, tz)
    first, last = min(days.values()), max(days.values())

    leaves = (
        await db.execute(
            select(
                MemberLeaveOfAbsence.user_id,
                MemberLeaveOfAbsence.start_date,
                MemberLeaveOfAbsence.end_date,
            ).where(
                MemberLeaveOfAbsence.organization_id == org_id,
                MemberLeaveOfAbsence.user_id.in_(members),
                MemberLeaveOfAbsence.active.is_(True),
                MemberLeaveOfAbsence.start_date <= last,
                or_(
                    MemberLeaveOfAbsence.end_date.is_(None),
                    MemberLeaveOfAbsence.end_date >= first,
                ),
            )
        )
    ).all()

    training_ids = [e.id for e in relevant if e.event_type == EventType.TRAINING.value]
    waivers_by_member: Dict[str, List[Tuple[date, Optional[date], Set[str]]]] = {}
    counts_toward: Dict[str, Set[str]] = {}
    if training_ids:
        rows = (
            await db.execute(
                select(
                    TrainingWaiver.user_id,
                    TrainingWaiver.start_date,
                    TrainingWaiver.end_date,
                    TrainingWaiver.requirement_ids,
                ).where(
                    TrainingWaiver.organization_id == org_id,
                    TrainingWaiver.user_id.in_(members),
                    TrainingWaiver.active.is_(True),
                    TrainingWaiver.start_date <= last,
                    or_(
                        TrainingWaiver.end_date.is_(None),
                        TrainingWaiver.end_date >= first,
                    ),
                )
            )
        ).all()
        for user_id, start, end, named in rows:
            waivers_by_member.setdefault(str(user_id), []).append(
                (start, end, {str(i) for i in named or []})
            )
        if waivers_by_member:
            counts_toward = await EventService(db)._event_requirement_ids(
                org_id, training_ids
            )

    session_days = {event_id: days[event_id] for event_id in training_ids}
    counting_by_member: Dict[str, Dict[str, Set[str]]] = {}
    for user_id, waivers in waivers_by_member.items():
        if any(
            named & linked
            for _, _, named in waivers
            for linked in counts_toward.values()
        ):
            counting_by_member[user_id] = await AttendanceWaiverService(
                db
            ).counting_requirement_ids(org_id, user_id, session_days)

    out: Dict[str, Set[str]] = {}
    for event in relevant:
        day = days[event.id]
        away = {
            str(user_id)
            for user_id, start, end in leaves
            if start <= day and (end is None or end >= day)
        }
        if event.event_type == EventType.TRAINING.value:
            linked = counts_toward.get(event.id, set())
            for user_id, waivers in waivers_by_member.items():
                on_day = [
                    named
                    for start, end, named in waivers
                    if start <= day and (end is None or end >= day)
                ]
                # A session with no attendance requirement of the member's still
                # teaches toward its own; the waiver must then name those.
                counting = counting_by_member.get(user_id, {}).get(event.id) or linked
                if any(waiver_covers_session(named, counting) for named in on_day):
                    away.add(user_id)
        if away:
            out[event.id] = away
    return out


async def events_member_is_on_leave_for(
    db: AsyncSession, org_id: str, user_id: str, events: Sequence[LeaveEvent]
) -> Set[str]:
    """The ids of ``events`` the one member is on leave for."""
    return set(await on_leave_by_event(db, org_id, [user_id], events))
