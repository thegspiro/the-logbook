"""
Tests for the fundraising service (app/services/fundraising_service.py).

Focus on the money math: the fundraising report aggregation (totals,
average gift, by-method and monthly breakdowns, unique donors), the
campaign-total and donor-stats recomputation helpers, and the conditional
aggregate updates when a donation is recorded (only COMPLETED donations
roll up). DB mocked; no MySQL.
"""

from datetime import date, datetime, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from zoneinfo import ZoneInfo

import pytest

from app.core.utils import MAX_ERROR_DETAIL_LENGTH
from app.models.grant import Donation, PaymentStatus
from app.services.fundraising_service import (
    PUBLIC_WEBSITE_FIELDS,
    FundraisingService,
)


@pytest.fixture(autouse=True)
def _utc_department(monkeypatch):
    """The service reads the department's zone; answer UTC so the dates the
    fixtures here are built from keep meaning what they say."""
    for module in ("app.services.fundraising_service",):
        for helper in ("resolve_scheduling_timezone", "resolve_reporting_timezone"):
            monkeypatch.setattr(
                f"{module}.{helper}",
                AsyncMock(return_value=ZoneInfo("UTC")),
            )


def _one(obj):
    return MagicMock(scalar_one_or_none=MagicMock(return_value=obj))


def _scalar(value):
    return MagicMock(scalar=MagicMock(return_value=value))


def _scalars(items):
    r = MagicMock()
    r.scalars.return_value.all.return_value = items
    return r


def _rows(rows):
    return MagicMock(all=MagicMock(return_value=rows))


def _row(values):
    return MagicMock(one=MagicMock(return_value=values))


def _db(side_effect):
    db = MagicMock()
    db.execute = AsyncMock(side_effect=side_effect)
    db.add = MagicMock()
    db.flush = AsyncMock()
    # The creates reload the row after flushing, because these models carry
    # server-side column defaults that are unloaded until they do. Awaitable
    # here or the service's `await db.refresh(...)` fails on a plain MagicMock.
    db.refresh = AsyncMock()
    return db


def _donation(amount, donor_id="d1", method="cash", day="2026-01-15"):
    return SimpleNamespace(
        amount=amount,
        donor_id=donor_id,
        payment_method=method,
        # A DATETIME column, read back naive (UTC) from MySQL.
        donation_date=datetime.strptime(day, "%Y-%m-%d"),
    )


class TestFundraisingReport:
    async def test_empty_report_is_zeroed(self):
        db = _db([_scalars([])])
        out = await FundraisingService(db).get_fundraising_report("org-1")
        assert out["total_donations"] == 0
        assert out["donation_count"] == 0
        assert out["average_gift"] == 0
        assert out["unique_donors"] == 0
        assert out["monthly_totals"] == []

    async def test_aggregates_totals_and_average(self):
        donations = [
            _donation(100, "d1", "cash", "2026-01-10"),
            _donation(300, "d2", "card", "2026-01-20"),
            _donation(200, "d1", "cash", "2026-02-05"),
        ]
        db = _db([_scalars(donations)])
        out = await FundraisingService(db).get_fundraising_report("org-1")
        assert out["total_donations"] == 600.0
        assert out["donation_count"] == 3
        assert out["unique_donors"] == 2
        assert out["average_gift"] == 200.0

    async def test_breakdowns_by_method_and_month(self):
        donations = [
            _donation(100, "d1", "cash", "2026-01-10"),
            _donation(300, "d2", "card", "2026-01-20"),
            _donation(200, "d1", "cash", "2026-02-05"),
        ]
        db = _db([_scalars(donations)])
        out = await FundraisingService(db).get_fundraising_report("org-1")
        assert out["donations_by_method"] == {"cash": 300.0, "card": 300.0}
        # Monthly totals are sorted ascending by month key.
        assert out["monthly_totals"] == [
            {"month": "2026-01", "total": 400.0},
            {"month": "2026-02", "total": 200.0},
        ]


