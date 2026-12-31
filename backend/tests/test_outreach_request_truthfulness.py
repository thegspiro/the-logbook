"""Outreach requests: what a message says happened is what happened.

From the 2026-12-23 line-by-line review. A volunteer call said it was sent when
no email left the server and pointed members at a signup sheet that had been
stood down; the coordinator was told a cancelled request was newly assigned to
them, and was told nothing when the requester withdrew; a postponement named
the UTC day; and three reads that decide a write did not lock the row.
"""

import asyncio
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import delete, select

from app.api.v1.endpoints import event_requests as api
from app.core.database import database_manager
from app.models.event import Event
from app.models.event_request import (
    EventRequest,
    EventRequestActivity,
    EventRequestEmailTemplate,
    EventRequestStatus,
    generate_status_token,
)
from app.models.location import Location
from app.models.training import Shift, ShiftStatus
from app.models.user import Organization, User, UserStatus
from app.schemas.event_request import (
    EventRequestPostpone,
    EventRequestPublicCancel,
    EventRequestSchedule,
    EventRequestStaffCreate,
    EventRequestStatusUpdate,
    SendTemplateEmail,
    TaskCompletionUpdate,
)
from app.services.event_request_service import (
    send_request_notification,
    send_volunteer_call,
)
from app.services.event_staffing_service import send_event_volunteer_call

EMAIL = "app.services.email_service.EmailService"


def _mailer(sent=1, failed=0):
    mailer = MagicMock()
    mailer.send_email = AsyncMock(return_value=(sent, failed))
    mailer._render_unless_switched_off = AsyncMock(return_value=("s", "h", "t"))
    return mailer


def _http():
    return SimpleNamespace(
        headers={},
        client=SimpleNamespace(host="203.0.113.9"),
        state=SimpleNamespace(),
    )


async def _dept(db, **events):
    org = Organization(
        name="Oak FD",
        slug=f"oak-{uuid.uuid4().hex[:10]}",
        timezone="America/New_York",
        settings={"events": events} if events else {},
    )
    db.add(org)
    await db.flush()
    officer = User(
        organization_id=org.id,
        username=f"o-{org.id[:8]}",
        email=f"o-{org.id[:8]}@example.test",
        first_name="Kim",
        last_name="Coordinator",
        status=UserStatus.ACTIVE,
    )
    db.add(officer)
    await db.flush()
    return org, officer


async def _request(db, org, **kwargs):
    token = generate_status_token()
    req = EventRequest(
        **{
            "organization_id": org.id,
            "contact_name": "Pat Requester",
            "contact_email": "pat@example.test",
            "description": "Station tour",
            "outreach_type": "station_tour",
            "status": EventRequestStatus.IN_PROGRESS,
            "status_token": token,
            **kwargs,
        }
    )
    db.add(req)
    await db.flush()
    return req, token


async def _shift(db, org, status):
    start = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(days=9)
    shift = Shift(
        organization_id=org.id,
        shift_date=start.date(),
        start_time=start,
        end_time=start + timedelta(hours=2),
        positions=[{"position": "volunteer", "required": True}],
        status=status,
    )
    db.add(shift)
    await db.flush()
    return shift


