"""App review B20 pass 8: a locking read refreshes the row it locks.

A ``SELECT ... FOR UPDATE`` waits for, and then returns, the row as last
committed. SQLAlchemy does not overwrite an instance already in the session's
identity map with what the database returned unless the query asks it to
(``populate_existing``). A path that loaded the row earlier in the same
transaction therefore decides from the copy it loaded, not from the row it
holds the lock on.

* ``_mutate_budget`` read-modify-writes a budget line's spent and committed
  figures. With a stale copy of the line in the session, an encumbrance
  another request's approval committed meanwhile was written back over: the
  line lost that commitment, and the ceiling was checked against the wrong
  total.
* ``approve_by_token`` and ``deny_by_token`` lock the step record by its
  token. With a stale copy present, a step another approver had already
  decided was decided again.

No route keeps such a copy today -- the identity map holds instances weakly,
and nothing on these paths keeps the row it read -- so this is hardening, and
each test holds the stale copy itself.

The concurrent commit is simulated in the test's own transaction with a bulk
UPDATE that leaves the identity map alone, which is what a second connection's
commit looks like to this one.
"""

from decimal import Decimal

import pytest
from sqlalchemy import select, update

from app.models.finance import (
    ApprovalEntityType,
    ApprovalStepRecord,
    ApprovalStepStatus,
    Budget,
    PurchaseRequestStatus,
)
from app.services.finance_service import FinanceService
from tests.test_finance_approval_link_resend import _setup
from tests.test_finance_approval_route_preview import _approver, _chain
from tests.test_finance_quickbooks_export import _user, make_books

pytestmark = [pytest.mark.integration]


@pytest.fixture
async def dept(db_session):
    books = await make_books(db_session)
    line = (
        await db_session.execute(
            select(Budget).where(
                Budget.organization_id == books["org_id"],
                Budget.category_id == books["training"].id,
            )
        )
    ).scalar_one()
    books["line_id"] = line.id
    books["fy_id"] = line.fiscal_year_id
    books["member_id"] = await _user(db_session, books["org_id"])
    return books


async def _figures(db, line_id: str) -> tuple[Decimal, Decimal]:
    row = (
        await db.execute(
            select(Budget.amount_spent, Budget.amount_encumbered).where(
                Budget.id == line_id
            )
        )
    ).one()
    return Decimal(row.amount_spent), Decimal(row.amount_encumbered)


class TestABudgetMutationSeesTheLineItLocked:
    async def test_a_commitment_made_meanwhile_is_kept(
        self, db_session, dept, monkeypatch
    ):
        await _chain(
            db_session,
            dept,
            ApprovalEntityType.PURCHASE_REQUEST,
            [_approver("Treasurer", auto_approve_under=Decimal("500.00"))],
        )
        service = FinanceService(db_session)
        pr = await service.create_purchase_request(
            dept["org_id"],
            dept["member_id"],
            fiscal_year_id=dept["fy_id"],
            budget_id=dept["line_id"],
            title="Hose nozzles",
            estimated_amount=Decimal("100.00"),
        )
        pr_id = pr.id
        spent_before, committed_before = await _figures(db_session, dept["line_id"])
        # Start the submit from an empty session, as a request does.
        db_session.expunge_all()
        original = FinanceService._request_chain
        held: list[Budget] = []

        async def committed_meanwhile(self, org_id, entity_type, amount, budget_id):
            chain = await original(self, org_id, entity_type, amount, budget_id)
            # The identity map holds instances weakly, so the line
            # ``_request_chain`` read is gone again once it returns. Holding
            # it stands for any caller that keeps the line it read.
            held.append(await self.get_budget(budget_id, org_id))
            # Another request's approval commits $300 against the line after
            # this submit has read it and before this approval locks it.
            await self.db.execute(
                update(Budget)
                .where(Budget.id == budget_id)
                .values(amount_encumbered=Budget.amount_encumbered + Decimal("300.00"))
                .execution_options(synchronize_session=False)
            )
            return chain

        monkeypatch.setattr(FinanceService, "_request_chain", committed_meanwhile)

        submitted = await FinanceService(db_session).submit_purchase_request(
            pr_id, dept["org_id"], dept["member_id"]
        )

        assert submitted.status == PurchaseRequestStatus.APPROVED
        db_session.expunge_all()
        assert await _figures(db_session, dept["line_id"]) == (
            spent_before,
            committed_before + Decimal("400.00"),
        )


class TestATokenDecisionSeesTheStepItLocked:
    @pytest.mark.parametrize("action", ["approve_by_token", "deny_by_token"])
    async def test_a_step_decided_meanwhile_is_not_decided_again(
        self, db_session, monkeypatch, action
    ):
        s = await _setup(db_session, monkeypatch)
        record_id = s["record"].id
        token = s["record"].approval_token
        assert token
        db_session.expunge_all()
        # A copy of the step loaded earlier in the transaction, still pending.
        stale = (
            await db_session.execute(
                select(ApprovalStepRecord).where(ApprovalStepRecord.id == record_id)
            )
        ).scalar_one()
        assert stale.status == ApprovalStepStatus.PENDING
        # Another approval of the step commits meanwhile.
        await db_session.execute(
            update(ApprovalStepRecord)
            .where(ApprovalStepRecord.id == record_id)
            .values(status=ApprovalStepStatus.APPROVED)
            .execution_options(synchronize_session=False)
        )

        with pytest.raises(ValueError, match="already been acted on"):
            await getattr(FinanceService(db_session), action)(token, "late")