class TestUpdateCampaignTotal:
    async def test_sets_current_amount_from_sum(self):
        campaign = SimpleNamespace(id="c1", current_amount=0)
        # Campaign row lock happens first, then the (also locking) SUM reads:
        # donations, then the linked events' net.
        db = _db([_one(campaign), _rows([("c1", 750)]), _rows([("c1", 250)])])
        await FundraisingService(db)._update_campaign_total("c1", "org-1")
        assert campaign.current_amount == 1000

    async def test_missing_campaign_is_noop(self):
        db = _db([_one(None)])
        # Should not raise, and must not attempt the SUM query.
        await FundraisingService(db)._update_campaign_total("c1", "org-1")
        db.execute.assert_awaited_once()


class TestUpdateDonorStats:
    async def test_sets_rollup_fields(self):
        donor = SimpleNamespace(
            id="d1",
            total_donated=0,
            donation_count=0,
            first_donation_date=None,
            last_donation_date=None,
        )
        row = (500, 3, datetime(2026, 1, 1), datetime(2026, 6, 1))
        # Donor row lock happens first, then the (also locking) aggregate read.
        db = _db([_one(donor), _row(row)])
        await FundraisingService(db)._update_donor_stats("d1", "org-1")
        assert donor.total_donated == 500
        assert donor.donation_count == 3
        assert donor.first_donation_date == date(2026, 1, 1)
        assert donor.last_donation_date == date(2026, 6, 1)

    async def test_handles_no_donations(self):
        donor = SimpleNamespace(
            id="d1",
            total_donated=0,
            donation_count=0,
            first_donation_date=None,
            last_donation_date=None,
        )
        db = _db([_one(donor), _row((0, 0, None, None))])
        await FundraisingService(db)._update_donor_stats("d1", "org-1")
        assert donor.first_donation_date is None
        assert donor.last_donation_date is None

    async def test_missing_donor_is_noop(self):
        db = _db([_one(None)])
        # Should not raise, and must not attempt the aggregate query.
        await FundraisingService(db)._update_donor_stats("d1", "org-1")
        db.execute.assert_awaited_once()


class TestCreateDonation:
    async def test_completed_donation_rolls_up_aggregates(self):
        # Two _entity_in_org checks (campaign, donor) resolve in-org, then
        # the pre-insert campaign/donor locks (results discarded).
        db = _db([_one("c1"), _one("d1"), MagicMock(), MagicMock()])
        svc = FundraisingService(db)
        svc._update_campaign_total = AsyncMock()
        svc._update_donor_stats = AsyncMock()
        await svc.create_donation(
            "org-1",
            {
                "campaign_id": "c1",
                "donor_id": "d1",
                "amount": 100,
                "payment_status": PaymentStatus.COMPLETED,
            },
            "user-1",
        )
        svc._update_campaign_total.assert_awaited_once_with("c1", "org-1")
        svc._update_donor_stats.assert_awaited_once_with("d1", "org-1")

    async def test_pending_donation_does_not_roll_up(self):
        # Two _entity_in_org checks (campaign, donor) resolve in-org.
        db = _db([_one("c1"), _one("d1")])
        svc = FundraisingService(db)
        svc._update_campaign_total = AsyncMock()
        svc._update_donor_stats = AsyncMock()
        await svc.create_donation(
            "org-1",
            {
                "campaign_id": "c1",
                "donor_id": "d1",
                "amount": 100,
                "payment_status": PaymentStatus.PENDING,
            },
            "user-1",
        )
        svc._update_campaign_total.assert_not_awaited()
        svc._update_donor_stats.assert_not_awaited()


