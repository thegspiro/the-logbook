"""A viewer who may only raise requests reads a grant overrun without figures."""

from decimal import Decimal

import pytest

from app.utils.grant_spending import FIGURE_FREE_WARNING, warnings_for_viewer
from tests.test_finance_budget_owners import _client
from tests.test_grant_finance_charges import (
    _pending_check,
    _pending_pr,
    _pending_report,
)
from tests.test_grant_finance_charges import charging as grant_charging

pytestmark = pytest.mark.integration

charging = grant_charging

FIGURE_FREE = ["This request is more than its grant line has left."]


def _no_dollar_figures(body: str) -> None:
    assert "$" not in body


class TestWarningsForViewer:
    async def test_requester_gets_the_figure_free_line(self, charging):
        full = ["Budget line “Line 0” would be $50.00 over its $600.00 budget."]
        assert warnings_for_viewer(charging["member"], full) == [FIGURE_FREE_WARNING]
        assert warnings_for_viewer(charging["member"], []) == []

    async def test_a_holder_of_any_of_the_four_sees_the_figures(self, charging):
        full = ["Budget line “Line 0” would be $50.00 over its $600.00 budget."]
        assert warnings_for_viewer(charging["treasurer"], full) == full


class TestDetailResponses:
    async def test_purchase_request_detail(self, db_session, charging):
        pr = await _pending_pr(
            db_session, charging, "650.00", grant_budget_item_id=charging["line"]
        )
        async with _client(db_session, charging["member"]) as client:
            response = await client.get(f"/finance/purchase-requests/{pr.id}")
        assert response.status_code == 200, response.text
        assert response.json()["grantWarnings"] == FIGURE_FREE
        _no_dollar_figures(str(response.json()["grantWarnings"]))

    async def test_check_request_detail(self, db_session, charging):
        cr = await _pending_check(
            db_session, charging, "650.00", grant_budget_item_id=charging["line"]
        )
        async with _client(db_session, charging["member"]) as client:
            response = await client.get(f"/finance/check-requests/{cr.id}")
        assert response.status_code == 200, response.text
        assert response.json()["grantWarnings"] == FIGURE_FREE

    async def test_expense_report_detail(self, db_session, charging):
        report = await _pending_report(
            db_session, charging, [(charging["line"], "650")]
        )
        async with _client(db_session, charging["member"]) as client:
            response = await client.get(f"/finance/expense-reports/{report.id}")
        assert response.status_code == 200, response.text
        assert response.json()["grantWarnings"] == FIGURE_FREE

    async def test_finance_viewer_keeps_the_dollar_warning(self, db_session, charging):
        pr = await _pending_pr(
            db_session, charging, "650.00", grant_budget_item_id=charging["line"]
        )
        async with _client(db_session, charging["treasurer"]) as client:
            response = await client.get(f"/finance/purchase-requests/{pr.id}")
        assert response.json()["grantWarnings"] == [
            "Budget line “Line 0” would be $50.00 over its $600.00 budget."
        ]


class TestPortionsAreHidden:
    async def _store(self, db_session, charging):
        pr = await _pending_pr(
            db_session, charging, "650.00", grant_budget_item_id=charging["line"]
        )
        pr.grant_portion = Decimal("600.00")
        pr.cover_portion = Decimal("50.00")
        cr = await _pending_check(
            db_session, charging, "650.00", grant_budget_item_id=charging["line"]
        )
        cr.grant_portion = Decimal("600.00")
        cr.cover_portion = Decimal("50.00")
        await db_session.flush()
        return pr, cr

    async def test_requester_reads_none(self, db_session, charging):
        pr, cr = await self._store(db_session, charging)
        async with _client(db_session, charging["member"]) as client:
            for path in (
                f"/finance/purchase-requests/{pr.id}",
                f"/finance/check-requests/{cr.id}",
            ):
                body = (await client.get(path)).json()
                assert body["grantPortion"] is None, path
                assert body["coverPortion"] is None, path
            listed = (await client.get("/finance/purchase-requests")).json()
            assert [p["grantPortion"] for p in listed] == [None]
            listed = (await client.get("/finance/check-requests")).json()
            assert [p["coverPortion"] for p in listed] == [None]

    async def test_finance_viewer_reads_the_figures(self, db_session, charging):
        pr, cr = await self._store(db_session, charging)
        async with _client(db_session, charging["treasurer"]) as client:
            body = (await client.get(f"/finance/purchase-requests/{pr.id}")).json()
            assert Decimal(str(body["grantPortion"])) == Decimal("600.00")
            assert Decimal(str(body["coverPortion"])) == Decimal("50.00")
            body = (await client.get(f"/finance/check-requests/{cr.id}")).json()
            assert Decimal(str(body["coverPortion"])) == Decimal("50.00")

    async def test_redaction_does_not_write_through_to_the_row(
        self, db_session, charging
    ):
        pr, _ = await self._store(db_session, charging)
        async with _client(db_session, charging["member"]) as client:
            await client.get(f"/finance/purchase-requests/{pr.id}")
        await db_session.flush()
        await db_session.refresh(pr)
        assert pr.grant_portion == Decimal("600.00")
