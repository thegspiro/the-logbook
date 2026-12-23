"""``grant_charges``: the one owner of Finance-driven writes to grant lines."""

import asyncio
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event, func, select, text

from app.api.dependencies import get_current_user
from app.api.v1.endpoints import grants as grant_endpoints
from app.core.database import database_manager, get_db
from app.models.document import Document
from app.models.finance import (
    ApprovalEntityType,
    ApprovalStepType,
    ApproverType,
    Budget,
    BudgetCategory,
    CheckRequest,
    CheckRequestStatus,
    ExpenseLineItem,
    ExpenseReport,
    ExpenseReportStatus,
    FiscalYearStatus,
    PurchaseRequest,
    PurchaseRequestStatus,
)
from app.models.grant import (
    ApplicationStatus,
    BudgetItemCategory,
    FinanceEntityType,
    GrantApplication,
    GrantBudgetItem,
    GrantExpenditure,
)
from app.models.user import Organization
from app.schemas.grant import GrantExpenditureResponse
from app.services import grant_charges
from app.services.finance_service import FinanceService
from app.services.grant_service import GrantService
from app.utils.org_timezone import local_date, timezone_named
from tests.audit_cleanup import discard_committed_audit_rows
from tests.clock_support import reread_each_test
from tests.test_finance_budget_owners import _client
from tests.test_finance_budget_owners import _org as _dept_org
from tests.test_finance_budget_owners import _position, _user, _year

D = Decimal


def _clock() -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    # 03:00 UTC is still the evening before in Los Angeles, so a payment dated
    # by its UTC day, or by today, lands on the wrong day of the grant ledger.
    three_days_ago = (now - timedelta(days=3)).replace(
        hour=3, minute=0, second=0, microsecond=0
    )
    return {"TODAY": now.date(), "THREE_DAYS_AGO": three_days_ago}


TODAY, THREE_DAYS_AGO = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)

PR = FinanceEntityType.PURCHASE_REQUEST


async def _org(db) -> Organization:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Charges Dept",
        slug=f"charges-{uuid.uuid4().hex[:8]}",
    )
    db.add(org)
    await db.flush()
    return org


async def _grant(
    db,
    org_id: str,
    *,
    status=ApplicationStatus.AWARDED,
    awarded="1000",
    budgets=("600",),
) -> tuple[GrantApplication, list[GrantBudgetItem]]:
    application = GrantApplication(
        id=str(uuid.uuid4()),
        organization_id=org_id,
        grant_program_name="Turnout Gear Grant",
        application_status=status,
        amount_awarded=Decimal(awarded),
    )
    db.add(application)
    await db.flush()
    lines = []
    for index, budgeted in enumerate(budgets):
        line = GrantBudgetItem(
            id=str(uuid.uuid4()),
            application_id=application.id,
            category=BudgetItemCategory.EQUIPMENT,
            description=f"Line {index}",
            amount_budgeted=Decimal(budgeted),
            amount_spent=Decimal(0),
            amount_committed=Decimal(0),
            amount_remaining=Decimal(budgeted),
        )
        db.add(line)
        lines.append(line)
    await db.flush()
    return application, lines


def _spend(line_id: str, entity_id: str, amount: str = "100", **extra):
    return dict(
        line_id=line_id,
        entity_type=PR,
        entity_id=entity_id,
        amount=Decimal(amount),
        description="Gloves",
        expenditure_date=TODAY,
        vendor="Acme",
        invoice_number=None,
        payment_method="check",
        paid_by=None,
        **extra,
    )


@pytest.mark.integration
class TestGrantCharges:
    async def test_adjust_reserved_moves_committed_and_remaining(self, db_session):
        org = await _org(db_session)
        _, (line,) = await _grant(db_session, org.id)

        await grant_charges.adjust_reserved(db_session, org.id, line.id, Decimal("250"))
        assert line.amount_committed == Decimal("250")
        assert line.amount_remaining == Decimal("350")

        await grant_charges.adjust_reserved(
            db_session, org.id, line.id, Decimal("-250")
        )
        assert line.amount_committed == Decimal("0")
        assert line.amount_remaining == Decimal("600")

    async def test_adjust_reserved_over_budget_warns_and_does_not_raise(
        self, db_session
    ):
        org = await _org(db_session)
        _, (line,) = await _grant(db_session, org.id)

        warnings = await grant_charges.adjust_reserved(
            db_session, org.id, line.id, Decimal("700")
        )

        assert any("over its $600.00 budget" in w for w in warnings)
        assert line.amount_committed == Decimal("700")

    async def test_adjust_reserved_below_zero_clamps_to_zero(self, db_session):
        org = await _org(db_session)
        _, (line,) = await _grant(db_session, org.id)
        await grant_charges.adjust_reserved(db_session, org.id, line.id, Decimal("50"))

        warnings = await grant_charges.adjust_reserved(
            db_session, org.id, line.id, Decimal("-80")
        )

        assert warnings == []
        assert line.amount_committed == Decimal("0")
        assert line.amount_remaining == Decimal("600")

    async def test_record_finance_spend_twice_writes_one_row(self, db_session):
        org = await _org(db_session)
        _, (line,) = await _grant(db_session, org.id)
        entity_id = str(uuid.uuid4())

        first = await grant_charges.record_finance_spend(
            db_session, org.id, **_spend(line.id, entity_id)
        )
        second = await grant_charges.record_finance_spend(
            db_session, org.id, **_spend(line.id, entity_id)
        )

        assert second.id == first.id
        rows = (
            (
                await db_session.execute(
                    select(GrantExpenditure).where(
                        GrantExpenditure.finance_entity_id == entity_id
                    )
                )
            )
            .scalars()
            .all()
        )
        assert len(rows) == 1
        assert line.amount_spent == Decimal("100")
        assert line.amount_remaining == Decimal("500")

    async def test_preview_warnings_sums_a_documents_charges_against_the_award(
        self, db_session
    ):
        org = await _org(db_session)
        _, (line_a, line_b) = await _grant(
            db_session, org.id, awarded="100", budgets=("100", "100")
        )

        warnings = await grant_charges.preview_warnings(
            db_session,
            org.id,
            {line_a.id: Decimal("60"), line_b.id: Decimal("60")},
        )

        assert len(warnings) == 1
        assert "$20.00 over the $100.00 awarded" in warnings[0]

    async def test_grant_warning_counts_spending_on_no_line(self, db_session):
        org = await _org(db_session)
        application, (line,) = await _grant(
            db_session, org.id, awarded="100", budgets=("100",)
        )
        db_session.add(
            GrantExpenditure(
                application_id=application.id,
                budget_item_id=None,
                description="Hand-entered, no budget line",
                amount=Decimal("80"),
                expenditure_date=TODAY,
            )
        )
        await db_session.flush()

        previewed = await grant_charges.preview_warnings(
            db_session, org.id, {line.id: Decimal("30")}
        )
        reserved = await grant_charges.adjust_reserved(
            db_session, org.id, line.id, Decimal("30")
        )

        for warnings in (previewed, reserved):
            assert any("$10.00 over the $100.00 awarded" in w for w in warnings)

    async def test_preview_warnings_with_no_charges_is_the_current_state(
        self, db_session
    ):
        org = await _org(db_session)
        _, (line,) = await _grant(db_session, org.id)
        assert await grant_charges.preview_warnings(db_session, org.id, {}) == []
        assert (
            await grant_charges.preview_warnings(
                db_session, org.id, {line.id: Decimal("0")}
            )
            == []
        )

    async def test_expenditure_description_is_bounded(self):
        cut = grant_charges.expenditure_description("x" * 900, "fallback")
        assert len(cut) == 500
        assert cut.endswith("…")
        assert grant_charges.expenditure_description("   ", "fallback") == "fallback"
        assert grant_charges.expenditure_description(None, "fallback") == "fallback"
        assert grant_charges.expenditure_description(" ok ", "fallback") == "ok"

    async def test_remove_finance_spend_recomputes_the_line(self, db_session):
        org = await _org(db_session)
        _, (line,) = await _grant(db_session, org.id)
        entity_id = str(uuid.uuid4())
        await grant_charges.record_finance_spend(
            db_session, org.id, **_spend(line.id, entity_id)
        )
        assert line.amount_spent == Decimal("100")

        assert await grant_charges.remove_finance_spend(
            db_session, org.id, PR, entity_id
        )
        assert line.amount_spent == Decimal("0")
        assert line.amount_remaining == Decimal("600")
        assert not await grant_charges.remove_finance_spend(
            db_session, org.id, PR, entity_id
        )

    async def test_remove_finance_spend_reads_the_row_org_scoped_and_locked(
        self, db_session
    ):
        """The row deleted is fetched with a locking read inside the caller's
        organization, the same as every other grant-line write here."""
        org = await _org(db_session)
        _, (line,) = await _grant(db_session, org.id)
        entity_id = str(uuid.uuid4())
        await grant_charges.record_finance_spend(
            db_session, org.id, **_spend(line.id, entity_id)
        )
        statements: list[str] = []

        def capture(conn, cursor, statement, *args):
            statements.append(" ".join(statement.split()))

        engine = (await db_session.connection()).sync_engine
        event.listen(engine, "before_cursor_execute", capture)
        try:
            await grant_charges.remove_finance_spend(db_session, org.id, PR, entity_id)
        finally:
            event.remove(engine, "before_cursor_execute", capture)

        reads = [
            sql for sql in statements if sql.startswith("SELECT grant_expenditures.id")
        ]
        assert reads, statements
        for sql in reads:
            assert "grant_applications.organization_id" in sql, sql
            # MySQL 8 renders the lock as FOR UPDATE OF grant_expenditures;
            # MariaDB has no OF clause, so its dialect drops it.
            assert sql.endswith(("FOR UPDATE", "FOR UPDATE OF grant_expenditures")), sql

    async def test_assert_grant_line_chargeable_refuses_closed_and_other_org(
        self, db_session
    ):
        org = await _org(db_session)
        other = await _org(db_session)
        _, (open_line,) = await _grant(db_session, org.id)
        _, (closed_line,) = await _grant(
            db_session, org.id, status=ApplicationStatus.CLOSED
        )

        assert (
            await grant_charges.assert_grant_line_chargeable(
                db_session, org.id, open_line.id
            )
        ).id == open_line.id
        with pytest.raises(ValueError, match="cannot take new charges"):
            await grant_charges.assert_grant_line_chargeable(
                db_session, org.id, closed_line.id
            )
        with pytest.raises(ValueError, match="Grant line not found"):
            await grant_charges.assert_grant_line_chargeable(
                db_session, other.id, open_line.id
            )

    async def test_manual_expenditure_remaining_counts_committed(self, db_session):
        org = await _org(db_session)
        application, (line,) = await _grant(db_session, org.id)
        await grant_charges.adjust_reserved(db_session, org.id, line.id, Decimal("100"))

        await GrantService(db_session).create_expenditure(
            application.id,
            org.id,
            {
                "budget_item_id": line.id,
                "description": "Hand entered",
                "amount": Decimal("50"),
                "expenditure_date": TODAY,
            },
            None,
        )

        assert line.amount_spent == Decimal("50")
        assert line.amount_remaining == Decimal("450")


