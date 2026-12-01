"""An approval that no longer excuses anything gives its waiver back.

Owner decision 2026-11-30: only approvals for sessions that still count
against the member use up their limit. Before, an approval kept counting
after an officer unlinked the session from its requirement, deactivated the
requirement or made the member exempt, so the member's limit was spent on a
session nobody charged them with.
"""

from types import SimpleNamespace

import pytest
from sqlalchemy import text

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
DRILL = utc(2026, 11, 20, 23)
NEXT = utc(2026, 11, 27, 23)


@pytest.fixture(autouse=True)
def _clock(monkeypatch):
    monkeypatch.setattr(engine, "_now", lambda: ASKED)


@pytest.fixture
async def dept(db_session):
    org_id = await make_org(db_session)
    officer_pos = await make_position(db_session, org_id, "Training Officer")
    member_id = await make_member(db_session, org_id, "Sam")
    officer_id = await make_member(db_session, org_id, "Tina")
    await assign(db_session, officer_id, officer_pos)
    await set_policy(db_session, org_id, cap=3, approver_position_ids=[officer_pos])
    requirement = await make_requirement(db_session, org_id)
    drill = await make_session(db_session, org_id, DRILL, link=[requirement])
    nxt = await make_session(db_session, org_id, NEXT, link=[requirement])
    member = await load(db_session, member_id)
    service = AttendanceWaiverService(db_session)
    request = await service.submit(org_id, member, drill, None, "Working")
    await service.approve(org_id, await load(db_session, officer_id), request.id)
    return SimpleNamespace(
        org=org_id, member_id=member_id, drill=drill, next=nxt, req=requirement
    )


async def _used(db, dept):
    member = await load(db, dept.member_id)
    answer = await AttendanceWaiverService(db).eligibility(dept.org, member, dept.next)
    return answer.cap_used


async def test_an_approval_that_still_excuses_counts(db_session, dept):
    assert await _used(db_session, dept) == 1


async def test_unlinking_the_session_gives_it_back(db_session, dept):
    await db_session.execute(
        text(
            "DELETE tsr FROM training_session_requirements tsr "
            "JOIN training_sessions ts ON ts.id = tsr.session_id "
            "WHERE ts.event_id = :e"
        ),
        {"e": dept.drill},
    )
    assert await _used(db_session, dept) == 0


async def test_making_the_member_exempt_gives_it_back(db_session, dept):
    await db_session.execute(
        text("UPDATE users SET compliance_exempt = 1 WHERE id = :id"),
        {"id": dept.member_id},
    )
    member = await load(db_session, dept.member_id)
    used = await AttendanceWaiverService(db_session)._approved_dates(
        dept.org, member.id, lock=False
    )
    assert used == []


async def test_deactivating_the_requirement_gives_it_back(db_session, dept):
    other = await make_requirement(db_session, dept.org)
    await db_session.execute(
        text(
            "UPDATE training_session_requirements tsr "
            "JOIN training_sessions ts ON ts.id = tsr.session_id "
            "SET tsr.requirement_id = :other WHERE ts.event_id = :e"
        ),
        {"other": other.id, "e": dept.next},
    )
    await db_session.execute(
        text("UPDATE training_requirements SET active = 0 WHERE id = :id"),
        {"id": dept.req.id},
    )
    assert await _used(db_session, dept) == 0


class TestTheCountReadsAFixedNumberOfTimes:
    """Review finding on #4833: the check ran several reads per approval."""

    async def _statements(self, db, dept):
        from sqlalchemy import event as sa_event

        engine_ = db.bind.sync_engine
        seen = []

        def count(*_args, **_kwargs):
            seen.append(1)

        sa_event.listen(engine_, "before_cursor_execute", count)
        try:
            dates = await AttendanceWaiverService(db)._approved_dates(
                dept.org, dept.member_id, lock=False
            )
        finally:
            sa_event.remove(engine_, "before_cursor_execute", count)
        return len(dates), len(seen)

    async def test_more_approvals_take_no_more_reads(self, db_session, dept):
        one, reads_for_one = await self._statements(db_session, dept)
        for day in (4, 11):
            extra = await make_session(
                db_session, dept.org, utc(2026, 12, day, 23), link=[dept.req]
            )
            await db_session.execute(
                text(
                    "INSERT INTO attendance_waiver_requests (id, organization_id, "
                    "user_id, event_id, workflow, status, session_date, "
                    "event_title_snapshot, event_start_snapshot) "
                    "SELECT :id, organization_id, user_id, :event, workflow, "
                    "status, :day, event_title_snapshot, event_start_snapshot "
                    "FROM attendance_waiver_requests WHERE event_id = :drill"
                ),
                {
                    "id": f"extra-{day}-{dept.drill[:20]}",
                    "event": extra,
                    "day": f"2026-12-{day:02d}",
                    "drill": dept.drill,
                },
            )
        three, reads_for_three = await self._statements(db_session, dept)
        assert (one, three) == (1, 3)
        assert reads_for_three == reads_for_one
