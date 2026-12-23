"""Event rules from the owner's app-review decisions, against real rows.

* EV2-96: no event is longer than 30 days, however it is scheduled;
* EV2-12: the Past view pages back from the most recent event;
* EV2-80: a party with guests waits while the event takes none, and nobody is
  promoted on a draft.
"""

from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select

from app.api.v1.endpoints.events import promote_from_waitlist
from app.core.utils import generate_uuid
from app.models.event import Event, EventRSVP, RSVPStatus
from app.models.user import Organization, User, UserStatus
from app.schemas.base import EVENT_TOO_LONG
from app.schemas.event import (
    EventCreate,
    EventPostpone,
    EventUpdate,
    RecurringEventCreate,
)
from app.schemas.event_request import EventRequestPostpone, EventRequestSchedule
from app.services.event_service import EventService

pytestmark = pytest.mark.integration


def _soon(days: int = 5) -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0) + timedelta(days=days)


async def _org(db) -> str:
    org = Organization(name="Rules FD", slug=f"rules-{uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    return str(org.id)


async def _member(db, org: str, name: str) -> User:
    member = User(
        organization_id=org,
        username=f"{name}-{uuid4().hex[:6]}",
        email=f"{name}-{uuid4().hex[:6]}@example.test",
        first_name=name.title(),
        last_name="Reyes",
        status=UserStatus.ACTIVE,
    )
    db.add(member)
    await db.flush()
    return member


async def _event(db, org: str, start: datetime, **columns) -> Event:
    event = Event(
        id=generate_uuid(),
        organization_id=org,
        title=columns.pop("title", "Open House"),
        event_type="social",
        start_datetime=start,
        end_datetime=start + timedelta(hours=2),
        **columns,
    )
    db.add(event)
    await db.flush()
    return event


async def _waiting(db, event: Event, member: User, minutes: int, guests: int = 0):
    db.add(
        EventRSVP(
            organization_id=event.organization_id,
            event_id=event.id,
            user_id=member.id,
            status=RSVPStatus.WAITLISTED,
            guest_count=guests,
            responded_at=_soon(-1) + timedelta(minutes=minutes),
        )
    )
    await db.flush()


class TestEventLength:
    def test_every_way_of_scheduling_refuses_more_than_thirty_days(self):
        start = _soon()
        end = start + timedelta(days=30, minutes=1)
        times = {"start_datetime": start, "end_datetime": end}
        attempts = [
            lambda: EventCreate(title="T", event_type="social", **times),
            lambda: EventUpdate(**times),
            lambda: EventPostpone(
                new_start_datetime=start,
                new_end_datetime=end,
                reason="The hall is closed",
            ),
            lambda: RecurringEventCreate(
                title="T",
                event_type="social",
                recurrence_pattern="weekly",
                recurrence_end_date=end + timedelta(days=60),
                **times,
            ),
            lambda: EventRequestSchedule(event_date=start, event_end_date=end),
            lambda: EventRequestPostpone(new_event_date=start, new_event_end_date=end),
        ]
        for attempt in attempts:
            with pytest.raises(ValidationError, match=EVENT_TOO_LONG[:30]):
                attempt()

    def test_exactly_thirty_days_is_allowed(self):
        start = _soon()
        event = EventCreate(
            title="Fair",
            event_type="social",
            start_datetime=start,
            end_datetime=start + timedelta(days=30),
        )
        assert event.end_datetime - event.start_datetime == timedelta(days=30)

    async def test_moving_only_the_end_is_checked_against_the_stored_start(
        self, db_session
    ):
        org = await _org(db_session)
        event = await _event(db_session, org, _soon())

        with pytest.raises(ValueError, match="longer than 30 days"):
            await EventService(db_session).update_event(
                event.id,
                org,
                EventUpdate(end_datetime=_soon(40)),
            )


async def test_newest_first_pages_back_from_the_most_recent(db_session):
    org = await _org(db_session)
    for days_ago in (30, 20, 10):
        await _event(db_session, org, _soon(-days_ago), title=f"{days_ago} days ago")
    service = EventService(db_session)

    async def titles(**kwargs):
        rows = await service.list_events(org, end_before=_soon(0), **kwargs)
        return [row["event"].title for row in rows]

    assert await titles(newest_first=True, limit=2) == ["10 days ago", "20 days ago"]
    assert await titles(newest_first=True, limit=2, skip=2) == ["30 days ago"]
    assert await titles(limit=1) == ["30 days ago"]


class TestAPartyWithGuests:
    async def test_it_is_passed_over_and_keeps_its_place(self, db_session):
        org = await _org(db_session)
        event = await _event(
            db_session, org, _soon(), max_attendees=5, allow_guests=False
        )
        family = await _member(db_session, org, "family")
        alone = await _member(db_session, org, "alone")
        await _waiting(db_session, event, family, 0, guests=2)
        await _waiting(db_session, event, alone, 1)
        service = EventService(db_session)

        promoted = await service.promote_from_waitlist(event.id, org)
        after = await service.promote_from_waitlist(event.id, org)

        assert promoted.user_id == alone.id
        assert after is None

        event.allow_guests = True
        await db_session.flush()
        admitted = await service.promote_from_waitlist(event.id, org)
        assert (admitted.user_id, admitted.guest_count) == (family.id, 2)

    async def test_allowing_guests_again_admits_them_to_an_open_seat(self, db_session):
        org = await _org(db_session)
        event = await _event(
            db_session, org, _soon(), max_attendees=5, allow_guests=False
        )
        family = await _member(db_session, org, "family")
        await _waiting(db_session, event, family, 0, guests=2)

        await EventService(db_session).update_event(
            event.id, org, EventUpdate(allow_guests=True), family.id
        )

        answer = await db_session.scalar(
            select(EventRSVP).where(EventRSVP.user_id == family.id)
        )
        await db_session.refresh(answer)
        assert (answer.status, answer.guest_count) == (RSVPStatus.GOING, 2)

    async def test_nobody_is_promoted_on_a_draft(self, db_session):
        org = await _org(db_session)
        officer = await _member(db_session, org, "officer")
        event = await _event(db_session, org, _soon(), max_attendees=5, is_draft=True)
        await _waiting(db_session, event, officer, 0)

        with pytest.raises(HTTPException) as refused:
            await promote_from_waitlist(event.id, db=db_session, current_user=officer)

        assert refused.value.status_code == 400
        assert "Publish the event" in refused.value.detail


async def test_a_rolling_yearly_series_reaches_its_first_date(db_session):
    """4th Monday of July, entered on the day after one: the next is more than
    a year on, past the 12 months a rolling series is first filled for."""
    org = await _org(db_session)
    officer = await _member(db_session, org, "officer")
    start = datetime(2024, 7, 23, 16, 0, tzinfo=timezone.utc)

    events, error = await EventService(db_session).create_recurring_event(
        {
            "title": "Awards picnic",
            "event_type": "social",
            "start_datetime": start,
            "end_datetime": start + timedelta(hours=2),
            "recurrence_pattern": "annually_weekday",
            "recurrence_weekday": 0,
            "recurrence_week_ordinal": 4,
            "recurrence_month": 7,
            "rolling_recurrence": True,
        },
        org,
        officer.id,
    )

    assert error is None
    assert [e.start_datetime.date().isoformat() for e in events] == ["2025-07-28"]