# Committed-session tests write real rows, and a run killed mid-test skips its
# ``finally``. Their organizations share this slug prefix so the next run sweeps
# them before it starts, not only after it ends.
RACE_SLUG_PREFIX = "grant-race-"


async def _committed_grant() -> tuple[str, str]:
    setup = database_manager.session_factory()
    try:
        org = Organization(
            id=str(uuid.uuid4()),
            name="Grant Race Dept",
            slug=f"{RACE_SLUG_PREFIX}{uuid.uuid4().hex[:8]}",
        )
        setup.add(org)
        await setup.flush()
        _, (line,) = await _grant(setup, org.id)
        ids = (org.id, line.id)
        await setup.commit()
    finally:
        await setup.close()
    return ids


async def _remove_committed(org_id: str) -> None:
    cleanup = database_manager.session_factory()
    try:
        for statement in (
            "DELETE FROM grant_expenditures WHERE application_id IN "
            "(SELECT id FROM grant_applications WHERE organization_id = :org)",
            "DELETE FROM grant_budget_items WHERE application_id IN "
            "(SELECT id FROM grant_applications WHERE organization_id = :org)",
            "DELETE FROM grant_applications WHERE organization_id = :org",
        ):
            await cleanup.execute(text(statement), {"org": org_id})
        await cleanup.commit()
    finally:
        await cleanup.close()
    await discard_committed_audit_rows("organization_id = :org", {"org": org_id})
    cleanup = database_manager.session_factory()
    try:
        await cleanup.execute(
            text("DELETE FROM organizations WHERE id = :org"), {"org": org_id}
        )
        await cleanup.commit()
    finally:
        await cleanup.close()


async def _sweep_race_orgs() -> None:
    """Remove every organization a committed-session test here left behind."""
    reader = database_manager.session_factory()
    try:
        leftover = (
            await reader.scalars(
                text("SELECT id FROM organizations WHERE slug LIKE :prefix"),
                {"prefix": f"{RACE_SLUG_PREFIX}%"},
            )
        ).all()
    finally:
        await reader.close()
    for org_id in leftover:
        await _remove_committed_reports(org_id)


@pytest.fixture
async def _race_orgs(_initialize_database):
    await _sweep_race_orgs()
    yield
    await _sweep_race_orgs()


@pytest.mark.integration
@pytest.mark.usefixtures("_race_orgs")
async def test_concurrent_spends_on_one_line_do_not_deadlock():
    """Real, independently committing sessions: the savepoint ``db_session``
    never commits, so two of its transactions cannot contend for a lock."""
    org_id, line_id = await _committed_grant()

    async def spend(entity_id: str) -> None:
        session = database_manager.session_factory()
        try:
            await grant_charges.record_finance_spend(
                session, org_id, **_spend(line_id, entity_id, "100")
            )
            await session.commit()
        finally:
            await session.close()

    try:
        await asyncio.gather(spend(str(uuid.uuid4())), spend(str(uuid.uuid4())))
        reader = database_manager.session_factory()
        try:
            spent = await reader.scalar(
                select(GrantBudgetItem.amount_spent).where(
                    GrantBudgetItem.id == line_id
                )
            )
        finally:
            await reader.close()
        assert spent == Decimal("200")
    finally:
        await _remove_committed(org_id)


@pytest.mark.integration
@pytest.mark.usefixtures("_race_orgs")
async def test_retry_with_an_older_snapshot_gets_the_existing_row():
    """A retried payment whose transaction had already read something holds a
    snapshot from before the first payment committed (Pitfall #27). The lookup
    must be a locking read, or the retry sees no row and trips the unique key."""
    org_id, line_id = await _committed_grant()
    entity_id = str(uuid.uuid4())
    retry = database_manager.session_factory()
    try:
        await retry.scalar(
            select(GrantBudgetItem.id).where(GrantBudgetItem.id == line_id)
        )

        first = database_manager.session_factory()
        try:
            written = await grant_charges.record_finance_spend(
                first, org_id, **_spend(line_id, entity_id)
            )
            written_id = written.id
            await first.commit()
        finally:
            await first.close()

        again = await grant_charges.record_finance_spend(
            retry, org_id, **_spend(line_id, entity_id)
        )
        assert again.id == written_id
        await retry.rollback()
    finally:
        await retry.close()
        await _remove_committed(org_id)


@pytest.mark.integration
@pytest.mark.usefixtures("_race_orgs")
async def test_budget_edit_counts_a_reservation_committed_after_its_snapshot():
    """A grant manager's edit and a Finance approval write the same line. The
    edit's transaction already holds a snapshot from before the approval
    committed (Pitfall #27): a plain read computes remaining from the stale
    ``amount_committed``, and the page then shows money that is reserved."""
    org_id, line_id = await _committed_grant()
    editor = database_manager.session_factory()
    try:
        await editor.scalar(
            select(GrantBudgetItem.id).where(GrantBudgetItem.id == line_id)
        )

        approval = database_manager.session_factory()
        try:
            await grant_charges.adjust_reserved(approval, org_id, line_id, D("80"))
            await approval.commit()
        finally:
            await approval.close()

        await GrantService(editor).update_budget_item(
            line_id, {"amount_budgeted": D("700")}, org_id
        )
        await editor.commit()
    finally:
        await editor.close()

    reader = database_manager.session_factory()
    try:
        row = (
            await reader.execute(
                select(
                    GrantBudgetItem.amount_committed,
                    GrantBudgetItem.amount_remaining,
                ).where(GrantBudgetItem.id == line_id)
            )
        ).one()
    finally:
        await reader.close()
    assert tuple(row) == (D("80"), D("620"))


@pytest.mark.integration
@pytest.mark.usefixtures("_race_orgs")
async def test_manual_expenditure_counts_a_reservation_on_an_already_loaded_line():
    """The session already holds the line in its identity map, so a plain
    locking SELECT hands back that instance with its old attributes; the
    recompute must see the reservation another transaction committed."""
    org_id, line_id = await _committed_grant()
    editor = database_manager.session_factory()
    try:
        line = await editor.get(GrantBudgetItem, line_id)
        assert line is not None
        assert line.amount_committed == D("0")
        application_id = line.application_id

        approval = database_manager.session_factory()
        try:
            await grant_charges.adjust_reserved(approval, org_id, line_id, D("80"))
            await approval.commit()
        finally:
            await approval.close()

        await GrantService(editor).create_expenditure(
            application_id,
            org_id,
            {
                "budget_item_id": line_id,
                "description": "Hand-entered receipt",
                "amount": D("10"),
                "expenditure_date": TODAY,
            },
            None,
        )
        await editor.commit()
    finally:
        await editor.close()

    reader = database_manager.session_factory()
    try:
        row = (
            await reader.execute(
                select(
                    GrantBudgetItem.amount_committed,
                    GrantBudgetItem.amount_remaining,
                ).where(GrantBudgetItem.id == line_id)
            )
        ).one()
    finally:
        await reader.close()
    assert tuple(row) == (D("80"), D("510"))


