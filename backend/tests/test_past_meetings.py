"""Confirming past meetings' attendance before it counts toward voting.

Owner decisions of 2026-12-28: a past meeting counts for nothing until a
secretary confirms it; confirming records the whole roll and locks it;
correcting it means reopening it with a reason; a date that was not a meeting is
set aside, not deleted; and the secretary may confirm their own attendance,
which the audit trail then says.
"""

import uuid
from datetime import date, datetime, time, timezone

import pytest
from dateutil.relativedelta import relativedelta
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import event as sa_event
from sqlalchemy import select

from app.api.v1.endpoints import past_meetings as api
from app.api.v1.endpoints.elections import import_meeting_attendees
from app.models.attendance_waiver import (
    AttendanceWaiverRequest,
    AttendanceWaiverStatus,
    AttendanceWaiverWorkflow,
)
from app.models.audit import AuditLog
from app.models.meeting import (
    AttendanceRecordedVia,
    AttendanceReview,
    Meeting,
    MeetingAttendee,
    MeetingStatus,
    MeetingType,
)
from app.models.minute import MeetingMinutes, MinutesStatus
from app.models.user import UserStatus
from app.schemas.past_meetings import (
    PastMeetingConfirm,
    PastMeetingCreate,
    PastMeetingNames,
    PastMeetingReopen,
)
from app.services import past_meeting_service
from app.services.meetings_service import MeetingDeleteRefusedError, MeetingsService
from app.services.membership_tier_service import MembershipTierService
from app.services.minute_service import MinuteService
from app.services.past_meeting_service import PastMeetingService
from app.utils.org_timezone import org_today
from tests.test_election_attendance import _attend, _election, _member, _org

pytestmark = pytest.mark.integration


class Dept:
    pass


@pytest.fixture
async def dept(db_session):
    """One imported meeting: the import found Ann there and nobody else."""
    d = Dept()
    d.org = await _org(db_session)
    d.today = org_today(d.org)
    d.sec = await _member(db_session, d.org, "sec")
    d.ann = await _member(db_session, d.org, "ann")
    d.ben = await _member(db_session, d.org, "ben")
    d.late = await _member(
        db_session, d.org, "late", hire_date=d.today - relativedelta(days=10)
    )
    d.meeting = Meeting(
        organization_id=d.org.id,
        title="Business Meeting",
        meeting_type=MeetingType.BUSINESS,
        meeting_date=d.today - relativedelta(months=2),
        attendance_review=AttendanceReview.PENDING,
    )
    db_session.add(d.meeting)
    await db_session.flush()
    via = AttendanceRecordedVia.HISTORICAL_IMPORT
    await _attend(db_session, d.org, d.ann, d.meeting, recorded_via=via)
    for absent in (d.sec, d.ben):
        await _attend(
            db_session, d.org, absent, d.meeting, present=False, recorded_via=via
        )
    d.id = uuid.UUID(d.meeting.id)
    # Sign-in loads the caller's positions; a user made here has none loaded.
    await db_session.refresh(d.sec, ["positions"])
    return d


def _roll(*present, excused=()):
    return PastMeetingConfirm(
        present_user_ids=[m.id for m in present],
        excused=[{"user_id": m.id, "reason": r} for m, r in excused],
    )


async def _pct(db, d, member):
    return await MembershipTierService(db).get_meeting_attendance_pct(
        member.id, d.org.id, 12
    )


async def _row(db, d, member):
    return (
        await db.execute(
            select(MeetingAttendee).where(
                MeetingAttendee.meeting_id == d.meeting.id,
                MeetingAttendee.user_id == member.id,
            )
        )
    ).scalar_one_or_none()


async def _confirm(db, d, *present, excused=(), by=None):
    await api.confirm_past_meeting(
        d.id, _roll(*present, excused=excused), db, by or d.sec
    )


async def _refused(work, code=400):
    with pytest.raises(HTTPException) as caught:
        await work
    assert caught.value.status_code == code
    return caught.value.detail


async def _audits(db, event_type):
    rows = await db.execute(select(AuditLog).where(AuditLog.event_type == event_type))
    return [r.event_data for r in rows.scalars().all()]


