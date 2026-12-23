"""
Finance Module Tests

Tests for fiscal years, budgets, purchase requests, expense reports,
check requests, dues, and approval chains.
"""

import uuid
from datetime import date, datetime, timezone
from decimal import Decimal

import pytest
from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import PaginationParams
from app.models.document import Document
from app.models.finance import (
    ApprovalEntityType,
    ApprovalStepStatus,
    ApprovalStepType,
    ApproverType,
    FiscalYear,
    FiscalYearStatus,
    PurchaseRequestStatus,
)
from app.models.user import Position, User
from app.services.finance_budget_request_service import FinanceBudgetRequestService
from app.services.finance_service import BudgetLimitExceededError, FinanceService


async def _adopt(db: AsyncSession, fy, org_id: str):
    """Take a new draft through review, record the board's adoption, start it."""
    stages = FinanceBudgetRequestService(db)
    await stages.set_planning_stage(fy.id, org_id, "leadership_review")
    await stages.set_planning_stage(fy.id, org_id, "board_review")
    service = FinanceService(db)
    await service.adopt_fiscal_year(
        fy.id,
        org_id,
        recorded_by=fy.created_by,
        adopted_on=date(2025, 12, 10),
        adoption_reference="Board minutes 2025-12-10, motion 4",
    )
    return await service.activate_fiscal_year(fy.id, org_id)


async def _close_and_lock(service: FinanceService, fy, org_id: str):
    await service.begin_year_end_close(fy.id, org_id)
    return await service.lock_fiscal_year(
        fy.id, org_id, locked_by=fy.created_by, notes="Reconciled to the bank"
    )


pytestmark = [pytest.mark.integration]


async def _finance_approver(db_session: AsyncSession, org_id: str) -> User:
    """A member holding finance.approve through a real position row.

    Approve / deny now check the actor against the step's named approver, so
    the chain-walking tests below need an actor the step's
    ``permission: finance.approve`` approver actually matches. Built through
    the ORM so ``user.positions`` is populated in memory for the permission
    helper. A second person, too: the requester cannot approve their own
    request.
    """
    tag = uuid.uuid4().hex[:8]
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org_id,
        username=f"fin-approver-{tag}",
        email=f"fin-approver-{tag}@example.com",
        first_name="Fin",
        last_name="Approver",
        password_hash="x",
    )
    user.positions.append(
        Position(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            name=f"Finance Approver {tag}",
            slug=f"finance-approver-{tag}",
            permissions=["finance.approve"],
        )
    )
    db_session.add(user)
    await db_session.flush()
    return user


async def _position(db_session: AsyncSession, org_id: str, slug: str) -> None:
    """A position a chain step may name -- steps naming a missing slug are
    refused at write time, since nobody could ever approve them."""
    db_session.add(
        Position(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            name=slug.replace("_", " ").title(),
            slug=slug,
            permissions=[],
        )
    )
    await db_session.flush()


@pytest.fixture
async def sample_org_data(db_session: AsyncSession):
    """Create a real organization + admin user for finance tests.

    Overrides the conftest fixture of the same name (a plain data dict):
    every finance row FKs to organizations.id and users.id, so the tests
    need persisted rows and their generated ids ("id" / "admin_id").
    """
    org_id = str(uuid.uuid4())
    admin_id = str(uuid.uuid4())

    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, :name, :otype, :slug, :tz)"
        ),
        {
            "id": org_id,
            "name": "Finance Test Dept",
            "otype": "fire_department",
            "slug": f"fin-{org_id[:8]}",
            "tz": "UTC",
        },
    )
    await db_session.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, last_name, "
            "email, password_hash, status) "
            "VALUES (:id, :org, :un, :fn, :ln, :em, :pw, 'active')"
        ),
        {
            "id": admin_id,
            "org": org_id,
            "un": f"finadmin-{admin_id[:8]}",
            "fn": "Fin",
            "ln": "Admin",
            "em": f"finadmin-{admin_id[:8]}@test.com",
            "pw": "hashed",
        },
    )
    await db_session.flush()

    return {"id": org_id, "admin_id": admin_id}


# ============================================
# Fiscal Year Tests
# ============================================


