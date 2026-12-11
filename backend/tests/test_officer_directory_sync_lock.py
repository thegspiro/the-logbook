"""The officer directory sync writes the settings JSON under the row lock.

``OfficerService.sync_directory`` caches the office directory inside
``organizations.settings`` by rewriting the whole JSON from what it read. The
member email policy and footer writers rewrite the same JSON under a row
lock; an unlocked rewrite here, from a read taken before one of their saves,
wrote that save back out. The sync now re-reads the row under the lock before
it writes, and builds the new JSON from that read. A sync with nothing to
change takes no lock, so loading the officers screen does not queue behind a
settings save.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from sqlalchemy.dialects import mysql

from app.services.officer_service import ORG_SETTINGS_OFFICER_KEY, OfficerService

pytestmark = pytest.mark.unit

RESOLVED = [
    {
        "office_key": "chief",
        "name": "Jordan Avery",
        "title": "Chief",
        "email": "",
        "phone": "",
    }
]


def _db(*orgs):
    db = MagicMock()
    results = []
    for org in orgs:
        result = MagicMock()
        result.scalar_one_or_none.return_value = org
        results.append(result)
    db.execute = AsyncMock(side_effect=results)
    return db


def _sql(call) -> str:
    return str(call.args[0].compile(dialect=mysql.dialect()))


class TestTheSyncWritesUnderTheLock:
    async def test_the_write_builds_on_the_row_as_read_under_the_lock(self):
        # The first read predates another writer's footer save; the locked
        # re-read sees it, and the sync must keep it.
        stale = SimpleNamespace(settings={})
        locked = SimpleNamespace(settings={"email_footers": {"default_key": "x"}})
        db = _db(stale, locked)

        await OfficerService(db).sync_directory("org-1", RESOLVED)

        assert "FOR UPDATE" in _sql(db.execute.await_args_list[-1])
        assert locked.settings["email_footers"] == {"default_key": "x"}
        assert locked.settings[ORG_SETTINGS_OFFICER_KEY]["chief_name"] == (
            "Jordan Avery"
        )

    async def test_nothing_to_change_takes_no_lock(self):
        directory = OfficerService.build_context(RESOLVED)
        org = SimpleNamespace(settings={ORG_SETTINGS_OFFICER_KEY: directory})
        db = _db(org)

        await OfficerService(db).sync_directory("org-1", RESOLVED)

        assert db.execute.await_count == 1
        assert "FOR UPDATE" not in _sql(db.execute.await_args_list[0])