class TestCounting:
    async def test_counts_only_once_confirmed(self, db_session, dept):
        assert await _pct(db_session, dept, dept.ben) == 100.0

        await _confirm(db_session, dept, dept.ann)

        assert await _pct(db_session, dept, dept.ann) == 100.0
        assert await _pct(db_session, dept, dept.ben) == 0.0

    async def test_the_elections_page_agrees(self, db_session, dept):
        from app.services.election_attendance_service import ElectionAttendanceService

        election = await _election(db_session, dept.org, dept.sec)
        await db_session.commit()

        async def held():
            result = await ElectionAttendanceService(db_session).members_attendance(
                election,
                dept.org.id,
                dept.today - relativedelta(months=12),
                dept.today,
                None,
            )
            return result["total_meetings"]

        assert await held() == 0
        await _confirm(db_session, dept, dept.ann)
        assert await held() == 1

    async def test_reopening_and_dismissing_stop_it_counting(self, db_session, dept):
        await _confirm(db_session, dept, dept.ann)
        await api.reopen_past_meeting(
            dept.id, PastMeetingReopen(reason="Ben was there"), db_session, dept.sec
        )
        assert await _pct(db_session, dept, dept.ben) == 100.0
        await api.dismiss_past_meeting(dept.id, db_session, dept.sec)
        assert await _pct(db_session, dept, dept.ben) == 100.0

    async def test_an_ordinary_meeting_is_untouched(self, db_session, dept):
        live = Meeting(
            organization_id=dept.org.id,
            title="Live",
            meeting_type=MeetingType.BUSINESS,
            meeting_date=dept.today - relativedelta(days=30),
        )
        db_session.add(live)
        await db_session.flush()
        assert await _pct(db_session, dept, dept.ben) == 0.0
        await _refused(
            api.get_past_meeting(uuid.UUID(live.id), db_session, dept.sec), 404
        )


