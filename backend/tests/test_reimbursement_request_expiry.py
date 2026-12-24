"""When an approved reimbursement request lapses.

Owner decisions of 2026-12-16 (thread "Add pre-approved reimbursement
requests to finance"): approval expires if the completion documents are not
filed within a set time after the course end date; a finance manager may
extend it with a reason, and the member is emailed 14 days before.
"""

import importlib.util
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from sqlalchemy import select

from app.models.finance import (
    ApprovalEntityType,
    CheckRequest,
    ExpenseReport,
    ExpenseReportStatus,
    FiscalYear,
)
from app.models.reimbursement_request import (
    ReimbursementRequest,
    ReimbursementRequestStatus,
)
from app.models.user import Organization
from app.services.finance_service import FinanceService
from app.services.reimbursement_request_expiry import run_for_org
from app.utils.org_timezone import org_today
from tests.test_reimbursement_request_completion import _proof
from tests.test_reimbursement_request_payouts import (
    _line,
    _receipt,
    _reread,
    _vendor_check,
)
from tests.test_reimbursement_request_payouts import dept as payouts_dept
from tests.test_reimbursement_requests import RR, _client, _file, _get, _submit, _type

pytestmark = pytest.mark.integration

# The payouts suite's department: a member, an approving officer, two
# Treasurers and a $5,000 Training line in an active year.
dept = payouts_dept

SEND = "app.services.reimbursement_expiry_notifications.send_notice"
VENDOR_DEPOSIT = [
    {"label": "Deposit", "share": "40", "after": "approval", "payee": "vendor"},
    {"label": "Balance", "share": "60", "after": "completion", "payee": "member"},
]


async def _today(db, dept) -> date:
    return org_today(await db.get(Organization, dept["org_id"]))


async def _approved(db, dept, *, ended_days_ago, window=90, stages=None):
    """A $1,000 request for a course that ended ``ended_days_ago`` days ago,
    of a type with a ``window``-day deadline, approved by the officer."""
    body = {"payoutStages": stages or []}
    if window is not None:
        body["completionWindowDays"] = window
    request_type = await _type(db, dept, **body)
    end = await _today(db, dept) - timedelta(days=ended_days_ago)
    filed = await _file(
        db,
        dept,
        request_type["id"],
        amount="1000.00",
        vendor="County EMS",
        startDate=(end - timedelta(days=60)).isoformat(),
        endDate=end.isoformat(),
    )
    submitted = await _submit(db, dept["alice"], filed["id"])
    assert submitted.status_code == 200, submitted.text
    async with _client(db, dept["chief"]) as client:
        resp = await client.post(
            f"/finance/approvals/manual/{RR.value}/{filed['id']}/approve", json={}
        )
    assert resp.status_code == 204, resp.text
    return filed


async def _run(db, dept) -> tuple[int, AsyncMock]:
    sent = AsyncMock(return_value=1)
    with patch(SEND, sent):
        changed = await run_for_org(db, await db.get(Organization, dept["org_id"]))
    return changed, sent


def _subjects(sent: AsyncMock) -> list[str]:
    return [call.kwargs["subject"] for call in sent.await_args_list]


async def _extend(db, user, request_id, due_on: date, reason="Clinicals ran late"):
    async with _client(db, user) as client:
        return await client.post(
            f"/finance/reimbursement-requests/{request_id}/completion/deadline",
            json={"dueOn": due_on.isoformat(), "reason": reason},
        )


async def _claim(db, user, request_id):
    async with _client(db, user) as client:
        return await client.post(
            f"/finance/reimbursement-requests/{request_id}/completion",
            json={"answers": []},
        )


