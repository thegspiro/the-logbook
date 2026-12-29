"""What an event's attendance credits, as the owner decided it (2026-12-16).

* EV2-7: finalizing an event again withdraws admin hours it no longer earns.
  An entry a supervisor approved goes back to Pending with a note.
* EV2-84: credit runs from the recorded actual start. Self check-outs, officer
  check-ins and the signup-sheet mirror follow it.
"""

from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from sqlalchemy import select, true, update

from app.core.event_audience import PRIVATE_MEETING_TITLE
from app.models.admin_hours import AdminHoursEntry, AdminHoursEntryStatus
from app.models.event import EventRSVP
from app.schemas.event import EventCreate, EventUpdate, RSVPOverride
from app.services.admin_hours_service import UNEARNED_NOTE, AdminHoursService
from app.services.event_service import EventService
from app.utils.volunteer_setup import credited_from
from tests.test_event_training_credit_integration import (  # noqa: F401
    _add_with_edit_times,
    _admin_mapping,
    _past_window,
    dept,
)

pytestmark = [pytest.mark.integration]


async def _meeting(db, org, officer):
    start, end = _past_window()
    event = await EventService(db).create_event(
        EventCreate(
            title="Officers' meeting",
            event_type="business_meeting",
            start_datetime=start,
            end_datetime=end,
            requires_rsvp=False,
        ),
        organization_id=org,
        created_by=officer,
    )
    return str(event.id), start, end


async def _entries(db, member):
    rows = await db.execute(
        select(
            AdminHoursEntry.status,
            AdminHoursEntry.approved_by,
            AdminHoursEntry.description,
            AdminHoursEntry.duration_minutes,
        ).where(AdminHoursEntry.user_id == member)
    )
    return rows.all()


class TestAdminHoursNoLongerEarned:
    @pytest.fixture
    async def credited(self, db_session, dept):  # noqa: F811
        """A finalized meeting that credited the member four hours."""
        org, officer, member = dept
        await _admin_mapping(db_session, org, "business_meeting")
        event_id, start, end = await _meeting(db_session, org, officer)
        await _add_with_edit_times(
            db_session, event_id, org, officer, member, start, end
        )
        await EventService(db_session).finalize_event_attendance_detailed(
            event_id, org, officer
        )
        assert len(await _entries(db_session, member)) == 1
        return SimpleNamespace(
            event_id=event_id, org=org, officer=officer, member=member
        )

    async def _approve(self, db, credited):
        await db.execute(
            update(AdminHoursEntry)
            .where(AdminHoursEntry.user_id == credited.member)
            .values(status=AdminHoursEntryStatus.APPROVED, approved_by=credited.officer)
            .execution_options(synchronize_session=False)
        )
        db.expire_all()

    async def _refinalize(self, db, credited, *, minutes=None, event_type=None):
        service = EventService(db)
        _, error = await service.reopen_event_attendance(
            credited.event_id, credited.org
        )
        assert error is None
        if minutes is not None:
            _, error = await service.override_rsvp_attendance(
                credited.event_id,
                credited.member,
                credited.org,
                credited.officer,
                RSVPOverride(override_duration_minutes=minutes),
            )
            assert error is None
        if event_type:
            await service.update_event(
                credited.event_id,
                credited.org,
                EventUpdate(event_type=event_type),
                credited.officer,
            )
        outcome = await service.finalize_event_attendance_detailed(
            credited.event_id, credited.org, credited.officer
        )
        assert outcome.error is None

    @pytest.mark.parametrize(
        "change", [{"minutes": 0}, {"event_type": "social"}, {"event_type": "training"}]
    )
    async def test_an_entry_nobody_approved_is_removed(
        self, db_session, credited, change
    ):
        await self._refinalize(db_session, credited, **change)
        assert await _entries(db_session, credited.member) == []

    async def test_the_member_cannot_withdraw_one_sent_back(self, db_session, credited):
        await self._approve(db_session, credited)
        await self._refinalize(db_session, credited, minutes=0)
        entry_id = await db_session.scalar(
            select(AdminHoursEntry.id).where(AdminHoursEntry.user_id == credited.member)
        )
        with pytest.raises(ValueError, match="officer is reviewing"):
            await AdminHoursService(db_session).withdraw_own_entry(
                entry_id, credited.org, credited.member
            )

    async def test_a_private_meetings_title_is_hidden_and_the_note_is_not(
        self, db_session, credited
    ):
        await self._approve(db_session, credited)
        await self._refinalize(db_session, credited, minutes=0)
        with patch(
            "app.services.admin_hours_service.hidden_from_viewer",
            return_value=true(),
        ):
            (entry,), _ = await AdminHoursService(db_session).list_all_entries(
                credited.org
            )
        assert entry["description"] == f"{UNEARNED_NOTE} {PRIVATE_MEETING_TITLE}"
        assert entry["source_event_name"] == PRIVATE_MEETING_TITLE

    @pytest.mark.parametrize(
        "change", [{"minutes": 0}, {"event_type": "social"}, {"event_type": "training"}]
    )
    async def test_an_approved_entry_goes_back_to_pending_with_a_note(
        self, db_session, credited, change
    ):
        await self._approve(db_session, credited)
        await self._refinalize(db_session, credited, **change)

        ((status, approved_by, description, minutes),) = await _entries(
            db_session, credited.member
        )
        assert status == AdminHoursEntryStatus.PENDING
        assert approved_by is None
        assert description == (f"{UNEARNED_NOTE} Event attendance: Officers' meeting")
        assert minutes == 240

    async def test_finalizing_again_leaves_it_for_that_review(
        self, db_session, credited
    ):
        await self._approve(db_session, credited)
        await self._refinalize(db_session, credited, minutes=0)
        await self._refinalize(db_session, credited)
        ((status, _, description, _),) = await _entries(db_session, credited.member)
        assert status == AdminHoursEntryStatus.PENDING
        assert description.count(UNEARNED_NOTE) == 1

    async def test_hours_earned_again_drop_the_note(self, db_session, credited):
        await self._approve(db_session, credited)
        await self._refinalize(db_session, credited, minutes=0)
        await self._refinalize(db_session, credited, minutes=60)
        ((_, _, description, minutes),) = await _entries(db_session, credited.member)
        assert description == "Event attendance: Officers' meeting"
        assert minutes == 60

    @pytest.mark.parametrize("withdrawn", [True, False])
    async def test_a_rejection_stands_only_for_the_hours_it_was_about(
        self, db_session, credited, withdrawn
    ):
        """Hours earned again after a rejection of withdrawn ones are asked
        about; hours the rejection was about are not asked about twice."""
        await self._approve(db_session, credited)
        if withdrawn:
            await self._refinalize(db_session, credited, minutes=0)
        await db_session.execute(
            update(AdminHoursEntry)
            .where(AdminHoursEntry.user_id == credited.member)
            .values(
                status=AdminHoursEntryStatus.REJECTED,
                approved_by=credited.officer,
                rejection_reason="Not there.",
            )
            .execution_options(synchronize_session=False)
        )
        db_session.expire_all()

        await self._refinalize(db_session, credited, minutes=60)

        ((status, by, _, minutes),) = await _entries(db_session, credited.member)
        reason = await db_session.scalar(
            select(AdminHoursEntry.rejection_reason).where(
                AdminHoursEntry.user_id == credited.member
            )
        )
        assert minutes == 60
        assert (status, by, reason) == (
            (AdminHoursEntryStatus.PENDING, None, None)
            if withdrawn
            else (AdminHoursEntryStatus.REJECTED, credited.officer, "Not there.")
        )


