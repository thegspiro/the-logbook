"""A member who declined a session that counts is reminded to ask to be excused.

Owner decisions, 2026-11-29 and 2026-11-30: 24 hours before the request
deadline, or at once (the next 15-minute sweep) for a later decline; decliners
only; once per member per session; email under Training reminders or Event
reminders, which a member may turn off. These pin the window, who is owed one
(the engine's eligibility answer), what is sent and what is not, and that a
second run, or a run racing another, sends nothing (CLAUDE.md pitfall #36).
"""

from datetime import timedelta
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select, text

from app.api.v1.endpoints.attendance_waiver_requests import (
    declined_training_session_without_asking,
)
from app.api.v1.endpoints.meeting_waiver_requests import (
    declined_meeting_without_asking,
)
from app.core.utils import generate_uuid
from app.models.attendance_waiver import (
    AttendanceWaiverDeclineReminder,
    AttendanceWaiverWorkflow,
)
from app.models.event import EventRSVP, RSVPStatus
from app.models.notification import NotificationLog
from app.schemas.attendance_waiver import AttendanceWaiverDeclinedWithoutAsking
from app.services import attendance_waiver_service as engine
from app.services import scheduled_tasks
from app.services.attendance_waiver_decline_reminders import (
    REMINDER_CATEGORY,
    AttendanceWaiverDeclineReminders,
    record_declined_without_asking,
)
from app.services.attendance_waiver_service import AttendanceWaiverService
from tests.waiver_request_support import (
    load,
    make_meeting_event,
    make_member,
    make_org,
    make_requirement,
    make_session,
    set_meeting_policy,
    set_policy,
    uid,
    utc,
)

pytestmark = pytest.mark.integration

# 18:00 on 20 November in New York; a two-hour drill. With the default
# "before the session starts" deadline, requests close at 23:00Z on the 20th
# and the reminder window opens at 23:00Z on the 19th.
DRILL = utc(2026, 11, 20, 23)
WINDOW_OPENS = DRILL - timedelta(hours=24)
INSIDE = utc(2026, 11, 20, 12)
MEETINGS = AttendanceWaiverWorkflow.BUSINESS_MEETING
TRAINING = AttendanceWaiverWorkflow.TRAINING_SESSION


class Clock:
    """One time for the sweep and the engine's own deadline check."""

    def __init__(self):
        self.now = INSIDE


@pytest.fixture
def clock(monkeypatch):
    c = Clock()
    monkeypatch.setattr(engine, "_now", lambda: c.now)
    return c


@pytest.fixture
def outbox(monkeypatch):
    sent = []

    class FakeEmailService:
        def __init__(self, organization=None):
            self.organization = organization

        async def send_email(self, **kwargs):
            sent.append(SimpleNamespace(**kwargs))
            return True

    import app.services.email_service as email_service

    monkeypatch.setattr(email_service, "EmailService", FakeEmailService)
    return sent


@pytest.fixture
async def dept(db_session):
    org_id = await make_org(db_session)
    await set_policy(db_session, org_id)
    member = await make_member(db_session, org_id, "Sam")
    requirement = await make_requirement(db_session, org_id)
    drill = await make_session(
        db_session, org_id, DRILL, link=[requirement], title="Hose Drill"
    )
    await db_session.flush()
    return SimpleNamespace(org=org_id, member=member, drill=drill, req=requirement)


async def _rsvp(db, org_id, event_id, user_id, status=RSVPStatus.NOT_GOING, notes=None):
    db.add(
        EventRSVP(
            id=uid(),
            organization_id=org_id,
            event_id=event_id,
            user_id=user_id,
            status=status,
            notes=notes,
        )
    )
    await db.flush()


async def _sweep(db, org_ids, now):
    return await AttendanceWaiverDeclineReminders(db).sweep(
        now=now, organization_ids=org_ids
    )


async def _bell(db, user_id):
    return (
        (
            await db.execute(
                select(NotificationLog).where(
                    NotificationLog.recipient_id == user_id,
                    NotificationLog.category == REMINDER_CATEGORY,
                )
            )
        )
        .scalars()
        .all()
    )


async def _claims(db, user_id):
    return (
        await db.execute(
            select(func.count())
            .select_from(AttendanceWaiverDeclineReminder)
            .where(AttendanceWaiverDeclineReminder.user_id == user_id)
        )
    ).scalar_one()