class TestConfirm:
    async def test_writes_the_whole_roll_and_who_wrote_it(self, db_session, dept):
        await _confirm(
            db_session,
            dept,
            dept.ann,
            dept.sec,
            excused=[(dept.ben, "Working a shift")],
        )

        ann = await _row(db_session, dept, dept.ann)
        # Agreed with, so the member's record still says where it came from.
        assert (ann.present, ann.recorded_via) == (True, "historical_import")
        sec = await _row(db_session, dept, dept.sec)
        assert (sec.present, sec.recorded_via, sec.recorded_by) == (
            True,
            "manual",
            dept.sec.id,
        )
        ben = await _row(db_session, dept, dept.ben)
        assert (ben.present, ben.excused, ben.waiver_reason) == (
            False,
            True,
            "Working a shift",
        )
        assert ben.waiver_granted_by == dept.sec.id
        # Joined after the meeting and not in the minutes: no record at all.
        assert await _row(db_session, dept, dept.late) is None

        (event,) = await _audits(db_session, "past_meeting_attendance_confirmed")
        assert (event["present"], event["excused"], event["absent"]) == (2, 1, 0)
        assert event["own_attendance"] == "present"
        assert "Working a shift" not in str(event)

    async def test_unticking_someone_the_import_found(self, db_session, dept):
        await _confirm(db_session, dept, dept.ben)
        ann = await _row(db_session, dept, dept.ann)
        assert (ann.present, ann.recorded_via) == (False, "manual")

    async def test_is_locked_afterwards(self, db_session, dept):
        await _confirm(db_session, dept, dept.ann)
        assert "already confirmed" in await _refused(
            api.confirm_past_meeting(dept.id, _roll(dept.ben), db_session, dept.sec)
        )
        await _refused(api.dismiss_past_meeting(dept.id, db_session, dept.sec))
        service = MeetingsService(db_session)
        _, error = await service.add_attendee(
            dept.id,
            dept.org.id,
            {"user_id": dept.late.id, "present": True},
            recorded_by=dept.sec.id,
        )
        assert "locked" in (error or "")
        ann = await _row(db_session, dept, dept.ann)
        removed, error = await service.remove_attendee(
            dept.id, uuid.UUID(ann.id), dept.org.id
        )
        assert not removed
        assert "locked" in (error or "")

    async def test_nobody_excuses_themselves(self, db_session, dept, monkeypatch):
        excuse_me = [(dept.sec, "Out of town")]
        assert "excuse yourself" in await _refused(
            api.confirm_past_meeting(
                dept.id, _roll(excused=excuse_me), db_session, dept.sec
            )
        )
        # Except the office that approves excusals (owner decision, 2026-12-26).
        monkeypatch.setattr(past_meeting_service, "may_excuse_self", lambda _: True)
        await _confirm(db_session, dept, excused=excuse_me)
        assert (await _row(db_session, dept, dept.sec)).waiver_reason == "Out of town"

    async def test_a_stranger_is_refused(self, db_session, dept):
        other = await _org(db_session)
        stranger = await _member(db_session, other, "stranger")
        assert "not a member" in await _refused(
            api.confirm_past_meeting(dept.id, _roll(stranger), db_session, dept.sec)
        )
        assert dept.meeting.attendance_review == AttendanceReview.PENDING

    async def test_another_department_cannot_reach_it(self, db_session, dept):
        other = await _org(db_session)
        officer = await _member(db_session, other, "officer")
        await db_session.commit()
        await _refused(api.get_past_meeting(dept.id, db_session, officer), 404)
        await _refused(
            api.confirm_past_meeting(dept.id, _roll(), db_session, officer), 404
        )

    async def test_a_former_member_already_recorded_stays_on_the_roll(
        self, db_session, dept
    ):
        dept.ann.status = UserStatus.DROPPED_VOLUNTARY
        await db_session.flush()
        detail = await api.get_past_meeting(dept.id, db_session, dept.sec)
        assert dept.ann.id in {m["user_id"] for m in detail["members"]}
        await _confirm(db_session, dept, dept.ann)

    def test_one_answer_each(self):
        uid = str(uuid.uuid4())
        with pytest.raises(ValidationError, match="both present and excused"):
            PastMeetingConfirm(
                present_user_ids=[uid],
                excused=[{"user_id": uid, "reason": "On vacation"}],
            )


