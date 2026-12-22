"""EC2-49: a checklist trucks share keeps one running quantity per truck."""

import uuid
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select

from app.api.v1.endpoints import equipment_check as endpoints
from app.models.apparatus import (
    Apparatus,
    ApparatusStatus,
    ApparatusType,
    CheckItemDeployedLot,
    CheckItemTruckStock,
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
from app.models.training import (
    BasicApparatus,
    Shift,
    ShiftTemplate,
    ShiftTemplateEquipmentCheck,
)
from app.models.user import Organization, User
from app.services.equipment_check_service import EquipmentCheckService
from app.services.equipment_readiness_service import EquipmentReadinessService
from app.services.inventory_service import InventoryService
from app.services.truck_stock_service import TruckStockService

pytestmark = pytest.mark.integration


@pytest.fixture
async def rig(db_session, monkeypatch):
    """Two engines answering one checklist: four tourniquets in a sealed bag."""
    # It reads stock from a session of its own, which would wait on the rows
    # this test's open transaction holds.
    monkeypatch.setattr(EquipmentCheckService, "_raise_low_stock_reorder", AsyncMock())
    db = db_session
    org = Organization(name="Truck Stock FD", slug=f"ts-{uuid.uuid4().hex[:8]}")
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
    supply = InventoryItem(
        organization_id=org.id,
        category_id=category.id,
        name="Tourniquet",
        tracking_type="pool",
        quantity=0,
    )
    trucks = [
        Apparatus(
            organization_id=org.id,
            unit_number=unit,
            name=unit,
            apparatus_type_id=kind.id,
            status_id=in_service.id,
        )
        for unit in ("E1", "E2")
    ]
    checklist = EquipmentCheckTemplate(
        organization_id=org.id,
        name="Any Engine",
        check_timing="start_of_shift",
        apparatus_type="engine",
        is_active=True,
        created_at=datetime.now(timezone.utc) - timedelta(days=60),
    )
    db.add_all([supply, *trucks, checklist])
    await db.flush()
    bag = CheckTemplateCompartment(
        template_id=checklist.id, name="Bag", is_sealed=True, container_type="bag"
    )
    db.add(bag)
    await db.flush()
    item = CheckTemplateItem(
        compartment_id=bag.id,
        name="Tourniquet",
        check_type="count",
        expected_quantity=4,
        inventory_item_id=supply.id,
    )
    db.add(item)
    await db.flush()
    return SimpleNamespace(
        db=db,
        org=org,
        officer=officer,
        supply=supply,
        e1=str(trucks[0].id),
        e2=str(trucks[1].id),
        checklist=checklist,
        bag=bag,
        item=item,
        checks=EquipmentCheckService(db),
    )


async def _shift(rig, apparatus_id, template_id=None):
    start = datetime.now(timezone.utc) - timedelta(hours=1)
    shift = Shift(
        organization_id=rig.org.id,
        shift_date=start.date(),
        start_time=start,
        end_time=start + timedelta(hours=12),
        apparatus_id=apparatus_id,
        shift_officer_id=rig.officer.id,
        template_id=template_id,
    )
    rig.db.add(shift)
    await rig.db.flush()
    return shift


async def _count(rig, apparatus_id, quantity, seal=None, template_id=None):
    shift = await _shift(rig, apparatus_id, template_id)
    return await rig.checks.submit_check(
        shift.id,
        rig.org.id,
        rig.officer.id,
        {
            "template_id": rig.checklist.id,
            "items": [
                {
                    "template_item_id": rig.item.id,
                    "status": "pass",
                    "quantity_found": quantity,
                }
            ],
            "seals": (
                [
                    {
                        "template_compartment_id": rig.bag.id,
                        "seal_number": seal,
                        "intact": True,
                    }
                ]
                if seal
                else []
            ),
        },
        allow_manage=True,
    )


async def _aboard(rig, apparatus_id):
    shown = await rig.checks.get_item_deployed_lots(
        rig.item.id, rig.org.id, apparatus_id
    )
    return shown["quantity_on_truck"]


async def _lot(rig, quantity, expires=None, number="LOT-1"):
    lot = InventoryLot(
        organization_id=rig.org.id,
        inventory_item_id=rig.supply.id,
        lot_number=number,
        expiration_date=expires,
        quantity=quantity,
    )
    rig.db.add(lot)
    await rig.db.flush()
    return lot


class TestACheckCountsItsOwnTruck:
    async def test_a_count_does_not_reach_the_other_truck(self, rig):
        await _count(rig, rig.e1, 2)
        assert await _aboard(rig, rig.e1) == 2
        assert await _aboard(rig, rig.e2) == 4  # not counted: its target

    async def test_the_next_crew_is_shown_its_own_trucks_last_count(self, rig):
        await _count(rig, rig.e1, 2, seal="E1-SEAL")
        await _count(rig, rig.e2, 3, seal="E2-SEAL")

        async def prefill(apparatus_id):
            args = (rig.checklist.id, rig.org.id, apparatus_id)
            results = await rig.checks.get_last_check_results(*args)
            seals = await rig.checks.get_last_check_seals(*args)
            return (
                results[rig.item.id]["quantity_found"],
                seals[rig.bag.id]["seal_number"],
            )

        assert await prefill(rig.e1) == (2, "E1-SEAL")
        assert await prefill(rig.e2) == (3, "E2-SEAL")

    async def test_with_no_truck_named_nothing_is_prefilled(self, rig):
        await _count(rig, rig.e1, 2, seal="E1-SEAL")
        args = (rig.checklist.id, rig.org.id)
        assert await rig.checks.get_last_check_results(*args) == {}
        assert await rig.checks.get_last_check_seals(*args) == {}

    async def test_the_form_opens_on_its_own_trucks_figures(self, rig):
        await _count(rig, rig.e1, 2)

        async def shown(apparatus_id):
            template = await rig.checks.get_template(
                rig.checklist.id, rig.org.id, apparatus_id=apparatus_id
            )
            return template.compartments[0].items[0].quantity_on_truck

        assert await shown(rig.e1) == 2
        assert await shown(rig.e2) is None
        assert await shown(None) is None
        # Shown, not saved.
        await rig.db.flush()
        stored = await rig.db.scalar(
            select(CheckTemplateItem.quantity_on_truck).where(
                CheckTemplateItem.id == rig.item.id
            )
        )
        assert stored is None

    async def test_onboarding_apparatus_keep_their_own_counts(self, rig):
        for apparatus_id in (rig.e1, rig.e2):
            await rig.db.delete(await rig.db.get(Apparatus, apparatus_id))
        engines = [
            BasicApparatus(
                organization_id=rig.org.id,
                unit_number=unit,
                name=unit,
                apparatus_type="engine",
            )
            for unit in ("B1", "B2")
        ]
        rig.db.add_all(engines)
        await rig.db.flush()
        first, second = (str(e.id) for e in engines)
        await _count(rig, first, 1)
        assert await _aboard(rig, first) == 1
        assert await _aboard(rig, second) == 4
        results = await rig.checks.get_last_check_results(
            rig.checklist.id, rig.org.id, first
        )
        assert results[rig.item.id]["quantity_found"] == 1


class TestActingOnOneTruck:
    async def test_the_truck_has_to_be_named(self, rig):
        with pytest.raises(ValueError, match="Several apparatus share"):
            await rig.checks.set_item_quantity(rig.item.id, rig.org.id, rig.officer, 3)

    async def test_an_apparatus_of_another_department_is_refused(self, rig):
        with pytest.raises(ValueError, match="Apparatus not found"):
            await rig.checks.set_item_quantity(
                rig.item.id, rig.org.id, rig.officer, 3, str(uuid.uuid4())
            )

    async def test_used_recounted_and_cleared(self, rig):
        used = await rig.checks.report_item_used(
            rig.item.id,
            rig.org.id,
            rig.officer,
            quantity_used=3,
            apparatus_id=rig.e1,
        )
        assert (used["quantity_on_truck"], used["restock_needed"]) == (1, True)
        assert await _aboard(rig, rig.e2) == 4
        cleared = await rig.checks.clear_item_restock(
            rig.item.id, rig.org.id, rig.officer, rig.e1
        )
        assert cleared["restock_needed"] is False
        counted = await rig.checks.set_item_quantity(
            rig.item.id, rig.org.id, rig.officer, 4, rig.e1
        )
        assert counted["is_short"] is False
        rows = await rig.db.scalar(select(func.count(CheckItemTruckStock.id)))
        assert rows == 1

    async def test_a_swap_puts_the_lot_on_that_truck_only(self, rig):
        soon = date.today() + timedelta(days=10)
        lot = await _lot(rig, 5, soon)
        await _count(rig, rig.e1, 2)
        result = await rig.checks.swap_item_lot(
            rig.item.id,
            lot.id,
            rig.org.id,
            user=rig.officer,
            quantity=2,
            apparatus_id=rig.e1,
        )
        assert result["quantity_on_truck"] == 4
        assert result["expiration_date"] == soon
        assert (rig.item.lot_number, rig.item.expiration_date) == (None, None)
        assert await _aboard(rig, rig.e2) == 4
        shown = await rig.checks.get_item_deployed_lots(rig.item.id, rig.org.id, rig.e2)
        assert shown["lots"] == []

    async def test_a_lot_used_up_leaves_the_truck(self, rig):
        lot = await _lot(rig, 5)
        await _count(rig, rig.e1, 0)
        await rig.checks.swap_item_lot(
            rig.item.id,
            lot.id,
            rig.org.id,
            user=rig.officer,
            quantity=1,
            apparatus_id=rig.e1,
        )
        shown = await rig.checks.get_item_deployed_lots(rig.item.id, rig.org.id, rig.e1)
        await rig.checks.update_deployed_lot(
            rig.item.id,
            shown["lots"][0]["id"],
            rig.org.id,
            rig.officer,
            {"quantity": 0},
            apparatus_id=rig.e1,
        )
        assert await rig.db.scalar(select(func.count(CheckItemDeployedLot.id))) == 0
        assert await _aboard(rig, rig.e1) == 0


class TestTheSupplyScreens:
    async def test_the_worklist_names_the_short_truck(self, rig):
        await _count(rig, rig.e1, 1)
        overview = await rig.checks.get_supply_overview(rig.org.id)
        assert [
            (i["apparatus_id"], i["apparatus_name"], i["quantity_on_truck"])
            for i in overview["items"]
        ] == [(rig.e1, "E1", 1)]

    async def test_each_truck_is_a_deployment(self, rig):
        await _count(rig, rig.e1, 1)
        rows = await rig.checks.get_item_deployments(rig.supply.id, rig.org.id)
        assert sorted((r["apparatus_name"], r["quantity_on_truck"]) for r in rows) == [
            ("E1", 1),
            ("E2", None),
        ]

    async def test_apparatus_inventory_lists_the_shared_checklist(self, rig):
        await _count(rig, rig.e1, 1)

        async def on(apparatus_id):
            view = await rig.checks.get_apparatus_inventory(apparatus_id, rig.org.id)
            return view["compartments"][0]["items"][0]

        assert (await on(rig.e1))["quantity_on_truck"] == 1
        assert (await on(rig.e1))["restock_needed"] is True
        assert (await on(rig.e2))["quantity_on_truck"] == 4

    async def test_ready_stock_adds_up_every_truck(self, rig):
        await _count(rig, rig.e1, 1)
        inventory = InventoryService(rig.db)
        ids = [str(rig.supply.id)]
        assert await inventory.apparatus_ready_stock(rig.org.id, ids) == {
            ids[0]: {"quantity": 5, "uncounted": 1}
        }
        uncounted = await inventory.uncounted_positions(rig.org.id, ids)
        assert uncounted == {ids[0]: [(str(rig.item.id), rig.e2)]}
        places = await rig.checks.position_places(rig.org.id, uncounted[ids[0]])
        assert places == {
            (str(rig.item.id), rig.e2): {"apparatus_id": rig.e2, "where": "E2 › Bag"}
        }
        carried = await rig.checks.apparatus_places_for_items(rig.org.id, ids)
        assert carried[ids[0]] == {"count": 2, "places": ["E1 › Bag", "E2 › Bag"]}

    async def test_expiring_stock_names_the_truck(self, rig):
        soon = date.today() + timedelta(days=10)
        lot = await _lot(rig, 5, soon)
        await _count(rig, rig.e2, 0)
        await rig.checks.swap_item_lot(
            rig.item.id,
            lot.id,
            rig.org.id,
            user=rig.officer,
            quantity=4,
            apparatus_id=rig.e2,
        )
        rows = await rig.checks.apparatus_expiring_stock(
            rig.org.id, [ItemType.MEDICAL], days_ahead=30, today=date.today()
        )
        assert [(r["apparatus_id"], r["where"], r["quantity"]) for r in rows] == [
            (rig.e2, "E2 › Bag", 4)
        ]
        readiness = EquipmentReadinessService(rig.db)
        fleet = await readiness._load_fleet(rig.org.id)
        counts = await readiness._supply_counts(rig.org.id, fleet, 30, date.today())
        assert counts[rig.e2] == {"expiring": 1, "restock": 0}
        assert counts[rig.e1] == {"expiring": 0, "restock": 0}

    async def test_a_truck_with_its_own_checklist_is_not_counted_twice(self, rig):
        rig.db.add(
            EquipmentCheckTemplate(
                organization_id=rig.org.id,
                name="E2 Only",
                check_timing="start_of_shift",
                apparatus_id=rig.e2,
                is_active=True,
            )
        )
        await rig.db.flush()
        ready = await InventoryService(rig.db).apparatus_ready_stock(
            rig.org.id, [str(rig.supply.id)]
        )
        assert ready[str(rig.supply.id)]["quantity"] == 4

    async def test_a_shared_checklist_named_by_a_shift_keeps_its_stock(self, rig):
        """A shift template can name a shared checklist for a truck that has
        its own. What the crew put aboard through it is on that truck."""
        rig.db.add(
            EquipmentCheckTemplate(
                organization_id=rig.org.id,
                name="E1 Only",
                check_timing="start_of_shift",
                apparatus_id=rig.e1,
                is_active=True,
            )
        )
        lot = await _lot(rig, 5)
        await rig.checks.swap_item_lot(
            rig.item.id,
            lot.id,
            rig.org.id,
            user=rig.officer,
            quantity=3,
            apparatus_id=rig.e1,
        )
        inventory = await rig.checks.get_apparatus_inventory(rig.e1, rig.org.id)
        carried = [i for c in inventory["compartments"] for i in c["items"]]
        # The four it is meant to hold, never counted here, and the three.
        assert [i["quantity_on_truck"] for i in carried] == [7]

    async def test_a_checklist_named_by_a_shift_reports_what_ran_out(self, rig):
        """Counted at none, there is no stock to find the truck by; the shift
        template that names the checklist is what says the truck carries it."""
        day = ShiftTemplate(
            organization_id=rig.org.id,
            name="Day",
            start_time_of_day="07:00",
            end_time_of_day="19:00",
            duration_hours=12,
        )
        rig.db.add_all(
            [
                day,
                EquipmentCheckTemplate(
                    organization_id=rig.org.id,
                    name="E1 Only",
                    check_timing="start_of_shift",
                    apparatus_id=rig.e1,
                    is_active=True,
                ),
            ]
        )
        await rig.db.flush()
        link = ShiftTemplateEquipmentCheck(
            organization_id=rig.org.id,
            shift_template_id=day.id,
            equipment_check_template_id=rig.checklist.id,
        )
        rig.db.add(link)
        await rig.db.flush()
        await _count(rig, rig.e1, 0, template_id=day.id)

        async def carried():
            trucks = await TruckStockService(rig.db).trucks_by_checklist(rig.org.id)
            return set(trucks[rig.checklist.id])

        assert await carried() == {rig.e1, rig.e2}
        # Once nothing names it for this truck, an old zero is not a shortage.
        await rig.db.delete(link)
        await rig.db.flush()
        assert await carried() == {rig.e2}


class TestAShiftMovedToAnotherTruck:
    async def test_its_check_still_speaks_for_the_truck_it_was_done_on(self, rig):
        check = await _count(rig, rig.e1, 2, seal="E1-SEAL")
        shift = await rig.db.get(Shift, check.shift_id)
        shift.apparatus_id = rig.e2
        await rig.db.flush()

        async def prefill(apparatus_id):
            return await rig.checks.get_last_check_results(
                rig.checklist.id, rig.org.id, apparatus_id
            )

        assert (await prefill(rig.e1))[rig.item.id]["quantity_found"] == 2
        assert await prefill(rig.e2) == {}


class TestACheckNotOnAnApparatus:
    async def _replace_unit(self, rig):
        """Date a new unit on a check that names no apparatus."""
        line = CheckTemplateItem(
            compartment_id=rig.bag.id,
            name="Burn cream",
            check_type="date_lot",
            has_expiration=True,
            expiration_date=date.today() - timedelta(days=3),
        )
        rig.db.add(line)
        await rig.db.flush()
        new_date = date.today() + timedelta(days=200)
        await rig.checks.submit_standalone_check(
            rig.org.id,
            rig.officer.id,
            {
                "template_id": rig.checklist.id,
                "items": [
                    {
                        "template_item_id": line.id,
                        "status": "pass",
                        "expiration_found": new_date,
                    }
                ],
            },
        )
        await rig.db.refresh(line)
        return line, new_date

    async def test_it_does_not_date_what_the_trucks_carry(self, rig):
        line, new_date = await self._replace_unit(rig)
        assert line.expiration_date == date.today() - timedelta(days=3)

    async def test_a_checklist_no_truck_carries_keeps_its_own_record(self, rig):
        """A station's supply closet, say."""
        rig.checklist.apparatus_type = None
        line, new_date = await self._replace_unit(rig)
        assert line.expiration_date == new_date


class TestChangingWhichTrucksAChecklistCovers:
    async def _stock_e1(self, rig):
        await _count(rig, rig.e1, 1)
        lot = await _lot(rig, 5, date.today() + timedelta(days=90))
        await rig.checks.swap_item_lot(
            rig.item.id,
            lot.id,
            rig.org.id,
            user=rig.officer,
            quantity=2,
            apparatus_id=rig.e1,
        )

    async def _assign(self, rig, apparatus_id):
        await rig.checks.update_template(
            rig.checklist.id, rig.org.id, {"apparatus_id": apparatus_id}
        )

    async def _lots(self, rig, apparatus_id):
        shown = await rig.checks.get_item_deployed_lots(
            rig.item.id, rig.org.id, apparatus_id
        )
        return sorted((x["lot_number"] or "", x["quantity"]) for x in shown["lots"])

    async def test_its_stock_follows_it_to_one_truck_and_back(self, rig):
        await self._stock_e1(rig)
        await _count(rig, rig.e2, 4)
        aboard = await self._lots(rig, rig.e1)
        assert ("LOT-1", 2) in aboard
        assert await _aboard(rig, rig.e1) == 3

        await self._assign(rig, rig.e1)
        assert await self._lots(rig, None) == aboard
        assert await _aboard(rig, None) == 3

        await self._assign(rig, None)
        assert await self._lots(rig, rig.e1) == aboard
        assert await _aboard(rig, rig.e1) == 3
        assert await _aboard(rig, rig.e2) == 4

        # Nothing is left behind for the other trucks to be read as carrying.
        item = await rig.db.scalar(
            select(CheckTemplateItem)
            .where(CheckTemplateItem.id == rig.item.id)
            .execution_options(populate_existing=True)
        )
        assert (item.quantity_on_truck, item.expiration_date) == (None, None)
        assert item.deployed_lots == []

    async def test_a_truck_with_nothing_recorded_takes_the_checklists_own(self, rig):
        rig.item.expiration_date = date(2099, 1, 1)
        await rig.db.flush()
        await self._assign(rig, rig.e1)
        item = await rig.db.scalar(
            select(CheckTemplateItem)
            .where(CheckTemplateItem.id == rig.item.id)
            .execution_options(populate_existing=True)
        )
        assert item.expiration_date == date(2099, 1, 1)

    async def _swap(self, rig, apparatus_id, number, expires=None):
        lot = await _lot(rig, 5, expires, number)
        await rig.checks.swap_item_lot(
            rig.item.id,
            lot.id,
            rig.org.id,
            user=rig.officer,
            quantity=1,
            apparatus_id=apparatus_id,
        )

    async def _date_line(self, rig, **values):
        line = CheckTemplateItem(
            compartment_id=rig.bag.id,
            name="AED pads",
            check_type="date_lot",
            has_expiration=True,
            **values,
        )
        rig.db.add(line)
        await rig.db.flush()
        return line

    async def test_moving_it_to_another_truck_keeps_each_trucks_lots(self, rig):
        """The first truck's lots stayed on the checklist and became the
        second's, whose own were then deleted when it was shared again."""
        await _count(rig, rig.e1, 0)
        await _count(rig, rig.e2, 0)
        await self._swap(rig, rig.e1, "LOT-A")
        await self._swap(rig, rig.e2, "LOT-B")

        await self._assign(rig, rig.e1)
        assert await self._lots(rig, None) == [("LOT-A", 1)]
        await self._assign(rig, rig.e2)
        assert await self._lots(rig, None) == [("LOT-B", 1)]
        await self._assign(rig, None)
        assert await self._lots(rig, rig.e1) == [("LOT-A", 1)]
        assert await self._lots(rig, rig.e2) == [("LOT-B", 1)]

    async def test_a_dated_lot_is_still_judged_on_its_own_truck(self, rig):
        """The line did not track expiry; the truck's dated lot made it."""
        await _count(rig, rig.e1, 0)
        await self._swap(rig, rig.e1, "LOT-A", date.today() + timedelta(days=5))
        await self._assign(rig, rig.e1)
        item = await rig.db.get(CheckTemplateItem, rig.item.id)
        await rig.db.refresh(item)
        assert item.has_expiration is True

    async def test_a_date_alone_keeps_the_truck_in_the_stock_views(self, rig):
        """E1 has a checklist of its own, so only what is recorded on the
        shared one says it carries the pads."""
        rig.checklist.apparatus_id = rig.e1
        rig.checklist.apparatus_type = None
        rig.db.add(
            EquipmentCheckTemplate(
                organization_id=rig.org.id,
                name="E1 daily",
                check_timing="start_of_shift",
                apparatus_id=rig.e1,
                is_active=True,
            )
        )
        await self._date_line(rig, expiration_date=date.today() + timedelta(days=9))
        await rig.checks.update_template(
            rig.checklist.id,
            rig.org.id,
            {"apparatus_id": None, "apparatus_type": "engine"},
        )
        carried = await TruckStockService(rig.db).trucks_by_checklist(rig.org.id)
        assert rig.e1 in carried[str(rig.checklist.id)]

    async def test_a_date_line_dated_on_a_truck_can_be_published(self, rig):
        """Its date left the checklist with the truck, and no date is right
        for every truck, so publishing does not ask for one."""
        rig.checklist.apparatus_id = rig.e1
        line = await self._date_line(
            rig, expiration_date=date.today() + timedelta(days=9)
        )
        await rig.checks.update_template(
            rig.checklist.id, rig.org.id, {"apparatus_id": None, "is_active": False}
        )
        published = await rig.checks.update_template(
            rig.checklist.id, rig.org.id, {"is_active": True}
        )
        assert published.is_active is True
        shown = {i.id: i for c in published.compartments for i in c.items}
        assert shown[line.id].expiration_date is None
        assert shown[line.id].dated_per_truck is True
        assert shown[rig.item.id].dated_per_truck is False

    async def test_a_truck_with_no_date_cannot_pass_the_line(self, rig):
        """E1's date published the checklist; E2's pads have none."""
        line = await self._date_line(rig)
        shift = await _shift(rig, rig.e2)

        async def answer(**values):
            return await rig.checks.submit_check(
                shift.id,
                rig.org.id,
                rig.officer.id,
                {
                    "template_id": rig.checklist.id,
                    "items": [
                        {
                            "template_item_id": rig.item.id,
                            "status": "pass",
                            "quantity_found": 24,
                        },
                        {"template_item_id": line.id, "status": "pass", **values},
                    ],
                },
                allow_manage=True,
            )

        with pytest.raises(ValueError, match="AED pads"):
            await answer()
        new_date = date.today() + timedelta(days=200)
        await answer(expiration_found=new_date)
        carried = await TruckStockService(rig.db).for_trucks(
            rig.org.id, [line], {rig.e2: "E2"}
        )
        assert carried[(str(line.id), rig.e2)].expiration_date == new_date

    async def test_a_date_line_dated_nowhere_still_cannot_be_published(self, rig):
        await self._date_line(rig)
        rig.checklist.is_active = False
        await rig.db.flush()
        with pytest.raises(ValueError, match="AED pads"):
            await rig.checks.update_template(
                rig.checklist.id, rig.org.id, {"is_active": True}
            )


class TestACheckStartedOnAnEarlierVersion:
    """The old version keeps its questions; each truck keeps its own counts."""

    @pytest.fixture
    async def started_on(self, rig):
        await _count(rig, rig.e1, 1)
        await _count(rig, rig.e2, 3)
        rig.shift_id = (await _shift(rig, rig.e1)).id
        rig.spare = CheckTemplateItem(
            compartment_id=rig.bag.id,
            name="Spare pouch",
            sort_order=1,
            check_type="present",
            # Optional, so a check can be saved before it is answered.
            is_required=False,
        )
        rig.db.add(rig.spare)
        await rig.db.flush()
        rig.ids = SimpleNamespace(
            org=rig.org.id,
            officer=rig.officer.id,
            checklist=rig.checklist.id,
            item=rig.item.id,
            spare=rig.spare.id,
        )
        rig.db.expire_all()
        await rig.checks.update_template(
            rig.ids.checklist, rig.ids.org, {"is_active": True}
        )
        return await rig.db.scalar(
            select(EquipmentCheckTemplate.content_revision).where(
                EquipmentCheckTemplate.id == rig.ids.checklist
            )
        )

    async def _reword(self, rig):
        await rig.checks.update_item(
            rig.ids.item, rig.ids.org, {"name": "Tourniquet, CAT"}
        )

    async def _file(self, rig, started_on, quantity, spare="pass"):
        return await rig.checks.submit_check(
            rig.shift_id,
            rig.ids.org,
            rig.ids.officer,
            {
                "template_id": rig.ids.checklist,
                "content_revision": started_on,
                "items": [
                    {
                        "template_item_id": rig.ids.item,
                        "status": "pass",
                        "quantity_found": quantity,
                    },
                    {"template_item_id": rig.ids.spare, "status": spare},
                ],
            },
            allow_manage=True,
        )

    async def _aboard(self, rig, apparatus_id):
        shown = await rig.checks.get_item_deployed_lots(
            rig.ids.item, rig.ids.org, apparatus_id
        )
        return shown["quantity_on_truck"]

    async def test_it_opens_on_its_own_trucks_count(self, rig, started_on):
        await self._reword(rig)

        for truck, count in ((rig.e1, 1), (rig.e2, 3)):
            shown = await rig.checks.get_template_revision(
                rig.ids.checklist, rig.ids.org, started_on, apparatus_id=truck
            )
            line = shown.compartments[0].items[0]
            assert (line.name, line.quantity_on_truck) == ("Tourniquet", count)

    async def test_filing_it_counts_its_own_truck(self, rig, started_on):
        await self._reword(rig)

        check = await self._file(rig, started_on, 2)

        assert check.template_revision == started_on
        assert await self._aboard(rig, rig.e1) == 2
        assert await self._aboard(rig, rig.e2) == 3

    async def test_finishing_it_after_a_move_leaves_the_new_truck_alone(
        self, rig, started_on
    ):
        """The answers are about the first truck; the line is now the second's."""
        saved = await self._file(rig, started_on, 2, spare="not_checked")
        assert saved.overall_status == "incomplete"
        saved_id = saved.id
        await rig.checks.update_template(
            rig.ids.checklist, rig.ids.org, {"apparatus_id": rig.e2}
        )
        assert await self._aboard(rig, None) == 3
        await self._reword(rig)

        done = await self._file(rig, started_on, 4)

        assert (done.id, done.overall_status) == (saved_id, "pass")
        assert await self._aboard(rig, None) == 3


async def test_using_the_last_unit_of_the_last_lot_leaves_none(rig):
    """The stored count was read back as the total once no lot was left."""
    rig.checklist.apparatus_id = rig.e1
    rig.checklist.apparatus_type = None
    lot = await _lot(rig, 5)
    await _count(rig, rig.e1, 0)
    await rig.checks.swap_item_lot(rig.item.id, lot.id, rig.org.id, user=rig.officer)
    used = await rig.checks.report_item_used(
        rig.item.id, rig.org.id, rig.officer, quantity_used=1
    )
    assert used["quantity_on_truck"] == 0


class TestTrucksToCheck:
    """Outside a shift, the member is asked which truck the check is for."""

    @staticmethod
    async def _names(rig):
        rows = await TruckStockService(rig.db).trucks_to_check(
            rig.org.id, rig.checklist.id
        )
        return [r["name"] for r in rows]

    async def test_a_type_checklist_offers_its_trucks(self, rig):
        assert await self._names(rig) == ["E1", "E2"]

    async def test_a_truck_with_its_own_checklist_is_left_out(self, rig):
        rig.db.add(
            EquipmentCheckTemplate(
                organization_id=rig.org.id,
                name="E2 Only",
                check_timing="start_of_shift",
                apparatus_id=rig.e2,
                is_active=True,
            )
        )
        await rig.db.flush()
        assert await self._names(rig) == ["E1"]

    async def test_the_type_is_matched_by_its_code(self, rig):
        """The crew list spells a ladder "ladder/aerial", which matched none."""
        kind = await rig.db.scalar(
            select(ApparatusType).where(ApparatusType.organization_id == rig.org.id)
        )
        kind.name = "Engine/Pumper"
        await rig.db.flush()
        assert await self._names(rig) == ["E1", "E2"]

    async def test_a_checklist_for_one_truck_offers_none(self, rig):
        rig.checklist.apparatus_id = rig.e1
        await rig.db.flush()
        assert await self._names(rig) == []

    async def test_another_department_sees_nothing(self, rig):
        rows = await TruckStockService(rig.db).trucks_to_check(
            str(uuid.uuid4()), rig.checklist.id
        )
        assert rows == []

    async def test_a_member_is_not_told_the_trucks_of_a_checklist_they_cannot_open(
        self, rig, monkeypatch
    ):
        monkeypatch.setattr(
            endpoints,
            "_collect_user_permissions",
            lambda user: {"inventory.check_submit"},
        )

        async def offered():
            return await endpoints.get_template_apparatus(
                str(rig.checklist.id), db=rig.db, current_user=rig.officer
            )

        assert [t["id"] for t in await offered()] == [rig.e1, rig.e2]
        rig.checklist.assigned_positions = ["driver"]
        await rig.db.flush()
        with pytest.raises(HTTPException) as refused:
            await offered()
        assert refused.value.status_code == 404
