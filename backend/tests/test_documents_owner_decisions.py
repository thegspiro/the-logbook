"""Documents owner decisions of 2026-12-16: DOC2-15, DOC2-16, DOC2-24."""

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException

from app.api.v1.endpoints.documents import download_document
from app.core.error_codes import CodedHTTPException, ErrorCode
from app.core.file_encryption import FileDecryptionError
from app.models.document import DocumentFolder, FolderVisibility
from app.models.user import Organization, Position, User
from app.services.documents_service import DocumentsService


async def _org(db):
    org = Organization(name="Docs FD", slug=f"docs-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    return org


async def _user(db, org, *permissions):
    tag = uuid.uuid4().hex[:8]
    position = Position(
        organization_id=org.id,
        name=f"P {tag}",
        slug=f"p-{tag}",
        permissions=list(permissions),
    )
    user = User(
        organization_id=org.id,
        username=f"u-{tag}",
        email=f"u-{tag}@example.com",
        first_name="Pat",
        last_name=tag,
        password_hash="x",
        status="active",
        positions=[position],
    )
    db.add_all([position, user])
    await db.flush()
    return user


async def _folder(db, org, name, parent=None, **fields):
    folder = DocumentFolder(
        organization_id=org.id,
        name=name,
        parent_id=parent.id if parent else None,
        **fields,
    )
    db.add(folder)
    await db.flush()
    return folder


@pytest.mark.integration
class TestUploadFolders:
    async def test_lists_every_writable_folder_by_path(self, db_session):
        org = await _org(db_session)
        clerk = await _user(
            db_session, org, "documents.manage", "facilities.view_sensitive"
        )
        await _folder(
            db_session, org, "General Documents", slug="general", is_system=True
        )
        sops = await _folder(db_session, org, "SOPs")
        await _folder(db_session, org, "Engine", sops)
        # Readable with a view-only permission, so the upload is refused.
        await _folder(
            db_session,
            org,
            "Leases",
            required_permissions=["facilities.view_sensitive", "facilities.edit"],
        )
        private = await _folder(
            db_session, org, "Private", visibility=FolderVisibility.OWNER
        )
        await _folder(db_session, org, "Inside private", private)
        other = await _org(db_session)
        await _folder(db_session, other, "Elsewhere")

        options = await DocumentsService(db_session).upload_folders(org.id, clerk)

        assert [o["path"] for o in options] == [
            "General Documents",
            "SOPs",
            "SOPs / Engine",
        ]
        assert [o["is_default"] for o in options] == [True, False, False]

    async def test_leaves_out_history_folders(self, db_session):
        org = await _org(db_session)
        admin = await _user(db_session, org, "*")
        history = await _folder(
            db_session,
            org,
            "History",
            slug=DocumentsService.HISTORY_ROOT_SLUG,
            is_system=True,
        )
        await _folder(db_session, org, "Photos", history)

        assert await DocumentsService(db_session).upload_folders(org.id, admin) == []


@pytest.mark.integration
class TestReassigningAnOwnerOnlyFolder:
    async def _reassign(self, db, folder, org, new_owner, acting_user):
        return await DocumentsService(db).update_folder(
            folder.id,
            org.id,
            {"owner_user_id": new_owner.id if new_owner else None},
            acting_user=acting_user,
        )

    async def test_a_full_administrator_may(self, db_session):
        org = await _org(db_session)
        admin = await _user(db_session, org, "*")
        member = await _user(db_session, org)
        folder = await _folder(
            db_session, org, "Left behind", visibility=FolderVisibility.OWNER
        )

        updated = await self._reassign(db_session, folder, org, member, admin)

        assert updated.owner_user_id == member.id
        assert updated.visibility == FolderVisibility.OWNER

    async def test_its_owner_may_not_be_cleared(self, db_session):
        org = await _org(db_session)
        admin = await _user(db_session, org, "*")
        folder = await _folder(
            db_session,
            org,
            "Mine",
            visibility=FolderVisibility.OWNER,
            owner_user_id=admin.id,
        )
        with pytest.raises(ValueError, match="access cannot be changed"):
            await self._reassign(db_session, folder, org, None, admin)

    async def test_a_document_manager_may_not(self, db_session):
        org = await _org(db_session)
        manager = await _user(db_session, org, "documents.manage")
        member = await _user(db_session, org)
        folder = await _folder(
            db_session,
            org,
            "Mine",
            visibility=FolderVisibility.OWNER,
            owner_user_id=manager.id,
        )
        with pytest.raises(ValueError, match="access cannot be changed"):
            await self._reassign(db_session, folder, org, member, manager)

    async def test_a_member_keeps_one_folder_in_member_files(self, db_session):
        org = await _org(db_session)
        admin = await _user(db_session, org, "*")
        member = await _user(db_session, org)
        service = DocumentsService(db_session)
        own = await service.ensure_member_folder(org.id, member)
        orphan = await _folder(
            db_session,
            org,
            "Gone, Pat",
            SimpleNamespace(id=own.parent_id),
            visibility=FolderVisibility.OWNER,
        )
        with pytest.raises(ValueError, match="already has a folder"):
            await self._reassign(db_session, orphan, org, member, admin)

    async def test_nor_by_a_move_into_member_files(self, db_session):
        org = await _org(db_session)
        admin = await _user(db_session, org, "*")
        member = await _user(db_session, org)
        service = DocumentsService(db_session)
        own = await service.ensure_member_folder(org.id, member)
        for owner_id in (None, member.id):
            folder = await _folder(
                db_session,
                org,
                f"Outside {owner_id}",
                visibility=FolderVisibility.OWNER,
                owner_user_id=owner_id,
            )
            with pytest.raises(ValueError, match="already has a folder"):
                await service.update_folder(
                    folder.id,
                    org.id,
                    {"parent_id": own.parent_id, "owner_user_id": member.id},
                    acting_user=admin,
                )

    async def test_their_own_folder_can_still_be_edited(self, db_session):
        org = await _org(db_session)
        admin = await _user(db_session, org, "*")
        member = await _user(db_session, org)
        service = DocumentsService(db_session)
        own = await service.ensure_member_folder(org.id, member)

        updated = await service.update_folder(
            own.id,
            org.id,
            {
                "description": "Certificates",
                "parent_id": own.parent_id,
                "owner_user_id": member.id,
            },
            acting_user=admin,
        )
        assert updated.description == "Certificates"


@pytest.mark.unit
class TestAFileThatWillNotDecrypt:
    async def test_answers_with_a_code_and_logs_the_document(self):
        module = "app.api.v1.endpoints.documents"
        document_id = uuid.uuid4()
        document = SimpleNamespace(
            file_path="x",
            file_type="application/pdf",
            file_name="a.pdf",
            name="A",
            created_at=None,
            generated_file_bytes=lambda: None,
        )
        service = SimpleNamespace(
            get_document_by_id=AsyncMock(return_value=document),
            can_access_document=AsyncMock(return_value=True),
        )
        storage = SimpleNamespace(
            resolve=lambda *_: "x.pdf",
            exists=AsyncMock(return_value=True),
            file_response=AsyncMock(side_effect=FileDecryptionError("Damaged header")),
        )
        user = SimpleNamespace(id="u", username="u", organization_id="o")
        with (
            patch(f"{module}.DocumentsService", return_value=service),
            patch(f"{module}.file_storage", storage),
            patch(f"{module}.log_audit_event", AsyncMock()),
            patch(f"{module}.resolve_scheduling_timezone", AsyncMock()),
            patch(f"{module}.download_names.local_day", return_value=None),
            patch(f"{module}.logger") as log,
            pytest.raises(HTTPException) as refused,
        ):
            await download_document(document_id, db=AsyncMock(), current_user=user)

        assert isinstance(refused.value, CodedHTTPException)
        assert refused.value.error_code == ErrorCode.DOC_FILE_UNREADABLE
        assert "can't be opened" in refused.value.detail
        assert document_id in log.error.call_args.args