class TestFiscalYearService:
    """Tests for fiscal year CRUD operations"""

    async def test_create_fiscal_year(self, db_session: AsyncSession, sample_org_data):
        """Test creating a fiscal year"""
        service = FinanceService(db_session)
        fy = await service.create_fiscal_year(
            org_id=sample_org_data["id"],
            created_by=sample_org_data.get("admin_id", "test-user-id"),
            name="FY2026",
            start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
        )
        assert fy.name == "FY2026"
        assert fy.status == FiscalYearStatus.DRAFT
        assert fy.is_locked is False

    async def test_list_paginates_after_org_filter_with_stable_tie_breaker(
        self, db_session: AsyncSession, sample_org_data
    ):
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        common = {
            "created_by": sample_org_data["admin_id"],
            "start_date": datetime(2026, 1, 1, tzinfo=timezone.utc),
            "end_date": datetime(2026, 12, 31, tzinfo=timezone.utc),
        }
        # Written straight to the table: the service refuses years that share a
        # day, and only equal start dates put the list's tie-breaker to work.
        own = [
            FiscalYear(organization_id=org_id, name=f"FY {i}", **common)
            for i in range(3)
        ]
        db_session.add_all(own)
        await db_session.flush()

        other_org = str(uuid.uuid4())
        await db_session.execute(
            text(
                "INSERT INTO organizations "
                "(id, name, organization_type, slug, timezone) "
                "VALUES (:id, 'Other', 'fire_department', :slug, 'UTC')"
            ),
            {"id": other_org, "slug": f"other-{other_org[:8]}"},
        )
        await db_session.flush()
        # This row sorts among the tied dates, but its organization predicate
        # must exclude it before OFFSET is evaluated.
        await service.create_fiscal_year(
            org_id=other_org,
            created_by=sample_org_data["admin_id"],
            name="Other org FY",
            start_date=common["start_date"],
            end_date=common["end_date"],
        )

        page = await service.list_fiscal_years(
            org_id, PaginationParams(skip=1, limit=1)
        )
        assert [row.id for row in page] == sorted(row.id for row in own)[1:2]

    async def test_activate_fiscal_year(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Test activating a fiscal year"""
        service = FinanceService(db_session)
        fy = await service.create_fiscal_year(
            org_id=sample_org_data["id"],
            created_by=sample_org_data.get("admin_id", "test-user-id"),
            name="FY2026",
            start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
        )

        activated = await _adopt(db_session, fy, sample_org_data["id"])
        assert activated.status == FiscalYearStatus.ACTIVE
        assert activated.adopted_on == date(2025, 12, 10)
        assert activated.adoption_reference == "Board minutes 2025-12-10, motion 4"
        assert activated.planning_stage is None

    async def test_lock_fiscal_year(self, db_session: AsyncSession, sample_org_data):
        """Test locking a fiscal year"""
        service = FinanceService(db_session)
        fy = await service.create_fiscal_year(
            org_id=sample_org_data["id"],
            created_by=sample_org_data.get("admin_id", "test-user-id"),
            name="FY2026",
            start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
        )

        await _adopt(db_session, fy, sample_org_data["id"])
        locked = await _close_and_lock(service, fy, sample_org_data["id"])
        assert locked.is_locked is True
        assert locked.status == FiscalYearStatus.CLOSED
        assert locked.locked_by == fy.created_by
        assert locked.locked_at is not None
        assert locked.lock_notes == "Reconciled to the bank"

    async def test_cannot_update_locked_fiscal_year(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Test that locked fiscal years cannot be modified"""
        service = FinanceService(db_session)
        fy = await service.create_fiscal_year(
            org_id=sample_org_data["id"],
            created_by=sample_org_data.get("admin_id", "test-user-id"),
            name="FY2026",
            start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
        )
        await _adopt(db_session, fy, sample_org_data["id"])
        await _close_and_lock(service, fy, sample_org_data["id"])

        with pytest.raises(ValueError, match="locked"):
            await service.update_fiscal_year(
                fy.id, sample_org_data["id"], name="Updated"
            )

    async def test_only_one_active_fiscal_year(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Starting a year waits for the current one's close to begin"""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")

        fy1 = await service.create_fiscal_year(
            org_id=org_id,
            created_by=user_id,
            name="FY2025",
            start_date=datetime(2025, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2025, 12, 31, tzinfo=timezone.utc),
        )
        fy2 = await service.create_fiscal_year(
            org_id=org_id,
            created_by=user_id,
            name="FY2026",
            start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
        )

        await _adopt(db_session, fy1, org_id)
        with pytest.raises(ValueError, match="FY2025 is still the active"):
            await _adopt(db_session, fy2, org_id)
        assert (
            await service.get_fiscal_year(fy1.id, org_id)
        ).status == FiscalYearStatus.ACTIVE

        await service.begin_year_end_close(fy1.id, org_id)
        await service.activate_fiscal_year(fy2.id, org_id)

        refreshed_fy1 = await service.get_fiscal_year(fy1.id, org_id)
        assert refreshed_fy1.status == FiscalYearStatus.CLOSED

        refreshed_fy2 = await service.get_fiscal_year(fy2.id, org_id)
        assert refreshed_fy2.status == FiscalYearStatus.ACTIVE


# ============================================
# Budget Tests
# ============================================


class TestBudgetService:
    """Tests for budget CRUD and calculations"""

    async def test_create_budget_category(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Test creating a budget category"""
        service = FinanceService(db_session)
        cat = await service.create_budget_category(
            org_id=sample_org_data["id"],
            name="Training",
            description="Training expenses",
        )
        assert cat.name == "Training"
        assert cat.is_active is True

    async def test_create_budget(self, db_session: AsyncSession, sample_org_data):
        """Test creating a budget line"""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")

        fy = await service.create_fiscal_year(
            org_id=org_id,
            created_by=user_id,
            name="FY2026",
            start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
        )
        cat = await service.create_budget_category(org_id=org_id, name="Training")
        budget = await service.create_budget(
            org_id=org_id,
            created_by=user_id,
            fiscal_year_id=fy.id,
            category_id=cat.id,
            amount_budgeted=50000.00,
        )

        assert float(budget.amount_budgeted) == 50000.00
        assert float(budget.amount_spent) == 0
        assert float(budget.amount_encumbered) == 0

    async def test_budget_summary(self, db_session: AsyncSession, sample_org_data):
        """Test budget summary calculation"""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")

        fy = await service.create_fiscal_year(
            org_id=org_id,
            created_by=user_id,
            name="FY2026",
            start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
        )
        cat = await service.create_budget_category(org_id=org_id, name="Training")
        await service.create_budget(
            org_id=org_id,
            created_by=user_id,
            fiscal_year_id=fy.id,
            category_id=cat.id,
            amount_budgeted=50000.00,
        )

        summary = await service.get_budget_summary(org_id, fy.id)
        assert summary["total_budgeted"] == 50000.00
        assert summary["total_spent"] == 0
        assert summary["total_remaining"] == 50000.00
        assert summary["percent_used"] == 0

    async def test_budget_summary_counts_committed_money_as_used(
        self, db_session: AsyncSession, sample_org_data
    ):
        """The summary's share used is spent plus committed, as on each line.

        Remaining already subtracts both, so a percentage of spending alone
        read 20% used beside a budget only half left.
        """
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")
        fy = await service.create_fiscal_year(
            org_id=org_id,
            created_by=user_id,
            name="FY2027",
            start_date=datetime(2027, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2027, 12, 31, tzinfo=timezone.utc),
        )
        cat = await service.create_budget_category(org_id=org_id, name="Apparatus")
        budget = await service.create_budget(
            org_id=org_id,
            created_by=user_id,
            fiscal_year_id=fy.id,
            category_id=cat.id,
            amount_budgeted=1000.00,
        )
        budget.amount_spent = 200
        budget.amount_encumbered = 300
        await db_session.flush()

        summary = await service.get_budget_summary(org_id, fy.id)

        assert summary["total_remaining"] == 500
        assert summary["percent_used"] == 50.0


class TestBudgetMutationPolicy:
    """Database-backed coverage of the hard, non-overridable budget ceiling."""

    async def _budget(self, db_session, sample_org_data, amount="100.00"):
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        fy = await service.create_fiscal_year(
            org_id=org_id,
            created_by=sample_org_data["admin_id"],
            name=f"Mutation {uuid.uuid4()}",
            start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
        )
        category = await service.create_budget_category(
            org_id=org_id, name=f"Mutation {uuid.uuid4()}"
        )
        budget = await service.create_budget(
            org_id=org_id,
            created_by=sample_org_data["admin_id"],
            fiscal_year_id=fy.id,
            category_id=category.id,
            amount_budgeted=Decimal(amount),
        )
        return service, budget

    async def test_boundary_equal_spending(self, db_session, sample_org_data):
        service, budget = await self._budget(db_session, sample_org_data)
        await service._add_to_spent(budget.id, Decimal("100.00"), sample_org_data["id"])
        assert budget.amount_spent == Decimal("100.00")

    async def test_insufficient_funds_and_rollback(self, db_session, sample_org_data):
        service, budget = await self._budget(db_session, sample_org_data)
        with pytest.raises(BudgetLimitExceededError) as exc:
            await service._encumber_budget(
                budget.id, Decimal("100.01"), sample_org_data["id"]
            )
        assert exc.value.code == "budget_limit_exceeded"
        await db_session.refresh(budget)
        assert budget.amount_encumbered == Decimal("0.00")

    async def test_serialized_encumbrances_cannot_overspend(
        self, db_session, sample_org_data
    ):
        service, budget = await self._budget(db_session, sample_org_data)
        await service._encumber_budget(
            budget.id, Decimal("60.00"), sample_org_data["id"]
        )
        with pytest.raises(BudgetLimitExceededError):
            await service._encumber_budget(
                budget.id, Decimal("50.00"), sample_org_data["id"]
            )
        assert budget.amount_encumbered == Decimal("60.00")

    async def test_encumbrance_to_spend_is_one_mutation(
        self, db_session, sample_org_data
    ):
        service, budget = await self._budget(db_session, sample_org_data)
        await service._encumber_budget(
            budget.id, Decimal("80.00"), sample_org_data["id"]
        )
        await service._mutate_budget(
            budget.id,
            sample_org_data["id"],
            encumbered_delta=Decimal("-80.00"),
            spent_delta=Decimal("90.00"),
        )
        assert (budget.amount_encumbered, budget.amount_spent) == (
            Decimal("0.00"),
            Decimal("90.00"),
        )

    async def test_cross_organization_isolation(self, db_session, sample_org_data):
        service, budget = await self._budget(db_session, sample_org_data)
        await service._add_to_spent(budget.id, Decimal("25.00"), str(uuid.uuid4()))
        await db_session.refresh(budget)
        assert budget.amount_spent == Decimal("0.00")

    async def test_update_budget_enforces_ceiling_when_reducing(
        self, db_session, sample_org_data
    ):
        """PUT /budgets/{id} must not be a side door around the ceiling
        _mutate_budget enforces: reducing amount_budgeted below what is
        already spent+encumbered has to be rejected, not silently persisted.
        """
        service, budget = await self._budget(db_session, sample_org_data)
        await service._encumber_budget(
            budget.id, Decimal("60.00"), sample_org_data["id"]
        )
        with pytest.raises(BudgetLimitExceededError):
            await service.update_budget(
                budget.id,
                sample_org_data["id"],
                amount_budgeted=Decimal("10.00"),
            )
        await db_session.refresh(budget)
        assert budget.amount_budgeted == Decimal("100.00")

    async def test_update_budget_allows_reduction_above_committed_amount(
        self, db_session, sample_org_data
    ):
        service, budget = await self._budget(db_session, sample_org_data)
        await service._encumber_budget(
            budget.id, Decimal("60.00"), sample_org_data["id"]
        )
        updated = await service.update_budget(
            budget.id,
            sample_org_data["id"],
            amount_budgeted=Decimal("75.00"),
        )
        assert updated.amount_budgeted == Decimal("75.00")


# ============================================
# Approval Chain Tests
# ============================================


class TestApprovalChainService:
    """Tests for approval chain configuration and execution"""

    async def test_create_approval_chain_with_steps(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Test creating a chain with steps"""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")
        await _position(db_session, org_id, "training_officer")
        await _position(db_session, org_id, "trustee")

        chain = await service.create_approval_chain(
            org_id=org_id,
            created_by=user_id,
            name="Training Purchase Approval",
            applies_to=ApprovalEntityType.PURCHASE_REQUEST,
            min_amount=1000,
            is_default=False,
            steps=[
                {
                    "step_order": 1,
                    "name": "Training Officer Review",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.POSITION,
                    "approver_value": "training_officer",
                },
                {
                    "step_order": 2,
                    "name": "Board of Trustees",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.POSITION,
                    "approver_value": "trustee",
                },
                {
                    "step_order": 3,
                    "name": "Email Confirmation",
                    "step_type": ApprovalStepType.NOTIFICATION,
                    "approver_type": ApproverType.EMAIL,
                    "approver_value": "treasurer@dept.org",
                },
            ],
        )

        assert chain.name == "Training Purchase Approval"
        assert len(chain.steps) == 3
        assert chain.steps[0].name == "Training Officer Review"
        assert chain.steps[2].step_type == ApprovalStepType.NOTIFICATION

    async def test_chain_resolution_by_amount(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Test that chain resolution picks the correct chain by amount"""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")
        await _position(db_session, org_id, "treasurer")

        # Create small purchase chain
        await service.create_approval_chain(
            org_id=org_id,
            created_by=user_id,
            name="Small Purchase",
            applies_to=ApprovalEntityType.PURCHASE_REQUEST,
            min_amount=0,
            max_amount=500,
            is_default=False,
            steps=[
                {
                    "step_order": 1,
                    "name": "Officer Review",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.PERMISSION,
                    "approver_value": "finance.approve",
                },
            ],
        )

        # Create large purchase chain
        await service.create_approval_chain(
            org_id=org_id,
            created_by=user_id,
            name="Large Purchase",
            applies_to=ApprovalEntityType.PURCHASE_REQUEST,
            min_amount=500,
            is_default=False,
            steps=[
                {
                    "step_order": 1,
                    "name": "Officer Review",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.PERMISSION,
                    "approver_value": "finance.approve",
                },
                {
                    "step_order": 2,
                    "name": "Treasurer Approval",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.POSITION,
                    "approver_value": "treasurer",
                },
            ],
        )

        small_chain = await service.resolve_approval_chain(
            org_id, ApprovalEntityType.PURCHASE_REQUEST, 300
        )
        assert small_chain is not None
        assert small_chain.name == "Small Purchase"

        large_chain = await service.resolve_approval_chain(
            org_id, ApprovalEntityType.PURCHASE_REQUEST, 5000
        )
        assert large_chain is not None
        assert large_chain.name == "Large Purchase"

    async def test_an_amount_on_the_edge_between_two_chains_takes_the_higher_one(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Exactly $500.00 fits "up to $500" and "$500 and over"; the second wins."""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")
        steps = [
            {
                "step_order": 1,
                "name": "Officer Review",
                "step_type": ApprovalStepType.APPROVAL,
                "approver_type": ApproverType.PERMISSION,
                "approver_value": "finance.approve",
            }
        ]
        for name, low, high in (("Small", 0, 500), ("Large", 500, None)):
            await service.create_approval_chain(
                org_id=org_id,
                created_by=user_id,
                name=name,
                applies_to=ApprovalEntityType.PURCHASE_REQUEST,
                min_amount=low,
                max_amount=high,
                is_default=False,
                steps=steps,
            )

        on_the_edge = await service.resolve_approval_chain(
            org_id, ApprovalEntityType.PURCHASE_REQUEST, Decimal("500.00")
        )
        just_under = await service.resolve_approval_chain(
            org_id, ApprovalEntityType.PURCHASE_REQUEST, Decimal("499.99")
        )

        assert on_the_edge is not None
        assert on_the_edge.name == "Large"
        assert just_under is not None
        assert just_under.name == "Small"

    async def test_changing_one_end_of_a_chain_is_checked_against_the_other(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Raising the minimum past the stored maximum would match no amount."""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")
        chain = await service.create_approval_chain(
            org_id=org_id,
            created_by=user_id,
            name="Mid purchase",
            applies_to=ApprovalEntityType.PURCHASE_REQUEST,
            min_amount=100,
            max_amount=500,
            is_default=False,
        )

        with pytest.raises(ValueError, match="minimum amount cannot be above"):
            await service.update_approval_chain(chain.id, org_id, min_amount=900)
        with pytest.raises(ValueError, match="minimum amount cannot be above"):
            await service.update_approval_chain(chain.id, org_id, max_amount=50)

        cleared = await service.update_approval_chain(
            chain.id, org_id, max_amount=None, min_amount=900
        )
        assert cleared.max_amount is None
        assert cleared.min_amount == 900

    async def test_chain_resolution_only_uses_chains_for_the_request_type(
        self, db_session: AsyncSession, sample_org_data
    ):
        """An expense report or check request never borrows a purchase chain.

        The purchase chain here is the default, category-scoped and
        amount-scoped, so it would outscore the plain expense chain if the
        lookup let purchase chains compete for other request types.
        """
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")
        category = await service.create_budget_category(org_id=org_id, name="Apparatus")
        step = {
            "step_order": 1,
            "name": "Officer Review",
            "step_type": ApprovalStepType.APPROVAL,
            "approver_type": ApproverType.PERMISSION,
            "approver_value": "finance.approve",
        }
        await service.create_approval_chain(
            org_id=org_id,
            created_by=user_id,
            name="Apparatus Purchases",
            applies_to=ApprovalEntityType.PURCHASE_REQUEST,
            budget_category_id=category.id,
            min_amount=0,
            max_amount=10000,
            is_default=True,
            steps=[dict(step)],
        )

        # No chain for check requests: nothing applies, so the request is
        # decided by hand rather than routed through the purchase chain.
        assert (
            await service.resolve_approval_chain(
                org_id, ApprovalEntityType.CHECK_REQUEST, 300, category.id
            )
            is None
        )
        assert (
            await service.preview_approval_chain(
                org_id, "expense_report", 300, category.id
            )
            is None
        )

        await service.create_approval_chain(
            org_id=org_id,
            created_by=user_id,
            name="Expense Reimbursement",
            applies_to=ApprovalEntityType.EXPENSE_REPORT,
            is_default=False,
            steps=[dict(step)],
        )
        expense_chain = await service.resolve_approval_chain(
            org_id, ApprovalEntityType.EXPENSE_REPORT, 300, category.id
        )
        assert expense_chain is not None
        assert expense_chain.name == "Expense Reimbursement"

        purchase_chain = await service.resolve_approval_chain(
            org_id, ApprovalEntityType.PURCHASE_REQUEST, 300, category.id
        )
        assert purchase_chain is not None
        assert purchase_chain.name == "Apparatus Purchases"

    async def test_approval_step_progression(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Test approving steps in sequence"""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")
        approver = await _finance_approver(db_session, org_id)

        chain = await service.create_approval_chain(
            org_id=org_id,
            created_by=user_id,
            name="Two-Step Approval",
            applies_to=ApprovalEntityType.PURCHASE_REQUEST,
            is_default=True,
            steps=[
                {
                    "step_order": 1,
                    "name": "Step 1",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.PERMISSION,
                    "approver_value": "finance.approve",
                },
                {
                    "step_order": 2,
                    "name": "Step 2",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.PERMISSION,
                    "approver_value": "finance.approve",
                },
            ],
        )

        # Create approval records
        records = await service.create_approval_records(
            chain,
            ApprovalEntityType.PURCHASE_REQUEST,
            "test-entity-id",
            1000.00,
            user_id,
        )
        assert len(records) == 2
        assert records[0].status == ApprovalStepStatus.PENDING
        assert records[1].status == ApprovalStepStatus.PENDING

        # The entity id is valid, but belongs to this chain's organization.
        # Direct helper calls from another tenant must not expose it.
        foreign_org_id = str(uuid.uuid4())
        assert (
            await service.get_approval_records(
                ApprovalEntityType.PURCHASE_REQUEST,
                "test-entity-id",
                foreign_org_id,
            )
            == []
        )
        assert (
            await service.get_current_pending_step(
                ApprovalEntityType.PURCHASE_REQUEST,
                "test-entity-id",
                foreign_org_id,
            )
            is None
        )

        # Approve step 1
        current = await service.get_current_pending_step(
            ApprovalEntityType.PURCHASE_REQUEST, "test-entity-id", org_id
        )
        assert current is not None
        assert current.id == records[0].id

        await service.approve_step(records[0].id, approver, "Looks good", org_id=org_id)

        # Check step 2 is now current
        current2 = await service.get_current_pending_step(
            ApprovalEntityType.PURCHASE_REQUEST, "test-entity-id", org_id
        )
        assert current2 is not None
        assert current2.id == records[1].id

    async def test_notification_step_auto_advances(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Test that notification steps auto-advance after prior steps complete"""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")
        approver = await _finance_approver(db_session, org_id)

        chain = await service.create_approval_chain(
            org_id=org_id,
            created_by=user_id,
            name="Approve then Notify",
            applies_to=ApprovalEntityType.PURCHASE_REQUEST,
            is_default=True,
            steps=[
                {
                    "step_order": 1,
                    "name": "Approve",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.PERMISSION,
                    "approver_value": "finance.approve",
                },
                {
                    "step_order": 2,
                    "name": "Notify Treasurer",
                    "step_type": ApprovalStepType.NOTIFICATION,
                    "approver_type": ApproverType.EMAIL,
                    "approver_value": "treasurer@dept.org",
                },
            ],
        )

        records = await service.create_approval_records(
            chain,
            ApprovalEntityType.PURCHASE_REQUEST,
            "test-notify-entity",
            500.00,
            user_id,
        )

        # Approve step 1 → notification step should auto-advance
        await service.approve_step(records[0].id, approver, org_id=org_id)

        updated_records = await service.get_approval_records(
            ApprovalEntityType.PURCHASE_REQUEST, "test-notify-entity", org_id
        )
        notification_record = next(
            (r for r in updated_records if r.step_id == records[1].step_id), None
        )
        assert notification_record is not None
        assert notification_record.status == ApprovalStepStatus.SENT

    async def test_a_leading_notification_step_does_not_deadlock_the_chain(
        self, db_session: AsyncSession, sample_org_data
    ):
        """A chain can start with a NOTIFICATION step (or one can follow only
        auto-approved steps). Before create_approval_records advanced
        initially-reachable steps, that notification stayed PENDING forever
        -- _advance_reachable_steps only ran after an approval succeeded --
        so get_current_pending_step returned the notification and the
        chain-order check (FIN-15) would reject the first real approval
        step indefinitely, with nothing able to ever unstick it.
        """
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")
        approver = await _finance_approver(db_session, org_id)

        chain = await service.create_approval_chain(
            org_id=org_id,
            created_by=user_id,
            name="Notify then Approve",
            applies_to=ApprovalEntityType.PURCHASE_REQUEST,
            is_default=True,
            steps=[
                {
                    "step_order": 1,
                    "name": "Notify Officer",
                    "step_type": ApprovalStepType.NOTIFICATION,
                    "approver_type": ApproverType.EMAIL,
                    "approver_value": "officer@dept.org",
                },
                {
                    "step_order": 2,
                    "name": "Approve",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.PERMISSION,
                    "approver_value": "finance.approve",
                },
            ],
        )
        records = await service.create_approval_records(
            chain,
            ApprovalEntityType.PURCHASE_REQUEST,
            "leading-notify-entity",
            500.00,
            user_id,
        )
        notify_step, approve_step_record = records[0], records[1]

        # The notification is auto-sent immediately, not left pending, so
        # the approval step behind it is the current step from the start.
        assert notify_step.status == ApprovalStepStatus.SENT
        current = await service.get_current_pending_step(
            ApprovalEntityType.PURCHASE_REQUEST, "leading-notify-entity", org_id
        )
        assert current is not None
        assert current.id == approve_step_record.id

        approved = await service.approve_step(
            approve_step_record.id, approver, org_id=org_id
        )
        assert approved.status == ApprovalStepStatus.APPROVED

    async def test_email_step_token_is_issued_only_once_reachable(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Generating and emailing every EMAIL step's token at chain
        creation started every step's 7-day expiry immediately. A step
        whose predecessors took a week or more to resolve could already be
        expired by the time FIN-15's order check would finally let it be
        acted on -- with no resend path. Tokens are now issued (and the
        clock started) only once a step is actually reachable.
        """
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")

        chain = await service.create_approval_chain(
            org_id=org_id,
            created_by=user_id,
            name="Two External Approvers",
            applies_to=ApprovalEntityType.PURCHASE_REQUEST,
            is_default=True,
            steps=[
                {
                    "step_order": 1,
                    "name": "First Approver",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.EMAIL,
                    "approver_value": "first@dept.org",
                },
                {
                    "step_order": 2,
                    "name": "Second Approver",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.EMAIL,
                    "approver_value": "second@dept.org",
                },
            ],
        )
        records = await service.create_approval_records(
            chain,
            ApprovalEntityType.PURCHASE_REQUEST,
            "deferred-token-entity",
            1000.00,
            user_id,
        )
        first_step, second_step = records[0], records[1]

        # The reachable (first) step's token is issued right away; the
        # unreachable (second) step's token does not exist yet.
        assert first_step.approval_token is not None
        assert first_step.token_expires_at is not None
        assert second_step.approval_token is None
        assert second_step.token_expires_at is None

        await service.approve_by_token(first_step.approval_token, "looks good")

        updated = await service.get_approval_records(
            ApprovalEntityType.PURCHASE_REQUEST, "deferred-token-entity", org_id
        )
        second_updated = next(r for r in updated if r.id == second_step.id)
        # Now reachable: its token is issued (and its clock starts) at the
        # moment it actually becomes actionable, not before.
        assert second_updated.approval_token is not None
        assert second_updated.token_expires_at is not None

    async def test_auto_approve_under_threshold(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Test auto-approve when amount is under step threshold"""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")

        chain = await service.create_approval_chain(
            org_id=org_id,
            created_by=user_id,
            name="Auto-Approve Small",
            applies_to=ApprovalEntityType.PURCHASE_REQUEST,
            is_default=True,
            steps=[
                {
                    "step_order": 1,
                    "name": "Auto if under $100",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.PERMISSION,
                    "approver_value": "finance.approve",
                    "auto_approve_under": 100.00,
                },
            ],
        )

        records = await service.create_approval_records(
            chain,
            ApprovalEntityType.PURCHASE_REQUEST,
            "test-auto-approve",
            50.00,
            user_id,
        )

        assert records[0].status == ApprovalStepStatus.AUTO_APPROVED

    async def test_deny_step(self, db_session: AsyncSession, sample_org_data):
        """Test denying an approval step"""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")
        approver = await _finance_approver(db_session, org_id)

        chain = await service.create_approval_chain(
            org_id=org_id,
            created_by=user_id,
            name="Simple Approval",
            applies_to=ApprovalEntityType.PURCHASE_REQUEST,
            is_default=True,
            steps=[
                {
                    "step_order": 1,
                    "name": "Review",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.PERMISSION,
                    "approver_value": "finance.approve",
                },
            ],
        )

        records = await service.create_approval_records(
            chain,
            ApprovalEntityType.PURCHASE_REQUEST,
            "test-deny-entity",
            1000.00,
            user_id,
        )

        denied = await service.deny_step(
            records[0].id, approver, "Budget exceeded", org_id=org_id
        )
        assert denied.status == ApprovalStepStatus.DENIED
        assert denied.notes == "Budget exceeded"

    async def test_approve_step_is_org_scoped(
        self, db_session: AsyncSession, sample_org_data
    ):
        """A step record must not be approvable by a caller scoped to another org.

        require_permission only proves the caller holds finance.approve in their
        own org, so the service has to verify the step's owning chain belongs to
        that org or it is a cross-tenant IDOR.
        """
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")
        approver = await _finance_approver(db_session, org_id)

        chain = await service.create_approval_chain(
            org_id=org_id,
            created_by=user_id,
            name="Org-scoped",
            applies_to=ApprovalEntityType.PURCHASE_REQUEST,
            is_default=True,
            steps=[
                {
                    "step_order": 1,
                    "name": "Approve",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.PERMISSION,
                    "approver_value": "finance.approve",
                },
            ],
        )
        records = await service.create_approval_records(
            chain,
            ApprovalEntityType.PURCHASE_REQUEST,
            "org-scope-entity",
            1000.00,
            user_id,
        )

        # A caller from a different org cannot see (or act on) the record.
        with pytest.raises(ValueError, match="not found"):
            await service.approve_step(records[0].id, approver, org_id="some-other-org")
        with pytest.raises(ValueError, match="not found"):
            await service.deny_step(
                records[0].id, approver, "no", org_id="some-other-org"
            )

        # The owning org still works.
        approved = await service.approve_step(records[0].id, approver, org_id=org_id)
        assert approved.status == ApprovalStepStatus.APPROVED

    async def test_a_later_step_cannot_be_acted_on_before_an_earlier_one(
        self, db_session: AsyncSession, sample_org_data
    ):
        """create_approval_records marks every step PENDING up front, so
        without an explicit order check a later-step approver (or anyone who
        knows/is emailed that record's id/token) could approve or deny out
        of turn -- and a deny finalizes the whole entity immediately,
        killing the request before earlier reviewers ever weighed in.
        """
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")
        approver = await _finance_approver(db_session, org_id)

        chain = await service.create_approval_chain(
            org_id=org_id,
            created_by=user_id,
            name="Sequential",
            applies_to=ApprovalEntityType.PURCHASE_REQUEST,
            is_default=True,
            steps=[
                {
                    "step_order": 1,
                    "name": "Supervisor",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.PERMISSION,
                    "approver_value": "finance.approve",
                },
                {
                    "step_order": 2,
                    "name": "Treasurer",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.PERMISSION,
                    "approver_value": "finance.approve",
                },
            ],
        )
        records = await service.create_approval_records(
            chain,
            ApprovalEntityType.PURCHASE_REQUEST,
            "order-entity",
            1000.00,
            user_id,
        )
        step1, step2 = records[0], records[1]

        with pytest.raises(ValueError, match="earlier approval step"):
            await service.approve_step(step2.id, approver, org_id=org_id)
        with pytest.raises(ValueError, match="earlier approval step"):
            await service.deny_step(step2.id, approver, "no", org_id=org_id)

        # Once step 1 is resolved, step 2 becomes the current step.
        await service.approve_step(step1.id, approver, org_id=org_id)
        approved = await service.approve_step(step2.id, approver, org_id=org_id)
        assert approved.status == ApprovalStepStatus.APPROVED

    async def _two_step_chain(self, service, org_id, user_id, entity_id):
        chain = await service.create_approval_chain(
            org_id=org_id,
            created_by=user_id,
            name="Denial",
            applies_to=ApprovalEntityType.PURCHASE_REQUEST,
            is_default=True,
            steps=[
                {
                    "step_order": 1,
                    "name": "Supervisor",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.PERMISSION,
                    "approver_value": "finance.approve",
                },
                {
                    "step_order": 2,
                    "name": "Treasurer",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.PERMISSION,
                    "approver_value": "finance.approve",
                },
            ],
        )
        return await service.create_approval_records(
            chain,
            ApprovalEntityType.PURCHASE_REQUEST,
            entity_id,
            1000.00,
            user_id,
        )

    async def test_denying_a_step_terminates_the_rest_of_the_chain(
        self, db_session: AsyncSession, sample_org_data
    ):
        """A denial finalizes the entity, so no later step is still awaiting a
        decision. Leaving them PENDING meant the opposite: the next record
        became the current step and the denied request kept appearing as
        actionable."""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")
        approver = await _finance_approver(db_session, org_id)
        step1, step2 = await self._two_step_chain(
            service, org_id, user_id, "deny-terminates"
        )

        await service.deny_step(step1.id, approver, "no", org_id=org_id)

        assert step1.status == ApprovalStepStatus.DENIED
        assert step2.status == ApprovalStepStatus.SKIPPED
        current = await service.get_current_pending_step(
            ApprovalEntityType.PURCHASE_REQUEST, "deny-terminates", org_id
        )
        assert current is None

    async def test_a_denied_request_cannot_be_walked_to_approved(
        self, db_session: AsyncSession, sample_org_data
    ):
        """The disbursement control this whole chain exists to enforce: with
        step 2 left PENDING, approving it ran _finalize_approval on an
        already-denied purchase request and encumbered budget against it."""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")
        approver = await _finance_approver(db_session, org_id)
        step1, step2 = await self._two_step_chain(
            service, org_id, user_id, "deny-walkable"
        )

        await service.deny_step(step1.id, approver, "no", org_id=org_id)

        with pytest.raises(ValueError, match="not pending"):
            await service.approve_step(step2.id, approver, org_id=org_id)

    async def test_denial_issues_no_token_for_a_later_email_step(
        self, db_session: AsyncSession, sample_org_data
    ):
        """An external approver must not be emailed a live approve/deny link
        for a request the department has already refused."""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")
        approver = await _finance_approver(db_session, org_id)
        chain = await service.create_approval_chain(
            org_id=org_id,
            created_by=user_id,
            name="With external",
            applies_to=ApprovalEntityType.PURCHASE_REQUEST,
            is_default=True,
            steps=[
                {
                    "step_order": 1,
                    "name": "Supervisor",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.PERMISSION,
                    "approver_value": "finance.approve",
                },
                {
                    "step_order": 2,
                    "name": "CPA",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.EMAIL,
                    "approver_value": "cpa@example.com",
                },
            ],
        )
        step1, step2 = await service.create_approval_records(
            chain,
            ApprovalEntityType.PURCHASE_REQUEST,
            "deny-no-token",
            1000.00,
            user_id,
        )

        await service.deny_step(step1.id, approver, "no", org_id=org_id)

        assert step2.status == ApprovalStepStatus.SKIPPED
        assert step2.approval_token is None
        assert step2.token_expires_at is None

    async def test_current_step_tiebreak_matches_the_pending_approvals_list(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Saving refuses two steps that share a step_order, so the tie is
        written to the table here: the two queries below must still agree if
        one is ever found. get_pending_approvals'
        has_earlier_pending_step subquery breaks such a tie with the
        record id; get_current_pending_step must break it the same way, or
        it can reject the exact step that list presented to the user as
        the one to act on.
        """
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")
        approver = await _finance_approver(db_session, org_id)

        chain = await service.create_approval_chain(
            org_id=org_id,
            created_by=user_id,
            name="Duplicate Order",
            applies_to=ApprovalEntityType.PURCHASE_REQUEST,
            is_default=True,
            steps=[
                {
                    "step_order": 1,
                    "name": "Reviewer A",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.PERMISSION,
                    "approver_value": "finance.approve",
                },
                {
                    "step_order": 2,
                    "name": "Reviewer B",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.PERMISSION,
                    "approver_value": "finance.approve",
                },
            ],
        )
        records = await service.create_approval_records(
            chain,
            ApprovalEntityType.PURCHASE_REQUEST,
            "tie-entity",
            1000.00,
            user_id,
        )
        for step in chain.steps:
            step.step_order = 1
        # Force the tie the DB might otherwise avoid by microseconds.
        tied_at = datetime.now(timezone.utc)
        for record in records:
            record.created_at = tied_at
        await db_session.flush()

        lower_id_record = min(records, key=lambda r: r.id)
        current = await service.get_current_pending_step(
            ApprovalEntityType.PURCHASE_REQUEST, "tie-entity", org_id
        )
        assert current is not None
        assert current.id == lower_id_record.id

        # And it's exactly the step the actionable-list query would present.
        approved = await service.approve_step(
            lower_id_record.id, approver, org_id=org_id
        )
        assert approved.status == ApprovalStepStatus.APPROVED

    async def test_get_pending_approvals_is_confined_to_the_caller_org(
        self, db_session: AsyncSession, sample_org_data
    ):
        """FIN-9: the pending-approvals query carried no organization filter
        at all, scanning every tenant's PENDING steps before
        `_get_entity_info`'s own org check discarded anything foreign from the
        response.

        Asserting only on the returned list is not enough to catch a
        regression back to that query: `_get_entity_info` already filtered on
        the way out, so the old, unfiltered query would pass that assertion
        too (Codex review, PR #1809). This spies on `_get_entity_info` itself
        to prove the foreign record's id never reaches the per-record
        loop — i.e. the *query*, not just the response, is org-confined.
        """
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")
        approver = await _finance_approver(db_session, org_id)

        other_org_id = str(uuid.uuid4())
        other_admin_id = str(uuid.uuid4())
        await db_session.execute(
            text(
                "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
                "VALUES (:id, :name, :otype, :slug, :tz)"
            ),
            {
                "id": other_org_id,
                "name": "Other Finance Dept",
                "otype": "fire_department",
                "slug": f"fin-other-{other_org_id[:8]}",
                "tz": "UTC",
            },
        )
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, last_name, "
                "email, password_hash, status) "
                "VALUES (:id, :org, :un, :fn, :ln, :em, :pw, 'active')"
            ),
            {
                "id": other_admin_id,
                "org": other_org_id,
                "un": f"finadmin-other-{other_admin_id[:8]}",
                "fn": "Other",
                "ln": "Admin",
                "em": f"finadmin-other-{other_admin_id[:8]}@test.com",
                "pw": "hashed",
            },
        )
        await db_session.flush()

        async def make_pending_pr(org, requester):
            fy = await service.create_fiscal_year(
                org_id=org,
                created_by=requester,
                name="FY-Pending",
                start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
                end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
            )
            pr = await service.create_purchase_request(
                org_id=org,
                requested_by=requester,
                fiscal_year_id=fy.id,
                title="Radios",
                estimated_amount=1000.00,
            )
            chain = await service.create_approval_chain(
                org_id=org,
                created_by=requester,
                name="Chain",
                applies_to=ApprovalEntityType.PURCHASE_REQUEST,
                is_default=True,
                steps=[
                    {
                        "step_order": 1,
                        "name": "Approve",
                        "step_type": ApprovalStepType.APPROVAL,
                        "approver_type": ApproverType.PERMISSION,
                        "approver_value": "finance.approve",
                    },
                ],
            )
            # Routed, as submit_purchase_request leaves it: only a request
            # awaiting approval is listed.
            pr.status = PurchaseRequestStatus.PENDING_APPROVAL
            await service.create_approval_records(
                chain,
                ApprovalEntityType.PURCHASE_REQUEST,
                pr.id,
                1000.00,
                requester,
            )
            return pr

        pr_mine = await make_pending_pr(org_id, user_id)
        pr_other = await make_pending_pr(other_org_id, other_admin_id)

        query_count = 0

        def count_queries(*_args):
            nonlocal query_count
            query_count += 1

        event.listen(
            db_session.bind.sync_engine, "before_cursor_execute", count_queries
        )
        try:
            pending = await service.get_pending_approvals(approver, org_id)
        finally:
            event.remove(
                db_session.bind.sync_engine, "before_cursor_execute", count_queries
            )

        # Entity projection, active-step selection, and requester display data
        # must remain set based rather than regressing to per-record lookups.
        assert query_count == 1

        entity_ids = {a["entity_id"] for a in pending}
        assert pr_mine.id in entity_ids
        assert pr_other.id not in entity_ids
        assert pending[0]["requester_name"] == "Fin Admin"

    async def test_denial_does_not_release_other_prs_encumbrance(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Denying a mid-chain PR must not touch the budget's encumbrance.

        Budget is encumbered only at finalize-approval (all steps non-pending).
        A denial requires a PENDING step, so it can only happen before any
        encumbrance for that PR exists. The old code released anyway, which
        subtracted from the budget's shared amount_encumbered and corrupted a
        DIFFERENT, already-approved PR's encumbrance on the same budget.
        """
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")
        # Separation of duties: the requester cannot approve their own PR, so
        # this test needs a second person to walk the chains. The subject here
        # is encumbrance accounting, not who signs. acted_by is a real foreign
        # key, so the approver has to be a real row -- and one the chains'
        # finance.approve steps name.
        approver = await _finance_approver(db_session, org_id)

        fy = await service.create_fiscal_year(
            org_id=org_id,
            created_by=user_id,
            name="FY-Encumber",
            start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
        )
        cat = await service.create_budget_category(org_id=org_id, name="Gear")
        budget = await service.create_budget(
            org_id=org_id,
            created_by=user_id,
            fiscal_year_id=fy.id,
            category_id=cat.id,
            amount_budgeted=100000.00,
        )

        # PR-A: fully approve through a single-step chain → encumbers $5000.
        pr_a = await service.create_purchase_request(
            org_id=org_id,
            requested_by=user_id,
            fiscal_year_id=fy.id,
            budget_id=budget.id,
            title="Approved gear",
            estimated_amount=5000.00,
        )
        one_step = await service.create_approval_chain(
            org_id=org_id,
            created_by=user_id,
            name="Single step",
            applies_to=ApprovalEntityType.PURCHASE_REQUEST,
            is_default=True,
            steps=[
                {
                    "step_order": 1,
                    "name": "Approve",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.PERMISSION,
                    "approver_value": "finance.approve",
                },
            ],
        )
        # Routed, as submit_purchase_request leaves them: a step is approvable
        # only while its request is awaiting approval.
        pr_a.status = PurchaseRequestStatus.PENDING_APPROVAL
        a_records = await service.create_approval_records(
            one_step,
            ApprovalEntityType.PURCHASE_REQUEST,
            pr_a.id,
            5000.00,
            user_id,
        )
        await service.approve_step(a_records[0].id, approver, org_id=org_id)

        budget_after_a = await service.get_budget(budget.id, org_id)
        assert float(budget_after_a.amount_encumbered) == 5000.00

        # PR-B: approve step 1 of a two-step chain (not finalized → never
        # encumbered), then deny step 2.
        pr_b = await service.create_purchase_request(
            org_id=org_id,
            requested_by=user_id,
            fiscal_year_id=fy.id,
            budget_id=budget.id,
            title="Denied gear",
            estimated_amount=3000.00,
        )
        two_step = await service.create_approval_chain(
            org_id=org_id,
            created_by=user_id,
            name="Two step",
            applies_to=ApprovalEntityType.PURCHASE_REQUEST,
            is_default=False,
            steps=[
                {
                    "step_order": 1,
                    "name": "First",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.PERMISSION,
                    "approver_value": "finance.approve",
                },
                {
                    "step_order": 2,
                    "name": "Second",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.PERMISSION,
                    "approver_value": "finance.approve",
                },
            ],
        )
        pr_b.status = PurchaseRequestStatus.PENDING_APPROVAL
        b_records = await service.create_approval_records(
            two_step,
            ApprovalEntityType.PURCHASE_REQUEST,
            pr_b.id,
            3000.00,
            user_id,
        )
        await service.approve_step(b_records[0].id, approver, org_id=org_id)
        await service.deny_step(b_records[1].id, approver, "Not needed", org_id=org_id)

        # PR-A's $5000 encumbrance must be untouched by PR-B's denial.
        budget_final = await service.get_budget(budget.id, org_id)
        assert float(budget_final.amount_encumbered) == 5000.00


# ============================================
# Purchase Request Tests
# ============================================


class TestPurchaseRequestService:
    """Tests for purchase request workflows"""

    async def test_create_purchase_request(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Test creating a purchase request"""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")

        fy = await service.create_fiscal_year(
            org_id=org_id,
            created_by=user_id,
            name="FY2026",
            start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
        )

        pr = await service.create_purchase_request(
            org_id=org_id,
            requested_by=user_id,
            fiscal_year_id=fy.id,
            title="New SCBA Equipment",
            vendor="MSA Safety",
            estimated_amount=15000.00,
        )

        assert pr.title == "New SCBA Equipment"
        assert pr.request_number.startswith("PR-2026-")
        assert pr.status == PurchaseRequestStatus.DRAFT

    async def test_auto_number_increments(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Test that request numbers auto-increment"""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")

        fy = await service.create_fiscal_year(
            org_id=org_id,
            created_by=user_id,
            name="FY2026",
            start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
        )

        pr1 = await service.create_purchase_request(
            org_id=org_id,
            requested_by=user_id,
            fiscal_year_id=fy.id,
            title="Request 1",
            estimated_amount=100.00,
        )
        pr2 = await service.create_purchase_request(
            org_id=org_id,
            requested_by=user_id,
            fiscal_year_id=fy.id,
            title="Request 2",
            estimated_amount=200.00,
        )

        assert pr1.request_number == "PR-2026-0001"
        assert pr2.request_number == "PR-2026-0002"

    async def test_submit_purchase_request(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Test submitting a purchase request transitions status"""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")

        fy = await service.create_fiscal_year(
            org_id=org_id,
            created_by=user_id,
            name="FY2026",
            start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
        )

        pr = await service.create_purchase_request(
            org_id=org_id,
            requested_by=user_id,
            fiscal_year_id=fy.id,
            title="Test PR",
            estimated_amount=1000.00,
        )

        submitted = await service.submit_purchase_request(pr.id, org_id)
        assert submitted.status == PurchaseRequestStatus.PENDING_APPROVAL

    async def test_cannot_submit_non_draft(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Test that only draft requests can be submitted"""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")

        fy = await service.create_fiscal_year(
            org_id=org_id,
            created_by=user_id,
            name="FY2026",
            start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
        )

        pr = await service.create_purchase_request(
            org_id=org_id,
            requested_by=user_id,
            fiscal_year_id=fy.id,
            title="Test PR",
            estimated_amount=1000.00,
        )

        await service.submit_purchase_request(pr.id, org_id)

        with pytest.raises(ValueError, match="Only draft"):
            await service.submit_purchase_request(pr.id, org_id)

    async def test_pr_status_flow(self, db_session: AsyncSession, sample_org_data):
        """Test the full purchase request status flow"""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")

        fy = await service.create_fiscal_year(
            org_id=org_id,
            created_by=user_id,
            name="FY2026",
            start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
        )
        cat = await service.create_budget_category(org_id=org_id, name="Equipment")
        budget = await service.create_budget(
            org_id=org_id,
            created_by=user_id,
            fiscal_year_id=fy.id,
            category_id=cat.id,
            amount_budgeted=100000.00,
        )

        pr = await service.create_purchase_request(
            org_id=org_id,
            requested_by=user_id,
            fiscal_year_id=fy.id,
            budget_id=budget.id,
            title="Engine Parts",
            estimated_amount=5000.00,
        )

        # Submit → Approve manually (no chain configured)
        submitted = await service.submit_purchase_request(pr.id, org_id)
        assert submitted.status == PurchaseRequestStatus.PENDING_APPROVAL

        # Mark ordered (need to set approved first)
        submitted.status = PurchaseRequestStatus.APPROVED
        await db_session.flush()

        ordered = await service.mark_pr_ordered(pr.id, org_id)
        assert ordered.status == PurchaseRequestStatus.ORDERED

        received = await service.mark_pr_received(pr.id, org_id)
        assert received.status == PurchaseRequestStatus.RECEIVED

        # Payment needs a receipt on file (owner decision 2026-11-01).
        receipt = Document(organization_id=org_id, name="Receipt", file_name="r.pdf")
        db_session.add(receipt)
        await db_session.flush()
        received.receipt_document_id = receipt.id
        paid = await service.mark_pr_paid(pr.id, org_id, actual_amount=4800.00)
        assert paid.status == PurchaseRequestStatus.PAID
        assert float(paid.actual_amount) == 4800.00


# ============================================
# Expense Report Tests
# ============================================


class TestExpenseReportService:
    """Tests for expense report workflows"""

    async def test_create_expense_report_with_items(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Test creating an expense report with line items"""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")

        fy = await service.create_fiscal_year(
            org_id=org_id,
            created_by=user_id,
            name="FY2026",
            start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
        )

        er = await service.create_expense_report(
            org_id=org_id,
            submitted_by=user_id,
            fiscal_year_id=fy.id,
            title="March Training Expenses",
            line_items=[
                {
                    "description": "Conference registration",
                    "amount": 250.00,
                    "date_incurred": datetime(2026, 3, 1, tzinfo=timezone.utc),
                    "expense_type": "conference",
                },
                {
                    "description": "Hotel",
                    "amount": 450.00,
                    "date_incurred": datetime(2026, 3, 1, tzinfo=timezone.utc),
                    "expense_type": "travel",
                },
            ],
        )

        assert er.title == "March Training Expenses"
        assert er.report_number.startswith("ER-2026-")
        assert float(er.total_amount) == 700.00

    async def test_submit_empty_expense_report_fails(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Test that empty expense reports cannot be submitted"""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")

        fy = await service.create_fiscal_year(
            org_id=org_id,
            created_by=user_id,
            name="FY2026",
            start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
        )

        er = await service.create_expense_report(
            org_id=org_id,
            submitted_by=user_id,
            fiscal_year_id=fy.id,
            title="Empty Report",
        )

        with pytest.raises(ValueError, match="line items"):
            await service.submit_expense_report(er.id, org_id)


# ============================================
# Dues Tests
# ============================================


class TestDuesService:
    """Tests for dues management"""

    async def test_create_dues_schedule(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Test creating a dues schedule"""
        service = FinanceService(db_session)
        org_id = sample_org_data["id"]
        user_id = sample_org_data.get("admin_id", "test-user-id")

        schedule = await service.create_dues_schedule(
            org_id=org_id,
            created_by=user_id,
            name="2026 Annual Dues",
            amount=250.00,
            frequency="annual",
            due_date=datetime(2026, 3, 1, tzinfo=timezone.utc),
        )

        assert schedule.name == "2026 Annual Dues"
        assert float(schedule.amount) == 250.00

    async def test_dues_summary_empty(self, db_session: AsyncSession, sample_org_data):
        """Test dues summary with no data"""
        service = FinanceService(db_session)
        summary = await service.get_dues_summary(sample_org_data["id"])
        assert summary["total_expected"] == 0
        assert summary["collection_rate"] == 0

    def test_dues_schedule_update_accepts_integer_grace_period(self):
        """grace_period_days is an int column (app/models/finance.py); a
        decimal_places constraint copy-pasted from the neighboring Decimal
        fields made pydantic-core raise TypeError on every valid integer
        instead of validating it, breaking every dues-schedule update that
        touched this field."""
        from app.schemas.finance import DuesScheduleUpdate

        update = DuesScheduleUpdate(grace_period_days=5)
        assert update.grace_period_days == 5


# ============================================
# Dashboard Tests
# ============================================


class TestDashboardService:
    """Tests for the finance dashboard"""

    async def test_dashboard_returns_data(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Test that dashboard returns structured data"""
        service = FinanceService(db_session)
        dashboard = await service.get_dashboard(sample_org_data["id"])

        assert "budget_health" in dashboard
        assert "pending_approvals_count" in dashboard
        assert "pending_purchase_requests" in dashboard
        assert "dues_collection_rate" in dashboard
        assert dashboard["pending_approvals_count"] == 0


# ============================================
# Request Number Allocation Tests
# ============================================


class TestRequestNumberAllocation:
    """Per-org number uniqueness + the retry-on-conflict allocator
    (migration 20260801_0011 replaced the global unique with a per-org
    composite, and the generator became MAX-based with savepoint retries)."""

    async def _make_second_org(self, db_session: AsyncSession):
        org_id = str(uuid.uuid4())
        user_id = str(uuid.uuid4())
        await db_session.execute(
            text(
                "INSERT INTO organizations (id, name, organization_type, slug, "
                "timezone) VALUES (:id, :name, 'fire_department', :slug, 'UTC')"
            ),
            {
                "id": org_id,
                "name": "Second Finance Dept",
                "slug": f"fin2-{org_id[:8]}",
            },
        )
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) VALUES (:id, :org, :un, "
                "'Fin', 'Two', :em, 'hashed', 'active')"
            ),
            {
                "id": user_id,
                "org": org_id,
                "un": f"fin2-{user_id[:8]}",
                "em": f"fin2-{user_id[:8]}@test.com",
            },
        )
        await db_session.flush()
        return org_id, user_id

    async def _fiscal_year(self, service, org_id, user_id):
        return await service.create_fiscal_year(
            org_id=org_id,
            created_by=user_id,
            name="FY2026",
            start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
        )

    async def test_two_orgs_share_the_same_first_number(
        self, db_session: AsyncSession, sample_org_data
    ):
        """Numbering is per org: org B's first PR of the year must get
        PR-2026-0001 even though org A already has it (the old global
        unique made this insert fail)."""
        service = FinanceService(db_session)
        org_a, user_a = sample_org_data["id"], sample_org_data["admin_id"]
        org_b, user_b = await self._make_second_org(db_session)

        fy_a = await self._fiscal_year(service, org_a, user_a)
        fy_b = await self._fiscal_year(service, org_b, user_b)

        pr_a = await service.create_purchase_request(
            org_id=org_a,
            requested_by=user_a,
            fiscal_year_id=fy_a.id,
            title="A",
            estimated_amount=100.00,
        )
        pr_b = await service.create_purchase_request(
            org_id=org_b,
            requested_by=user_b,
            fiscal_year_id=fy_b.id,
            title="B",
            estimated_amount=100.00,
        )

        assert pr_a.request_number == "PR-2026-0001"
        assert pr_b.request_number == "PR-2026-0001"

    async def test_deleted_numbers_are_never_reissued(
        self, db_session: AsyncSession, sample_org_data
    ):
        """MAX-based generation: after 0001 is deleted, the next number is
        0003 — count()+1 would have re-issued 0002 and collided."""
        service = FinanceService(db_session)
        org_id, user_id = sample_org_data["id"], sample_org_data["admin_id"]
        fy = await self._fiscal_year(service, org_id, user_id)

        pr1 = await service.create_purchase_request(
            org_id=org_id,
            requested_by=user_id,
            fiscal_year_id=fy.id,
            title="One",
            estimated_amount=100.00,
        )
        await service.create_purchase_request(
            org_id=org_id,
            requested_by=user_id,
            fiscal_year_id=fy.id,
            title="Two",
            estimated_amount=100.00,
        )
        await db_session.execute(
            text("DELETE FROM purchase_requests WHERE id = :id"), {"id": pr1.id}
        )

        pr3 = await service.create_purchase_request(
            org_id=org_id,
            requested_by=user_id,
            fiscal_year_id=fy.id,
            title="Three",
            estimated_amount=100.00,
        )
        assert pr3.request_number == "PR-2026-0003"

    async def test_collision_retries_inside_a_savepoint(
        self, db_session: AsyncSession, sample_org_data, monkeypatch
    ):
        """A number collision (as a concurrent transaction would cause) is
        retried with an offset and never poisons the outer transaction."""
        service = FinanceService(db_session)
        org_id, user_id = sample_org_data["id"], sample_org_data["admin_id"]
        fy = await self._fiscal_year(service, org_id, user_id)

        pr1 = await service.create_purchase_request(
            org_id=org_id,
            requested_by=user_id,
            fiscal_year_id=fy.id,
            title="First",
            estimated_amount=100.00,
        )

        original = FinanceService._generate_request_number
        offsets = []

        async def collide_once(self, org_id, prefix, fiscal_year_id, offset=0):
            offsets.append(offset)
            if offset == 0:
                return pr1.request_number  # simulate a concurrent taker
            return await original(self, org_id, prefix, fiscal_year_id, offset)

        monkeypatch.setattr(FinanceService, "_generate_request_number", collide_once)

        pr2 = await service.create_purchase_request(
            org_id=org_id,
            requested_by=user_id,
            fiscal_year_id=fy.id,
            title="Second",
            estimated_amount=100.00,
        )

        assert offsets == [0, 1]
        assert pr2.request_number != pr1.request_number
        # The outer transaction survived the rolled-back savepoint: both
        # rows are still queryable.
        both = await service.list_purchase_requests(
            org_id, PaginationParams(skip=0, limit=100)
        )
        assert {p.id for p in both} == {pr1.id, pr2.id}

    async def test_expense_and_check_numbers_are_per_org_too(
        self, db_session: AsyncSession, sample_org_data
    ):
        service = FinanceService(db_session)
        org_a, user_a = sample_org_data["id"], sample_org_data["admin_id"]
        org_b, user_b = await self._make_second_org(db_session)
        fy_a = await self._fiscal_year(service, org_a, user_a)
        fy_b = await self._fiscal_year(service, org_b, user_b)

        er_a = await service.create_expense_report(
            org_id=org_a, submitted_by=user_a, fiscal_year_id=fy_a.id, title="A"
        )
        er_b = await service.create_expense_report(
            org_id=org_b, submitted_by=user_b, fiscal_year_id=fy_b.id, title="B"
        )
        assert er_a.report_number == er_b.report_number == "ER-2026-0001"

        cr_a = await service.create_check_request(
            org_id=org_a,
            requested_by=user_a,
            fiscal_year_id=fy_a.id,
            payee_name="Vendor",
            amount=10.00,
        )
        cr_b = await service.create_check_request(
            org_id=org_b,
            requested_by=user_b,
            fiscal_year_id=fy_b.id,
            payee_name="Vendor",
            amount=10.00,
        )
        assert cr_a.request_number == cr_b.request_number == "CK-2026-0001"
