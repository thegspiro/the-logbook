"""A restricted fund's dollar figures reach only a viewer who may read them.

Owner decision of 2026-12-28: a member who may only raise requests sees no
fund balance and no shortfall amount, in three places: the fund picker on the
request forms, its overspend warning, and the shortfall notice on a payment's
detail page. They are still told when a charge is more than its fund has
left. The figures stay for holders of ``fundraising.view``, ``finance.view``,
``finance.approve`` or ``finance.manage``, the same set that reads a grant's
figures.

The form's warning asks the server a yes/no question; as with a grant line
(owner decision of 2026-12-21), a member without the figures gets ten such
checks per fund a day, and every check is audit-logged.

Uses the Engine fund of ``test_finance_restricted_funds``: 380.00 available,
and a 400.00 check request of the member's waiting for approval.
"""

import uuid
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.models.audit import AuditLog
from tests import test_finance_restricted_funds as restricted
from tests.test_finance_budget_owners import _client, _position, _user

D = Decimal

funds = restricted.funds


async def _checks(client, fund_id, times, amount="1.00"):
    return [
        (
            await client.post(
                f"/finance/funds/{fund_id}/shortfall-check",
                json={"amount": amount},
            )
        ).status_code
        for _ in range(times)
    ]


@pytest.mark.integration
class TestThePicker:
    async def test_a_requester_sees_the_funds_without_their_balances(
        self, db_session, funds
    ):
        async with _client(db_session, funds["member"]) as client:
            resp = await client.get("/finance/funds")

        assert resp.status_code == 200, resp.text
        assert [(f["name"], f["available"]) for f in resp.json()] == [
            ("Engine fund", None),
            ("Gear fund", None),
        ]

    async def test_a_viewer_of_the_figures_sees_the_balances(self, db_session, funds):
        async with _client(db_session, funds["treasurer"]) as client:
            resp = await client.get("/finance/funds")

        assert [(f["name"], f["available"]) for f in resp.json()] == [
            ("Engine fund", "380.00"),
            ("Gear fund", "0.00"),
        ]

    async def test_fundraising_view_alone_sees_them(self, db_session, funds):
        pos = await _position(
            db_session,
            funds["org_id"],
            "Fundraiser",
            ["finance.request", "fundraising.view"],
        )
        fundraiser = await _user(db_session, funds["org_id"], "fundraiser", [pos])
        async with _client(db_session, fundraiser) as client:
            resp = await client.get("/finance/funds")

        assert resp.json()[0]["available"] == "380.00"


@pytest.mark.integration
class TestTheDetail:
    async def test_the_requester_is_told_it_is_over_without_the_amount(
        self, db_session, funds
    ):
        async with _client(db_session, funds["member"]) as client:
            resp = await client.get(f"/finance/check-requests/{funds['waiting_cr']}")

        assert resp.status_code == 200, resp.text
        assert resp.json()["fundShortfall"] is None
        assert resp.json()["fundOverspent"] is True

    async def test_a_viewer_of_the_figures_gets_the_amount(self, db_session, funds):
        async with _client(db_session, funds["treasurer"]) as client:
            resp = await client.get(f"/finance/check-requests/{funds['waiting_cr']}")

        assert resp.json()["fundShortfall"] == "20.00"
        assert resp.json()["fundOverspent"] is True

    async def test_a_charge_that_fits_is_not_over(self, db_session, funds):
        fits = await restricted._pending_check(
            db_session, funds, "10.00", funds["engine"]
        )
        async with _client(db_session, funds["member"]) as client:
            resp = await client.get(f"/finance/check-requests/{fits}")

        assert resp.json()["fundOverspent"] is False
        assert resp.json()["fundShortfall"] is None

    async def test_an_approved_charge_is_no_longer_asked(self, db_session, funds):
        async with _client(db_session, funds["treasurer"]) as client:
            resp = await client.get(
                f"/finance/purchase-requests/{funds['approved_pr']}"
            )

        assert resp.json()["fundOverspent"] is False
        assert resp.json()["fundShortfall"] is None


