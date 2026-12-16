"""``grant_charges``: the one owner of Finance-driven writes to grant lines."""

import asyncio
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal

import pytest
from sqlalchemy import select, text

from app.core.database import database_manager
from app.models.grant import (
    ApplicationStatus,
    BudgetItemCategory,
    FinanceEntityType,
    GrantApplication,
    GrantBudgetItem,
    GrantExpenditure,
)
from app.models.user import Organization
from app.services import grant_charges
from app.services.grant_service import GrantService
from tests.audit_cleanup import discard_committed_audit_rows
from tests.clock_support import reread_each_test


def _clock() -> dict[str, date]:
    return {"TODAY": datetime.now(timezone.utc).date()}


(TODAY,) = _clock().values()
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


async def _committed_grant() -> tuple[str, str]:
    setup = database_manager.session_factory()
    try:
        org = await _org(setup)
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


@pytest.mark.integration
@pytest.mark.usefixtures("_initialize_database")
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
@pytest.mark.usefixtures("_initialize_database")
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
