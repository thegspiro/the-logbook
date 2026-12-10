"""Smaller guards from app review B3 pass 9 (DB-free).

INV2-44: a reorder corrected back to Pending could be deleted, and the
delete cascaded its receipts away.
INV2-45: checkout and assign accepted a pool item, marking the whole pool row
checked out or assigned behind the pool screens' backs.
INV2-46: an impact plan's description could not be cleared (pitfall #1).
INV2-47: renaming a vendor to spaces saved an empty name.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest

from app.models.inventory import ItemCondition, ItemStatus, ReorderStatus, TrackingType
from app.services.inventory_service import InventoryService

pytestmark = [pytest.mark.unit]


def _scalar(value) -> MagicMock:
    r = MagicMock()
    r.scalar_one_or_none.return_value = value
    return r


@pytest.fixture
def db():
    session = AsyncMock()
    session.add = MagicMock()
    return session


@pytest.fixture
def service(db):
    return InventoryService(db)


def _pool_item():
    return SimpleNamespace(
        id=str(uuid4()),
        organization_id=str(uuid4()),
        name="Nitrile gloves",
        status=ItemStatus.AVAILABLE,
        condition=ItemCondition.GOOD,
        active=True,
        tracking_type=TrackingType.POOL,
        quantity=100,
        assigned_to_user_id=None,
    )


class TestPoolItemsAreNotHeldWhole:

    async def test_checkout_refuses_a_pool_item(self, service, db):
        db.execute = AsyncMock(side_effect=[_scalar(_pool_item()), _scalar("member")])
        record, err = await service.checkout_item(
            item_id=uuid4(),
            user_id=uuid4(),
            organization_id=uuid4(),
            checked_out_by=uuid4(),
        )
        assert record is None
        assert err is not None
        assert "pool" in err.lower()
        db.add.assert_not_called()

    async def test_assign_refuses_a_pool_item(self, service, db):
        db.execute = AsyncMock(side_effect=[_scalar(_pool_item()), _scalar("member")])
        assignment, err = await service.assign_item_to_user(
            item_id=uuid4(),
            user_id=uuid4(),
            organization_id=uuid4(),
            assigned_by=uuid4(),
        )
        assert assignment is None
        assert err is not None
        assert "pool" in err.lower()
        db.add.assert_not_called()


class TestReceivedReordersAreKept:

    async def test_a_reorder_with_receipts_is_not_deleted(self, service, db):
        reorder = SimpleNamespace(
            id=str(uuid4()), status=ReorderStatus.PENDING, quantity_received=4
        )
        with patch.object(
            service, "get_reorder_request", new=AsyncMock(return_value=reorder)
        ):
            err = await service.delete_reorder_request(uuid4(), uuid4())
        assert err is not None
        assert "received" in err
        db.delete.assert_not_called()

    async def test_an_unreceived_pending_reorder_is_deleted(self, service, db):
        reorder = SimpleNamespace(
            id=str(uuid4()), status=ReorderStatus.PENDING, quantity_received=0
        )
        db.scalar = AsyncMock(return_value=0)
        with patch.object(
            service, "get_reorder_request", new=AsyncMock(return_value=reorder)
        ):
            err = await service.delete_reorder_request(uuid4(), uuid4())
        assert err is None
        db.delete.assert_awaited_once_with(reorder)


class TestImpactPlanUpdate:

    async def test_a_null_description_clears_it(self, service, db):
        from app.models.inventory import InventoryImpactPlan

        plan = InventoryImpactPlan(name="Boots", description="Old text", filters={})
        with patch.object(service, "get_impact_plan", new=AsyncMock(return_value=plan)):
            updated, err = await service.update_impact_plan(
                uuid4(), uuid4(), {"description": None}
            )
        assert err is None
        assert updated is not None
        assert updated.description is None


class TestVendorRename:

    async def test_a_blank_name_is_refused(self, service, db):
        vendor = SimpleNamespace(id=str(uuid4()), name="Acme")

        def _write(instance, data, skip=()):
            for key, value in data.items():
                setattr(instance, key, value)

        with (
            patch.object(service, "get_vendor", new=AsyncMock(return_value=vendor)),
            patch.object(
                service, "_vendor_name_taken", new=AsyncMock(return_value=None)
            ),
            patch("app.services.inventory_service.apply_updates", new=_write),
        ):
            updated, err = await service.update_vendor(
                uuid4(), uuid4(), {"name": "   "}
            )
        assert updated is None
        assert err is not None
        assert "name" in err.lower()
        assert vendor.name == "Acme"


class TestImpactPlanNullName:

    async def test_a_null_name_is_a_400(self, db):
        from fastapi import HTTPException

        from app.api.v1.endpoints.inventory import update_impact_plan
        from app.models.inventory import InventoryImpactPlan
        from app.schemas.inventory import ImpactPlanUpdate

        plan = InventoryImpactPlan(name="Boots", description="x", filters={})
        user = SimpleNamespace(organization_id=str(uuid4()))
        with patch.object(
            InventoryService, "get_impact_plan", new=AsyncMock(return_value=plan)
        ):
            with pytest.raises(HTTPException) as exc:
                await update_impact_plan(
                    uuid4(), ImpactPlanUpdate(name=None), db=db, current_user=user
                )
        assert exc.value.status_code == 400
        assert plan.name == "Boots"


class TestPinRace:

    async def test_a_pin_made_while_waiting_for_the_lock_is_returned(self, service, db):
        # The first check finds nothing; by the time the member's row is
        # locked another request has committed the same pin.
        pin = SimpleNamespace(id=str(uuid4()))
        db.execute = AsyncMock(side_effect=[_scalar(None), MagicMock(), _scalar(pin)])
        with patch.object(
            service, "get_item_by_id", new=AsyncMock(return_value=_pool_item())
        ):
            result = await service.pin_item(uuid4(), uuid4(), uuid4())
        assert result is pin
        db.add.assert_not_called()
