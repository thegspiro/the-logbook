"""
Integration tests for inventory functionality-gap fixes:

  - Issuance allowance enforcement (issue_from_pool respects per-category caps)
  - Retirement notifications queued when an assigned item is written off
  - Equipment request fulfillment (approved request -> real issuance/checkout)

These exercise the service layer against the database, so they require the
integration test database (same as the rest of test_inventory*.py).
"""

import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
from pydantic import ValidationError
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditLog
from app.models.inventory import (
    AssignmentType,
    CheckOutRecord,
    EquipmentRequest,
    InventoryActionType,
    InventoryNotificationQueue,
    IssuanceAllowance,
    ItemAssignment,
    ItemCondition,
    ItemIssuance,
    ItemStatus,
    MaintenanceRecord,
    MaintenanceType,
    NFPAInspectionDetail,
    RequestStatus,
    RequestType,
)
from app.schemas.inventory import IssuanceAllowanceCreate, IssuanceAllowanceUpdate
from app.services.inventory_service import InventoryService

pytestmark = [pytest.mark.integration]


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.fixture
async def setup_org_and_user(db_session: AsyncSession):
    """Create a minimal organization and two users for inventory tests."""
    org_id = _uid()
    user_id = _uid()
    user2_id = _uid()

    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, :name, :otype, :slug, :tz)"
        ),
        {
            "id": org_id,
            "name": "Test Dept",
            "otype": "fire_department",
            "slug": f"test-{org_id[:8]}",
            "tz": "UTC",
        },
    )
    for uid, uname, fn, ln in [
        (user_id, "jsmith", "John", "Smith"),
        (user2_id, "jdoe", "Jane", "Doe"),
    ]:
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) "
                "VALUES (:id, :org, :un, :fn, :ln, :em, :pw, 'active')"
            ),
            {
                "id": uid,
                "org": org_id,
                "un": uname,
                "fn": fn,
                "ln": ln,
                "em": f"{uname}@test.com",
                "pw": "hashed",
            },
        )
    await db_session.flush()
    return org_id, user_id, user2_id


async def _make_individual_item(svc, org_id, user_id):
    cat, _ = await svc.create_category(
        organization_id=uuid.UUID(org_id),
        category_data={"name": "Radios", "item_type": "equipment"},
        created_by=uuid.UUID(user_id),
    )
    item, err = await svc.create_item(
        organization_id=uuid.UUID(org_id),
        item_data={
            "name": "Spare Radio",
            "condition": "good",
            "status": "available",
            "tracking_type": "individual",
            "quantity": 1,
            "category_id": cat.id,
        },
        created_by=uuid.UUID(user_id),
    )
    assert err is None
    return item


async def _make_pool_item(svc, org_id, user_id, quantity=10):
    cat, _ = await svc.create_category(
        organization_id=uuid.UUID(org_id),
        category_data={"name": "Polos", "item_type": "uniform"},
        created_by=uuid.UUID(user_id),
    )
    item, err = await svc.create_item(
        organization_id=uuid.UUID(org_id),
        item_data={
            "name": "Polo Shirt",
            "condition": "good",
            "status": "available",
            "tracking_type": "pool",
            "quantity": quantity,
            "category_id": cat.id,
        },
        created_by=uuid.UUID(user_id),
    )
    assert err is None
    return cat, item


# ── Issuance Allowance Enforcement ─────────────────────────────────