class TestDonationParentLockOrdering:
    """Codex (PR #1904 review): Donation.campaign_id/donor_id are FK columns,
    so inserting/updating a donation before locking its campaign/donor takes
    an implicit shared FK-check lock on the parent ahead of the exclusive
    FOR UPDATE lock the recompute takes — two concurrent completed donations
    to the same campaign/donor deadlock. The parent locks must happen before
    the donation is added to the session."""

    async def test_create_locks_campaign_and_donor_before_adding_donation(self):
        order = []

        async def execute(stmt, *_a, **_kw):
            order.append(("execute", str(stmt)))
            result = MagicMock()
            result.scalar_one_or_none.return_value = "ok"
            return result

        db = MagicMock()
        db.execute = execute
        db.add = MagicMock(side_effect=lambda obj: order.append(("add", obj)))
        db.flush = AsyncMock(side_effect=lambda: order.append(("flush", None)))
        db.refresh = AsyncMock()

        svc = FundraisingService(db)
        svc._update_campaign_total = AsyncMock()
        svc._update_donor_stats = AsyncMock()

        await svc.create_donation(
            "org-1",
            {
                "campaign_id": "c1",
                "donor_id": "d1",
                "amount": 100,
                "payment_status": PaymentStatus.COMPLETED,
            },
            "user-1",
        )

        add_index = next(i for i, (kind, _) in enumerate(order) if kind == "add")
        # The two entity_in_org validation checks come first (not locks);
        # the last two execute calls before "add" are the FOR UPDATE locks.
        lock_calls = [stmt for kind, stmt in order[:add_index] if kind == "execute"][
            -2:
        ]
        assert len(lock_calls) == 2
        assert all("FOR UPDATE" in stmt for stmt in lock_calls)
        assert any("fundraising_campaigns" in stmt.lower() for stmt in lock_calls)
        assert any("donors" in stmt.lower() for stmt in lock_calls)

    async def test_update_locks_old_and_new_parents_before_flush(self):
        donation = Donation(
            id="dn1",
            is_anonymous=False,
            organization_id="o",
            campaign_id="cOLD",
            donor_id=None,
            pledge_id=None,
            amount=100,
            payment_status=PaymentStatus.COMPLETED,
        )
        order = []

        async def execute(stmt, *_a, **_kw):
            order.append(str(stmt))
            result = MagicMock()
            result.scalar_one_or_none.return_value = donation
            return result

        db = MagicMock()
        db.execute = execute
        db.flush = AsyncMock(side_effect=lambda: order.append("FLUSH"))
        db.refresh = AsyncMock()
        svc = FundraisingService(db)
        svc._update_campaign_total = AsyncMock()
        svc._update_donor_stats = AsyncMock()

        await svc.update_donation("dn1", "o", {"campaign_id": "cNEW"})

        flush_index = order.index("FLUSH")
        # Everything before FLUSH is: donation fetch, in-org check, then the
        # two campaign locks (old + new) — both must render FOR UPDATE.
        pre_flush = order[:flush_index]
        lock_stmts = [s for s in pre_flush if "FOR UPDATE" in s]
        assert len(lock_stmts) == 2
        assert all("fundraising_campaigns" in s.lower() for s in lock_stmts)


class TestUpdateDonationReassignment:
    """Editing a donation onto a different campaign/donor must recompute both
    the old and new parent, or the previous one is left overstated."""

    async def test_reassigning_campaign_recomputes_old_and_new(self):
        donation = Donation(
            id="dn1",
            is_anonymous=False,
            organization_id="o",
            campaign_id="cOLD",
            donor_id=None,
            pledge_id=None,
            amount=100,
            payment_status=PaymentStatus.COMPLETED,
        )
        # Donation fetch, the in-org check for the reassigned campaign, then
        # the old+new campaign locks (results discarded).
        svc = FundraisingService(
            _db([_one(donation), _one("cNEW"), MagicMock(), MagicMock()])
        )
        recomputed: list = []
        svc._update_campaign_total = AsyncMock(
            side_effect=lambda cid, org_id: recomputed.append(cid)
        )
        svc._update_donor_stats = AsyncMock()

        out = await svc.update_donation("dn1", "o", {"campaign_id": "cNEW"})

        assert out is donation
        assert set(recomputed) == {"cOLD", "cNEW"}

    async def test_reassigning_donor_recomputes_old_and_new(self):
        donation = Donation(
            id="dn1",
            is_anonymous=False,
            organization_id="o",
            campaign_id=None,
            donor_id="dOLD",
            pledge_id=None,
            amount=100,
            payment_status=PaymentStatus.COMPLETED,
        )
        # Donation fetch, the in-org check for the reassigned donor, then
        # the old+new donor locks (results discarded).
        svc = FundraisingService(
            _db([_one(donation), _one("dNEW"), MagicMock(), MagicMock()])
        )
        svc._update_campaign_total = AsyncMock()
        recomputed: list = []
        svc._update_donor_stats = AsyncMock(
            side_effect=lambda did, org_id: recomputed.append(did)
        )

        await svc.update_donation("dn1", "o", {"donor_id": "dNEW"})

        assert set(recomputed) == {"dOLD", "dNEW"}


