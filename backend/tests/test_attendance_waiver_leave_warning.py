"""A member already on leave is warned, not refused (owner decision, 2026-11-30).

A training session on leave still counts against the member under the
grader's month rule, so a request may still matter: the eligibility answer
stays ``allowed`` and carries ``on_leave`` and a warning that asking may use a
waiver from the department's limit. A leave of absence covering the session's
day counts, and so does a training waiver covering every requirement the
session counts toward. The decline reminder is not sent to such a member.
A business meeting on leave is still refused: the meeting tally excludes it.
"""

from datetime import date, timedelta
from types import SimpleNamespace

import pytest

from app.core.utils import generate_uuid
from app.models.attendance_waiver import AttendanceWaiverWorkflow
from app.models.event import EventRSVP, RSVPStatus
from app.models.training import TrainingWaiver
from app.models.user import MemberLeaveOfAbsence
from app.schemas.attendance_waiver import AttendanceWaiverEligibilityResponse
from app.services import attendance_waiver_service as engine
from app.services.attendance_waiver_decline_reminders import (
    AttendanceWaiverDeclineReminders,
)
from app.services.attendance_waiver_service import AttendanceWaiverService
from tests.waiver_request_support import (
    make_meeting_event,
    make_member,
    make_org,
    make_requirement,
    make_session,
    set_meeting_policy,
    set_policy,
    utc,
)

pytestmark = pytest.mark.integration

NOW = utc(2026, 11, 20, 12)
DRILL = utc(2026, 11, 20, 23)
DRILL_DAY = date(2026, 11, 20)


@pytest.fixture(autouse=True)
def _clock(monkeypatch):
    monkeypatch.setattr(engine, "_now", lambda: NOW)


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
    await set_policy(db_session, org_id, cap=3)
    member = await make_member(db_session, org_id, "Sam")
    hours = await make_requirement(db_session, org_id, name="Drill hours")
    other = await make_requirement(db_session, org_id, name="Other drills")
    drill = await make_session(
        db_session, org_id, DRILL, link=[hours], title="Hose Drill"
    )
    await db_session.flush()
    return SimpleNamespace(
        org=org_id, member=member, drill=drill, hours=hours, other=other
    )


def _leave(org_id, user_id, start=DRILL_DAY, end=DRILL_DAY, active=True):
    return MemberLeaveOfAbsence(
        id=generate_uuid(),
        organization_id=org_id,
        user_id=user_id,
        start_date=start,
        end_date=end,
        active=active,
    )


def _waiver(org_id, user_id, requirement_ids, start=DRILL_DAY, end=DRILL_DAY):
    return TrainingWaiver(
        id=generate_uuid(),
        organization_id=org_id,
        user_id=user_id,
        start_date=start,
        end_date=end,
        requirement_ids=requirement_ids,
        active=True,
    )


async def _eligibility(db, dept, workflow=AttendanceWaiverWorkflow.TRAINING_SESSION):
    service = AttendanceWaiverService(db, workflow)
    member = await service._member(dept.org, dept.member)
    return await service.eligibility(dept.org, member, dept.drill)