class TestIssuanceAllowanceEnforcement:

    @pytest.mark.asyncio
    async def test_no_allowance_means_unlimited(self, db_session, setup_org_and_user):
        org_id, user_id, member_id = setup_org_and_user
        svc = InventoryService(db_session)
        _, item = await _make_pool_item(svc, org_id, user_id)

        issuance, err = await svc.issue_from_pool(
            item_id=uuid.UUID(item.id),
            user_id=uuid.UUID(member_id),
            organization_id=uuid.UUID(org_id),
            issued_by=uuid.UUID(user_id),
            quantity=7,
        )
        assert err is None
        assert issuance is not None

    @pytest.mark.asyncio
    async def test_issue_blocked_when_over_allowance(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, member_id = setup_org_and_user
        svc = InventoryService(db_session)
        cat, item = await _make_pool_item(svc, org_id, user_id)

        db_session.add(
            IssuanceAllowance(
                organization_id=org_id,
                category_id=cat.id,
                role_id=None,
                max_quantity=3,
                period_type="annual",
                is_active=True,
            )
        )
        await db_session.flush()

        # First issue of 2 is within the cap of 3.
        _, err = await svc.issue_from_pool(
            item_id=uuid.UUID(item.id),
            user_id=uuid.UUID(member_id),
            organization_id=uuid.UUID(org_id),
            issued_by=uuid.UUID(user_id),
            quantity=2,
        )
        assert err is None

        # Second issue of 2 would total 4 > 3 — must be blocked.
        issuance, err = await svc.issue_from_pool(
            item_id=uuid.UUID(item.id),
            user_id=uuid.UUID(member_id),
            organization_id=uuid.UUID(org_id),
            issued_by=uuid.UUID(user_id),
            quantity=2,
        )
        assert issuance is None
        assert err is not None
        assert "allowance" in err.lower()

    @pytest.mark.asyncio
    async def test_override_bypasses_allowance(self, db_session, setup_org_and_user):
        org_id, user_id, member_id = setup_org_and_user
        svc = InventoryService(db_session)
        cat, item = await _make_pool_item(svc, org_id, user_id)

        db_session.add(
            IssuanceAllowance(
                organization_id=org_id,
                category_id=cat.id,
                role_id=None,
                max_quantity=1,
                period_type="annual",
                is_active=True,
            )
        )
        await db_session.flush()

        issuance, err = await svc.issue_from_pool(
            item_id=uuid.UUID(item.id),
            user_id=uuid.UUID(member_id),
            organization_id=uuid.UUID(org_id),
            issued_by=uuid.UUID(user_id),
            quantity=5,
            override_allowance=True,
        )
        assert err is None
        assert issuance is not None


class TestZeroAllowance:
    """A maximum of 0 is "none may be issued", never "no limit"."""

    def test_schemas_accept_zero_and_refuse_negative(self):
        created = IssuanceAllowanceCreate.model_validate(
            {"category_id": _uid(), "max_quantity": 0}
        )
        assert created.max_quantity == 0
        assert (
            IssuanceAllowanceUpdate.model_validate({"max_quantity": 0}).max_quantity
            == 0
        )
        with pytest.raises(ValidationError):
            IssuanceAllowanceCreate.model_validate(
                {"category_id": _uid(), "max_quantity": -1}
            )
        with pytest.raises(ValidationError):
            IssuanceAllowanceUpdate.model_validate({"max_quantity": -1})

    @pytest.mark.asyncio
    async def test_issue_refused_against_zero_allowance(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, member_id = setup_org_and_user
        svc = InventoryService(db_session)
        cat, item = await _make_pool_item(svc, org_id, user_id)

        db_session.add(
            IssuanceAllowance(
                organization_id=org_id,
                category_id=cat.id,
                role_id=None,
                max_quantity=0,
                period_type="annual",
                is_active=True,
            )
        )
        await db_session.flush()

        check = await svc.check_allowance(
            uuid.UUID(member_id), uuid.UUID(cat.id), uuid.UUID(org_id)
        )
        assert check["max_quantity"] == 0
        assert check["remaining"] == 0

        issuance, err = await svc.issue_from_pool(
            item_id=uuid.UUID(item.id),
            user_id=uuid.UUID(member_id),
            organization_id=uuid.UUID(org_id),
            issued_by=uuid.UUID(user_id),
            quantity=1,
        )
        assert issuance is None
        assert err is not None
        assert "allowance" in err.lower()

        over = await svc._get_over_allowance_uids(org_id, cat.id, [member_id])
        assert over == {member_id}


# ── Retirement Notification on Write-Off ───────────────────────────


class TestRetirementNotificationQueued:

    @pytest.mark.asyncio
    async def test_writeoff_approval_queues_retirement_notice(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, member_id = setup_org_and_user
        svc = InventoryService(db_session)

        item, _ = await svc.create_item(
            organization_id=uuid.UUID(org_id),
            item_data={"name": "Helmet", "condition": "good", "status": "available"},
            created_by=uuid.UUID(user_id),
        )
        await svc.assign_item_to_user(
            item_id=uuid.UUID(item.id),
            user_id=uuid.UUID(member_id),
            organization_id=uuid.UUID(org_id),
            assigned_by=uuid.UUID(user_id),
        )

        wo, err = await svc.create_write_off_request(
            item_id=item.id,
            organization_id=org_id,
            requested_by=user_id,
            reason="lost",
            description="Lost at a fire scene",
        )
        assert err is None
        review = (await svc.get_write_off_requests(org_id))[0]

        _, err = await svc.review_write_off(
            write_off_id=wo["id"],
            organization_id=org_id,
            reviewed_by=user_id,
            decision="approved",
            review_notes="Confirmed lost",
            acknowledgement=True,
            expected_item_status=review["current_status"],
            expected_holder_signature=review["holder_signature"],
        )
        assert err is None

        result = await db_session.execute(
            select(InventoryNotificationQueue).where(
                InventoryNotificationQueue.organization_id == org_id,
                InventoryNotificationQueue.user_id == member_id,
                InventoryNotificationQueue.action_type == InventoryActionType.RETIRED,
            )
        )
        notices = result.scalars().all()
        assert len(notices) == 1
        assert notices[0].item_id == item.id


# ── Equipment Request Fulfillment ──────────────────────────────────


class TestEquipmentRequestFulfillment:

    @pytest.mark.asyncio
    async def test_quartermaster_can_choose_checkout_without_changing_intent(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, member_id = setup_org_and_user
        svc = InventoryService(db_session)
        item = await _make_individual_item(svc, org_id, user_id)
        req = EquipmentRequest(
            organization_id=org_id,
            requester_id=member_id,
            item_name="Spare Radio",
            item_id=item.id,
            requested_duration="ongoing",
            request_type=RequestType.ISSUANCE,
            status=RequestStatus.APPROVED,
        )
        db_session.add(req)
        await db_session.flush()

        fulfilled, err = await svc.fulfill_equipment_request(
            request_id=uuid.UUID(req.id),
            organization_id=uuid.UUID(org_id),
            fulfilled_by=uuid.UUID(user_id),
            fulfillment_type="checkout",
        )

        assert err is None
        assert fulfilled.requested_duration == "ongoing"
        assert fulfilled.fulfillment_type == "checkout"
        checkout = await db_session.get(
            CheckOutRecord, fulfilled.fulfillment_reference_id
        )
        assert checkout is not None
        assert checkout.user_id == member_id

    @pytest.mark.asyncio
    async def test_fulfill_pool_request_creates_issuance(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, member_id = setup_org_and_user
        svc = InventoryService(db_session)
        _, item = await _make_pool_item(svc, org_id, user_id)

        req = EquipmentRequest(
            organization_id=org_id,
            requester_id=member_id,
            item_name="Polo Shirt",
            item_id=item.id,
            quantity=2,
            request_type=RequestType.ISSUANCE,
            status=RequestStatus.APPROVED,
        )
        db_session.add(req)
        await db_session.flush()

        fulfilled, err = await svc.fulfill_equipment_request(
            request_id=uuid.UUID(req.id),
            organization_id=uuid.UUID(org_id),
            fulfilled_by=uuid.UUID(user_id),
            fulfillment_type="issuance",
        )
        assert err is None
        assert fulfilled.status == RequestStatus.FULFILLED
        assert fulfilled.fulfillment_type == "issuance"
        assert fulfilled.fulfillment_reference_id is not None

        result = await db_session.execute(
            select(ItemIssuance).where(
                ItemIssuance.id == fulfilled.fulfillment_reference_id
            )
        )
        issuance = result.scalar_one_or_none()
        assert issuance is not None
        assert issuance.user_id == member_id
        assert issuance.quantity_issued == 2

    @pytest.mark.asyncio
    async def test_fulfill_individual_with_return_date_is_a_loan(
        self, db_session, setup_org_and_user
    ):
        """A return date on the fulfil form must survive the fulfilment.

        The pool branch honours it by creating a checkout. The individual
        branch passed neither the date nor an assignment type, so the date was
        dropped and the item was issued permanently — the member's equipment
        list then showed it under Permanent Assignments with nothing due back.
        """
        org_id, user_id, member_id = setup_org_and_user
        svc = InventoryService(db_session)
        item = await _make_individual_item(svc, org_id, user_id)

        req = EquipmentRequest(
            organization_id=org_id,
            requester_id=member_id,
            item_name="Spare Radio",
            item_id=item.id,
            quantity=1,
            request_type=RequestType.ISSUANCE,
            status=RequestStatus.APPROVED,
        )
        db_session.add(req)
        await db_session.flush()

        due = datetime.now(timezone.utc) + timedelta(days=14)
        fulfilled, err = await svc.fulfill_equipment_request(
            request_id=uuid.UUID(req.id),
            organization_id=uuid.UUID(org_id),
            fulfilled_by=uuid.UUID(user_id),
            expected_return_at=due,
            fulfillment_type="assignment",
        )
        assert err is None
        assert fulfilled.fulfillment_type == "assignment"

        result = await db_session.execute(
            select(ItemAssignment).where(
                ItemAssignment.id == fulfilled.fulfillment_reference_id
            )
        )
        assignment = result.scalar_one_or_none()
        assert assignment is not None
        assert assignment.assignment_type == AssignmentType.TEMPORARY
        assert assignment.expected_return_date is not None

    @pytest.mark.asyncio
    async def test_fulfill_individual_without_return_date_stays_permanent(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, member_id = setup_org_and_user
        svc = InventoryService(db_session)
        item = await _make_individual_item(svc, org_id, user_id)

        req = EquipmentRequest(
            organization_id=org_id,
            requester_id=member_id,
            item_name="Spare Radio",
            item_id=item.id,
            quantity=1,
            request_type=RequestType.ISSUANCE,
            status=RequestStatus.APPROVED,
        )
        db_session.add(req)
        await db_session.flush()

        fulfilled, err = await svc.fulfill_equipment_request(
            request_id=uuid.UUID(req.id),
            organization_id=uuid.UUID(org_id),
            fulfilled_by=uuid.UUID(user_id),
            fulfillment_type="assignment",
        )
        assert err is None

        result = await db_session.execute(
            select(ItemAssignment).where(
                ItemAssignment.id == fulfilled.fulfillment_reference_id
            )
        )
        assignment = result.scalar_one_or_none()
        assert assignment is not None
        assert assignment.assignment_type == AssignmentType.PERMANENT
        assert assignment.expected_return_date is None

    # The quartermaster now chooses the transaction outright rather than having
    # it derived from the member's request_type, so these three assert the
    # tracking-type invariants against that explicit choice. The old
    # "operation must match the member's intent" rule is what this branch
    # removes; what survives is that pool stock is only ever issued and an
    # individual item is never issued.
    @pytest.mark.asyncio
    async def test_rejects_checkout_of_pool_stock(self, db_session, setup_org_and_user):
        org_id, user_id, member_id = setup_org_and_user
        svc = InventoryService(db_session)
        _, item = await _make_pool_item(svc, org_id, user_id)
        req = EquipmentRequest(
            organization_id=org_id,
            requester_id=member_id,
            item_name="Polo Shirt",
            item_id=item.id,
            quantity=1,
            request_type=RequestType.CHECKOUT,
            status=RequestStatus.APPROVED,
        )
        db_session.add(req)
        await db_session.flush()

        fulfilled, err = await svc.fulfill_equipment_request(
            request_id=uuid.UUID(req.id),
            organization_id=uuid.UUID(org_id),
            fulfilled_by=uuid.UUID(user_id),
            fulfillment_type="checkout",
        )
        assert fulfilled is None
        assert "Pool-tracked stock must be fulfilled through an issuance" in err

    @pytest.mark.asyncio
    async def test_rejects_issuance_of_an_individual_item(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, member_id = setup_org_and_user
        svc = InventoryService(db_session)
        item = await _make_individual_item(svc, org_id, user_id)
        req = EquipmentRequest(
            organization_id=org_id,
            requester_id=member_id,
            item_name="Spare Radio",
            item_id=item.id,
            quantity=1,
            request_type=RequestType.CHECKOUT,
            status=RequestStatus.APPROVED,
        )
        db_session.add(req)
        await db_session.flush()

        fulfilled, err = await svc.fulfill_equipment_request(
            request_id=uuid.UUID(req.id),
            organization_id=uuid.UUID(org_id),
            fulfilled_by=uuid.UUID(user_id),
            fulfillment_type="issuance",
        )
        assert fulfilled is None
        assert "Individual items must be fulfilled through a checkout" in err

    @pytest.mark.asyncio
    async def test_rejects_an_unrecognised_fulfillment_type(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, member_id = setup_org_and_user
        svc = InventoryService(db_session)
        item = await _make_individual_item(svc, org_id, user_id)
        req = EquipmentRequest(
            organization_id=org_id,
            requester_id=member_id,
            item_name="Spare Radio",
            item_id=item.id,
            quantity=1,
            request_type=RequestType.CHECKOUT,
            status=RequestStatus.APPROVED,
        )
        db_session.add(req)
        await db_session.flush()

        fulfilled, err = await svc.fulfill_equipment_request(
            request_id=uuid.UUID(req.id),
            organization_id=uuid.UUID(org_id),
            fulfilled_by=uuid.UUID(user_id),
            fulfillment_type="loan",
        )
        assert fulfilled is None
        assert "A valid fulfillment type is required" in err

    @pytest.mark.asyncio
    async def test_fulfill_requires_approved_status(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, member_id = setup_org_and_user
        svc = InventoryService(db_session)
        _, item = await _make_pool_item(svc, org_id, user_id)

        req = EquipmentRequest(
            organization_id=org_id,
            requester_id=member_id,
            item_name="Polo Shirt",
            item_id=item.id,
            quantity=1,
            request_type=RequestType.ISSUANCE,
            status=RequestStatus.PENDING,
        )
        db_session.add(req)
        await db_session.flush()

        fulfilled, err = await svc.fulfill_equipment_request(
            request_id=uuid.UUID(req.id),
            organization_id=uuid.UUID(org_id),
            fulfilled_by=uuid.UUID(user_id),
            fulfillment_type="assignment",
        )
        assert fulfilled is None
        assert err is not None
        assert "approved" in err.lower()

    @pytest.mark.asyncio
    async def test_incompatible_substitution_requires_documented_override(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, member_id = setup_org_and_user
        svc = InventoryService(db_session)
        _, requested = await _make_pool_item(svc, org_id, user_id)
        substitute = await _make_individual_item(svc, org_id, user_id)
        req = EquipmentRequest(
            organization_id=org_id,
            requester_id=member_id,
            item_name=requested.name,
            item_id=requested.id,
            quantity=1,
            request_type=RequestType.ISSUANCE,
            status=RequestStatus.APPROVED,
        )
        db_session.add(req)
        await db_session.flush()
        await db_session.commit()

        fulfilled, err = await svc.fulfill_equipment_request(
            request_id=uuid.UUID(req.id),
            organization_id=uuid.UUID(org_id),
            fulfilled_by=uuid.UUID(user_id),
            item_id=uuid.UUID(substitute.id),
            fulfillment_type="assignment",
        )
        assert fulfilled is None
        assert "documented substitution override" in err
        await db_session.refresh(req)
        assert req.status == RequestStatus.APPROVED

    @pytest.mark.asyncio
    async def test_unavailable_inventory_leaves_request_approved(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, member_id = setup_org_and_user
        svc = InventoryService(db_session)
        # A pool item cannot be *created* empty (create_item requires
        # quantity >= 1), so the shortage under test is depletion after the
        # fact -- which is the only way stock actually reaches zero.
        _, item = await _make_pool_item(svc, org_id, user_id, quantity=1)
        item.quantity = 0
        await db_session.flush()
        req = EquipmentRequest(
            organization_id=org_id,
            requester_id=member_id,
            item_name=item.name,
            item_id=item.id,
            quantity=1,
            request_type=RequestType.ISSUANCE,
            status=RequestStatus.APPROVED,
        )
        db_session.add(req)
        await db_session.flush()
        await db_session.commit()

        fulfilled, err = await svc.fulfill_equipment_request(
            request_id=uuid.UUID(req.id),
            organization_id=uuid.UUID(org_id),
            fulfilled_by=uuid.UUID(user_id),
            fulfillment_type="issuance",
        )
        assert fulfilled is None
        assert err is not None
        await db_session.refresh(req)
        assert req.status == RequestStatus.APPROVED

    @pytest.mark.asyncio
    async def test_approved_request_can_be_fulfilled_after_stock_arrives(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, member_id = setup_org_and_user
        svc = InventoryService(db_session)
        _, item = await _make_pool_item(svc, org_id, user_id, quantity=1)
        item.quantity = 0
        await db_session.flush()
        req = EquipmentRequest(
            organization_id=org_id,
            requester_id=member_id,
            item_name=item.name,
            item_id=item.id,
            quantity=2,
            request_type=RequestType.ISSUANCE,
            status=RequestStatus.APPROVED,
        )
        db_session.add(req)
        await db_session.flush()
        # Approval is intentionally durable while procurement/receiving occurs.
        item.quantity = 2
        await db_session.commit()

        fulfilled, err = await svc.fulfill_equipment_request(
            request_id=uuid.UUID(req.id),
            organization_id=uuid.UUID(org_id),
            fulfilled_by=uuid.UUID(user_id),
            fulfillment_type="issuance",
        )
        assert err is None
        assert fulfilled.status == RequestStatus.FULFILLED


# ── Write-Off Releases Holder Records ──────────────────────────────


class TestWriteOffReleasesHolders:

    @pytest.mark.asyncio
    async def test_individual_item_is_unassigned_on_writeoff(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, member_id = setup_org_and_user
        svc = InventoryService(db_session)

        item, _ = await svc.create_item(
            organization_id=uuid.UUID(org_id),
            item_data={"name": "Helmet", "condition": "good", "status": "available"},
            created_by=uuid.UUID(user_id),
        )
        await svc.assign_item_to_user(
            item_id=uuid.UUID(item.id),
            user_id=uuid.UUID(member_id),
            organization_id=uuid.UUID(org_id),
            assigned_by=uuid.UUID(user_id),
        )

        wo, err = await svc.create_write_off_request(
            item_id=item.id,
            organization_id=org_id,
            requested_by=user_id,
            reason="lost",
            description="Lost it",
        )
        assert err is None
        review = (await svc.get_write_off_requests(org_id))[0]
        await svc.review_write_off(
            write_off_id=wo["id"],
            organization_id=org_id,
            reviewed_by=user_id,
            decision="approved",
            review_notes="Confirmed lost",
            acknowledgement=True,
            expected_item_status=review["current_status"],
            expected_holder_signature=review["holder_signature"],
        )

        refreshed = await svc.get_item_by_id(uuid.UUID(item.id), uuid.UUID(org_id))
        assert refreshed.assigned_to_user_id is None

        result = await db_session.execute(
            select(ItemAssignment).where(ItemAssignment.item_id == item.id)
        )
        assert all(not a.is_active for a in result.scalars().all())

    @pytest.mark.asyncio
    async def test_pool_issuances_closed_on_writeoff(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, member_id = setup_org_and_user
        svc = InventoryService(db_session)
        _, item = await _make_pool_item(svc, org_id, user_id)

        await svc.issue_from_pool(
            item_id=uuid.UUID(item.id),
            user_id=uuid.UUID(member_id),
            organization_id=uuid.UUID(org_id),
            issued_by=uuid.UUID(user_id),
            quantity=3,
        )

        wo, err = await svc.create_write_off_request(
            item_id=item.id,
            organization_id=org_id,
            requested_by=user_id,
            reason="damaged_beyond_repair",
            description="Crushed",
        )
        assert err is None
        review = (await svc.get_write_off_requests(org_id))[0]
        await svc.review_write_off(
            write_off_id=wo["id"],
            organization_id=org_id,
            reviewed_by=user_id,
            decision="approved",
            review_notes="Confirmed damage",
            acknowledgement=True,
            expected_item_status=review["current_status"],
            expected_holder_signature=review["holder_signature"],
        )

        refreshed = await svc.get_item_by_id(uuid.UUID(item.id), uuid.UUID(org_id))
        assert refreshed.quantity_issued == 0

        result = await db_session.execute(
            select(ItemIssuance).where(ItemIssuance.item_id == item.id)
        )
        assert all(i.is_returned for i in result.scalars().all())

    async def _approve_write_off(self, svc, org_id, user_id, item_id, reason):
        wo, err = await svc.create_write_off_request(
            item_id=item_id,
            organization_id=org_id,
            requested_by=user_id,
            reason=reason,
            description="Written off",
        )
        assert err is None
        review = (await svc.get_write_off_requests(org_id))[0]
        _, err = await svc.review_write_off(
            write_off_id=wo["id"],
            organization_id=org_id,
            reviewed_by=user_id,
            decision="approved",
            review_notes="Confirmed",
            acknowledgement=True,
            expected_item_status=review["current_status"],
            expected_holder_signature=review["holder_signature"],
        )
        assert err is None

    @pytest.mark.asyncio
    async def test_checkout_is_closed_on_writeoff(self, db_session, setup_org_and_user):
        """App review B3 pass 7, INV2-18: a checkout does not set
        ``assigned_to_user_id``, so the release skipped it. The open checkout
        then counted as overdue, and checking it in later made the
        written-off item available again."""
        org_id, user_id, member_id = setup_org_and_user
        svc = InventoryService(db_session)
        item, _ = await svc.create_item(
            organization_id=uuid.UUID(org_id),
            item_data={"name": "Thermal Camera", "condition": "good"},
            created_by=uuid.UUID(user_id),
        )
        checkout, err = await svc.checkout_item(
            item_id=uuid.UUID(item.id),
            user_id=uuid.UUID(member_id),
            organization_id=uuid.UUID(org_id),
            checked_out_by=uuid.UUID(user_id),
        )
        assert err is None

        await self._approve_write_off(svc, org_id, user_id, item.id, "lost")

        record = (
            await db_session.execute(
                select(CheckOutRecord).where(CheckOutRecord.id == checkout.id)
            )
        ).scalar_one()
        assert record.is_returned is True
        assert record.checked_in_at is not None
        assert record.return_condition == ItemCondition.OUT_OF_SERVICE

        _, err = await svc.checkin_item(
            checkout_id=uuid.UUID(checkout.id),
            organization_id=uuid.UUID(org_id),
            checked_in_by=uuid.UUID(user_id),
            return_condition=ItemCondition.GOOD,
        )
        assert err is not None
        refreshed = await svc.get_item_by_id(uuid.UUID(item.id), uuid.UUID(org_id))
        assert refreshed.status == ItemStatus.LOST

    @pytest.mark.asyncio
    async def test_retiring_writeoff_takes_the_item_out_of_the_active_set(
        self, db_session, setup_org_and_user
    ):
        """App review B3 pass 7, INV2-19: ``retire_item`` clears ``active``
        and an approved "damaged beyond repair" write-off did not, so the
        written-off item still counted in the summary's totals."""
        org_id, user_id, _ = setup_org_and_user
        svc = InventoryService(db_session)
        item, _ = await svc.create_item(
            organization_id=uuid.UUID(org_id),
            item_data={"name": "Ladder", "condition": "good"},
            created_by=uuid.UUID(user_id),
        )

        await self._approve_write_off(
            svc, org_id, user_id, item.id, "damaged_beyond_repair"
        )

        refreshed = await svc.get_item_by_id(uuid.UUID(item.id), uuid.UUID(org_id))
        assert refreshed.status == ItemStatus.RETIRED
        assert refreshed.active is False

    @pytest.mark.asyncio
    async def test_concurrent_status_change_rejects_stale_writeoff_review(
        self, db_session, setup_org_and_user
    ):
        """A reviewer cannot retire an item using facts loaded before a change."""
        org_id, user_id, _ = setup_org_and_user
        svc = InventoryService(db_session)
        item, _ = await svc.create_item(
            organization_id=uuid.UUID(org_id),
            item_data={"name": "Radio", "condition": "good", "status": "available"},
            created_by=uuid.UUID(user_id),
        )
        wo, err = await svc.create_write_off_request(
            item_id=item.id,
            organization_id=org_id,
            requested_by=user_id,
            reason="obsolete",
            description="End of life",
        )
        assert err is None
        review = (await svc.get_write_off_requests(org_id))[0]
        item.status = ItemStatus.IN_MAINTENANCE
        await db_session.commit()

        _, err = await svc.review_write_off(
            write_off_id=wo["id"],
            organization_id=org_id,
            reviewed_by=user_id,
            decision="approved",
            review_notes="Approved retirement",
            expected_item_status=review["current_status"],
            expected_holder_signature=review["holder_signature"],
        )
        assert err == "Item status or holder changed; refresh and review again"
        await db_session.refresh(item)
        assert item.status == ItemStatus.IN_MAINTENANCE

    @pytest.mark.asyncio
    async def test_open_maintenance_is_named_in_words(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, _ = setup_org_and_user
        svc = InventoryService(db_session)
        item, _ = await svc.create_item(
            organization_id=uuid.UUID(org_id),
            item_data={"name": "Coat", "condition": "good", "status": "available"},
            created_by=uuid.UUID(user_id),
        )
        db_session.add(
            MaintenanceRecord(
                organization_id=org_id,
                item_id=item.id,
                maintenance_type=MaintenanceType.ADVANCED_INSPECTION,
                description="Annual NFPA check",
                is_completed=False,
            )
        )
        await db_session.flush()
        _, err = await svc.create_write_off_request(
            item_id=item.id,
            organization_id=org_id,
            requested_by=user_id,
            reason="obsolete",
            description="End of life",
        )
        assert err is None

        review = (await svc.get_write_off_requests(org_id))[0]

        assert (
            review["open_maintenance_record"]
            == "Advanced inspection — Annual NFPA check"
        )


# ── NFPA Inspection Write Path ─────────────────────────────────────


class TestRetireAuditActor:
    @pytest.mark.asyncio
    async def test_the_retire_event_names_who_and_which_department(
        self, db_session, setup_org_and_user
    ):
        """App review B3 pass 7, INV2-23: the service's own event carried no
        user, so the audit log could not say who retired the item, nor scope
        the row to the department."""
        org_id, user_id, _ = setup_org_and_user
        svc = InventoryService(db_session)
        item, _ = await svc.create_item(
            organization_id=uuid.UUID(org_id),
            item_data={"name": "Old Hose", "condition": "good"},
            created_by=uuid.UUID(user_id),
        )

        ok, err = await svc.retire_item(
            item_id=uuid.UUID(item.id),
            organization_id=org_id,
            notes="Burst",
            retired_by=user_id,
        )
        assert ok
        assert err is None

        rows = (
            (
                await db_session.execute(
                    select(AuditLog).where(
                        AuditLog.event_type == "inventory_item_retired"
                    )
                )
            )
            .scalars()
            .all()
        )
        row = next(r for r in rows if r.event_data["item_id"] == str(item.id))
        assert row.user_id == user_id
        assert row.organization_id == org_id


class TestNFPAInspectionWritePath:

    @pytest.mark.asyncio
    async def test_maintenance_create_persists_nfpa_inspection(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, _ = setup_org_and_user
        svc = InventoryService(db_session)

        item, _ = await svc.create_item(
            organization_id=uuid.UUID(org_id),
            item_data={
                "name": "Turnout Coat",
                "condition": "good",
                "status": "available",
            },
            created_by=uuid.UUID(user_id),
        )

        record, err = await svc.create_maintenance_record(
            item_id=uuid.UUID(item.id),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
            maintenance_data={
                "maintenance_type": "inspection",
                "is_completed": True,
                "completed_date": date(2026, 1, 1),
                "nfpa_inspection": {
                    "inspection_level": "advanced",
                    "thermal_damage": True,
                    "seam_integrity": False,
                    "recommendation": "repair",
                },
            },
        )
        assert err is None

        result = await db_session.execute(
            select(NFPAInspectionDetail).where(
                NFPAInspectionDetail.maintenance_record_id == record.id
            )
        )
        detail = result.scalar_one_or_none()
        assert detail is not None
        assert detail.seam_integrity is False
        assert detail.recommendation is not None


# ── Inspection Clock ───────────────────────────────────────────────


class TestInspectionClock:
    """Only an inspection may move an item's inspection dates.

    `create_maintenance_record` advanced `last_inspection_date` for ANY
    completed record, so a repair rewrote it and pushed `next_inspection_due`
    out by a whole interval -- a coat repaired in August had its annual NFPA
    1851 inspection silently rescheduled from April, and nothing raised.
    """

    async def _coat(self, svc, org_id, user_id):
        item, _ = await svc.create_item(
            organization_id=uuid.UUID(org_id),
            item_data={
                "name": "Turnout Coat",
                "condition": "good",
                "status": "available",
                "inspection_interval_days": 365,
            },
            created_by=uuid.UUID(user_id),
        )
        return item

    async def _record(self, svc, item, org_id, user_id, kind, completed, **extra):
        record, err = await svc.create_maintenance_record(
            item_id=uuid.UUID(item.id),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
            maintenance_data={
                "maintenance_type": kind,
                "is_completed": True,
                "completed_date": completed,
                **extra,
            },
        )
        assert err is None, err
        return record

    @pytest.mark.asyncio
    async def test_inspection_sets_the_dates(self, db_session, setup_org_and_user):
        org_id, user_id, _ = setup_org_and_user
        svc = InventoryService(db_session)
        item = await self._coat(svc, org_id, user_id)

        await self._record(
            svc, item, org_id, user_id, "routine_inspection", date(2026, 4, 13)
        )
        await db_session.refresh(item)

        assert item.last_inspection_date == date(2026, 4, 13)
        assert item.next_inspection_due == date(2027, 4, 13)

    @pytest.mark.asyncio
    async def test_repair_does_not_move_the_inspection_clock(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, _ = setup_org_and_user
        svc = InventoryService(db_session)
        item = await self._coat(svc, org_id, user_id)

        await self._record(
            svc, item, org_id, user_id, "routine_inspection", date(2026, 4, 13)
        )
        # Service four months later. It is work on the coat, not an inspection
        # of it, so the April inspection and its April-2027 deadline stand.
        await self._record(svc, item, org_id, user_id, "repair", date(2026, 8, 1))
        await db_session.refresh(item)

        assert item.last_inspection_date == date(2026, 4, 13)
        assert item.next_inspection_due == date(2027, 4, 13)

    @pytest.mark.asyncio
    async def test_advanced_cleaning_does_not_move_it_either(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, _ = setup_org_and_user
        svc = InventoryService(db_session)
        item = await self._coat(svc, org_id, user_id)

        await self._record(
            svc, item, org_id, user_id, "routine_inspection", date(2026, 4, 13)
        )
        await self._record(
            svc, item, org_id, user_id, "advanced_cleaning", date(2026, 6, 7)
        )
        await db_session.refresh(item)

        assert item.last_inspection_date == date(2026, 4, 13)

    @pytest.mark.asyncio
    async def test_a_repair_still_records_its_other_effects(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, _ = setup_org_and_user
        svc = InventoryService(db_session)
        item = await self._coat(svc, org_id, user_id)

        # Gating the dates must not cost a repair the rest of what it does.
        await self._record(
            svc,
            item,
            org_id,
            user_id,
            "repair",
            date(2026, 8, 1),
            condition_after="fair",
        )
        await db_session.refresh(item)

        assert item.condition.value == "fair"
        assert item.last_inspection_date is None

    # -- the same rule, reached through the UPDATE path ----------------
    #
    # #2479 gated `create_maintenance_record` and stopped there, which left
    # the commoner route open: work is usually SCHEDULED and marked complete
    # later, and that is a PATCH.

    async def _scheduled(self, svc, item, org_id, user_id, kind, due):
        record, err = await svc.create_maintenance_record(
            item_id=uuid.UUID(item.id),
            organization_id=uuid.UUID(org_id),
            created_by=uuid.UUID(user_id),
            maintenance_data={
                "maintenance_type": kind,
                "is_completed": False,
                "scheduled_date": due,
            },
        )
        assert err is None, err
        return record

    async def _complete(self, svc, record, item, org_id, completed, **extra):
        updated, err = await svc.update_maintenance_record(
            record_id=uuid.UUID(record.id),
            item_id=uuid.UUID(item.id),
            organization_id=uuid.UUID(org_id),
            update_data={
                "is_completed": True,
                "completed_date": completed,
                **extra,
            },
        )
        assert err is None, err
        return updated

    @pytest.mark.asyncio
    async def test_completing_a_scheduled_repair_leaves_the_clock_alone(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, _ = setup_org_and_user
        svc = InventoryService(db_session)
        item = await self._coat(svc, org_id, user_id)
        await self._record(
            svc, item, org_id, user_id, "routine_inspection", date(2026, 4, 13)
        )

        repair = await self._scheduled(
            svc, item, org_id, user_id, "repair", date(2026, 7, 29)
        )
        await self._complete(svc, repair, item, org_id, date(2026, 8, 1))
        await db_session.refresh(item)

        assert item.last_inspection_date == date(2026, 4, 13)
        assert item.next_inspection_due == date(2027, 4, 13)

    @pytest.mark.asyncio
    async def test_completing_a_scheduled_inspection_still_sets_it(
        self, db_session, setup_org_and_user
    ):
        # The half that must keep working: gating the repair must not stop a
        # real inspection from recording itself.
        org_id, user_id, _ = setup_org_and_user
        svc = InventoryService(db_session)
        item = await self._coat(svc, org_id, user_id)

        scheduled = await self._scheduled(
            svc, item, org_id, user_id, "routine_inspection", date(2026, 4, 10)
        )
        await self._complete(
            svc, scheduled, item, org_id, date(2026, 4, 13), passed=True
        )
        await db_session.refresh(item)

        assert item.last_inspection_date == date(2026, 4, 13)
        assert item.next_inspection_due == date(2027, 4, 13)

    @pytest.mark.asyncio
    async def test_the_type_is_read_after_the_update_applies(
        self, db_session, setup_org_and_user
    ):
        # A record filed as a repair, corrected to an inspection in the same
        # call that completes it, is an inspection. Reading the type off the
        # incoming payload alone would miss the correction; reading it off the
        # record after the update is what makes "final type" true.
        org_id, user_id, _ = setup_org_and_user
        svc = InventoryService(db_session)
        item = await self._coat(svc, org_id, user_id)

        misfiled = await self._scheduled(
            svc, item, org_id, user_id, "repair", date(2026, 4, 10)
        )
        await self._complete(
            svc,
            misfiled,
            item,
            org_id,
            date(2026, 4, 13),
            maintenance_type="routine_inspection",
            passed=True,
        )
        await db_session.refresh(item)

        assert item.last_inspection_date == date(2026, 4, 13)


# ── Category Soft-Delete ───────────────────────────────────────────


class TestCategoryDelete:

    @pytest.mark.asyncio
    async def test_delete_blocked_with_active_items(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, _ = setup_org_and_user
        svc = InventoryService(db_session)
        cat, item = await _make_pool_item(svc, org_id, user_id)

        ok, err = await svc.delete_category(uuid.UUID(cat.id), uuid.UUID(org_id))
        assert ok is False
        assert err is not None
        assert "active items" in err

    @pytest.mark.asyncio
    async def test_delete_succeeds_without_active_items(
        self, db_session, setup_org_and_user
    ):
        org_id, user_id, _ = setup_org_and_user
        svc = InventoryService(db_session)
        cat, _ = await svc.create_category(
            organization_id=uuid.UUID(org_id),
            category_data={"name": "Empty Cat", "item_type": "equipment"},
            created_by=uuid.UUID(user_id),
        )

        ok, err = await svc.delete_category(uuid.UUID(cat.id), uuid.UUID(org_id))
        assert ok is True
        assert err is None
        refreshed = await svc.get_category_by_id(uuid.UUID(cat.id), uuid.UUID(org_id))
        assert refreshed.active is False