class TestTheReminder:
    async def test_a_decliner_inside_the_window_is_reminded(
        self, db_session, dept, clock, outbox
    ):
        await _rsvp(db_session, dept.org, dept.drill, dept.member)

        result = await _sweep(db_session, [dept.org], clock.now)

        assert result["reminders_sent"] == 1
        assert result["errors"] == []
        assert len(outbox) == 1
        email = outbox[0]
        assert email.to_emails == [f"sam-{dept.member[:8]}@waiver.test"]
        assert email.subject.startswith('You declined "Hose Drill"')
        assert (
            "Requests for this training session close Friday, November 20, 2026 at 06:00 PM"
            in email.text_body
        )
        assert f"/events/{dept.drill}" in email.text_body
        assert "Waiver Reminder" in email.html_body
        bell = await _bell(db_session, dept.member)
        assert len(bell) == 1
        assert bell[0].action_url == f"/events/{dept.drill}"
        row = (
            await db_session.execute(select(AttendanceWaiverDeclineReminder))
        ).scalar_one()
        assert (row.event_id, row.user_id, row.workflow) == (
            dept.drill,
            dept.member,
            TRAINING,
        )
        assert row.sent_at is not None

    async def test_the_rsvp_note_is_never_sent(self, db_session, dept, clock, outbox):
        await _rsvp(
            db_session, dept.org, dept.drill, dept.member, notes="Knee surgery Friday"
        )

        await _sweep(db_session, [dept.org], clock.now)

        assert "Knee surgery" not in outbox[0].text_body
        assert "Knee surgery" not in outbox[0].html_body
        assert "Knee surgery" not in (await _bell(db_session, dept.member))[0].message

    async def test_the_waivers_left_are_stated_under_a_cap(
        self, db_session, dept, clock, outbox
    ):
        await set_policy(db_session, dept.org, cap=3)
        await _rsvp(db_session, dept.org, dept.drill, dept.member)

        await _sweep(db_session, [dept.org], clock.now)

        assert "You have used 0 of 3 waivers (3 left)." in outbox[0].text_body


class TestTheWindow:
    async def test_nothing_before_the_window_opens(
        self, db_session, dept, clock, outbox
    ):
        clock.now = WINDOW_OPENS - timedelta(minutes=1)
        await _rsvp(db_session, dept.org, dept.drill, dept.member)

        result = await _sweep(db_session, [dept.org], clock.now)

        assert result["reminders_sent"] == 0
        assert outbox == []
        assert await _claims(db_session, dept.member) == 0

    async def test_the_moment_the_window_opens(self, db_session, dept, clock, outbox):
        clock.now = WINDOW_OPENS
        await _rsvp(db_session, dept.org, dept.drill, dept.member)

        assert (await _sweep(db_session, [dept.org], clock.now))["reminders_sent"] == 1

    async def test_a_late_decline_is_reminded_on_the_next_sweep(
        self, db_session, dept, clock, outbox
    ):
        # The first sweep inside the window finds no decline; the member
        # declines an hour before the session, and the next sweep reminds them.
        clock.now = DRILL - timedelta(hours=2)
        assert (await _sweep(db_session, [dept.org], clock.now))["reminders_sent"] == 0

        await _rsvp(db_session, dept.org, dept.drill, dept.member)
        clock.now = DRILL - timedelta(minutes=45)

        assert (await _sweep(db_session, [dept.org], clock.now))["reminders_sent"] == 1

    async def test_nothing_once_the_deadline_has_passed(
        self, db_session, dept, clock, outbox
    ):
        clock.now = DRILL
        await _rsvp(db_session, dept.org, dept.drill, dept.member)

        assert (await _sweep(db_session, [dept.org], clock.now))["reminders_sent"] == 0
        assert outbox == []

    async def test_a_deadline_after_the_session_measures_from_its_end(
        self, db_session, dept, clock, outbox
    ):
        # 7 days after a 01:00Z end on the 21st: requests close 01:00Z on the
        # 28th, so the window opens 01:00Z on the 27th.
        await set_policy(db_session, dept.org, deadline="7d_after_end")
        await _rsvp(db_session, dept.org, dept.drill, dept.member)

        clock.now = utc(2026, 11, 27, 0, 59)
        assert (await _sweep(db_session, [dept.org], clock.now))["reminders_sent"] == 0
        clock.now = utc(2026, 11, 27, 1)
        assert (await _sweep(db_session, [dept.org], clock.now))["reminders_sent"] == 1