# ============================================
# Charging a grant from Finance documents
# ============================================


def _grants_client(db, user) -> AsyncClient:
    app = FastAPI()
    app.include_router(grant_endpoints.router, prefix="/grants")
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_db] = lambda: db
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")


@pytest.fixture
async def charging(db_session):
    org_id = await _dept_org(db_session, "grantcharge")
    other_org = await _dept_org(db_session, "grantother")
    treasurer_pos = await _position(
        db_session,
        org_id,
        "Treasurer",
        [
            "finance.view",
            "finance.manage",
            "finance.approve",
            "fundraising.manage",
            "fundraising.view",
        ],
    )
    member_pos = await _position(db_session, org_id, "Member", ["finance.request"])
    bystander_pos = await _position(db_session, org_id, "Bystander", ["events.view"])
    treasurer = await _user(db_session, org_id, "treasurer", [treasurer_pos])
    member = await _user(db_session, org_id, "member", [member_pos])
    bystander = await _user(db_session, org_id, "bystander", [bystander_pos])

    year = _year(org_id, "FY2026", FiscalYearStatus.ACTIVE, treasurer.id, 2026)
    category = BudgetCategory(organization_id=org_id, name="Gear")
    db_session.add_all([year, category])
    await db_session.flush()
    budget = Budget(
        organization_id=org_id,
        fiscal_year_id=year.id,
        category_id=category.id,
        amount_budgeted=D("1000.00"),
        created_by=treasurer.id,
    )
    db_session.add(budget)
    await db_session.flush()

    gear_grant, (gear_line, unnamed_line) = await _grant(
        db_session, org_id, budgets=("600", "400")
    )
    unnamed_line.description = None
    unnamed_line.category = BudgetItemCategory.TRAINING
    unnamed_line.sort_order = 0
    gear_line.sort_order = 1
    alpha_grant, (alpha_line,) = await _grant(
        db_session, org_id, status=ApplicationStatus.ACTIVE
    )
    alpha_grant.grant_program_name = "Ambulance Grant"
    _, (closed_line,) = await _grant(
        db_session, org_id, status=ApplicationStatus.CLOSED
    )
    _, (denied_line,) = await _grant(
        db_session, org_id, status=ApplicationStatus.DENIED
    )
    _, (their_line,) = await _grant(db_session, other_org)
    await db_session.flush()
    return {
        "org_id": org_id,
        "year": year.id,
        "budget": budget.id,
        "treasurer": treasurer,
        "member": member,
        "bystander": bystander,
        "gear_grant": gear_grant.id,
        "line": gear_line.id,
        "unnamed_line": unnamed_line.id,
        "alpha_grant": alpha_grant.id,
        "alpha_line": alpha_line.id,
        "closed_line": closed_line.id,
        "denied_line": denied_line.id,
        "their_line": their_line.id,
    }


async def _draft_pr(db, charging, **charge) -> PurchaseRequest:
    pr = PurchaseRequest(
        organization_id=charging["org_id"],
        fiscal_year_id=charging["year"],
        request_number=f"PR-2026-{uuid.uuid4().hex[:6]}",
        requested_by=charging["member"].id,
        title="Gloves",
        estimated_amount=D("80.00"),
        status=PurchaseRequestStatus.DRAFT,
        **charge,
    )
    db.add(pr)
    await db.flush()
    return pr


async def _charged_to(db, line_id: str) -> int:
    total = 0
    for model in (PurchaseRequest, CheckRequest, ExpenseLineItem):
        total += await db.scalar(
            select(func.count())
            .select_from(model)
            .where(model.grant_budget_item_id == line_id)
        )
    return total


