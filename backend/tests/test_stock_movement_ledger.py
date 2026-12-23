"""INV2-12: every change to an on-hand count is written to the stock ledger.

Each path that moves stock is driven through its service and its row read
back: what changed, from what to what, for whom and by whom. The last class
guards the two ways a path could still bypass the hook.
"""

import ast
import re
import uuid
from datetime import date
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import event, select

from app.models.apparatus import (
    Apparatus,
    ApparatusStatus,
    ApparatusType,
    CheckTemplateCompartment,
    CheckTemplateItem,
    EquipmentCheckTemplate,
)
from app.models.inventory import (
    MEDICAL_ITEM_TYPES,
    InventoryCategory,
    InventoryItem,
    InventoryLot,
    ItemCondition,
    ItemType,
    ReorderRequest,
    ReorderStatus,
    TrackingType,
)
from app.models.inventory_stock_movement import (
    InventoryStockMovement,
    StockMovementReason,
    note_stock_change,
)
from app.models.user import Organization, User
from app.services.equipment_check_service import EquipmentCheckService
from app.services.inventory_service import InventoryService

APP = Path(__file__).resolve().parents[1] / "app"


class _Fixture:
    def __init__(self, db, org, officer, member, item):
        self.db, self.org, self.officer = db, org, officer
        self.member, self.item = member, item
        self.service = InventoryService(db)

    async def lot(self, quantity, number="A1"):
        """A lot already on file, with the ledger row it made dropped."""
        lot = InventoryLot(
            organization_id=self.org.id,
            inventory_item_id=self.item.id,
            lot_number=number,
            quantity=quantity,
            expiration_date=date(2099, 1, 1),
        )
        self.db.add(lot)
        await self.db.flush()
        await self.forget()
        return lot

    async def forget(self):
        for row in (await self.db.scalars(select(InventoryStockMovement))).all():
            await self.db.delete(row)
        await self.db.flush()

    async def ledger(self):
        """(reason, before, after, member_id, actor_id), oldest first."""
        await self.db.flush()
        rows = await self.db.scalars(
            select(InventoryStockMovement)
            .where(InventoryStockMovement.organization_id == self.org.id)
            .order_by(InventoryStockMovement.moved_at)
        )
        return [
            (r.reason, r.quantity_before, r.quantity_after, r.member_id, r.actor_id)
            for r in rows.all()
        ]


@pytest.fixture
async def stock(db_session):
    org = Organization(name="Ledger FD", slug=f"ledger-{uuid.uuid4().hex[:8]}")
    db_session.add(org)
    await db_session.flush()
    people = []
    for first in ("Olive", "Mia"):
        tag = uuid.uuid4().hex[:8]
        user = User(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            username=f"u-{tag}",
            email=f"{tag}@example.com",
            password_hash="x",
            first_name=first,
            last_name="Test",
        )
        db_session.add(user)
        people.append(user)
    category = InventoryCategory(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Supplies",
        item_type=ItemType.MEDICAL,
    )
    db_session.add(category)
    await db_session.flush()
    item = InventoryItem(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        category_id=category.id,
        name="Gauze",
        tracking_type=TrackingType.POOL,
        quantity=0,
        active=True,
    )
    db_session.add(item)
    await db_session.flush()
    return _Fixture(db_session, org, people[0], people[1], item)


async def _checklist_line(stock):
    """A line of Engine 1's checklist, which the fixture's supply is kept on."""
    kind = ApparatusType(organization_id=stock.org.id, name="Engine", code="engine")
    in_service = ApparatusStatus(
        organization_id=stock.org.id, name="In Service", code="in_service"
    )
    stock.db.add_all([kind, in_service])
    await stock.db.flush()
    truck = Apparatus(
        organization_id=stock.org.id,
        unit_number="E1",
        apparatus_type_id=kind.id,
        status_id=in_service.id,
    )
    stock.db.add(truck)
    await stock.db.flush()
    template = EquipmentCheckTemplate(
        organization_id=stock.org.id,
        name="Engine 1",
        check_timing="start_of_shift",
        apparatus_id=truck.id,
    )
    stock.db.add(template)
    await stock.db.flush()
    compartment = CheckTemplateCompartment(template_id=template.id, name="Med bag")
    stock.db.add(compartment)
    await stock.db.flush()
    position = CheckTemplateItem(
        compartment_id=compartment.id,
        name="Gauze pads",
        check_type="quantity",
        inventory_item_id=stock.item.id,
    )
    stock.db.add(position)
    await stock.db.flush()
    return position


