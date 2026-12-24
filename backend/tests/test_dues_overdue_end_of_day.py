"""Dues become overdue once their due day has ended (FIN2-6).

Owner decision 2026-12-16: a member may pay on the due date itself, so dues
read Overdue from the department's midnight after the due date, not from the
start of it. The due date is stored as the start of the due day on the
department's calendar, which is why the rule needs the department's zone.
"""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import PaginationParams
from app.models.finance import DuesFrequency, DuesSchedule, DuesStatus, MemberDues
from app.models.user import Organization
from app.services.dues_reminders import DUE_SOON, OVERDUE, reminder_kind
from app.services.dues_terms import overdue_cutoff
from app.services.finance_service import FinanceService, effective_dues_status
from app.services.scheduled_tasks import run_mark_overdue_dues
from app.utils.org_timezone import local_day_start_utc, today_in
from tests.test_finance_approver_enforcement import _make_member, _make_org

NY = ZoneInfo("America/New_York")
# Midnight at the start of 10 December 2026 in New York.
DUE = datetime(2026, 12, 10, 5, 0, tzinfo=timezone.utc)
EVENING_OF_THE_DUE_DAY = datetime(2026, 12, 11, 1, 0, tzinfo=timezone.utc)
JUST_AFTER_MIDNIGHT = datetime(2026, 12, 11, 5, 30, tzinfo=timezone.utc)


@pytest.mark.unit
class TestTheRule:
    def test_unpaid_dues_are_not_overdue_on_their_due_date(self):
        status = effective_dues_status(
            DuesStatus.PENDING,
            DUE.replace(tzinfo=None),
            Decimal("0"),
            Decimal("100"),
            overdue_cutoff(EVENING_OF_THE_DUE_DAY, NY),
        )
        assert status == DuesStatus.PENDING

    def test_they_are_overdue_from_the_next_midnight(self):
        status = effective_dues_status(
            DuesStatus.PENDING,
            DUE,
            Decimal("0"),
            Decimal("100"),
            overdue_cutoff(JUST_AFTER_MIDNIGHT, NY),
        )
        assert status == DuesStatus.OVERDUE

    def test_the_overdue_email_waits_for_the_day_after(self):
        dues = SimpleNamespace(
            status=DuesStatus.PENDING,
            amount_paid=Decimal("0"),
            amount_due=Decimal("100"),
            due_date=DUE,
            due_reminder_sent_at=None,
            overdue_reminder_sent_at=None,
        )
        assert reminder_kind(dues, EVENING_OF_THE_DUE_DAY, NY) == DUE_SOON
        assert reminder_kind(dues, JUST_AFTER_MIDNIGHT, NY) == OVERDUE


@pytest.fixture
async def dept(db_session: AsyncSession):
    org_id = await _make_org(db_session)
    org = await db_session.get(Organization, org_id)
    org.timezone = "America/New_York"
    treasurer = await _make_member(
        db_session, org_id, "finance.view", "finance.manage", first_name="Tess"
    )
    today = today_in(NY)
    schedule = DuesSchedule(
        organization_id=org_id,
        name="Annual dues",
        amount=Decimal("100.00"),
        frequency=DuesFrequency.ANNUAL,
        due_date=local_day_start_utc(today, NY),
        created_by=treasurer.id,
    )
    db_session.add(schedule)
    await db_session.flush()

    def owed(member, due_day) -> MemberDues:
        dues = MemberDues(
            organization_id=org_id,
            dues_schedule_id=schedule.id,
            user_id=member.id,
            amount_due=Decimal("100.00"),
            amount_paid=Decimal("0.00"),
            status=DuesStatus.PENDING,
            due_date=local_day_start_utc(due_day, NY),
            billing_period=str(due_day.year),
        )
        db_session.add(dues)
        return dues

    due_today = owed(treasurer, today)
    other = await _make_member(db_session, org_id, "finance.request", first_name="Ola")
    due_yesterday = owed(other, today - timedelta(days=1))
    await db_session.flush()
    return SimpleNamespace(
        org_id=org_id, due_today=due_today, due_yesterday=due_yesterday
    )


@pytest.mark.integration
class TestWhatTheScreensAndTasksSay:
    async def test_the_daily_task_leaves_dues_due_today_pending(self, db_session, dept):
        await run_mark_overdue_dues(db_session)
        statuses = dict(
            (
                await db_session.execute(
                    select(MemberDues.id, MemberDues.status).where(
                        MemberDues.organization_id == dept.org_id
                    )
                )
            ).all()
        )
        assert statuses[dept.due_today.id] == DuesStatus.PENDING
        assert statuses[dept.due_yesterday.id] == DuesStatus.OVERDUE

    async def test_the_overdue_list_and_summary_leave_out_dues_due_today(
        self, db_session, dept
    ):
        service = FinanceService(db_session)
        overdue = await service.list_member_dues(
            dept.org_id, PaginationParams(skip=0, limit=100), status="overdue"
        )
        assert [row["id"] for row in overdue] == [dept.due_yesterday.id]
        summary = await service.get_dues_summary(dept.org_id)
        assert summary["members_overdue"] == 1
