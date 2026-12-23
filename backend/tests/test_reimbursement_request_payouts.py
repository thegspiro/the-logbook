"""Paying an approved reimbursement request, stage by stage.

Owner decisions of 2026-12-16 (thread "Add pre-approved reimbursement
requests to finance"): payout is one payment or several stages, to the
member or the school, each through the expense report and check path
Finance already has. The request's hold stays on its line until a stage is
paid, and paying it moves the stage's amount from held to spent, so the
line counts it once.
"""

import importlib.util
from decimal import Decimal
from pathlib import Path
from unittest.mock import MagicMock

import pytest
from sqlalchemy import select

from app.models.document import Document
from app.models.finance import (
    ApprovalEntityType,
    Budget,
    BudgetCategory,
    CheckRequest,
    ExpenseReport,
    FiscalYear,
    FiscalYearStatus,
)
from app.models.reimbursement_request import (
    CompletionState,
    ReimbursementRequest,
    ReimbursementRequestPayout,
    ReimbursementRequestStatus,
)
from app.services.documents_service import DocumentsService
from app.services.finance_service import FinanceService
from app.services.reimbursement_request_payouts import stage_amounts
from app.services.reimbursement_request_service import ReimbursementRequestService
from tests.test_finance_budget_owners import _org, _position, _user, _year
from tests.test_reimbursement_requests import RR, _client, _file, _get, _submit, _type

pytestmark = pytest.mark.integration

STAGES = [
    {"label": "Deposit", "share": "40", "after": "approval", "payee": "vendor"},
    {"label": "Balance", "share": "60", "after": "completion", "payee": "member"},
]


@pytest.fixture
async def dept(db_session):
    """A member, an officer who approves, two Treasurers (one raises a check,
    the other issues it), an active FY2026, a Training category and a
    $5,000 Training line."""
    org_id = await _org(db_session, "rr-payouts")
    member = await _position(db_session, org_id, "Member", ["finance.request"])
    officer = await _position(
        db_session,
        org_id,
        "Officer",
        ["finance.request", "finance.view", "finance.approve"],
    )
    treasurer = await _position(
        db_session, org_id, "Treasurer", ["finance.request", "finance.manage"]
    )
    lieutenant = await _position(
        db_session, org_id, "Lieutenant", ["finance.request", "finance.approve"]
    )
    people = {
        "alice": await _user(db_session, org_id, "alice", [member]),
        "chief": await _user(db_session, org_id, "chief", [officer]),
        "treasurer": await _user(db_session, org_id, "treasurer", [treasurer]),
        "deputy": await _user(db_session, org_id, "deputy", [treasurer]),
        "lieutenant": await _user(db_session, org_id, "lieutenant", [lieutenant]),
    }
    year = _year(org_id, "FY2026", FiscalYearStatus.ACTIVE, people["chief"].id, 2026)
    training = BudgetCategory(organization_id=org_id, name="Training")
    db_session.add_all([year, training])
    await db_session.flush()
    line = Budget(
        organization_id=org_id,
        fiscal_year_id=year.id,
        category_id=training.id,
        amount_budgeted=Decimal("5000.00"),
        created_by=people["treasurer"].id,
    )
    db_session.add(line)
    await db_session.flush()
    return {
        "org_id": org_id,
        "fy_id": year.id,
        "category_id": training.id,
        "line_id": line.id,
        **people,
    }


