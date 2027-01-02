"""The roles-still-open reminder for an upcoming outreach event.

Owner decision, 2026-12-12: a few days before an outreach event (three by
default), its organizers and the Community Outreach Managers are told when its
signup sheet still has essential seats open. Driven against real rows: a sheet
opened through ``open_event_staffing`` and seats taken through the scheduling
service, so the reminder reads the same staffing state the event page shows
(pitfall #29). Pinned:

* who is reminded, and what the email and bell name as still needed;
* only essential roles count, and a filled sheet or no sheet is left alone;
* the window: inside the configured days, not past events, not drafts, not
  cancelled ones, not another department's;
* once per event date — a second run is silent, and moving the start, by an
  edit or a postponement, lets the new date be reminded about;
* the department's switch and timing, and the email switches.
"""

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select

from app.models.email_template import EmailTemplate, EmailTemplateType
from app.models.event import Event, EventType
from app.models.notification import NotificationLog
from app.services.email_service import EmailService
from app.services.event_service import EventService
from app.services.event_staffing_service import open_event_staffing
from app.services.outreach_reminder_recipients import OUTREACH_MANAGER_SLUG
from app.services.outreach_unfilled_roles_service import (
    NOTIFICATION_CATEGORY,
    REMINDER_MARKER,
    OutreachUnfilledRolesService,
    describe_roles,
    open_essential_roles,
)
from app.services.scheduling_service import SchedulingService
from tests.clock_support import reread_each_test
from tests.test_guest_headcount_reminders import OFF, _member, _org

pytestmark = pytest.mark.integration


def _clock() -> dict[str, Any]:
    """Read as each test starts (tests/clock_support.py), not at import."""
    now = datetime.now(timezone.utc).replace(microsecond=0)
    # Two days out is inside a three-day window on any department calendar;
    # five is outside it.
    return {"SOON": now + timedelta(days=2), "LATER": now + timedelta(days=5)}


SOON, LATER = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)


@pytest.fixture
async def org(db_session):
    return await _org(db_session, "Roles")


@pytest.fixture
def send_email():
    mock = AsyncMock(return_value=(1, 0))
    # One patch, entered once, outside any concurrent section (pitfall #22).
    with patch.object(EmailService, "send_email", mock):
        yield mock


async def _event(db_session, org, *, start=None, roles=None, **kw):
    """An outreach event with a signup sheet asking for *roles*."""
    start = start or SOON
    event = Event(
        organization_id=org.id,
        title=kw.pop("title", "Engine at the Fall Festival"),
        event_type=kw.pop("event_type", EventType.PUBLIC_EDUCATION),
        start_datetime=start,
        end_datetime=start + timedelta(hours=2),
        **kw,
    )
    db_session.add(event)
    await db_session.flush()
    if roles is not None:
        actor = event.organizer_id or event.created_by
        error = await open_event_staffing(db_session, event, org, roles, actor)
        assert error is None, error
        await db_session.flush()
    return event


def _role(role, count, essential=True):
    return {"role": role, "count": count, "essential": essential}


async def _seat(db_session, org, event, user_id, role):
    _, error = await SchedulingService(db_session).create_assignment(
        org.id,
        event.staffing_shift_id,
        {"user_id": user_id, "position": "volunteer", "outreach_role": role},
        user_id,
    )
    assert error is None, error


async def _run(db_session, org):
    return await OutreachUnfilledRolesService(db_session).send_reminders(org)


async def _bells(db_session, event):
    rows = (
        (
            await db_session.execute(
                select(NotificationLog).where(
                    NotificationLog.category == NOTIFICATION_CATEGORY,
                    NotificationLog.action_url == f"/events/{event.id}",
                )
            )
        )
        .scalars()
        .all()
    )
    return rows


def _configure(org, **reminders):
    org.settings = {**(org.settings or {}), "events": {"outreach_reminders": reminders}}


