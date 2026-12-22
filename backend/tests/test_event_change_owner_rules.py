"""What changing an event does, as the owner decided it (2026-12-16).

* EV2-94: a series edit sends each member one notice, not one per date.
* EV2-98: corrected attendance off the event's day, or longer than the event,
  is confirmed before it saves.
* EV2-99: an RSVP deadline moves with its event's start, and a deadline that is
  not before the start is refused.
"""

import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select

from app.api.attendance_lock import correction_confirm_http_error
from app.models.event import Event, EventRSVP, RSVPStatus
from app.models.notification import NotificationLog
from app.schemas.event import EventCreate, EventUpdate, RSVPOverride
from app.services.attendance_correction import (
    CORRECTION_CONFIRM_PREFIX,
    CorrectionNeedsConfirmation,
    correction_warning,
)
from app.services.event_service import EventService
from tests.waiver_request_support import make_member

pytestmark = [pytest.mark.integration]


def _next_week() -> datetime:
    day = datetime.now(timezone.utc) + timedelta(days=7)
    return day.replace(hour=18, minute=0, second=0, microsecond=0)


async def _create(db, org, admin, start, **fields):
    values = dict(
        title="Officers' meeting",
        event_type="business_meeting",
        start_datetime=start,
        end_datetime=start + timedelta(hours=2),
    )
    values.update(fields)
    return await EventService(db).create_event(
        EventCreate(**values), organization_id=org, created_by=admin
    )


def _series_values(weeks=3, **fields):
    start = _next_week()
    values = {
        "title": "Weekly Drill",
        "event_type": "business_meeting",
        "start_datetime": start,
        "end_datetime": start + timedelta(hours=2),
        "requires_rsvp": True,
        "rsvp_deadline": start - timedelta(days=1),
        "recurrence_pattern": "weekly",
        "recurrence_end_date": start + timedelta(weeks=weeks - 1, hours=1),
    }
    values.update(fields)
    return values


async def _series(db, org, admin, *, weeks=3, **fields):
    events, error = await EventService(db).create_recurring_event(
        _series_values(weeks, **fields), org, admin
    )
    assert error is None
    await db.commit()
    return sorted(events, key=lambda e: e.start_datetime)


async def _answer(db, org, event, user, status=RSVPStatus.GOING):
    db.add(
        EventRSVP(
            id=str(uuid.uuid4()),
            organization_id=org,
            event_id=event.id,
            user_id=user,
            status=status,
        )
    )
    await db.commit()


def _utc(value):
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


class TestTheDeadlineFollowsTheStart:
    async def test_moving_only_the_start_moves_the_deadline(
        self, db_session, setup_org_and_admin
    ):
        org, admin = setup_org_and_admin
        start = _next_week()
        event = await _create(
            db_session,
            org,
            admin,
            start,
            requires_rsvp=True,
            rsvp_deadline=start - timedelta(days=2),
        )

        moved = start + timedelta(days=14)
        event = await EventService(db_session).update_event(
            event.id,
            org,
            EventUpdate(start_datetime=moved, end_datetime=moved + timedelta(hours=2)),
            admin,
        )

        assert _utc(event.rsvp_deadline) == moved - timedelta(days=2)

    async def test_a_series_moved_without_its_deadline_keeps_each_lead(
        self, db_session, setup_org_and_admin
    ):
        org, admin = setup_org_and_admin
        events = await _series(db_session, org, admin)
        start = _utc(events[0].start_datetime)

        await EventService(db_session).update_future_events(
            events[0].id,
            org,
            EventUpdate(
                start_datetime=start + timedelta(days=1),
                end_datetime=start + timedelta(days=1, hours=2),
            ),
            admin,
        )

        rows = (
            await db_session.execute(
                select(Event.start_datetime, Event.rsvp_deadline).where(
                    Event.organization_id == org
                )
            )
        ).all()
        assert len(rows) == 3
        assert {row[0] - row[1] for row in rows} == {timedelta(days=1)}

    async def test_a_deadline_at_or_after_the_start_is_refused(
        self, db_session, setup_org_and_admin
    ):
        org, admin = setup_org_and_admin
        start = _next_week()
        event = await _create(db_session, org, admin, start)
        service = EventService(db_session)
        late = EventUpdate(requires_rsvp=True, rsvp_deadline=start)

        with pytest.raises(ValueError, match="deadline must be before"):
            await service.update_event(event.id, org, late, admin)
        await db_session.rollback()
        # Returned rather than raised, so the form gets the reason in a 400.
        created, error = await service.create_recurring_event(
            _series_values(rsvp_deadline=start + timedelta(hours=1)), org, admin
        )
        assert created == []
        assert "deadline must be before" in error
        await db_session.rollback()
        events = await _series(db_session, org, admin)
        with pytest.raises(ValueError, match="deadline must be before"):
            await service.update_future_events(events[0].id, org, late, admin)

    async def test_a_late_deadline_already_stored_does_not_refuse_a_title_fix(
        self, db_session, setup_org_and_admin
    ):
        org, admin = setup_org_and_admin
        start = _next_week()
        event = await _create(db_session, org, admin, start)
        event.rsvp_deadline = start + timedelta(hours=1)
        await db_session.commit()

        event = await EventService(db_session).update_event(
            event.id,
            org,
            EventUpdate(title="Renamed", rsvp_deadline=event.rsvp_deadline),
            admin,
        )

        assert event.title == "Renamed"


