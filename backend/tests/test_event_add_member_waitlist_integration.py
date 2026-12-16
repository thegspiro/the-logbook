"""Add a member and the waitlist, against a real database (EV2-90).

The unit file checks what ``manager_add_attendee`` asks of the promotion;
these run the real promotion, so the answer each member is left with, and
who is told a seat opened, are the ones a department would see.
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select, text

from app.models.event import EventRSVP, RSVPStatus
from app.models.notification import NotificationLog
from app.schemas.event import EventCreate
from app.services.event_service import EventService

pytestmark = pytest.mark.integration


def _uid() -> str:
    return str(uuid.uuid4())


async def _org(db) -> str:
    org_id = _uid()
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Test Dept', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"org-{org_id[:8]}"},
    )
    return org_id


async def _member(db, org_id: str, first: str) -> str:
    user_id = _uid()
    await db.execute(
        text(
            "INSERT INTO users "
            "(id, organization_id, username, first_name, last_name, "
            "email, password_hash, status) "
            "VALUES (:id, :org, :un, :fn, 'Tester', :em, 'hashed', 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"{first.lower()}-{user_id[:8]}",
            "fn": first,
            "em": f"{first.lower()}-{user_id[:8]}@test.com",
        },
    )
    return user_id


async def _one_seat_dinner(db, org, officer) -> str:
    start = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(days=5)
    event = await EventService(db).create_event(
        EventCreate(
            title="Awards Dinner",
            event_type="social",
            start_datetime=start,
            end_datetime=start + timedelta(hours=3),
            requires_rsvp=True,
            rsvp_deadline=start - timedelta(days=1),
            max_attendees=1,
        ),
        organization_id=org,
        created_by=officer,
    )
    return str(event.id)


async def _answer(db, event_id, user_id) -> RSVPStatus:
    return (
        await db.execute(
            select(EventRSVP.status)
            .where(EventRSVP.event_id == event_id)
            .where(EventRSVP.user_id == user_id)
        )
    ).scalar_one()


async def _told_a_seat_opened(db, org) -> set[str]:
    rows = await db.execute(
        select(NotificationLog.recipient_id)
        .where(NotificationLog.organization_id == org)
        .where(NotificationLog.category == "event_waitlist_promotion")
    )
    return {str(recipient) for (recipient,) in rows.all()}


async def test_a_member_moved_to_the_waitlist_is_not_promoted_straight_back(
    db_session,
):
    org = await _org(db_session)
    officer = await _member(db_session, org, "Officer")
    alex = await _member(db_session, org, "Alex")
    event_id = await _one_seat_dinner(db_session, org, officer)
    service = EventService(db_session)
    await service.manager_add_attendee(event_id, alex, org, officer, status="going")

    rsvp, error = await service.manager_add_attendee(
        event_id, alex, org, officer, status="waitlisted"
    )

    assert error is None
    assert rsvp.status == RSVPStatus.WAITLISTED
    assert await _answer(db_session, event_id, alex) == RSVPStatus.WAITLISTED
    assert await _told_a_seat_opened(db_session, org) == set()


async def test_the_seat_goes_to_the_member_already_waiting(db_session):
    org = await _org(db_session)
    officer = await _member(db_session, org, "Officer")
    alex = await _member(db_session, org, "Alex")
    blair = await _member(db_session, org, "Blair")
    event_id = await _one_seat_dinner(db_session, org, officer)
    service = EventService(db_session)
    await service.manager_add_attendee(event_id, alex, org, officer, status="going")
    await service.manager_add_attendee(
        event_id, blair, org, officer, status="waitlisted"
    )

    await service.manager_add_attendee(
        event_id, alex, org, officer, status="waitlisted"
    )

    assert await _answer(db_session, event_id, alex) == RSVPStatus.WAITLISTED
    assert await _answer(db_session, event_id, blair) == RSVPStatus.GOING
    assert await _told_a_seat_opened(db_session, org) == {blair}


async def test_a_batch_fills_the_seats_from_the_waitlist_it_ends_with(db_session):
    """Alex is Going and Blair waiting; both are set to Not going in one
    batch. Promoting after Alex's row confirmed Blair and told them so, just
    before Blair's own row took it back."""
    org = await _org(db_session)
    officer = await _member(db_session, org, "Officer")
    alex = await _member(db_session, org, "Alex")
    blair = await _member(db_session, org, "Blair")
    casey = await _member(db_session, org, "Casey")
    event_id = await _one_seat_dinner(db_session, org, officer)
    service = EventService(db_session)
    await service.manager_add_attendee(event_id, alex, org, officer, status="going")
    for waiting in (blair, casey):
        await service.manager_add_attendee(
            event_id, waiting, org, officer, status="waitlisted"
        )

    changed = []
    for member in (alex, blair):
        rsvp, error = await service.manager_add_attendee(
            event_id,
            member,
            org,
            officer,
            status="not_going",
            fill_freed_seats=False,
        )
        assert error is None
        changed.append(rsvp)
    assert any(rsvp.freed_seats for rsvp in changed)
    await service.fill_freed_seats(event_id, org, moved=changed)

    assert await _answer(db_session, event_id, blair) == RSVPStatus.NOT_GOING
    assert await _answer(db_session, event_id, casey) == RSVPStatus.GOING
    assert await _told_a_seat_opened(db_session, org) == {casey}