class TestCrudGuards:
    async def test_update_campaign_missing_returns_none(self):
        db = _db([_one(None)])
        assert await FundraisingService(db).update_campaign("c1", "org-1", {}) is None

    async def test_create_campaign_refuses_an_end_before_the_start(self):
        db = _db([])
        with pytest.raises(ValueError, match="end date cannot be before"):
            await FundraisingService(db).create_campaign(
                "org-1",
                {
                    "name": "Rescue Tools Fund",
                    "goal_amount": Decimal("24000"),
                    "start_date": date(2026, 12, 21),
                    "end_date": date(2026, 12, 20),
                },
                "u1",
            )
        db.add.assert_not_called()

    async def test_update_campaign_refuses_an_end_before_the_stored_start(self):
        # Only the end date is sent; the start it is checked against is the one
        # already saved, so a partial update cannot slip past the rule.
        campaign = SimpleNamespace(
            id="c1",
            is_restricted=False,
            restriction_purpose=None,
            start_date=date(2026, 12, 21),
            end_date=None,
            public_donor_display="off",
            public_slug=None,
            public_first_listed_at=None,
            public_address_fixed=False,
            **{field: False for field in PUBLIC_WEBSITE_FIELDS},
        )
        db = _db([_one(campaign)])
        with pytest.raises(ValueError, match="end date cannot be before"):
            await FundraisingService(db).update_campaign(
                "c1", "org-1", {"end_date": date(2026, 12, 1)}
            )
        db.flush.assert_not_called()

    async def test_update_campaign_locks_the_row_it_checks(self):
        # Two managers moving opposite dates each passed the check against the
        # row as both had read it, and the campaign was stored ending before
        # it started. The update reads the row under a lock so the second
        # waits for the first and checks the dates the first saved.
        campaign = SimpleNamespace(
            id="c1",
            is_restricted=False,
            restriction_purpose=None,
            start_date=date(2026, 6, 1),
            end_date=None,
            public_donor_display="off",
            public_slug=None,
            public_first_listed_at=None,
            public_address_fixed=False,
            **{field: False for field in PUBLIC_WEBSITE_FIELDS},
        )
        db = _db([_one(campaign)])
        db.flush = AsyncMock()
        await FundraisingService(db).update_campaign("c1", "org-1", {})
        stmt = db.execute.call_args_list[0].args[0]
        assert stmt._for_update_arg is not None

    async def test_delete_campaign_soft_deactivates(self):
        campaign = SimpleNamespace(id="c1", active=True)
        db = _db([_one(campaign)])
        # Nothing refers to the campaign, so the removal is allowed.
        db.scalar = AsyncMock(return_value=None)
        assert await FundraisingService(db).delete_campaign("c1", "org-1") is True
        assert campaign.active is False

    async def test_a_refusal_naming_every_reference_fits_the_detail_cap(self):
        campaign = SimpleNamespace(id="c1", active=True)
        db = _db([_one(campaign)])
        db.scalar = AsyncMock(return_value="c1")
        with pytest.raises(ValueError, match="cannot be removed") as refused:
            await FundraisingService(db).delete_campaign("c1", "org-1")
        message = str(refused.value)
        assert "donations" in message
        assert "check requests" in message
        assert len(message) <= MAX_ERROR_DETAIL_LENGTH
        assert campaign.active is True

    async def test_update_donation_missing_returns_none(self):
        db = _db([_one(None)])
        assert await FundraisingService(db).update_donation("x", "org-1", {}) is None


