"""
App review B19 pass 7: a member's edit or delete of their outside shift locks
the entry, as an officer's review already does.

``update_own`` and ``delete_own`` read the entry unlocked and decided from its
in-memory status. An officer approving a pending 8-hour entry while the member
saved 24 hours left the member's transaction believing it was still pending, so
it did not send the entry back for review, and its UPDATE then wrote 24 hours
onto an approved row nobody had seen.

The race needs two connections, so this checks the statement each path reads
with: a locking read that also refreshes the loaded row (pitfall 27).
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.services.external_shift_hours_service import ExternalShiftHoursService

pytestmark = pytest.mark.unit


def _service_returning_nothing():
    db = MagicMock()
    result = MagicMock()
    result.scalar_one_or_none.return_value = None
    db.execute = AsyncMock(return_value=result)
    return ExternalShiftHoursService(db), db


def _read_statement(db):
    statement = db.execute.await_args.args[0]
    return SimpleNamespace(
        locks=statement._for_update_arg is not None,
        refreshes=statement.get_execution_options().get("populate_existing", False),
    )


async def test_a_member_edit_reads_the_entry_locked():
    service, db = _service_returning_nothing()

    await service.update_own("org-1", "user-1", "entry-1", {"hours": 24})

    read = _read_statement(db)
    assert read.locks
    assert read.refreshes


async def test_a_member_delete_reads_the_entry_locked():
    service, db = _service_returning_nothing()

    await service.delete_own("org-1", "user-1", "entry-1")

    read = _read_statement(db)
    assert read.locks
    assert read.refreshes


async def test_a_plain_read_takes_no_lock():
    service, db = _service_returning_nothing()

    await service.get("org-1", "entry-1", user_id="user-1")

    assert _read_statement(db).locks is False