@pytest.mark.integration
class TestChargingAGrant:
    async def test_purchase_request_can_charge_an_open_grant_line(
        self, db_session, charging
    ):
        async with _client(db_session, charging["member"]) as client:
            resp = await client.post(
                "/finance/purchase-requests",
                json={
                    "fiscalYearId": charging["year"],
                    "title": "Gloves",
                    "estimatedAmount": "80.00",
                    "grantBudgetItemId": charging["line"],
                },
            )
        assert resp.status_code == 201, resp.text
        assert resp.json()["grantBudgetItemId"] == charging["line"]

        async with _client(db_session, charging["treasurer"]) as client:
            detail = (
                await client.get(f"/finance/purchase-requests/{resp.json()['id']}")
            ).json()
        assert detail["grantTitle"] == "Turnout Gear Grant"
        assert detail["grantLineName"] == "Line 0"

    async def test_charging_a_closed_grant_is_refused(self, db_session, charging):
        async with _client(db_session, charging["member"]) as client:
            resp = await client.post(
                "/finance/purchase-requests",
                json={
                    "fiscalYearId": charging["year"],
                    "title": "Gloves",
                    "estimatedAmount": "80.00",
                    "grantBudgetItemId": charging["closed_line"],
                },
            )
        assert resp.status_code == 400, resp.text
        assert "cannot take new charges" in resp.json()["detail"]
        assert await _charged_to(db_session, charging["closed_line"]) == 0

    async def test_charge_to_another_orgs_grant_line_is_refused(
        self, db_session, charging
    ):
        draft = await _draft_pr(db_session, charging)
        async with _client(db_session, charging["member"]) as client:
            created = await client.post(
                "/finance/purchase-requests",
                json={
                    "fiscalYearId": charging["year"],
                    "title": "Gloves",
                    "estimatedAmount": "80.00",
                    "grantBudgetItemId": charging["their_line"],
                },
            )
            updated = await client.put(
                f"/finance/purchase-requests/{draft.id}",
                json={"grantBudgetItemId": charging["their_line"]},
            )
        for resp in (created, updated):
            assert resp.status_code == 400, resp.text
            assert resp.json()["detail"] == "Grant line not found"
        assert await _charged_to(db_session, charging["their_line"]) == 0

    async def test_cash_advance_cannot_charge_a_grant_line(self, db_session, charging):
        service = FinanceService(db_session)
        with pytest.raises(ValueError, match="grant line"):
            await service.create_check_request(
                org_id=charging["org_id"],
                requested_by=charging["member"].id,
                fiscal_year_id=charging["year"],
                payee_name="Member",
                amount=D("50.00"),
                is_advance=True,
                grant_budget_item_id=charging["line"],
            )
        advance = await service.create_check_request(
            org_id=charging["org_id"],
            requested_by=charging["member"].id,
            fiscal_year_id=charging["year"],
            payee_name="Member",
            amount=D("50.00"),
            is_advance=True,
        )
        with pytest.raises(ValueError, match="grant line"):
            await service.update_check_request(
                advance.id,
                charging["org_id"],
                grant_budget_item_id=charging["line"],
            )
        assert await _charged_to(db_session, charging["line"]) == 0

    async def test_reimbursement_check_cannot_take_a_grant_line(
        self, db_session, charging
    ):
        report = ExpenseReport(
            organization_id=charging["org_id"],
            fiscal_year_id=charging["year"],
            report_number=f"ER-2026-{uuid.uuid4().hex[:6]}",
            submitted_by=charging["member"].id,
            title="Parts run",
            total_amount=D("60.00"),
            status=ExpenseReportStatus.APPROVED,
        )
        db_session.add(report)
        await db_session.flush()
        check = CheckRequest(
            organization_id=charging["org_id"],
            fiscal_year_id=charging["year"],
            request_number=f"CK-2026-{uuid.uuid4().hex[:6]}",
            requested_by=charging["member"].id,
            payee_name="Member",
            amount=D("60.00"),
            status=CheckRequestStatus.DRAFT,
            expense_report_id=report.id,
        )
        db_session.add(check)
        await db_session.flush()

        with pytest.raises(ValueError, match="grant line"):
            await FinanceService(db_session).update_check_request(
                check.id,
                charging["org_id"],
                grant_budget_item_id=charging["line"],
            )
        assert await _charged_to(db_session, charging["line"]) == 0

    @pytest.mark.parametrize("other", ["budgetId", "fundCampaignId"])
    async def test_grant_and_budget_in_one_payload_is_a_field_error(
        self, db_session, charging, other
    ):
        async with _client(db_session, charging["member"]) as client:
            resp = await client.post(
                "/finance/purchase-requests",
                json={
                    "fiscalYearId": charging["year"],
                    "title": "Gloves",
                    "estimatedAmount": "80.00",
                    other: str(uuid.uuid4()),
                    "grantBudgetItemId": charging["line"],
                },
            )
        assert resp.status_code == 422, resp.text
        (error,) = resp.json()["detail"]
        # _REQUEST_CONFIG reports field names, not aliases (loc_by_alias=False).
        assert error["loc"][-1] == "grant_budget_item_id"
        assert "not both" in error["msg"]

    async def test_update_adding_a_grant_line_to_a_budgeted_draft_is_refused(
        self, db_session, charging
    ):
        draft = await _draft_pr(db_session, charging, budget_id=charging["budget"])
        async with _client(db_session, charging["member"]) as client:
            resp = await client.put(
                f"/finance/purchase-requests/{draft.id}",
                json={"grantBudgetItemId": charging["line"]},
            )
        assert resp.status_code == 400, resp.text
        assert resp.json()["detail"] == (
            "Charge a grant line or a department budget line, not both"
        )
        assert await _charged_to(db_session, charging["line"]) == 0

        async with _client(db_session, charging["member"]) as client:
            moved = await client.put(
                f"/finance/purchase-requests/{draft.id}",
                json={"budgetId": None, "grantBudgetItemId": charging["line"]},
            )
        assert moved.status_code == 200, moved.text
        assert moved.json()["budgetId"] is None
        assert moved.json()["grantBudgetItemId"] == charging["line"]

    async def test_a_charged_draft_keeps_its_line_after_the_grant_closes(
        self, db_session, charging
    ):
        draft = await _draft_pr(
            db_session, charging, grant_budget_item_id=charging["line"]
        )
        grant = await db_session.get(GrantApplication, charging["gear_grant"])
        grant.application_status = ApplicationStatus.CLOSED
        await db_session.flush()

        updated = await FinanceService(db_session).update_purchase_request(
            draft.id,
            charging["org_id"],
            grant_budget_item_id=charging["line"],
            title="Gloves, size L",
        )
        assert updated.title == "Gloves, size L"
        assert updated.grant_budget_item_id == charging["line"]

    async def test_submitting_a_draft_after_its_grant_closed_is_refused(
        self, db_session, charging
    ):
        """Submitting a draft is new spending (the rule department budgets
        follow), so a draft saved while the grant was open cannot go into
        approval once the grant is closed."""
        line = charging["line"]
        pr = await _draft_pr(db_session, charging, grant_budget_item_id=line)
        cr = CheckRequest(
            organization_id=charging["org_id"],
            fiscal_year_id=charging["year"],
            request_number=f"CK-2026-{uuid.uuid4().hex[:6]}",
            requested_by=charging["member"].id,
            payee_name="Vendor",
            amount=D("50.00"),
            status=CheckRequestStatus.DRAFT,
            grant_budget_item_id=line,
        )
        er = ExpenseReport(
            organization_id=charging["org_id"],
            fiscal_year_id=charging["year"],
            report_number=f"ER-2026-{uuid.uuid4().hex[:6]}",
            submitted_by=charging["member"].id,
            title="Parts run",
            total_amount=D("30.00"),
            status=ExpenseReportStatus.DRAFT,
        )
        db_session.add_all([cr, er])
        await db_session.flush()
        db_session.add_all(
            [
                ExpenseLineItem(
                    expense_report_id=er.id,
                    description="Fuel",
                    amount=D("10.00"),
                    date_incurred=datetime.now(timezone.utc),
                ),
                ExpenseLineItem(
                    expense_report_id=er.id,
                    grant_budget_item_id=line,
                    description="Parts",
                    amount=D("20.00"),
                    date_incurred=datetime.now(timezone.utc),
                ),
            ]
        )
        grant = await db_session.get(GrantApplication, charging["gear_grant"])
        grant.application_status = ApplicationStatus.CLOSED
        await db_session.flush()

        service = FinanceService(db_session)
        refusal = "Turnout Gear Grant is closed and cannot take new charges"
        with pytest.raises(ValueError, match=refusal):
            await service.submit_purchase_request(pr.id, charging["org_id"])
        with pytest.raises(ValueError, match=refusal):
            await service.submit_check_request(cr.id, charging["org_id"])
        with pytest.raises(ValueError, match=refusal):
            await service.submit_expense_report(er.id, charging["org_id"])

    async def test_check_request_and_expense_line_can_charge_a_grant_line(
        self, db_session, charging
    ):
        async with _client(db_session, charging["member"]) as client:
            check = await client.post(
                "/finance/check-requests",
                json={
                    "fiscalYearId": charging["year"],
                    "payeeName": "Glove shop",
                    "amount": "80.00",
                    "grantBudgetItemId": charging["line"],
                },
            )
            report = await client.post(
                "/finance/expense-reports",
                json={
                    "fiscalYearId": charging["year"],
                    "title": "Trip",
                    "lineItems": [
                        {
                            "description": "Fuel",
                            "amount": "20.00",
                            "dateIncurred": "2026-03-01T00:00:00Z",
                            "grantBudgetItemId": charging["line"],
                        }
                    ],
                },
            )
        assert check.status_code == 201, check.text
        assert check.json()["grantBudgetItemId"] == charging["line"]
        assert report.status_code == 201, report.text
        (line,) = report.json()["lineItems"]
        assert line["grantBudgetItemId"] == charging["line"]

        async with _client(db_session, charging["treasurer"]) as client:
            check_detail = (
                await client.get(f"/finance/check-requests/{check.json()['id']}")
            ).json()
            report_detail = (
                await client.get(f"/finance/expense-reports/{report.json()['id']}")
            ).json()
        assert check_detail["grantTitle"] == "Turnout Gear Grant"
        assert check_detail["grantLineName"] == "Line 0"
        (detail_line,) = report_detail["lineItems"]
        assert detail_line["grantTitle"] == "Turnout Gear Grant"
        assert detail_line["grantLineName"] == "Line 0"

    async def test_expense_line_update_checks_the_single_charge_rule(
        self, db_session, charging
    ):
        service = FinanceService(db_session)
        report = await service.create_expense_report(
            charging["org_id"],
            charging["member"].id,
            line_items=[
                {
                    "description": "Fuel",
                    "amount": D("20.00"),
                    "date_incurred": datetime(2026, 3, 1, tzinfo=timezone.utc),
                    "budget_id": charging["budget"],
                }
            ],
            fiscal_year_id=charging["year"],
            title="Trip",
        )
        (line,) = report.line_items
        with pytest.raises(ValueError, match="not both"):
            await service.update_expense_line_item(
                report.id,
                line.id,
                charging["org_id"],
                grant_budget_item_id=charging["line"],
            )
        moved = await service.update_expense_line_item(
            report.id,
            line.id,
            charging["org_id"],
            budget_id=None,
            grant_budget_item_id=charging["line"],
        )
        assert moved.grant_budget_item_id == charging["line"]

    async def test_reimbursement_report_line_copies_the_grant_charge(
        self, db_session, charging
    ):
        pr = await _draft_pr(
            db_session, charging, grant_budget_item_id=charging["line"]
        )
        pr.status = PurchaseRequestStatus.APPROVED
        await db_session.flush()

        report = await FinanceService(db_session).create_reimbursement_report(
            pr.id,
            charging["org_id"],
            charging["member"].id,
            requester_scope=None,
        )
        (line,) = report.line_items
        assert line.grant_budget_item_id == charging["line"]
        assert line.budget_id is None

    async def test_grant_lines_picker_shows_names_only_to_a_requester(
        self, db_session, charging
    ):
        async with _client(db_session, charging["member"]) as client:
            resp = await client.get("/finance/grant-lines")
        assert resp.status_code == 200, resp.text
        options = resp.json()
        for option in options:
            assert set(option) == {"grantId", "grantTitle", "lines"}
            for line in option["lines"]:
                assert set(line) == {"id", "name", "category"}
        assert [o["grantId"] for o in options] == [
            charging["alpha_grant"],
            charging["gear_grant"],
        ]
        gear = options[1]
        assert gear["grantTitle"] == "Turnout Gear Grant"
        assert gear["lines"] == [
            {
                "id": charging["unnamed_line"],
                "name": "Training",
                "category": "training",
            },
            {"id": charging["line"], "name": "Line 0", "category": "equipment"},
        ]
        offered = {line["id"] for o in options for line in o["lines"]}
        assert charging["denied_line"] not in offered
        assert charging["closed_line"] not in offered
        assert charging["their_line"] not in offered

        async with _client(db_session, charging["bystander"]) as client:
            refused = await client.get("/finance/grant-lines")
        assert refused.status_code == 403

    async def test_deleting_a_charged_grant_line_is_refused_with_a_message(
        self, db_session, charging
    ):
        await _draft_pr(db_session, charging, grant_budget_item_id=charging["line"])
        async with _grants_client(db_session, charging["treasurer"]) as client:
            refused = await client.delete(f"/grants/budget-items/{charging['line']}")
            allowed = await client.delete(
                f"/grants/budget-items/{charging['alpha_line']}"
            )
        assert refused.status_code == 409, refused.text
        # Cancelled, denied and withdrawn documents keep their line, so the
        # message must not send the manager off to cancel them.
        assert refused.json()["detail"] == (
            "Finance documents, including closed ones, are charged to this "
            "grant line, so it cannot be deleted."
        )
        assert await db_session.get(GrantBudgetItem, charging["line"]) is not None
        assert allowed.status_code == 200, allowed.text


async def _line(db, line_id: str) -> GrantBudgetItem:
    line = await db.get(GrantBudgetItem, line_id, populate_existing=True)
    assert line is not None
    return line


async def _pending_pr(db, charging, amount="80.00", **charge) -> PurchaseRequest:
    pr = await _draft_pr(db, charging, **charge)
    pr.estimated_amount = D(amount)
    pr.status = PurchaseRequestStatus.PENDING_APPROVAL
    await db.flush()
    return pr


