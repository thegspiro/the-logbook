"""The categories seeded at completion are credited to the System Owner
(app review B25, ONB7-1).

``_seed_default_data`` credited the seeded admin-hours categories and event
mappings to ``select(User).limit(1)``: whichever user the database returned
first, from any organization, and in practice possibly an IT contact created a
moment earlier at the same completion. The categories then read as created by
that person. They are now credited to the owner the wizard recorded
(``admin_username``) in the organization being seeded, falling back to that
organization's earliest account only if the owner cannot be found.

The database is stubbed: the method picks "the oldest organization", which the
shared test database cannot make this test's own.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.services.document_service import DocumentService
from app.services.onboarding import OnboardingService

pytestmark = pytest.mark.unit

ORG = SimpleNamespace(id="org-1")
OWNER = SimpleNamespace(id="owner-1")
EARLIEST_IN_ORG = SimpleNamespace(id="first-in-org")
ANYONE = SimpleNamespace(id="someone-else")


def _db(*, owner_exists: bool = True):
    async def execute(statement):
        sql = str(statement.compile(compile_kwargs={"literal_binds": True}))
        result = MagicMock()
        if "FROM organizations" in sql:
            found = ORG
        elif "users.username = 'chief'" in sql and "'org-1'" in sql:
            found = OWNER if owner_exists else None
        elif "users.organization_id = 'org-1'" in sql:
            found = EARLIEST_IN_ORG
        else:
            found = ANYONE
        result.scalar_one_or_none.return_value = found
        return result

    db = MagicMock()
    db.execute = execute
    return db


async def _seeded_by(db) -> str:
    calls = []

    async def seed(_db, organization_id, created_by):
        calls.append((organization_id, created_by))
        return {"categories_count": 0, "mappings_created": 0}

    with (
        patch("app.services.onboarding.seed_admin_hours_data", seed),
        patch.object(DocumentService, "add_missing_system_folders", AsyncMock()),
    ):
        await OnboardingService(db)._seed_default_data(owner_username="chief")
    assert len(calls) == 1
    assert calls[0][0] == "org-1"
    return calls[0][1]


async def test_the_system_owner_is_credited():
    assert await _seeded_by(_db()) == "owner-1"


async def test_without_the_owner_the_earliest_account_in_the_org_is_credited():
    assert await _seeded_by(_db(owner_exists=False)) == "first-in-org"
