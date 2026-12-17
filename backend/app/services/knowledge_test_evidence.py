"""Erasing the practical evidence a member uploaded to knowledge-test attempts."""

from typing import Dict, List, Optional

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.knowledge_test import KnowledgeTestEvidence
from app.models.user import User
from app.services import file_storage_service as file_storage
from app.services.file_storage_service import StorageArea

AREA = StorageArea.TRAINING_RECORDS


async def remove_member_evidence(
    db: AsyncSession, user: User, *, queued: Optional[List[str]] = None
) -> int:
    """Delete every evidence file the member uploaded, files first.

    For anonymisation, as ``remove_member_attachments`` does for waiver
    documents: the attempts and their grades stay, the photos and videos of
    the member do not. A file that cannot be deleted still loses its row and
    is queued on ``pending_file_deletions`` for the hourly sweep; the queue
    rows' ids are appended to *queued*.
    """
    from app.models.pending_file_deletion import PendingDeletionReason
    from app.services.pending_file_deletions import enqueue

    org_id = str(user.organization_id)
    rows = (
        await db.execute(
            select(KnowledgeTestEvidence.id, KnowledgeTestEvidence.file_path).where(
                KnowledgeTestEvidence.user_id == str(user.id),
                KnowledgeTestEvidence.organization_id == org_id,
            )
        )
    ).all()
    retry: Dict[str, StorageArea] = {}
    for _evidence_id, stored_path in rows:
        path = file_storage.resolve(stored_path, org_id, AREA)
        if path and not await file_storage.delete(path):
            retry[path] = AREA
    if retry:
        ids = enqueue(db, org_id, retry, PendingDeletionReason.MEMBER_ANONYMIZATION)
        if queued is not None:
            queued.extend(ids)
    if rows:
        await db.execute(
            delete(KnowledgeTestEvidence).where(
                KnowledgeTestEvidence.organization_id == org_id,
                KnowledgeTestEvidence.id.in_([str(r[0]) for r in rows]),
            )
        )
    return len(rows)
