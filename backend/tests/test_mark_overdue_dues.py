"""run_mark_overdue_dues marks fully-unpaid past-due dues as OVERDUE.

Nothing else in the codebase ever sets DuesStatus.OVERDUE, so before this task
the dues summary always reported zero overdue and a status="overdue" filter
returned nothing. This test pins the UPDATE the task issues (target table,
the PENDING -> OVERDUE transition, and the past-due / unpaid predicates) and
the count it returns, without a real database.
"""

from datetime import datetime, timezone
from unittest.mock import AsyncMock, MagicMock

from sqlalchemy.dialects import mysql
from sqlalchemy.engine import CursorResult

from app.services.scheduled_tasks import run_mark_overdue_dues


async def test_marks_overdue_and_returns_count(monkeypatch):
    captured = []
    cutoffs = {
        "east": datetime(2026, 3, 1, 5, tzinfo=timezone.utc),
        "west": datetime(2026, 3, 1, 8, tzinfo=timezone.utc),
    }

    async def cutoff(_db, org_id):
        return cutoffs[org_id]

    monkeypatch.setattr("app.services.dues_terms.dues_cutoff", cutoff)
    departments = MagicMock()
    departments.scalars.return_value.all.return_value = list(cutoffs)

    async def cap(statement, *a, **k):
        if statement.is_select:
            return departments
        captured.append(statement)
        return MagicMock(spec=CursorResult, rowcount=3)

    db = MagicMock()
    db.execute = AsyncMock(side_effect=cap)
    db.commit = AsyncMock()

    out = await run_mark_overdue_dues(db)

    assert out == {"task": "mark_overdue_dues", "marked_overdue": 6}
    db.commit.assert_awaited_once()

    sql = str(
        captured[0].compile(
            dialect=mysql.dialect(), compile_kwargs={"literal_binds": True}
        )
    ).lower()
    assert "update member_dues" in sql
    assert "overdue" in sql  # the value being set
    assert "pending" in sql  # only fully-unpaid records transition
    assert "amount_paid < member_dues.amount_due" in sql  # unpaid balance
    # Each department is judged at the start of its own day.
    assert "'east'" in sql
    assert "due_date < '2026-03-01 05:00:00" in sql


async def test_zero_when_nothing_overdue():
    db = MagicMock()
    db.execute = AsyncMock(return_value=MagicMock(spec=CursorResult, rowcount=0))
    db.commit = AsyncMock()

    out = await run_mark_overdue_dues(db)
    assert out["marked_overdue"] == 0
