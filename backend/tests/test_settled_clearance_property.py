"""What a departure clearance settled no longer counts against the member.

A line written off or waived leaves the assignment or issuance row open. The
auto-archive check and the overdue-property reminders read those rows, so a
member whose clearance was finished stayed unarchived and kept being asked for
property the department had already let go.
"""

import uuid

import pytest
from sqlalchemy import text

from app.models.inventory import (
    ClearanceLineDisposition,
    DepartureClearanceItem,
    ItemIssuance,
)
from app.models.user import User, UserStatus
from app.services.departure_clearance_service import DepartureClearanceService
from app.services.member_archive_service import check_and_auto_archive
from app.services.property_return_reminder_service import (
    PropertyReturnReminderService,
)
from tests.test_departure_clearance_detail import _clearance, _org_with_member

pytestmark = pytest.mark.integration


async def _dropped(db, user_id: str) -> None:
    await db.execute(
        text("UPDATE users SET status = 'dropped_voluntary' WHERE id = :id"),
        {"id": user_id},
    )
    await db.flush()


async def _finish(db, clearance, org_id: str, user_id: str, disposition: str) -> None:
    service = DepartureClearanceService(db)
    loaded = await service.get_clearance(clearance.id, org_id)
    for line in loaded.line_items:
        _, err = await service.resolve_line_item(
            clearance_item_id=line.id,
            clearance_id=clearance.id,
            organization_id=org_id,
            resolved_by=user_id,
            disposition=disposition,
        )
        assert err is None
    _, err = await service.complete_clearance(
        clearance_id=clearance.id, organization_id=org_id, completed_by=user_id
    )
    assert err is None


@pytest.mark.parametrize("disposition", ["written_off", "waived"])
async def test_reminders_leave_out_what_the_clearance_settled(db_session, disposition):
    org_id, user_id = await _org_with_member(db_session)
    clearance = await _clearance(db_session, org_id, user_id)
    service = PropertyReturnReminderService(db_session)
    before = await service._get_outstanding_items(
        user_id, org_id, include_settled=False
    )
    assert before["count"] == 1

    await _finish(db_session, clearance, org_id, user_id, disposition)

    owed = await service._get_outstanding_items(user_id, org_id, include_settled=False)
    assert owed["count"] == 0
    # The staff list still shows it: the item itself is still assigned.
    staff = await service._get_outstanding_items(user_id, org_id)
    assert staff["count"] == 1


async def _issued_line(db, org_id, user_id, clearance_id, disposition):
    item_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO inventory_items (id, organization_id, name, tracking_type, "
            "quantity, quantity_issued) VALUES (:id, :org, 'Gloves', 'pool', 5, 1)"
        ),
        {"id": item_id, "org": org_id},
    )
    issuance = ItemIssuance(
        organization_id=org_id, item_id=item_id, user_id=user_id, quantity_issued=1
    )
    db.add(issuance)
    await db.flush()
    db.add(
        DepartureClearanceItem(
            clearance_id=clearance_id,
            organization_id=org_id,
            source_type="issuance",
            source_id=issuance.id,
            item_id=item_id,
            item_name="Gloves",
            disposition=disposition,
        )
    )
    await db.flush()


@pytest.mark.parametrize(
    ("disposition", "expected"),
    [
        (ClearanceLineDisposition.WRITTEN_OFF, UserStatus.ARCHIVED),
        (ClearanceLineDisposition.WAIVED, UserStatus.ARCHIVED),
        (ClearanceLineDisposition.PENDING, UserStatus.DROPPED_VOLUNTARY),
    ],
)
async def test_settled_issued_units_do_not_hold_up_the_archive(
    db_session, disposition, expected
):
    org_id, user_id = await _org_with_member(db_session)
    await _dropped(db_session, user_id)
    clearance, err = await DepartureClearanceService(db_session).initiate_clearance(
        user_id=user_id,
        organization_id=org_id,
        initiated_by=user_id,
        departure_type="dropped_voluntary",
    )
    assert err is None
    await _issued_line(db_session, org_id, user_id, clearance.id, disposition)
    await db_session.execute(
        text("UPDATE departure_clearances SET status = 'completed' WHERE id = :id"),
        {"id": clearance.id},
    )
    await db_session.flush()

    await check_and_auto_archive(db_session, user_id, org_id)

    member = await db_session.get(User, user_id, populate_existing=True)
    assert member.status == expected


@pytest.mark.parametrize(
    ("disposition", "owed"),
    [
        (ClearanceLineDisposition.WRITTEN_OFF, 0),
        (ClearanceLineDisposition.WAIVED, 0),
        (ClearanceLineDisposition.PENDING, 1),
    ],
)
async def test_reminders_leave_out_settled_issued_units(db_session, disposition, owed):
    org_id, user_id = await _org_with_member(db_session)
    clearance = await _clearance(db_session, org_id, user_id)
    await _issued_line(db_session, org_id, user_id, clearance.id, disposition)
    service = PropertyReturnReminderService(db_session)

    mine = await service._get_outstanding_items(user_id, org_id, include_settled=False)
    staff = await service._get_outstanding_items(user_id, org_id)

    def issued(result):
        return [i["name"] for i in result["items"] if i["type"] == "issued"]

    assert issued(mine) == ["Gloves"] * owed
    assert issued(staff) == ["Gloves"]
