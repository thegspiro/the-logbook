"""
App review B20 pass 7: voiding a cash advance sees reports and returns
committed while it waited (pitfall 27, the second half).

``void_check`` locks the advance, then asks ``is_accounted_for`` whether any
expense report or returned cash is recorded against it. Both of its reads were
plain, so under REPEATABLE READ a report or a return committed while the void
waited on the advance's lock was outside its snapshot: the advance was voided
anyway, and the return still went to QuickBooks against a voided check.

The race needs two connections, so this checks the statements: with
``lock=True`` both reads are locking reads, and the void asks for that.
"""

import inspect
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.services import finance_service
from app.services.cash_advances import is_accounted_for

pytestmark = pytest.mark.unit


def _db_with_nothing_recorded():
    db = MagicMock()
    result = MagicMock()
    result.first.return_value = None
    db.execute = AsyncMock(return_value=result)
    return db


async def test_both_reads_lock_when_asked():
    db = _db_with_nothing_recorded()

    assert await is_accounted_for(db, "org-1", "adv-1", lock=True) is False

    statements = [call.args[0] for call in db.execute.await_args_list]
    assert len(statements) == 2
    assert all(statement._for_update_arg is not None for statement in statements)


async def test_a_plain_check_takes_no_lock():
    db = _db_with_nothing_recorded()

    await is_accounted_for(db, "org-1", "adv-1")

    statements = [call.args[0] for call in db.execute.await_args_list]
    assert all(statement._for_update_arg is None for statement in statements)


def test_voiding_an_advance_checks_with_the_lock():
    source = inspect.getsource(finance_service.FinanceService.void_check)

    assert "is_accounted_for(self.db, org_id, cr.id, lock=True)" in source