class TestCreditRunsFromTheActualStart:
    """A meeting scheduled for four hours, with its real start recorded."""

    async def _rsvp(self, db, event_id, org, member, **values):
        rsvp = EventRSVP(
            organization_id=org,
            event_id=event_id,
            user_id=member,
            checked_in=True,
            **values,
        )
        db.add(rsvp)
        await db.flush()
        return rsvp

    async def _start_at(self, db, event_id, org, when):
        event, error = await EventService(db).record_actual_times(
            event_id, org, when, None
        )
        assert error is None
        return event

    async def test_a_late_start_is_not_credited_before_it_began(
        self, db_session, dept  # noqa: F811
    ):
        org, officer, member = dept
        event_id, start, end = await _meeting(db_session, org, officer)
        # Tapped in at the scheduled start and out at the end: stored as 240.
        rsvp = await self._rsvp(
            db_session,
            event_id,
            org,
            member,
            checked_in_at=start,
            checked_out_at=end,
            attendance_duration_minutes=240,
        )
        event = await self._start_at(
            db_session, event_id, org, start + timedelta(minutes=30)
        )
        await db_session.refresh(rsvp)
        assert rsvp.attendance_duration_minutes == 210
        assert EventService.credited_minutes(event, rsvp, end) == 210

    async def test_an_early_start_credits_an_early_tap_from_when_it_landed(
        self, db_session, dept  # noqa: F811
    ):
        org, officer, member = dept
        event_id, start, end = await _meeting(db_session, org, officer)
        rsvp = await self._rsvp(
            db_session,
            event_id,
            org,
            member,
            checked_in_at=start - timedelta(minutes=20),
            early_check_in_minutes=20,
        )
        event = await self._start_at(
            db_session, event_id, org, start - timedelta(minutes=30)
        )
        await db_session.refresh(rsvp)
        assert EventService.credited_minutes(event, rsvp, end) == 260

    async def test_an_officers_check_in_moves_back_with_the_start(
        self, db_session, dept  # noqa: F811
    ):
        org, officer, member = dept
        event_id, start, end = await _meeting(db_session, org, officer)
        # check_in_attendee stores the start itself.
        rsvp = await self._rsvp(db_session, event_id, org, member, checked_in_at=start)
        event = await self._start_at(
            db_session, event_id, org, start - timedelta(minutes=30)
        )
        await db_session.refresh(rsvp)
        assert EventService.credited_minutes(event, rsvp, end) == 270

    async def test_an_officers_check_in_follows_a_start_corrected_twice(
        self, db_session, dept  # noqa: F811
    ):
        org, officer, member = dept
        event_id, start, end = await _meeting(db_session, org, officer)
        await self._start_at(db_session, event_id, org, start - timedelta(minutes=15))
        service = EventService(db_session)
        service._validate_check_in_window = lambda *_a: (True, None, None)
        rsvp, error = await service.check_in_attendee(event_id, member, org)
        assert error is None

        # Moved later, then earlier than the check-in.
        for minutes in (5, -30):
            event = await self._start_at(
                db_session, event_id, org, start + timedelta(minutes=minutes)
            )
        await db_session.refresh(rsvp)
        assert EventService.credited_minutes(event, rsvp, end) == 270

    async def test_real_check_ins_before_the_old_start_stay_when_they_landed(
        self, db_session, dept  # noqa: F811
    ):
        """The start was recorded late, then corrected to an earlier time."""
        org, officer, member = dept
        event_id, start, end = await _meeting(db_session, org, officer)
        await self._start_at(db_session, event_id, org, start + timedelta(minutes=30))
        # After the scheduled start, before the recorded one.
        rsvp = await self._rsvp(
            db_session,
            event_id,
            org,
            member,
            checked_in_at=start + timedelta(minutes=10),
        )
        event = await self._start_at(
            db_session, event_id, org, start - timedelta(minutes=30)
        )
        await db_session.refresh(rsvp)
        assert EventService._as_utc(rsvp.checked_in_at) == start + timedelta(minutes=10)
        assert EventService.credited_minutes(event, rsvp, end) == 230

    async def test_a_late_tap_stays_late(self, db_session, dept):  # noqa: F811
        org, officer, member = dept
        event_id, start, end = await _meeting(db_session, org, officer)
        rsvp = await self._rsvp(
            db_session,
            event_id,
            org,
            member,
            checked_in_at=start + timedelta(minutes=15),
        )
        event = await self._start_at(
            db_session, event_id, org, start - timedelta(minutes=30)
        )
        await db_session.refresh(rsvp)
        assert EventService.credited_minutes(event, rsvp, end) == 225

    async def test_a_corrected_member_is_left_alone(
        self, db_session, dept  # noqa: F811
    ):
        org, officer, member = dept
        event_id, start, end = await _meeting(db_session, org, officer)
        await _add_with_edit_times(
            db_session, event_id, org, officer, member, start, end
        )
        event = await self._start_at(
            db_session, event_id, org, start + timedelta(minutes=30)
        )
        rsvp = (
            await db_session.execute(
                select(EventRSVP).where(EventRSVP.event_id == event_id)
            )
        ).scalar_one()
        assert EventService.credited_minutes(event, rsvp, end) == 240

    async def test_an_officer_check_in_after_it_uses_the_recorded_start(
        self, db_session, dept  # noqa: F811
    ):
        org, officer, member = dept
        event_id, start, _end = await _meeting(db_session, org, officer)
        began = start - timedelta(minutes=30)
        await self._start_at(db_session, event_id, org, began)
        service = EventService(db_session)
        service._validate_check_in_window = lambda *_a: (True, None, None)
        rsvp, error = await service.check_in_attendee(event_id, member, org)
        assert error is None
        assert EventService._as_utc(rsvp.checked_in_at) == began


class TestTheSignupSheetFollowsIt:
    @staticmethod
    def _event(start, actual, setup):
        return SimpleNamespace(
            start_datetime=start,
            actual_start_time=actual,
            volunteer_setup_minutes=setup,
        )

    @pytest.mark.parametrize(
        ("volunteer", "setup", "began_after", "counted_after"),
        [
            (True, 0, 30, 30),
            (True, 0, -30, -30),
            # Asked to come an hour early, and there from then.
            (True, 60, 30, -60),
            (True, 60, -90, -90),
            (False, 60, 30, 30),
        ],
    )
    def test_where_a_volunteers_time_counts_from(
        self, volunteer, setup, began_after, counted_after
    ):
        start, _ = _past_window()
        event = self._event(start, start + timedelta(minutes=began_after), setup)
        assert credited_from(
            event, SimpleNamespace(is_volunteer=volunteer)
        ) == start + timedelta(minutes=counted_after)
