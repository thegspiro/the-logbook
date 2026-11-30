"""A request past the moment it closes undecided cannot be acted on.

The hourly sweep marks it expired, but until it ran a request whose page
already said it had closed could still be approved, denied, questioned,
answered or confirmed (waiver review 2026-11-30). ``expires_at_for`` is the
moment; ``_refuse_if_overdue`` holds every action to it and ``describe``
stops offering them.
"""

from datetime import timedelta
from types import SimpleNamespace

import pytest

from app.models.attendance_waiver import AttendanceWaiverStatus
from app.services import attendance_waiver_service as engine
from app.services.attendance_waiver_service import AttendanceWaiverService
from tests.waiver_request_support import (
    assign,
    load,
    make_member,
    make_org,
    make_position,
    make_requirement,
    make_session,
    set_policy,
    utc,
)

pytestmark = pytest.mark.integration

ASKED = utc(2026, 11, 13, 15)
# 18:00 on 20 November in New York; a two-hour drill.
DRILL = utc(2026, 11, 20, 23)
# The end of 27 November in New York: the request closes undecided.
CLOSES = utc(2026, 11, 28, 5)


class Clock:
    def __init__(self):
        self.now = ASKED


@pytest.fixture
def clock(monkeypatch):
    c = Clock()
    monkeypatch.setattr(engine, "_now", lambda: c.now)
    return c


@pytest.fixture
async def dept(db_session, clock):
    org_id = await make_org(db_session)
    officer_pos = await make_position(db_session, org_id, "Training Officer")
    member = await make_member(db_session, org_id, "Sam")
    officer = await make_member(db_session, org_id, "Tina")
    await assign(db_session, officer, officer_pos)
    await set_policy(db_session, org_id, approver_position_ids=[officer_pos])
    requirement = await make_requirement(db_session, org_id)
    drill = await make_session(db_session, org_id, DRILL, link=[requirement])
    await db_session.flush()
    member_user = await load(db_session, member)
    request = await AttendanceWaiverService(db_session).submit(
        org_id, member_user, drill, None, "Working"
    )
    return SimpleNamespace(
        org=org_id,
        member=member_user,
        officer=await load(db_session, officer),
        request=request,
    )


def _svc(db):
    return AttendanceWaiverService(db)


class TestPastTheCloseTime:
    @pytest.mark.parametrize("decision", ["approve", "deny"])
    async def test_cannot_be_decided(self, db_session, dept, clock, decision):
        clock.now = CLOSES
        with pytest.raises(ValueError, match="closed undecided"):
            await getattr(_svc(db_session), decision)(
                dept.org, dept.officer, str(dept.request.id), "Late"
            )

    async def test_cannot_be_questioned(self, db_session, dept, clock):
        clock.now = CLOSES
        with pytest.raises(ValueError, match="closed undecided"):
            await _svc(db_session).request_info(
                dept.org, dept.officer, str(dept.request.id), "Which shift?"
            )

    async def test_cannot_be_answered(self, db_session, dept, clock):
        await _svc(db_session).request_info(
            dept.org, dept.officer, str(dept.request.id), "Which shift?"
        )
        clock.now = CLOSES
        with pytest.raises(ValueError, match="closed undecided"):
            await _svc(db_session).respond(
                dept.org, dept.member, str(dept.request.id), "B shift"
            )

    async def test_offers_nothing_to_act_on(self, db_session, dept, clock):
        clock.now = CLOSES
        svc = _svc(db_session)
        for viewer in (dept.officer, dept.member):
            request = await svc.get(dept.org, viewer, str(dept.request.id))
            (body,) = await svc.describe(dept.org, viewer, [request])
            assert body["can_decide"] is False
            assert body["can_request_info"] is False
            assert body["can_respond"] is False


class TestJustBeforeIt:
    async def test_can_still_be_approved(self, db_session, dept, clock):
        clock.now = CLOSES - timedelta(minutes=1)
        svc = _svc(db_session)
        request = await svc.get(dept.org, dept.officer, str(dept.request.id))
        (body,) = await svc.describe(dept.org, dept.officer, [request])
        assert body["can_decide"] is True

        approved = await svc.approve(dept.org, dept.officer, str(dept.request.id))
        assert approved.status == AttendanceWaiverStatus.APPROVED