@pytest.mark.integration
class TestEachPathIsRecorded:
    async def test_adding_an_item_with_stock(self, stock):
        item, error = await stock.service.create_item(
            stock.org.id,
            {"name": "Gloves", "tracking_type": "pool", "quantity": 12},
            stock.officer.id,
        )
        assert error is None
        assert await stock.ledger() == [("item_added", 0, 12, None, stock.officer.id)]
        assert item.quantity == 12

    async def test_a_tracked_asset_is_not_stock(self, stock):
        _, error = await stock.service.create_item(
            stock.org.id,
            {"name": "Imager", "tracking_type": "individual"},
            stock.officer.id,
        )
        assert error is None
        assert await stock.ledger() == []

    async def test_correcting_the_items_own_count(self, stock):
        _, error = await stock.service.update_item(
            stock.item.id,
            stock.org.id,
            {"quantity": 7},
            updated_by=stock.officer.id,
        )
        assert error is None
        assert await stock.ledger() == [("corrected", 0, 7, None, stock.officer.id)]

    async def test_a_tracked_asset_turned_into_a_pool_opens_its_count(self, stock):
        """Its count was on file, but nothing could be issued from it."""
        item, _ = await stock.service.create_item(
            stock.org.id,
            {"name": "Radio", "tracking_type": "individual", "quantity": 1},
            stock.officer.id,
        )
        by = stock.officer.id

        for data in (
            {"tracking_type": "pool"},
            {"tracking_type": "individual"},
            {"tracking_type": "pool", "quantity": 4},
        ):
            _, error = await stock.service.update_item(
                item.id, stock.org.id, data, updated_by=by
            )
            assert error is None

        assert await stock.ledger() == [
            ("corrected", 0, 1, None, by),
            ("corrected", 1, 0, None, by),
            ("corrected", 0, 4, None, by),
        ]

    async def test_an_edit_that_leaves_the_count_records_nothing(self, stock):
        lot = await stock.lot(5)
        await stock.service.update_lot(
            lot.id,
            stock.org.id,
            {"quantity": 5, "expected_quantity": 5, "notes": "shelf 2"},
        )
        assert await stock.ledger() == []

    async def test_a_lots_life(self, stock):
        lot = await stock.service.add_lot(
            stock.item.id,
            stock.org.id,
            {"lot_number": "B2", "quantity": 5},
            created_by=stock.officer.id,
        )
        lot_id = lot.id
        # A lot is deleted only once it is empty, so its units leave the count
        # on the edits before.
        for before, after in ((5, 3), (3, 0)):
            await stock.service.update_lot(
                lot_id,
                stock.org.id,
                {"quantity": after, "expected_quantity": before},
                updated_by=stock.officer.id,
            )
        assert await stock.service.delete_lot(
            lot_id, stock.org.id, deleted_by=stock.officer.id
        )
        by = stock.officer.id
        assert await stock.ledger() == [
            ("lot_added", 0, 5, None, by),
            ("corrected", 5, 3, None, by),
            ("corrected", 3, 0, None, by),
        ]
        rows = (await stock.db.scalars(select(InventoryStockMovement))).all()
        # The lot is gone, and its trail still says which lot it was.
        assert {(r.lot_id, r.lot_number) for r in rows} == {(lot_id, "B2")}

    async def test_the_first_lot_moves_the_items_own_count(self, stock):
        stock.item.quantity = 10
        await stock.db.flush()
        await stock.forget()
        await stock.service.add_lot(
            stock.item.id, stock.org.id, {"quantity": 5}, created_by=stock.officer.id
        )
        by = stock.officer.id
        assert sorted(await stock.ledger()) == [
            ("lot_added", 0, 5, None, by),
            ("moved_to_lots", 0, 10, None, by),
            ("moved_to_lots", 10, 0, None, by),
        ]

    async def test_issue_and_return_across_two_lots(self, stock):
        await stock.lot(2, "A1")
        await stock.lot(4, "A2")
        issuance, error = await stock.service.issue_from_pool(
            stock.item.id, stock.member.id, stock.org.id, stock.officer.id, quantity=5
        )
        assert error is None
        ok, error = await stock.service.return_to_pool(
            issuance.id, stock.org.id, stock.officer.id
        )
        assert ok, error
        who = (stock.member.id, stock.officer.id)
        issued, returned = [], []
        for row in await stock.ledger():
            (issued if row[0] == "issued" else returned).append(row)
        assert sum(before - after for _, before, after, *_ in issued) == 5
        assert sum(after - before for _, before, after, *_ in returned) == 5
        assert len(issued) == len(returned) == 2
        assert {row[3:] for row in issued + returned} == {who}

    async def test_issue_from_the_items_own_count(self, stock):
        stock.item.quantity = 6
        await stock.db.flush()
        await stock.forget()
        issuance, error = await stock.service.issue_from_pool(
            stock.item.id, stock.member.id, stock.org.id, stock.officer.id, quantity=2
        )
        assert error is None
        ok, error = await stock.service.return_to_pool(
            issuance.id, stock.org.id, stock.officer.id
        )
        assert ok, error
        who = (stock.member.id, stock.officer.id)
        assert await stock.ledger() == [
            ("issued", 6, 4, *who),
            ("returned", 4, 6, *who),
        ]

    async def test_units_returned_unserviceable_do_not_rejoin_stock(self, stock):
        await stock.lot(3)
        issuance, _ = await stock.service.issue_from_pool(
            stock.item.id, stock.member.id, stock.org.id, stock.officer.id
        )
        await stock.service.return_to_pool(
            issuance.id,
            stock.org.id,
            stock.officer.id,
            return_condition=ItemCondition.DAMAGED,
        )
        assert [row[0] for row in await stock.ledger()] == ["issued"]

    async def test_a_delivery_names_its_purchase_order(self, stock):
        order = ReorderRequest(
            id=str(uuid.uuid4()),
            organization_id=stock.org.id,
            item_id=stock.item.id,
            item_name="Gauze",
            quantity_requested=20,
            quantity_received=0,
            status=ReorderStatus.ORDERED,
            purchase_order_number="4471",
            requested_by=stock.officer.id,
            version=1,
        )
        stock.db.add(order)
        await stock.db.flush()
        _, error = await stock.service.receive_reorder(
            order.id,
            stock.org.id,
            {
                "idempotency_key": "k1",
                "expected_version": 1,
                "quantity": 20,
                "unit_cost": 1,
                "storage_location": "Shelf",
            },
            stock.officer.id,
        )
        assert error is None
        assert await stock.ledger() == [("received", 0, 20, None, stock.officer.id)]
        row = (await stock.db.scalars(select(InventoryStockMovement))).one()
        assert row.detail == "PO 4471"

    async def test_an_equipment_check_swap(self, stock, monkeypatch):
        # It reads stock from a session of its own, which would wait on the
        # rows this test's open transaction holds.
        monkeypatch.setattr(
            EquipmentCheckService, "_raise_low_stock_reorder", AsyncMock()
        )
        lot = await stock.lot(6)
        position = await _checklist_line(stock)

        await EquipmentCheckService(stock.db).swap_item_lot(
            position.id, lot.id, stock.org.id, user=stock.officer, quantity=2
        )

        assert await stock.ledger() == [("deployed", 6, 4, None, stock.officer.id)]
        row = (await stock.db.scalars(select(InventoryStockMovement))).one()
        assert row.detail == "Gauze pads"