@pytest.mark.integration
class TestVolunteerCall:
    async def _call(self, db, org, officer, req, mailer):
        with patch(EMAIL, return_value=mailer):
            return await send_volunteer_call(db, req, org, actor=officer)

    async def _scheduled(self, db, org, **kwargs):
        return (
            await _request(
                db,
                org,
                **{
                    "status": EventRequestStatus.SCHEDULED,
                    "event_date": datetime.now(timezone.utc) + timedelta(days=9),
                    "staffing_roles": [{"role": "educator", "count": 2}],
                    **kwargs,
                },
            )
        )[0]

    async def test_one_member_is_one_member(self, db_session):
        org, officer = await _dept(db_session)
        req = await self._scheduled(db_session, org)
        result = await self._call(db_session, org, officer, req, _mailer())
        assert result["message"] == "Volunteer call emailed to 1 member."

    async def test_a_call_nobody_received_is_not_recorded_as_sent(self, db_session):
        org, officer = await _dept(db_session)
        req = await self._scheduled(db_session, org)
        with pytest.raises(ValueError, match="could not be sent"):
            await self._call(db_session, org, officer, req, _mailer(0, 1))
        assert req.volunteer_call_sent_at is None

    async def test_a_sheet_stood_down_is_not_a_place_to_sign_up(self, db_session):
        org, officer = await _dept(db_session)
        shift = await _shift(db_session, org, ShiftStatus.CANCELLED)
        req = await self._scheduled(db_session, org, staffing_shift_id=shift.id)
        mailer = _mailer()
        await self._call(db_session, org, officer, req, mailer)
        text = mailer.send_email.await_args.kwargs["text_body"]
        assert "tab=open-shifts" not in text
        assert "2 x Educator" in text

    async def test_an_event_that_has_happened_needs_nobody(self, db_session):
        org, officer = await _dept(db_session)
        req = await self._scheduled(
            db_session, org, event_date=datetime.now(timezone.utc) - timedelta(days=1)
        )
        mailer = _mailer()
        with pytest.raises(ValueError, match="already happened"):
            await self._call(db_session, org, officer, req, mailer)
        mailer.send_email.assert_not_awaited()

    async def test_an_events_own_sheet_must_be_standing(self, db_session):
        org, _ = await _dept(db_session)
        shift = await _shift(db_session, org, ShiftStatus.CANCELLED)
        start = datetime.now(timezone.utc) + timedelta(days=9)
        event = SimpleNamespace(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            title="Open house",
            event_type="public_education",
            is_cancelled=False,
            is_draft=False,
            staffing_shift_id=shift.id,
            staffing_roles=[{"role": "educator", "count": 2}],
            start_datetime=start,
            end_datetime=start + timedelta(hours=2),
            location=None,
            location_details=None,
            volunteer_setup_minutes=None,
        )
        mailer = _mailer()
        with patch(EMAIL, return_value=mailer):
            with pytest.raises(ValueError, match="Open volunteer signups"):
                await send_event_volunteer_call(db_session, event, org)
        mailer.send_email.assert_not_awaited()


@pytest.mark.integration
class TestNotices:
    async def _notify(self, db, req, trigger, org, mailer, **kwargs):
        with patch(EMAIL, return_value=mailer):
            return await send_request_notification(db, req, trigger, org, **kwargs)

    async def test_a_refused_email_is_not_delivered(self, db_session):
        """The reminder task ledgers a delivered reminder and never retries it."""
        org, _ = await _dept(db_session)
        req, _ = await _request(db_session, org)
        assert not await self._notify(
            db_session, req, "days_before_event", org, _mailer(0, 1)
        )
        assert await self._notify(
            db_session, req, "days_before_event", org, _mailer(1, 0)
        )

    async def test_an_assignment_names_the_departments_own_type(self, db_session):
        org, officer = await _dept(
            db_session,
            outreach_event_types=[
                {"value": "station_tour", "label": "Firehouse Visit"}
            ],
        )
        req, _ = await _request(db_session, org, assigned_to=officer.id)
        mailer = _mailer()
        await self._notify(db_session, req, "on_assigned", org, mailer)
        sent = mailer.send_email.await_args.kwargs
        assert sent["subject"] == "New Event Request Assigned — Firehouse Visit"
        assert "Firehouse Visit" in sent["html_body"]
        assert f"/events/admin/requests/{req.id}" in sent["html_body"]

    async def test_a_later_change_is_not_called_a_new_assignment(self, db_session):
        org, officer = await _dept(
            db_session,
            request_pipeline={
                "email_triggers": {
                    "on_cancelled": {
                        "enabled": True,
                        "notify_assignee": True,
                        "notify_requester": False,
                    }
                }
            },
        )
        req, _ = await _request(
            db_session,
            org,
            assigned_to=officer.id,
            status=EventRequestStatus.CANCELLED,
        )
        mailer = _mailer()
        await self._notify(db_session, req, "on_cancelled", org, mailer)
        sent = mailer.send_email.await_args.kwargs
        assert sent["subject"] == "Event Request Cancelled — Station Tour"
        assert "now cancelled" in sent["html_body"]
        assert "assigned to you" not in sent["html_body"]

    async def test_the_coordinator_hears_that_the_requester_withdrew(self, db_session):
        org, officer = await _dept(db_session)
        _, token = await _request(db_session, org, assigned_to=officer.id)
        mailer = _mailer()
        with patch(EMAIL, return_value=mailer):
            await api.public_cancel_request(
                token, EventRequestPublicCancel(), _http(), db_session
            )
        told = [c.kwargs["to_emails"] for c in mailer.send_email.await_args_list]
        assert [officer.email] in told

    async def test_a_template_that_did_not_go_is_not_logged_as_sent(self, db_session):
        org, officer = await _dept(db_session)
        req, _ = await _request(db_session, org)
        template = EventRequestEmailTemplate(
            organization_id=org.id, name="Directions", subject="S", body_html="<p>B</p>"
        )
        db_session.add(template)
        await db_session.flush()
        with patch(EMAIL, return_value=_mailer(0, 1)):
            with pytest.raises(HTTPException) as refused:
                await api.send_template_email(
                    req.id,
                    SendTemplateEmail(template_id=template.id),
                    db_session,
                    officer,
                )
        assert refused.value.status_code == 400
        assert "could not be sent" in refused.value.detail
        logged = await db_session.scalars(
            select(EventRequestActivity.action).where(
                EventRequestActivity.request_id == req.id
            )
        )
        assert "email_sent" not in logged.all()

    async def test_a_postponement_names_the_departments_day(self, db_session):
        """7 PM on January 15 in New York is January 16 in UTC."""
        org, officer = await _dept(db_session)
        req, _ = await _request(db_session, org)
        with patch(EMAIL, return_value=_mailer()):
            reply = await api.postpone_request(
                req.id,
                EventRequestPostpone(
                    new_event_date=datetime(2099, 1, 16, 0, 0, tzinfo=timezone.utc)
                ),
                db_session,
                officer,
            )
        assert "January 15, 2099 at 07:00 PM" in reply["message"]


