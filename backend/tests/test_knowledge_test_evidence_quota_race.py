"""Two evidence uploads in one department reserving the last of its room.

An upload reserves its bytes against the attempt's and the department's
budgets before it writes the file, under a per-department lock. The totals
behind that decision must be locking reads: under InnoDB's REPEATABLE READ a
plain SELECT answers from the request's first snapshot, so a reservation
committed while this one waited for the lock would not be counted.

REAL, independently committing sessions; see the retake race tests.
"""

import asyncio
from datetime import datetime, timezone

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.api.v1.endpoints import knowledge_tests as endpoint
from app.core.database import database_manager
from app.models.knowledge_test import (
    KnowledgeTestAttempt,
    KnowledgeTestEvidenceReservation,
)
from app.utils.org_locks import KNOWLEDGE_TEST_EVIDENCE, lock_organization_scope
from tests.test_knowledge_test_retake_race import sitting  # noqa: F401

pytestmark = pytest.mark.integration


async def test_a_reservation_committed_while_waiting_is_counted(
    sitting, monkeypatch  # noqa: F811
):
    monkeypatch.setattr(endpoint, "EVIDENCE_ORG_BUDGET", 100)
    holder = database_manager.session_factory()
    waiter = database_manager.session_factory()
    try:
        # The waiting upload's snapshot opens before the other reservation.
        await waiter.execute(
            select(KnowledgeTestAttempt.status).where(
                KnowledgeTestAttempt.id == sitting["attempt_id"]
            )
        )
        await lock_organization_scope(
            holder, sitting["org_id"], KNOWLEDGE_TEST_EVIDENCE
        )
        reserving = asyncio.create_task(
            endpoint.reserve_evidence_bytes(
                waiter, sitting["org_id"], sitting["attempt_id"], 60
            )
        )
        await asyncio.sleep(0.5)
        assert not reserving.done()
        holder.add(
            KnowledgeTestEvidenceReservation(
                organization_id=sitting["org_id"],
                attempt_id=sitting["attempt_id"],
                file_size=60,
                created_at=datetime.now(timezone.utc),
            )
        )
        await holder.commit()
        with pytest.raises(HTTPException) as refused:
            await reserving
        assert refused.value.status_code == 413
    finally:
        await waiter.rollback()
        await waiter.close()
        await holder.close()
