"""What members are told about an event, and what staff can record on one.

Found by the line-by-line review of the events module. Each test names a
control that said one thing and did another: Cancel Entire Series offered to
notify members and never did, an attendee taken off a finished event sent the
next in line "you are now confirmed", and so on.
"""

import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import BackgroundTasks
from pydantic import ValidationError
from sqlalchemy import select

from app.api.v1.endpoints import events as endpoints
from app.models.event import (
    AudienceEntryKind,
    Event,
    EventAudienceEntry,
    EventExternalAttendee,
    EventRSVP,
    EventType,
)
from app.models.location import Location
from app.models.notification import NotificationLog
from app.models.user import Organization, User, UserStatus
from app.schemas.event import EventCancel, EventPostpone, EventUpdate
from app.services.event_service import EventService
from tests.clock_support import reread_each_test

pytestmark = pytest.mark.integration


def _clock() -> dict[str, Any]:
    """Read as each test starts (tests/clock_support.py), not at import."""
    now = datetime.now(timezone.utc).replace(microsecond=0)
    return {
        "NOW": now,
        "START": (now + timedelta(days=20)).replace(hour=15, minute=0, second=0),
    }


NOW, START = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)

REASON = "The hall is closed for repairs"


async def _dept(db) -> Organization:
    org = Organization(
        name="Notice FD",
        slug=f"notice-{uuid.uuid4().hex[:10]}",
        timezone="UTC",
        settings={},
    )
    db.add(org)
    await db.flush()
    return org


async def _member(db, org, name: str) -> User:
    tag = uuid.uuid4().hex[:8]
    user = User(
        organization_id=org.id,
        username=f"{name}-{tag}",
        email=f"{name}-{tag}@example.test",
        first_name=name.title(),
        last_name="Member",
        status=UserStatus.ACTIVE,
    )
    db.add(user)
    await db.flush()
    return user


async def _event(db, org, start=None, **values) -> Event:
    start = start or START
    event = Event(
        **{
            "organization_id": org.id,
            "title": "Weekly Drill",
            "event_type": EventType.BUSINESS_MEETING,
            "start_datetime": start,
            "end_datetime": start + timedelta(hours=2),
            **values,
        }
    )
    db.add(event)
    await db.flush()
    return event


async def _rsvp(db, event, user, status="going", **values) -> EventRSVP:
    row = EventRSVP(
        organization_id=event.organization_id,
        event_id=event.id,
        user_id=user.id,
        status=status,
        responded_at=NOW - timedelta(days=1),
        **values,
    )
    db.add(row)
    await db.flush()
    return row


async def _bells(db, user) -> list[NotificationLog]:
    rows = await db.scalars(
        select(NotificationLog).where(NotificationLog.recipient_id == user.id)
    )
    return list(rows)


@pytest.fixture
def mail():
    with patch(
        "app.services.email_service.EmailService.send_email",
        AsyncMock(return_value=(1, 0)),
    ) as sent:
        yield sent


def _mail_to(mail, user) -> list[Any]:
    return [c for c in mail.await_args_list if user.email in c.kwargs["to_emails"]]


class TestCancellingASeriesTellsItsMembers:
    async def _series(self, db, org):
        parent = await _event(db, org, is_recurring=True)
        child = await _event(
            db, org, START + timedelta(days=7), recurrence_parent_id=parent.id
        )
        return parent, child

    async def _cancel(self, db, parent, actor, notify=True):
        return await endpoints.cancel_event_series(
            event_id=uuid.UUID(parent.id),
            cancel_data=EventCancel(
                cancellation_reason=REASON, send_notifications=notify
            ),
            db=db,
            current_user=actor,
        )

    async def test_one_notice_each_naming_the_dates_they_answered(
        self, db_session, mail
    ):
        org = await _dept(db_session)
        officer = await _member(db_session, org, "officer")
        both = await _member(db_session, org, "both")
        second = await _member(db_session, org, "second")
        declined = await _member(db_session, org, "declined")
        parent, child = await self._series(db_session, org)
        await _rsvp(db_session, parent, both)
        await _rsvp(db_session, child, both, "maybe")
        await _rsvp(db_session, child, second)
        await _rsvp(db_session, parent, declined, "not_going")

        result = await self._cancel(db_session, parent, officer)

        assert result.cancelled_count == 2
        first_day = START.strftime("%B %d, %Y")
        second_day = (START + timedelta(days=7)).strftime("%B %d, %Y")

        [bell] = await _bells(db_session, both)
        assert bell.subject == "Events Cancelled: Weekly Drill"
        assert first_day in bell.message
        assert second_day in bell.message
        assert REASON in bell.message
        [email] = _mail_to(mail, both)
        assert first_day in email.kwargs["text_body"]
        assert second_day in email.kwargs["text_body"]
        assert REASON in email.kwargs["text_body"]

        [bell] = await _bells(db_session, second)
        assert bell.subject == "Event Cancelled: Weekly Drill"
        assert bell.action_url == f"/events/{child.id}"
        assert len(_mail_to(mail, second)) == 1

        assert await _bells(db_session, declined) == []
        assert _mail_to(mail, declined) == []

    async def test_notices_off_tells_nobody(self, db_session, mail):
        org = await _dept(db_session)
        officer = await _member(db_session, org, "officer")
        goer = await _member(db_session, org, "goer")
        parent, _child = await self._series(db_session, org)
        await _rsvp(db_session, parent, goer)

        await self._cancel(db_session, parent, officer, notify=False)

        assert await _bells(db_session, goer) == []
        assert mail.await_count == 0

    async def test_an_occurrence_already_over_is_not_announced(self, db_session, mail):
        org = await _dept(db_session)
        officer = await _member(db_session, org, "officer")
        goer = await _member(db_session, org, "goer")
        parent = await _event(
            db_session, org, NOW - timedelta(days=7), is_recurring=True
        )
        await _event(db_session, org, recurrence_parent_id=parent.id)
        await _rsvp(db_session, parent, goer)

        await self._cancel(db_session, parent, officer)

        assert await _bells(db_session, goer) == []