class TestTheDeadline:
    async def test_approval_sets_it_from_the_course_end_date(self, db_session, dept):
        filed = await _approved(db_session, dept, ended_days_ago=10, window=90)
        end = date.fromisoformat(filed["endDate"])

        detail = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert detail["completionDueOn"] == (end + timedelta(days=90)).isoformat()

    async def test_a_type_with_no_window_never_lapses(self, db_session, dept):
        filed = await _approved(db_session, dept, ended_days_ago=400, window=None)

        assert (await _get(db_session, dept["alice"], filed["id"])).json()[
            "completionDueOn"
        ] is None
        changed, _sent = await _run(db_session, dept)
        assert changed == 0

    async def test_the_window_shows_on_the_type(self, db_session, dept):
        created = await _type(db_session, dept, completionWindowDays=45)
        assert created["completionWindowDays"] == 45

    async def test_a_window_out_of_range_is_refused(self, db_session, dept):
        async with _client(db_session, dept["treasurer"]) as client:
            resp = await client.post(
                "/finance/reimbursement-types",
                json={"name": "Forever", "completionWindowDays": 0},
            )
        assert resp.status_code == 422, resp.text


class TestLapsing:
    async def test_a_request_past_its_deadline_lapses_and_frees_its_hold(
        self, db_session, dept
    ):
        filed = await _approved(db_session, dept, ended_days_ago=100, window=90)
        assert (await _line(db_session, dept)).amount_encumbered == Decimal("1000.00")

        changed, sent = await _run(db_session, dept)

        assert changed == 1
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.status == ReimbursementRequestStatus.EXPIRED
        assert request.expired_at is not None
        assert request.budget_held_at is None
        assert (await _line(db_session, dept)).amount_encumbered == Decimal("0.00")
        assert _subjects(sent) == ["Reimbursement approval lapsed: EMT-Basic course"]
        assert [u.id for u in sent.await_args.args[1]] == [dept["alice"].id]

    async def test_a_second_run_changes_nothing(self, db_session, dept):
        await _approved(db_session, dept, ended_days_ago=100, window=90)
        await _run(db_session, dept)

        changed, sent = await _run(db_session, dept)

        assert changed == 0
        sent.assert_not_awaited()
        assert (await _line(db_session, dept)).amount_encumbered == Decimal("0.00")

    async def test_it_does_not_lapse_on_the_deadline_itself(self, db_session, dept):
        filed = await _approved(db_session, dept, ended_days_ago=90, window=90)

        await _run(db_session, dept)

        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.status == ReimbursementRequestStatus.APPROVED

    async def test_a_claim_sent_in_time_and_sent_back_does_not_lapse(
        self, db_session, dept
    ):
        filed = await _approved(db_session, dept, ended_days_ago=10, window=90)
        claimed = await _claim(db_session, dept["alice"], filed["id"])
        assert claimed.status_code == 200, claimed.text
        async with _client(db_session, dept["treasurer"]) as client:
            returned = await client.post(
                f"/finance/reimbursement-requests/{filed['id']}/completion/return",
                json={"claimNumber": 1, "reason": "Attach the certificate"},
            )
        assert returned.status_code == 200, returned.text
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        request.completion_due_on = (await _today(db_session, dept)) - timedelta(days=1)
        await db_session.flush()

        changed, _sent = await _run(db_session, dept)

        assert changed == 0
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.status == ReimbursementRequestStatus.APPROVED

    async def test_a_paid_deposit_stays_paid_and_only_the_rest_is_freed(
        self, db_session, dept
    ):
        filed = await _approved(
            db_session, dept, ended_days_ago=100, window=90, stages=VENDOR_DEPOSIT
        )
        check_id = await _vendor_check(db_session, dept, filed["id"], 1)
        await FinanceService(db_session).issue_check(
            check_id, dept["org_id"], "1001", acted_by=dept["deputy"].id
        )

        changed, _sent = await _run(db_session, dept)

        assert changed == 1
        line = await _line(db_session, dept)
        assert line.amount_encumbered == Decimal("0.00")
        assert line.amount_spent == Decimal("400.00")
        detail = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert detail["status"] == "expired"
        assert [p["state"] for p in detail["payouts"]] == ["paid", "closed"]

    async def test_a_payment_under_way_holds_it_open(self, db_session, dept):
        filed = await _approved(
            db_session, dept, ended_days_ago=100, window=90, stages=VENDOR_DEPOSIT
        )
        await _vendor_check(db_session, dept, filed["id"], 1)

        changed, _sent = await _run(db_session, dept)

        assert changed == 0
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.status == ReimbursementRequestStatus.APPROVED
        assert (await _line(db_session, dept)).amount_encumbered == Decimal("1000.00")

    async def test_a_draft_check_does_not_hold_it_open(self, db_session, dept):
        filed = await _approved(
            db_session, dept, ended_days_ago=100, window=90, stages=VENDOR_DEPOSIT
        )
        async with _client(db_session, dept["treasurer"]) as client:
            resp = await client.post(
                f"/finance/reimbursement-requests/{filed['id']}/payouts/1/check-request"
            )
        assert resp.status_code == 200, resp.text
        await _receipt(db_session, dept)

        changed, _sent = await _run(db_session, dept)

        assert changed == 1

    async def test_a_request_held_in_a_locked_year_is_left(self, db_session, dept):
        filed = await _approved(db_session, dept, ended_days_ago=100, window=90)
        year = await _reread(db_session, FiscalYear, dept["fy_id"])
        year.is_locked = True
        await db_session.flush()

        changed, _sent = await _run(db_session, dept)

        assert changed == 0
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.status == ReimbursementRequestStatus.APPROVED

    async def test_a_claim_after_the_deadline_is_refused(self, db_session, dept):
        filed = await _approved(db_session, dept, ended_days_ago=100, window=90)

        detail = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert detail["canClaim"] is False

        resp = await _claim(db_session, dept["alice"], filed["id"])

        assert resp.status_code == 400, resp.text
        assert "deadline" in resp.text


