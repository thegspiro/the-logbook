"""What a truck carries is read from the truck, not from the line's wording.

EC2-38: a position's own lot and date end where its lots begin.
EC2-39: a recall finds units by what they are, after their line is relinked.
EC2-41: the supply views stay on the published checklist while it is edited.
"""

import uuid
from datetime import date, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.models.apparatus import (
    Apparatus,
    ApparatusStatus,
    ApparatusType,
    CheckItemDeployedLot,
    CheckTemplateCompartment,
    CheckTemplateItem,
    EquipmentCheckTemplate,
)
from app.models.inventory import (
    InventoryCategory,
    InventoryItem,
    InventoryLot,
    ItemType,
)
from app.models.user import Organization, User
from app.services.equipment_check_service import EquipmentCheckService
from app.services.inventory_service import InventoryService

pytestmark = pytest.mark.integration


@pytest.fixture
async def rig(db_session, monkeypatch):
    """One engine whose own checklist, in use, holds one linked position."""
    # It reads stock from a session of its own, which would wait on the rows
    # this test's open transaction holds.
    monkeypatch.setattr(EquipmentCheckService, "_raise_low_stock_reorder", AsyncMock())
    db = db_session
    org = Organization(name="Lots FD", slug=f"lots-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    officer = User(
        organization_id=org.id,
        username=f"officer-{org.id[:8]}",
        email=f"officer-{org.id[:8]}@example.org",
        first_name="Olive",
        last_name="Officer",
    )
    kind = ApparatusType(organization_id=org.id, name="Engine", code="engine")
    in_service = ApparatusStatus(
        organization_id=org.id, name="In Service", code="in_service", is_available=True
    )
    category = InventoryCategory(
        organization_id=org.id, name="EMS", item_type=ItemType.MEDICAL
    )
    db.add_all([officer, kind, in_service, category])
    await db.flush()
    supply, other = (
        InventoryItem(
            organization_id=org.id,
            category_id=category.id,
            name=name,
            tracking_type="pool",
            quantity=0,
        )
        for name in ("Epinephrine", "Glucose")
    )
    truck = Apparatus(
        organization_id=org.id,
        unit_number="E1",
        name="E1",
        apparatus_type_id=kind.id,
        status_id=in_service.id,
    )
    db.add_all([supply, other, truck])
    await db.flush()
    checks = EquipmentCheckService(db)
    checklist = await checks.create_template(
        organization_id=org.id,
        created_by=officer.id,
        data={
            "name": "E1 Daily",
            "check_timing": "start_of_shift",
            "apparatus_id": truck.id,
            "is_active": True,
            "compartments": [
                {
                    "name": "Bag",
                    "items": [
                        {
                            "name": "Epinephrine",
                            "check_type": "count",
                            "expected_quantity": 2,
                            "inventory_item_id": supply.id,
                            "has_expiration": True,
                        }
                    ],
                }
            ],
        },
    )
    bag = checklist.compartments[0]
    return SimpleNamespace(
        db=db,
        org=org,
        officer=officer,
        supply=supply,
        other=other,
        truck=truck,
        checklist=checklist,
        bag=bag,
        item=bag.items[0],
        checks=checks,
    )


async def _aboard(rig, number, expires, quantity=2):
    """Units of the supply, swapped onto the truck from a shelf lot."""
    lot = InventoryLot(
        organization_id=rig.org.id,
        inventory_item_id=rig.supply.id,
        lot_number=number,
        expiration_date=expires,
        quantity=quantity,
    )
    rig.db.add(lot)
    await rig.checks.set_item_quantity(rig.item.id, rig.org.id, rig.officer, 0)
    await rig.checks.swap_item_lot(
        rig.item.id, lot.id, rig.org.id, user=rig.officer, quantity=quantity
    )


async def _expiring(rig, **options):
    rows = await rig.checks.apparatus_expiring_stock(
        rig.org.id, [ItemType.MEDICAL], days_ahead=30, today=date.today(), **options
    )
    return [(r["item_name"], r["lot_number"]) for r in rows]


async def _use_up(rig):
    shown = await rig.checks.get_item_deployed_lots(rig.item.id, rig.org.id)
    for lot in shown["lots"]:
        await rig.checks.update_deployed_lot(
            rig.item.id, lot["id"], rig.org.id, rig.officer, {"quantity": 0}
        )


class TestCorrectingALotAboard:
    async def test_a_lower_count_is_weighed_for_a_reorder(self, rig):
        """As a recount of the whole position already is."""
        await _aboard(rig, "SHELF", date.today() + timedelta(days=90))
        reorder = EquipmentCheckService._raise_low_stock_reorder
        reorder.reset_mock()

        await _use_up(rig)

        reorder.assert_awaited_once_with(
            rig.org.id, str(rig.supply.id), str(rig.officer.id)
        )


class TestTheLinesOwnLot:
    async def test_does_not_come_back_when_the_last_lot_is_used(self, rig):
        soon = date.today() + timedelta(days=5)
        rig.item.lot_number, rig.item.expiration_date = "TYPED", soon
        await rig.db.flush()
        assert await _expiring(rig) == [("Epinephrine", "TYPED")]

        await _aboard(rig, "SHELF", soon)
        await _use_up(rig)

        assert (rig.item.lot_number, rig.item.expiration_date) == (None, None)
        assert await _expiring(rig) == []