class TestPledgeFkValidation:
    """GF-6: pledge campaign_id / donor_id must be in the caller's org."""

    async def test_create_pledge_rejects_foreign_campaign(self):
        db = _db([_one(None)])  # campaign not in org
        with pytest.raises(ValueError, match="Campaign not found"):
            await FundraisingService(db).create_pledge(
                "org-1", {"campaign_id": "cFOREIGN"}, "u1"
            )

    async def test_create_pledge_rejects_foreign_donor(self):
        db = _db([_one("c1"), _one(None)])  # campaign ok, donor not in org
        with pytest.raises(ValueError, match="Donor not found"):
            await FundraisingService(db).create_pledge(
                "org-1", {"campaign_id": "c1", "donor_id": "dFOREIGN"}, "u1"
            )

    async def test_create_pledge_in_org_fks_pass(self):
        db = _db([_one("c1"), _one("d1")])
        pledge = await FundraisingService(db).create_pledge(
            "org-1", {"campaign_id": "c1", "donor_id": "d1"}, "u1"
        )
        assert pledge is not None

    async def test_update_pledge_rejects_foreign_donor(self):
        pledge = SimpleNamespace(id="p1", organization_id="org-1", campaign_id=None)
        db = _db([_one(pledge), _one(None)])  # pledge fetch, then donor not in org
        with pytest.raises(ValueError, match="Donor not found"):
            await FundraisingService(db).update_pledge(
                "p1", "org-1", {"donor_id": "dFOREIGN"}
            )


class TestFundraisingEventFkValidation:
    """GF-6: fundraising-event campaign_id / event_id must be in-org."""

    async def test_create_event_rejects_foreign_event(self):
        db = _db([_one("c1"), _one(None)])  # campaign ok, event not in org
        with pytest.raises(ValueError, match="Event not found"):
            await FundraisingService(db).create_fundraising_event(
                "org-1", {"campaign_id": "c1", "event_id": "eFOREIGN"}, "u1"
            )

    async def test_update_event_rejects_foreign_campaign(self):
        event = SimpleNamespace(id="fe1", organization_id="org-1", campaign_id=None)
        db = _db([_one(event), _one(None)])  # event fetch, campaign not in org
        with pytest.raises(ValueError, match="Campaign not found"):
            await FundraisingService(db).update_fundraising_event(
                "fe1", "org-1", {"campaign_id": "cFOREIGN"}
            )


class TestListPagination:
    """GF-35: every list_* method applies skip/limit in SQL rather than
    fetching the whole org-wide table and slicing in Python (Checklist #6 —
    an unbounded list endpoint). A mocked session can't prove the *row
    count* is bounded, but it can prove the LIMIT/OFFSET clause the
    endpoint's `pagination.skip`/`pagination.limit` feed actually reaches
    the compiled statement, which is the part a regression would silently
    drop (e.g. reverting to `results[skip:skip+limit]` in Python)."""

    @staticmethod
    async def _compiled_sql(coro):
        from sqlalchemy.dialects import mysql

        captured = []

        async def execute(stmt, *_a, **_kw):
            captured.append(stmt)
            return _scalars([])

        db = MagicMock()
        db.execute = execute
        await coro(db)
        assert captured, "list method never executed a query"
        return str(
            captured[-1].compile(
                dialect=mysql.dialect(), compile_kwargs={"literal_binds": True}
            )
        ).lower()

    # MySQL's dialect renders LIMIT/OFFSET as a single clause,
    # `LIMIT <offset>, <count>` — there is no separate "offset" keyword to
    # assert on.

    async def test_list_campaigns_applies_skip_and_limit(self):
        sql = await self._compiled_sql(
            lambda db: FundraisingService(db).list_campaigns("org-1", skip=10, limit=5)
        )
        assert "limit 10, 5" in sql

    async def test_list_donors_applies_skip_and_limit(self):
        sql = await self._compiled_sql(
            lambda db: FundraisingService(db).list_donors("org-1", skip=20, limit=7)
        )
        assert "limit 20, 7" in sql

    async def test_list_donations_applies_skip_and_limit(self):
        sql = await self._compiled_sql(
            lambda db: FundraisingService(db).list_donations("org-1", skip=15, limit=3)
        )
        assert "limit 15, 3" in sql

    async def test_list_pledges_applies_skip_and_limit(self):
        sql = await self._compiled_sql(
            lambda db: FundraisingService(db).list_pledges("org-1", skip=1, limit=2)
        )
        assert "limit 1, 2" in sql

    async def test_list_fundraising_events_applies_skip_and_limit(self):
        sql = await self._compiled_sql(
            lambda db: FundraisingService(db).list_fundraising_events(
                "org-1", skip=4, limit=9
            )
        )
        assert "limit 4, 9" in sql

    async def test_list_campaigns_defaults_are_bounded(self):
        # No caller passes skip/limit explicitly except the endpoint layer —
        # the defaults themselves must still bound the query, not fetch
        # everything (an unbounded query would compile with no LIMIT clause
        # at all).
        sql = await self._compiled_sql(
            lambda db: FundraisingService(db).list_campaigns("org-1")
        )
        assert "limit 0, 100" in sql

    # --- Codex finding 1 (GF-35 follow-up): every ORDER BY above must end
    # with the model's id as a tie-breaker, or two executions of the same
    # paginated query can order tied rows differently and a page can
    # duplicate or drop rows. ---

    @staticmethod
    def _order_by_clause(sql: str) -> str:
        return sql.split("order by", 1)[1].split("limit", 1)[0].strip()

    async def test_list_campaigns_orders_by_id_last(self):
        sql = await self._compiled_sql(
            lambda db: FundraisingService(db).list_campaigns("org-1")
        )
        assert self._order_by_clause(sql).endswith("fundraising_campaigns.id asc")

    async def test_list_donors_orders_by_id_last(self):
        sql = await self._compiled_sql(
            lambda db: FundraisingService(db).list_donors("org-1")
        )
        assert self._order_by_clause(sql).endswith("donors.id asc")

    async def test_list_donations_orders_by_id_last(self):
        sql = await self._compiled_sql(
            lambda db: FundraisingService(db).list_donations("org-1")
        )
        assert self._order_by_clause(sql).endswith("donations.id asc")

    async def test_list_pledges_orders_by_id_last(self):
        sql = await self._compiled_sql(
            lambda db: FundraisingService(db).list_pledges("org-1")
        )
        assert self._order_by_clause(sql).endswith("pledges.id asc")

    async def test_list_fundraising_events_orders_by_id_last(self):
        sql = await self._compiled_sql(
            lambda db: FundraisingService(db).list_fundraising_events("org-1")
        )
        assert self._order_by_clause(sql).endswith("fundraising_events.id asc")


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(pytest.main([__file__, "-v"]))


