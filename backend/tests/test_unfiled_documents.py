"""A document in no folder is readable by a full administrator only (owner
decision 2026-12-16, DOC2-13).

Deleting a folder in the database left its documents with no folder, and one
with no folder was readable by every member holding ``documents.view``,
whatever the folder had restricted.
"""

import pytest

from app.models.document import Document, DocumentStatus
from app.services.documents_service import DocumentsService
from tests.test_documents_always_filed import _org, _user

pytestmark = pytest.mark.integration


@pytest.fixture
async def world(db_session):
    org = await _org(db_session)
    loose = Document(
        organization_id=org.id, name="Discipline file", status=DocumentStatus.ACTIVE
    )
    db_session.add(loose)
    await db_session.flush()
    clerk = await _user(db_session, org, "documents.view", "documents.manage")
    chief = await _user(db_session, org, "*")
    return DocumentsService(db_session), org, loose, clerk, chief


async def test_only_a_full_administrator_can_open_it(world):
    service, org, loose, clerk, chief = world

    assert not await service.can_access_document(loose, org.id, clerk)
    assert await service.can_access_document(loose, org.id, chief)


async def test_only_a_full_administrator_finds_it_in_a_list(world):
    service, org, loose, clerk, chief = world

    async def listed(user) -> list[str]:
        documents, _total = await service.get_documents(
            org.id,
            accessible_folder_ids=await service.accessible_folder_ids(org.id, user),
            include_unfiled=service.reads_unfiled_documents(user),
        )
        return [d.name for d in documents]

    assert await listed(clerk) == []
    assert await listed(chief) == ["Discipline file"]


async def test_the_counts_agree_with_the_list(world):
    service, org, _loose, clerk, chief = world

    assert (await service.get_summary(org.id, clerk))["total_documents"] == 0
    assert (await service.get_summary(org.id, chief))["total_documents"] == 1
