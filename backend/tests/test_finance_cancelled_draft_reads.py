"""A draft cancelled before it was submitted stays private to its owner.

An approver reads a request without the org-wide grant only once it was
submitted (``reviews_entity``). The routes asked whether it was still a
draft, so a draft that was cancelled read as submitted, and any
``finance.approve`` holder who knew its id could open it. They now ask
whether it was ever submitted (``submitted_at``). A request cancelled after
it was submitted stays readable to its approvers, as before.
"""

from datetime import datetime, timezone

import pytest

from app.models.finance import FiscalYearStatus
from app.services.finance_service import FinanceService
from tests.test_finance_budget_owners import _client, _org, _position, _user, _year

pytestmark = [pytest.mark.integration]

PURCHASE = "/finance/purchase-requests"
CHECK = "/finance/check-requests"


@pytest.fixture
async def dept(db_session):
    org_id = await _org(db_session, "private")
    member = await _position(db_session, org_id, "Member", ["finance.request"])
    approver = await _position(
        db_session, org_id, "Captain", ["finance.request", "finance.approve"]
    )
    treasurer = await _position(
        db_session, org_id, "Treasurer", ["finance.request", "finance.manage"]
    )
    people = {
        "alice": await _user(db_session, org_id, "alice", [member]),
        "captain": await _user(db_session, org_id, "captain", [approver]),
        "treasurer": await _user(db_session, org_id, "treasurer", [treasurer]),
    }
    year = _year(
        org_id, "FY2026", FiscalYearStatus.ACTIVE, people["treasurer"].id, 2026
    )
    db_session.add(year)
    await db_session.flush()
    return {"org_id": org_id, "fy_id": year.id, **people}


BODIES = {
    PURCHASE: lambda fy_id: {
        "title": "Gloves",
        "estimatedAmount": "50.00",
        "fiscalYearId": fy_id,
    },
    CHECK: lambda fy_id: {
        "payeeName": "Hose Co",
        "amount": "75.00",
        "fiscalYearId": fy_id,
    },
}


async def _call(db, user, method, path):
    async with _client(db, user) as client:
        return await client.request(method, path)


async def _draft(db, dept, base) -> str:
    async with _client(db, dept["alice"]) as alice:
        resp = await alice.post(base, json=BODIES[base](dept["fy_id"]))
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


@pytest.mark.parametrize("base", [PURCHASE, CHECK])
class TestPurchaseAndCheckRequests:
    async def test_a_cancelled_draft_is_not_found_by_an_approver(
        self, db_session, dept, base
    ):
        request_id = await _draft(db_session, dept, base)
        cancel = await _call(
            db_session, dept["alice"], "POST", f"{base}/{request_id}/cancel"
        )
        assert cancel.status_code == 200, cancel.text

        read = await _call(db_session, dept["captain"], "GET", f"{base}/{request_id}")

        assert read.status_code == 404, read.text
        owner = await _call(db_session, dept["alice"], "GET", f"{base}/{request_id}")
        assert owner.status_code == 200, owner.text

    async def test_one_cancelled_after_submitting_stays_readable(
        self, db_session, dept, base
    ):
        """No chain applies, so any finance.approve holder decides it by hand,
        and reads it, after it is cancelled as before."""
        request_id = await _draft(db_session, dept, base)
        submit = await _call(
            db_session, dept["alice"], "POST", f"{base}/{request_id}/submit"
        )
        assert submit.status_code == 200, submit.text
        assert submit.json()["status"] == "pending_approval"
        cancel = await _call(
            db_session, dept["treasurer"], "POST", f"{base}/{request_id}/cancel"
        )
        assert cancel.status_code == 200, cancel.text

        read = await _call(db_session, dept["captain"], "GET", f"{base}/{request_id}")

        assert read.status_code == 200, read.text
        assert read.json()["status"] == "cancelled"

    async def test_submitting_records_when(self, db_session, dept, base):
        request_id = await _draft(db_session, dept, base)
        service = FinanceService(db_session)
        fetch = (
            service.get_purchase_request
            if base == PURCHASE
            else service.get_check_request
        )
        before = await fetch(request_id, dept["org_id"])
        assert before is not None
        assert before.submitted_at is None

        start = datetime.now(timezone.utc)
        await _call(db_session, dept["alice"], "POST", f"{base}/{request_id}/submit")
        after = await fetch(request_id, dept["org_id"])

        assert after is not None
        assert after.submitted_at is not None
        assert after.submitted_at.replace(tzinfo=timezone.utc) >= start.replace(
            microsecond=0
        )


class TestExpenseReports:
    async def test_a_cancelled_draft_is_not_found_by_an_approver(
        self, db_session, dept
    ):
        report = await FinanceService(db_session).create_expense_report(
            dept["org_id"],
            dept["alice"].id,
            fiscal_year_id=dept["fy_id"],
            title="Conference",
            line_items=[
                {
                    "description": "Hotel",
                    "amount": 50,
                    "date_incurred": datetime(2026, 3, 1, tzinfo=timezone.utc),
                }
            ],
        )
        path = f"/finance/expense-reports/{report.id}"
        cancel = await _call(db_session, dept["alice"], "POST", f"{path}/cancel")
        assert cancel.status_code == 200, cancel.text

        read = await _call(db_session, dept["captain"], "GET", path)

        assert read.status_code == 404, read.text
