"""Reading someone else's waiver request is audited (owner decision 2026-11-30).

A request's reason, notes and answers can be medical. When a decider's list or
the request's page shows them for another member, one access event names the
requests read, never their text, as leave reads do (HIPAA §164.312(b)). A
member reading their own request is not logged, and neither is a decision's
response, which its own audit event covers.
"""

import json
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.api.v1.endpoints.attendance_waiver_requests import (
    approve_attendance_waiver_request,
    get_attendance_waiver_request,
    list_attendance_waiver_requests,
)
from app.models.audit import AuditLog
from app.schemas.attendance_waiver import AttendanceWaiverDecision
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

NOW = utc(2026, 11, 13, 15)
DRILL = utc(2026, 11, 20, 23)
REASON = "Knee surgery"
EVENT = "attendance_waiver_requests_read"


@pytest.fixture(autouse=True)
def _clock(monkeypatch):
    monkeypatch.setattr(engine, "_now", lambda: NOW)


@pytest.fixture
async def dept(db_session):
    org_id = await make_org(db_session)
    officer_pos = await make_position(db_session, org_id, "Training Officer")
    member = await make_member(db_session, org_id, "Sam")
    officer = await make_member(db_session, org_id, "Tina")
    await assign(db_session, officer, officer_pos)
    await set_policy(db_session, org_id, approver_position_ids=[officer_pos])
    requirement = await make_requirement(db_session, org_id)
    drill = await make_session(db_session, org_id, DRILL, link=[requirement])
    member_user = await load(db_session, member)
    request = await AttendanceWaiverService(db_session).submit(
        org_id, member_user, drill, None, REASON
    )
    await db_session.flush()
    return SimpleNamespace(
        org=org_id,
        member=member_user,
        officer=await load(db_session, officer),
        request=request,
    )


async def _reads(db):
    rows = (
        (await db.execute(select(AuditLog).where(AuditLog.event_type == EVENT)))
        .scalars()
        .all()
    )
    out = []
    for row in rows:
        data = row.event_data
        out.append((row.user_id, json.loads(data) if isinstance(data, str) else data))
    return out


async def test_a_decider_opening_a_request_is_logged(db_session, dept):
    body = await get_attendance_waiver_request(
        str(dept.request.id), db=db_session, current_user=dept.officer
    )

    assert body.reason == REASON
    ((who, data),) = await _reads(db_session)
    assert who == str(dept.officer.id)
    assert data["request_ids"] == [str(dept.request.id)]
    assert data["workflow"] == "training_session"
    assert REASON not in json.dumps(data)


async def test_a_deciders_list_is_logged(db_session, dept):
    page = await list_attendance_waiver_requests(
        status_filter=None,
        state=None,
        series=None,
        skip=0,
        limit=50,
        db=db_session,
        current_user=dept.officer,
    )

    assert [i.id for i in page.items] == [str(dept.request.id)]
    ((_, data),) = await _reads(db_session)
    assert data["record_count"] == 1


async def test_the_member_reading_their_own_request_is_not_logged(db_session, dept):
    await get_attendance_waiver_request(
        str(dept.request.id), db=db_session, current_user=dept.member
    )
    assert await _reads(db_session) == []


async def test_a_decisions_response_is_not_a_read(db_session, dept):
    await approve_attendance_waiver_request(
        str(dept.request.id),
        body=AttendanceWaiverDecision(note=None),
        db=db_session,
        current_user=dept.officer,
    )
    assert await _reads(db_session) == []
