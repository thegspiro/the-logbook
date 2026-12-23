"""A member on leave for an event is shown "On leave" and not reminded.

Owner decisions 2026-11-30 and 2026-12-01: for a training session or business
meeting, a member on an active leave of absence that day, or (for a training
session) under an active training waiver that is blanket or names every
requirement the session counts toward (owner decision 2026-12-16), is shown
"On leave" rather than asked to RSVP, and RSVP reminders skip them. Derived,
never stored. The rule is the waiver card's (attendance_waiver_service).
"""

import uuid
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select

from app.api.v1.endpoints.events import _list_items, get_event
from app.models.event import Event, EventRSVP, EventType, RSVPStatus
from app.models.notification import NotificationLog
from app.models.training import TrainingWaiver, TrainingWaiverType
from app.models.user import MemberLeaveOfAbsence
from app.services import scheduled_tasks
from app.services.email_service import EmailService
from app.services.event_leave import as_leave_event, on_leave_by_event
from app.services.event_service import EventService
from tests.waiver_request_support import (
    load,
    make_meeting_event,
    make_member,
    make_org,
    make_requirement,
    make_session,
    utc,
)

pytestmark = pytest.mark.integration

# 18:00 in New York on 20 November.
DRILL = utc(2026, 11, 20, 23)
DAY = date(2026, 11, 20)


@pytest.fixture
async def dept(db_session):
    org_id = await make_org(db_session)
    member = await make_member(db_session, org_id, "Sam")
    other = await make_member(db_session, org_id, "Ollie")
    drills = await make_requirement(db_session, org_id, name="Drills")
    other_req = await make_requirement(db_session, org_id, name="EMS")
    drill = await make_session(db_session, org_id, DRILL, link=[drills])
    meeting = await make_meeting_event(db_session, org_id, DRILL)
    social = await make_session(
        db_session, org_id, DRILL, event_type=EventType.SOCIAL, title="Picnic"
    )
    await db_session.flush()
    return SimpleNamespace(
        org=org_id,
        member=member,
        other=other,
        drills=drills,
        other_req=other_req,
        drill=drill,
        meeting=meeting,
        social=social,
    )


def _leave(dept, start=DAY, end=DAY, active=True):
    return MemberLeaveOfAbsence(
        id=str(uuid.uuid4()),
        organization_id=dept.org,
        user_id=dept.member,
        start_date=start,
        end_date=end,
        active=active,
    )


def _waiver(dept, requirement_ids):
    return TrainingWaiver(
        id=str(uuid.uuid4()),
        organization_id=dept.org,
        user_id=dept.member,
        waiver_type=TrainingWaiverType.MEDICAL,
        start_date=DAY,
        end_date=DAY,
        requirement_ids=requirement_ids,
        active=True,
    )


async def _away(db, dept):
    events = [
        as_leave_event(await db.get(Event, e))
        for e in (dept.drill, dept.meeting, dept.social)
    ]
    by_event = await on_leave_by_event(db, dept.org, [dept.member, dept.other], events)
    return {
        name: by_event.get(eid, set())
        for name, eid in (
            ("drill", dept.drill),
            ("meeting", dept.meeting),
            ("social", dept.social),
        )
    }


def _rsvp(dept, event_id, status):
    return EventRSVP(
        id=str(uuid.uuid4()),
        organization_id=dept.org,
        event_id=event_id,
        user_id=dept.member,
        status=status,
    )


