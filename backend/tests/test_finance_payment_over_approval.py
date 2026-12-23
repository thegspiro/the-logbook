"""A payment more than 10% over the approved amount is approved again.

Owner decision FIN2-7. The treasurer used to be able to record any amount
against an approved purchase request; an amount past the 10% now sends the
request back through its approval route at what it really costs, and nothing is
recorded as paid.
"""

from decimal import Decimal

import pytest
from sqlalchemy import select

from app.models.finance import (
    ApprovalChain,
    ApprovalChainStep,
    ApprovalEntityType,
    ApprovalStepRecord,
    ApprovalStepStatus,
    ApprovalStepType,
    ApproverType,
    PurchaseRequestStatus,
)
from app.models.user import User
from app.services.finance_service import FinanceService
from tests.test_finance_paid_amounts_receipts_commitments import (
    _approved_purchase,
    _figures,
    dept,
)
from tests.test_finance_reimbursement_flow import _client_as

__all__ = ["dept"]

pytestmark = [pytest.mark.integration]


async def _pay(db, dept, pr, amount):
    paid = await FinanceService(db).mark_pr_paid(
        pr.id, dept["org_id"], actual_amount=Decimal(amount), acted_by=dept["user_id"]
    )
    await db.refresh(paid)
    return paid


async def _approve_again(db, dept, pr):
    await FinanceService(db).manual_approve(
        ApprovalEntityType.PURCHASE_REQUEST,
        pr.id,
        dept["user_id"],
        org_id=dept["org_id"],
    )
    await db.refresh(pr)


class TestTheTenPercent:
    @pytest.mark.parametrize("amount", ["150.00", "200.00", "220.00"])
    async def test_up_to_it_is_paid(self, db_session, dept, amount):
        pr = await _approved_purchase(db_session, dept)

        paid = await _pay(db_session, dept, pr, amount)

        assert paid.status == PurchaseRequestStatus.PAID
        assert paid.actual_amount == Decimal(amount)
        assert paid.reapproval_from_amount is None

    async def test_a_cent_past_it_goes_back_for_approval(self, db_session, dept):
        pr = await _approved_purchase(db_session, dept)
        line = dept["training_line"]
        assert await _figures(db_session, line) == (Decimal(0), Decimal("200.00"))

        back = await _pay(db_session, dept, pr, "220.01")

        assert back.status == PurchaseRequestStatus.PENDING_APPROVAL
        assert back.estimated_amount == Decimal("220.01")
        assert back.reapproval_from_amount == Decimal("200.00")
        assert back.paid_at is None
        assert back.actual_amount is None
        assert back.approved_by is None
        # Nothing is spent, and what the first approval held is released.
        assert await _figures(db_session, line) == (Decimal(0), Decimal(0))

    async def test_approved_again_it_can_be_paid(self, db_session, dept):
        pr = await _approved_purchase(db_session, dept)
        await _pay(db_session, dept, pr, "300.00")

        await _approve_again(db_session, dept, pr)
        line = dept["training_line"]
        assert await _figures(db_session, line) == (Decimal(0), Decimal("300.00"))
        paid = await _pay(db_session, dept, pr, "300.00")

        assert paid.status == PurchaseRequestStatus.PAID
        assert await _figures(db_session, line) == (Decimal("300.00"), Decimal(0))
        # What it was first approved for stays on the record.
        assert paid.reapproval_from_amount == Decimal("200.00")

    async def test_the_answer_tells_the_screen_it_was_not_paid(self, db_session, dept):
        pr = await _approved_purchase(db_session, dept)
        async with await _client_as(
            db_session, dept["org_id"], dept["user_id"], ["finance.manage"]
        ) as client:
            resp = await client.post(
                f"/finance/purchase-requests/{pr.id}/mark-paid",
                params={"actual_amount": "500.00"},
            )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["status"] == "pending_approval"
        assert Decimal(body["reapprovalFromAmount"]) == Decimal("200.00")


class TestItsApprovalChain:
    async def test_the_earlier_approval_is_set_aside_not_erased(self, db_session, dept):
        chain = ApprovalChain(
            organization_id=dept["org_id"],
            name="Standard",
            applies_to=ApprovalEntityType.PURCHASE_REQUEST,
            created_by=dept["user_id"],
        )
        db_session.add(chain)
        await db_session.flush()
        db_session.add(
            ApprovalChainStep(
                chain_id=chain.id,
                step_order=1,
                name="Chief",
                step_type=ApprovalStepType.APPROVAL,
                approver_type=ApproverType.SPECIFIC_USER,
                approver_value=dept["user_id"],
            )
        )
        await db_session.flush()
        service = FinanceService(db_session)
        kind = ApprovalEntityType.PURCHASE_REQUEST
        chief = await db_session.get(User, dept["user_id"])
        await db_session.refresh(chief, ["positions"])

        pr = await service.create_purchase_request(
            dept["org_id"],
            dept["member_id"],
            fiscal_year_id=dept["fy_id"],
            budget_id=dept["training_line"].id,
            title="Hose nozzles",
            estimated_amount=Decimal("200.00"),
        )
        await service.submit_purchase_request(pr.id, dept["org_id"], dept["member_id"])
        (first,) = await service.get_approval_records(kind, pr.id, dept["org_id"])
        await service.approve_step(first.id, chief, org_id=dept["org_id"])
        await db_session.refresh(pr)
        assert pr.status == PurchaseRequestStatus.APPROVED
        pr.receipt_document_id = dept["receipt_id"]
        await db_session.flush()

        await _pay(db_session, dept, pr, "300.00")

        # The route shown is the new one; the first approval is still stored.
        (current,) = await service.get_approval_records(kind, pr.id, dept["org_id"])
        assert current.id != first.id
        assert current.status == ApprovalStepStatus.PENDING
        stored = (
            await db_session.scalars(
                select(ApprovalStepRecord).where(ApprovalStepRecord.entity_id == pr.id)
            )
        ).all()
        kept = next(record for record in stored if record.id == first.id)
        assert kept.status == ApprovalStepStatus.APPROVED
        assert kept.superseded_at is not None

        await service.approve_step(current.id, chief, org_id=dept["org_id"])
        await db_session.refresh(pr)
        assert pr.status == PurchaseRequestStatus.APPROVED
