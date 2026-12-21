"""Grant overrun cover: check request money.

The short grant line has 400 left and the check is for 1,000, so approval
fixes 400 on the grant line and 600 on the cover line unless a test says
otherwise. A check request encumbers no department line at approval: the
cover line is charged when the check is issued.
"""

import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.api.v1.endpoints.finance import _as_viewer, _with_payment_warnings
from app.models.finance import (
    ApprovalEntityType,
    Budget,
    BudgetCategory,
    CheckRequest,
    CheckRequestStatus,
    CoverApprovalStatus,
    GrantCoverApproval,
)
from app.models.grant import FinanceEntityType
from app.models.reimbursement_request import ReimbursementRequestPayout
from app.schemas.finance import CheckRequestResponse
from app.services.cash_advances import OverdueAdvanceError
from app.services.finance_reimbursement import ReimbursementLinkError
from app.services.finance_service import BudgetLimitExceededError, FinanceService
from tests import test_grant_cover_money_pr as money_pr
from tests import test_grant_overrun_cover_charging as cover_charging
from tests import test_reimbursement_request_payouts as payouts
from tests.test_finance_budget_owners import _position, _user
from tests.test_grant_finance_charges import _grant

D = Decimal
CR = ApprovalEntityType.CHECK_REQUEST

env = cover_charging.env
money = money_pr.money
dept = payouts.dept
_grant_line = money_pr._grant_line
_budget = money_pr._budget
_expenditures = money_pr._expenditures


async def _figures(db, env) -> tuple:
    """Grant committed and spent, cover encumbered and spent."""
    return await money_pr._figures(db, env)


async def _covered_draft(db, env, money, amount="1000", **extra) -> CheckRequest:
    extra.setdefault("cover_budget_id", env["owned"])
    cr = CheckRequest(
        organization_id=env["org_id"],
        fiscal_year_id=env["year"],
        request_number=f"CK-{uuid.uuid4().hex[:6]}",
        requested_by=env["member"].id,
        payee_name="Gear Co",
        amount=D(amount),
        status=CheckRequestStatus.DRAFT,
        grant_budget_item_id=env["short_line"],
        receipt_document_id=money["receipt"],
        **extra,
    )
    db.add(cr)
    await db.flush()
    return cr