class TestTheRule:
    async def test_a_leave_covers_sessions_and_meetings_only(self, db_session, dept):
        db_session.add(_leave(dept))
        await db_session.flush()

        away = await _away(db_session, dept)

        assert away == {
            "drill": {dept.member},
            "meeting": {dept.member},
            "social": set(),
        }

    async def test_a_leave_on_other_days_or_inactive_covers_nothing(
        self, db_session, dept
    ):
        db_session.add(_leave(dept, start=date(2026, 11, 21), end=date(2026, 11, 30)))
        db_session.add(_leave(dept, active=False))
        await db_session.flush()

        away = await _away(db_session, dept)

        assert away == {"drill": set(), "meeting": set(), "social": set()}

    async def test_a_blanket_training_waiver_covers_sessions_not_meetings(
        self, db_session, dept
    ):
        db_session.add(_waiver(dept, None))
        await db_session.flush()

        away = await _away(db_session, dept)

        assert away["drill"] == {dept.member}
        assert away["meeting"] == set()

    async def test_a_waiver_naming_the_sessions_requirement_counts(
        self, db_session, dept
    ):
        db_session.add(_waiver(dept, [str(dept.drills.id)]))
        await db_session.flush()

        assert (await _away(db_session, dept))["drill"] == {dept.member}

    async def test_a_waiver_naming_another_requirement_does_not(self, db_session, dept):
        db_session.add(_waiver(dept, [str(dept.other_req.id)]))
        await db_session.flush()

        assert (await _away(db_session, dept))["drill"] == set()

    async def test_a_waiver_must_name_every_requirement_the_session_counts_toward(
        self, db_session, dept
    ):
        """Owner decision 2026-12-16: the waiver card's rule. One of two is
        not leave, because the card still offers to excuse the member."""
        both = await make_session(
            db_session,
            dept.org,
            DRILL,
            link=[dept.drills, dept.other_req],
            title="Drill and EMS",
        )
        event = as_leave_event(await db_session.get(Event, both))
        db_session.add(_waiver(dept, [str(dept.drills.id)]))
        await db_session.flush()

        assert (
            await on_leave_by_event(db_session, dept.org, [dept.member], [event]) == {}
        )

        db_session.add(_waiver(dept, [str(dept.drills.id), str(dept.other_req.id)]))
        await db_session.flush()

        assert await on_leave_by_event(
            db_session, dept.org, [dept.member], [event]
        ) == {both: {dept.member}}

    async def test_a_requirement_that_does_not_grade_the_member_is_not_needed(
        self, db_session, dept
    ):
        officers_only = await make_requirement(
            db_session, dept.org, name="Officers", applies_to_all=False
        )
        both = await make_session(
            db_session,
            dept.org,
            DRILL,
            link=[dept.drills, officers_only],
            title="Drill for all",
        )
        event = as_leave_event(await db_session.get(Event, both))
        db_session.add(_waiver(dept, [str(dept.drills.id)]))
        await db_session.flush()

        assert await on_leave_by_event(
            db_session, dept.org, [dept.member], [event]
        ) == {both: {dept.member}}


class TestTheScreens:
    async def test_the_list_and_detail_flag_the_member_on_leave(self, db_session, dept):
        db_session.add(_leave(dept))
        await db_session.flush()
        member = await load(db_session, dept.member)

        rows = await EventService(db_session).list_events(
            organization_id=dept.org, user_id=dept.member
        )
        items = await _list_items(db_session, dept.org, rows, str(dept.member))
        flagged = {str(i.id): i.user_on_leave for i in items}
        detail = await get_event(
            uuid.UUID(dept.meeting), db=db_session, current_user=member
        )

        assert flagged[dept.drill] is True
        assert flagged[dept.meeting] is True
        assert flagged[dept.social] is False
        assert detail.user_on_leave is True
        # Derived, never stored: no RSVP was written for the member.
        assert detail.user_rsvp_status is None

    async def test_nobody_else_is_flagged(self, db_session, dept):
        db_session.add(_leave(dept))
        await db_session.flush()

        rows = await EventService(db_session).list_events(
            organization_id=dept.org, user_id=dept.other
        )
        items = await _list_items(db_session, dept.org, rows, str(dept.other))

        assert not any(i.user_on_leave for i in items)


