"""Finance rules the owner decided on 2026-12-16, against the database.

* a request's budget line is from the request's own fiscal year (FIN2-3);
* two fiscal years cannot share a day (FIN2-8);
* a cash advance return is not deleted while a QuickBooks export is being
  written, since the file may already carry it (FIN2-33);
* no two steps of an approval chain share a place, and reordering a chain is
  all or nothing (FIN2-34, FIN2-36);
* an expense report's lines are read under the report's lock (FIN2-55).
"""

import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import database_manager
from app.models.finance import (
    ApprovalChainStep,
    Budget,
    BudgetCategory,
    ExportLog,
    FiscalYearStatus,
)
from app.models.user import User
from app.services.finance_service import ExportInProgressError, FinanceService
from tests.test_expense_report_total_race import (  # noqa: F401 (fixture)
    _add_line_elsewhere,
    _line,
    report,
)
from tests.test_finance_approver_enforcement import _client, _make_member, _make_org

pytestmark = pytest.mark.integration


def _day(year: int, month: int, day: int) -> datetime:
    return datetime(year, month, day, tzinfo=timezone.utc)


@pytest.fixture
async def books(db_session: AsyncSession):
    """A department with a FY2026 and a FY2027, and one budget line in each."""
    org_id = await _make_org(db_session)
    officer = await _make_member(
        db_session, org_id, "finance.manage", "finance.configure_approvals"
    )
    service = FinanceService(db_session)
    category = BudgetCategory(organization_id=org_id, name="Equipment")
    db_session.add(category)
    await db_session.flush()
    years, lines = {}, {}
    for number in (2026, 2027):
        year = await service.create_fiscal_year(
            org_id,
            officer.id,
            name=f"FY{number}",
            start_date=_day(number, 1, 1),
            end_date=_day(number, 12, 31),
        )
        year.status = FiscalYearStatus.ACTIVE
        line = Budget(
            organization_id=org_id,
            fiscal_year_id=year.id,
            category_id=category.id,
            amount_budgeted=Decimal("5000"),
            created_by=officer.id,
        )
        db_session.add(line)
        years[number], lines[number] = year, line
    await db_session.flush()
    return SimpleNamespace(
        org_id=org_id, officer=officer, service=service, years=years, lines=lines
    )


class TestABudgetLineIsFromTheRequestsOwnYear:
    async def test_a_purchase_request_is_refused_another_years_line(self, books):
        with pytest.raises(ValueError, match="belongs to FY2026"):
            await books.service.create_purchase_request(
                books.org_id,
                books.officer.id,
                fiscal_year_id=books.years[2027].id,
                budget_id=books.lines[2026].id,
                title="Radios",
                estimated_amount=Decimal("300"),
            )

    async def test_moving_a_request_to_another_year_needs_a_new_line(self, books):
        pr = await books.service.create_purchase_request(
            books.org_id,
            books.officer.id,
            fiscal_year_id=books.years[2026].id,
            budget_id=books.lines[2026].id,
            title="Radios",
            estimated_amount=Decimal("300"),
        )
        with pytest.raises(ValueError, match="belongs to FY2026"):
            await books.service.update_purchase_request(
                pr.id, books.org_id, fiscal_year_id=books.years[2027].id
            )
        moved = await books.service.update_purchase_request(
            pr.id,
            books.org_id,
            fiscal_year_id=books.years[2027].id,
            budget_id=books.lines[2027].id,
        )
        assert moved.budget_id == books.lines[2027].id

    async def test_a_request_saved_before_the_rule_is_refused_at_submit(
        self, db_session, books
    ):
        pr = await books.service.create_purchase_request(
            books.org_id,
            books.officer.id,
            fiscal_year_id=books.years[2027].id,
            title="Radios",
            estimated_amount=Decimal("300"),
        )
        pr.budget_id = books.lines[2026].id
        await db_session.flush()
        with pytest.raises(ValueError, match="belongs to FY2026"):
            await books.service.submit_purchase_request(pr.id, books.org_id)

    async def test_an_expense_line_and_a_check_request_are_refused_too(self, books):
        with pytest.raises(ValueError, match="belongs to FY2026"):
            await books.service.create_expense_report(
                books.org_id,
                books.officer.id,
                fiscal_year_id=books.years[2027].id,
                title="Conference",
                line_items=[{**_line("Hotel", 50), "budget_id": books.lines[2026].id}],
            )
        with pytest.raises(ValueError, match="belongs to FY2026"):
            await books.service.create_check_request(
                books.org_id,
                books.officer.id,
                fiscal_year_id=books.years[2027].id,
                budget_id=books.lines[2026].id,
                payee_name="Acme",
                amount=Decimal("75"),
            )


class TestFiscalYearsCannotShareADay:
    async def _create(self, books, start, end):
        return await books.service.create_fiscal_year(
            books.org_id, books.officer.id, name="New", start_date=start, end_date=end
        )

    async def test_one_shared_day_is_an_overlap(self, books):
        with pytest.raises(ValueError, match="overlap FY2027"):
            await self._create(books, _day(2027, 12, 31), _day(2028, 12, 30))

    async def test_a_year_starting_the_next_day_is_accepted(self, books):
        year = await self._create(books, _day(2028, 1, 1), _day(2028, 12, 31))
        assert year.id

    async def test_an_edit_is_checked_against_the_others_not_itself(self, books):
        year = books.years[2026]
        await books.service.update_fiscal_year(
            year.id, books.org_id, start_date=_day(2025, 12, 1)
        )
        with pytest.raises(ValueError, match="overlap FY2027"):
            await books.service.update_fiscal_year(
                year.id, books.org_id, end_date=_day(2027, 1, 1)
            )

    async def test_another_departments_years_do_not_count(self, db_session, books):
        other = await _make_org(db_session)
        officer = await _make_member(db_session, other, "finance.manage")
        year = await books.service.create_fiscal_year(
            other,
            officer.id,
            name="Theirs",
            start_date=_day(2026, 1, 1),
            end_date=_day(2026, 12, 31),
        )
        assert year.id