@pytest.mark.integration
class TestStatusPage:
    async def _read(self, db, token):
        return await api.check_request_status(token, _http(), db)

    async def test_it_names_the_departments_own_type(self, db_session):
        org, _ = await _dept(
            db_session,
            outreach_event_types=[{"value": "smoke_house", "label": "Smoke House"}],
        )
        _, token = await _request(db_session, org, outreach_type="smoke_house")
        page = await self._read(db_session, token)
        assert page.outreach_type_label == "Smoke House"

    async def test_updates_are_promised_only_when_they_are_sent(self, db_session):
        org, _ = await _dept(db_session)
        _, with_email = await _request(db_session, org)
        _, without = await _request(db_session, org, contact_email=None)
        assert (await self._read(db_session, with_email)).email_updates is True
        assert (await self._read(db_session, without)).email_updates is False

        off = {
            f"on_{s.value}": {"enabled": s == EventRequestStatus.SUBMITTED}
            for s in EventRequestStatus
        }
        quiet, _ = await _dept(db_session, request_pipeline={"email_triggers": off})
        _, token = await _request(db_session, quiet)
        assert (await self._read(db_session, token)).email_updates is False


@pytest.mark.integration
class TestStatusChanges:
    async def test_a_status_reads_as_words(self, db_session):
        org, officer = await _dept(db_session)
        req, _ = await _request(db_session, org, status=EventRequestStatus.SUBMITTED)
        with patch(EMAIL, return_value=_mailer()):
            reply = await api.update_event_request_status(
                req.id,
                EventRequestStatusUpdate(status="in_progress"),
                db_session,
                officer,
            )
            assert reply["message"] == "Request status updated to in progress"
            with pytest.raises(HTTPException) as refused:
                await api.update_event_request_status(
                    req.id,
                    EventRequestStatusUpdate(status="in_progress"),
                    db_session,
                    officer,
                )
        assert refused.value.detail == (
            "This request is in progress and cannot be changed to in progress"
        )

    async def test_a_former_member_cannot_be_made_coordinator(self, db_session):
        org, officer = await _dept(db_session)
        gone = User(
            organization_id=org.id,
            username=f"g-{org.id[:8]}",
            email=f"g-{org.id[:8]}@example.test",
            first_name="Gone",
            last_name="Member",
            status=UserStatus.DROPPED_VOLUNTARY,
        )
        db_session.add(gone)
        await db_session.flush()
        req, _ = await _request(db_session, org, status=EventRequestStatus.SUBMITTED)
        with pytest.raises(HTTPException) as refused:
            await api.update_event_request_status(
                req.id,
                EventRequestStatusUpdate(status="in_progress", assigned_to=gone.id),
                db_session,
                officer,
            )
        assert "Only current members" in refused.value.detail

    async def test_the_history_keeps_why_a_request_was_declined(self, db_session):
        org, officer = await _dept(db_session)
        req, _ = await _request(db_session, org)
        with patch(EMAIL, return_value=_mailer()):
            await api.update_event_request_status(
                req.id,
                EventRequestStatusUpdate(status="declined", decline_reason="No crew"),
                db_session,
                officer,
            )
        note = await db_session.scalar(
            select(EventRequestActivity.notes).where(
                EventRequestActivity.request_id == req.id
            )
        )
        assert note == "No crew"


