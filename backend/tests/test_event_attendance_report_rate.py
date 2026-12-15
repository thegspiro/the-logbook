"""The event attendance report grades attendance the way the events
dashboard does (W21-6, owner decision): checked in over Going, per event,
averaged over events that have ended and had anyone Going.

The report divided by every RSVP, so members who answered Not going or Maybe
counted as no-shows; it averaged in events that had not happened yet, and
events nobody had answered, as 0%; and it listed cancelled and draft events.
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest

from app.models.event import Event, EventRSVP, EventType, RSVPStatus
from app.models.user import Organization, User
from app.services.reports_service import ReportsService

pytestmark = pytest.mark.integration


async def test_attendance_is_checked_in_over_going(db_session):
    org = Organization(name="Attendance FD", slug=f"att-{uuid.uuid4().hex[:8]}")
    db_session.add(org)
    await db_session.flush()
    members = []
    for i in range(6):
        user = User(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            username=f"m{i}-{uuid.uuid4().hex[:6]}",
            email=f"m{i}-{uuid.uuid4().hex[:6]}@example.org",
        )
        members.append(user)
    db_session.add_all(members)
    await db_session.flush()

    now = datetime.now(timezone.utc)

    async def event(title, start, **kw):
        e = Event(
            organization_id=org.id,
            title=title,
            event_type=EventType.TRAINING,
            start_datetime=start,
            end_datetime=start + timedelta(hours=1),
            **kw,
        )
        db_session.add(e)
        await db_session.flush()
        return e

    def rsvp(e, user, status, checked_in=False):
        db_session.add(
            EventRSVP(
                organization_id=org.id,
                event_id=e.id,
                user_id=user.id,
                status=status,
                checked_in=checked_in,
            )
        )

    # Past drill: 2 Going (1 checked in), 2 Not going -> 50%, not 25%.
    drill = await event("Drill", now - timedelta(days=3))
    rsvp(drill, members[0], RSVPStatus.GOING, checked_in=True)
    rsvp(drill, members[1], RSVPStatus.GOING)
    rsvp(drill, members[2], RSVPStatus.NOT_GOING)
    rsvp(drill, members[3], RSVPStatus.NOT_GOING)
    # Past meeting: 1 Going, checked in -> 100%.
    meeting = await event("Meeting", now - timedelta(days=2))
    rsvp(meeting, members[0], RSVPStatus.GOING, checked_in=True)
    # Upcoming class: nobody can have attended yet; not graded.
    upcoming = await event("Class", now + timedelta(days=2))
    rsvp(upcoming, members[4], RSVPStatus.GOING)
    # Past event nobody answered: not graded.
    await event("Open house", now - timedelta(days=4))
    # Cancelled and draft events are not reported at all.
    cancelled = await event("Cancelled", now - timedelta(days=1), is_cancelled=True)
    rsvp(cancelled, members[5], RSVPStatus.GOING)
    await event("Draft", now - timedelta(days=1), is_draft=True)
    await db_session.flush()

    report = await ReportsService(db_session).generate_report(
        org.id, "event_attendance"
    )

    by_title = {e["event_title"]: e for e in report["events"]}
    assert set(by_title) == {"Drill", "Meeting", "Class", "Open house"}
    assert report["total_events"] == 4
    assert by_title["Drill"]["going"] == 2
    assert by_title["Drill"]["attendance_rate"] == 50.0
    assert by_title["Meeting"]["attendance_rate"] == 100.0
    assert by_title["Class"]["attendance_rate"] is None
    assert by_title["Open house"]["attendance_rate"] is None
    assert report["average_attendance_rate"] == 75.0