class TestFundraisingReportMonthsAreTheDepartments:
    async def test_an_evening_gift_on_the_last_day_is_filed_under_that_month(
        self, monkeypatch
    ):
        monkeypatch.setattr(
            "app.services.fundraising_service.resolve_reporting_timezone",
            AsyncMock(return_value=ZoneInfo("America/New_York")),
        )
        # 2026-11-01T02:00Z is 22:00 on October 31 in New York.
        donations = [
            SimpleNamespace(
                amount=Decimal("50"),
                donor_id="d1",
                payment_method="cash",
                donation_date=datetime(2026, 11, 1, 2, 0),
            ),
            SimpleNamespace(
                amount=Decimal("20"),
                donor_id="d2",
                payment_method="cash",
                donation_date=datetime(2026, 11, 1, 2, 0, tzinfo=timezone.utc),
            ),
        ]
        db = _db([_scalars(donations)])
        out = await FundraisingService(db).get_fundraising_report("org-1")
        assert out["monthly_totals"] == [{"month": "2026-10", "total": 70.0}]


class TestFundraisingReportIsExact:
    """GF-9: money is summed as Decimal, so cents add up exactly."""

    async def test_cents_sum_exactly(self):
        # As floats, 0.10 + 0.20 sums to 0.30000000000000004.
        donations = [
            _donation(Decimal("0.10"), "d1", "cash", "2026-01-10"),
            _donation(Decimal("0.20"), "d2", "cash", "2026-01-11"),
        ]
        db = _db([_scalars(donations)])
        out = await FundraisingService(db).get_fundraising_report("org-1")
        assert out["total_donations"] == 0.3
        assert out["donations_by_method"] == {"cash": 0.3}
        assert out["monthly_totals"] == [{"month": "2026-01", "total": 0.3}]

    async def test_average_gift_rounds_half_up_to_the_cent(self):
        donations = [
            _donation(Decimal("0.01"), "d1"),
            _donation(Decimal("0.02"), "d2"),
        ]
        db = _db([_scalars(donations)])
        out = await FundraisingService(db).get_fundraising_report("org-1")
        # 0.015 is half a cent: half-up gives 0.02, where float rounding of
        # an inexact 0.015 can give 0.01.
        assert out["average_gift"] == 0.02