@pytest.mark.integration
class TestTheHook:
    async def test_a_change_no_path_named_is_still_recorded(self, stock):
        lot = await stock.lot(5)
        lot.quantity = 1
        assert await stock.ledger() == [("other", 5, 1, None, None)]

    async def test_two_named_changes_in_one_flush_are_two_movements(self, stock):
        lot = await stock.lot(5)
        note_stock_change(lot, StockMovementReason.ISSUED, member_id=stock.member.id)
        lot.quantity -= 2
        note_stock_change(lot, StockMovementReason.CORRECTED, actor_id=stock.officer.id)
        lot.quantity = 10
        assert await stock.ledger() == [
            ("issued", 5, 3, stock.member.id, None),
            ("corrected", 3, 10, None, stock.officer.id),
        ]

    async def test_a_count_set_without_being_loaded(self, stock):
        lot = await stock.lot(5)
        stock.db.expire(lot)
        lot.quantity = 8
        assert await stock.ledger() == [("other", 5, 8, None, None)]

    async def test_a_rolled_back_change_leaves_no_note_behind(self, stock):
        lot = await stock.lot(5)
        nested = await stock.db.begin_nested()
        note_stock_change(lot, StockMovementReason.ISSUED, actor_id=stock.officer.id)
        lot.quantity = 4
        await nested.rollback()
        await stock.db.refresh(lot)
        lot.quantity = 2
        assert await stock.ledger() == [("other", 5, 2, None, None)]


