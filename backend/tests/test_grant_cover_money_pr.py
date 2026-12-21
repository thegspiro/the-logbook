"""Grant overrun cover: the split fixed at approval, and purchase request money.

The short grant line has 400 left and the request is for 1,000, so approval
puts 400 on the grant line and 600 on the cover line unless a test says
otherwise.
"""

import uuid
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.api.v1.endpoints.finance import _as_viewer, _with_payment_warnings
from app.models.document import Document
from app.models.finance import (
    ApprovalEntityType,
    Budget,
    BudgetCategory,
    CheckRequest,
    CheckRequestStatus,
    CoverApprovalStatus,
    ExpenseLineItem,
    ExpenseReportStatus,
    FiscalYear,
    GrantCoverApproval,
    PurchaseRequest,
    PurchaseRequestStatus,
)
from app.models.grant import (
    ApplicationStatus,
    FinanceEntityType,
    GrantApplication,
    GrantBudgetItem,
    GrantExpenditure,
)
from app.schemas.finance import ExpenseReportResponse, PurchaseRequestResponse
from app.services import grant_charges
from app.services.finance_service import BudgetLimitExceededError, FinanceService
from app.services.restricted_funds import KIND_EXPENSE
from tests import test_grant_overrun_cover_charging as cover_charging
from tests.test_finance_budget_owners import _client, _position, _user

D = Decimal
PR = ApprovalEntityType.PURCHASE_REQUEST

env = cover_charging.env


@pytest.fixture
async def money(db_session, env):
    """The cover line with room for the 600, its owner, and a receipt."""
    db = db_session
    cover = await db.get(Budget, env["owned"])
    cover.amount_budgeted = D("1000")
    member_pos = env["member"].positions[0].id
    owner = await _user(
        db, env["org_id"], "chiefowner", [cover.owner_position_id, member_pos]
    )
    receipt = Document(organization_id=env["org_id"], name="Receipt", file_name="r")
    db.add(receipt)
    await db.flush()
    return {"owner": owner, "receipt": receipt.id}


async def _covered_draft(db, env, money, amount="1000", **extra) -> PurchaseRequest:
    extra.setdefault("cover_budget_id", env["owned"])
    pr = PurchaseRequest(
        organization_id=env["org_id"],
        fiscal_year_id=env["year"],
        request_number=f"PR-{uuid.uuid4().hex[:6]}",
        requested_by=env["member"].id,
        title="Turnout gear",
        estimated_amount=D(amount),
        status=PurchaseRequestStatus.DRAFT,
        grant_budget_item_id=env["short_line"],
        receipt_document_id=money["receipt"],
        vendor="Gear Co",
        **extra,
    )
    db.add(pr)
    await db.flush()
    return pr


