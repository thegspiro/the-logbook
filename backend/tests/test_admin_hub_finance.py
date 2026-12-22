"""Finance Administration's headline metrics and attention queue.

`test_admin_hub_db.py` parametrizes over `MODULE_REGISTRY` and proves each
finance resolver *runs*; this file is about what the figures mean. They are
the ones the finance dashboard already showed the treasurer, so the header
above that dashboard must agree with it.
"""

import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

import pytest
from sqlalchemy import text

from app.models.finance import (
    Budget,
    BudgetAmendment,
    BudgetAmendmentStatus,
    BudgetCategory,
    CheckRequest,
    CheckRequestStatus,
    DuesFrequency,
    DuesSchedule,
    DuesStatus,
    FiscalYearStatus,
    MemberDues,
    PurchaseRequest,
    PurchaseRequestStatus,
)
from app.services.admin_hub_service import MODULE_REGISTRY, AdminHubService
from tests.test_finance_budget_owners import _position, _user, _year

pytestmark = pytest.mark.integration

TREASURER = ["finance.view", "finance.manage", "finance.approve"]


async def _org(db) -> str:
    org_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Finance Hub Dept', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"finance-hub-{org_id[:8]}"},
    )
    return org_id


async def _officer(db, org_id: str, permissions=TREASURER):
    position = await _position(
        db, org_id, f"Treasurer {uuid.uuid4().hex[:6]}", permissions
    )
    return await _user(db, org_id, f"treasurer{uuid.uuid4().hex[:6]}", [position])


async def _metric(db, user, key: str) -> tuple[str, str]:
    ctx = await AdminHubService(db)._context(user)
    spec = next(m for m in MODULE_REGISTRY["finance"].metrics if m.key == key)
    return await spec.resolve(ctx)


async def _queue(db, user) -> dict:
    """Run the resolver directly: `get_summary` swallows a failing queue."""
    ctx = await AdminHubService(db)._context(user)
    items = await MODULE_REGISTRY["finance"].attention(ctx)
    return {item.key: item for item in items}


async def _year_with_lines(db, org_id: str, user_id: str) -> Budget:
    year = _year(org_id, "FY 2026", FiscalYearStatus.ACTIVE, user_id, 2026)
    category = BudgetCategory(organization_id=org_id, name="Gear")
    db.add_all([year, category])
    await db.flush()
    line = Budget(
        organization_id=org_id,
        fiscal_year_id=year.id,
        category_id=category.id,
        amount_budgeted=Decimal("1000.00"),
        amount_spent=Decimal("250.00"),
        amount_encumbered=Decimal("100.00"),
        created_by=user_id,
    )
    db.add(line)
    await db.flush()
    return line


def _purchase(
    org_id: str, year_id: str, user_id: str, created: datetime
) -> PurchaseRequest:
    return PurchaseRequest(
        organization_id=org_id,
        fiscal_year_id=year_id,
        request_number=f"PR-{uuid.uuid4().hex[:8]}",
        requested_by=user_id,
        title="Nozzles",
        estimated_amount=Decimal("160.00"),
        status=PurchaseRequestStatus.PENDING_APPROVAL,
        created_at=created,
    )


class TestBudgetMetrics:
    async def test_reads_the_active_years_totals(self, db_session):
        org_id = await _org(db_session)
        treasurer = await _officer(db_session, org_id)
        await _year_with_lines(db_session, org_id, treasurer.id)

        assert await _metric(db_session, treasurer, "total_budgeted") == (
            "$1,000",
            "FY 2026 · all lines",
        )
        assert await _metric(db_session, treasurer, "total_spent") == (
            "$250",
            "FY 2026 · 25% of budgeted",
        )
        assert (await _metric(db_session, treasurer, "total_encumbered"))[0] == "$100"
        assert (await _metric(db_session, treasurer, "total_remaining"))[0] == "$650"

    async def test_says_so_when_no_year_is_active(self, db_session):
        org_id = await _org(db_session)
        treasurer = await _officer(db_session, org_id)

        assert await _metric(db_session, treasurer, "total_budgeted") == (
            "$0",
            "no active fiscal year",
        )