class TestARelinkedLine:
    async def test_its_old_units_are_still_found(self, rig):
        await _aboard(rig, "BAD-1", date.today() + timedelta(days=400))
        await InventoryService(rig.db).record_lot_recall(
            rig.org.id, rig.supply.id, "BAD-1", None, rig.officer.id
        )

        await rig.checks.update_item(
            rig.item.id, rig.org.id, {"inventory_item_id": rig.other.id}
        )
        await rig.checks.update_template(
            rig.checklist.id, rig.org.id, {"is_active": True}
        )

        (row,) = await rig.checks.get_item_deployments(rig.supply.id, rig.org.id)
        assert (row["lot_number"], row["quantity_on_truck"]) == ("BAD-1", 2)
        assert await _expiring(rig, include_recalled=True) == [("Epinephrine", "BAD-1")]
        places = await rig.checks.apparatus_places_for_items(
            rig.org.id, [rig.supply.id]
        )
        assert places[rig.supply.id]["count"] == 1

    async def test_a_lot_typed_on_the_line_goes_with_the_old_item(self, rig):
        """Before the relink the line's own lot number becomes a lot, which
        carries the item it is. Left on the line it would read as the new one."""
        await rig.checks.set_item_quantity(rig.item.id, rig.org.id, rig.officer, 2)
        rig.item.lot_number = "TYPED"
        await rig.db.flush()

        await rig.checks.update_item(
            rig.item.id, rig.org.id, {"inventory_item_id": rig.other.id}
        )

        lots = (await rig.checks.get_item_deployed_lots(rig.item.id, rig.org.id))[
            "lots"
        ]
        stored = await rig.db.get(CheckItemDeployedLot, lots[0]["id"])
        assert (stored.lot_number, stored.quantity, stored.inventory_item_id) == (
            "TYPED",
            2,
            rig.supply.id,
        )

    async def test_they_go_once_the_units_are_used(self, rig):
        await _aboard(rig, "OLD", date.today() + timedelta(days=400))
        await rig.checks.update_item(
            rig.item.id, rig.org.id, {"inventory_item_id": rig.other.id}
        )
        await rig.checks.update_template(
            rig.checklist.id, rig.org.id, {"is_active": True}
        )

        await _use_up(rig)

        assert await rig.checks.get_item_deployments(rig.supply.id, rig.org.id) == []


class TestAChecklistBeingEdited:
    async def _draft(self, rig):
        await rig.checks.update_template(
            rig.checklist.id, rig.org.id, {"is_active": False, "draft_edit": True}
        )

    async def test_the_supply_views_stay_on_the_published_version(self, rig):
        await _aboard(rig, "SHELF", date.today() + timedelta(days=5))
        await self._draft(rig)
        await rig.checks.update_item(
            rig.item.id, rig.org.id, {"name": "Epi pens", "expected_quantity": 9}
        )
        await rig.checks.add_item(
            rig.bag.id,
            rig.org.id,
            {
                "name": "Spare epinephrine",
                "check_type": "count",
                "expected_quantity": 1,
                "inventory_item_id": rig.supply.id,
            },
        )

        (row,) = await rig.checks.get_item_deployments(rig.supply.id, rig.org.id)
        assert (row["item_name"], row["target_quantity"]) == ("Epinephrine", 2)
        inventory = await rig.checks.get_apparatus_inventory(rig.truck.id, rig.org.id)
        assert [
            i["item_name"] for c in inventory["compartments"] for i in c["items"]
        ] == ["Epinephrine"]
        assert await _expiring(rig) == [("Epinephrine", "SHELF")]

    async def test_what_is_aboard_is_read_live(self, rig):
        await self._draft(rig)

        await _aboard(rig, "NEW", date.today() + timedelta(days=5), quantity=1)

        (row,) = await rig.checks.get_item_deployments(rig.supply.id, rig.org.id)
        assert (row["lot_number"], row["quantity_on_truck"]) == ("NEW", 1)

    async def test_publishing_moves_them_to_the_new_version(self, rig):
        await self._draft(rig)
        await rig.checks.update_item(
            rig.item.id, rig.org.id, {"name": "Epi pens", "expected_quantity": 3}
        )

        await rig.checks.update_template(
            rig.checklist.id, rig.org.id, {"is_active": True}
        )
        await self._draft(rig)

        (row,) = await rig.checks.get_item_deployments(rig.supply.id, rig.org.id)
        assert (row["item_name"], row["target_quantity"]) == ("Epi pens", 3)

    async def test_an_edit_that_starts_with_its_structure_counts_too(self, rig):
        """Changing a line takes the checklist off the crews' list by itself."""
        await rig.checks.update_item(rig.item.id, rig.org.id, {"name": "Epi pens"})
        template = await rig.db.get(EquipmentCheckTemplate, rig.checklist.id)
        assert template.is_active is False

        (row,) = await rig.checks.get_item_deployments(rig.supply.id, rig.org.id)
        assert row["item_name"] == "Epinephrine"

    async def test_turning_it_off_takes_its_stock_off(self, rig):
        await _aboard(rig, "SHELF", date.today() + timedelta(days=5))

        await rig.checks.update_template(
            rig.checklist.id, rig.org.id, {"is_active": False}
        )

        assert await rig.checks.get_item_deployments(rig.supply.id, rig.org.id) == []
        assert await _expiring(rig) == []

    async def test_a_checklist_never_published_shows_nothing(self, rig):
        draft = EquipmentCheckTemplate(
            organization_id=rig.org.id,
            name="Not ready",
            check_timing="start_of_shift",
            apparatus_id=rig.truck.id,
            is_active=False,
        )
        rig.db.add(draft)
        await rig.db.flush()
        shelf = CheckTemplateCompartment(template_id=draft.id, name="Shelf")
        rig.db.add(shelf)
        await rig.db.flush()
        rig.db.add(
            CheckTemplateItem(
                compartment_id=shelf.id,
                name="Glucose",
                check_type="count",
                inventory_item_id=rig.other.id,
            )
        )
        await rig.db.flush()

        assert await rig.checks.get_item_deployments(rig.other.id, rig.org.id) == []
