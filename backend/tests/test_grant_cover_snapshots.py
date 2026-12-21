"""Grant overrun cover under concurrency: decisions read what is committed.

Under InnoDB's REPEATABLE READ a plain SELECT answers from the snapshot the
transaction's first read opened (Pitfall #27). An approver's request has
always read something first -- signing in reads the user -- so a check that
guards a decision has to be a locking read, or it decides on rows from before
a submission or reservation that committed while it waited.

Real, independently committing sessions, because the savepoint-based
``db_session`` never commits and so cannot show cross-transaction visibility.
"""

import asyncio
import uuid
from datetime import datetime, timezone
from decimal import Decimal

import pytest
from sqlalchemy import select, text

from app.core.database import database_manager
from app.models.finance import (
    ApprovalEntityType,
    Budget,
    BudgetCategory,
    CoverApprovalStatus,
    FiscalYear,
    FiscalYearStatus,
    GrantCoverApproval,
    PurchaseRequest,
    PurchaseRequestStatus,
)
from app.models.grant import FinanceEntityType, GrantBudgetItem
from app.models.user import Organization, User, UserStatus
from app.services import grant_charges
from app.services.finance_service import FinanceService, ManualApprovalConflictError
from tests.audit_cleanup import discard_committed_audit_rows
from tests.test_grant_finance_charges import _grant

pytestmark = pytest.mark.integration

D = Decimal
SLUG_PREFIX = "cover-snapshot-"
_PR_ENTITY = FinanceEntityType.PURCHASE_REQUEST


async def _committed(build) -> dict:
    setup = database_manager.session_factory()
    try:
        org = Organization(
            id=str(uuid.uuid4()),
            name="Cover Snapshot VFD",
            slug=f"{SLUG_PREFIX}{uuid.uuid4().hex[:10]}",
        )
        setup.add(org)
        await setup.flush()
        ids = await build(setup, org.id)
        ids["org_id"] = org.id
        await setup.commit()
    finally:
        await setup.close()
    return ids