class TestAReturnIsNotDeletedUnderARunningExport:
    async def test_refused_until_the_export_ends(self, db_session, books):
        started = datetime.now(timezone.utc)
        export = ExportLog(
            organization_id=books.org_id,
            export_type="transactions",
            date_range_start=started - timedelta(days=30),
            date_range_end=started,
            record_count=0,
            file_format="csv",
            exported_by=books.officer.id,
            exported_at=started,
            status="pending",
        )
        db_session.add(export)
        await db_session.flush()

        with pytest.raises(ExportInProgressError, match="may already include"):
            await books.service.delete_advance_return(
                books.org_id, str(uuid.uuid4()), str(uuid.uuid4())
            )

        # Over, so the ordinary checks answer: there is no such advance here.
        export.status = "completed"
        await db_session.flush()
        with pytest.raises(ValueError, match="not found") as refused:
            await books.service.delete_advance_return(
                books.org_id, str(uuid.uuid4()), str(uuid.uuid4())
            )
        assert not isinstance(refused.value, ExportInProgressError)


def _step(order: int, name: str) -> dict:
    return {
        "step_order": order,
        "name": name,
        "step_type": "approval",
        "allow_self_approval": False,
    }


async def _order(db: AsyncSession, chain_id: str) -> list[tuple[str, int]]:
    rows = await db.execute(
        select(ApprovalChainStep.name, ApprovalChainStep.step_order)
        .where(ApprovalChainStep.chain_id == chain_id)
        .order_by(ApprovalChainStep.step_order)
    )
    return [(name, order) for name, order in rows.all()]


class TestTheOrderOfAChainsSteps:
    async def _chain(self, books):
        return await books.service.create_approval_chain(
            books.org_id,
            books.officer.id,
            name="Purchases",
            applies_to="purchase_request",
            steps=[_step(1, "Captain"), _step(2, "Treasurer"), _step(3, "Chief")],
        )

    async def test_two_steps_cannot_share_a_place(self, books):
        with pytest.raises(ValueError, match="both be step 1"):
            await books.service.create_approval_chain(
                books.org_id,
                books.officer.id,
                name="Tied",
                applies_to="purchase_request",
                steps=[_step(1, "Captain"), _step(1, "Treasurer")],
            )
        chain = await self._chain(books)
        with pytest.raises(ValueError, match="both be step 2"):
            await books.service.add_chain_step(
                chain.id, books.org_id, **_step(2, "Trustee")
            )
        with pytest.raises(ValueError, match="both be step 3"):
            await books.service.update_chain_step(
                chain.steps[0].id, chain.id, books.org_id, step_order=3
            )

    async def test_a_reorder_is_one_request(self, db_session, books):
        chain = await self._chain(books)
        ids = {step.name: str(step.id) for step in chain.steps}
        async with _client(db_session, books.officer) as client:
            answer = await client.put(
                f"/finance/approval-chains/{chain.id}/step-order",
                json={"step_ids": [ids["Chief"], ids["Captain"], ids["Treasurer"]]},
            )
        assert answer.status_code == 200, answer.text
        assert await _order(db_session, chain.id) == [
            ("Chief", 1),
            ("Captain", 2),
            ("Treasurer", 3),
        ]

    async def test_a_list_that_misses_a_step_changes_nothing(self, db_session, books):
        chain = await self._chain(books)
        ids = [str(step.id) for step in chain.steps]
        for stale in (ids[:2], [*ids[:2], ids[1]], [*ids, str(uuid.uuid4())]):
            with pytest.raises(ValueError, match="have changed"):
                await books.service.reorder_chain_steps(chain.id, books.org_id, stale)
        assert await _order(db_session, chain.id) == [
            ("Captain", 1),
            ("Treasurer", 2),
            ("Chief", 3),
        ]

    async def test_another_departments_chain_is_not_found(self, db_session, books):
        chain = await self._chain(books)
        other = await _make_org(db_session)
        with pytest.raises(ValueError, match="not found"):
            await books.service.reorder_chain_steps(
                chain.id, other, [str(step.id) for step in chain.steps]
            )

    async def test_deleting_a_step_closes_the_gap(self, db_session, books):
        chain = await self._chain(books)
        await books.service.delete_chain_step(chain.steps[0].id, chain.id, books.org_id)
        assert await _order(db_session, chain.id) == [("Treasurer", 1), ("Chief", 2)]


async def test_a_report_locked_for_submission_has_the_lines_committed_meanwhile(
    report,  # noqa: F811
):
    """Real, separately committing sessions: the line lands after this request's
    snapshot opened and before it takes the report's lock (FIN2-55)."""
    request = database_manager.session_factory()
    try:
        await request.execute(select(User).where(User.id == report["user_id"]))
        await _add_line_elsewhere(report, "Meals", 30)

        locked = await FinanceService(request).get_expense_report(
            report["er_id"], report["org_id"], for_update=True
        )
        assert sorted(item.description for item in locked.line_items) == [
            "Hotel",
            "Meals",
            "Parking",
        ]
        await request.rollback()
    finally:
        await request.close()
