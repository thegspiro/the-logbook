"""Inventory owner decisions of 2026-12-16: INV2-15, INV2-28, INV2-61."""

import uuid
from datetime import timedelta

import pytest
from sqlalchemy import func, select

from app.models.inventory import (
    EquipmentKit,
    EquipmentKitItem,
    InventoryCategory,
    InventoryItem,
    InventoryLot,
    ItemIssuance,
    ItemType,
    MemberSizePreferences,
    ReorderRequest,
    ReorderStatus,
    TrackingType,
)
from app.models.user import Organization, User
from app.services.inventory_service import InventoryService
from app.utils.org_timezone import org_today

pytestmark = pytest.mark.integration


async def _org(db):
    org = Organization(name="Stock FD", slug=f"stock-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    return org


async def _member(db, org, shirt_size=None):
    tag = uuid.uuid4().hex[:8]
    user = User(
        organization_id=org.id,
        username=f"m-{tag}",
        email=f"m-{tag}@example.com",
        first_name="Sam",
        last_name=tag,
        password_hash="x",
        status="active",
    )
    db.add(user)
    await db.flush()
    if shirt_size:
        db.add(
            MemberSizePreferences(
                organization_id=org.id, user_id=user.id, shirt_size=shirt_size
            )
        )
        await db.flush()
    return user


async def _category(db, org, name="Polos", item_type=ItemType.UNIFORM):
    category = InventoryCategory(organization_id=org.id, name=name, item_type=item_type)
    db.add(category)
    await db.flush()
    return category


async def _item(db, org, name, category=None, *, quantity=0, size=None):
    item = InventoryItem(
        organization_id=org.id,
        name=name,
        category_id=category.id if category else None,
        tracking_type=TrackingType.POOL,
        quantity=quantity,
        size=size,
    )
    db.add(item)
    await db.flush()
    return item


async def _lot(db, org, item, days, number):
    lot = InventoryLot(
        organization_id=org.id,
        inventory_item_id=item.id,
        lot_number=number,
        quantity=2,
        expiration_date=org_today(org) + timedelta(days=days),
    )
    db.add(lot)
    await db.flush()
    return lot


async def _held(db, user):
    return await db.scalar(
        select(func.count(ItemIssuance.id)).where(ItemIssuance.user_id == user.id)
    )


class TestExpiringLots:
    async def test_recalled_lots_are_reported_apart(self, db_session):
        org = await _org(db_session)
        item = await _item(db_session, org, "Glow Stick")
        expired = await _lot(db_session, org, item, -1, "OLD")
        soon = await _lot(db_session, org, item, 10, "SOON")
        # Far from its date, but under recall, so it is pulled now.
        recalled = await _lot(db_session, org, item, 300, "BAD")
        service = InventoryService(db_session)
        await service.record_lot_recall(org.id, item.id, "SOON", None, None)
        await service.record_lot_recall(org.id, item.id, "BAD", None, None)

        expiring = await service.get_expiring_lots(org.id, 30, include_recalled=False)
        # An item in no category is still found.
        pulled = await service.get_recalled_shelf_lots(org.id)

        assert [lot.id for lot, _ in expiring] == [expired.id]
        assert {lot.id for lot, _ in pulled} == {soon.id, recalled.id}


class TestImpactPlannerRunTwice:
    async def test_a_second_bulk_issue_hands_out_nothing(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org, "M")
        polos = await _category(db_session, org)
        await _item(db_session, org, "Polo M", polos, quantity=5, size="M")
        filters = {"size_field": "shirt", "stock_category_id": polos.id}
        service = InventoryService(db_session)

        first = await service.bulk_issue_from_plan(org.id, filters, member.id)
        second = await service.bulk_issue_from_plan(org.id, filters, member.id)

        assert (first["issued_count"], second["issued_count"]) == (1, 0)
        assert await _held(db_session, member) == 1

    async def test_open_reorders_reduce_the_shortfall(self, db_session):
        org = await _org(db_session)
        buyer = await _member(db_session, org, "M")
        await _member(db_session, org, "M")
        polos = await _category(db_session, org)
        filters = {"size_field": "shirt", "stock_category_id": polos.id}
        service = InventoryService(db_session)

        first = await service.create_reorder_from_plan(org.id, filters, {}, buyer.id)
        second = await service.create_reorder_from_plan(org.id, filters, {}, buyer.id)

        assert first["total_quantity"] == 2
        assert second["created_count"] == 0

        order = await db_session.scalar(
            select(ReorderRequest).where(ReorderRequest.organization_id == org.id)
        )
        order.status = ReorderStatus.CANCELLED
        await db_session.flush()
        third = await service.create_reorder_from_plan(org.id, filters, {}, buyer.id)
        assert third["total_quantity"] == 2

    async def test_only_what_is_still_to_arrive_counts(self, db_session):
        org = await _org(db_session)
        for _ in range(3):
            await _member(db_session, org, "M")
        polos = await _category(db_session, org)
        medium = await _item(db_session, org, "Polo", polos, size="M")
        db_session.add(
            ReorderRequest(
                organization_id=org.id,
                item_id=medium.id,
                item_name="Polo",
                quantity_requested=3,
                quantity_received=2,
                status=ReorderStatus.PARTIALLY_RECEIVED,
            )
        )
        await db_session.flush()

        plan = await InventoryService(db_session).analyze_impact(
            org.id, {"size_field": "shirt", "stock_category_id": polos.id}
        )

        (row,) = plan["size_breakdown"]
        assert (row["needing"], row["on_order"], row["shortfall"]) == (3, 1, 2)


class TestKitLineWithNoItem:
    async def _kit(self, db, org, *, category=None, optional=False):
        kit = EquipmentKit(organization_id=org.id, name="Recruit Kit")
        db.add(kit)
        await db.flush()
        line = EquipmentKitItem(
            kit_id=kit.id,
            category_id=category.id if category else None,
            item_name="Any polo",
            quantity=1,
            optional=optional,
        )
        db.add(line)
        await db.flush()
        return kit.id, line.id

    async def _issue(self, db, kit_id, member_id, org_id, pick=None):
        return await InventoryService(db).issue_kit_to_member(
            kit_id=kit_id,
            user_id=member_id,
            organization_id=org_id,
            issued_by=member_id,
            selections=pick,
        )

    async def test_a_required_line_waits_for_a_pick(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        polos = await _category(db_session, org)
        polo = await _item(db_session, org, "Polo", polos, quantity=5)
        kit_id, line_id = await self._kit(db_session, org, category=polos)
        org_id, member_id, polo_id, category_id = org.id, member.id, polo.id, polos.id
        await db_session.commit()

        plan, _ = await InventoryService(db_session).get_kit_issue_plan(
            kit_id, member_id, org_id
        )
        assert plan["lines"][0]["issuable"] is False
        assert plan["lines"][0]["category_id"] == category_id

        issued, err = await self._issue(db_session, kit_id, member_id, org_id)
        assert issued is None
        assert err == "Pick an item for Any polo"

        issued, err = await self._issue(
            db_session, kit_id, member_id, org_id, {line_id: polo_id}
        )
        assert err is None
        assert [str(row.item_id) for row in issued] == [polo_id]

    async def test_a_pick_outside_the_lines_category_is_refused(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        polos = await _category(db_session, org)
        boots = await _category(db_session, org, "Boots")
        boot = await _item(db_session, org, "Boot", boots, quantity=5)
        kit_id, line_id = await self._kit(db_session, org, category=polos)

        issued, err = await self._issue(
            db_session, kit_id, member.id, org.id, {line_id: boot.id}
        )

        assert issued is None
        assert err == "That item cannot be issued for Any polo"

    async def test_another_departments_item_is_refused(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        other = await _org(db_session)
        foreign = await _item(db_session, other, "Polo", quantity=5)
        kit_id, line_id = await self._kit(db_session, org)

        issued, err = await self._issue(
            db_session, kit_id, member.id, org.id, {line_id: foreign.id}
        )

        assert issued is None
        assert err == "That item cannot be issued for Any polo"

    async def test_an_optional_line_may_be_left_out(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        kit_id, _ = await self._kit(db_session, org, optional=True)

        issued, err = await self._issue(db_session, kit_id, member.id, org.id)

        assert (issued, err) == ([], None)
