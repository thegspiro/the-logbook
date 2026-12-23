"""Owner decisions of 2026-12-16 about inventory counts, write-offs and charges.

INV2-11, INV2-14, INV2-26, INV2-27, INV2-31 and INV2-63 in
docs/KNOWN_LIMITATIONS.md.
"""

import uuid
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.models.audit import AuditLog
from app.models.inventory import (
    InventoryItem,
    InventoryLot,
    ItemAssignment,
    ItemCondition,
    ItemIssuance,
    ItemStatus,
    WriteOffRequest,
)
from app.models.user import Organization, User, UserStatus
from app.services.inventory_last_seen_service import InventoryLastSeenService
from app.services.inventory_service import (
    InventoryService,
    IssuanceChargeChangedError,
    LotHoldsUnitsError,
    LotQuantityChangedError,
)

pytestmark = [pytest.mark.integration]


def _id() -> str:
    return str(uuid.uuid4())


@pytest.fixture
async def dept(db_session):
    org = Organization(
        id=_id(), name="Counts FD", slug=f"counts-{_id()[:8]}", timezone="UTC"
    )
    db_session.add(org)
    await db_session.flush()
    people = []
    for name in ("chief", "quartermaster", "member"):
        person = User(
            id=_id(),
            organization_id=org.id,
            username=f"{name}-{_id()[:6]}",
            email=f"{name}-{_id()[:6]}@example.com",
            first_name=name.title(),
            last_name="Test",
            password_hash="x",
            status=UserStatus.ACTIVE,
        )
        db_session.add(person)
        people.append(person)
    await db_session.flush()
    return (org, *people)


async def _item(db_session, org, **values) -> InventoryItem:
    item = InventoryItem(
        id=_id(),
        organization_id=org.id,
        name=values.pop("name", "Radio"),
        condition=ItemCondition.GOOD,
        status=ItemStatus.AVAILABLE,
        **values,
    )
    db_session.add(item)
    await db_session.flush()
    return item


async def _lot(db_session, org, quantity: int) -> InventoryLot:
    item = await _item(db_session, org, name="Gauze", tracking_type="pool")
    lot = InventoryLot(
        id=_id(), organization_id=org.id, inventory_item_id=item.id, quantity=quantity
    )
    db_session.add(lot)
    # Committed: a refused edit rolls back, and must not take the lot with it.
    await db_session.commit()
    return lot


async def _request(svc, org, item, requester, reason="lost"):
    return await svc.create_write_off_request(
        item_id=item.id,
        organization_id=org.id,
        requested_by=requester.id,
        reason=reason,
        description="Gone",
    )


async def _review(svc, org, write_off, reviewer, decision="approved"):
    review = next(
        r for r in await svc.get_write_off_requests(org.id) if r["id"] == write_off
    )
    return await svc.review_write_off(
        write_off_id=write_off,
        organization_id=org.id,
        reviewed_by=reviewer.id,
        decision=decision,
        review_notes="Checked",
        acknowledgement=True,
        expected_item_status=review["current_status"],
        expected_holder_signature=review["holder_signature"],
    )


class TestLotCounts:
    async def test_a_stale_count_is_refused_and_nothing_is_saved(
        self, db_session, dept
    ):
        org, *_ = dept
        lot_id = (await _lot(db_session, org, 7)).id

        with pytest.raises(LotQuantityChangedError, match="changed to 7"):
            await InventoryService(db_session).update_lot(
                lot_id,
                org.id,
                {"quantity": 12, "expected_quantity": 10, "lot_number": "B2"},
            )

        lot = await db_session.get(InventoryLot, lot_id)
        assert lot.quantity == 7
        assert lot.lot_number is None

    async def test_a_current_count_is_saved(self, db_session, dept):
        org, *_ = dept
        lot = await _lot(db_session, org, 7)

        await InventoryService(db_session).update_lot(
            lot.id, org.id, {"quantity": 12, "expected_quantity": 7}
        )

        await db_session.refresh(lot)
        assert lot.quantity == 12

    async def test_a_lot_holding_units_is_not_deleted(self, db_session, dept):
        org, *_ = dept
        lot = await _lot(db_session, org, 1)
        lot_id = lot.id

        with pytest.raises(LotHoldsUnitsError, match="still holds 1 unit,"):
            await InventoryService(db_session).delete_lot(lot_id, org.id)

        assert await db_session.scalar(
            select(InventoryLot.id).where(InventoryLot.id == lot_id)
        )

    async def test_deleting_the_last_lot_does_not_bring_back_an_old_count(
        self, db_session, dept
    ):
        """With no lots left the item is counted from ``quantity`` again, a
        figure nothing kept while lots held the stock."""
        org, *_ = dept
        lot = await _lot(db_session, org, 0)
        item = await db_session.get(InventoryItem, lot.inventory_item_id)
        item.quantity = 40
        await db_session.flush()

        assert await InventoryService(db_session).delete_lot(lot.id, org.id)

        await db_session.refresh(item)
        assert item.quantity == 0

    async def test_the_item_count_is_not_editable_while_lots_hold_the_stock(
        self, db_session, dept
    ):
        org, *_ = dept
        lot = await _lot(db_session, org, 5)
        item_id = lot.inventory_item_id

        updated, error = await InventoryService(db_session).update_item(
            item_id, org.id, {"quantity": 99}
        )

        assert updated is None
        assert error is not None
        assert "counted from its stock lots" in error