async def _remove(org_id: str) -> None:
    cleanup = database_manager.session_factory()
    try:
        for statement in (
            "DELETE FROM grant_cover_approvals WHERE organization_id = :org",
            "DELETE FROM purchase_requests WHERE organization_id = :org",
            "DELETE FROM budgets WHERE organization_id = :org",
            "DELETE FROM budget_categories WHERE organization_id = :org",
            "DELETE FROM fiscal_years WHERE organization_id = :org",
            "DELETE FROM grant_expenditures WHERE application_id IN "
            "(SELECT id FROM grant_applications WHERE organization_id = :org)",
            "DELETE FROM grant_budget_items WHERE application_id IN "
            "(SELECT id FROM grant_applications WHERE organization_id = :org)",
            "DELETE FROM grant_applications WHERE organization_id = :org",
            "DELETE FROM users WHERE organization_id = :org",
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


async def _sweep() -> None:
    reader = database_manager.session_factory()
    try:
        leftover = (
            await reader.scalars(
                text("SELECT id FROM organizations WHERE slug LIKE :prefix"),
                {"prefix": f"{SLUG_PREFIX}%"},
            )
        ).all()
    finally:
        await reader.close()
    for org_id in leftover:
        await _remove(org_id)


@pytest.fixture
async def _committed_orgs(_initialize_database):
    await _sweep()
    yield
    await _sweep()


def _user(org_id: str, name: str) -> User:
    return User(
        id=str(uuid.uuid4()),
        organization_id=org_id,
        username=f"{name}-{uuid.uuid4().hex[:8]}",
        email=f"{name}-{uuid.uuid4().hex[:8]}@example.test",
        first_name=name.title(),
        last_name="Member",
        status=UserStatus.ACTIVE,
    )


async def _pending_request(db, org_id: str) -> dict:
    member = _user(org_id, "member")
    treasurer = _user(org_id, "treasurer")
    db.add_all([member, treasurer])
    await db.flush()
    year = FiscalYear(
        organization_id=org_id,
        name="FY2026",
        start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
        end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
        status=FiscalYearStatus.ACTIVE,
        created_by=treasurer.id,
    )
    category = BudgetCategory(organization_id=org_id, name="Gear")
    db.add_all([year, category])
    await db.flush()
    cover = Budget(
        organization_id=org_id,
        fiscal_year_id=year.id,
        category_id=category.id,
        created_by=treasurer.id,
        amount_budgeted=D("1000"),
    )
    db.add(cover)
    await db.flush()
    pr = PurchaseRequest(
        organization_id=org_id,
        fiscal_year_id=year.id,
        request_number=f"PR-{uuid.uuid4().hex[:8]}",
        requested_by=member.id,
        title="Turnout gear",
        estimated_amount=D("100"),
        status=PurchaseRequestStatus.PENDING_APPROVAL,
        budget_id=cover.id,
    )
    db.add(pr)
    await db.flush()
    return {"pr": pr.id, "cover": cover.id, "treasurer": treasurer.id}


@pytest.mark.usefixtures("_committed_orgs")
class TestManualApprovalSeesACoverPendingSinceItsSnapshot:
    async def test_a_cover_committed_after_the_snapshot_still_blocks_approval(self):
        ids = await _committed(_pending_request)
        approver = database_manager.session_factory()
        try:
            # The approver's request has read first, as signing in does.
            await approver.execute(select(User.id).where(User.id == ids["treasurer"]))

            submitter = database_manager.session_factory()
            try:
                submitter.add(
                    GrantCoverApproval(
                        organization_id=ids["org_id"],
                        entity_type=ApprovalEntityType.PURCHASE_REQUEST,
                        entity_id=ids["pr"],
                        cover_budget_id=ids["cover"],
                        status=CoverApprovalStatus.PENDING,
                    )
                )
                await submitter.commit()
            finally:
                await submitter.close()

            with pytest.raises(ManualApprovalConflictError, match="cover line"):
                await FinanceService(approver).manual_approve(
                    ApprovalEntityType.PURCHASE_REQUEST,
                    ids["pr"],
                    ids["treasurer"],
                    org_id=ids["org_id"],
                )
        finally:
            await approver.rollback()
            await approver.close()
            await _remove(ids["org_id"])


async def _two_line_grant(db, org_id: str) -> dict:
    # An award of 1,000 over two lines of 600: the award, not either line,
    # is what runs out first.
    _, (first, second) = await _grant(db, org_id, budgets=("600", "600"))
    return {"first": first.id, "second": second.id}


@pytest.mark.usefixtures("_committed_orgs")
class TestTheSplitReadsTheAwardAsCommitted:
    async def test_a_reservation_on_another_line_since_the_snapshot_counts(self):
        ids = await _committed(_two_line_grant)
        approver = database_manager.session_factory()
        try:
            await approver.execute(
                select(GrantBudgetItem.id).where(GrantBudgetItem.id == ids["first"])
            )

            other = database_manager.session_factory()
            try:
                await grant_charges.adjust_reserved(
                    other, ids["org_id"], ids["second"], D("500")
                )
                await other.commit()
            finally:
                await other.close()

            # 600 on the line, but only 500 of the award is left.
            assert await grant_charges.available_for(
                approver, ids["org_id"], ids["first"], for_update=True
            ) == D("500")
        finally:
            await approver.rollback()
            await approver.close()
            await _remove(ids["org_id"])

    async def test_a_reservation_in_flight_on_another_line_is_waited_for(self):
        ids = await _committed(_two_line_grant)
        other = database_manager.session_factory()
        approver = database_manager.session_factory()
        try:
            await grant_charges.adjust_reserved(
                other, ids["org_id"], ids["second"], D("500")
            )
            split = asyncio.create_task(
                grant_charges.available_for(
                    approver, ids["org_id"], ids["first"], for_update=True
                )
            )
            await asyncio.sleep(0.5)
            # The grant's row is held by the other document's reservation.
            assert not split.done()
            await other.commit()
            assert await asyncio.wait_for(split, timeout=10) == D("500")
        finally:
            await other.rollback()
            await other.close()
            await approver.rollback()
            await approver.close()
            await _remove(ids["org_id"])

    async def test_a_split_beside_a_payment_on_the_same_line_does_not_deadlock(self):
        ids = await _committed(_two_line_grant)

        async def split() -> None:
            session = database_manager.session_factory()
            try:
                await grant_charges.lock_lines(session, ids["org_id"], [ids["first"]])
                await grant_charges.available_for(
                    session, ids["org_id"], ids["first"], for_update=True
                )
                await grant_charges.adjust_reserved(
                    session, ids["org_id"], ids["first"], D("100")
                )
                await session.commit()
            finally:
                await session.close()

        async def pay() -> None:
            session = database_manager.session_factory()
            try:
                await grant_charges.record_finance_spend(
                    session,
                    ids["org_id"],
                    line_id=ids["first"],
                    entity_type=_PR_ENTITY,
                    entity_id=str(uuid.uuid4()),
                    amount=D("100"),
                    description="Gloves",
                    expenditure_date=datetime(2026, 3, 1).date(),
                    vendor="Acme",
                    invoice_number=None,
                    payment_method="check",
                    paid_by=None,
                )
                await session.commit()
            finally:
                await session.close()

        try:
            await asyncio.gather(*(job() for job in (split, pay, split, pay)))
            reader = database_manager.session_factory()
            try:
                line = await reader.get(GrantBudgetItem, ids["first"])
                assert (line.amount_committed, line.amount_spent) == (
                    D("200"),
                    D("200"),
                )
            finally:
                await reader.close()
        finally:
            await _remove(ids["org_id"])
