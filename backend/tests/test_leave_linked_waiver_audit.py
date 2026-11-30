"""The waiver a leave of absence creates is audited like an officer's.

Creating, changing and ending a leave changes its linked training waiver,
and those changes wrote no training_waiver_* entry, so a search of the trail
for the waiver's id missed them (waiver review 2026-11-30).
"""

from datetime import date

import pytest
from sqlalchemy import select

from app.models.audit import AuditLog
from app.services.member_leave_service import MemberLeaveService
from tests.waiver_request_support import make_member, make_org

pytestmark = pytest.mark.integration


async def _trail(db, waiver_id):
    rows = await db.execute(
        select(AuditLog)
        .where(AuditLog.event_type.like("training_waiver_%"))
        .order_by(AuditLog.id)
    )
    return [
        r
        for r in rows.scalars().all()
        if (r.event_data or {}).get("waiver_id") == waiver_id
    ]


async def test_create_change_and_end_are_in_the_trail(db_session):
    org_id = await make_org(db_session)
    member = await make_member(db_session, org_id, "Sam")
    officer = await make_member(db_session, org_id, "Tina")
    service = MemberLeaveService(db_session)

    leave = await service.create_leave(
        organization_id=org_id,
        user_id=member,
        leave_type="medical",
        start_date=date(2026, 12, 1),
        end_date=date(2026, 12, 31),
        reason="Knee surgery",
        granted_by=officer,
    )
    waiver_id = leave.linked_training_waiver_id
    await service.update_leave(org_id, str(leave.id), end_date=date(2027, 1, 31))
    await service.deactivate_leave(org_id, str(leave.id))

    entries = await _trail(db_session, waiver_id)
    assert [e.event_type for e in entries] == [
        "training_waiver_created",
        "training_waiver_updated",
        "training_waiver_deactivated",
    ]
    for entry in entries:
        assert entry.organization_id == org_id
        assert entry.event_data["member_id"] == member
        assert entry.event_data["source"] == "leave_of_absence"
        assert "Knee" not in str(entry.event_data)
    assert entries[1].event_data["changed_fields"] == ["end_date"]
