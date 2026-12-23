"""What an item's own record says about who has it and what was done to it.

The history lost the handing-over once gear came back, a status only a loan can
give could be set by hand, a "returned damaged" item could go back on the shelf,
and an exposure's pending decontamination could never be closed.
"""

import uuid
from datetime import date
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.api.v1.endpoints.inventory import complete_exposure_decon
from app.models.inventory import (
    DepartureClearanceItem,
    InventoryItem,
    ItemCondition,
    ItemStatus,
    NFPAExposureRecord,
    TrackingType,
)
from app.models.operational_rank import OperationalRank
from app.models.user import Organization, Position, User
from app.schemas.inventory import NFPAExposureDeconComplete
from app.services.departure_clearance_service import DepartureClearanceService
from app.services.inventory_service import InventoryService

pytestmark = [pytest.mark.integration]


@pytest.fixture
async def gear(db_session):
    org = Organization(name="Gear FD", slug=f"cw-{uuid.uuid4().hex[:8]}")
    db_session.add(org)
    await db_session.flush()
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"cw{uuid.uuid4().hex[:6]}",
        first_name="Dana",
        last_name="Reyes",
        email=f"{uuid.uuid4().hex[:8]}@test.com",
        password_hash="hashed",
    )
    item = InventoryItem(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Helmet",
        tracking_type=TrackingType.INDIVIDUAL,
        status=ItemStatus.AVAILABLE,
        condition=ItemCondition.GOOD,
        quantity=1,
        active=True,
    )
    db_session.add_all([user, item])
    await db_session.flush()
    return SimpleNamespace(org=org.id, user=user.id, item=item.id)


async def _assign(db, gear):
    _, err = await InventoryService(db).assign_item_to_user(
        item_id=gear.item,
        user_id=gear.user,
        organization_id=gear.org,
        assigned_by=gear.user,
    )
    assert err is None


async def test_a_returned_assignment_still_says_who_it_was_given_to(db_session, gear):
    await _assign(db_session, gear)
    service = InventoryService(db_session)
    await service.unassign_item(
        item_id=gear.item, organization_id=gear.org, returned_by=gear.user
    )

    events = await service.get_item_history(gear.item, gear.org)

    assert sorted(e["summary"] for e in events) == [
        "Assigned to Dana Reyes",
        "Returned by Dana Reyes",
    ]


@pytest.mark.parametrize("status", ["checked_out", "assigned"])
async def test_a_holding_status_cannot_be_set_by_hand(db_session, gear, status):
    updated, err = await InventoryService(db_session).update_item(
        item_id=gear.item,
        organization_id=gear.org,
        update_data={"status": status, "assigned_to_user_id": gear.user},
    )

    assert updated is None
    assert "by giving it to a member" in err


async def test_returned_damaged_cannot_be_recorded_in_good_condition(db_session, gear):
    await _assign(db_session, gear)
    service = DepartureClearanceService(db_session)
    clearance, _ = await service.initiate_clearance(
        user_id=gear.user,
        organization_id=gear.org,
        initiated_by=gear.user,
        departure_type="dropped_voluntary",
        return_deadline_days=14,
        notes=None,
    )
    line_id = await db_session.scalar(
        select(DepartureClearanceItem.id).where(
            DepartureClearanceItem.clearance_id == clearance.id
        )
    )

    line, err = await service.resolve_line_item(
        clearance_id=clearance.id,
        clearance_item_id=line_id,
        organization_id=gear.org,
        resolved_by=gear.user,
        disposition="returned_damaged",
        return_condition="good",
    )

    assert line is None
    assert err == "An item returned damaged cannot be recorded in good condition."


async def test_a_request_restriction_is_named(db_session, gear):
    item = await db_session.get(InventoryItem, gear.item)
    item.min_rank_order = 5
    item.restricted_to_positions = ["qm-test", "gone"]
    db_session.add_all(
        [
            OperationalRank(
                organization_id=gear.org,
                rank_code=code,
                display_name=name,
                sort_order=order,
            )
            for code, name, order in [
                ("chief-t", "Chief", 1),
                ("capt-t", "Captain", 5),
                ("ff-t", "Firefighter", 9),
            ]
        ]
    )
    db_session.add(
        Position(organization_id=gear.org, slug="qm-test", name="Quartermaster")
    )
    await db_session.flush()

    names = await InventoryService(db_session).restriction_namer(gear.org, [item])

    assert names(item) == {
        "min_rank_name": "Captain",
        "restricted_position_names": ["Quartermaster", "gone"],
    }


async def _exposure(db, gear, **kwargs):
    record = NFPAExposureRecord(
        id=str(uuid.uuid4()),
        item_id=gear.item,
        organization_id=gear.org,
        exposure_type="structure_fire",
        exposure_date=date(2026, 1, 10),
        **{"decon_required": True, "decon_completed": False, **kwargs},
    )
    db.add(record)
    await db.flush()
    return record.id


async def _complete(db, gear, exposure_id, done, org=None):
    return await complete_exposure_decon(
        item_id=gear.item,
        exposure_id=exposure_id,
        data=NFPAExposureDeconComplete(
            decon_completed_date=done, decon_method="Extractor"
        ),
        db=db,
        current_user=SimpleNamespace(
            id=gear.user, organization_id=org or gear.org, username="qm"
        ),
    )


async def test_a_pending_decontamination_can_be_closed_once(db_session, gear):
    exposure_id = await _exposure(db_session, gear)

    record = await _complete(db_session, gear, exposure_id, date(2026, 1, 12))
    assert (record.decon_completed, record.decon_completed_date) == (
        True,
        date(2026, 1, 12),
    )
    assert record.decon_method == "Extractor"

    with pytest.raises(HTTPException) as again:
        await _complete(db_session, gear, exposure_id, date(2026, 1, 13))
    assert again.value.status_code == 400


@pytest.mark.parametrize("done", [date(2026, 1, 9), date(2999, 1, 1)])
async def test_an_impossible_decontamination_date_is_refused(db_session, gear, done):
    exposure_id = await _exposure(db_session, gear)
    with pytest.raises(HTTPException) as refused:
        await _complete(db_session, gear, exposure_id, done)
    assert refused.value.status_code == 400


async def test_another_departments_exposure_is_not_found(db_session, gear):
    exposure_id = await _exposure(db_session, gear)
    with pytest.raises(HTTPException) as missing:
        await _complete(
            db_session, gear, exposure_id, date(2026, 1, 12), org=str(uuid.uuid4())
        )
    assert missing.value.status_code == 404