@pytest.mark.integration
class TestTheFormCheck:
    async def test_says_over_without_figures(self, db_session, funds):
        async with _client(db_session, funds["member"]) as client:
            resp = await client.post(
                f"/finance/funds/{funds['engine']}/shortfall-check",
                json={"amount": "380.01"},
            )

        assert resp.status_code == 200, resp.text
        assert resp.json() == {"short": True}

    async def test_exactly_what_is_left_is_not_over(self, db_session, funds):
        async with _client(db_session, funds["member"]) as client:
            resp = await client.post(
                f"/finance/funds/{funds['engine']}/shortfall-check",
                json={"amount": "380.00"},
            )

        assert resp.json() == {"short": False}

    @pytest.mark.parametrize("which", ["general", "closed", "theirs"])
    async def test_only_an_active_restricted_fund_of_the_department(
        self, db_session, funds, which
    ):
        async with _client(db_session, funds["member"]) as client:
            resp = await client.post(
                f"/finance/funds/{funds[which]}/shortfall-check",
                json={"amount": "1.00"},
            )

        assert resp.status_code == 404

    async def test_an_unknown_fund_is_404(self, db_session, funds):
        async with _client(db_session, funds["member"]) as client:
            resp = await client.post(
                f"/finance/funds/{uuid.uuid4()}/shortfall-check",
                json={"amount": "1.00"},
            )

        assert resp.status_code == 404

    async def test_a_member_without_finance_request_is_refused(self, db_session, funds):
        pos = await _position(db_session, funds["org_id"], "Nobody", [])
        nobody = await _user(db_session, funds["org_id"], "nobody", [pos])
        async with _client(db_session, nobody) as client:
            resp = await client.post(
                f"/finance/funds/{funds['engine']}/shortfall-check",
                json={"amount": "1.00"},
            )

        assert resp.status_code == 403


@pytest.mark.integration
class TestTheFormCheckAllowance:
    async def test_the_eleventh_check_on_a_fund_is_refused(self, db_session, funds):
        async with _client(db_session, funds["member"]) as client:
            codes = await _checks(client, funds["engine"], 10)
            refused = await client.post(
                f"/finance/funds/{funds['engine']}/shortfall-check",
                json={"amount": "1.00"},
            )

        assert codes == [200] * 10
        assert refused.status_code == 429
        assert refused.json()["detail"] == (
            "Too many checks on this fund today. Save the request and Finance "
            "will review the amount."
        )

    async def test_another_spelling_of_the_funds_id_shares_its_allowance(
        self, db_session, funds
    ):
        async with _client(db_session, funds["member"]) as client:
            codes = await _checks(client, funds["engine"], 10)
            refused = await _checks(client, funds["engine"].upper(), 1)

        assert codes == [200] * 10
        assert refused == [429]

    async def test_another_fund_keeps_its_own_allowance(self, db_session, funds):
        async with _client(db_session, funds["member"]) as client:
            await _checks(client, funds["engine"], 11)
            other = await _checks(client, funds["gear"], 1)

        assert other == [200]

    async def test_a_viewer_of_the_figures_is_not_limited(self, db_session, funds):
        async with _client(db_session, funds["treasurer"]) as client:
            codes = await _checks(client, funds["engine"], 12)

        assert codes == [200] * 12

    async def test_each_check_is_audited_by_ids(self, db_session, funds):
        async with _client(db_session, funds["member"]) as client:
            await _checks(client, funds["engine"].upper(), 1, amount="381.00")
            await _checks(client, funds["engine"], 1, amount="20.00")
        rows = (
            (
                await db_session.execute(
                    select(AuditLog)
                    .where(
                        AuditLog.event_type == "finance.fund_shortfall_checked",
                        AuditLog.user_id == str(funds["member"].id),
                    )
                    .order_by(AuditLog.id)
                )
            )
            .scalars()
            .all()
        )

        assert [row.event_data for row in rows] == [
            {"fund_campaign_id": funds["engine"], "amount": "381.00", "short": True},
            {"fund_campaign_id": funds["engine"], "amount": "20.00", "short": False},
        ]
