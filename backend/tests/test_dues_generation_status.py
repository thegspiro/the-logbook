"""Dues generated against a due date already past start out overdue.

Workflow review W66: the treasurer created "2026 Annual Dues", due 1 March,
in October, and generated them. Every member read "Pending" and the Overdue
filter came back empty, because only the daily ``run_mark_overdue_dues``
moves a record to OVERDUE.
"""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from zoneinfo import ZoneInfo

import pytest

from app.models.finance import DuesFrequency, DuesStatus, MemberDues
from app.services.dues_terms import overdue_cutoff
from app.services.finance_service import FinanceService

pytestmark = [pytest.mark.unit]


@pytest.fixture(autouse=True)
def _department_on_utc(monkeypatch):
    """The scripted session below has no organization row to read a zone from."""

    async def cutoff(_db, _org_id):
        return overdue_cutoff(datetime.now(timezone.utc), ZoneInfo("UTC"))

    async def zone(_db, _org_id):
        return ZoneInfo("UTC")

    monkeypatch.setattr("app.services.finance_service.dues_cutoff", cutoff)
    monkeypatch.setattr(
        "app.services.finance_service.resolve_scheduling_timezone", zone
    )


def _service(due_date: datetime, is_active: bool = True) -> tuple[FinanceService, list]:
    members = [SimpleNamespace(id="u-1"), SimpleNamespace(id="u-2")]
    users_result = MagicMock()
    users_result.scalars.return_value.all.return_value = members
    none_billed = MagicMock()
    none_billed.all.return_value = []

    db = MagicMock()
    db.execute = AsyncMock(side_effect=[users_result, none_billed])
    db.flush = AsyncMock()
    added: list = []
    db.add = MagicMock(side_effect=added.append)

    service = FinanceService(db)
    # A schedule from before the 2026-11-01 terms: bills every member, so the
    # stand-in needs no membership types or fiscal year.
    schedule = SimpleNamespace(
        amount=Decimal("120.00"),
        due_date=due_date,
        terms_effective_at=None,
        frequency=DuesFrequency.ANNUAL,
        fiscal_year_id=None,
        is_active=is_active,
    )
    db.scalar = AsyncMock(return_value=schedule)  # re-read under its lock
    service.get_dues_schedule = AsyncMock(return_value=schedule)
    return service, added


class TestGeneratedDuesStatus:
    async def test_a_past_due_date_generates_overdue_dues(self):
        service, added = _service(datetime.now(timezone.utc) - timedelta(days=200))

        assert await service.generate_member_dues("sched-1", "org-1") == 2
        assert [d.status for d in added if isinstance(d, MemberDues)] == [
            DuesStatus.OVERDUE,
            DuesStatus.OVERDUE,
        ]

    async def test_a_future_due_date_generates_pending_dues(self):
        service, added = _service(datetime.now(timezone.utc) + timedelta(days=30))

        await service.generate_member_dues("sched-1", "org-1")
        assert {d.status for d in added} == {DuesStatus.PENDING}

    async def test_a_naive_due_date_is_read_as_utc(self):
        # MySQL hands DateTime(timezone=True) back without tzinfo.
        past = (datetime.now(timezone.utc) - timedelta(days=1)).replace(tzinfo=None)
        service, added = _service(past)

        await service.generate_member_dues("sched-1", "org-1")
        assert {d.status for d in added} == {DuesStatus.OVERDUE}


class TestInactiveSchedule:
    async def test_an_inactive_schedule_bills_nobody(self):
        # The page disables Generate dues on an inactive schedule; the API has
        # to refuse it as well, or a direct request bills every member.
        service, added = _service(
            datetime.now(timezone.utc) + timedelta(days=30), is_active=False
        )

        with pytest.raises(ValueError, match="inactive"):
            await service.generate_member_dues("sched-1", "org-1")
        assert added == []
        service.db.execute.assert_not_called()


class TestScheduleLock:
    async def test_generation_reads_the_schedule_under_a_lock(self):
        # Retiring a schedule while dues were being generated left the run
        # billing on the active flag it had read before the lock; the
        # schedule is now read under the lock that serializes the runs.
        service, _ = _service(datetime.now(timezone.utc) + timedelta(days=30))

        await service.generate_member_dues("sched-1", "org-1")
        service.get_dues_schedule.assert_awaited_once_with(
            "sched-1", "org-1", for_update=True
        )

    async def test_a_locking_read_asks_for_update(self):
        result = MagicMock()
        result.scalar_one_or_none.return_value = None
        db = MagicMock()
        db.execute = AsyncMock(return_value=result)

        await FinanceService(db).get_dues_schedule("sched-1", "org-1", for_update=True)
        assert db.execute.call_args.args[0]._for_update_arg is not None