class TestWhoIsOwedOne:
    @pytest.mark.parametrize("status", [RSVPStatus.GOING, RSVPStatus.MAYBE])
    async def test_not_a_member_who_did_not_decline(
        self, db_session, dept, clock, outbox, status
    ):
        await _rsvp(db_session, dept.org, dept.drill, dept.member, status=status)

        assert (await _sweep(db_session, [dept.org], clock.now))["reminders_sent"] == 0

    async def test_not_a_member_who_never_answered(
        self, db_session, dept, clock, outbox
    ):
        assert (await _sweep(db_session, [dept.org], clock.now))["reminders_sent"] == 0
        assert outbox == []

    async def test_not_a_member_who_already_asked(
        self, db_session, dept, clock, outbox
    ):
        await _rsvp(db_session, dept.org, dept.drill, dept.member)
        member = await AttendanceWaiverService(db_session)._member(
            dept.org, dept.member
        )
        await AttendanceWaiverService(db_session).submit(
            dept.org, member, dept.drill, None, "Working"
        )
        outbox.clear()

        assert (await _sweep(db_session, [dept.org], clock.now))["reminders_sent"] == 0
        assert outbox == []

    async def test_not_a_session_that_does_not_count(
        self, db_session, dept, clock, outbox
    ):
        unlinked = await make_session(db_session, dept.org, DRILL, title="Open Gym")
        await _rsvp(db_session, dept.org, unlinked, dept.member)

        assert (await _sweep(db_session, [dept.org], clock.now))["reminders_sent"] == 0

    async def test_not_where_the_policy_is_off(self, db_session, dept, clock, outbox):
        await set_policy(db_session, dept.org, enabled=False)
        await _rsvp(db_session, dept.org, dept.drill, dept.member)

        assert (await _sweep(db_session, [dept.org], clock.now))["reminders_sent"] == 0

    async def test_not_a_member_no_longer_on_the_roster(
        self, db_session, dept, clock, outbox
    ):
        await db_session.execute(
            text("UPDATE users SET status = 'dropped_voluntary' WHERE id = :id"),
            {"id": dept.member},
        )
        await _rsvp(db_session, dept.org, dept.drill, dept.member)

        assert (await _sweep(db_session, [dept.org], clock.now))["reminders_sent"] == 0

    async def test_a_probationary_member_is_reminded(
        self, db_session, dept, clock, outbox
    ):
        probationary = await make_member(
            db_session, dept.org, "Pat", status="probationary"
        )
        await _rsvp(db_session, dept.org, dept.drill, probationary)

        assert (await _sweep(db_session, [dept.org], clock.now))["reminders_sent"] == 1

    async def test_another_department_is_untouched(
        self, db_session, dept, clock, outbox
    ):
        other_org = await make_org(db_session)
        other_member = await make_member(db_session, other_org, "Olu")
        await _rsvp(db_session, dept.org, dept.drill, dept.member)

        await _sweep(db_session, [dept.org, other_org], clock.now)

        assert await _claims(db_session, other_member) == 0
        assert [e.to_emails for e in outbox] == [[f"sam-{dept.member[:8]}@waiver.test"]]


class TestOnce:
    async def test_a_second_run_sends_nothing(self, db_session, dept, clock, outbox):
        await _rsvp(db_session, dept.org, dept.drill, dept.member)

        first = await _sweep(db_session, [dept.org], clock.now)
        clock.now += timedelta(minutes=15)
        second = await _sweep(db_session, [dept.org], clock.now)

        assert (first["reminders_sent"], second["reminders_sent"]) == (1, 0)
        assert len(outbox) == 1
        assert len(await _bell(db_session, dept.member)) == 1
        assert await _claims(db_session, dept.member) == 1

    async def test_declining_again_does_not_remind_again(
        self, db_session, dept, clock, outbox
    ):
        await _rsvp(db_session, dept.org, dept.drill, dept.member)
        await _sweep(db_session, [dept.org], clock.now)
        await db_session.execute(
            text("UPDATE event_rsvps SET status = 'going' WHERE user_id = :id"),
            {"id": dept.member},
        )
        await db_session.execute(
            text("UPDATE event_rsvps SET status = 'not_going' WHERE user_id = :id"),
            {"id": dept.member},
        )

        await _sweep(db_session, [dept.org], clock.now + timedelta(minutes=15))

        assert len(outbox) == 1

    async def test_a_run_that_loses_the_claim_sends_nothing(
        self, db_session, dept, clock, outbox
    ):
        # Another worker claimed the reminder between this run's candidate
        # query and its claim: the unique key refuses the second claim.
        await _rsvp(db_session, dept.org, dept.drill, dept.member)
        service = AttendanceWaiverService(db_session)
        db_session.add(
            AttendanceWaiverDeclineReminder(
                id=generate_uuid(),
                organization_id=dept.org,
                workflow=TRAINING,
                event_id=dept.drill,
                user_id=dept.member,
                deadline_at=DRILL,
            )
        )
        await db_session.commit()

        sent = await AttendanceWaiverDeclineReminders(db_session)._remind(
            service, dept.org, dept.drill, dept.member, "Hose Drill", clock.now
        )

        assert sent is False
        assert outbox == []
        assert await _bell(db_session, dept.member) == []