class TestWriteOffs:
    async def test_a_second_pending_request_is_refused(self, db_session, dept):
        org, chief, quartermaster, _ = dept
        svc = InventoryService(db_session)
        item = await _item(db_session, org)
        _, error = await _request(svc, org, item, quartermaster)
        assert error is None

        second, error = await _request(svc, org, item, chief)

        assert second is None
        assert error == "This item already has a write-off request pending"

    async def test_a_denied_request_can_be_filed_again(self, db_session, dept):
        org, chief, quartermaster, _ = dept
        svc = InventoryService(db_session)
        item = await _item(db_session, org)
        first, _ = await _request(svc, org, item, quartermaster)
        _, error = await _review(svc, org, first["id"], chief, "denied")
        assert error is None

        _, error = await _request(svc, org, item, quartermaster)

        assert error is None

    async def test_the_requester_cannot_approve(self, db_session, dept):
        org, _, quartermaster, _ = dept
        svc = InventoryService(db_session)
        item = await _item(db_session, org)
        first, _ = await _request(svc, org, item, quartermaster)

        _, error = await _review(svc, org, first["id"], quartermaster)

        assert error is not None
        assert "cannot approve your own write-off request" in error
        await db_session.refresh(item)
        assert item.status == ItemStatus.AVAILABLE
        stored = await db_session.get(WriteOffRequest, first["id"])
        await db_session.refresh(stored)
        assert stored.status == "pending"

    async def test_the_requester_may_deny_their_own(self, db_session, dept):
        org, _, quartermaster, _ = dept
        svc = InventoryService(db_session)
        item = await _item(db_session, org)
        first, _ = await _request(svc, org, item, quartermaster)

        _, error = await _review(svc, org, first["id"], quartermaster, "denied")

        assert error is None

    @pytest.mark.parametrize("reason", ["lost", "stolen"])
    async def test_a_missing_item_leaves_the_active_set(self, db_session, dept, reason):
        org, chief, quartermaster, _ = dept
        svc = InventoryService(db_session)
        item = await _item(db_session, org)
        first, _ = await _request(svc, org, item, quartermaster, reason)

        _, error = await _review(svc, org, first["id"], chief)

        assert error is None
        await db_session.refresh(item)
        assert item.status == ItemStatus(reason)
        assert item.active is False
        listed, _ = await svc.get_items(org.id)
        assert item.id not in {row.id for row in listed}
        # Still found by the officer who filters for it.
        listed, _ = await svc.get_items(org.id, status=ItemStatus(reason))
        assert item.id in {row.id for row in listed}

    async def test_a_lost_item_can_still_be_scanned(self, db_session, dept):
        """The scan that finds it is how it comes back."""
        org, *_ = dept
        svc = InventoryService(db_session)
        item = await _item(db_session, org, serial_number="SN-LOST-1")
        item.status = ItemStatus.LOST
        await db_session.commit()

        found = await svc.lookup_by_code("SN-LOST-1", org.id)
        assert found is not None
        assert found[0].id == item.id
        assert [row[0].id for row in await svc.search_by_code("LOST-1", org.id)] == [
            item.id
        ]
        unseen = await InventoryLastSeenService(db_session).not_seen(org.id, days=0)
        assert item.id in {row["id"] for row in unseen["items"]}

        item.status = ItemStatus.RETIRED
        item.active = False
        await db_session.commit()
        assert await svc.lookup_by_code("SN-LOST-1", org.id) is None

    async def test_an_item_that_turns_up_is_active_again(self, db_session, dept):
        org, *_ = dept
        svc = InventoryService(db_session)
        item = await _item(db_session, org)
        item.status = ItemStatus.LOST
        await db_session.flush()
        assert item.active is False

        _, error = await svc.update_item(item.id, org.id, {"status": "available"})

        assert error is None
        await db_session.refresh(item)
        assert item.status == ItemStatus.AVAILABLE
        assert item.active is True