class TestOneNoticeForASeries:
    @pytest.fixture
    async def series(self, db_session, setup_org_and_admin):
        org, admin = setup_org_and_admin
        sam = await make_member(db_session, org, "Sam")
        jo = await make_member(db_session, org, "Jo")
        pat = await make_member(db_session, org, "Pat")
        events = await _series(db_session, org, admin)
        for event in events:
            await _answer(db_session, org, event, sam)
            await _answer(db_session, org, event, pat, RSVPStatus.NOT_GOING)
        await _answer(db_session, org, events[1], jo, RSVPStatus.MAYBE)
        return SimpleNamespace(
            org=org, admin=admin, sam=sam, jo=jo, pat=pat, events=events
        )

    async def _edit(self, db, series, update):
        service = EventService(db)
        await service.update_future_events(
            series.events[0].id, series.org, update, series.admin
        )
        with patch(
            "app.services.email_service.EmailService.send_email",
            AsyncMock(return_value=(1, 0)),
        ) as send:
            told = await service.tell_of_series_change(series.org)
        bells = (
            await db.execute(
                select(NotificationLog.recipient_id, NotificationLog.message).where(
                    NotificationLog.organization_id == series.org,
                    NotificationLog.category == "event_update",
                )
            )
        ).all()
        return told, bells, send

    async def test_each_member_gets_one_bell_and_one_email(self, db_session, series):
        start = _utc(series.events[0].start_datetime)
        told, bells, send = await self._edit(
            db_session,
            series,
            EventUpdate(
                start_datetime=start + timedelta(hours=1),
                end_datetime=start + timedelta(hours=3),
            ),
        )

        assert told == 2
        messages = {str(recipient): message for recipient, message in bells}
        assert len(bells) == 2
        assert set(messages) == {series.sam, series.jo}
        assert "(start time, end time) on 3 dates" in messages[series.sam]
        assert "dates" not in messages[series.jo]
        assert send.await_count == 2
        assert sorted(len(c.kwargs["to_emails"]) for c in send.await_args_list) == [
            1,
            1,
        ]
        texts = [c.kwargs["text_body"] for c in send.await_args_list]
        assert sorted(text.count("When:") for text in texts) == [1, 3]

    async def test_a_description_edit_tells_nobody(self, db_session, series):
        told, bells, send = await self._edit(
            db_session, series, EventUpdate(description="Bring gloves")
        )

        assert (told, list(bells)) == (0, [])
        send.assert_not_awaited()

    async def test_a_draft_date_is_left_out(self, db_session, series):
        series.events[2].is_draft = True
        await db_session.commit()

        _, bells, _ = await self._edit(db_session, series, EventUpdate(title="Drill"))

        messages = {str(recipient): message for recipient, message in bells}
        assert "(title) on 2 dates" in messages[series.sam]

    async def test_a_date_recorded_as_over_is_left_out(self, db_session, series):
        """Ended early, so its scheduled end is still ahead."""
        series.events[0].actual_end_time = datetime.now(timezone.utc) - timedelta(
            hours=1
        )
        await db_session.commit()

        _, bells, _ = await self._edit(db_session, series, EventUpdate(title="Drill"))

        messages = {str(recipient): message for recipient, message in bells}
        assert "(title) on 2 dates" in messages[series.sam]

    async def test_a_failed_bell_does_not_stop_the_email(self, db_session, series):
        with patch(
            "app.services.event_service.NotificationsService.log_notification",
            AsyncMock(side_effect=RuntimeError("bell down")),
        ):
            _, bells, send = await self._edit(
                db_session, series, EventUpdate(title="Drill")
            )

        assert list(bells) == []
        assert send.await_count == 2