class TestWhoIsRemindedOfWhat:
    async def test_the_organizer_is_told_which_roles_are_still_open(
        self, db_session, org, send_email
    ):
        organizer = await _member(db_session, org, "events.manage")
        event = await _event(
            db_session,
            org,
            organizer_id=organizer,
            roles=[_role("educator", 2), _role("greeter", 1)],
        )
        volunteer = await _member(db_session, org)
        await _seat(db_session, org, event, volunteer, "educator")

        counts = await _run(db_session, org)

        assert (counts.events, counts.emails, counts.notifications) == (1, 1, 1)
        call = send_email.await_args.kwargs
        assert call["to_emails"] == [f"m-{organizer[:8]}@example.org"]
        assert call["template_type"] == "outreach_unfilled_roles"
        assert call["subject"] == "Engine at the Fall Festival still needs volunteers"
        assert "Still needed: 1 x Educator, 1 x Greeter" in call["text_body"]
        assert f"/events/{event.id}" in call["html_body"]
        (bell,) = await _bells(db_session, event)
        assert str(bell.recipient_id) == organizer
        assert bell.message == (
            '"Engine at the Fall Festival" still needs: 1 x Educator, 1 x Greeter.'
        )
        assert event.custom_fields[REMINDER_MARKER] is True

    async def test_a_community_outreach_manager_is_told_too(
        self, db_session, org, send_email
    ):
        organizer = await _member(db_session, org, "events.manage")
        manager = await _member(
            db_session, org, "events.manage", slug=OUTREACH_MANAGER_SLUG
        )
        event = await _event(
            db_session, org, organizer_id=organizer, roles=[_role("educator", 1)]
        )

        await _run(db_session, org)

        assert {str(b.recipient_id) for b in await _bells(db_session, event)} == {
            organizer,
            manager,
        }
        assert send_email.await_count == 2

    async def test_a_member_who_opted_out_still_gets_the_bell(
        self, db_session, org, send_email
    ):
        organizer = await _member(db_session, org, "events.manage", preferences=OFF)
        event = await _event(
            db_session, org, organizer_id=organizer, roles=[_role("educator", 1)]
        )

        counts = await _run(db_session, org)

        send_email.assert_not_awaited()
        assert (counts.emails, counts.notifications) == (0, 1)
        assert len(await _bells(db_session, event)) == 1

    async def test_a_department_that_switched_the_template_off_sends_no_email(
        self, db_session, org, send_email
    ):
        organizer = await _member(db_session, org, "events.manage")
        event = await _event(
            db_session, org, organizer_id=organizer, roles=[_role("educator", 1)]
        )
        db_session.add(
            EmailTemplate(
                organization_id=org.id,
                template_type=EmailTemplateType.OUTREACH_UNFILLED_ROLES,
                name="Outreach Roles Still Open",
                subject="x",
                html_body="x",
                is_active=False,
            )
        )
        await db_session.flush()

        await _run(db_session, org)

        send_email.assert_not_awaited()
        assert len(await _bells(db_session, event)) == 1


class TestOnlyEssentialRolesCount:
    async def test_an_open_optional_role_alone_sends_nothing(
        self, db_session, org, send_email
    ):
        organizer = await _member(db_session, org, "events.manage")
        event = await _event(
            db_session,
            org,
            organizer_id=organizer,
            roles=[_role("educator", 1), _role("greeter", 1, essential=False)],
        )
        volunteer = await _member(db_session, org)
        await _seat(db_session, org, event, volunteer, "educator")

        counts = await _run(db_session, org)

        assert counts.notifications == 0
        send_email.assert_not_awaited()
        # Not marked: a volunteer withdrawing tomorrow should still be caught.
        assert REMINDER_MARKER not in (event.custom_fields or {})

    async def test_a_full_sheet_sends_nothing(self, db_session, org, send_email):
        organizer = await _member(db_session, org, "events.manage")
        event = await _event(
            db_session, org, organizer_id=organizer, roles=[_role("educator", 1)]
        )
        volunteer = await _member(db_session, org)
        await _seat(db_session, org, event, volunteer, "educator")

        await _run(db_session, org)

        send_email.assert_not_awaited()

    async def test_an_event_with_no_sheet_sends_nothing(
        self, db_session, org, send_email
    ):
        organizer = await _member(db_session, org, "events.manage")
        await _event(db_session, org, organizer_id=organizer)

        await _run(db_session, org)

        send_email.assert_not_awaited()

    def test_only_essential_roles_with_seats_left_are_named(self):
        staffing = {
            "roles": [
                {"label": "A", "filled": 0, "remaining": 2, "required": 2},
                {"label": "B", "filled": 1, "remaining": 0, "required": 1},
                {"label": "C", "filled": 0, "remaining": 1, "required": 0},
                # Three wanted, two required: one short, then not short.
                {"label": "D", "filled": 1, "remaining": 2, "required": 2},
                {"label": "E", "filled": 2, "remaining": 1, "required": 2},
            ]
        }
        assert describe_roles(open_essential_roles(staffing)) == "2 x A, 1 x D"


