"""An upload with no folder, on an organization that has no General Documents
root yet, must not fail because a concurrent request created that root first.

``DocumentsService.general_folder`` reads the root, initializes the system
folders when it is missing, then reads it again. ``initialize_system_folders``
serializes on the organization row and decides what is missing with a locking
read, so a request that waited behind a concurrent first upload finds every
system folder present, creates nothing and commits nothing. Its re-read of the
root was then a plain SELECT, which under REPEATABLE READ answers from the
snapshot taken before the other request committed (CLAUDE.md Pitfall #27): it
found no root and the upload answered 500.

Two real, independently committing sessions force that interleaving; the
savepoint-based ``db_session`` fixture never commits and cannot show it.
"""

import uuid

import pytest

from app.core.database import database_manager
from app.models.document import DocumentFolder
from app.models.user import Organization, User
from app.services.documents_service import DocumentsService

pytestmark = pytest.mark.integration


@pytest.fixture
async def two_sessions(_initialize_database):
    factory = database_manager.session_factory
    sessions = [factory(), factory()]
    try:
        yield sessions
    finally:
        for session in sessions:
            await session.rollback()
            await session.close()


async def _make_org_without_folders():
    factory = database_manager.session_factory
    session = factory()
    try:
        org = Organization(
            name="General Race VFD", slug=f"general-race-{uuid.uuid4().hex[:8]}"
        )
        session.add(org)
        await session.flush()
        user = User(
            organization_id=org.id,
            username=f"u-{uuid.uuid4().hex[:8]}",
            email=f"{uuid.uuid4().hex[:8]}@example.com",
        )
        session.add(user)
        await session.commit()
        return str(org.id), str(user.id)
    finally:
        await session.close()


async def _teardown(org_id):
    factory = database_manager.session_factory
    cleanup = factory()
    try:
        await cleanup.execute(
            DocumentFolder.__table__.delete().where(
                DocumentFolder.organization_id == org_id
            )
        )
        await cleanup.execute(
            User.__table__.delete().where(User.organization_id == org_id)
        )
        await cleanup.execute(
            Organization.__table__.delete().where(Organization.id == org_id)
        )
        await cleanup.commit()
    finally:
        await cleanup.close()


async def test_second_request_finds_general_root_created_by_the_first(two_sessions):
    org_id, user_id = await _make_org_without_folders()
    first, second = two_sessions
    try:
        # The second request has already read (an endpoint's user lookup does
        # this before any folder code runs), so its snapshot predates the
        # first request's commit.
        assert await DocumentsService(second).general_root(org_id) is None

        created = await DocumentsService(first).general_folder(org_id, user_id)
        await first.commit()

        found = await DocumentsService(second).general_folder(org_id, user_id)
        await second.commit()

        assert str(found.id) == str(created.id)
        assert found.slug == "general"
    finally:
        await first.rollback()
        await second.rollback()
        await _teardown(org_id)


async def test_initialize_returns_folders_a_concurrent_request_created(two_sessions):
    """publish_minutes picks meeting-minutes out of what
    initialize_system_folders returns, so that list must be read current too;
    a stale one raised "Failed to create meeting-minutes folder"."""
    from app.services.document_service import DocumentService

    org_id, user_id = await _make_org_without_folders()
    first, second = two_sessions
    try:
        assert (
            await DocumentService(second).get_folder_by_slug("meeting-minutes", org_id)
            is None
        )

        await DocumentService(first).initialize_system_folders(org_id, user_id)
        await first.commit()

        folders = await DocumentService(second).initialize_system_folders(
            org_id, user_id
        )
        await second.commit()

        assert {"general", "meeting-minutes"} <= {f.slug for f in folders}
    finally:
        await first.rollback()
        await second.rollback()
        await _teardown(org_id)