class TestACorrectionOffTheEvent:
    @pytest.fixture
    async def meeting(self, db_session, setup_org_and_admin):
        org, admin = setup_org_and_admin
        sam = await make_member(db_session, org, "Sam")
        # Midday two days ago in UTC, the department's zone here, so no offset
        # a test uses crosses midnight by accident.
        start = (datetime.now(timezone.utc) - timedelta(days=2)).replace(
            hour=12, minute=0, second=0, microsecond=0
        )
        event = await _create(db_session, org, admin, start)
        await _answer(db_session, org, event, sam)
        return SimpleNamespace(
            org=org, admin=admin, sam=sam, start=start, event_id=event.id
        )

    async def _correct(self, db, meeting, **fields):
        return await EventService(db).override_rsvp_attendance(
            meeting.event_id,
            meeting.sam,
            meeting.org,
            meeting.admin,
            RSVPOverride(**fields),
        )

    async def test_a_date_typed_one_day_early_asks_first(self, db_session, meeting):
        times = dict(
            override_check_in_at=meeting.start - timedelta(days=1),
            override_check_out_at=meeting.start + timedelta(hours=2),
        )

        rsvp, error = await self._correct(db_session, meeting, **times)

        assert rsvp is None
        assert error.startswith(CORRECTION_CONFIRM_PREFIX)
        assert "not on the day of the event" in error
        refusal = correction_confirm_http_error(error)
        assert refusal.status_code == 409
        assert refusal.detail["warning_type"] == "correction_outside_event"
        assert not refusal.detail["message"].startswith(CORRECTION_CONFIRM_PREFIX)

        rsvp, error = await self._correct(
            db_session, meeting, **times, confirm_outside_event=True
        )
        assert error is None
        assert rsvp.override_duration_minutes == 26 * 60

    async def test_longer_than_the_event_asks_first(self, db_session, meeting):
        _, error = await self._correct(
            db_session,
            meeting,
            override_check_in_at=meeting.start - timedelta(hours=1),
            override_check_out_at=meeting.start + timedelta(hours=2, minutes=30),
        )
        assert "3 hours 30 minutes for an event that ran 2 hours" in error

        _, error = await self._correct(
            db_session, meeting, override_duration_minutes=121
        )
        assert "2 hours 1 minute for an event that ran 2 hours" in error

    async def test_the_corrected_time_is_measured_with_the_other_tap(
        self, db_session, meeting
    ):
        """Only the check-out is sent; the member's own check-in completes it."""
        rsvp = (
            await db_session.execute(
                select(EventRSVP).where(EventRSVP.event_id == meeting.event_id)
            )
        ).scalar_one()
        rsvp.checked_in = True
        rsvp.checked_in_at = meeting.start
        await db_session.commit()

        _, error = await self._correct(
            db_session,
            meeting,
            override_check_out_at=meeting.start + timedelta(hours=5),
        )

        assert "5 hours" in error

    async def test_with_no_check_out_it_is_measured_to_the_events_end(
        self, db_session, meeting
    ):
        times = dict(override_check_in_at=meeting.start - timedelta(hours=3))
        _, error = await self._correct(db_session, meeting, **times)
        assert "5 hours for an event that ran 2 hours" in error

        rsvp, error = await self._correct(
            db_session,
            meeting,
            override_check_in_at=meeting.start + timedelta(minutes=30),
        )
        assert error is None

    async def test_times_within_the_event_save_at_once(self, db_session, meeting):
        rsvp, error = await self._correct(
            db_session,
            meeting,
            override_check_in_at=meeting.start,
            override_check_out_at=meeting.start + timedelta(hours=2),
        )
        assert error is None
        assert rsvp.override_duration_minutes == 120

    async def test_a_drill_that_ran_late_is_measured_by_its_actual_end(
        self, db_session, meeting
    ):
        event = await db_session.get(Event, meeting.event_id)
        event.actual_end_time = meeting.start + timedelta(hours=4)

        warning = await correction_warning(
            db_session,
            meeting.org,
            event,
            SimpleNamespace(is_volunteer=False),
            meeting.start,
            meeting.start + timedelta(hours=4),
        )

        assert warning is None

    def test_a_raised_refusal_maps_to_the_same_answer(self):
        refusal = correction_confirm_http_error(CorrectionNeedsConfirmation("Odd."))
        assert refusal.detail == {
            "warning_type": "correction_outside_event",
            "message": "Odd.",
        }
        assert correction_confirm_http_error(ValueError("Odd.")) is None