class TestTheWarning:
    async def test_a_leave_covering_the_day_warns_but_allows(self, db_session, dept):
        db_session.add(_leave(dept.org, dept.member))
        await db_session.flush()

        answer = await _eligibility(db_session, dept)

        assert answer.allowed is True
        assert answer.on_leave is True
        assert answer.leave_notice == (
            "You are already on an approved leave of absence for this training "
            "session. Asking to be excused may count against your limit of 3 "
            "waivers in 2026."
        )
        response = AttendanceWaiverEligibilityResponse(**answer.as_response())
        assert response.on_leave is True
        assert response.leave_notice == answer.leave_notice

    async def test_without_a_cap_the_limit_is_not_mentioned(self, db_session, dept):
        await set_policy(db_session, dept.org)
        db_session.add(_leave(dept.org, dept.member))
        await db_session.flush()

        answer = await _eligibility(db_session, dept)

        assert answer.leave_notice == (
            "You are already on an approved leave of absence for this training "
            "session."
        )

    async def test_no_leave_no_warning(self, db_session, dept):
        answer = await _eligibility(db_session, dept)
        assert answer.allowed is True
        assert answer.on_leave is False
        assert answer.leave_notice is None

    async def test_a_leave_on_other_days_does_not_warn(self, db_session, dept):
        db_session.add(
            _leave(
                dept.org,
                dept.member,
                start=DRILL_DAY + timedelta(days=1),
                end=DRILL_DAY + timedelta(days=9),
            )
        )
        db_session.add(_leave(dept.org, dept.member, active=False))
        await db_session.flush()

        assert (await _eligibility(db_session, dept)).on_leave is False

    async def test_a_waiver_of_every_requirement_warns(self, db_session, dept):
        db_session.add(_waiver(dept.org, dept.member, None))
        await db_session.flush()

        answer = await _eligibility(db_session, dept)
        assert answer.on_leave is True
        # Not a leave: a medical waiver, say. Worded as what it is.
        assert answer.leave_notice == (
            "A training waiver already covers this training session. Asking to "
            "be excused may count against your limit of 3 waivers in 2026."
        )

    async def test_a_waiver_of_the_counting_requirement_warns(self, db_session, dept):
        db_session.add(_waiver(dept.org, dept.member, [str(dept.hours.id)]))
        await db_session.flush()

        assert (await _eligibility(db_session, dept)).on_leave is True

    async def test_a_waiver_of_another_requirement_does_not(self, db_session, dept):
        db_session.add(_waiver(dept.org, dept.member, [str(dept.other.id)]))
        await db_session.flush()

        assert (await _eligibility(db_session, dept)).on_leave is False

    async def test_a_refused_request_carries_no_warning(self, db_session, dept):
        db_session.add(_leave(dept.org, dept.member))
        await set_policy(db_session, dept.org, enabled=False)
        await db_session.flush()

        answer = await _eligibility(db_session, dept)
        assert answer.allowed is False
        assert answer.on_leave is False

    async def test_a_meeting_on_leave_is_still_refused(self, db_session, dept):
        await set_meeting_policy(db_session, dept.org)
        meeting = await make_meeting_event(db_session, dept.org, DRILL)
        db_session.add(_leave(dept.org, dept.member))
        await db_session.flush()

        service = AttendanceWaiverService(
            db_session, AttendanceWaiverWorkflow.BUSINESS_MEETING
        )
        member = await service._member(dept.org, dept.member)
        answer = await service.eligibility(dept.org, member, meeting)
        assert answer.allowed is False
        assert answer.refusal_code == "on_leave"


class TestNoDeclineReminder:
    async def test_a_decliner_on_leave_is_not_reminded(self, db_session, dept, outbox):
        db_session.add(
            EventRSVP(
                id=generate_uuid(),
                organization_id=dept.org,
                event_id=dept.drill,
                user_id=dept.member,
                status=RSVPStatus.NOT_GOING,
            )
        )
        db_session.add(_leave(dept.org, dept.member))
        await db_session.flush()

        summary = await AttendanceWaiverDeclineReminders(db_session).sweep(
            now=NOW, organization_ids=[dept.org]
        )
        assert summary["reminders_sent"] == 0
        assert outbox == []

    async def test_the_same_decliner_off_leave_is_reminded(
        self, db_session, dept, outbox
    ):
        db_session.add(
            EventRSVP(
                id=generate_uuid(),
                organization_id=dept.org,
                event_id=dept.drill,
                user_id=dept.member,
                status=RSVPStatus.NOT_GOING,
            )
        )
        await db_session.flush()

        summary = await AttendanceWaiverDeclineReminders(db_session).sweep(
            now=NOW, organization_ids=[dept.org]
        )
        assert summary["reminders_sent"] == 1


class TestReadsOnce:
    async def test_the_counting_requirements_are_read_once(
        self, db_session, dept, monkeypatch
    ):
        # Review finding on #4833: the leave check read them a second time.
        db_session.add(_waiver(dept.org, dept.member, [str(dept.hours.id)]))
        await db_session.flush()
        calls = []
        real = AttendanceWaiverService._counting_requirements

        async def spy(self, *args, **kwargs):
            calls.append(args)
            return await real(self, *args, **kwargs)

        monkeypatch.setattr(AttendanceWaiverService, "_counting_requirements", spy)

        answer = await _eligibility(db_session, dept)

        assert answer.on_leave is True
        assert len(calls) == 1