class TestIssuanceCharges:
    async def _issuance(self, db_session, org, member, **values) -> ItemIssuance:
        item = await _item(
            db_session, org, name="Gloves", tracking_type="pool", quantity=5
        )
        issuance = ItemIssuance(
            id=_id(),
            organization_id=org.id,
            item_id=item.id,
            user_id=member.id,
            quantity_issued=1,
            **values,
        )
        db_session.add(issuance)
        await db_session.flush()
        return issuance

    @pytest.mark.parametrize("amount", [None, Decimal("0")])
    async def test_a_charge_needs_an_amount(self, db_session, dept, amount):
        org, chief, _, member = dept
        issuance = await self._issuance(db_session, org, member)

        ok, error = await InventoryService(db_session).update_issuance_charge(
            issuance.id, org.id, "charged", amount, actor=chief
        )

        assert ok is False
        assert error is not None
        assert "amount" in error

    @pytest.mark.parametrize(
        ("returned", "owed"), [(False, Decimal("24.00")), (True, Decimal("60.00"))]
    )
    async def test_units_still_out_are_charged_at_todays_value(
        self, db_session, dept, returned, owed
    ):
        """LIFE-2: what the letter and the clearance say, not the price at issue."""
        org, chief, _, member = dept
        issuance = await self._issuance(
            db_session,
            org,
            member,
            unit_cost_at_issuance=Decimal("30.00"),
            is_returned=returned,
            charge_status="pending",
        )
        issuance.quantity_issued = 2
        item = await db_session.get(InventoryItem, issuance.item_id)
        item.current_value = Decimal("12.00")
        await db_session.commit()
        service = InventoryService(db_session)

        listed = await service.get_charges(org.id)
        assert listed["items"][0]["suggested_charge"] == owed
        assert listed["total_pending"] == owed

        ok, error = await service.update_issuance_charge(
            issuance.id, org.id, "charged", None, actor=chief
        )
        assert (ok, error) == (True, None)
        assert issuance.charge_amount == owed

    @pytest.mark.parametrize("shown", [None, Decimal("45.00")])
    async def test_a_reversal_applies_only_to_the_charge_that_was_shown(
        self, db_session, dept, shown
    ):
        """Another officer replaced $45 with $60 while the dialog was open."""
        org, chief, _, member = dept
        issuance = await self._issuance(
            db_session,
            org,
            member,
            charge_status="charged",
            charge_amount=Decimal("60.00"),
        )
        await db_session.commit()
        issuance_id = issuance.id
        reversal = InventoryService(db_session).update_issuance_charge(
            issuance_id,
            org.id,
            "pending",
            reason="Wrong amount",
            expected_amount=shown,
            actor=chief,
        )

        if shown is None:
            ok, error = await reversal
            assert (ok, error) == (False, "Send the amount of the charge being changed")
        else:
            with pytest.raises(IssuanceChargeChangedError, match=r"\$60\.00"):
                await reversal

        stored = await db_session.scalar(
            select(ItemIssuance)
            .where(ItemIssuance.id == issuance_id)
            .execution_options(populate_existing=True)
        )
        assert (stored.charge_status, stored.charge_amount) == ("charged", 60)

    async def test_an_applied_charge_is_reversed_only_with_a_reason(
        self, db_session, dept
    ):
        org, chief, _, member = dept
        issuance = await self._issuance(
            db_session,
            org,
            member,
            charge_status="charged",
            charge_amount=Decimal("45.00"),
        )
        svc = InventoryService(db_session)

        ok, error = await svc.update_issuance_charge(
            issuance.id, org.id, "pending", actor=chief
        )
        assert ok is False
        assert error is not None
        assert "reason" in error

        ok, error = await svc.update_issuance_charge(
            issuance.id,
            org.id,
            "pending",
            reason="Wrong member",
            expected_amount=Decimal("45.00"),
            actor=chief,
        )

        assert error is None
        assert ok is True
        await db_session.refresh(issuance)
        assert issuance.charge_status == "pending"
        assert issuance.charge_amount is None
        event = await db_session.scalar(
            select(AuditLog).where(
                AuditLog.event_type == "inventory_issuance_charge_changed",
                AuditLog.user_id == chief.id,
            )
        )
        assert event is not None
        assert event.event_data["reason"] == "Wrong member"
        assert "45.00" in str(event.event_data)

    @pytest.mark.parametrize(
        ("status", "amount", "words"),
        [
            ("pending", None, "Charge pending"),
            ("charged", Decimal("1045.00"), "Charged $1,045.00"),
            ("waived", None, "Charge waived"),
        ],
    )
    async def test_the_write_off_review_describes_the_charge_in_words(
        self, db_session, dept, status, amount, words
    ):
        """It showed the issuance's row id."""
        org, chief, _, member = dept
        issuance = await self._issuance(
            db_session, org, member, charge_status=status, charge_amount=amount
        )
        service = InventoryService(db_session)
        request = WriteOffRequest(
            organization_id=org.id, item_id=issuance.item_id, clearance_id="c" * 36
        )

        detail = await service._write_off_item_detail(request, org.id)

        assert detail["linked_charge_record"] == words
        assert detail["clearance_record"] == "Part of a departure clearance"