class TestReopenAndDismiss:
    async def test_reopen_keeps_the_roll_and_logs_why(self, db_session, dept):
        await _refused(
            api.reopen_past_meeting(
                dept.id, PastMeetingReopen(reason="Too soon"), db_session, dept.sec
            )
        )
        await _confirm(db_session, dept, dept.ann)
        await api.reopen_past_meeting(
            dept.id, PastMeetingReopen(reason="Ben was there"), db_session, dept.sec
        )
        assert (await _row(db_session, dept, dept.ann)).present is True
        (event,) = await _audits(db_session, "past_meeting_attendance_reopened")
        assert event["reason"] == "Ben was there"
        # Its attendance has counted, so it is still not deletable.
        with pytest.raises(MeetingDeleteRefusedError):
            await MeetingsService(db_session).delete_meeting(dept.id, dept.org.id)
        await _confirm(db_session, dept, dept.ann, dept.ben)
        assert await _pct(db_session, dept, dept.ben) == 100.0

    async def test_dismiss_and_restore(self, db_session, dept):
        await api.dismiss_past_meeting(dept.id, db_session, dept.sec)
        listed = await api.list_past_meetings("dismissed", 0, 100, db_session, dept.sec)
        assert [m["id"] for m in listed["meetings"]] == [dept.meeting.id]
        assert listed["counts"] == {"pending": 0, "confirmed": 0, "dismissed": 1}
        await _refused(api.confirm_past_meeting(dept.id, _roll(), db_session, dept.sec))
        await api.restore_past_meeting(dept.id, db_session, dept.sec)
        assert (await api.get_pending_count(db_session, dept.sec)) == {"pending": 1}

    async def test_approving_the_meeting_leaves_it_to_be_confirmed(
        self, db_session, dept
    ):
        dept.meeting.status = MeetingStatus.PENDING_APPROVAL
        await db_session.flush()
        service = MeetingsService(db_session)
        await service.approve_meeting(dept.id, dept.org.id, dept.sec.id)
        assert dept.meeting.attendance_review == AttendanceReview.PENDING
        assert await _pct(db_session, dept, dept.ben) == 100.0

        await _confirm(db_session, dept, dept.ann)
        assert await _pct(db_session, dept, dept.ben) == 0.0
        assert "Minutes page" in await _refused(
            api.reopen_past_meeting(
                dept.id, PastMeetingReopen(reason="Wrong roll"), db_session, dept.sec
            )
        )
        await service.reopen_meeting(dept.id, dept.org.id)
        assert dept.meeting.attendance_review == AttendanceReview.PENDING

    async def test_adopting_minutes_does_not_confirm_the_imported_roll(
        self, db_session, dept
    ):
        """The minutes' roll is their own: here they name Ben, whom the import
        has absent, and adopting them must not cost him the meeting."""
        minutes = MeetingMinutes(
            organization_id=dept.org.id,
            title="Business Meeting",
            meeting_date=datetime.combine(
                dept.meeting.meeting_date, time(19), tzinfo=timezone.utc
            ),
            status=MinutesStatus.DRAFT,
            meeting_id=dept.meeting.id,
            attendees=[{"user_id": dept.ben.id, "name": "Ben", "present": True}],
        )
        db_session.add(minutes)
        await db_session.flush()
        service = MinuteService(db_session)
        await service.submit_for_approval(minutes.id, dept.org.id, dept.sec.id)
        await service.approve_minutes(minutes.id, dept.org.id, dept.ann.id)

        await db_session.refresh(dept.meeting)
        assert dept.meeting.status == MeetingStatus.APPROVED
        assert dept.meeting.attendance_review == AttendanceReview.PENDING
        assert await _pct(db_session, dept, dept.ben) == 100.0

        await _confirm(db_session, dept, dept.ann, dept.ben)
        assert await _pct(db_session, dept, dept.ben) == 100.0

    async def test_an_approved_meeting_set_aside_can_be_put_back(
        self, db_session, dept
    ):
        await api.dismiss_past_meeting(dept.id, db_session, dept.sec)
        dept.meeting.status = MeetingStatus.APPROVED
        await db_session.flush()
        await api.restore_past_meeting(dept.id, db_session, dept.sec)
        assert dept.meeting.attendance_review == AttendanceReview.PENDING
        assert "it was a meeting" in await _refused(
            api.dismiss_past_meeting(dept.id, db_session, dept.sec)
        )

    async def test_a_delete_judges_the_review_under_the_meetings_lock(
        self, db_session, dept
    ):
        """A confirmation saved while a delete is being judged must be seen by
        it, so the first read of the meeting is the locking one."""
        statements: list[str] = []

        def capture(conn, cursor, statement, *args):
            statements.append(" ".join(statement.split()))

        sync_conn = (await db_session.connection()).sync_connection
        sa_event.listen(sync_conn, "before_cursor_execute", capture)
        try:
            deleted, _ = await MeetingsService(db_session).delete_meeting(
                dept.id, dept.org.id
            )
        finally:
            sa_event.remove(sync_conn, "before_cursor_execute", capture)

        assert deleted is True
        first = next(s for s in statements if "FROM meetings" in s)
        assert "FOR UPDATE" in first


class TestElectionCheckIn:
    """Copying the linked meeting's roll into an election as check-ins."""

    async def _import(self, db, d):
        election = await _election(db, d.org, d.sec)
        election.meeting_id = d.meeting.id
        await db.flush()
        response = await import_meeting_attendees(
            uuid.UUID(election.id), db=db, current_user=d.sec
        )
        return response.imported

    @pytest.mark.parametrize(
        "state", [AttendanceReview.PENDING, AttendanceReview.DISMISSED]
    )
    async def test_refused_until_confirmed(self, db_session, dept, state):
        dept.meeting.attendance_review = state
        await db_session.flush()
        detail = await _refused(self._import(db_session, dept))
        assert "has not been confirmed" in detail

    @pytest.mark.parametrize("state", [AttendanceReview.CONFIRMED, None])
    async def test_a_meeting_that_counts_is_copied(self, db_session, dept, state):
        dept.meeting.attendance_review = state
        await db_session.flush()
        assert await self._import(db_session, dept) == 1