class TestTheEmailPreference:
    async def test_a_member_who_turned_training_reminders_off_gets_the_bell_only(
        self, db_session, dept, clock, outbox
    ):
        await db_session.execute(
            text("UPDATE users SET notification_preferences = :p WHERE id = :id"),
            {"p": '{"email_kinds": {"training_reminders": false}}', "id": dept.member},
        )
        await _rsvp(db_session, dept.org, dept.drill, dept.member)

        result = await _sweep(db_session, [dept.org], clock.now)

        assert result["reminders_sent"] == 1
        assert outbox == []
        assert len(await _bell(db_session, dept.member)) == 1


class TestBusinessMeetings:
    async def test_a_decliner_is_reminded_under_event_reminders(
        self, db_session, clock, outbox
    ):
        org_id = await make_org(db_session)
        await set_meeting_policy(db_session, org_id)
        member = await make_member(db_session, org_id, "Mo")
        meeting = await make_meeting_event(db_session, org_id, DRILL)
        await _rsvp(db_session, org_id, meeting, member)

        result = await _sweep(db_session, [org_id], clock.now)

        assert result["reminders_sent"] == 1
        assert "This business meeting counts against you" in outbox[0].text_body
        row = (
            await db_session.execute(select(AttendanceWaiverDeclineReminder))
        ).scalar_one()
        assert row.workflow == MEETINGS

    async def test_a_member_who_turned_event_reminders_off_gets_the_bell_only(
        self, db_session, clock, outbox
    ):
        org_id = await make_org(db_session)
        await set_meeting_policy(db_session, org_id)
        member = await make_member(db_session, org_id, "Mo")
        await db_session.execute(
            text("UPDATE users SET notification_preferences = :p WHERE id = :id"),
            {"p": '{"email_kinds": {"event_reminders": false}}', "id": member},
        )
        meeting = await make_meeting_event(db_session, org_id, DRILL)
        await _rsvp(db_session, org_id, meeting, member)

        assert (await _sweep(db_session, [org_id], clock.now))["reminders_sent"] == 1
        assert outbox == []


@pytest.mark.unit
class TestTheSchedule:
    def test_runs_every_15_minutes(self):
        name = "attendance_waiver_decline_reminders"
        assert name in scheduled_tasks.SCHEDULE
        assert (
            scheduled_tasks.TASK_RUNNERS[name]
            is scheduled_tasks.run_attendance_waiver_decline_reminders
        )
        assert scheduled_tasks.TASK_INTERVALS_SECONDS[name] == 900