async def _reread(db, model, row_id):
    return (
        await db.execute(
            select(model)
            .where(model.id == row_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


async def _line(db, dept) -> Budget:
    return await _reread(db, Budget, dept["line_id"])


async def _approved(db, dept, *, stages=None, amount="1000.00", vendor="County EMS"):
    request_type = await _type(
        db, dept, payoutStages=STAGES if stages is None else stages
    )
    filed = await _file(db, dept, request_type["id"], amount=amount, vendor=vendor)
    submitted = await _submit(db, dept["alice"], filed["id"])
    assert submitted.status_code == 200, submitted.text
    async with _client(db, dept["chief"]) as client:
        resp = await client.post(
            f"/finance/approvals/manual/{RR.value}/{filed['id']}/approve", json={}
        )
    assert resp.status_code == 204, resp.text
    return filed


async def _verified(db, request_id):
    request = await _reread(db, ReimbursementRequest, request_id)
    request.completion_state = CompletionState.VERIFIED
    await db.flush()


async def _receipt(db, dept) -> Document:
    folder = await DocumentsService(db).ensure_finance_receipts_folder(dept["org_id"])
    document = Document(
        organization_id=dept["org_id"],
        folder_id=folder.id,
        name="Receipt",
        file_name="receipt.pdf",
    )
    db.add(document)
    await db.flush()
    return document


async def _pay(db, user, request_id, position, kind):
    async with _client(db, user) as client:
        return await client.post(
            f"/finance/reimbursement-requests/{request_id}/payouts/{position}/{kind}"
        )


async def _member_report_paid(db, dept, request_id, position):
    """The member raises the stage's report, attaches the receipt and submits
    it; the officer approves it and the Treasurer marks it paid."""
    resp = await _pay(db, dept["alice"], request_id, position, "expense-report")
    assert resp.status_code == 200, resp.text
    report_id = resp.json()["id"]
    finance = FinanceService(db)
    report = await finance.get_expense_report(report_id, dept["org_id"])
    receipt = await _receipt(db, dept)
    for item in report.line_items:
        item.receipt_document_id = receipt.id
    await db.flush()
    await finance.submit_expense_report(report_id, dept["org_id"], dept["alice"].id)
    await finance.manual_approve(
        ApprovalEntityType.EXPENSE_REPORT,
        report_id,
        dept["chief"].id,
        org_id=dept["org_id"],
    )
    await finance.mark_expense_paid(
        report_id, dept["org_id"], "cash", acted_by=dept["treasurer"].id
    )
    return report_id


async def _vendor_check(db, dept, request_id, position):
    """The Treasurer raises the stage's check, attaches the invoice and
    submits it, and the officer approves it."""
    resp = await _pay(db, dept["treasurer"], request_id, position, "check-request")
    assert resp.status_code == 200, resp.text
    check_id = resp.json()["id"]
    check = await _reread(db, CheckRequest, check_id)
    check.receipt_document_id = (await _receipt(db, dept)).id
    await db.flush()
    finance = FinanceService(db)
    await finance.submit_check_request(check_id, dept["org_id"])
    await finance.manual_approve(
        ApprovalEntityType.CHECK_REQUEST,
        check_id,
        dept["chief"].id,
        org_id=dept["org_id"],
    )
    return check_id


class TestStageAmounts:
    def test_the_stages_add_up_to_the_total(self):
        assert stage_amounts(
            Decimal("100.00"), [Decimal("33.33")] * 2 + [Decimal("33.34")]
        ) == [Decimal("33.33"), Decimal("33.33"), Decimal("33.34")]
        amounts = stage_amounts(Decimal("1000.01"), [Decimal("50"), Decimal("50")])
        assert sum(amounts) == Decimal("1000.01")


class TestThePlan:
    async def test_shares_must_add_up_to_100(self, db_session, dept):
        async with _client(db_session, dept["treasurer"]) as client:
            resp = await client.post(
                "/finance/reimbursement-types",
                json={
                    "name": "Half plan",
                    "payoutStages": [{"label": "Deposit", "share": "50"}],
                },
            )
        assert resp.status_code == 422, resp.text
        assert "add up to 100%" in resp.text

    async def test_approval_sets_out_the_stages(self, db_session, dept):
        filed = await _approved(db_session, dept)
        stages = (
            (
                await db_session.execute(
                    select(ReimbursementRequestPayout)
                    .where(ReimbursementRequestPayout.request_id == filed["id"])
                    .order_by(ReimbursementRequestPayout.position)
                )
            )
            .scalars()
            .all()
        )
        assert [(s.label, s.amount) for s in stages] == [
            ("Deposit", Decimal("400.00")),
            ("Balance", Decimal("600.00")),
        ]
        detail = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert [p["state"] for p in detail["payouts"]] == [
            "ready",
            "awaiting_completion",
        ]
        assert [p["canPayMember"] for p in detail["payouts"]] == [False, False]
        manager = (await _get(db_session, dept["treasurer"], filed["id"])).json()
        assert [p["canPayVendor"] for p in manager["payouts"]] == [True, False]

    async def test_no_plan_is_one_payment_after_completion(self, db_session, dept):
        filed = await _approved(db_session, dept, stages=[])
        detail = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert [(p["label"], p["after"], p["payee"]) for p in detail["payouts"]] == [
            ("Payment", "completion", "either")
        ]


class TestPayingTheVendor:
    async def test_issuing_the_check_moves_the_stage_from_held_to_spent(
        self, db_session, dept
    ):
        filed = await _approved(db_session, dept)
        line = await _line(db_session, dept)
        assert line.amount_encumbered == Decimal("1000.00")

        check_id = await _vendor_check(db_session, dept, filed["id"], 1)
        await FinanceService(db_session).issue_check(
            check_id, dept["org_id"], "1001", acted_by=dept["deputy"].id
        )

        line = await _line(db_session, dept)
        assert line.amount_encumbered == Decimal("600.00")
        assert line.amount_spent == Decimal("400.00")
        stage = (
            await db_session.execute(
                select(ReimbursementRequestPayout).where(
                    ReimbursementRequestPayout.request_id == filed["id"],
                    ReimbursementRequestPayout.position == 1,
                )
            )
        ).scalar_one()
        assert stage.paid_at is not None
        detail = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert detail["payouts"][0]["state"] == "paid"
        assert detail["canCancel"] is False
        officer = (await _get(db_session, dept["chief"], filed["id"])).json()
        assert officer["payouts"][0]["paymentNumber"].startswith("CK")

    async def test_the_member_is_not_shown_a_check_they_cannot_open(
        self, db_session, dept
    ):
        filed = await _approved(db_session, dept)
        await _vendor_check(db_session, dept, filed["id"], 1)

        stage = (await _get(db_session, dept["alice"], filed["id"])).json()["payouts"][
            0
        ]
        assert stage["state"] == "in_progress"
        assert stage["paymentKind"] is None
        assert stage["paymentId"] is None
        assert stage["paymentNumber"] is None
        assert stage["paymentStatus"] is None

    async def test_a_check_for_a_cancelled_request_is_refused_at_submit(
        self, db_session, dept
    ):
        filed = await _approved(db_session, dept)
        resp = await _pay(
            db_session, dept["treasurer"], filed["id"], 1, "check-request"
        )
        assert resp.status_code == 200, resp.text
        check_id = resp.json()["id"]
        check = await _reread(db_session, CheckRequest, check_id)
        check.receipt_document_id = (await _receipt(db_session, dept)).id
        await db_session.flush()
        async with _client(db_session, dept["alice"]) as client:
            cancelled = await client.post(
                f"/finance/reimbursement-requests/{filed['id']}/cancel"
            )
        assert cancelled.status_code == 200, cancelled.text

        with pytest.raises(ValueError, match="Only an approved"):
            await FinanceService(db_session).submit_check_request(
                check_id, dept["org_id"]
            )
        assert (await _reread(db_session, CheckRequest, check_id)).status.value == (
            "draft"
        )

    async def test_a_vendor_only_plan_needs_the_vendor_named_to_submit(
        self, db_session, dept
    ):
        request_type = await _type(
            db_session,
            dept,
            payoutStages=[
                {
                    "label": "Tuition",
                    "share": "100",
                    "after": "approval",
                    "payee": "vendor",
                }
            ],
        )
        filed = await _file(db_session, dept, request_type["id"], vendor=None)

        resp = await _submit(db_session, dept["alice"], filed["id"])

        assert resp.status_code == 400, resp.text
        assert "Name the vendor or school" in resp.json()["detail"]

    async def test_voiding_the_check_holds_the_stage_again(self, db_session, dept):
        filed = await _approved(db_session, dept)
        check_id = await _vendor_check(db_session, dept, filed["id"], 1)
        finance = FinanceService(db_session)
        await finance.issue_check(
            check_id, dept["org_id"], "1001", acted_by=dept["deputy"].id
        )
        await finance.void_check(check_id, dept["org_id"])

        line = await _line(db_session, dept)
        assert line.amount_encumbered == Decimal("1000.00")
        assert line.amount_spent == Decimal("0.00")
        detail = (await _get(db_session, dept["treasurer"], filed["id"])).json()
        assert detail["payouts"][0]["state"] == "ready"

    async def test_a_stage_cannot_be_paid_twice_at_once(self, db_session, dept):
        filed = await _approved(db_session, dept)
        first = await _pay(
            db_session, dept["treasurer"], filed["id"], 1, "check-request"
        )
        assert first.status_code == 200, first.text
        second = await _pay(
            db_session, dept["treasurer"], filed["id"], 1, "check-request"
        )
        assert second.status_code == 400, second.text
        assert "already paying" in second.json()["detail"]

    async def test_a_member_cannot_raise_the_vendor_check(self, db_session, dept):
        filed = await _approved(db_session, dept)
        resp = await _pay(db_session, dept["alice"], filed["id"], 1, "check-request")
        assert resp.status_code == 403, resp.text

    async def test_a_check_raised_for_more_than_the_stage_is_not_issued(
        self, db_session, dept
    ):
        filed = await _approved(db_session, dept)
        check_id = await _vendor_check(db_session, dept, filed["id"], 1)
        check = await _reread(db_session, CheckRequest, check_id)
        check.amount = Decimal("450.00")
        await db_session.flush()
        with pytest.raises(ValueError, match="more than 'Deposit' holds"):
            await FinanceService(db_session).issue_check(
                check_id, dept["org_id"], "1001", acted_by=dept["deputy"].id
            )


class TestPayingTheMember:
    async def test_a_completion_stage_waits_for_the_verified_claim(
        self, db_session, dept
    ):
        filed = await _approved(db_session, dept)
        resp = await _pay(db_session, dept["alice"], filed["id"], 2, "expense-report")
        assert resp.status_code == 400, resp.text
        assert "completion claim is verified" in resp.json()["detail"]

    async def test_paying_the_last_stage_closes_the_request(self, db_session, dept):
        filed = await _approved(db_session, dept)
        check_id = await _vendor_check(db_session, dept, filed["id"], 1)
        await FinanceService(db_session).issue_check(
            check_id, dept["org_id"], "1001", acted_by=dept["deputy"].id
        )
        await _verified(db_session, filed["id"])
        detail = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert detail["payouts"][1]["canPayMember"] is True

        await _member_report_paid(db_session, dept, filed["id"], 2)

        line = await _line(db_session, dept)
        assert line.amount_encumbered == Decimal("0.00")
        assert line.amount_spent == Decimal("1000.00")
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.status == ReimbursementRequestStatus.PAID

    async def test_only_the_member_raises_their_report(self, db_session, dept):
        filed = await _approved(db_session, dept, stages=[])
        await _verified(db_session, filed["id"])
        resp = await _pay(
            db_session, dept["treasurer"], filed["id"], 1, "expense-report"
        )
        assert resp.status_code == 400, resp.text
        assert "Only the member" in resp.json()["detail"]

    async def test_a_report_for_more_than_the_stage_is_refused(self, db_session, dept):
        filed = await _approved(db_session, dept, stages=[])
        await _verified(db_session, filed["id"])
        resp = await _pay(db_session, dept["alice"], filed["id"], 1, "expense-report")
        report_id = resp.json()["id"]
        finance = FinanceService(db_session)
        report = await finance.get_expense_report(report_id, dept["org_id"])
        receipt = await _receipt(db_session, dept)
        for item in report.line_items:
            item.receipt_document_id = receipt.id
            item.amount = Decimal("1500.00")
        report.total_amount = Decimal("1500.00")
        await db_session.flush()
        with pytest.raises(ValueError, match="more than 'Payment' holds"):
            await finance.submit_expense_report(
                report_id, dept["org_id"], dept["alice"].id
            )

    async def test_the_report_does_not_commit_the_line_twice(self, db_session, dept):
        filed = await _approved(db_session, dept, stages=[])
        await _verified(db_session, filed["id"])
        resp = await _pay(db_session, dept["alice"], filed["id"], 1, "expense-report")
        report_id = resp.json()["id"]
        finance = FinanceService(db_session)
        report = await finance.get_expense_report(report_id, dept["org_id"])
        receipt = await _receipt(db_session, dept)
        for item in report.line_items:
            item.receipt_document_id = receipt.id
        await db_session.flush()
        await finance.submit_expense_report(report_id, dept["org_id"], dept["alice"].id)
        await finance.manual_approve(
            ApprovalEntityType.EXPENSE_REPORT,
            report_id,
            dept["chief"].id,
            org_id=dept["org_id"],
        )
        line = await _line(db_session, dept)
        assert line.amount_encumbered == Decimal("1000.00")
        report = await _reread(db_session, ExpenseReport, report_id)
        assert report.budget_committed_at is None


class TestCancelling:
    async def test_a_request_being_paid_cannot_be_cancelled(self, db_session, dept):
        filed = await _approved(db_session, dept)
        await _vendor_check(db_session, dept, filed["id"], 1)
        async with _client(db_session, dept["alice"]) as client:
            resp = await client.post(
                f"/finance/reimbursement-requests/{filed['id']}/cancel"
            )
        assert resp.status_code == 400, resp.text
        assert "paid or being paid" in resp.json()["detail"]

    async def test_a_draft_report_does_not_stop_a_cancel(self, db_session, dept):
        filed = await _approved(db_session, dept, stages=[])
        await _verified(db_session, filed["id"])
        await _pay(db_session, dept["alice"], filed["id"], 1, "expense-report")
        async with _client(db_session, dept["alice"]) as client:
            resp = await client.post(
                f"/finance/reimbursement-requests/{filed['id']}/cancel"
            )
        assert resp.status_code == 200, resp.text
        line = await _line(db_session, dept)
        assert line.amount_encumbered == Decimal("0.00")


class TestLockingTheYear:
    """Owner decision 2026-12-22: an approved request with a hold or an unpaid
    stage blocks the year lock. Locked in, it could be neither paid nor
    cancelled, and its hold would stay on the final year."""

    async def _closing(self, db, dept):
        year = await _reread(db, FiscalYear, dept["fy_id"])
        year.status = FiscalYearStatus.CLOSED
        await db.flush()

    async def _lock(self, db, dept):
        return await FinanceService(db).lock_fiscal_year(
            dept["fy_id"],
            dept["org_id"],
            locked_by=dept["treasurer"].id,
            notes="Reconciled",
        )

    async def test_an_approved_request_blocks_the_lock_until_cancelled(
        self, db_session, dept
    ):
        filed = await _approved(db_session, dept)
        await self._closing(db_session, dept)

        with pytest.raises(ValueError, match=filed["requestNumber"]):
            await self._lock(db_session, dept)

        async with _client(db_session, dept["treasurer"]) as client:
            cancelled = await client.post(
                f"/finance/reimbursement-requests/{filed['id']}/cancel"
            )
        assert cancelled.status_code == 200, cancelled.text
        assert (await self._lock(db_session, dept)).is_locked is True

    async def test_a_partly_paid_request_lists_what_is_left_to_pay(
        self, db_session, dept
    ):
        filed = await _approved(db_session, dept)
        check_id = await _vendor_check(db_session, dept, filed["id"], 1)
        await FinanceService(db_session).issue_check(
            check_id, dept["org_id"], "1001", acted_by=dept["deputy"].id
        )
        await self._closing(db_session, dept)

        items = await FinanceService(db_session).list_open_items(
            dept["fy_id"], dept["org_id"]
        )

        assert [
            (i["kind"], i["number"], i["status"], i["amount"], i["blocks_lock"])
            for i in items
        ] == [
            (
                "reimbursement_request",
                filed["requestNumber"],
                "approved",
                Decimal("600.00"),
                True,
            )
        ]

    async def test_a_request_waiting_only_for_its_completion_does_not_block(
        self, db_session, dept
    ):
        """Every stage is paid and nothing is held, so the lock strands
        nothing: the claim can still be verified afterwards."""
        filed = await _approved(
            db_session,
            dept,
            stages=[
                {
                    "label": "Tuition",
                    "share": "100",
                    "after": "approval",
                    "payee": "vendor",
                }
            ],
        )
        check_id = await _vendor_check(db_session, dept, filed["id"], 1)
        await FinanceService(db_session).issue_check(
            check_id, dept["org_id"], "1001", acted_by=dept["deputy"].id
        )
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.status == ReimbursementRequestStatus.APPROVED
        await self._closing(db_session, dept)

        assert (await self._lock(db_session, dept)).is_locked is True

        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        request.completion_state = CompletionState.CLAIMED
        request.completion_claimed_by = dept["alice"].id
        request.completion_claim_number = 1
        await db_session.flush()
        await ReimbursementRequestService(db_session).verify_completion(
            filed["id"], dept["org_id"], dept["treasurer"].id, 1
        )
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.status == ReimbursementRequestStatus.PAID

    async def test_a_request_paid_in_full_does_not_block_the_lock(
        self, db_session, dept
    ):
        filed = await _approved(db_session, dept, stages=[])
        await _verified(db_session, filed["id"])
        await _member_report_paid(db_session, dept, filed["id"], 1)
        await self._closing(db_session, dept)

        assert (await self._lock(db_session, dept)).is_locked is True


class TestWhatThePageShows:
    async def test_the_hold_shown_is_what_is_left_after_a_stage_is_paid(
        self, db_session, dept
    ):
        filed = await _approved(db_session, dept)
        before = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert before["budgetHold"] == "held"
        assert Decimal(str(before["budgetAmountHeld"])) == Decimal("1000.00")

        check_id = await _vendor_check(db_session, dept, filed["id"], 1)
        await FinanceService(db_session).issue_check(
            check_id, dept["org_id"], "1001", acted_by=dept["deputy"].id
        )

        after = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert after["budgetHold"] == "held"
        assert Decimal(str(after["budgetAmountHeld"])) == Decimal("600.00")

    async def test_nothing_is_shown_held_once_every_stage_is_paid(
        self, db_session, dept
    ):
        filed = await _approved(
            db_session,
            dept,
            stages=[
                {
                    "label": "Tuition",
                    "share": "100",
                    "after": "approval",
                    "payee": "vendor",
                }
            ],
        )
        check_id = await _vendor_check(db_session, dept, filed["id"], 1)
        await FinanceService(db_session).issue_check(
            check_id, dept["org_id"], "1001", acted_by=dept["deputy"].id
        )

        detail = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert detail["status"] == "approved"
        assert detail["budgetHold"] is None
        assert detail["budgetAmountHeld"] is None

    async def test_an_approver_of_the_check_is_shown_its_number(self, db_session, dept):
        filed = await _approved(db_session, dept)
        resp = await _pay(
            db_session, dept["treasurer"], filed["id"], 1, "check-request"
        )
        assert resp.status_code == 200, resp.text
        check_id = resp.json()["id"]
        check = await _reread(db_session, CheckRequest, check_id)
        check.receipt_document_id = (await _receipt(db_session, dept)).id
        await db_session.flush()
        await FinanceService(db_session).submit_check_request(check_id, dept["org_id"])

        viewed = await _get(db_session, dept["lieutenant"], filed["id"])

        assert viewed.status_code == 200, viewed.text
        stage = viewed.json()["payouts"][0]
        assert stage["paymentId"] == check_id
        assert stage["paymentNumber"].startswith("CK")


class TestClosing:
    async def test_stages_paid_before_completion_leave_the_claim_open(
        self, db_session, dept
    ):
        filed = await _approved(
            db_session,
            dept,
            stages=[
                {
                    "label": "Tuition",
                    "share": "100",
                    "after": "approval",
                    "payee": "vendor",
                }
            ],
        )
        check_id = await _vendor_check(db_session, dept, filed["id"], 1)
        await FinanceService(db_session).issue_check(
            check_id, dept["org_id"], "1001", acted_by=dept["deputy"].id
        )
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.status == ReimbursementRequestStatus.APPROVED

        request.completion_state = CompletionState.CLAIMED
        request.completion_claimed_by = dept["alice"].id
        request.completion_claim_number = 1
        await db_session.flush()
        await ReimbursementRequestService(db_session).verify_completion(
            filed["id"], dept["org_id"], dept["treasurer"].id, 1
        )

        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.status == ReimbursementRequestStatus.PAID


class TestADraftYear:
    async def test_nothing_is_paid_before_the_year_starts(self, db_session, dept):
        year = _year(
            dept["org_id"], "FY2027", FiscalYearStatus.DRAFT, dept["chief"].id, 2027
        )
        db_session.add(year)
        await db_session.flush()
        request_type = await _type(
            db_session,
            dept,
            payoutStages=[
                {
                    "label": "Deposit",
                    "share": "100",
                    "after": "approval",
                    "payee": "vendor",
                }
            ],
        )
        filed = await _file(
            db_session,
            dept,
            request_type["id"],
            vendor="County EMS",
            fiscalYearId=year.id,
        )
        submitted = await _submit(db_session, dept["alice"], filed["id"])
        assert submitted.status_code == 200, submitted.text
        async with _client(db_session, dept["chief"]) as client:
            approved = await client.post(
                f"/finance/approvals/manual/{RR.value}/{filed['id']}/approve", json={}
            )
        assert approved.status_code == 204, approved.text
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.budget_id is None

        resp = await _pay(
            db_session, dept["treasurer"], filed["id"], 1, "check-request"
        )

        assert resp.status_code == 400, resp.text
        assert "has not started" in resp.json()["detail"]
        stage = (await _get(db_session, dept["treasurer"], filed["id"])).json()[
            "payouts"
        ][0]
        assert stage["state"] == "awaiting_budget"
        assert stage["canPayVendor"] is False


def _migration():
    path = (
        Path(__file__).parents[1]
        / "alembic/versions/20261219_0104_4482466aa0d2_reimbursement_request_payouts.py"
    )
    spec = importlib.util.spec_from_file_location("rr_payouts_migration", path)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class TestDowngrade:
    def test_it_refuses_once_a_stage_is_paid(self, monkeypatch):
        migration = _migration()
        bind = MagicMock()
        bind.scalar.return_value = 1
        monkeypatch.setattr(migration, "_has_table", lambda table: True)
        monkeypatch.setattr(migration.op, "get_bind", lambda: bind, raising=False)

        with pytest.raises(RuntimeError, match="Restore the database backup"):
            migration.downgrade()

    def test_it_goes_ahead_while_nothing_is_paid(self, monkeypatch):
        migration = _migration()
        bind = MagicMock()
        bind.scalar.return_value = 0
        monkeypatch.setattr(migration, "_has_table", lambda table: True)
        monkeypatch.setattr(migration.op, "get_bind", lambda: bind, raising=False)

        migration._refuse_paid_stages()


class TestTheLinesListing:
    async def test_a_partly_paid_request_lists_what_it_still_holds(
        self, db_session, dept
    ):
        filed = await _approved(db_session, dept)
        check_id = await _vendor_check(db_session, dept, filed["id"], 1)
        finance = FinanceService(db_session)
        await finance.issue_check(
            check_id, dept["org_id"], "1001", acted_by=dept["deputy"].id
        )
        listing = await finance.list_budget_transactions(
            dept["line_id"], dept["org_id"], 50, 0
        )
        held = [r for r in listing["items"] if r["kind"] == "reimbursement_request"]
        assert [Decimal(str(r["amount"])) for r in held] == [Decimal("600.00")]
