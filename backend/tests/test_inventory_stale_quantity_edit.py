"""An item form saved after stock moved must not put the old count back."""

import uuid

import pytest
from sqlalchemy import select

from app.models.inventory import InventoryItem, TrackingType
from app.models.user import Organization
from app.schemas.inventory import InventoryItemUpdate
from app.services.inventory_service import InventoryService

pytestmark = [pytest.mark.integration]


async def _pool_item(db, quantity):
    org = Organization(name="Stock FD", slug=f"stq-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    item = InventoryItem(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Gloves",
        tracking_type=TrackingType.POOL,
        quantity=quantity,
        active=True,
    )
    db.add(item)
    await db.flush()
    return item.id, org.id


async def _save(db, item_id, org_id, **fields):
    return await InventoryService(db).update_item(
        item_id=item_id,
        organization_id=org_id,
        update_data=InventoryItemUpdate(**fields).model_dump(exclude_unset=True),
    )


async def _on_hand(db, item_id):
    return await db.scalar(
        select(InventoryItem.quantity).where(InventoryItem.id == item_id)
    )


async def test_a_count_loaded_before_units_were_issued_is_refused(db_session):
    # The form opened on 10; three were issued before it was saved.
    item_id, org_id = await _pool_item(db_session, 7)

    updated, error = await _save(
        db_session, item_id, org_id, quantity=12, expected_quantity=10
    )

    assert updated is None
    assert error is not None
    assert error.startswith("There are now 7 in stock, not 10.")
    assert await _on_hand(db_session, item_id) == 7


async def test_a_count_that_has_not_moved_is_saved(db_session):
    item_id, org_id = await _pool_item(db_session, 10)

    updated, error = await _save(
        db_session, item_id, org_id, quantity=12, expected_quantity=10
    )

    assert error is None
    assert updated is not None
    assert await _on_hand(db_session, item_id) == 12
