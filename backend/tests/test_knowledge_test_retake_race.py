"""A retake started while the last attempt is being submitted.

``start_attempt`` decides from the member's attempt history whether a retake
waits on review, an unlock or the cooldown. Under InnoDB's REPEATABLE READ a
plain SELECT answers from the snapshot the request's first read opened, so an
attempt submitted after that read still looked open, and an open attempt lets
a start through. The history is read locked, which sees the latest commit.

REAL, independently committing sessions: the savepoint-based ``db_session``
fixture never commits. Everything created is removed explicitly.
"""

from datetime import datetime, timezone

import pytest
from sqlalchemy import select, text, update

from app.api.v1.endpoints.knowledge_tests import attempt_history, retake_status
from app.core.database import database_manager
from app.models.knowledge_test import KnowledgeTest, KnowledgeTestAttempt
from tests.audit_cleanup import discard_committed_audit_rows
from tests.test_apparatus_files import _org, _user

pytestmark = pytest.mark.integration


@pytest.fixture
async def sitting(_initialize_database):
    """A published test and a member's open attempt at it, committed."""
    setup = database_manager.session_factory()
    try:
        org = await _org(setup)
        member = await _user(setup, org)
        test = KnowledgeTest(
            organization_id=org.id,
            name="Pump ops",
            status="published",
            retake_cooldown_hours=24,
        )
        setup.add(test)
        await setup.flush()
        attempt = KnowledgeTestAttempt(
            organization_id=org.id,
            test_id=test.id,
            user_id=member.id,
            status="in_progress",
            attempt_number=1,
            started_at=datetime.now(timezone.utc),
            questions_snapshot=[],
            answers={},
            passing_score=70,
        )
        setup.add(attempt)
        await setup.commit()
        ids = {
            "org_id": str(org.id),
            "user_id": str(member.id),
            "test_id": str(test.id),
            "attempt_id": str(attempt.id),
        }
    finally:
        await setup.close()
    try:
        yield ids
    finally:
        await discard_committed_audit_rows("user_id = :user", {"user": ids["user_id"]})
        cleanup = database_manager.session_factory()
        try:
            for statement in (
                "DELETE FROM knowledge_test_evidence_reservations "
                "WHERE organization_id = :org",
                "DELETE FROM knowledge_test_evidence WHERE organization_id = :org",
                "DELETE FROM knowledge_test_attempts WHERE organization_id = :org",
                "DELETE FROM knowledge_tests WHERE organization_id = :org",
                "DELETE FROM user_positions WHERE user_id = :user",
                "DELETE FROM organization_locks WHERE organization_id = :org",
                "DELETE FROM users WHERE organization_id = :org",
                "DELETE FROM positions WHERE organization_id = :org",
                "DELETE FROM organizations WHERE id = :org",
            ):
                await cleanup.execute(
                    text(statement), {"org": ids["org_id"], "user": ids["user_id"]}
                )
            await cleanup.commit()
        finally:
            await cleanup.close()


async def test_a_submit_committed_after_the_first_read_blocks_the_retake(sitting):
    starting = database_manager.session_factory()
    submitting = database_manager.session_factory()
    try:
        # The start's first read opens its snapshot with the attempt open.
        test = (
            await starting.execute(
                select(KnowledgeTest).where(KnowledgeTest.id == sitting["test_id"])
            )
        ).scalar_one()
        stale = (
            await starting.execute(
                select(KnowledgeTestAttempt.status).where(
                    KnowledgeTestAttempt.id == sitting["attempt_id"]
                )
            )
        ).scalar_one()
        assert stale == "in_progress"

        await submitting.execute(
            update(KnowledgeTestAttempt)
            .where(KnowledgeTestAttempt.id == sitting["attempt_id"])
            .values(status="pending_review", submitted_at=datetime.now(timezone.utc))
        )
        await submitting.commit()

        history = await attempt_history(
            starting, sitting["test_id"], sitting["org_id"], sitting["user_id"]
        )
        assert [a.status for a in history] == ["pending_review"]
        verdict = retake_status(test, history, 0)
        assert verdict.can_start is False
        assert "review" in (verdict.reason or "")
    finally:
        await starting.rollback()
        await starting.close()
        await submitting.close()
