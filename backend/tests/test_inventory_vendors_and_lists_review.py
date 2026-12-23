"""Vendor totals, stock lists, categories, bulk add, import and allowances.

From the line-by-line review of inventory: each test is a case where a total,
a list or a check said something the records did not.
"""

import csv
import io
import uuid
from datetime import date, timedelta
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException, UploadFile
from sqlalchemy import func, select

from app.api.v1.endpoints import inventory as endpoints
from app.models.inventory import (
    InventoryCategory,
    InventoryItem,
    InventoryItemPin,
    InventoryLot,
    InventoryVendor,
    IssuanceAllowance,
    ItemType,
    ReorderRequest,
    ReorderStatus,
    StorageArea,
    StorageLocationType,
    TrackingType,
)
from app.models.user import Organization, User
from app.schemas.inventory import IssuanceAllowanceCreate
from app.services.inventory_service import InventoryService

pytestmark = pytest.mark.integration


async def _org(db, **columns):
    org = Organization(name="Lists FD", slug=f"lists-{uuid.uuid4().hex[:8]}", **columns)
    db.add(org)
    await db.flush()
    return org


async def _user(db, org):
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"m-{uuid.uuid4().hex[:8]}",
        email=f"{uuid.uuid4().hex[:8]}@example.test",
        first_name="Jordan",
        last_name="Avery",
        password_hash="x",
    )
    db.add(user)
    await db.flush()
    return user


async def _category(db, org, name="Gear", item_type=ItemType.EQUIPMENT, **columns):
    category = InventoryCategory(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name=name,
        item_type=item_type,
        active=True,
        **columns,
    )
    db.add(category)
    await db.flush()
    return category


async def _item(db, org, name="Radio", tracking=TrackingType.INDIVIDUAL, **columns):
    item = InventoryItem(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name=name,
        tracking_type=tracking,
        **{"quantity": 1, "active": True, **columns},
    )
    db.add(item)
    await db.flush()
    return item


async def _lot(db, org, item, quantity):
    lot = InventoryLot(
        organization_id=org.id,
        inventory_item_id=item.id,
        lot_number=f"L-{uuid.uuid4().hex[:6]}",
        quantity=quantity,
        expiration_date=date.today() + timedelta(days=400),
    )
    db.add(lot)
    await db.flush()
    return lot


async def _vendor(db, org):
    vendor = InventoryVendor(organization_id=org.id, name="Galls")
    db.add(vendor)
    await db.flush()
    return vendor


async def _reorder(db, org, status, **columns):
    reorder = ReorderRequest(
        organization_id=org.id,
        item_name="Gloves",
        quantity_requested=10,
        status=status,
        **columns,
    )
    db.add(reorder)
    await db.flush()
    return reorder


class TestVendorTotals:
    async def test_the_total_counts_every_unit_and_not_each_line_once(self, db_session):
        org = await _org(db_session)
        vendor = await _vendor(db_session, org)
        bought = {"vendor_id": vendor.id, "purchase_price": Decimal("10.00")}
        await _item(db_session, org, **bought)
        await _item(
            db_session,
            org,
            tracking=TrackingType.POOL,
            quantity=20,
            quantity_issued=5,
            **bought,
        )
        lots = await _item(
            db_session, org, tracking=TrackingType.POOL, quantity=0, **bought
        )
        await _lot(db_session, org, lots, 3)
        await _lot(db_session, org, lots, 4)
        # Nothing left on the shelf, but at least one was bought.
        await _item(db_session, org, tracking=TrackingType.POOL, quantity=0, **bought)

        stats = await InventoryService(db_session).get_vendor_stats(org.id, [vendor.id])

        # 1 + (20 + 5) + (3 + 4) + 1 units at $10.
        assert float(stats[vendor.id]["total_purchase_value"]) == 340.0
        assert stats[vendor.id]["item_count"] == 4

    async def test_an_order_partly_received_is_still_open(self, db_session):
        org = await _org(db_session)
        vendor = await _vendor(db_session, org)
        await _reorder(
            db_session, org, ReorderStatus.PARTIALLY_RECEIVED, vendor_id=vendor.id
        )
        await _reorder(db_session, org, ReorderStatus.RECEIVED, vendor_id=vendor.id)

        stats = await InventoryService(db_session).get_vendor_stats(org.id, [vendor.id])

        assert stats[vendor.id]["open_reorder_count"] == 1


