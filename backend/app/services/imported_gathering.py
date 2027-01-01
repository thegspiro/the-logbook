"""One calendar event for a gathering that two imports both describe.

The staffing roster and the hours file can each hold the same business meeting
or company drill: the roster as an activity, the hours file as members' rows.
So can a CSV events import, or the calendar itself. Each step used to add its
own event, and the meeting showed twice on the calendar. Whichever step runs
second now uses the event the first one made.
"""

import re
from datetime import date, datetime, timedelta, timezone
from typing import Collection, Dict, List, Optional
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.event import Event, EventType
from app.models.historical_import import ImportedRecordKind, ImportedSourceRecord
from app.models.meeting import Meeting
from app.models.training import TrainingSession
from app.utils.edit_window import EDIT_TOLERANCE
from app.utils.org_timezone import local_date

# The whole name, not a word in it: "Meeting with the architect" and "School
# fire drill" are events of their own.
_MEETING_RE = re.compile(
    r"((regular|monthly|annual|general|special|company|department|membership)\s+)*"
    r"(business|company|department|membership|monthly|general|regular)\s+"
    r"(meeting|mtg)"
)
_DRILL_RE = re.compile(
    r"((regular|weekly|monthly|company|department|training)\s+)*drill(\s+night)?"
)


def gathering_type(name: str) -> Optional[EventType]:
    """What a roster activity is when its name says it is the department's
    business meeting or company drill; None for any other event."""
    text = " ".join(re.sub(r"[^a-z0-9]+", " ", (name or "").casefold()).split())
    if _MEETING_RE.fullmatch(text):
        return EventType.BUSINESS_MEETING
    if _DRILL_RE.fullmatch(text):
        return EventType.TRAINING
    return None


async def event_already_held(
    db: AsyncSession,
    organization_id: str,
    event_type: EventType,
    day: date,
    starts_at: datetime,
    ends_at: datetime,
    tz: ZoneInfo,
) -> Optional[Event]:
    """The calendar event this imported meeting or drill was held as, if any.

    One of the right type on that department date whose name says so, or, for
    a meeting called something else, the only business meeting at that time.
    An event that already has its own meeting or training record is not free
    to take another, and a restricted one is passed over: attendance copied
    from it would be left out of voting.
    """
    link = (
        Meeting.event_id
        if event_type == EventType.BUSINESS_MEETING
        else TrainingSession.event_id
    )
    found = await db.execute(
        select(Event)
        .where(
            Event.organization_id == str(organization_id),
            Event.event_type == event_type,
            # A day's slack each side: the date is compared below, on the
            # department's clock.
            Event.start_datetime >= starts_at - timedelta(days=1),
            Event.start_datetime <= starts_at + timedelta(days=1),
            Event.is_cancelled.is_(False),
            Event.is_restricted.is_(False),
            Event.is_draft.isnot(True),
            ~select(link).where(link == Event.id).exists(),
        )
        .order_by(Event.start_datetime, Event.id)
    )
    candidates: List[Event] = list(found.scalars().all())
    named = [
        e
        for e in candidates
        if gathering_type(e.title) == event_type
        and local_date(e.start_datetime, tz) == day
    ]
    if named:
        return min(named, key=lambda e: abs(_seconds(e.start_datetime, starts_at)))
    if event_type != EventType.BUSINESS_MEETING:
        # Many training events can share an evening; only the name tells which
        # was the drill.
        return None
    during = [
        e
        for e in candidates
        if _seconds(e.start_datetime, ends_at) < 0
        and _seconds(e.end_datetime, starts_at) > 0
    ]
    return during[0] if len(during) == 1 else None


def _seconds(value: datetime, other: datetime) -> float:
    """``value`` minus ``other``; MySQL can hand a UTC time back naive."""
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    if other.tzinfo is None:
        other = other.replace(tzinfo=timezone.utc)
    return (value - other).total_seconds()


async def events_the_hours_made(
    db: AsyncSession, organization_id: str, source_system: str, tz: ZoneInfo
) -> Dict[EventType, Dict[date, str]]:
    """The events of the meetings and drills the hours imports made, by type
    and department date, for the roster to put its sign-ups on.

    Only those: a live event's attendance is the department's own record, and
    a roster's unconfirmed sign-ups do not belong on it. One an hours step
    only used was there before its ledger entry, as the undo tells the two
    apart. One this system's roster already wrote or used is another activity's.
    """
    made: Dict[EventType, Dict[date, str]] = {}
    for event_type, model, kind in (
        (EventType.BUSINESS_MEETING, Meeting, ImportedRecordKind.MEETING),
        (EventType.TRAINING, TrainingSession, ImportedRecordKind.TRAINING_SESSION),
    ):
        rows = await db.execute(
            select(
                Event.id,
                Event.start_datetime,
                Event.created_at,
                ImportedSourceRecord.created_at,
            )
            .join(model, model.event_id == Event.id)
            .join(ImportedSourceRecord, ImportedSourceRecord.record_id == model.id)
            .where(
                Event.organization_id == str(organization_id),
                model.organization_id == str(organization_id),
                ImportedSourceRecord.organization_id == str(organization_id),
                ImportedSourceRecord.record_kind == kind.value,
                Event.is_cancelled.is_(False),
                Event.is_restricted.is_(False),
            )
        )
        found = [
            (str(event_id), starts)
            for event_id, starts, created, entered in rows.all()
            if abs(_seconds(created, entered)) <= EDIT_TOLERANCE.total_seconds()
        ]
        claimed = await events_on_the_roster(
            db, organization_id, [event_id for event_id, _ in found], source_system
        )
        made[event_type] = {
            local_date(starts, tz): event_id
            for event_id, starts in found
            if event_id not in claimed
        }
    return made


async def events_on_the_roster(
    db: AsyncSession,
    organization_id: str,
    event_ids: Collection[str],
    source_system: Optional[str] = None,
) -> set[str]:
    """Which of these events a staffing roster also wrote or put sign-ups on:
    any roster, or one from ``source_system``."""
    found: set[str] = set()
    ids = sorted(event_ids)
    for start in range(0, len(ids), 500):
        query = select(ImportedSourceRecord.record_id).where(
            ImportedSourceRecord.organization_id == str(organization_id),
            ImportedSourceRecord.record_kind == ImportedRecordKind.EVENT.value,
            ImportedSourceRecord.record_id.in_(ids[start : start + 500]),
        )
        if source_system is not None:
            query = query.where(ImportedSourceRecord.source_system == source_system)
        rows = await db.execute(query)
        found.update(str(r) for r in rows.scalars().all())
    return found