class TestAdd:
    async def test_added_from_the_minutes_and_waits(self, db_session, dept):
        day = dept.today - relativedelta(months=5)
        made = await api.create_past_meeting(
            PastMeetingCreate(meeting_date=day), db_session, dept.sec
        )
        assert (made["title"], made["state"], made["imported"]) == (
            "Business Meeting",
            "pending",
            False,
        )
        joined_after = {m["user_id"]: m["joined_after"] for m in made["members"]}
        assert joined_after[dept.late.id] is True
        assert joined_after[dept.ben.id] is False
        assert await _pct(db_session, dept, dept.ben) == 100.0

    async def test_refuses_a_second_meeting_that_day_and_a_future_one(
        self, db_session, dept
    ):
        async def add(day: date):
            await api.create_past_meeting(
                PastMeetingCreate(meeting_date=day), db_session, dept.sec
            )

        assert "already on record" in await _refused(add(dept.meeting.meeting_date))
        assert "future" in await _refused(add(dept.today + relativedelta(days=1)))


class TestReading:
    async def test_names_from_the_minutes(self, db_session, dept):
        result = await api.match_past_meeting_names(
            dept.id,
            PastMeetingNames(text="Ann Member, B. Member\nPriya Shah"),
            db_session,
            dept.sec,
        )
        names = result["names"]
        assert names[0]["match"]["user_id"] == dept.ann.id
        assert [c["user_id"] for c in names[1]["candidates"]] == [dept.ben.id]
        assert (names[2]["match"], names[2]["candidates"]) == (None, [])
        assert (await _row(db_session, dept, dept.ben)).present is False

    async def test_reading_an_excusal_is_logged(self, db_session, dept):
        await api.get_past_meeting(dept.id, db_session, dept.sec)
        assert await _audits(db_session, "meeting_attendance_waivers_read") == []
        await _confirm(db_session, dept, excused=[(dept.ben, "Surgery")])
        await api.get_past_meeting(dept.id, db_session, dept.sec)
        (event,) = await _audits(db_session, "meeting_attendance_waivers_read")
        assert event["member_ids"] == [dept.ben.id]
        assert "Surgery" not in str(event)

    async def test_an_approved_excusal_shows_beside_a_member_marked_present(
        self, db_session, dept
    ):
        """Unticking them saves that excusal, so the page has to know of it."""
        request = AttendanceWaiverRequest(
            organization_id=dept.org.id,
            user_id=dept.ann.id,
            workflow=AttendanceWaiverWorkflow.BUSINESS_MEETING,
            event_title_snapshot="Business Meeting",
            event_start_snapshot=datetime.combine(
                dept.meeting.meeting_date, time(19), tzinfo=timezone.utc
            ),
            session_date=dept.meeting.meeting_date,
            status=AttendanceWaiverStatus.APPROVED,
            reason="On shift",
        )
        db_session.add(request)
        await db_session.flush()
        row = await _row(db_session, dept, dept.ann)
        row.waiver_request_id = request.id
        row.waiver_reason = "On shift"
        await db_session.flush()

        detail = await api.get_past_meeting(dept.id, db_session, dept.sec)
        ann = next(m for m in detail["members"] if m["user_id"] == dept.ann.id)
        assert (ann["present"], ann["excused"]) == (True, False)
        assert ann["excused_by_request"] is True

    async def test_the_list_says_who_confirmed(self, db_session, dept):
        await _confirm(db_session, dept, dept.ann)
        listed = await PastMeetingService(db_session).list_meetings(
            dept.org.id, "confirmed"
        )
        (row,) = listed["meetings"]
        assert (row["present"], row["recorded"], row["imported"]) == (1, 3, True)
        assert row["confirmed_by_name"] == dept.sec.display_name