class TestTransfer:
    async def _assigned(self, db_session, org, officer, member):
        svc = InventoryService(db_session)
        item = await _item(db_session, org, tracking_type="individual", quantity=1)
        assignment, error = await svc.assign_item_to_user(
            item.id, member.id, org.id, officer.id
        )
        assert error is None
        return svc, item, assignment

    async def _transfer(self, svc, org, item, record, old, new, by, condition):
        return await svc.transfer_item_holding(
            item_id=item.id,
            new_holder_id=new.id,
            current_holder_id=old.id,
            current_record_id=record.id,
            holding_type="assignment",
            return_condition=condition,
            transfer_reason="Reassigned",
            immediate=True,
            organization_id=org.id,
            performed_by=by.id,
        )

    async def test_a_good_item_is_handed_on(self, db_session, dept):
        org, chief, quartermaster, member = dept
        svc, item, record = await self._assigned(db_session, org, chief, member)

        result, error = await self._transfer(
            svc, org, item, record, member, quartermaster, chief, ItemCondition.GOOD
        )

        assert error is None
        assert result["quarantined"] is False
        await db_session.refresh(item)
        assert item.assigned_to_user_id == quartermaster.id
        new = await db_session.get(ItemAssignment, result["new_record_id"])
        assert new.is_active is True

    async def test_a_damaged_item_is_quarantined_not_handed_on(self, db_session, dept):
        org, chief, quartermaster, member = dept
        svc, item, record = await self._assigned(db_session, org, chief, member)

        result, error = await self._transfer(
            svc, org, item, record, member, quartermaster, chief, ItemCondition.DAMAGED
        )

        assert error is None
        assert result["quarantined"] is True
        assert result["new_record_id"] is None
        await db_session.refresh(item)
        await db_session.refresh(record)
        assert record.is_active is False
        assert item.assigned_to_user_id is None
        assert item.status == ItemStatus.IN_MAINTENANCE

    async def test_the_transfer_runs_the_old_holders_archive_check(
        self, db_session, dept, monkeypatch
    ):
        org, chief, quartermaster, member = dept
        svc, item, record = await self._assigned(db_session, org, chief, member)
        member_id = member.id
        checked: list[str] = []

        async def _check(_db, user_id, _org_id):
            checked.append(user_id)

        monkeypatch.setattr(
            "app.services.member_archive_service.check_and_auto_archive", _check
        )

        _, error = await self._transfer(
            svc, org, item, record, member, quartermaster, chief, ItemCondition.GOOD
        )

        assert error is None
        assert checked == [member_id]