async def _pending_check(db, charging, amount="50.00", **charge) -> CheckRequest:
    cr = CheckRequest(
        organization_id=charging["org_id"],
        fiscal_year_id=charging["year"],
        request_number=f"CK-2026-{uuid.uuid4().hex[:6]}",
        requested_by=charging["member"].id,
        payee_name="Vendor",
        amount=D(amount),
        status=CheckRequestStatus.PENDING_APPROVAL,
        **charge,
    )
    db.add(cr)
    await db.flush()
    return cr


async def _pending_report(db, charging, lines, **fields) -> ExpenseReport:
    report = ExpenseReport(
        organization_id=charging["org_id"],
        fiscal_year_id=charging["year"],
        report_number=f"ER-2026-{uuid.uuid4().hex[:6]}",
        submitted_by=charging["member"].id,
        title="Parts run",
        total_amount=sum((D(a) for _, a in lines), D(0)),
        status=ExpenseReportStatus.PENDING_APPROVAL,
        late_acknowledged_at=datetime.now(timezone.utc),
        **fields,
    )
    db.add(report)
    await db.flush()
    for line_id, amount in lines:
        db.add(
            ExpenseLineItem(
                expense_report_id=report.id,
                grant_budget_item_id=line_id,
                description="Parts",
                amount=D(amount),
                date_incurred=datetime.now(timezone.utc),
            )
        )
    await db.flush()
    return report


async def _approve(db, charging, kind, entity_id) -> bool:
    return await FinanceService(db)._finalize_approval(
        kind, entity_id, charging["treasurer"].id, charging["org_id"]
    )


@pytest.mark.integration
class TestReservation:
    async def test_pr_approval_reserves_its_estimate(self, db_session, charging):
        pr = await _pending_pr(
            db_session, charging, grant_budget_item_id=charging["line"]
        )
        assert await _approve(
            db_session, charging, ApprovalEntityType.PURCHASE_REQUEST, pr.id
        )
        line = await _line(db_session, charging["line"])
        assert line.amount_committed == D("80.00")
        assert line.amount_remaining == D("520.00")
        assert line.amount_spent == D("0")

    async def test_pr_denial_reserves_nothing(self, db_session, charging):
        pr = await _pending_pr(
            db_session, charging, grant_budget_item_id=charging["line"]
        )
        await FinanceService(db_session)._finalize_denial(
            ApprovalEntityType.PURCHASE_REQUEST,
            pr.id,
            charging["treasurer"].id,
            "No",
            charging["org_id"],
        )
        line = await _line(db_session, charging["line"])
        assert line.amount_committed == D("0")
        assert line.amount_remaining == D("600")

    async def test_cancelling_an_approved_pr_releases_the_reservation(
        self, db_session, charging
    ):
        pr = await _pending_pr(
            db_session, charging, grant_budget_item_id=charging["line"]
        )
        await _approve(db_session, charging, ApprovalEntityType.PURCHASE_REQUEST, pr.id)
        await FinanceService(db_session).cancel_purchase_request(
            pr.id, charging["org_id"]
        )
        line = await _line(db_session, charging["line"])
        assert line.amount_committed == D("0")
        assert line.amount_remaining == D("600")

    async def test_cancelling_an_unapproved_pr_releases_nothing(
        self, db_session, charging
    ):
        line = await _line(db_session, charging["line"])
        line.amount_committed = D("30")
        line.amount_remaining = D("570")
        pr = await _pending_pr(
            db_session, charging, grant_budget_item_id=charging["line"]
        )
        await FinanceService(db_session).cancel_purchase_request(
            pr.id, charging["org_id"]
        )
        line = await _line(db_session, charging["line"])
        assert line.amount_committed == D("30")

    async def test_check_request_approval_reserves_and_cancel_releases(
        self, db_session, charging
    ):
        cr = await _pending_check(
            db_session, charging, grant_budget_item_id=charging["line"]
        )
        await _approve(db_session, charging, ApprovalEntityType.CHECK_REQUEST, cr.id)
        line = await _line(db_session, charging["line"])
        assert line.amount_committed == D("50.00")
        assert line.amount_remaining == D("550.00")

        await FinanceService(db_session).cancel_check_request(cr.id, charging["org_id"])
        line = await _line(db_session, charging["line"])
        assert line.amount_committed == D("0")
        assert line.amount_remaining == D("600")

    async def test_cancelling_an_unapproved_check_releases_nothing(
        self, db_session, charging
    ):
        line = await _line(db_session, charging["line"])
        line.amount_committed = D("30")
        cr = await _pending_check(
            db_session, charging, grant_budget_item_id=charging["line"]
        )
        await FinanceService(db_session).cancel_check_request(cr.id, charging["org_id"])
        line = await _line(db_session, charging["line"])
        assert line.amount_committed == D("30")

    async def test_expense_report_approval_reserves_each_grant_line_and_cancel_releases(
        self, db_session, charging
    ):
        report = await _pending_report(
            db_session,
            charging,
            [
                (charging["line"], "40.00"),
                (charging["unnamed_line"], "25.00"),
                (charging["line"], "10.00"),
            ],
        )
        await _approve(
            db_session, charging, ApprovalEntityType.EXPENSE_REPORT, report.id
        )
        gear = await _line(db_session, charging["line"])
        other = await _line(db_session, charging["unnamed_line"])
        assert (gear.amount_committed, gear.amount_remaining) == (D("50"), D("550"))
        assert (other.amount_committed, other.amount_remaining) == (D("25"), D("375"))

        await FinanceService(db_session).cancel_expense_report(
            report.id, charging["org_id"]
        )
        gear = await _line(db_session, charging["line"])
        other = await _line(db_session, charging["unnamed_line"])
        assert (gear.amount_committed, gear.amount_remaining) == (D("0"), D("600"))
        assert (other.amount_committed, other.amount_remaining) == (D("0"), D("400"))

    async def test_reimbursement_report_approval_does_not_reserve_twice(
        self, db_session, charging
    ):
        pr = await _pending_pr(
            db_session, charging, grant_budget_item_id=charging["line"]
        )
        await _approve(db_session, charging, ApprovalEntityType.PURCHASE_REQUEST, pr.id)
        report = await _pending_report(
            db_session,
            charging,
            [(charging["line"], "80.00")],
            purchase_request_id=pr.id,
        )
        await _approve(
            db_session, charging, ApprovalEntityType.EXPENSE_REPORT, report.id
        )
        line = await _line(db_session, charging["line"])
        assert line.amount_committed == D("80.00")

    async def test_approval_over_the_grant_line_still_approves(
        self, db_session, charging
    ):
        pr = await _pending_pr(
            db_session, charging, "700.00", grant_budget_item_id=charging["line"]
        )
        assert await _approve(
            db_session, charging, ApprovalEntityType.PURCHASE_REQUEST, pr.id
        )
        await db_session.refresh(pr)
        assert pr.status == PurchaseRequestStatus.APPROVED
        line = await _line(db_session, charging["line"])
        assert line.amount_committed == D("700.00")
        assert line.amount_remaining == D("-100.00")


# ============================================
# Payment spends the grant; void undoes it
# ============================================

EXPENSE_LINE = FinanceEntityType.EXPENSE_LINE
CHECK = FinanceEntityType.CHECK_REQUEST


async def _receipt(db, charging) -> str:
    doc = Document(
        organization_id=charging["org_id"], name="Receipt", file_name="r.pdf"
    )
    db.add(doc)
    await db.flush()
    return doc.id


async def _approved_pr(db, charging, amount="80.00", **fields) -> PurchaseRequest:
    pr = await _pending_pr(
        db,
        charging,
        amount,
        grant_budget_item_id=charging["line"],
        receipt_document_id=await _receipt(db, charging),
        vendor="Glove Shop",
        **fields,
    )
    assert await _approve(db, charging, ApprovalEntityType.PURCHASE_REQUEST, pr.id)
    return pr


async def _approved_check(db, charging, amount="50.00", **fields) -> CheckRequest:
    cr = await _pending_check(
        db,
        charging,
        amount,
        grant_budget_item_id=charging["line"],
        receipt_document_id=await _receipt(db, charging),
        **fields,
    )
    assert await _approve(db, charging, ApprovalEntityType.CHECK_REQUEST, cr.id)
    return cr


async def _expenditures(db, line_id: str) -> list[GrantExpenditure]:
    result = await db.execute(
        select(GrantExpenditure)
        .where(GrantExpenditure.budget_item_id == line_id)
        .execution_options(populate_existing=True)
    )
    return list(result.scalars().all())


async def _set_timezone(db, org_id: str, name: str) -> None:
    await db.execute(
        text("UPDATE organizations SET timezone = :tz WHERE id = :org"),
        {"tz": name, "org": org_id},
    )


async def _reimbursement(db, charging) -> tuple[PurchaseRequest, ExpenseReport]:
    """An approved purchase the member paid for, claimed back on an approved
    report, as the reimbursement flow leaves them before the check."""
    pr = await _approved_pr(db, charging)
    report = await FinanceService(db).create_reimbursement_report(
        pr.id, charging["org_id"], charging["member"].id, requester_scope=None
    )
    report.status = ExpenseReportStatus.APPROVED
    await db.flush()
    return pr, report