class TestReminders:
    @pytest.fixture(autouse=True)
    def _before_the_events(self, monkeypatch):
        """The sessions are on fixed dates, and a reminder is refused once its
        event is over; who is reminded is what these tests are about."""
        monkeypatch.setattr(EventService, "_is_over", lambda _self, _event: False)

    async def test_manual_reminders_skip_the_member_on_leave(self, db_session, dept):
        db_session.add(_leave(dept))
        await db_session.flush()
        service = EventService(db_session)

        for kind in ("non_respondents", "all"):
            ids, error = await service.send_event_reminders(
                uuid.UUID(dept.drill), dept.org, kind
            )
            assert error is None
            assert dept.member not in ids
            assert dept.other in ids

    async def test_the_all_reminder_still_reaches_them_if_they_answered_going(
        self, db_session, dept
    ):
        db_session.add(_leave(dept))
        db_session.add(_rsvp(dept, dept.drill, RSVPStatus.GOING))
        await db_session.flush()
        service = EventService(db_session)

        everyone, _ = await service.send_event_reminders(
            uuid.UUID(dept.drill), dept.org, "all"
        )
        nudged, _ = await service.send_event_reminders(
            uuid.UUID(dept.drill), dept.org, "non_respondents"
        )

        assert dept.member in everyone
        assert dept.member not in nudged

    async def test_a_social_event_still_reminds_them(self, db_session, dept):
        db_session.add(_leave(dept))
        await db_session.flush()

        ids, _ = await EventService(db_session).send_event_reminders(
            uuid.UUID(dept.social), dept.org, "all"
        )

        assert dept.member in ids


class TestScheduledReminders:
    async def test_the_all_audience_skips_the_member_on_leave(self, db_session, dept):
        recipients = await self._run_all_audience(db_session, dept, answer=None)
        assert dept.member not in recipients
        assert dept.other in recipients

    async def test_the_all_audience_reminds_them_if_they_answered_going(
        self, db_session, dept
    ):
        recipients = await self._run_all_audience(
            db_session, dept, answer=RSVPStatus.GOING
        )
        assert dept.member in recipients
        assert dept.other in recipients

    async def test_the_all_audience_skips_a_member_who_answered_not_going(
        self, db_session, dept
    ):
        """Owner decision 2026-12-22 (EV2-103). The member who declined is not
        the one on leave, so leave cannot be what drops them."""
        recipients = await self._run_all_audience(
            db_session, dept, answer=None, other_answer=RSVPStatus.NOT_GOING
        )
        assert dept.other not in recipients

    async def test_the_all_audience_still_reminds_a_member_who_answered_maybe(
        self, db_session, dept
    ):
        recipients = await self._run_all_audience(
            db_session, dept, answer=None, other_answer=RSVPStatus.MAYBE
        )
        assert dept.other in recipients

    @staticmethod
    async def _run_all_audience(db_session, dept, answer, other_answer=None):

        now = datetime.now(timezone.utc)
        event = Event(
            id=str(uuid.uuid4()),
            organization_id=dept.org,
            title="Monthly Meeting",
            event_type=EventType.BUSINESS_MEETING,
            start_datetime=now + timedelta(hours=2),
            end_datetime=now + timedelta(hours=4),
            send_reminders=True,
            reminder_schedule=[3],
            reminder_target="all",
        )
        db_session.add(event)
        # A leave around today, whatever the department's date is just now.
        today = now.date()
        db_session.add(
            _leave(dept, start=today - timedelta(days=2), end=today + timedelta(days=2))
        )
        if answer is not None:
            db_session.add(_rsvp(dept, event.id, answer))
        if other_answer is not None:
            other = _rsvp(dept, event.id, other_answer)
            other.user_id = dept.other
            db_session.add(other)
        await db_session.commit()

        with patch.object(
            EmailService, "send_event_reminder", AsyncMock(return_value=True)
        ):
            await scheduled_tasks.run_event_reminders(db_session)

        recipients = set(
            (
                await db_session.execute(
                    select(NotificationLog.recipient_id).where(
                        NotificationLog.organization_id == dept.org
                    )
                )
            )
            .scalars()
            .all()
        )
        return recipients