MEMBER_DEPOSIT = [
    {"label": "Deposit", "share": "40", "after": "approval", "payee": "member"},
    {"label": "Balance", "share": "60", "after": "completion", "payee": "member"},
]


async def _member_deposit_by_check(db, dept, request_id) -> tuple[str, str]:
    """The member claims the deposit on an expense report, the officer
    approves it, and the Treasurer pays it by an issued check."""
    async with _client(db, dept["alice"]) as client:
        resp = await client.post(
            f"/finance/reimbursement-requests/{request_id}/payouts/1/expense-report"
        )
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
    check = await finance.request_reimbursement_check(report_id, dept["org_id"])
    await finance.manual_approve(
        ApprovalEntityType.CHECK_REQUEST,
        check.id,
        dept["chief"].id,
        org_id=dept["org_id"],
    )
    await finance.issue_check(
        check.id, dept["org_id"], "2001", acted_by=dept["deputy"].id
    )
    return report_id, check.id


class TestAfterALapse:
    async def test_a_voided_check_closes_the_report_rather_than_reopening_it(
        self, db_session, dept
    ):
        filed = await _approved(
            db_session, dept, ended_days_ago=100, window=90, stages=MEMBER_DEPOSIT
        )
        report_id, check_id = await _member_deposit_by_check(
            db_session, dept, filed["id"]
        )
        await _run(db_session, dept)
        before = await _line(db_session, dept)
        assert before.amount_encumbered == Decimal("0.00")
        assert before.amount_spent == Decimal("400.00")

        await FinanceService(db_session).void_check(check_id, dept["org_id"])

        report = await _reread(db_session, ExpenseReport, report_id)
        assert report.status == ExpenseReportStatus.CANCELLED
        line = await _line(db_session, dept)
        assert line.amount_spent == Decimal("0.00")
        assert line.amount_encumbered == Decimal("0.00")
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.status == ReimbursementRequestStatus.EXPIRED

    async def test_what_it_paid_still_counts_toward_the_yearly_limit(
        self, db_session, dept
    ):
        gates = {"maxPerMemberPerYear": {"value": "1200.00", "mode": "block"}}
        request_type = await _type(
            db_session,
            dept,
            name="Capped school",
            completionWindowDays=90,
            payoutStages=VENDOR_DEPOSIT,
            gates=gates,
        )
        end = await _today(db_session, dept) - timedelta(days=100)
        first = await _file(
            db_session,
            dept,
            request_type["id"],
            amount="1000.00",
            vendor="County EMS",
            endDate=end.isoformat(),
        )
        assert (
            await _submit(db_session, dept["alice"], first["id"])
        ).status_code == 200
        async with _client(db_session, dept["chief"]) as client:
            approved = await client.post(
                f"/finance/approvals/manual/{RR.value}/{first['id']}/approve", json={}
            )
        assert approved.status_code == 204, approved.text
        check_id = await _vendor_check(db_session, dept, first["id"], 1)
        await FinanceService(db_session).issue_check(
            check_id, dept["org_id"], "1001", acted_by=dept["deputy"].id
        )
        await _run(db_session, dept)

        second = await _file(
            db_session, dept, request_type["id"], amount="900.00", vendor="County EMS"
        )
        resp = await _submit(db_session, dept["alice"], second["id"])

        # $400 paid before the lapse plus $900 is over the $1,200 limit.
        assert resp.status_code == 400, resp.text

    async def test_a_stage_paid_for_less_counts_what_was_paid(self, db_session, dept):
        gates = {"maxPerMemberPerYear": {"value": "1200.00", "mode": "block"}}
        request_type = await _type(
            db_session,
            dept,
            name="Capped school",
            completionWindowDays=90,
            payoutStages=VENDOR_DEPOSIT,
            gates=gates,
        )
        end = await _today(db_session, dept) - timedelta(days=100)
        first = await _file(
            db_session,
            dept,
            request_type["id"],
            amount="1000.00",
            vendor="County EMS",
            endDate=end.isoformat(),
        )
        assert (
            await _submit(db_session, dept["alice"], first["id"])
        ).status_code == 200
        async with _client(db_session, dept["chief"]) as client:
            approved = await client.post(
                f"/finance/approvals/manual/{RR.value}/{first['id']}/approve", json={}
            )
        assert approved.status_code == 204, approved.text
        async with _client(db_session, dept["treasurer"]) as client:
            raised = await client.post(
                f"/finance/reimbursement-requests/{first['id']}/payouts/1/check-request"
            )
        assert raised.status_code == 200, raised.text
        check = await _reread(db_session, CheckRequest, raised.json()["id"])
        # The school invoiced $250 of the $400 deposit.
        check.amount = Decimal("250.00")
        check.receipt_document_id = (await _receipt(db_session, dept)).id
        await db_session.flush()
        finance = FinanceService(db_session)
        await finance.submit_check_request(check.id, dept["org_id"])
        await finance.manual_approve(
            ApprovalEntityType.CHECK_REQUEST,
            check.id,
            dept["chief"].id,
            org_id=dept["org_id"],
        )
        await finance.issue_check(
            check.id, dept["org_id"], "1001", acted_by=dept["deputy"].id
        )
        await _run(db_session, dept)

        second = await _file(
            db_session, dept, request_type["id"], amount="900.00", vendor="County EMS"
        )
        resp = await _submit(db_session, dept["alice"], second["id"])

        # $250 paid plus $900 is within the $1,200 limit.
        assert resp.status_code == 200, resp.text