class TestNobodyIsConfirmedForAFinishedEvent:
    async def test_removing_an_attendee_afterwards_promotes_nobody(
        self, db_session, mail
    ):
        org = await _dept(db_session)
        there = await _member(db_session, org, "there")
        waiting = await _member(db_session, org, "waiting")
        event = await _event(db_session, org, NOW - timedelta(days=1), max_attendees=1)
        await _rsvp(db_session, event, there)
        queued = await _rsvp(db_session, event, waiting, "waitlisted")

        error = await EventService(db_session).remove_attendee(
            event.id, there.id, org.id
        )

        assert error is None
        await db_session.refresh(queued)
        assert queued.status == "waitlisted"
        assert await _bells(db_session, waiting) == []

    async def test_removing_one_beforehand_still_promotes(self, db_session, mail):
        org = await _dept(db_session)
        there = await _member(db_session, org, "there")
        waiting = await _member(db_session, org, "waiting")
        event = await _event(db_session, org, max_attendees=1)
        await _rsvp(db_session, event, there)
        queued = await _rsvp(db_session, event, waiting, "waitlisted")

        await EventService(db_session).remove_attendee(event.id, there.id, org.id)

        await db_session.refresh(queued)
        assert queued.status == "going"

    async def test_changing_an_answer_afterwards_promotes_nobody(
        self, db_session, mail
    ):
        org = await _dept(db_session)
        there = await _member(db_session, org, "there")
        waiting = await _member(db_session, org, "waiting")
        event = await _event(db_session, org, NOW - timedelta(days=1), max_attendees=1)
        moved = await _rsvp(db_session, event, there, "not_going")
        queued = await _rsvp(db_session, event, waiting, "waitlisted")

        await EventService(db_session)._fill_freed_seats(event.id, org.id, moved=moved)

        await db_session.refresh(queued)
        assert queued.status == "waitlisted"

    async def test_a_reminder_is_refused_once_the_event_has_ended(self, db_session):
        org = await _dept(db_session)
        await _member(db_session, org, "goer")
        event = await _event(db_session, org, NOW - timedelta(days=1))

        with pytest.raises(ValueError, match="has already ended"):
            await EventService(db_session).send_event_notification(
                event.id, org.id, "reminder"
            )


async def test_a_postponement_email_says_postponed(db_session, mail):
    org = await _dept(db_session)
    goer = await _member(db_session, org, "goer")
    event = await _event(db_session, org)
    await _rsvp(db_session, event, goer)

    await EventService(db_session).postpone_event(
        event.id,
        org.id,
        START + timedelta(days=1),
        START + timedelta(days=1, hours=2),
        REASON,
    )

    [email] = _mail_to(mail, goer)
    assert email.kwargs["subject"] == "Event Postponed: Weekly Drill"
    assert "Event Updated" not in email.kwargs["html_body"]


@pytest.mark.parametrize(
    "build",
    [
        lambda reason: EventCancel(cancellation_reason=reason),
        lambda reason: EventPostpone(
            new_start_datetime=START,
            new_end_datetime=START + timedelta(hours=1),
            reason=reason,
        ),
    ],
)
def test_ten_spaces_are_not_a_reason(build):
    with pytest.raises(ValidationError):
        build(" " * 12)