async def _cover_approval(db, cr) -> GrantCoverApproval:
    return (
        await db.execute(
            select(GrantCoverApproval)
            .where(
                GrantCoverApproval.entity_type == CR,
                GrantCoverApproval.entity_id == cr.id,
            )
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


async def _submitted(db, env, money, amount="1000") -> CheckRequest:
    cr = await _covered_draft(db, env, money, amount)
    service = FinanceService(db)
    await service.submit_check_request(cr.id, env["org_id"], env["member"].id)
    approval = await _cover_approval(db, cr)
    await service.approve_cover(approval.id, env["org_id"], money["owner"])
    return cr


async def _approve(db, env, cr) -> None:
    await FinanceService(db).manual_approve(
        CR, cr.id, env["treasurer"].id, org_id=env["org_id"]
    )


async def _approved(db, env, money, amount="1000") -> CheckRequest:
    cr = await _submitted(db, env, money, amount)
    await _approve(db, env, cr)
    return cr


async def _issue(db, env, cr) -> CheckRequest:
    return await FinanceService(db).issue_check(
        cr.id, env["org_id"], "1001", acted_by=env["treasurer"].id
    )


@pytest.mark.integration
class TestTheSplitAtApproval:
    async def test_approval_reserves_only_the_grant_portion(
        self, db_session, env, money
    ):
        cr = await _approved(db_session, env, money)
        assert cr.status == CheckRequestStatus.APPROVED
        assert (cr.grant_portion, cr.cover_portion) == (D("400"), D("600"))
        # Nothing on the cover line until the check is issued.
        assert await _figures(db_session, env) == (D("400"), 0, 0, 0)

    async def test_a_grant_with_room_takes_it_all(self, db_session, env, money):
        cr = await _approved(db_session, env, money, amount="300")
        assert (cr.grant_portion, cr.cover_portion) == (D("300"), D("0"))
        assert await _figures(db_session, env) == (D("300"), 0, 0, 0)

    async def test_an_uncovered_check_request_is_unchanged(
        self, db_session, env, money
    ):
        cr = await _covered_draft(db_session, env, money, cover_budget_id=None)
        await FinanceService(db_session).submit_check_request(
            cr.id, env["org_id"], env["member"].id
        )
        await _approve(db_session, env, cr)
        assert (cr.grant_portion, cr.cover_portion) == (None, None)
        assert await _figures(db_session, env) == (D("1000"), 0, 0, 0)
        await _issue(db_session, env, cr)
        assert await _figures(db_session, env) == (0, D("1000"), 0, 0)
        await FinanceService(db_session).void_check(cr.id, env["org_id"])
        assert await _figures(db_session, env) == (0, 0, 0, 0)


@pytest.mark.integration
class TestIssue:
    async def test_issuing_spends_the_grant_then_the_cover(
        self, db_session, env, money
    ):
        cr = await _approved(db_session, env, money)
        await _issue(db_session, env, cr)
        assert cr.status == CheckRequestStatus.ISSUED
        assert await _figures(db_session, env) == (0, D("400"), 0, D("600"))
        (row,) = await _expenditures(db_session, env["short_line"])
        assert row.amount == D("400")
        assert row.finance_entity_type == FinanceEntityType.CHECK_REQUEST
        assert row.finance_entity_id == cr.id

    async def test_a_zero_grant_portion_writes_no_expenditure(
        self, db_session, env, money
    ):
        line = await _grant_line(db_session, env["short_line"])
        line.amount_committed = D("400")
        line.amount_remaining = D("0")
        await db_session.flush()
        cr = await _approved(db_session, env, money, amount="500")
        assert (cr.grant_portion, cr.cover_portion) == (D("0"), D("500"))
        await _issue(db_session, env, cr)
        assert await _expenditures(db_session, env["short_line"]) == []
        assert await _figures(db_session, env) == (D("400"), 0, 0, D("500"))

    async def test_a_cover_line_without_room_refuses_and_changes_nothing(
        self, db_session, env, money
    ):
        cr = await _approved(db_session, env, money)
        (await _budget(db_session, env["owned"])).amount_budgeted = D("500")
        await db_session.flush()
        with pytest.raises(BudgetLimitExceededError):
            await _issue(db_session, env, cr)
        assert cr.status == CheckRequestStatus.APPROVED
        assert cr.check_number is None
        assert await _figures(db_session, env) == (D("400"), 0, 0, 0)
        assert await _expenditures(db_session, env["short_line"]) == []


@pytest.mark.integration
class TestVoid:
    async def test_voiding_reverses_both_lines(self, db_session, env, money):
        cr = await _approved(db_session, env, money)
        service = FinanceService(db_session)
        await _issue(db_session, env, cr)
        await service.void_check(cr.id, env["org_id"])
        assert cr.status == CheckRequestStatus.VOIDED
        # Voided is terminal: the grant expenditure goes, nothing stays
        # committed, and the cover line's spend is taken back.
        assert await _figures(db_session, env) == (0, 0, 0, 0)
        assert await _expenditures(db_session, env["short_line"]) == []


@pytest.mark.integration
class TestCancel:
    async def test_cancel_after_approval_releases_the_grant_portion(
        self, db_session, env, money
    ):
        before = await _figures(db_session, env)
        cr = await _approved(db_session, env, money)
        await FinanceService(db_session).cancel_check_request(cr.id, env["org_id"])
        assert cr.status == CheckRequestStatus.CANCELLED
        assert await _figures(db_session, env) == before
        line = await _grant_line(db_session, env["short_line"])
        assert line.amount_remaining == D("400")
        assert (cr.grant_portion, cr.cover_portion) == (None, None)


@pytest.mark.integration
class TestRedaction:
    async def test_a_request_only_viewer_never_reads_the_split(
        self, db_session, env, money
    ):
        cr = await _approved(db_session, env, money)
        service = FinanceService(db_session)
        requester_pos = await _position(
            db_session, env["org_id"], "Requester", ["finance.request"]
        )
        requester = await _user(db_session, env["org_id"], "asker", [requester_pos])
        issued = await _issue(db_session, env, cr)
        seen = _with_payment_warnings(
            CheckRequestResponse, issued, requester
        ).model_dump(by_alias=True)
        assert (seen["grantPortion"], seen["coverPortion"]) == (None, None)
        voided = await service.void_check(cr.id, env["org_id"])
        seen = _as_viewer(CheckRequestResponse, voided, requester).model_dump(
            by_alias=True
        )
        assert (seen["grantPortion"], seen["coverPortion"]) == (None, None)
        full = _as_viewer(CheckRequestResponse, voided, env["treasurer"]).model_dump(
            by_alias=True
        )
        assert (full["grantPortion"], full["coverPortion"]) == (D("400"), D("600"))


@pytest.mark.integration
class TestApprovingTheCoverRechecksSubmit:
    async def test_an_overdue_advance_blocks_approving_an_advance_cover(
        self, db_session, env, money
    ):
        cr = await _covered_draft(db_session, env, money, is_advance=True)
        service = FinanceService(db_session)
        await service.submit_check_request(cr.id, env["org_id"], env["member"].id)
        # Meanwhile an older advance of the member's has gone overdue.
        old = CheckRequest(
            organization_id=env["org_id"],
            fiscal_year_id=env["year"],
            request_number=f"CK-OLD-{uuid.uuid4().hex[:6]}",
            requested_by=env["member"].id,
            payee_name="Member",
            amount=D("100"),
            is_advance=True,
            check_number="2001",
            status=CheckRequestStatus.ISSUED,
            check_date=datetime.now(timezone.utc) - timedelta(days=365),
        )
        db_session.add(old)
        await db_session.flush()
        approval = await _cover_approval(db_session, cr)
        with pytest.raises(OverdueAdvanceError, match=old.request_number):
            await service.approve_cover(approval.id, env["org_id"], money["owner"])
        assert (await _cover_approval(db_session, cr)).status == (
            CoverApprovalStatus.PENDING
        )
        assert cr.status == CheckRequestStatus.PENDING_APPROVAL

    async def test_a_stage_paid_since_submit_blocks_approving_the_cover(
        self, db_session, dept
    ):
        db = db_session
        filed = await payouts._approved(db, dept)
        resp = await payouts._pay(
            db, dept["treasurer"], filed["id"], 1, "check-request"
        )
        assert resp.status_code == 200, resp.text
        cr = await payouts._reread(db, CheckRequest, resp.json()["id"])
        # A grant line in the department, short, and a cover line with an
        # owner who is not the requester.
        _, (short_line,) = await _grant(
            db, dept["org_id"], awarded="1000", budgets=("100",)
        )
        owner_pos = await _position(db, dept["org_id"], "Training Chief", [])
        member_pos = await _position(db, dept["org_id"], "Crew", ["finance.request"])
        owner = await _user(
            db, dept["org_id"], "trainingchief", [owner_pos, member_pos]
        )
        cover = Budget(
            organization_id=dept["org_id"],
            fiscal_year_id=dept["fy_id"],
            category_id=(await db.get(BudgetCategory, dept["category_id"])).id,
            amount_budgeted=D("1000"),
            created_by=dept["treasurer"].id,
            owner_position_id=owner_pos,
        )
        db.add(cover)
        await db.flush()
        cr.grant_budget_item_id = short_line.id
        cr.cover_budget_id = cover.id
        cr.receipt_document_id = (await payouts._receipt(db, dept)).id
        await db.flush()
        service = FinanceService(db)
        await service.submit_check_request(cr.id, dept["org_id"])
        assert cr.status == CheckRequestStatus.PENDING_APPROVAL
        # The stage is paid another way before the owner decides.
        payout = await payouts._reread(
            db, ReimbursementRequestPayout, cr.reimbursement_payout_id
        )
        payout.paid_at = datetime.now(timezone.utc)
        await db.flush()
        approval = await _cover_approval(db, cr)
        with pytest.raises(ReimbursementLinkError, match="already paid"):
            await service.approve_cover(approval.id, dept["org_id"], owner)
        assert (await _cover_approval(db, cr)).status == CoverApprovalStatus.PENDING