class TestDeclinedWithoutAsking:
    """Owner decision 2026-12-05: a member who declines and unticks "Ask to
    be excused" has answered the reminder's question, so none is sent."""

    async def test_no_reminder_after_choosing_not_to_ask(
        self, db_session, dept, clock, outbox
    ):
        await _rsvp(db_session, dept.org, dept.drill, dept.member)
        member = await load(db_session, dept.member)

        recorded = await record_declined_without_asking(
            db_session, dept.org, member, dept.drill, TRAINING
        )
        again = await record_declined_without_asking(
            db_session, dept.org, member, dept.drill, TRAINING
        )
        await _sweep(db_session, [dept.org], INSIDE)

        assert (recorded, again) == (True, False)
        assert await _bell(db_session, dept.member) == []
        assert outbox == []

    async def test_nothing_is_recorded_for_a_member_who_is_coming(
        self, db_session, dept, clock, outbox
    ):
        await _rsvp(db_session, dept.org, dept.drill, dept.member, RSVPStatus.GOING)
        member = await load(db_session, dept.member)

        recorded = await record_declined_without_asking(
            db_session, dept.org, member, dept.drill, TRAINING
        )

        assert recorded is False
        assert await _claims(db_session, dept.member) == 0

    async def test_a_training_session_is_refused_by_the_meeting_route(
        self, db_session, dept, clock, outbox
    ):
        """EV2-45: each route answers for its own kind of event."""
        await _rsvp(db_session, dept.org, dept.drill, dept.member)

        with pytest.raises(HTTPException) as refused:
            await declined_meeting_without_asking(
                AttendanceWaiverDeclinedWithoutAsking(event_id=dept.drill),
                db=db_session,
                current_user=await load(db_session, dept.member),
            )

        assert refused.value.status_code == 400
        assert refused.value.detail == "This answer is only for a business meeting."
        assert await _claims(db_session, dept.member) == 0

    async def test_the_route_records_it_for_the_caller(
        self, db_session, dept, clock, outbox
    ):
        await _rsvp(db_session, dept.org, dept.drill, dept.member)

        await declined_training_session_without_asking(
            AttendanceWaiverDeclinedWithoutAsking(event_id=dept.drill),
            db=db_session,
            current_user=await load(db_session, dept.member),
        )
        await _sweep(db_session, [dept.org], INSIDE)

        assert await _bell(db_session, dept.member) == []


class TestAMovedSession:
    """MM7-10: the reminder is keyed on the deadline, so a session that moves
    is reminded about again. The time the first one stated is no longer true."""

    async def _move(self, db, event_id, by):
        await db.execute(
            text(
                "UPDATE events SET start_datetime = :start, end_datetime = :end "
                "WHERE id = :id"
            ),
            {
                "start": DRILL + by,
                "end": DRILL + by + timedelta(hours=2),
                "id": event_id,
            },
        )
        db.expire_all()

    async def test_is_reminded_about_again(self, db_session, dept, clock, outbox):
        week = timedelta(days=7)
        await _rsvp(db_session, dept.org, dept.drill, dept.member)
        await _sweep(db_session, [dept.org], clock.now)
        await self._move(db_session, dept.drill, week)

        early = await _sweep(db_session, [dept.org], clock.now)
        clock.now = INSIDE + week
        due = await _sweep(db_session, [dept.org], clock.now)
        repeat = await _sweep(db_session, [dept.org], clock.now + timedelta(minutes=15))

        assert [r["reminders_sent"] for r in (early, due, repeat)] == [0, 1, 0]
        assert [r["errors"] for r in (early, due, repeat)] == [[], [], []]
        assert len(outbox) == 2
        assert "close Friday, November 27, 2026 at 06:00 PM" in outbox[1].text_body
        stored = await db_session.scalars(
            select(AttendanceWaiverDeclineReminder.deadline_at).order_by(
                AttendanceWaiverDeclineReminder.deadline_at
            )
        )
        assert [d.replace(tzinfo=None) for d in stored] == [
            DRILL.replace(tzinfo=None),
            (DRILL + week).replace(tzinfo=None),
        ]

    async def test_a_later_deadline_policy_is_a_new_deadline(
        self, db_session, dept, clock, outbox
    ):
        await _rsvp(db_session, dept.org, dept.drill, dept.member)
        await _sweep(db_session, [dept.org], clock.now)
        await set_policy(db_session, dept.org, deadline="24h_after_end")

        # 24 hours after a drill that ends at 01:00Z on the 21st.
        clock.now = utc(2026, 11, 21, 12)
        result = await _sweep(db_session, [dept.org], clock.now)

        assert result["reminders_sent"] == 1
        assert await _claims(db_session, dept.member) == 2

    async def test_choosing_not_to_ask_is_an_answer_for_that_time_only(
        self, db_session, dept, clock, outbox
    ):
        week = timedelta(days=7)
        await _rsvp(db_session, dept.org, dept.drill, dept.member)
        await record_declined_without_asking(
            db_session,
            dept.org,
            await load(db_session, dept.member),
            dept.drill,
            TRAINING,
        )
        await self._move(db_session, dept.drill, week)

        clock.now = INSIDE + week
        await _sweep(db_session, [dept.org], clock.now)

        assert len(outbox) == 1

    async def test_the_notice_says_a_new_deadline_is_reminded(
        self, db_session, dept, clock, outbox
    ):
        await _rsvp(db_session, dept.org, dept.drill, dept.member)

        await _sweep(db_session, [dept.org], clock.now)

        assert (
            "You will not be reminded about this training session again unless "
            "its deadline changes." in outbox[0].text_body
        )
