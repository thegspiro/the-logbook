"""Locking a fiscal year sees a request submitted while the lock waited.

A year closing for year-end still takes new requests (owner decision
2026-12-18), so a submission can commit while ``lock_fiscal_year`` waits for
the year's row. Under InnoDB's REPEATABLE READ, the Treasurer's transaction has
already read (signing in reads the user), and a plain SELECT answers from that
older snapshot: the open-items scan would miss the submission, the year would
lock, and the request could then be neither paid nor cancelled. The scan is a
NOWAIT locking read when it guards the lock, which sees the latest committed
rows, and refuses rather than waits on a row another transaction is changing
(a submission locks its request before the year).

Two real, independently committing sessions, because the savepoint-based
``db_session`` never commits and so cannot show cross-transaction visibility.
"""

import uuid
from datetime import datetime, timezone
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.core.database import database_manager
from app.models.finance import (
    FiscalYear,
    FiscalYearStatus,
    PurchaseRequest,
    PurchaseRequestStatus,
)
from app.models.user import Organization, User, UserStatus
from app.services.finance_service import FinanceService

pytestmark = pytest.mark.integration


@pytest.fixture
async def two_sessions(_initialize_database):
    factory = database_manager.session_factory
    sessions = [factory(), factory()]
    try:
        yield sessions
    finally:
        for session in sessions:
            await session.rollback()
            await session.close()


async def _closing_year(session):
    slug = f"fy-lock-snapshot-{uuid.uuid4().hex[:12]}"
    org = Organization(name="Lock Race VFD", slug=slug)
    session.add(org)
    await session.flush()
    user = User(
        organization_id=org.id,
        username=f"treasurer-{slug}",
        email=f"{slug}@example.test",
        first_name="Pat",
        last_name="Treasurer",
        status=UserStatus.ACTIVE,
    )
    session.add(user)
    await session.flush()
    year = FiscalYear(
        organization_id=org.id,
        name="FY2026",
        start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
        end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
        status=FiscalYearStatus.CLOSED,
        created_by=user.id,
    )
    session.add(year)
    await session.commit()
    return org.id, user.id, year.id


async def _teardown(org_id, user_id, year_id):
    cleanup = database_manager.session_factory()
    try:
        await cleanup.execute(
            PurchaseRequest.__table__.delete().where(
                PurchaseRequest.organization_id == org_id
            )
        )
        await cleanup.execute(
            FiscalYear.__table__.delete().where(FiscalYear.id == year_id)
        )
        await cleanup.execute(User.__table__.delete().where(User.id == user_id))
        await cleanup.execute(
            Organization.__table__.delete().where(Organization.id == org_id)
        )
        await cleanup.commit()
    finally:
        await cleanup.close()


def _late_request(org_id, user_id, year_id, status):
    return PurchaseRequest(
        organization_id=org_id,
        fiscal_year_id=year_id,
        request_number=f"PR-{uuid.uuid4().hex[:8]}",
        title="Hose fittings",
        estimated_amount=Decimal("90.00"),
        requested_by=user_id,
        status=status,
    )


class TestLockingAClosingYear:
    async def test_a_submission_committed_after_the_snapshot_holds_the_lock_back(
        self, two_sessions
    ):
        member, treasurer = two_sessions
        org_id, user_id, year_id = await _closing_year(treasurer)
        try:
            # The Treasurer's request has read before the lock, as signing in
            # does, so its snapshot predates the member's submission.
            await treasurer.execute(select(User.id).where(User.id == user_id))

            member.add(
                _late_request(org_id, user_id, year_id, PurchaseRequestStatus.SUBMITTED)
            )
            await member.commit()

            with pytest.raises(ValueError, match="open item"):
                await FinanceService(treasurer).lock_fiscal_year(
                    year_id, org_id, locked_by=user_id, notes="Reconciled"
                )
        finally:
            await treasurer.rollback()
            await _teardown(org_id, user_id, year_id)

    async def test_a_request_being_changed_refuses_the_lock_rather_than_waiting(
        self, two_sessions
    ):
        member, treasurer = two_sessions
        org_id, user_id, year_id = await _closing_year(treasurer)
        setup = database_manager.session_factory()
        try:
            draft = _late_request(org_id, user_id, year_id, PurchaseRequestStatus.DRAFT)
            setup.add(draft)
            await setup.commit()
            draft_id = draft.id
        finally:
            await setup.close()
        try:
            # A submission in flight: the member's transaction holds the
            # request's row and has not committed.
            row = (
                await member.execute(
                    select(PurchaseRequest)
                    .where(PurchaseRequest.id == draft_id)
                    .with_for_update()
                )
            ).scalar_one()
            row.status = PurchaseRequestStatus.SUBMITTED
            await member.flush()

            with pytest.raises(ValueError, match="being changed right now"):
                await FinanceService(treasurer).lock_fiscal_year(
                    year_id, org_id, locked_by=user_id, notes="Reconciled"
                )
        finally:
            await member.rollback()
            await treasurer.rollback()
            await _teardown(org_id, user_id, year_id)