class TestPublicWebsiteChoicesAreAudited:
    """GF2-31: listing a campaign on the department's public website, or
    printing one of its figures there, is recorded in the audit log, as the
    website's own switches are."""

    @staticmethod
    def _campaign(**fields):
        from app.models.grant import FundraisingCampaign

        values = {
            "id": "c1",
            "organization_id": "org-1",
            "name": "A new engine",
            "is_restricted": False,
            "public_page_enabled": False,
            "public_show_goal": False,
            "public_show_raised": False,
            "public_show_progress": False,
            **fields,
        }
        return FundraisingCampaign(**values)

    @pytest.fixture
    def audit(self, monkeypatch):
        recorder = AsyncMock()
        monkeypatch.setattr(
            "app.services.fundraising_service.log_audit_event", recorder
        )
        return recorder

    async def test_listing_a_campaign_and_a_figure_is_recorded(self, audit):
        campaign = self._campaign()
        db = _db([_one(campaign)])

        await FundraisingService(db).update_campaign(
            "c1",
            "org-1",
            {"public_page_enabled": True, "public_show_raised": True},
            user_id="u1",
        )

        audit.assert_awaited_once()
        kwargs = audit.await_args.kwargs
        assert kwargs["event_type"] == "campaign_public_website_changed"
        assert kwargs["user_id"] == "u1"
        assert kwargs["organization_id"] == "org-1"
        assert kwargs["event_data"] == {
            "campaign_id": "c1",
            "changed": {
                "public_page_enabled": {"from": False, "to": True},
                "public_show_raised": {"from": False, "to": True},
            },
        }

    async def test_taking_a_campaign_off_the_website_is_recorded(self, audit):
        campaign = self._campaign(public_page_enabled=True, public_show_goal=True)
        db = _db([_one(campaign)])

        await FundraisingService(db).update_campaign(
            "c1", "org-1", {"public_page_enabled": False}, user_id="u1"
        )

        audit.assert_awaited_once()
        assert audit.await_args.kwargs["event_data"]["changed"] == {
            "public_page_enabled": {"from": True, "to": False}
        }

    async def test_an_edit_that_leaves_the_choices_alone_records_nothing(self, audit):
        campaign = self._campaign(public_page_enabled=True)
        db = _db([_one(campaign)])

        await FundraisingService(db).update_campaign(
            "c1",
            "org-1",
            {"name": "A newer engine", "public_page_enabled": True},
            user_id="u1",
        )

        audit.assert_not_awaited()

    async def test_what_is_said_about_donors_is_recorded(self, audit):
        """GF2-45: choosing to print donors' names (or their count) on the
        public website publishes more than any figure does, so it is
        recorded like the other public choices."""
        campaign = self._campaign(public_page_enabled=True, public_donor_display="off")
        db = _db([_one(campaign)])

        await FundraisingService(db).update_campaign(
            "c1", "org-1", {"public_donor_display": "names"}, user_id="u1"
        )

        audit.assert_awaited_once()
        assert audit.await_args.kwargs["event_data"]["changed"] == {
            "public_donor_display": {"from": "off", "to": "names"}
        }

    async def test_an_unchanged_donor_choice_records_nothing(self, audit):
        campaign = self._campaign(
            public_page_enabled=True, public_donor_display="count"
        )
        db = _db([_one(campaign)])

        await FundraisingService(db).update_campaign(
            "c1", "org-1", {"public_donor_display": "count"}, user_id="u1"
        )

        audit.assert_not_awaited()

    async def test_the_endpoint_names_who_made_the_change(self, monkeypatch):
        from uuid import uuid4

        from app.api.v1.endpoints import grants
        from app.schemas.grant import CampaignUpdate

        seen: dict = {}

        async def update_campaign(self, **kwargs):
            seen.update(kwargs)
            return SimpleNamespace()

        monkeypatch.setattr(FundraisingService, "update_campaign", update_campaign)
        user = SimpleNamespace(id="u1", organization_id="org-1")

        await grants.update_campaign(
            uuid4(), CampaignUpdate(public_page_enabled=True), MagicMock(), user
        )

        assert seen["user_id"] == "u1"