class TestTheReminder:
    async def test_it_goes_once_within_14_days_of_the_deadline(self, db_session, dept):
        filed = await _approved(db_session, dept, ended_days_ago=80, window=90)

        changed, sent = await _run(db_session, dept)
        assert changed == 1
        assert _subjects(sent) == ["Completion claim due soon: EMT-Basic course"]
        assert [u.id for u in sent.await_args.args[1]] == [dept["alice"].id]

        changed, sent = await _run(db_session, dept)
        assert changed == 0
        sent.assert_not_awaited()
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.completion_reminder_sent_for == request.completion_due_on

    async def test_it_waits_until_14_days_before(self, db_session, dept):
        await _approved(db_session, dept, ended_days_ago=75, window=90)

        changed, sent = await _run(db_session, dept)

        assert changed == 0
        sent.assert_not_awaited()

    async def test_an_extension_arms_a_new_reminder(self, db_session, dept):
        filed = await _approved(db_session, dept, ended_days_ago=80, window=90)
        await _run(db_session, dept)
        request = await _reread(db_session, ReimbursementRequest, filed["id"])

        resp = await _extend(
            db_session,
            dept["treasurer"],
            filed["id"],
            request.completion_due_on + timedelta(days=3),
        )
        assert resp.status_code == 200, resp.text
        changed, sent = await _run(db_session, dept)

        assert changed == 1
        assert _subjects(sent) == ["Completion claim due soon: EMT-Basic course"]