async def test_a_category_with_live_subcategories_is_not_deleted(db_session):
    org = await _org(db_session)
    parent = await _category(db_session, org, "Uniforms")
    child = await _category(db_session, org, "Boots", parent_category_id=parent.id)
    await db_session.commit()
    service = InventoryService(db_session)

    done, error = await service.delete_category(parent.id, org.id)
    assert not done
    assert "active subcategories" in error

    assert await service.delete_category(child.id, org.id) == (True, None)
    assert await service.delete_category(parent.id, org.id) == (True, None)


class TestPinsOfRetiredItems:
    async def test_they_use_no_place_and_block_no_reorder(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        retired = await _item(db_session, org, "Old radio", active=False)
        kept = await _item(db_session, org, "Kept")
        extra = await _item(db_session, org, "Extra")
        for position, item in enumerate((retired, kept)):
            db_session.add(
                InventoryItemPin(
                    organization_id=org.id,
                    user_id=user.id,
                    item_id=item.id,
                    position=position,
                )
            )
        await db_session.flush()
        service = InventoryService(db_session)

        with patch.object(InventoryService, "MAX_PINS", 2):
            await service.pin_item(org.id, user.id, extra.id)
            with pytest.raises(ValueError, match="at most 2 items"):
                await service.pin_item(
                    org.id, user.id, (await _item(db_session, org, "Third")).id
                )

        ordered = await service.reorder_pins(org.id, user.id, [extra.id, kept.id])
        assert [pin.item_id for pin in ordered] == [extra.id, kept.id]


class TestSuppliesKeptOnTheApparatus:
    async def _stock(self, db):
        org = await _org(db)
        category = await _category(
            db, org, "Airway", ItemType.MEDICAL, low_stock_threshold=5
        )
        shelf = await _item(
            db,
            org,
            "Shelf mask",
            TrackingType.POOL,
            quantity=2,
            category_id=category.id,
        )
        truck = await _item(
            db,
            org,
            "Truck mask",
            TrackingType.POOL,
            quantity=50,
            category_id=category.id,
            apparatus_only=True,
        )
        return org, shelf, truck

    async def test_they_do_not_hide_a_low_shelf(self, db_session):
        org, _shelf, _truck = await self._stock(db_session)

        low = await InventoryService(db_session).get_low_stock_items(org.id)

        assert [row["current_stock"] for row in low] == [2]
        assert "Truck mask" not in str(low)

    async def test_their_old_lots_are_not_exported_as_shelf_stock(self, db_session):
        org, shelf, truck = await self._stock(db_session)
        await _lot(db_session, org, shelf, 1)
        await _lot(db_session, org, truck, 9)

        rows = await InventoryService(db_session).get_lots_for_export(
            org.id, [ItemType.MEDICAL]
        )

        assert [name for _lot_row, name, _category_name in rows] == ["Shelf mask"]

    async def test_low_stock_names_medical_only_to_its_readers(self, db_session):
        org, _shelf, _truck = await self._stock(db_session)

        async def alerts(*permissions):
            with patch.object(
                endpoints, "_collect_user_permissions", return_value=set(permissions)
            ):
                return await endpoints.get_low_stock_alerts(
                    db=db_session, current_user=SimpleNamespace(organization_id=org.id)
                )

        assert await alerts("inventory.manage") == []
        assert len(await alerts("inventory.manage", "inventory.view_medical")) == 1


class TestBulkAdd:
    async def _add(self, db, org, user, *entries):
        return await InventoryService(db).create_items_bulk(
            org.id, [{"tracking_type": "individual", **e} for e in entries], user.id
        )

    async def test_a_code_in_use_is_refused(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        await _item(db_session, org, serial_number="SN-1", barcode="BC-1")

        for entry in ({"serial_number": "SN-1"}, {"barcode": "BC-1"}):
            with pytest.raises(ValueError, match="Radio 2: .*(SN-1|BC-1)"):
                await self._add(db_session, org, user, {"name": "Radio 2", **entry})

    async def test_a_code_repeated_in_the_list_is_refused(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)

        with pytest.raises(
            ValueError, match="B: Serial number 'sn-9' is already in use"
        ):
            await self._add(
                db_session,
                org,
                user,
                {"name": "A", "serial_number": "SN-9"},
                {"name": "B", "serial_number": "sn-9"},
            )

    async def test_price_and_colour_are_settled_as_for_one_item(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        await _item(db_session, org, "Polo", color="Navy")

        items, _skipped = await self._add(
            db_session,
            org,
            user,
            {"name": "Jacket", "color": "navy", "purchase_price": Decimal("45.00")},
        )

        assert items[0].current_value == Decimal("45.00")
        assert items[0].color == "Navy"

    async def test_a_retired_items_name_may_be_used_again(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)
        await _item(db_session, org, "Helmet", active=False)
        await _item(db_session, org, "Boots")

        items, skipped = await self._add(
            db_session, org, user, {"name": "Helmet"}, {"name": "Boots"}
        )

        assert [item.name for item in items] == ["Helmet"]
        assert skipped == ["Boots"]


async def test_size_variants_carry_a_current_value(db_session):
    org = await _org(db_session)
    user = await _user(db_session, org)

    items, _group, _skipped = await InventoryService(db_session).create_size_variants(
        org.id,
        user.id,
        "Polo",
        ["m"],
        quantity_per_variant=2,
        purchase_price=Decimal("30.00"),
    )

    assert items[0].current_value == Decimal("30.00")


class TestEditingAnOrderedRequest:
    async def _edit(self, db, org_id, reorder_id, data):
        return await InventoryService(db).update_reorder_request(
            reorder_id, org_id, data, str(uuid.uuid4())
        )

    async def test_what_the_policy_requires_cannot_be_cleared(self, db_session):
        org = await _org(
            db_session, reorder_vendor_required=True, reorder_po_required=True
        )
        reorder = await _reorder(
            db_session,
            org,
            ReorderStatus.ORDERED,
            vendor="Galls",
            purchase_order_number="PO-1",
        )
        await db_session.commit()
        # A refusal rolls back, which expires both objects.
        org_id, reorder_id = org.id, reorder.id

        _, error = await self._edit(db_session, org_id, reorder_id, {"vendor": None})
        assert "requires a vendor" in error
        _, error = await self._edit(
            db_session, org_id, reorder_id, {"purchase_order_number": None}
        )
        assert "purchase-order reference" in error
        _, error = await self._edit(
            db_session, org_id, reorder_id, {"purchase_order_number": "PO-2"}
        )
        assert error is None

    async def test_a_changed_figure_moves_the_version_on(self, db_session):
        org = await _org(db_session)
        reorder = await _reorder(db_session, org, ReorderStatus.PENDING)
        await db_session.commit()
        org_id, reorder_id, before = org.id, reorder.id, reorder.version

        same, error = await self._edit(
            db_session, org_id, reorder_id, {"quantity_requested": 10}
        )
        assert error is None
        assert same.version == before
        changed, error = await self._edit(
            db_session, org_id, reorder_id, {"quantity_requested": 500}
        )
        assert error is None
        assert changed.version == before + 1

    async def test_linking_the_item_does_not(self, db_session):
        # The receipt dialog links an unlinked order and then receives it
        # against the version it opened with.
        org = await _org(db_session)
        item = await _item(db_session, org)
        reorder = await _reorder(db_session, org, ReorderStatus.ORDERED)
        await db_session.commit()
        before = reorder.version

        linked, error = await self._edit(
            db_session, org.id, reorder.id, {"item_id": item.id}
        )

        assert error is None
        assert linked.item_id == item.id
        assert linked.version == before


class _BorrowedSession:
    """The fixture's session, for an endpoint that opens its own."""

    def __init__(self, session):
        self._session = session

    async def __aenter__(self):
        return self._session

    async def __aexit__(self, *exc_info):
        return False


async def test_the_export_shows_the_storage_area_and_a_zero_price(db_session):
    org = await _org(db_session)
    room = StorageArea(
        organization_id=org.id, name="Supply", storage_type=StorageLocationType.CABINET
    )
    db_session.add(room)
    await db_session.flush()
    shelf = StorageArea(
        organization_id=org.id,
        name="Shelf 2",
        storage_type=StorageLocationType.SHELF,
        parent_id=room.id,
    )
    db_session.add(shelf)
    await db_session.flush()
    await _item(
        db_session, org, storage_area_id=shelf.id, purchase_price=Decimal("0.00")
    )

    with patch.object(
        endpoints, "async_session_factory", return_value=_BorrowedSession(db_session)
    ):
        response = await endpoints.export_items_csv(
            current_user=SimpleNamespace(organization_id=org.id)
        )
        body = "".join([chunk async for chunk in response.body_iterator])
    row = next(csv.DictReader(io.StringIO(body)))

    assert row["Storage Area"] == "Supply › Shelf 2"
    assert row["Purchase Price"] == "0.00"


class TestImport:
    async def _import(self, db, org, user, text, dry_run=True):
        with patch.object(endpoints, "reject_if_malicious", AsyncMock()):
            return await endpoints.import_items_csv(
                file=UploadFile(io.BytesIO(text.encode()), filename="items.csv"),
                dry_run=dry_run,
                db=db,
                current_user=user,
            )

    @pytest.mark.parametrize(
        ("text", "error"),
        [
            ("Name,Quantity\nGauze, 4x4,5\n", "more values than there are columns"),
            ("Name,Quantity\nGauze,ten\n", "Invalid quantity value"),
            ("Name,Purchase Price\nGauze,nan\n", "Invalid purchase price"),
            ("Name,Purchase Price\nGauze,inf\n", "Invalid purchase price"),
            ("Name,Purchase Price\nGauze,about 5\n", "Invalid purchase price"),
        ],
    )
    async def test_a_row_it_cannot_read_is_refused(self, db_session, text, error):
        org = await _org(db_session)
        user = await _user(db_session, org)

        report = await self._import(db_session, org, user, text)

        assert report["imported"] == 0
        assert report["failed"] == 1
        assert error in report["errors"][0]["error"]

    async def test_the_preview_ignores_case_as_the_import_does(self, db_session):
        org = await _org(db_session)
        user = await _user(db_session, org)

        report = await self._import(
            db_session, org, user, "Name,Serial Number\nA,SN-1\nB,sn-1\n"
        )

        assert report["imported"] == 1
        assert "already used by row 2" in report["errors"][0]["error"]

    async def test_an_item_type_the_category_does_not_have_is_mentioned(
        self, db_session
    ):
        org = await _org(db_session)
        user = await _user(db_session, org)
        await _category(db_session, org, "Tools", ItemType.TOOL)

        report = await self._import(
            db_session,
            org,
            user,
            "Name,Category,Item Type\nAxe,Tools,uniform\nSaw,Tools,Tool\n",
        )

        assert report["imported"] == 2
        assert report["warnings"] == [
            "Row 2: Item Type 'uniform' was not used: the category 'Tools' is tool"
        ]


async def test_one_allowance_per_category_and_position(db_session):
    org = await _org(db_session)
    user = await _user(db_session, org)
    category = await _category(db_session, org)
    data = IssuanceAllowanceCreate(
        category_id=category.id, max_quantity=2, period_type="annual"
    )

    async def create():
        return await endpoints.create_allowance(
            data=data, db=db_session, current_user=user
        )

    await create()
    with pytest.raises(HTTPException) as refused:
        await create()

    assert refused.value.status_code == 409
    assert "all members" in refused.value.detail
    count = await db_session.scalar(
        select(func.count(IssuanceAllowance.id)).where(
            IssuanceAllowance.organization_id == org.id
        )
    )
    assert count == 1