async def _reimbursement_check(db, charging, report) -> CheckRequest:
    cr = CheckRequest(
        organization_id=charging["org_id"],
        fiscal_year_id=charging["year"],
        request_number=f"CK-2026-{uuid.uuid4().hex[:6]}",
        requested_by=charging["member"].id,
        payee_name="Member",
        amount=D(str(report.total_amount)),
        expense_report_id=report.id,
        status=CheckRequestStatus.APPROVED,
    )
    db.add(cr)
    await db.flush()
    return cr


@pytest.mark.integration
class TestPayment:
    async def test_mark_paid_releases_and_writes_one_linked_expenditure(
        self, db_session, charging
    ):
        pr = await _approved_pr(db_session, charging)
        paid = await FinanceService(db_session).mark_pr_paid(
            pr.id, charging["org_id"], acted_by=charging["treasurer"].id
        )
        line = await _line(db_session, charging["line"])
        assert (line.amount_committed, line.amount_spent) == (D("0"), D("80.00"))
        assert line.amount_remaining == D("520.00")
        (row,) = await _expenditures(db_session, charging["line"])
        assert row.source == "finance"
        assert row.finance_entity_type == PR
        assert row.finance_entity_id == pr.id
        assert row.created_by == charging["treasurer"].id
        assert row.amount == D("80.00")
        assert row.description == "Gloves"
        assert row.vendor == "Glove Shop"
        assert row.payment_method == "purchase request"
        assert row.expenditure_date == local_date(paid.paid_at, timezone_named("UTC"))
        assert paid._grant_warnings == []

    async def test_mark_paid_twice_spends_the_grant_once(self, db_session, charging):
        pr = await _approved_pr(db_session, charging)
        service = FinanceService(db_session)
        await service.mark_pr_paid(
            pr.id, charging["org_id"], acted_by=charging["treasurer"].id
        )
        with pytest.raises(ValueError, match="cannot be marked as paid"):
            await service.mark_pr_paid(
                pr.id, charging["org_id"], acted_by=charging["treasurer"].id
            )
        assert len(await _expenditures(db_session, charging["line"])) == 1
        line = await _line(db_session, charging["line"])
        assert line.amount_spent == D("80.00")

    async def test_record_is_idempotent_under_a_replayed_spend_call(
        self, db_session, charging
    ):
        pr = await _approved_pr(db_session, charging)
        await FinanceService(db_session).mark_pr_paid(
            pr.id, charging["org_id"], acted_by=charging["treasurer"].id
        )
        (first,) = await _expenditures(db_session, charging["line"])
        again = await grant_charges.record_finance_spend(
            db_session,
            charging["org_id"],
            **_spend(charging["line"], pr.id, "80.00"),
        )
        assert again.id == first.id
        assert len(await _expenditures(db_session, charging["line"])) == 1
        line = await _line(db_session, charging["line"])
        assert line.amount_spent == D("80.00")

    async def test_paying_more_than_the_estimate_spends_the_actual(
        self, db_session, charging
    ):
        pr = await _approved_pr(db_session, charging)
        await FinanceService(db_session).mark_pr_paid(
            pr.id,
            charging["org_id"],
            actual_amount=D("88.00"),
            acted_by=charging["treasurer"].id,
        )
        line = await _line(db_session, charging["line"])
        assert (line.amount_committed, line.amount_spent) == (D("0"), D("88.00"))
        assert line.amount_remaining == D("512.00")
        (row,) = await _expenditures(db_session, charging["line"])
        assert row.amount == D("88.00")

    async def test_issuing_a_grant_check_spends_and_voiding_removes_it(
        self, db_session, charging
    ):
        cr = await _approved_check(db_session, charging)
        service = FinanceService(db_session)
        issued = await service.issue_check(
            cr.id, charging["org_id"], "1001", acted_by=charging["treasurer"].id
        )
        line = await _line(db_session, charging["line"])
        assert (line.amount_committed, line.amount_spent) == (D("0"), D("50.00"))
        (row,) = await _expenditures(db_session, charging["line"])
        assert (row.finance_entity_type, row.finance_entity_id) == (CHECK, cr.id)
        assert row.invoice_number == "1001"
        assert row.vendor == "Vendor"
        assert row.payment_method == "check"
        assert row.description == "Check to Vendor"
        assert row.created_by == charging["treasurer"].id
        assert issued._grant_warnings == []

        await service.void_check(cr.id, charging["org_id"])
        assert await _expenditures(db_session, charging["line"]) == []
        line = await _line(db_session, charging["line"])
        assert (line.amount_committed, line.amount_spent) == (D("0"), D("0"))
        assert line.amount_remaining == D("600")

    async def test_backdated_check_dates_the_expenditure_on_the_check_date(
        self, db_session, charging
    ):
        await _set_timezone(db_session, charging["org_id"], "America/Los_Angeles")
        cr = await _approved_check(db_session, charging)
        await FinanceService(db_session).issue_check(
            cr.id,
            charging["org_id"],
            "1002",
            check_date=THREE_DAYS_AGO,
            acted_by=charging["treasurer"].id,
        )
        (row,) = await _expenditures(db_session, charging["line"])
        assert row.expenditure_date == THREE_DAYS_AGO.date() - timedelta(days=1)

    async def test_expense_report_payment_writes_one_expenditure_per_grant_line(
        self, db_session, charging
    ):
        report = await _pending_report(
            db_session,
            charging,
            [
                (charging["line"], "40.00"),
                (charging["unnamed_line"], "25.00"),
                (charging["line"], "10.00"),
            ],
        )
        await _approve(
            db_session, charging, ApprovalEntityType.EXPENSE_REPORT, report.id
        )
        paid = await FinanceService(db_session).mark_expense_paid(
            report.id, charging["org_id"], "ach", acted_by=charging["treasurer"].id
        )
        gear = await _line(db_session, charging["line"])
        other = await _line(db_session, charging["unnamed_line"])
        assert (gear.amount_committed, gear.amount_spent) == (D("0"), D("50.00"))
        assert (other.amount_committed, other.amount_spent) == (D("0"), D("25.00"))
        rows = await _expenditures(db_session, charging["line"]) + (
            await _expenditures(db_session, charging["unnamed_line"])
        )
        item_ids = {item.id for item in paid.line_items}
        assert len(rows) == 3
        assert {row.finance_entity_id for row in rows} == item_ids
        assert {row.finance_entity_type for row in rows} == {EXPENSE_LINE}
        assert {row.payment_method for row in rows} == {"ach"}
        assert {row.description for row in rows} == {"Parts"}
        assert {row.created_by for row in rows} == {charging["treasurer"].id}
        assert paid._grant_warnings == []

    async def test_reimbursement_settlement_releases_the_pr_and_keys_spend_to_the_line(
        self, db_session, charging
    ):
        pr, report = await _reimbursement(db_session, charging)
        cr = await _reimbursement_check(db_session, charging, report)
        await FinanceService(db_session).issue_check(
            cr.id, charging["org_id"], "2001", acted_by=charging["treasurer"].id
        )
        line = await _line(db_session, charging["line"])
        assert (line.amount_committed, line.amount_spent) == (D("0"), D("80.00"))
        (row,) = await _expenditures(db_session, charging["line"])
        (item,) = report.line_items
        assert (row.finance_entity_type, row.finance_entity_id) == (
            EXPENSE_LINE,
            item.id,
        )
        assert row.payment_method == "check"
        await db_session.refresh(pr)
        assert pr.status == PurchaseRequestStatus.REIMBURSED

    async def test_voiding_a_reimbursement_check_removes_spend_and_re_reserves_the_pr(
        self, db_session, charging
    ):
        pr, report = await _reimbursement(db_session, charging)
        cr = await _reimbursement_check(db_session, charging, report)
        service = FinanceService(db_session)
        await service.issue_check(
            cr.id, charging["org_id"], "2002", acted_by=charging["treasurer"].id
        )
        await service.void_check(cr.id, charging["org_id"])
        assert await _expenditures(db_session, charging["line"]) == []
        line = await _line(db_session, charging["line"])
        assert (line.amount_committed, line.amount_spent) == (D("80.00"), D("0"))
        assert line.amount_remaining == D("520.00")
        await db_session.refresh(pr)
        assert pr.status == PurchaseRequestStatus.APPROVED
        await db_session.refresh(report)
        assert report.status == ExpenseReportStatus.APPROVED

    async def test_paying_after_the_grant_closed_still_records_the_spend(
        self, db_session, charging
    ):
        pr = await _approved_pr(db_session, charging)
        grant = await db_session.get(GrantApplication, charging["gear_grant"])
        grant.application_status = ApplicationStatus.CLOSED
        await db_session.flush()
        await FinanceService(db_session).mark_pr_paid(
            pr.id, charging["org_id"], acted_by=charging["treasurer"].id
        )
        (row,) = await _expenditures(db_session, charging["line"])
        assert row.amount == D("80.00")
        line = await _line(db_session, charging["line"])
        assert (line.amount_committed, line.amount_spent) == (D("0"), D("80.00"))

    async def test_payment_with_long_purpose_and_300_char_payee_records_the_spend(
        self, db_session, charging
    ):
        payee = "P" * 300
        cr = await _approved_check(db_session, charging, purpose="x" * 900)
        cr.payee_name = payee
        await db_session.flush()
        issued = await FinanceService(db_session).issue_check(
            cr.id, charging["org_id"], "1003", acted_by=charging["treasurer"].id
        )
        assert issued.status == CheckRequestStatus.ISSUED
        (row,) = await _expenditures(db_session, charging["line"])
        assert len(row.description) == 500
        assert row.vendor == payee
        assert GrantExpenditureResponse.model_validate(row).vendor == payee

    async def test_overspending_payment_returns_warnings(self, db_session, charging):
        pr = await _approved_pr(db_session, charging, "650.00")
        paid = await FinanceService(db_session).mark_pr_paid(
            pr.id, charging["org_id"], acted_by=charging["treasurer"].id
        )
        assert len(paid._grant_warnings) == 1
        assert "Line 0" in paid._grant_warnings[0]