class TestPublishing:
    async def _picked_room(self, db, org) -> Location:
        room = Location(organization_id=org.id, name="Station 4 Bay", is_active=True)
        db.add(room)
        await db.flush()
        return room

    async def test_a_cancelled_draft_cannot_be_published(self, db_session):
        org = await _dept(db_session)
        event = await _event(db_session, org, is_draft=True, is_cancelled=True)

        with pytest.raises(ValueError, match="cancelled"):
            await EventService(db_session).publish_event(event.id, org.id)

    async def test_the_chat_message_names_a_picked_room(
        self, db_session, setup_org_and_admin
    ):
        org_id, admin_id = setup_org_and_admin
        admin = await db_session.get(User, admin_id)
        org = await db_session.get(Organization, org_id)
        room = await self._picked_room(db_session, org)
        event = await _event(db_session, org, is_draft=True, location_id=room.id)
        tasks = BackgroundTasks()

        await endpoints.publish_event(
            event_id=uuid.UUID(event.id),
            background_tasks=tasks,
            db=db_session,
            current_user=admin,
        )

        [task] = tasks.tasks
        assert task.args[2]["location"] == "Station 4 Bay"

    async def test_unticking_save_as_draft_announces_it_too(
        self, db_session, setup_org_and_admin
    ):
        org_id, admin_id = setup_org_and_admin
        admin = SimpleNamespace(
            id=admin_id,
            username="chief",
            organization_id=org_id,
            rank=None,
            positions=[SimpleNamespace(permissions=["events.manage"])],
        )
        org = await db_session.get(Organization, org_id)
        event = await _event(db_session, org, is_draft=True)
        event_id = uuid.UUID(event.id)
        tasks = BackgroundTasks()

        await endpoints.update_event(
            event_id=event_id,
            event_data=EventUpdate(is_draft=False),
            background_tasks=tasks,
            db=db_session,
            current_user=admin,
        )
        assert [t.args[2]["title"] for t in tasks.tasks] == ["Weekly Drill"]

        again = BackgroundTasks()
        await endpoints.update_event(
            event_id=event_id,
            event_data=EventUpdate(is_draft=False, title="Weekly Drill 2"),
            background_tasks=again,
            db=db_session,
            current_user=admin,
        )
        assert again.tasks == []


async def test_an_rsvp_refusal_names_the_answers_as_the_page_does(db_session):
    from app.schemas.event import RSVPCreate

    org = await _dept(db_session)
    goer = await _member(db_session, org, "goer")
    event = await _event(db_session, org, allowed_rsvp_statuses=["going", "not_going"])

    _rsvp_row, error = await EventService(db_session).create_or_update_rsvp(
        event.id, goer.id, RSVPCreate(status="maybe"), org.id
    )

    assert error == (
        "This event does not take Maybe as an answer. "
        "Choose one of: Going, Not Going."
    )


async def test_monitoring_a_restricted_event_counts_only_the_invited(db_session):
    org = await _dept(db_session)
    invited = await _member(db_session, org, "invited")
    for name in ("one", "two", "three"):
        await _member(db_session, org, name)
    event = await _event(db_session, org, NOW, is_restricted=True)
    db_session.add(
        EventAudienceEntry(
            organization_id=org.id,
            event_id=event.id,
            kind=AudienceEntryKind.MEMBER_ADDED.value,
            user_id=invited.id,
        )
    )
    await _rsvp(db_session, event, invited, checked_in=True, checked_in_at=NOW)

    stats, error = await EventService(db_session).get_check_in_monitoring_stats(
        event.id, org.id
    )

    assert error is None
    assert stats["total_eligible_members"] == 1
    assert stats["check_in_rate"] == 100


class TestStaffEnteredGuests:
    def test_a_guest_needs_a_name_that_fits(self):
        for name in ("", "   ", "x" * 256):
            with pytest.raises(ValidationError):
                endpoints.ExternalAttendeeCreate(name=name)
            with pytest.raises(ValidationError):
                endpoints.ExternalAttendeeUpdate(name=name)
        with pytest.raises(ValidationError):
            endpoints.ExternalAttendeeCreate(name="Pat", organization_name="x" * 256)

    async def test_a_second_check_in_keeps_the_first_time(
        self, db_session, setup_org_and_admin
    ):
        org_id, admin_id = setup_org_and_admin
        admin = await db_session.get(User, admin_id)
        org = await db_session.get(Organization, org_id)
        event = await _event(db_session, org, NOW - timedelta(minutes=30))
        arrived = NOW - timedelta(minutes=20)
        guest = EventExternalAttendee(
            organization_id=org_id,
            event_id=event.id,
            name="Pat Guest",
            checked_in=True,
            checked_in_at=arrived,
        )
        db_session.add(guest)
        await db_session.flush()

        await endpoints.check_in_external_attendee(
            event_id=uuid.UUID(event.id),
            attendee_id=uuid.UUID(guest.id),
            db=db_session,
            current_user=admin,
        )

        await db_session.refresh(guest)
        assert guest.checked_in_at.replace(tzinfo=timezone.utc) == arrived


def test_a_csv_saved_by_excel_on_windows_is_read():
    content = "title,location\nCafé Night,Station 1\n".encode("cp1252")
    [row] = EventService.parse_csv_file(content)
    assert row["title"] == "Café Night"