@pytest.mark.integration
class TestReschedulingKeepsTheRoom:
    """A postponement to a date TBD stands the calendar entry down; the request
    kept saying "@ Bay 2" while its new entry had no room and booked nothing."""

    @pytest.mark.parametrize(
        ("sent", "kept"), [({}, True), ({"location_id": None}, False)]
    )
    async def test_the_request_and_its_new_event_agree(self, db_session, sent, kept):
        org, officer = await _dept(db_session)
        room = Location(organization_id=org.id, name="Bay 2")
        db_session.add(room)
        await db_session.flush()
        req, _ = await _request(
            db_session,
            org,
            status=EventRequestStatus.POSTPONED,
            event_location_id=room.id,
        )
        with patch(EMAIL, return_value=_mailer()):
            await api.schedule_request(
                req.id,
                EventRequestSchedule(
                    event_date=datetime(2099, 1, 16, 15, tzinfo=timezone.utc), **sent
                ),
                db_session,
                officer,
            )
        event = await db_session.scalar(select(Event).where(Event.id == req.event_id))
        expected = room.id if kept else None
        assert (req.event_location_id, event.location_id) == (expected, expected)


@pytest.mark.unit
@pytest.mark.parametrize("field", ["contact_name", "description"])
def test_spaces_are_not_an_answer(field):
    values = {
        "source": "phone",
        "contact_name": "Pat",
        "contact_phone": "555-0100",
        "outreach_type": "other",
        "description": "Tour",
        field: "   ",
    }
    with pytest.raises(ValidationError):
        EventRequestStaffCreate(**values)


@pytest.fixture
async def committed(_initialize_database):
    """A committed request and two independent sessions, cleaned up after."""
    factory = database_manager.session_factory
    first, second = factory(), factory()
    org, officer = await _dept(first)
    req, token = await _request(first, org)
    await first.commit()
    ids = SimpleNamespace(org=org.id, officer=officer.id, request=req.id, token=token)
    try:
        yield first, second, ids
    finally:
        for session in (first, second):
            await session.rollback()
            await session.close()
        async with factory() as cleanup:
            await cleanup.execute(
                delete(EventRequest).where(EventRequest.id == ids.request)
            )
            await cleanup.execute(delete(User).where(User.id == ids.officer))
            await cleanup.execute(
                delete(Organization).where(Organization.id == ids.org)
            )
            await cleanup.commit()


@pytest.mark.integration
class TestConcurrentWrites:
    async def _blocked_until_commit(self, first, call):
        """Run ``call`` while ``first`` holds the row; commit, then finish it."""
        task = asyncio.create_task(call())
        try:
            await asyncio.sleep(0.3)
            assert not task.done(), "read the request without waiting for the lock"
            await first.commit()
            return await asyncio.wait_for(task, timeout=10)
        finally:
            if not task.done():
                task.cancel()

    async def test_two_ticks_at_once_both_stay(self, committed):
        first, second, ids = committed
        held = await first.scalar(
            select(EventRequest).where(EventRequest.id == ids.request).with_for_update()
        )
        held.task_completions = {"plan_content": {"completed": True}}
        await first.flush()

        await self._blocked_until_commit(
            first,
            lambda: api.update_task_completion(
                ids.request,
                TaskCompletionUpdate(task_id="prepare_equipment", completed=True),
                second,
                SimpleNamespace(id=ids.officer, organization_id=ids.org),
            ),
        )
        await first.refresh(held)
        assert set(held.task_completions) == {"plan_content", "prepare_equipment"}

    async def test_a_withdrawal_waits_for_the_scheduling_it_races(self, committed):
        first, second, ids = committed
        held = await first.scalar(
            select(EventRequest).where(EventRequest.id == ids.request).with_for_update()
        )
        held.status = EventRequestStatus.SCHEDULED
        await first.flush()

        with patch(EMAIL, return_value=_mailer()):
            await self._blocked_until_commit(
                first,
                lambda: api.public_cancel_request(
                    ids.token, EventRequestPublicCancel(), _http(), second
                ),
            )
        logged = await first.scalar(
            select(EventRequestActivity.old_status).where(
                EventRequestActivity.request_id == ids.request,
                EventRequestActivity.action == "cancelled_by_requester",
            )
        )
        assert logged == "scheduled"