@pytest.mark.integration
class TestLockOrder:
    """Writing the ledger row takes a lock on the item, and an issue holds the
    item while it waits for a lot. A path that locked the lot first would
    deadlock with it, so each takes the item first."""

    @staticmethod
    def _locks(db):
        """The tables locked by the session's reads, in order."""
        locked = []

        def record(conn, cursor, statement, *_):
            if "FOR UPDATE" in statement:
                table = re.search(r"FROM (\w+)", statement)
                locked.append(table.group(1) if table else statement)

        engine = db.get_bind().engine
        event.listen(engine, "before_cursor_execute", record)
        return locked, lambda: event.remove(engine, "before_cursor_execute", record)

    @pytest.mark.parametrize("path", ["edit", "delete", "swap"])
    async def test_the_item_is_locked_before_its_lot(self, stock, monkeypatch, path):
        lot = await stock.lot(0 if path == "delete" else 5)
        line = None
        if path == "swap":
            line = await _checklist_line(stock)
            monkeypatch.setattr(
                EquipmentCheckService, "_raise_low_stock_reorder", AsyncMock()
            )
        locked, stop = self._locks(stock.db)
        try:
            if path == "edit":
                await stock.service.update_lot(
                    lot.id, stock.org.id, {"quantity": 4, "expected_quantity": 5}
                )
            elif path == "delete":
                await stock.service.delete_lot(lot.id, stock.org.id)
            else:
                await EquipmentCheckService(stock.db).swap_item_lot(
                    line.id, lot.id, stock.org.id, user=stock.officer
                )
        finally:
            stop()

        assert "inventory_items" in locked
        assert locked.index("inventory_items") < locked.index("inventory_lots")


@pytest.mark.integration
class TestReading:
    async def test_newest_first_with_names_and_a_total(self, stock):
        await stock.lot(9)
        for _ in range(3):
            await stock.service.issue_from_pool(
                stock.item.id, stock.member.id, stock.org.id, stock.officer.id
            )
        rows, total = await stock.service.list_stock_movements(
            stock.item.id, stock.org.id, skip=0, limit=2
        )
        assert total == 3
        assert [r["quantity_after"] for r in rows] == [6, 7]
        assert rows[0]["member_name"] == "Mia Test"
        assert rows[0]["actor_name"] == "Olive Test"

    async def test_another_organization_reads_nothing(self, stock):
        await stock.lot(9)
        await stock.service.issue_from_pool(
            stock.item.id, stock.member.id, stock.org.id, stock.officer.id
        )
        rows, total = await stock.service.list_stock_movements(
            stock.item.id, str(uuid.uuid4())
        )
        assert (rows, total) == ([], 0)

    async def test_the_medical_lot_edit_names_its_officer(self, stock):
        lot = await stock.lot(5)
        await stock.service.update_lot(
            lot.id,
            stock.org.id,
            {"quantity": 4, "expected_quantity": 5},
            required_item_types=MEDICAL_ITEM_TYPES,
            updated_by=stock.officer.id,
        )
        assert await stock.ledger() == [("corrected", 5, 4, None, stock.officer.id)]


@pytest.mark.unit
class TestNothingBypassesTheHook:
    """The hook sees ORM changes only, so a Core statement would be silent."""

    def _offenders(self, source: str) -> list[int]:
        """Lines of Core insert/update/delete statements on a stock count."""
        found = []
        for node in ast.walk(ast.parse(source)):
            if not isinstance(node, ast.Call):
                continue
            if (
                isinstance(node.func, ast.Name)
                and node.func.id in ("insert", "delete")
                and node.args
                and getattr(node.args[0], "id", None) == "InventoryLot"
            ):
                found.append(node.lineno)
            if not (
                isinstance(node.func, ast.Attribute) and node.func.attr == "values"
            ):
                continue
            chain = ast.unparse(node.func.value)
            if (
                "update(InventoryLot)" in chain or "update(InventoryItem)" in chain
            ) and any(kw.arg in ("quantity", None) for kw in node.keywords):
                found.append(node.lineno)
        return found

    def test_the_scan_recognizes_a_bypass(self):
        assert self._offenders("update(InventoryLot).where(x).values(quantity=1)")
        assert self._offenders("delete(InventoryLot).where(x)")
        assert not self._offenders("update(InventoryItem).values(status=1)")

    def test_no_core_statement_changes_a_count(self):
        offenders = [
            f"{path.relative_to(APP)}:{line}"
            for path in sorted(APP.rglob("*.py"))
            for line in self._offenders(path.read_text())
        ]
        assert offenders == []