class TestTheWindow:
    async def test_an_event_further_out_than_the_window_waits(
        self, db_session, org, send_email
    ):
        organizer = await _member(db_session, org, "events.manage")
        event = await _event(
            db_session,
            org,
            start=LATER,
            organizer_id=organizer,
            roles=[_role("educator", 1)],
        )

        await _run(db_session, org)

        send_email.assert_not_awaited()
        assert REMINDER_MARKER not in (event.custom_fields or {})

    async def test_a_longer_window_reaches_it(self, db_session, org, send_email):
        organizer = await _member(db_session, org, "events.manage")
        await _event(
            db_session,
            org,
            start=LATER,
            organizer_id=organizer,
            roles=[_role("educator", 1)],
        )
        _configure(org, unfilled_roles_days_before=7)

        await _run(db_session, org)

        assert send_email.await_count == 1

    async def test_an_event_that_has_started_is_left_alone(
        self, db_session, org, send_email
    ):
        organizer = await _member(db_session, org, "events.manage")
        event = await _event(
            db_session, org, organizer_id=organizer, roles=[_role("educator", 1)]
        )
        event.start_datetime = datetime.now(timezone.utc) - timedelta(minutes=5)
        await db_session.flush()

        await _run(db_session, org)

        send_email.assert_not_awaited()

    async def test_a_draft_is_left_alone(self, db_session, org, send_email):
        organizer = await _member(db_session, org, "events.manage")
        await _event(
            db_session,
            org,
            organizer_id=organizer,
            is_draft=True,
            roles=[_role("educator", 1)],
        )

        await _run(db_session, org)

        send_email.assert_not_awaited()

    async def test_a_cancelled_event_is_left_alone(self, db_session, org, send_email):
        organizer = await _member(db_session, org, "events.manage")
        event = await _event(
            db_session, org, organizer_id=organizer, roles=[_role("educator", 1)]
        )
        event.is_cancelled = True
        await db_session.flush()

        await _run(db_session, org)

        send_email.assert_not_awaited()

    async def test_another_departments_event_is_left_alone(
        self, db_session, org, send_email
    ):
        other = await _org(db_session, "Other")
        organizer = await _member(db_session, other, "events.manage")
        event = await _event(
            db_session, other, organizer_id=organizer, roles=[_role("educator", 1)]
        )

        await _run(db_session, org)

        send_email.assert_not_awaited()
        assert REMINDER_MARKER not in (event.custom_fields or {})

    async def test_switched_off_sends_nothing(self, db_session, org, send_email):
        organizer = await _member(db_session, org, "events.manage")
        event = await _event(
            db_session, org, organizer_id=organizer, roles=[_role("educator", 1)]
        )
        _configure(org, unfilled_roles_enabled=False)

        counts = await _run(db_session, org)

        assert counts.notifications == 0
        send_email.assert_not_awaited()
        assert REMINDER_MARKER not in (event.custom_fields or {})


class TestOncePerDate:
    async def test_a_second_run_sends_nothing(self, db_session, org, send_email):
        organizer = await _member(db_session, org, "events.manage")
        event = await _event(
            db_session, org, organizer_id=organizer, roles=[_role("educator", 1)]
        )

        await _run(db_session, org)
        again = await _run(db_session, org)

        assert (again.events, again.emails, again.notifications) == (0, 0, 0)
        assert send_email.await_count == 1
        assert len(await _bells(db_session, event)) == 1

    async def test_moving_the_start_lets_the_new_date_be_reminded_about(
        self, db_session
    ):
        event = Event(
            start_datetime=SOON,
            custom_fields={REMINDER_MARKER: True, "keep_me": "yes"},
        )
        old_start = event.start_datetime
        event.start_datetime = SOON + timedelta(days=1)

        EventService._forget_sent_reminders_if_moved(event, old_start)

        assert event.custom_fields == {"keep_me": "yes"}

    async def test_an_unmoved_start_keeps_the_marker(self, db_session):
        event = Event(start_datetime=SOON, custom_fields={REMINDER_MARKER: True})

        EventService._forget_sent_reminders_if_moved(event, SOON)

        assert event.custom_fields == {REMINDER_MARKER: True}

    async def test_postponing_lets_the_new_date_be_reminded_about(
        self, db_session, org
    ):
        organizer = await _member(db_session, org, "events.manage")
        event = Event(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            title="Block party",
            event_type=EventType.PUBLIC_EDUCATION,
            start_datetime=SOON,
            end_datetime=SOON + timedelta(hours=2),
            organizer_id=organizer,
            custom_fields={REMINDER_MARKER: True, "keep_me": "yes"},
        )
        db_session.add(event)
        await db_session.commit()

        with patch.object(EventService, "_notify_postponement", AsyncMock()):
            moved = await EventService(db_session).postpone_event(
                event.id,
                org.id,
                SOON + timedelta(days=7),
                SOON + timedelta(days=7, hours=2),
                "Rain",
                postponed_by=organizer,
            )

        assert moved.custom_fields == {"keep_me": "yes"}

    def test_copying_an_event_does_not_carry_the_marker(self):
        from app.models.event import EVENT_LIFECYCLE_CUSTOM_FIELD_KEYS

        assert REMINDER_MARKER in EVENT_LIFECYCLE_CUSTOM_FIELD_KEYS