async def _cover_approval(db, pr) -> GrantCoverApproval:
    return (
        await db.execute(
            select(GrantCoverApproval)
            .where(
                GrantCoverApproval.entity_type == PR,
                GrantCoverApproval.entity_id == pr.id,
            )
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


async def _submitted(db, env, money, amount="1000") -> PurchaseRequest:
    """Submitted and the cover agreed, waiting on the manual approval."""
    pr = await _covered_draft(db, env, money, amount)
    service = FinanceService(db)
    await service.submit_purchase_request(pr.id, env["org_id"], env["member"].id)
    approval = await _cover_approval(db, pr)
    await service.approve_cover(approval.id, env["org_id"], money["owner"])
    return pr


async def _approve(db, env, pr) -> None:
    await FinanceService(db).manual_approve(
        PR, pr.id, env["treasurer"].id, org_id=env["org_id"]
    )


async def _approved(db, env, money, amount="1000") -> PurchaseRequest:
    pr = await _submitted(db, env, money, amount)
    await _approve(db, env, pr)
    return pr


async def _grant_line(db, line_id) -> GrantBudgetItem:
    return (
        await db.execute(
            select(GrantBudgetItem)
            .where(GrantBudgetItem.id == line_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


async def _budget(db, budget_id) -> Budget:
    return (
        await db.execute(
            select(Budget)
            .where(Budget.id == budget_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


async def _expenditures(db, line_id) -> list[GrantExpenditure]:
    return list(
        (
            await db.execute(
                select(GrantExpenditure)
                .where(GrantExpenditure.budget_item_id == line_id)
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .all()
    )


async def _figures(db, env) -> tuple:
    line = await _grant_line(db, env["short_line"])
    cover = await _budget(db, env["owned"])
    return (
        line.amount_committed,
        line.amount_spent,
        cover.amount_encumbered,
        cover.amount_spent,
    )


async def _pay(db, env, pr, amount=None) -> PurchaseRequest:
    return await FinanceService(db).mark_pr_paid(
        pr.id,
        env["org_id"],
        D(amount) if amount is not None else None,
        acted_by=env["treasurer"].id,
    )


@pytest.mark.integration
class TestTheSplitAtApproval:
    async def test_the_grant_takes_what_it_has_and_the_cover_the_rest(
        self, db_session, env, money
    ):
        pr = await _approved(db_session, env, money)
        assert pr.status == PurchaseRequestStatus.APPROVED
        assert (pr.grant_portion, pr.cover_portion) == (D("400"), D("600"))
        assert await _figures(db_session, env) == (D("400"), 0, D("600"), 0)

    async def test_the_split_follows_the_line_at_approval_not_at_submit(
        self, db_session, env, money
    ):
        pr = await _submitted(db_session, env, money)
        # Another document reserves 150 on the line meanwhile.
        await grant_charges.adjust_reserved(
            db_session, env["org_id"], env["short_line"], D("150")
        )
        await _approve(db_session, env, pr)
        assert (pr.grant_portion, pr.cover_portion) == (D("250"), D("750"))
        line = await _grant_line(db_session, env["short_line"])
        assert line.amount_committed == D("400")
        assert (await _budget(db_session, env["owned"])).amount_encumbered == D("750")

    async def test_a_cover_line_without_room_refuses_and_reserves_nothing(
        self, db_session, env, money
    ):
        pr = await _submitted(db_session, env, money)
        (await _budget(db_session, env["owned"])).amount_budgeted = D("500")
        await db_session.flush()
        with pytest.raises(BudgetLimitExceededError):
            await _approve(db_session, env, pr)
        line = await _grant_line(db_session, env["short_line"])
        assert line.amount_committed == D("0")
        assert line.amount_remaining == D("400")
        assert (await _budget(db_session, env["owned"])).amount_encumbered == D("0")

    async def test_a_grant_with_room_leaves_the_cover_line_untouched(
        self, db_session, env, money
    ):
        pr = await _approved(db_session, env, money, amount="300")
        assert (pr.grant_portion, pr.cover_portion) == (D("300"), D("0"))
        assert await _figures(db_session, env) == (D("300"), 0, 0, 0)

    async def test_an_uncovered_grant_request_is_unchanged(
        self, db_session, env, money
    ):
        pr = await _covered_draft(db_session, env, money, cover_budget_id=None)
        service = FinanceService(db_session)
        await service.submit_purchase_request(pr.id, env["org_id"], env["member"].id)
        await _approve(db_session, env, pr)
        assert (pr.grant_portion, pr.cover_portion) == (None, None)
        # Overspending a grant line with no cover warns and never blocks.
        line = await _grant_line(db_session, env["short_line"])
        assert line.amount_committed == D("1000")
        assert (await _budget(db_session, env["owned"])).amount_encumbered == D("0")


@pytest.mark.integration
class TestPayment:
    async def test_paying_the_estimate_spends_each_portion(
        self, db_session, env, money
    ):
        pr = await _approved(db_session, env, money)
        await _pay(db_session, env, pr)
        assert await _figures(db_session, env) == (0, D("400"), 0, D("600"))
        (row,) = await _expenditures(db_session, env["short_line"])
        assert row.amount == D("400")
        assert row.finance_entity_type == FinanceEntityType.PURCHASE_REQUEST
        assert row.finance_entity_id == pr.id

    async def test_paying_more_puts_the_excess_on_the_grant(
        self, db_session, env, money
    ):
        pr = await _approved(db_session, env, money)
        paid = await _pay(db_session, env, pr, "1100")
        assert await _figures(db_session, env) == (0, D("500"), 0, D("600"))
        (row,) = await _expenditures(db_session, env["short_line"])
        assert row.amount == D("500")
        # The grant line is overspent by 100: a warning, never a refusal.
        assert paid._grant_warnings

    async def test_paying_less_than_the_grant_portion_releases_the_cover(
        self, db_session, env, money
    ):
        pr = await _approved(db_session, env, money)
        assert await _figures(db_session, env) == (D("400"), 0, D("600"), 0)
        await _pay(db_session, env, pr, "300")
        assert await _figures(db_session, env) == (0, D("300"), 0, 0)
        (row,) = await _expenditures(db_session, env["short_line"])
        assert row.amount == D("300")

    async def test_paying_between_the_portions_spends_part_of_the_cover(
        self, db_session, env, money
    ):
        pr = await _approved(db_session, env, money)
        await _pay(db_session, env, pr, "700")
        assert await _figures(db_session, env) == (0, D("400"), 0, D("300"))

    async def test_a_zero_grant_portion_writes_no_expenditure(
        self, db_session, env, money
    ):
        line = await _grant_line(db_session, env["short_line"])
        line.amount_committed = D("400")
        line.amount_remaining = D("0")
        await db_session.flush()
        pr = await _approved(db_session, env, money, amount="500")
        assert (pr.grant_portion, pr.cover_portion) == (D("0"), D("500"))
        await _pay(db_session, env, pr)
        assert await _expenditures(db_session, env["short_line"]) == []
        assert await _figures(db_session, env) == (D("400"), 0, 0, D("500"))


@pytest.mark.integration
class TestCancel:
    async def test_cancel_after_approval_restores_both_lines(
        self, db_session, env, money
    ):
        before = await _figures(db_session, env)
        pr = await _approved(db_session, env, money)
        assert await _figures(db_session, env) == (D("400"), 0, D("600"), 0)
        await FinanceService(db_session).cancel_purchase_request(pr.id, env["org_id"])
        assert pr.status == PurchaseRequestStatus.CANCELLED
        assert await _figures(db_session, env) == before
        line = await _grant_line(db_session, env["short_line"])
        assert line.amount_remaining == D("400")
        # The split stays as a record of what approval fixed: reports divide
        # a claim paid on it by these portions after the request is cancelled.
        assert (pr.grant_portion, pr.cover_portion) == (D("400"), D("600"))


@pytest.mark.integration
class TestAReportClaimingASplitPurchase:
    async def _claimed(self, db, env, money):
        pr = await _approved(db, env, money)
        report = await FinanceService(db).create_reimbursement_report(
            pr.id, env["org_id"], env["member"].id, requester_scope=None
        )
        report.status = ExpenseReportStatus.APPROVED
        await db.flush()
        return pr, report

    async def test_the_claim_is_one_line_on_the_grant_line(
        self, db_session, env, money
    ):
        # The report never repeats the cover account: settling it divides the
        # line by the purchase's stored portions instead.
        _, report = await self._claimed(db_session, env, money)
        assert [
            (item.grant_budget_item_id, item.budget_id, item.amount)
            for item in report.line_items
        ] == [(env["short_line"], None, D("1000"))]
        assert report.total_amount == D("1000")

    async def test_a_request_only_claimant_sees_no_split_on_the_report(
        self, db_session, env, money
    ):
        pr = await _approved(db_session, env, money)
        report = await FinanceService(db_session).create_reimbursement_report(
            pr.id, env["org_id"], env["member"].id, requester_scope=env["member"].id
        )
        response = ExpenseReportResponse.model_validate(report)
        body = response.model_dump_json()
        assert env["owned"] not in body
        assert "portion" not in body.lower()
        assert "cover" not in body.lower()
        # The claim reads as the one amount the member claimed, not its parts.
        assert [item.amount for item in response.line_items] == [D("1000")]

    async def test_raising_the_claimed_amount_never_charges_the_cover_more(
        self, db_session, env, money
    ):
        pr = await _approved(db_session, env, money)
        service = FinanceService(db_session)
        report = await service.create_reimbursement_report(
            pr.id, env["org_id"], env["member"].id, requester_scope=env["member"].id
        )
        (line,) = report.line_items
        await service.update_expense_line_item(
            report.id, line.id, env["org_id"], env["member"].id, amount=D("1500")
        )
        report.status = ExpenseReportStatus.APPROVED
        await db_session.flush()
        await service.mark_expense_paid(
            report.id, env["org_id"], "check", acted_by=env["treasurer"].id
        )
        # The cover line pays its 600 portion and no more; the 500 beyond the
        # estimate is the grant line's, which only warns.
        assert await _figures(db_session, env) == (0, D("900"), 0, D("600"))
        (row,) = await _expenditures(db_session, env["short_line"])
        assert row.amount == D("900")

    async def test_paying_the_report_releases_the_portions_and_spends_its_lines(
        self, db_session, env, money
    ):
        pr, report = await self._claimed(db_session, env, money)
        await FinanceService(db_session).mark_expense_paid(
            report.id, env["org_id"], "check", acted_by=env["treasurer"].id
        )
        assert pr.status == PurchaseRequestStatus.REIMBURSED
        assert await _figures(db_session, env) == (0, D("400"), 0, D("600"))
        (row,) = await _expenditures(db_session, env["short_line"])
        assert row.finance_entity_type == FinanceEntityType.EXPENSE_LINE

    async def test_voiding_the_check_restores_the_portions(
        self, db_session, env, money
    ):
        pr, report = await self._claimed(db_session, env, money)
        check = CheckRequest(
            organization_id=env["org_id"],
            fiscal_year_id=env["year"],
            request_number=f"CK-{uuid.uuid4().hex[:6]}",
            requested_by=env["member"].id,
            payee_name="Member",
            amount=D("1000"),
            expense_report_id=report.id,
            status=CheckRequestStatus.APPROVED,
        )
        db_session.add(check)
        await db_session.flush()
        service = FinanceService(db_session)
        await service.issue_check(
            check.id, env["org_id"], "1001", acted_by=env["treasurer"].id
        )
        assert await _figures(db_session, env) == (0, D("400"), 0, D("600"))
        await service.void_check(check.id, env["org_id"])
        assert pr.status == PurchaseRequestStatus.APPROVED
        assert await _figures(db_session, env) == (D("400"), 0, D("600"), 0)
        assert await _expenditures(db_session, env["short_line"]) == []


@pytest.mark.integration
class TestCoverDecisionFollowUps:
    async def test_approving_the_cover_rechecks_the_year(self, db_session, env, money):
        pr = await _covered_draft(db_session, env, money)
        service = FinanceService(db_session)
        await service.submit_purchase_request(pr.id, env["org_id"], env["member"].id)
        (await db_session.get(FiscalYear, env["year"])).is_locked = True
        await db_session.flush()
        approval = await _cover_approval(db_session, pr)
        with pytest.raises(ValueError, match="is locked"):
            await service.approve_cover(approval.id, env["org_id"], money["owner"])
        assert approval.status == CoverApprovalStatus.PENDING
        assert (await _cover_approval(db_session, pr)).status == (
            CoverApprovalStatus.PENDING
        )

    async def test_approving_the_cover_rechecks_the_grant(self, db_session, env, money):
        pr = await _covered_draft(db_session, env, money)
        service = FinanceService(db_session)
        await service.submit_purchase_request(pr.id, env["org_id"], env["member"].id)
        line = await _grant_line(db_session, env["short_line"])
        grant = await db_session.get(GrantApplication, line.application_id)
        grant.application_status = ApplicationStatus.CLOSED
        await db_session.flush()
        approval = await _cover_approval(db_session, pr)
        with pytest.raises(ValueError, match="cannot take new charges"):
            await service.approve_cover(approval.id, env["org_id"], money["owner"])
        assert approval.status == CoverApprovalStatus.PENDING

    async def test_approving_the_cover_rechecks_the_cover_line(
        self, db_session, env, money
    ):
        pr = await _covered_draft(db_session, env, money)
        service = FinanceService(db_session)
        await service.submit_purchase_request(pr.id, env["org_id"], env["member"].id)
        cover = await _budget(db_session, env["owned"])
        (await db_session.get(BudgetCategory, cover.category_id)).is_active = False
        await db_session.flush()
        approval = await _cover_approval(db_session, pr)
        with pytest.raises(ValueError, match="is inactive"):
            await service.approve_cover(approval.id, env["org_id"], money["owner"])
        assert approval.status == CoverApprovalStatus.PENDING
        assert pr.grant_portion is None

    async def test_a_denied_cover_stays_denied_without_autoflush(
        self, db_session, env, money
    ):
        pr = await _covered_draft(db_session, env, money)
        service = FinanceService(db_session)
        await service.submit_purchase_request(pr.id, env["org_id"], env["member"].id)
        approval = await _cover_approval(db_session, pr)
        with db_session.no_autoflush:
            await service.deny_cover(
                approval.id, env["org_id"], money["owner"], "Not this line"
            )
        assert (await _cover_approval(db_session, pr)).status == (
            CoverApprovalStatus.DENIED
        )
        assert pr.status == PurchaseRequestStatus.DENIED


@pytest.mark.integration
class TestRedaction:
    async def test_a_request_only_viewer_never_reads_the_split(
        self, db_session, env, money
    ):
        pr = await _approved(db_session, env, money)
        paid = await _pay(db_session, env, pr)
        requester_pos = await _position(
            db_session, env["org_id"], "Requester", ["finance.request"]
        )
        requester = await _user(db_session, env["org_id"], "asker", [requester_pos])
        for payload in (
            _with_payment_warnings(PurchaseRequestResponse, paid, requester),
            _as_viewer(PurchaseRequestResponse, paid, requester),
        ):
            body = payload.model_dump(by_alias=True)
            assert (body["grantPortion"], body["coverPortion"]) == (None, None)
        seen = _with_payment_warnings(
            PurchaseRequestResponse, paid, env["treasurer"]
        ).model_dump(by_alias=True)
        assert (seen["grantPortion"], seen["coverPortion"]) == (D("400"), D("600"))
        # The row itself keeps its split; only the copy was redacted.
        assert (paid.grant_portion, paid.cover_portion) == (D("400"), D("600"))


@pytest.mark.integration
class TestWarningsBeforePayingAClaim:
    async def test_a_claim_over_the_estimate_warns_of_the_grant_overspend(
        self, db_session, env, money
    ):
        pr = await _approved(db_session, env, money)
        service = FinanceService(db_session)
        report = await service.create_reimbursement_report(
            pr.id,
            env["org_id"],
            env["member"].id,
            requester_scope=None,
            amount=D("1100"),
        )
        report.status = ExpenseReportStatus.APPROVED
        await db_session.flush()
        # The grant holds its 400 portion, not the 1,000 estimate, so the
        # report's 500 on the grant line adds 100 beyond what stands.
        assert await service.unreserved_grant_charges(
            KIND_EXPENSE, report, env["org_id"]
        ) == {env["short_line"]: D("100")}
        assert await service.grant_warnings(KIND_EXPENSE, report, env["org_id"])

    async def test_a_claim_at_the_estimate_adds_nothing(self, db_session, env, money):
        pr = await _approved(db_session, env, money)
        service = FinanceService(db_session)
        report = await service.create_reimbursement_report(
            pr.id, env["org_id"], env["member"].id, requester_scope=None
        )
        report.status = ExpenseReportStatus.APPROVED
        await db_session.flush()
        assert await service.unreserved_grant_charges(
            KIND_EXPENSE, report, env["org_id"]
        ) == {env["short_line"]: D("0")}
        assert await service.grant_warnings(KIND_EXPENSE, report, env["org_id"]) == []


@pytest.mark.integration
class TestSubmittingAClaimChecksWhereItsMoneyGoes:
    """Submitting a claim on a covered purchase checks the lines its payment
    will charge (``report_line_parts``), not only the grant line the report's
    one line names."""

    async def _draft_claim(self, db, env, money, grant_left=None):
        if grant_left is not None:
            line = await db.get(GrantBudgetItem, env["short_line"])
            line.amount_remaining = D(grant_left)
            await db.flush()
        pr = await _approved(db, env, money)
        report = await FinanceService(db).create_reimbursement_report(
            pr.id, env["org_id"], env["member"].id, requester_scope=env["member"].id
        )
        return pr, report

    async def _submit(self, db, env, report):
        async with _client(db, env["member"]) as client:
            return await client.post(f"/finance/expense-reports/{report.id}/submit")

    async def test_a_claim_the_cover_pays_whole_is_not_held_by_a_closed_grant(
        self, db_session, env, money
    ):
        pr, report = await self._draft_claim(db_session, env, money, grant_left="0")
        assert (pr.grant_portion, pr.cover_portion) == (D("0"), D("1000"))
        line = await db_session.get(GrantBudgetItem, env["short_line"])
        application = await db_session.get(GrantApplication, line.application_id)
        application.application_status = ApplicationStatus.CLOSED
        await db_session.flush()

        resp = await self._submit(db_session, env, report)

        assert resp.status_code == 200, resp.text

    async def test_a_claim_whose_cover_line_is_closed_is_refused(
        self, db_session, env, money
    ):
        _, report = await self._draft_claim(db_session, env, money)
        cover = await db_session.get(Budget, env["owned"])
        category = await db_session.get(BudgetCategory, cover.category_id)
        category.is_active = False
        await db_session.flush()

        resp = await self._submit(db_session, env, report)

        assert resp.status_code == 400, resp.text
        detail = resp.json()["detail"]
        # The claimant is told why without the split or the cover's account.
        assert category.name not in detail
        assert "600" not in detail
        assert "no new charges" in detail

    async def test_a_closed_cover_refuses_the_claim_at_any_amount(
        self, db_session, env, money
    ):
        # SEC (owner decision of 2026-12-21): which lines are checked follows
        # the split fixed at approval, not the amount typed. Were it the amount,
        # lowering the claim until the refusal stopped would read off the
        # grant's share, which the claimant may not see.
        pr, report = await self._draft_claim(db_session, env, money)
        assert pr.grant_portion > D("100")
        items = (
            (
                await db_session.execute(
                    select(ExpenseLineItem).where(
                        ExpenseLineItem.expense_report_id == report.id
                    )
                )
            )
            .scalars()
            .all()
        )
        for item in items:
            item.amount = D("100") / len(items)
        report.total_amount = D("100")
        cover = await db_session.get(Budget, env["owned"])
        category = await db_session.get(BudgetCategory, cover.category_id)
        category.is_active = False
        await db_session.flush()

        resp = await self._submit(db_session, env, report)

        assert resp.status_code == 400, resp.text

    async def test_a_claim_moved_off_the_grant_line_is_not_held_by_the_cover(
        self, db_session, env, money
    ):
        # Every line moved to another open budget: payment charges only that
        # budget, so the purchase's closed cover is not one of its targets.
        _, report = await self._draft_claim(db_session, env, money)
        items = (
            (
                await db_session.execute(
                    select(ExpenseLineItem).where(
                        ExpenseLineItem.expense_report_id == report.id
                    )
                )
            )
            .scalars()
            .all()
        )
        for item in items:
            item.grant_budget_item_id = None
            item.budget_id = env["ownerless"]
        cover = await db_session.get(Budget, env["owned"])
        category = await db_session.get(BudgetCategory, cover.category_id)
        category.is_active = False
        await db_session.flush()

        resp = await self._submit(db_session, env, report)

        assert resp.status_code == 200, resp.text
