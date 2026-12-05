"""
Two releases of one skills test at once send the candidate one notice.

Pass 7 (CS7-3) made ``release_test_results`` read the test with a locking
read, proven then only by the statement the route issues. This drives the race
itself on two real connections: the first release is held between its read and
its commit, the second starts while it is held. With the lock the second waits,
re-reads ``released_at`` and answers unchanged; without it both read the result
as unreleased and both notify the candidate.
"""

import asyncio
import uuid
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints import skills_testing as endpoint
from app.core.database import database_manager
from app.services import skills_testing_service

pytestmark = [pytest.mark.integration]

# How long the first release holds its row lock before committing, so the
# second is certain to arrive while it is held.
_HOLD_SECONDS = 0.3
_COMPLETED = datetime(2026, 8, 8, 10, 30, tzinfo=timezone.utc)


async def _seed() -> tuple[str, str, str]:
    org_id, candidate_id = str(uuid.uuid4()), str(uuid.uuid4())
    officer_id = str(uuid.uuid4())
    template_id, test_id = str(uuid.uuid4()), str(uuid.uuid4())
    async with database_manager.engine.connect() as conn:
        async with conn.begin():
            await conn.execute(
                text(
                    "INSERT INTO organizations "
                    "(id, name, organization_type, slug, timezone, active) "
                    "VALUES (:id, 'Release Race Dept', 'fire_department', :slug, "
                    "'UTC', 1)"
                ),
                {"id": org_id, "slug": f"release-race-{org_id[:8]}"},
            )
            for user_id in (candidate_id, officer_id):
                await conn.execute(
                    text(
                        "INSERT INTO users (id, organization_id, username, "
                        "first_name, last_name, email, password_hash, status) "
                        "VALUES (:id, :org, :un, 'Release', 'Racer', :em, "
                        "'hashed', 'active')"
                    ),
                    {
                        "id": user_id,
                        "org": org_id,
                        "un": f"release-race-{user_id[:8]}",
                        "em": f"release-race-{user_id[:8]}@test.com",
                    },
                )
            # on_release: the result stays hidden until an officer releases it,
            # so the release is the step that notifies.
            await conn.execute(
                text(
                    "INSERT INTO skill_templates (id, organization_id, name, "
                    "sections, status, version, result_disclosure, result_release) "
                    "VALUES (:id, :org, 'SCBA Donning', '[]', 'published', 1, "
                    "'full', 'on_release')"
                ),
                {"id": template_id, "org": org_id},
            )
            await conn.execute(
                text(
                    "INSERT INTO skill_tests (id, organization_id, template_id, "
                    "candidate_id, status, result, overall_score, is_practice, "
                    "completed_at, validated_at, version) VALUES (:id, :org, :tpl, "
                    ":cand, 'completed', 'pass', 90, 0, :done, :done, 1)"
                ),
                {
                    "id": test_id,
                    "org": org_id,
                    "tpl": template_id,
                    "cand": candidate_id,
                    "done": _COMPLETED,
                },
            )
    return org_id, test_id, officer_id


async def _cleanup(org_id: str) -> None:
    async with database_manager.engine.connect() as conn:
        async with conn.begin():
            for statement in (
                "DELETE FROM skill_tests WHERE organization_id = :o",
                "DELETE FROM skill_templates WHERE organization_id = :o",
                "DELETE FROM users WHERE organization_id = :o",
                "DELETE FROM organizations WHERE id = :o",
            ):
                await conn.execute(text(statement), {"o": org_id})


@pytest.fixture
def first_release_pauses(monkeypatch):
    """Hold the first release after its read of the test, before its commit.

    ``_org_training_config`` runs between the two. Patched once, here, rather
    than inside each concurrent call (Pitfall #22).
    """
    read = asyncio.Event()
    calls = []

    async def paused(_db, _org_id):
        calls.append(1)
        if len(calls) == 1:
            read.set()
            await asyncio.sleep(_HOLD_SECONDS)
        return None

    monkeypatch.setattr(endpoint, "_org_training_config", paused)
    monkeypatch.setattr(endpoint, "log_audit_event", AsyncMock())
    return read


@pytest.fixture
def notices(monkeypatch):
    sent = AsyncMock(return_value=True)
    monkeypatch.setattr(skills_testing_service, "_log_candidate_notification", sent)
    return sent


async def _release(org_id: str, test_id: str, officer_id: str, *, after=None):
    if after is not None:
        await after.wait()
    officer = SimpleNamespace(id=officer_id, organization_id=org_id, username="chief")
    async with database_manager.engine.connect() as conn:
        session = AsyncSession(bind=conn, expire_on_commit=False)
        try:
            await endpoint.release_test_results(
                test_id=uuid.UUID(test_id), db=session, current_user=officer
            )
        finally:
            await session.close()


@pytest.mark.usefixtures("_initialize_database")
async def test_two_releases_at_once_notify_the_candidate_once(
    first_release_pauses, notices
):
    org_id, test_id, officer_id = await _seed()
    try:
        await asyncio.gather(
            _release(org_id, test_id, officer_id),
            _release(org_id, test_id, officer_id, after=first_release_pauses),
        )
    finally:
        await _cleanup(org_id)

    assert notices.await_count == 1, (
        f"two concurrent releases sent {notices.await_count} notices. Two means "
        "both read the result as unreleased off an unlocked read."
    )
