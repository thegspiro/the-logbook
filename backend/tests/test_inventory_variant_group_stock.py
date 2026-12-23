"""What the Variant Groups screen says is on the shelf.

The list response carried no items, so the "variants" and "out of stock" figures
on each card never showed; and the matrix read ``quantity`` for sizes kept as
dated lots, which nothing maintains.
"""

import uuid
from datetime import date, timedelta
from types import SimpleNamespace

import pytest

from app.api.v1.endpoints.inventory import get_variant_group, list_variant_groups
from app.models.inventory import (
    InventoryItem,
    InventoryLot,
    ItemCondition,
    ItemStatus,
    ItemVariantGroup,
    TrackingType,
)
from app.models.user import Organization

pytestmark = [pytest.mark.integration]


async def _org(db):
    org = Organization(name="Stock FD", slug=f"stk-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    return org


async def _group(db, org, name):
    group = ItemVariantGroup(
        id=str(uuid.uuid4()), organization_id=org.id, name=name, active=True
    )
    db.add(group)
    await db.flush()
    return group


async def _item(db, org, group, name, **kwargs):
    fields = {
        "tracking_type": TrackingType.POOL,
        "status": ItemStatus.AVAILABLE,
        "condition": ItemCondition.GOOD,
        "quantity": 0,
        "active": True,
        **kwargs,
    }
    item = InventoryItem(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        variant_group_id=group.id,
        name=name,
        **fields,
    )
    db.add(item)
    await db.flush()
    return item


async def _gloves(db):
    org = await _org(db)
    group = await _group(db, org, "Gloves")
    lots = await _item(db, org, group, "Lots")
    db.add(
        InventoryLot(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            inventory_item_id=lots.id,
            quantity=40,
            expiration_date=date.today() + timedelta(days=400),
        )
    )
    await _item(db, org, group, "Counted", quantity=3)
    await _item(db, org, group, "Out")
    await _item(
        db,
        org,
        group,
        "Held",
        tracking_type=TrackingType.INDIVIDUAL,
        status=ItemStatus.ASSIGNED,
        quantity=1,
    )
    await _item(db, org, group, "Retired", active=False, status=ItemStatus.RETIRED)
    empty = await _group(db, org, "Hoods")
    await db.flush()
    return SimpleNamespace(organization_id=org.id), group, empty


async def test_the_list_counts_active_variants_and_the_ones_that_are_out(db_session):
    user, group, empty = await _gloves(db_session)

    rows = await list_variant_groups(active_only=True, db=db_session, current_user=user)

    by_name = {row.name: row for row in rows}
    assert by_name["Gloves"].item_count == 4
    # "Out", and "Held", which a member has.
    assert by_name["Gloves"].out_of_stock_count == 2
    assert by_name["Hoods"].item_count == 0
    assert by_name["Hoods"].out_of_stock_count == 0


async def test_the_detail_carries_lot_stock_and_leaves_retired_sizes_out(db_session):
    user, group, _ = await _gloves(db_session)
    group_id = uuid.UUID(group.id)
    db_session.expire_all()

    detail = await get_variant_group(
        group_id=group_id, db=db_session, current_user=user
    )

    items = {item.name: item for item in detail.items}
    assert set(items) == {"Lots", "Counted", "Out", "Held"}
    assert items["Lots"].is_lot_stocked is True
    assert items["Lots"].lot_stock == 40
    assert items["Counted"].is_lot_stocked is False