async def _committed_reports_in_reversed_order() -> dict[str, Any]:
    """Two approved reports charging lines A and B, one listing A first and
    the other B first, committed so separate sessions can contend for them."""
    setup = database_manager.session_factory()
    try:
        org_id = await _dept_org(setup, f"{RACE_SLUG_PREFIX}settle")
        member = await _user(setup, org_id, "settler", [])
        year = _year(org_id, "FY2026", FiscalYearStatus.ACTIVE, member.id, 2026)
        setup.add(year)
        await setup.flush()
        _, (line_a, line_b) = await _grant(setup, org_id, budgets=("600", "600"))
        line_a.amount_committed = line_b.amount_committed = D("20.00")
        line_a.amount_remaining = line_b.amount_remaining = D("580.00")
        start = datetime(2026, 3, 1, tzinfo=timezone.utc)
        report_ids = []
        for order in ((line_a, line_b), (line_b, line_a)):
            report = ExpenseReport(
                organization_id=org_id,
                fiscal_year_id=year.id,
                report_number=f"ER-2026-{uuid.uuid4().hex[:6]}",
                submitted_by=member.id,
                title="Parts run",
                total_amount=D("20.00"),
                status=ExpenseReportStatus.APPROVED,
                budget_committed_at=start,
            )
            setup.add(report)
            await setup.flush()
            for position, line in enumerate(order):
                setup.add(
                    ExpenseLineItem(
                        expense_report_id=report.id,
                        grant_budget_item_id=line.id,
                        description="Parts",
                        amount=D("10.00"),
                        date_incurred=start,
                        created_at=start + timedelta(minutes=position),
                    )
                )
            report_ids.append(report.id)
        await setup.flush()
        ids = {
            "org_id": org_id,
            "reports": report_ids,
            "lines": (line_a.id, line_b.id),
        }
        await setup.commit()
    finally:
        await setup.close()
    return ids


async def _remove_committed_reports(org_id: str) -> None:
    cleanup = database_manager.session_factory()
    try:
        for statement in (
            "DELETE FROM expense_line_items WHERE expense_report_id IN "
            "(SELECT id FROM expense_reports WHERE organization_id = :org)",
            "DELETE FROM expense_reports WHERE organization_id = :org",
            "DELETE FROM fiscal_years WHERE organization_id = :org",
            "DELETE FROM users WHERE organization_id = :org",
        ):
            await cleanup.execute(text(statement), {"org": org_id})
        await cleanup.commit()
    finally:
        await cleanup.close()
    await _remove_committed(org_id)


@pytest.mark.integration
@pytest.mark.usefixtures("_race_orgs")
async def test_concurrent_settlements_in_reversed_line_order_do_not_deadlock():
    """Each report writes its lines in creation order, A then B for one and B
    then A for the other; without locking both lines up front in id order,
    each payment holds the line the other is waiting for."""
    setup = await _committed_reports_in_reversed_order()
    org_id = setup["org_id"]

    async def settle(report_id: str) -> None:
        session = database_manager.session_factory()
        try:
            await FinanceService(session).mark_expense_paid(report_id, org_id, "check")
            await session.commit()
        finally:
            await session.close()

    try:
        await asyncio.gather(*(settle(report_id) for report_id in setup["reports"]))
        reader = database_manager.session_factory()
        try:
            totals = (
                await reader.execute(
                    select(
                        GrantBudgetItem.amount_spent, GrantBudgetItem.amount_committed
                    ).where(GrantBudgetItem.id.in_(setup["lines"]))
                )
            ).all()
            statuses = (
                await reader.scalars(
                    select(ExpenseReport.status).where(
                        ExpenseReport.id.in_(setup["reports"])
                    )
                )
            ).all()
        finally:
            await reader.close()
        assert sorted(totals) == [(D("20.00"), D("0")), (D("20.00"), D("0"))]
        assert set(statuses) == {ExpenseReportStatus.PAID}
    finally:
        await _remove_committed_reports(org_id)


# ============================================
# Overspend warnings for approvers and the treasurer
# ============================================


async def _small_grant(db, charging, awarded="100", budgets=("100",)) -> list[str]:
    _, lines = await _grant(db, charging["org_id"], awarded=awarded, budgets=budgets)
    return [line.id for line in lines]


async def _chain_waiting_on(db, charging, kind, entity_id, amount) -> None:
    service = FinanceService(db)
    chain = await service.create_approval_chain(
        org_id=charging["org_id"],
        created_by=charging["treasurer"].id,
        name="Treasurer approves",
        applies_to=kind,
        is_default=True,
        steps=[
            {
                "step_order": 1,
                "name": "Treasurer",
                "step_type": ApprovalStepType.APPROVAL,
                "approver_type": ApproverType.PERMISSION,
                "approver_value": "finance.approve",
            }
        ],
    )
    await service.create_approval_records(
        chain, kind, entity_id, amount, charging["member"].id
    )


async def _approved_purchase_on(db, charging, line_id, amount) -> PurchaseRequest:
    pr = await _pending_pr(
        db,
        charging,
        amount,
        grant_budget_item_id=line_id,
        receipt_document_id=await _receipt(db, charging),
    )
    assert await _approve(db, charging, ApprovalEntityType.PURCHASE_REQUEST, pr.id)
    return pr