class TestPendingApprovals:
    async def test_counts_every_kind_and_ages_the_oldest(self, db_session):
        org_id = await _org(db_session)
        treasurer = await _officer(db_session, org_id)
        line = await _year_with_lines(db_session, org_id, treasurer.id)
        now = datetime.now(timezone.utc)
        db_session.add_all(
            [
                _purchase(
                    org_id, line.fiscal_year_id, treasurer.id, now - timedelta(days=5)
                ),
                CheckRequest(
                    organization_id=org_id,
                    fiscal_year_id=line.fiscal_year_id,
                    request_number=f"CR-{uuid.uuid4().hex[:8]}",
                    requested_by=treasurer.id,
                    payee_name="Hose Supply Co",
                    amount=Decimal("80.00"),
                    memo="Hose",
                    status=CheckRequestStatus.PENDING_APPROVAL,
                    created_at=now - timedelta(days=2),
                ),
            ]
        )
        await db_session.flush()

        value, context = await _metric(db_session, treasurer, "pending_approvals")
        item = (await _queue(db_session, treasurer))["finance_pending_approvals"]

        assert (value, context) == ("2", "oldest waiting 5 days")
        assert item.count == 2
        assert item.oldest_age_days == 5
        assert item.href == "/finance/approvals"

    async def test_is_not_offered_to_an_officer_who_cannot_open_approvals(
        self, db_session
    ):
        org_id = await _org(db_session)
        manager = await _officer(db_session, org_id, ["finance.view", "finance.manage"])
        line = await _year_with_lines(db_session, org_id, manager.id)
        db_session.add(
            _purchase(
                org_id, line.fiscal_year_id, manager.id, datetime.now(timezone.utc)
            )
        )
        await db_session.flush()

        assert "finance_pending_approvals" not in await _queue(db_session, manager)


class TestQueue:
    async def test_pending_amendments_wait_for_a_second_officer(self, db_session):
        org_id = await _org(db_session)
        treasurer = await _officer(db_session, org_id)
        line = await _year_with_lines(db_session, org_id, treasurer.id)
        for status in (BudgetAmendmentStatus.PENDING, BudgetAmendmentStatus.CONFIRMED):
            db_session.add(
                BudgetAmendment(
                    organization_id=org_id,
                    budget_id=line.id,
                    amount=Decimal("50.00"),
                    reason="Gloves",
                    approved_by="Chief",
                    approved_on=date(2026, 9, 1),
                    created_by=treasurer.id,
                    status=status,
                )
            )
        await db_session.flush()

        item = (await _queue(db_session, treasurer))["finance_amendments_pending"]

        assert item.count == 1
        assert item.href == "/finance/budget-amendments"

    async def test_counts_overdue_members_not_records(self, db_session):
        org_id = await _org(db_session)
        treasurer = await _officer(db_session, org_id)
        member = await _officer(db_session, org_id, ["finance.request"])
        past = datetime.now(timezone.utc) - timedelta(days=10)
        schedule = DuesSchedule(
            organization_id=org_id,
            name="Annual dues",
            amount=Decimal("100.00"),
            frequency=DuesFrequency.ANNUAL,
            due_date=past,
            created_by=treasurer.id,
        )
        db_session.add(schedule)
        await db_session.flush()
        for amount_paid in ("0.00", "0.00"):
            db_session.add(
                MemberDues(
                    organization_id=org_id,
                    dues_schedule_id=schedule.id,
                    user_id=member.id,
                    amount_due=Decimal("100.00"),
                    amount_paid=Decimal(amount_paid),
                    status=DuesStatus.PENDING,
                    due_date=past,
                )
            )
        await db_session.flush()

        item = (await _queue(db_session, treasurer))["finance_dues_overdue"]

        assert item.title == "1 member overdue on dues"
        assert item.detail == "$200 outstanding"
        assert item.href == "/finance/dues"

    async def test_an_empty_department_needs_nothing(self, db_session):
        org_id = await _org(db_session)
        treasurer = await _officer(db_session, org_id)

        assert await _queue(db_session, treasurer) == {}


class TestAccess:
    def test_the_hub_is_the_treasurers_grant(self):
        assert MODULE_REGISTRY["finance"].permission == "finance.manage"
        assert MODULE_REGISTRY["finance"].requires_module == "finance"
