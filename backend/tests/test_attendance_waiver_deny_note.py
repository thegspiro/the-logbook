"""A denial carries a note (owner decision 2026-11-30).

The decision screen always demanded one, but the server accepted a denial
without a word, so a direct API caller could deny with no reason given.
"""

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
DRILL = utc(2026, 11, 20, 23)


@pytest.fixture(autouse=True)
def _clock(monkeypatch):
    monkeypatch.setattr(engine, "_now", lambda: ASKED)


async def _pending(db):
    org_id = await make_org(db)
    officer_pos = await make_position(db, org_id, "Training Officer")
    member = await load(db, await make_member(db, org_id, "Sam"))
    officer_id = await make_member(db, org_id, "Tina")
    await assign(db, officer_id, officer_pos)
    await set_policy(db, org_id, approver_position_ids=[officer_pos])
    requirement = await make_requirement(db, org_id)
    drill = await make_session(db, org_id, DRILL, link=[requirement])
    request = await AttendanceWaiverService(db).submit(
        org_id, member, drill, None, "Working"
    )
    return org_id, await load(db, officer_id), request


@pytest.mark.parametrize("note", [None, "", "   "])
async def test_a_denial_without_a_note_is_refused(db_session, note):
    org_id, officer, request = await _pending(db_session)
    service = AttendanceWaiverService(db_session)

    with pytest.raises(ValueError, match="Say why the request is denied"):
        await service.deny(org_id, officer, str(request.id), note)

    still = await service.get(org_id, officer, str(request.id))
    assert still.status == AttendanceWaiverStatus.PENDING


async def test_a_denial_with_a_note_keeps_it(db_session):
    org_id, officer, request = await _pending(db_session)

    denied = await AttendanceWaiverService(db_session).deny(
        org_id, officer, str(request.id), "  Drill is mandatory this month  "
    )

    assert denied.status == AttendanceWaiverStatus.DENIED
