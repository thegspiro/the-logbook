"""The Event Attendance report counts only events that were held.

A cancelled event, or a draft nobody was invited to, has replies and no
check-ins, so listing it added a 0% row and pulled the period's average
attendance rate down for a meeting that never took place.
"""

import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.event import Event, EventRSVP, EventType
from app.models.user import Organization, User
from app.services.reports_service import ReportsService

pytestmark = pytest.mark.integration


async def test_cancelled_and_draft_events_are_left_out(db_session: AsyncSession):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Attendance VFD",
        slug=f"attendance-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db_session.add(org)
    await db_session.flush()
    name = f"member-{uuid.uuid4().hex[:8]}"
    user = User(
        organization_id=org.id,
        username=name,
        first_name="Jordan",
        last_name="Avery",
        email=f"{name}@example.com",
    )
    db_session.add(user)
    await db_session.flush()

    at = datetime(2026, 10, 15, 19, 0, tzinfo=timezone.utc)
    for title, cancelled, draft, checked_in in (
        ("Held meeting", False, False, True),
        ("Cancelled meeting", True, False, False),
        ("Draft meeting", False, True, False),
    ):
        event = Event(
            organization_id=org.id,
            title=title,
            event_type=EventType.BUSINESS_MEETING,
            start_datetime=at,
            end_datetime=at + timedelta(hours=1),
            is_cancelled=cancelled,
            is_draft=draft,
        )
        db_session.add(event)
        await db_session.flush()
        db_session.add(
            EventRSVP(
                organization_id=org.id,
                event_id=event.id,
                user_id=user.id,
                checked_in=checked_in,
            )
        )
    await db_session.flush()

    report = await ReportsService(db_session).generate_report(
        org.id, "event_attendance", date(2026, 10, 1), date(2026, 10, 31)
    )

    assert [e["event_title"] for e in report["events"]] == ["Held meeting"]
    assert report["total_events"] == 1
    assert report["average_attendance_rate"] == 100.0
