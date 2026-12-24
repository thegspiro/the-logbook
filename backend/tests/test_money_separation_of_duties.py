"""
FIN-4 / storefront SoD (owner decision 2026-08-09): the person who disburses
money must not be the same person the record is about. A finance requester can't
mark their own PR/expense paid or issue their own check or waive their own dues;
a storefront manager can't settle/waive/refund their own order. The out-of-band
reconciliation path (actor_id=None) is exempt. A finance officer who raised a
cash advance on a member's behalf can neither approve nor issue it (owner
decision 2026-11-01). DB mocked; no MySQL.
"""

from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.models.finance import ApprovalEntityType
from app.models.storefront import StoreOrderStatus, StorePaymentStatus
from app.services.finance_service import FinanceService
from app.services.separation_of_duties import SeparationOfDutiesError
from app.services.storefront_service import StorefrontService


def _one(obj):
    return MagicMock(scalar_one_or_none=MagicMock(return_value=obj))


class TestFinanceDisbursementSoD:
    # mark_pr_paid/mark_expense_paid/issue_check now read their entity via a
    # locked inline SELECT rather than the get_*/get_check_request getters
    # (CLAUDE.md Pitfall #27 -- see TestFinanceDisbursementLocking in
    # test_capacity_locking.py), so these mock db.execute directly instead of
    # stubbing a getter the production code no longer calls.
    async def test_requester_cannot_mark_own_pr_paid(self):
        db = MagicMock()
        db.execute = AsyncMock(return_value=_one(SimpleNamespace(requested_by="u1")))
        svc = FinanceService(db)
        with pytest.raises(ValueError, match="cannot mark paid your own"):
            await svc.mark_pr_paid("pr1", "org1", None, acted_by="u1")

    async def test_requester_cannot_mark_own_expense_paid(self):
        db = MagicMock()
        db.execute = AsyncMock(return_value=_one(SimpleNamespace(submitted_by="u1")))
        # Not a purchase reimbursement: no purchase to lock before the report.
        db.scalar = AsyncMock(return_value=None)
        svc = FinanceService(db)
        with pytest.raises(ValueError, match="cannot mark paid your own"):
            await svc.mark_expense_paid("er1", "org1", None, acted_by="u1")

    async def test_requester_cannot_issue_own_check(self):
        db = MagicMock()
        db.execute = AsyncMock(
            return_value=_one(SimpleNamespace(requested_by="u1", raised_by=None))
        )
        # Not a reimbursement check: no expense report to lock before it.
        db.scalar = AsyncMock(return_value=None)
        svc = FinanceService(db)
        with pytest.raises(ValueError, match="cannot issue your own check request"):
            await svc.issue_check("cr1", "org1", "1001", acted_by="u1")

    async def test_officer_cannot_issue_an_advance_they_raised_for_a_member(self):
        # Owner decision 2026-11-01: a finance officer may raise a cash
        # advance for a named member, who holds it; the officer is recorded
        # as raised_by and is then bound like a requester.
        db = MagicMock()
        db.execute = AsyncMock(
            return_value=_one(SimpleNamespace(requested_by="member", raised_by="u2"))
        )
        db.scalar = AsyncMock(return_value=None)
        svc = FinanceService(db)
        with pytest.raises(SeparationOfDutiesError, match="You raised this cash"):
            await svc.issue_check("cr1", "org1", "1001", acted_by="u2")

    async def test_officer_cannot_approve_an_advance_they_raised_for_a_member(self):
        svc = FinanceService(MagicMock())
        svc._lock_unrouted_entity = AsyncMock(return_value=SimpleNamespace())
        svc._cover_is_pending = AsyncMock(return_value=False)
        svc._entity_creator_id = AsyncMock(return_value="member")
        svc._entity_raiser_id = AsyncMock(return_value="u2")
        with pytest.raises(SeparationOfDutiesError, match="You raised this cash"):
            await svc.manual_approve(
                ApprovalEntityType.CHECK_REQUEST, "cr1", "u2", org_id="org1"
            )

    async def test_member_cannot_waive_own_dues(self):
        db = MagicMock()
        db.execute = AsyncMock(return_value=_one(SimpleNamespace(user_id="u1")))
        svc = FinanceService(db)
        with pytest.raises(ValueError, match="cannot waive your own"):
            await svc.waive_dues("d1", "org1", waived_by="u1", reason="x")

    async def test_a_different_approver_is_allowed_through_the_guard(self):
        # acted_by != requester -> the guard passes (the ValueError here, if any,
        # is a later precondition, not the SoD block).
        db = MagicMock()
        db.execute = AsyncMock(
            return_value=_one(
                SimpleNamespace(requested_by="u1", status="draft", budget_id=None)
            )
        )
        svc = FinanceService(db)
        # Passes the SoD guard (u2 != u1) and stops at the later status
        # precondition, proving the guard did not block a legitimate approver.
        with pytest.raises(ValueError, match="cannot be marked as paid in this status"):
            await svc.mark_pr_paid("pr1", "org1", None, acted_by="u2")


class TestStorefrontDisbursementSoD:
    @staticmethod
    def _svc(order):
        svc = StorefrontService(MagicMock())
        svc.get_order = AsyncMock(return_value=order)
        svc.record_payment = AsyncMock(return_value=order)
        return svc

    def _order(self):
        return SimpleNamespace(
            id="o1",
            user_id="u1",
            status=StoreOrderStatus.AWAITING_PAYMENT,
            # _is_settled short-circuits on PAID/WAIVED before looking at the
            # balance, so the stub must carry the reconciliation state a real
            # StoreOrder always has.
            payment_status=StorePaymentStatus.UNPAID,
            total=Decimal("45.00"),
            amount_paid=Decimal("0.00"),
            payment_method=None,
        )

    async def test_manager_cannot_mark_own_order_paid(self):
        svc = self._svc(self._order())
        with pytest.raises(ValueError, match="cannot mark paid your own order"):
            await svc.mark_order_paid("o1", "org1", actor_id="u1")

    async def test_manager_cannot_waive_own_order(self):
        svc = self._svc(self._order())
        with pytest.raises(ValueError, match="cannot waive your own order"):
            await svc.waive_order_payment("o1", "org1", actor_id="u1")

    async def test_manager_cannot_refund_own_order(self):
        order = self._order()
        order.amount_paid = Decimal("45.00")
        svc = self._svc(order)
        with pytest.raises(ValueError, match="cannot refund your own order"):
            await svc.refund_order("o1", "org1", actor_id="u1")

    async def test_reconciliation_actor_none_is_exempt(self):
        svc = self._svc(self._order())
        # actor_id=None (the webhook/auto-apply path) must not be blocked.
        await svc.mark_order_paid("o1", "org1", actor_id=None)
        svc.record_payment.assert_awaited()


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(pytest.main([__file__, "-v"]))