class TestExtending:
    async def test_a_finance_manager_extends_it_with_a_reason(self, db_session, dept):
        filed = await _approved(db_session, dept, ended_days_ago=10, window=90)
        later = date.fromisoformat(filed["endDate"]) + timedelta(days=120)

        resp = await _extend(db_session, dept["treasurer"], filed["id"], later)

        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["completionDueOn"] == later.isoformat()
        assert body["completionDueExtensionReason"] == "Clinicals ran late"
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.completion_due_extended_by == dept["treasurer"].id

    async def test_a_lapsing_request_can_be_saved_before_the_run(
        self, db_session, dept
    ):
        filed = await _approved(db_session, dept, ended_days_ago=100, window=90)
        today = await _today(db_session, dept)

        resp = await _extend(
            db_session, dept["treasurer"], filed["id"], today + timedelta(days=30)
        )
        assert resp.status_code == 200, resp.text
        changed, sent = await _run(db_session, dept)

        assert changed == 0
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.status == ReimbursementRequestStatus.APPROVED

    async def test_the_member_cannot_extend_it(self, db_session, dept):
        filed = await _approved(db_session, dept, ended_days_ago=10, window=90)
        today = await _today(db_session, dept)

        resp = await _extend(
            db_session, dept["alice"], filed["id"], today + timedelta(days=200)
        )

        assert resp.status_code == 403, resp.text

    async def test_a_manager_cannot_extend_their_own(self, db_session, dept):
        request_type = await _type(db_session, dept, completionWindowDays=90)
        end = await _today(db_session, dept) - timedelta(days=10)
        filed = await _file(
            db_session,
            dept,
            request_type["id"],
            user=dept["treasurer"],
            endDate=end.isoformat(),
        )
        assert (await _submit(db_session, dept["treasurer"], filed["id"])).status_code
        async with _client(db_session, dept["chief"]) as client:
            approved = await client.post(
                f"/finance/approvals/manual/{RR.value}/{filed['id']}/approve", json={}
            )
        assert approved.status_code == 204, approved.text

        resp = await _extend(
            db_session, dept["treasurer"], filed["id"], end + timedelta(days=200)
        )

        assert resp.status_code == 400, resp.text
        assert "your own request" in resp.text
        other = await _get(db_session, dept["deputy"], filed["id"])
        assert other.json()["canExtendDeadline"] is True

    async def test_an_earlier_date_is_refused(self, db_session, dept):
        filed = await _approved(db_session, dept, ended_days_ago=10, window=90)
        request = await _reread(db_session, ReimbursementRequest, filed["id"])

        resp = await _extend(
            db_session,
            dept["treasurer"],
            filed["id"],
            request.completion_due_on - timedelta(days=1),
        )

        assert resp.status_code == 400, resp.text
        assert "later than the current one" in resp.text

    async def test_a_lapsed_request_cannot_be_extended(self, db_session, dept):
        filed = await _approved(db_session, dept, ended_days_ago=100, window=90)
        await _run(db_session, dept)
        today = await _today(db_session, dept)

        resp = await _extend(
            db_session, dept["treasurer"], filed["id"], today + timedelta(days=30)
        )

        assert resp.status_code == 400, resp.text

    async def test_the_page_offers_it_to_a_manager_only(self, db_session, dept):
        filed = await _approved(db_session, dept, ended_days_ago=10, window=90)

        member = (await _get(db_session, dept["alice"], filed["id"])).json()
        manager = (await _get(db_session, dept["treasurer"], filed["id"])).json()

        assert member["canExtendDeadline"] is False
        assert manager["canExtendDeadline"] is True


