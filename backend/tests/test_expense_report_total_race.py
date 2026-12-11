"""An expense report's total, recomputed beside a line another request added.

``_recalculate_report_total`` sets the report's total from a SUM over its
lines once the report row is locked. The lock serializes the writers, but a
plain SELECT under InnoDB's REPEATABLE READ answers from the snapshot the
request's first read opened, so a line another request committed while this
one waited on the lock was missing from the sum: the report's total came out
lower than its lines, and submission chose the approval chain, applied the
advance and paid from that total (app-review FIN2-52). The sum is now a
locking read, which reads the latest committed lines (CLAUDE.md pitfall #27).

These tests use REAL, independently committing sessions: the savepoint-based
``db_session`` fixture never commits, so it cannot show one transaction a row
another has committed. Everything they create is removed explicitly.
"""

import uuid
from datetime import datetime, timezone
from decimal import Decimal

import pytest
from sqlalchemy import func, select

from app.core.database import database_manager
from app.models.finance import ExpenseLineItem, ExpenseReport, FiscalYearStatus
from app.models.user import User
from app.services.finance_service import FinanceEntityNotFoundError, FinanceService
from tests.test_finance_budget_owners import _org, _position, _user, _year
from tests.test_finance_line_receipt_race import _teardown

pytestmark = pytest.mark.integration


def _line(description: str, amount: int) -> dict:
    return {
        "description": description,
        "amount": amount,
        "date_incurred": datetime(2026, 3, 2, tzinfo=timezone.utc),
    }


@pytest.fixture
async def report(_initialize_database):
    """A member's draft report with two 50.00 lines, committed; removed
    afterwards."""
    setup = database_manager.session_factory()
    try:
        org_id = await _org(setup, f"total{uuid.uuid4().hex[:6]}")
        member = await _position(setup, org_id, "Member", ["finance.request"])
        alice = await _user(setup, org_id, "alice", [member])
        year = _year(org_id, "FY2026", FiscalYearStatus.ACTIVE, alice.id, 2026)
        setup.add(year)
        await setup.flush()
        er = await FinanceService(setup).create_expense_report(
            org_id,
            alice.id,
            fiscal_year_id=year.id,
            title="Conference",
            line_items=[_line("Hotel", 50), _line("Parking", 50)],
        )
        await setup.commit()
        ids = {"org_id": org_id, "user_id": str(alice.id), "er_id": str(er.id)}
    finally:
        await setup.close()
    try:
        yield ids
    finally:
        await _teardown(ids)


async def _add_line_elsewhere(ids: dict, description: str, amount: int) -> None:
    other = database_manager.session_factory()
    try:
        await FinanceService(other).add_expense_line_item(
            ids["er_id"],
            ids["org_id"],
            requester_id=ids["user_id"],
            **_line(description, amount),
        )
        await other.commit()
    finally:
        await other.close()


async def _stored_total_and_line_sum(er_id: str) -> tuple[Decimal, Decimal]:
    reader = database_manager.session_factory()
    try:
        total = await reader.scalar(
            select(ExpenseReport.total_amount).where(ExpenseReport.id == er_id)
        )
        line_sum = await reader.scalar(
            select(func.sum(ExpenseLineItem.amount)).where(
                ExpenseLineItem.expense_report_id == er_id
            )
        )
        return Decimal(total), Decimal(line_sum)
    finally:
        await reader.close()


async def test_a_line_committed_while_another_waits_is_in_the_total(report):
    request = database_manager.session_factory()
    try:
        # What get_current_user does first: a plain read, which fixes the
        # request transaction's REPEATABLE READ snapshot before the other
        # line commits.
        await request.execute(select(User).where(User.id == report["user_id"]))
        await _add_line_elsewhere(report, "Meals", 30)

        await FinanceService(request).add_expense_line_item(
            report["er_id"],
            report["org_id"],
            requester_id=report["user_id"],
            **_line("Taxi", 20),
        )
        await request.commit()
    finally:
        await request.close()

    total, line_sum = await _stored_total_and_line_sum(report["er_id"])
    assert line_sum == Decimal("150.00")
    assert total == Decimal("150.00")


async def test_an_edit_to_a_line_deleted_while_it_waited_is_not_found(report):
    """``_draft_line`` re-reads the line under the report's lock. Taken from
    the request's stale ``line_items``, a line another request deleted was
    still there, and the edit's UPDATE matched no row: StaleDataError, a 500
    for what is an ordinary "that line is gone" (app-review FIN2-53)."""
    reader = database_manager.session_factory()
    try:
        line_id = await reader.scalar(
            select(ExpenseLineItem.id).where(
                ExpenseLineItem.expense_report_id == report["er_id"],
                ExpenseLineItem.description == "Hotel",
            )
        )
    finally:
        await reader.close()

    request = database_manager.session_factory()
    try:
        await request.execute(select(User).where(User.id == report["user_id"]))
        other = database_manager.session_factory()
        try:
            await FinanceService(other).delete_expense_line_item(
                report["er_id"],
                line_id,
                report["org_id"],
                requester_id=report["user_id"],
            )
            await other.commit()
        finally:
            await other.close()

        with pytest.raises(FinanceEntityNotFoundError):
            await FinanceService(request).update_expense_line_item(
                report["er_id"],
                line_id,
                report["org_id"],
                requester_id=report["user_id"],
                description="Hotel, two nights",
            )
        await request.rollback()
    finally:
        await request.close()

    total, line_sum = await _stored_total_and_line_sum(report["er_id"])
    assert (total, line_sum) == (Decimal("50.00"), Decimal("50.00"))
