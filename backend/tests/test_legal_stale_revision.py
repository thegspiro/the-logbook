"""Acting on a legal revision somebody else has just published.

The endpoint loads the revision before the service acts on it, so the status
checked used to be the one it had then: a draft published in between could be
published again (re-dating it) or have its published wording edited.
"""

import uuid

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import database_manager
from app.services.legal_service import LegalDocumentService

pytestmark = [
    pytest.mark.integration,
    pytest.mark.usefixtures("_initialize_database"),
]


async def _seed() -> tuple[str, str]:
    org_id, revision_id = str(uuid.uuid4()), str(uuid.uuid4())
    async with database_manager.engine.begin() as conn:
        await conn.execute(
            text(
                "INSERT INTO organizations "
                "(id, name, organization_type, slug, timezone, active) "
                "VALUES (:id, 'Stale Revision Dept', 'fire_department', "
                ":slug, 'UTC', 1)"
            ),
            {"id": org_id, "slug": f"stale-revision-{org_id[:8]}"},
        )
        await conn.execute(
            text(
                "INSERT INTO legal_document_revisions (id, organization_id, "
                "document_type, status, body, change_note) VALUES "
                "(:id, :org, 'privacy_policy', 'draft', 'Our notice.', 'Why.')"
            ),
            {"id": revision_id, "org": org_id},
        )
    return org_id, revision_id


async def _cleanup(org_id: str) -> None:
    async with database_manager.engine.begin() as conn:
        for statement in (
            "DELETE FROM legal_document_revisions WHERE organization_id = :o",
            "DELETE FROM organizations WHERE id = :o",
        ):
            await conn.execute(text(statement), {"o": org_id})


async def _act_after_a_publish(action, message: str) -> None:
    """Load the draft, have it published elsewhere, then act on it."""
    org_id, revision_id = await _seed()
    try:
        async with (
            database_manager.engine.connect() as mine,
            database_manager.engine.connect() as theirs,
        ):
            session = AsyncSession(bind=mine, expire_on_commit=False)
            other = AsyncSession(bind=theirs, expire_on_commit=False)
            try:
                service = LegalDocumentService(session)
                await service.get_revision(revision_id, org_id)

                await LegalDocumentService(other).publish(revision_id, org_id, None)
                await other.commit()

                with pytest.raises(ValueError, match=message):
                    await action(service, revision_id, org_id)
            finally:
                await session.rollback()
                await session.close()
                await other.close()
    finally:
        await _cleanup(org_id)


async def test_a_draft_published_meanwhile_is_not_published_again():
    await _act_after_a_publish(
        lambda service, revision, org: service.publish(revision, org, None),
        "already published",
    )


async def test_wording_published_meanwhile_is_not_edited():
    await _act_after_a_publish(
        lambda service, revision, org: service.update_draft(
            revision, org, {"body": "Different wording."}
        ),
        "Only drafts can be edited",
    )


async def test_a_draft_published_meanwhile_is_not_deleted():
    await _act_after_a_publish(
        lambda service, revision, org: service.delete_draft(revision, org),
        "Only drafts can be deleted",
    )