def _migration():
    path = next(
        Path(__file__).resolve().parents[1].glob("alembic/versions/*_6c1e0b7d2f94_*.py")
    )
    spec = importlib.util.spec_from_file_location("expiry_migration", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class TestDowngrade:
    def test_it_refuses_once_a_request_has_lapsed(self, monkeypatch):
        migration = _migration()
        bind = MagicMock()
        bind.scalar.return_value = 2
        monkeypatch.setattr(migration.op, "get_bind", lambda: bind, raising=False)

        with pytest.raises(RuntimeError, match="Restore the database backup"):
            migration._refuse_expired()

    def test_it_goes_ahead_while_none_has(self, monkeypatch):
        migration = _migration()
        bind = MagicMock()
        bind.scalar.return_value = 0
        monkeypatch.setattr(migration.op, "get_bind", lambda: bind, raising=False)

        migration._refuse_expired()


async def test_a_lapsed_request_is_not_counted_as_open(db_session, dept):
    filed = await _approved(db_session, dept, ended_days_ago=100, window=90)
    await _run(db_session, dept)

    detail = (await _get(db_session, dept["alice"], filed["id"])).json()

    assert detail["canCancel"] is False
    assert detail["canClaim"] is False
    assert detail["expiredAt"] is not None
    listed = (
        await db_session.execute(
            select(ReimbursementRequest.status).where(
                ReimbursementRequest.id == filed["id"]
            )
        )
    ).scalar_one()
    assert listed == ReimbursementRequestStatus.EXPIRED


class TestPastTheDeadlineBeforeItLapses:
    """Between the deadline and the morning pass that lapses the request (or
    for as long as a payment under way holds it open) the claim is gone. The
    member's page says why, and proof for that claim is not added or taken
    away any more."""

    async def test_the_page_is_told_the_deadline_passed(self, db_session, dept):
        filed = await _approved(db_session, dept, ended_days_ago=91, window=90)
        seen = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert seen["status"] == "approved"
        assert seen["canClaim"] is False
        assert seen["completionPastDue"] is True
        assert seen["canAttach"] is False

    async def test_on_the_deadline_itself_the_claim_is_still_open(
        self, db_session, dept
    ):
        filed = await _approved(db_session, dept, ended_days_ago=90, window=90)
        seen = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert seen["canClaim"] is True
        assert seen["completionPastDue"] is False
        assert seen["canAttach"] is True

    async def test_proof_is_no_longer_removed(self, db_session, dept):
        filed = await _approved(db_session, dept, ended_days_ago=91, window=90)
        proof = await _proof(db_session, dept, filed["id"], "NREMT certified")
        seen = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert [f["canRemove"] for f in seen["attachments"]] == [False]
        async with _client(db_session, dept["alice"]) as client:
            resp = await client.delete(
                f"/finance/reimbursement-requests/{filed['id']}/documents/{proof.id}"
            )
        assert resp.status_code == 400, resp.text

    async def test_a_claim_sent_and_sent_back_is_not_past_due(self, db_session, dept):
        filed = await _approved(db_session, dept, ended_days_ago=90, window=90)
        with patch(SEND, AsyncMock(return_value=1)):
            claimed = await _claim(db_session, dept["alice"], filed["id"])
        assert claimed.status_code == 200, claimed.text
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        request.completion_state = None
        request.completion_return_reason = "Wrong certificate"
        request.completion_due_on = request.completion_due_on - timedelta(days=1)
        await db_session.flush()
        seen = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert seen["completionPastDue"] is False