@pytest.mark.integration
class TestWarnings:
    async def test_pending_approval_row_carries_grant_warning_when_it_would_go_over(
        self, db_session, charging
    ):
        pr = await _pending_pr(
            db_session, charging, "650.00", grant_budget_item_id=charging["line"]
        )
        await _chain_waiting_on(
            db_session, charging, ApprovalEntityType.PURCHASE_REQUEST, pr.id, 650.00
        )
        pending = await FinanceService(db_session).get_pending_approvals(
            charging["treasurer"], charging["org_id"]
        )
        (row,) = [a for a in pending if a["entity_id"] == pr.id]
        assert row["grant_warnings"] == [
            "Budget line “Line 0” would be $50.00 over its $600.00 budget."
        ]

    async def test_pending_approval_row_has_no_warning_when_it_fits(
        self, db_session, charging
    ):
        pr = await _pending_pr(
            db_session, charging, grant_budget_item_id=charging["line"]
        )
        await _chain_waiting_on(
            db_session, charging, ApprovalEntityType.PURCHASE_REQUEST, pr.id, 80.00
        )
        pending = await FinanceService(db_session).get_pending_approvals(
            charging["treasurer"], charging["org_id"]
        )
        (row,) = [a for a in pending if a["entity_id"] == pr.id]
        assert row["grant_warnings"] == []

    async def test_multi_line_expense_report_warns_when_its_lines_together_pass_the_award(
        self, db_session, charging
    ):
        first, second = await _small_grant(
            db_session, charging, awarded="500", budgets=("400", "400")
        )
        report = await _pending_report(
            db_session, charging, [(first, "300.00"), (second, "300.00")]
        )
        rows = await FinanceService(db_session).get_unrouted_approvals(
            charging["org_id"]
        )
        (row,) = [r for r in rows if r["entity_id"] == report.id]
        assert row["grant_warnings"] == [
            "Spending and reservations on this grant would be $100.00 over the "
            "$500.00 awarded."
        ]

    async def test_reimbursement_report_preview_does_not_count_the_purchase_twice(
        self, db_session, charging
    ):
        (line_id,) = await _small_grant(db_session, charging)
        pr = await _approved_purchase_on(db_session, charging, line_id, "80.00")
        report = await _pending_report(
            db_session, charging, [(line_id, "80.00")], purchase_request_id=pr.id
        )
        rows = await FinanceService(db_session).get_unrouted_approvals(
            charging["org_id"]
        )
        (row,) = [r for r in rows if r["entity_id"] == report.id]
        assert row["grant_warnings"] == []
        async with _client(db_session, charging["treasurer"]) as client:
            detail = await client.get(f"/finance/expense-reports/{report.id}")
        assert detail.status_code == 200, detail.text
        assert detail.json()["grantWarnings"] == []

    async def test_approved_reimbursement_report_warns_for_spend_beyond_the_purchase(
        self, db_session, charging
    ):
        (line_id,) = await _small_grant(db_session, charging)
        pr = await _approved_purchase_on(db_session, charging, line_id, "80.00")
        report = await _pending_report(
            db_session, charging, [(line_id, "120.00")], purchase_request_id=pr.id
        )
        report.status = ExpenseReportStatus.APPROVED
        await db_session.flush()
        async with _client(db_session, charging["treasurer"]) as client:
            detail = await client.get(f"/finance/expense-reports/{report.id}")
        assert detail.status_code == 200, detail.text
        assert (
            "Spending and reservations on this grant would be $20.00 over the "
            "$100.00 awarded."
        ) in detail.json()["grantWarnings"]

    async def test_reimbursement_check_warns_with_its_reports_grant_charges(
        self, db_session, charging
    ):
        (line_id,) = await _small_grant(db_session, charging)
        pr = await _approved_purchase_on(db_session, charging, line_id, "80.00")
        report = await _pending_report(
            db_session, charging, [(line_id, "120.00")], purchase_request_id=pr.id
        )
        report.status = ExpenseReportStatus.APPROVED
        await db_session.flush()
        cr = await _reimbursement_check(db_session, charging, report)
        async with _client(db_session, charging["treasurer"]) as client:
            report_detail = await client.get(f"/finance/expense-reports/{report.id}")
            check_detail = await client.get(f"/finance/check-requests/{cr.id}")
        assert check_detail.status_code == 200, check_detail.text
        warnings = check_detail.json()["grantWarnings"]
        assert (
            "Spending and reservations on this grant would be $20.00 over the "
            "$100.00 awarded."
        ) in warnings
        assert warnings == report_detail.json()["grantWarnings"]

    async def test_mark_paid_response_carries_the_overspend_warning(
        self, db_session, charging
    ):
        pr = await _approved_pr(db_session, charging, "650.00")
        async with _client(db_session, charging["treasurer"]) as client:
            resp = await client.post(f"/finance/purchase-requests/{pr.id}/mark-paid")
        assert resp.status_code == 200, resp.text
        assert resp.json()["grantWarnings"] == [
            "Budget line “Line 0” would be $50.00 over its $600.00 budget."
        ]

    async def test_approved_pr_detail_warns_the_treasurer_before_payment(
        self, db_session, charging
    ):
        pr = await _approved_pr(db_session, charging, "650.00")
        async with _client(db_session, charging["treasurer"]) as client:
            detail = await client.get(f"/finance/purchase-requests/{pr.id}")
        assert detail.status_code == 200, detail.text
        assert detail.json()["grantWarnings"] == [
            "Budget line “Line 0” would be $50.00 over its $600.00 budget."
        ]

    async def test_issue_check_and_mark_expense_paid_responses_carry_warnings(
        self, db_session, charging
    ):
        (line_id,) = await _small_grant(db_session, charging)
        over_award = (
            "Spending and reservations on this grant would be $20.00 over the "
            "$100.00 awarded."
        )
        check_pr = await _approved_purchase_on(db_session, charging, line_id, "80.00")
        by_check = await _pending_report(
            db_session, charging, [(line_id, "120.00")], purchase_request_id=check_pr.id
        )
        by_check.status = ExpenseReportStatus.APPROVED
        await db_session.flush()
        cr = await _reimbursement_check(db_session, charging, by_check)
        async with _client(db_session, charging["treasurer"]) as client:
            issued = await client.post(
                f"/finance/check-requests/{cr.id}/issue", params={"check_number": "9"}
            )
        assert issued.status_code == 200, issued.text
        assert over_award in issued.json()["grantWarnings"]

        (other_line,) = await _small_grant(db_session, charging)
        report = await _pending_report(db_session, charging, [(other_line, "120.00")])
        assert await _approve(
            db_session, charging, ApprovalEntityType.EXPENSE_REPORT, report.id
        )
        async with _client(db_session, charging["treasurer"]) as client:
            paid = await client.post(f"/finance/expense-reports/{report.id}/mark-paid")
        assert paid.status_code == 200, paid.text
        assert over_award in paid.json()["grantWarnings"]


async def _finance_row(db, charging, entity_type, entity_id, amount="100"):
    row = await grant_charges.record_finance_spend(
        db,
        charging["org_id"],
        **{**_spend(charging["line"], entity_id, amount), "entity_type": entity_type},
    )
    await db.flush()
    return row


@pytest.mark.integration
class TestGrantSideOfFinanceSpending:
    """The grant page shows Finance's rows read-only; hand entry is Finance's."""

    BODY = {"description": "Hoses", "amount": 50, "expenditureDate": "2026-10-15"}

    async def test_fundraising_manager_alone_cannot_record_spending(
        self, db_session, charging
    ):
        pos = await _position(
            db_session, charging["org_id"], "Grants Only", ["fundraising.manage"]
        )
        officer = await _user(db_session, charging["org_id"], "grantsonly", [pos])
        async with _grants_client(db_session, officer) as client:
            res = await client.post(
                f"/grants/applications/{charging['gear_grant']}/expenditures",
                json=self.BODY,
            )
        assert res.status_code == 403, res.text

    async def test_finance_manager_records_manual_spending(self, db_session, charging):
        async with _grants_client(db_session, charging["treasurer"]) as client:
            res = await client.post(
                f"/grants/applications/{charging['gear_grant']}/expenditures",
                json={**self.BODY, "source": "finance", "financeEntityId": "x"},
            )
        assert res.status_code == 201, res.text
        body = res.json()
        assert body["source"] == "manual"
        assert body["financeEntityType"] is None
        assert body["financeDocumentNumber"] is None

    async def test_finance_expenditure_cannot_be_edited_or_deleted_from_the_grant(
        self, db_session, charging
    ):
        pr = await _draft_pr(db_session, charging)
        row = await _finance_row(db_session, charging, PR, pr.id)
        expected = f"This spending was recorded by Purchase request {pr.request_number}; change it there."
        async with _grants_client(db_session, charging["treasurer"]) as client:
            edited = await client.put(
                f"/grants/expenditures/{row.id}", json={"notes": "changed"}
            )
            deleted = await client.delete(f"/grants/expenditures/{row.id}")
        assert (edited.status_code, edited.json()["detail"]) == (409, expected)
        assert (deleted.status_code, deleted.json()["detail"]) == (409, expected)
        assert await db_session.get(type(row), row.id) is not None

    async def test_expenditure_list_links_finance_rows_to_their_document(
        self, db_session, charging
    ):
        pr = await _draft_pr(db_session, charging)
        cr = CheckRequest(
            organization_id=charging["org_id"],
            fiscal_year_id=charging["year"],
            request_number=f"CK-2026-{uuid.uuid4().hex[:6]}",
            requested_by=charging["member"].id,
            payee_name="Acme",
            amount=D("30.00"),
            purpose="Hoses",
        )
        db_session.add(cr)
        report = await _pending_report(
            db_session, charging, [(charging["line"], "20.00")]
        )
        line_id = await db_session.scalar(
            select(ExpenseLineItem.id).where(
                ExpenseLineItem.expense_report_id == report.id
            )
        )
        await db_session.flush()
        await _finance_row(db_session, charging, PR, pr.id)
        await _finance_row(
            db_session, charging, FinanceEntityType.CHECK_REQUEST, cr.id, "30"
        )
        await _finance_row(
            db_session, charging, FinanceEntityType.EXPENSE_LINE, line_id, "20"
        )
        manual = GrantService(db_session)
        await manual.create_expenditure(
            charging["gear_grant"],
            charging["org_id"],
            {
                "description": "Hoses",
                "amount": D("5"),
                "expenditure_date": TODAY,
                "budget_item_id": charging["line"],
            },
            charging["treasurer"].id,
        )
        async with _grants_client(db_session, charging["treasurer"]) as client:
            res = await client.get(
                f"/grants/applications/{charging['gear_grant']}/expenditures"
            )
        assert res.status_code == 200, res.text
        rows = res.json()
        by_id = {r["financeEntityId"]: r for r in rows if r["source"] == "finance"}
        assert by_id[pr.id]["financeDocumentNumber"] == pr.request_number
        assert by_id[pr.id]["financeDocumentId"] == pr.id
        assert by_id[cr.id]["financeDocumentNumber"] == cr.request_number
        assert by_id[line_id]["financeEntityType"] == "expense_line"
        assert by_id[line_id]["financeDocumentNumber"] == report.report_number
        assert by_id[line_id]["financeDocumentId"] == report.id
        (hand,) = [r for r in rows if r["source"] == "manual"]
        assert hand["financeDocumentNumber"] is None

    async def test_application_detail_links_embedded_finance_rows(
        self, db_session, charging
    ):
        pr = await _draft_pr(db_session, charging)
        await _finance_row(db_session, charging, PR, pr.id)
        async with _grants_client(db_session, charging["treasurer"]) as client:
            res = await client.get(f"/grants/applications/{charging['gear_grant']}")
        assert res.status_code == 200, res.text
        (row,) = res.json()["expenditures"]
        assert row["financeDocumentNumber"] == pr.request_number
        assert row["financeDocumentId"] == pr.id
