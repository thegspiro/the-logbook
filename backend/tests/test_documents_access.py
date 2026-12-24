"""
Tests for documents service folder access control
(app/services/documents_service.py).

can_access_folder is a security boundary deciding which document folders a
member may see. Covers the leadership override, leadership/owner/organization
visibility, and the allowed-roles restriction, plus the permission/role
collection helpers. Pure logic; no DB.
"""

import inspect
import io
import json
import uuid
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from fastapi import HTTPException, UploadFile
from sqlalchemy import select, text
from sqlalchemy.orm import selectinload

from app.api.v1.endpoints.documents import (
    _parse_uuid_or_400,
    _resolve_document_name,
    create_folder,
    delete_document,
    delete_folder,
    download_document,
    get_documents_summary,
    update_document,
    update_folder,
    upload_document,
)
from app.models.audit import AuditLog
from app.models.document import Document, DocumentFolder, DocumentType, FolderVisibility
from app.models.facilities import (
    Facility,
    FacilityDocument,
    FacilityPhoto,
    FacilityStatus,
    FacilityType,
)
from app.models.user import Organization, Position, User, user_positions
from app.schemas.documents import (
    DocumentFolderCreate,
    DocumentFolderUpdate,
    DocumentResponse,
    DocumentUpdate,
)
from app.services import file_storage_service
from app.services.documents_service import (
    DocumentsService,
    _get_user_permissions,
    _get_user_position_ids,
    _is_full_admin,
)


async def _general_root(db_session, org_id) -> DocumentFolder:
    """The org's General Documents root, made here so a stand-in caller
    (not a users row) never has to create it."""
    general = DocumentFolder(
        organization_id=org_id,
        name="General Documents",
        slug="general",
        is_system=True,
    )
    db_session.add(general)
    await db_session.flush()
    return general


def _user(uid="u1", roles=None, rank=None):
    # roles: list of (permissions_list, position) -- the second element is the
    # position's id, which is what a folder's allowed_roles lists, and doubles
    # as its slug here.
    # `rank` is part of a real User and carries its own default permissions,
    # so the stand-in declares it rather than leaving the attribute absent.
    role_objs = [
        SimpleNamespace(permissions=perms, slug=pid, id=pid)
        for perms, pid in (roles or [])
    ]
    return SimpleNamespace(id=uid, roles=role_objs, positions=role_objs, rank=rank)


def _folder(
    visibility,
    owner_user_id=None,
    allowed_roles=None,
    fid="f1",
    required_permissions=None,
    parent_id=None,
    organization_id="org-1",
):
    # required_permissions is spelled out rather than defaulted away: the ACL
    # reads it directly instead of via getattr, because a getattr default would
    # make an unloaded or half-built folder read as "unrestricted" — failing
    # open on the one rule that gates another module's sensitive data.
    return SimpleNamespace(
        id=fid,
        visibility=visibility,
        owner_user_id=owner_user_id,
        allowed_roles=allowed_roles,
        required_permissions=required_permissions,
        parent_id=parent_id,
        organization_id=organization_id,
    )


def _svc():
    # A department whose ranks have no position of their own.
    db = MagicMock()
    db.execute = AsyncMock(return_value=MagicMock(all=MagicMock(return_value=[])))
    return DocumentsService(db)


def _one(obj):
    """A ``db.execute(...)`` result mock whose ``scalar_one_or_none()``
    returns *obj* -- used by the mocked-db race test in
    ``TestEnsureMemberFolderIsLocked``, matching the pattern
    ``test_property_return_service.py`` uses for the analogous
    member-separations-folder race.
    """
    return MagicMock(scalar_one_or_none=MagicMock(return_value=obj))


class TestHelpers:
    async def test_collect_permissions_across_roles(self):
        user = _user(roles=[(["a", "b"], "r1"), (["b", "c"], "r2")])
        assert _get_user_permissions(user) == {"a", "b", "c"}

    async def test_collect_position_ids(self):
        user = _user(roles=[([], "chief"), ([], "secretary")])
        assert _get_user_position_ids(user, {}) == {"chief", "secretary"}

    async def test_only_the_wildcard_is_a_full_admin(self):
        assert _is_full_admin({"*"}) is True
        assert _is_full_admin({"documents.manage"}) is False
        assert _is_full_admin({"members.manage"}) is False
        assert _is_full_admin({"documents.*"}) is False


class TestCanAccessFolder:
    async def test_library_managers_see_leadership_folders(self):
        user = _user(roles=[(["documents.manage"], "chief")])
        folder = _folder(FolderVisibility.LEADERSHIP)
        assert await _svc().can_access_folder(folder, "org-1", user) is True

    async def test_members_manage_no_longer_opens_leadership_folders(self):
        user = _user(roles=[(["members.manage"], "captain")])
        folder = _folder(FolderVisibility.LEADERSHIP)
        assert await _svc().can_access_folder(folder, "org-1", user) is False

    async def test_leadership_visibility_blocks_non_leadership(self):
        user = _user(roles=[(["events.view"], "ff")])
        folder = _folder(FolderVisibility.LEADERSHIP)
        assert await _svc().can_access_folder(folder, "org-1", user) is False

    async def test_owner_visibility_owner_allowed(self):
        user = _user(uid="u1", roles=[([], "ff")])
        folder = _folder(FolderVisibility.OWNER, owner_user_id="u1")
        assert await _svc().can_access_folder(folder, "org-1", user) is True

    async def test_owner_visibility_non_owner_blocked(self):
        user = _user(uid="u2", roles=[([], "ff")])
        folder = _folder(FolderVisibility.OWNER, owner_user_id="u1")
        assert await _svc().can_access_folder(folder, "org-1", user) is False

    async def test_owner_visibility_no_owner_blocked(self):
        user = _user(uid="u1", roles=[([], "ff")])
        folder = _folder(FolderVisibility.OWNER, owner_user_id=None)
        assert await _svc().can_access_folder(folder, "org-1", user) is False

    async def test_organization_visibility_open_to_all(self):
        user = _user(roles=[([], "ff")])
        folder = _folder(FolderVisibility.ORGANIZATION)
        assert await _svc().can_access_folder(folder, "org-1", user) is True

    async def test_organization_with_allowed_roles_match(self):
        user = _user(roles=[([], "officer")])
        folder = _folder(
            FolderVisibility.ORGANIZATION, allowed_roles=["officer", "chief"]
        )
        assert await _svc().can_access_folder(folder, "org-1", user) is True

    async def test_organization_with_allowed_roles_no_match(self):
        user = _user(roles=[([], "ff")])
        folder = _folder(FolderVisibility.ORGANIZATION, allowed_roles=["officer"])
        assert await _svc().can_access_folder(folder, "org-1", user) is False

    async def test_none_visibility_defaults_to_organization(self):
        user = _user(roles=[([], "ff")])
        folder = _folder(None)
        assert await _svc().can_access_folder(folder, "org-1", user) is True


class TestFolderHierarchyAccess:
    """Every restriction in the path to the root is an authorization gate."""

    async def _access(self, child, user, *ancestors):
        folders = {str(folder.id): folder for folder in (child, *ancestors)}
        return await _svc().can_access_folder(
            child, "org-1", user, folders_by_id=folders
        )

    async def test_org_child_under_leadership_parent_is_denied(self):
        parent = _folder(FolderVisibility.LEADERSHIP, fid="parent")
        child = _folder(FolderVisibility.ORGANIZATION, fid="child", parent_id="parent")
        assert not await self._access(child, _user(roles=[([], "ff")]), parent)

    async def test_child_under_another_members_owner_parent_is_denied(self):
        parent = _folder(FolderVisibility.OWNER, fid="parent", owner_user_id="owner")
        child = _folder(FolderVisibility.ORGANIZATION, fid="child", parent_id="parent")
        assert not await self._access(child, _user(uid="other"), parent)

    async def test_role_and_required_permission_ancestors_both_apply(self):
        root = _folder(
            FolderVisibility.ORGANIZATION,
            fid="root",
            required_permissions=["facilities.view_sensitive"],
        )
        parent = _folder(
            FolderVisibility.ORGANIZATION,
            fid="parent",
            parent_id="root",
            allowed_roles=["officer"],
        )
        child = _folder(FolderVisibility.ORGANIZATION, fid="child", parent_id="parent")
        assert not await self._access(
            child, _user(roles=[([], "officer")]), parent, root
        )
        assert not await self._access(
            child,
            _user(roles=[(["facilities.view_sensitive"], "member")]),
            parent,
            root,
        )
        assert await self._access(
            child,
            _user(roles=[(["facilities.view_sensitive"], "officer")]),
            parent,
            root,
        )

    async def test_missing_and_cross_org_ancestors_fail_closed(self):
        child = _folder(FolderVisibility.ORGANIZATION, fid="child", parent_id="missing")
        assert not await self._access(child, _user())

        foreign = _folder(
            FolderVisibility.ORGANIZATION,
            fid="foreign",
            organization_id="org-2",
        )
        child.parent_id = "foreign"
        assert not await self._access(child, _user(), foreign)

    async def test_cycle_terminates_and_fails_closed(self):
        first = _folder(FolderVisibility.ORGANIZATION, fid="first", parent_id="second")
        second = _folder(FolderVisibility.ORGANIZATION, fid="second", parent_id="first")
        assert not await self._access(first, _user(), second)

    async def test_owner_is_admitted_through_member_root(self):
        root = _folder(FolderVisibility.ORGANIZATION, fid="members")
        child = _folder(
            FolderVisibility.OWNER,
            fid="personal",
            parent_id="members",
            owner_user_id="u1",
        )
        assert await self._access(child, _user(uid="u1"), root)

    async def test_facility_grant_is_admitted_through_facility_root(self):
        permissions = ["facilities.view_sensitive"]
        root = _folder(
            FolderVisibility.ORGANIZATION,
            fid="facilities",
            required_permissions=permissions,
        )
        child = _folder(
            FolderVisibility.ORGANIZATION,
            fid="facility",
            parent_id="facilities",
            required_permissions=permissions,
        )
        user = _user(roles=[(["facilities.view_sensitive"], "treasurer")])
        assert await self._access(child, user, root)


class TestCanAccessDocument:
    """A by-id document fetch must honour the containing folder's access rules,
    otherwise a member can pull a leadership-only or another member's personal
    (owner-only) document by guessing its id — bypassing the list view."""

    async def test_no_folder_is_for_a_full_administrator_only(self):
        doc = SimpleNamespace(folder_id=None)
        member = _user(roles=[([], "ff")])
        librarian = _user(roles=[(["documents.manage"], "librarian")])
        admin = _user(roles=[(["*"], "admin")])
        assert await _svc().can_access_document(doc, "org-1", member) is False
        assert await _svc().can_access_document(doc, "org-1", librarian) is False
        assert await _svc().can_access_document(doc, "org-1", admin) is True

    async def test_owner_only_folder_blocks_other_member(self):
        svc = _svc()
        svc.get_folder_by_id = AsyncMock(
            return_value=_folder(FolderVisibility.OWNER, owner_user_id="u1")
        )
        doc = SimpleNamespace(folder_id="f1")
        other = _user(uid="u2", roles=[([], "ff")])
        assert await svc.can_access_document(doc, "org-1", other) is False

    async def test_leadership_folder_blocks_non_leadership(self):
        svc = _svc()
        svc.get_folder_by_id = AsyncMock(
            return_value=_folder(FolderVisibility.LEADERSHIP)
        )
        doc = SimpleNamespace(folder_id="f1")
        user = _user(roles=[(["events.view"], "ff")])
        assert await svc.can_access_document(doc, "org-1", user) is False

    async def test_leadership_folder_allows_leadership(self):
        svc = _svc()
        svc.get_folder_by_id = AsyncMock(
            return_value=_folder(FolderVisibility.LEADERSHIP)
        )
        doc = SimpleNamespace(folder_id="f1")
        chief = _user(roles=[(["documents.manage"], "chief")])
        assert await svc.can_access_document(doc, "org-1", chief) is True

    async def test_missing_folder_fails_closed(self):
        """An unresolvable folder reference must deny, not fall through the
        ACL — see can_access_document's fail-closed contract."""
        svc = _svc()
        svc.get_folder_by_id = AsyncMock(return_value=None)
        doc = SimpleNamespace(folder_id="gone")
        user = _user(roles=[([], "ff")])
        assert await svc.can_access_document(doc, "org-1", user) is False


@pytest.mark.integration
class TestAccessibleFolderIds:
    """A folder-less document listing must be restricted to folders the caller
    can access, or it leaks documents from restricted/owner-only folders.

    Against the database: the tree walk runs in SQL (DOC-9), so a mocked
    session cannot answer it.
    """

    @staticmethod
    async def _org(db):
        org = Organization(name="ACL VFD", slug=f"acl-{uuid.uuid4().hex[:8]}")
        db.add(org)
        await db.flush()
        return str(org.id)

    @staticmethod
    async def _owner(db, org_id):
        uid = str(uuid.uuid4())
        db.add(
            User(
                id=uid,
                organization_id=org_id,
                username=f"owner-{uid[:8]}",
                email=f"owner-{uid[:8]}@example.com",
            )
        )
        await db.flush()
        return uid

    @staticmethod
    async def _add(db, org_id, name, parent=None, **fields):
        folder = DocumentFolder(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            name=name,
            parent_id=parent,
            **fields,
        )
        db.add(folder)
        await db.flush()
        return str(folder.id)

    async def test_leadership_receives_explicit_accessible_ids(self, db_session):
        org = await self._org(db_session)
        open_id = await self._add(db_session, org, "Open")
        lead_id = await self._add(
            db_session, org, "Lead", visibility=FolderVisibility.LEADERSHIP
        )

        chief = _user(roles=[(["documents.manage"], "chief")])
        assert await DocumentsService(db_session).accessible_folder_ids(org, chief) == {
            open_id,
            lead_id,
        }

    async def test_leadership_is_still_filtered_by_required_permissions(
        self, db_session
    ):
        """ "No restriction" would hand a documents administrator the facility
        files that facilities.view_sensitive exists to withhold, which is the
        leak the field was added to close."""
        org = await self._org(db_session)
        open_id = await self._add(db_session, org, "Open")
        facility_id = await self._add(
            db_session,
            org,
            "Facility",
            required_permissions=["facilities.view_sensitive"],
        )
        service = DocumentsService(db_session)

        chief = _user(roles=[(["documents.manage"], "chief")])
        assert await service.accessible_folder_ids(org, chief) == {open_id}

        holder = _user(
            roles=[(["documents.manage", "facilities.view_sensitive"], "facilities")]
        )
        assert await service.accessible_folder_ids(org, holder) == {
            open_id,
            facility_id,
        }

    async def test_non_leadership_filtered_to_accessible(self, db_session):
        org = await self._org(db_session)
        me = await self._owner(db_session, org)
        them = await self._owner(db_session, org)
        open_id = await self._add(db_session, org, "Open")
        await self._add(db_session, org, "Lead", visibility=FolderVisibility.LEADERSHIP)
        mine = await self._add(
            db_session,
            org,
            "Mine",
            visibility=FolderVisibility.OWNER,
            owner_user_id=me,
        )
        await self._add(
            db_session,
            org,
            "Theirs",
            visibility=FolderVisibility.OWNER,
            owner_user_id=them,
        )
        await self._add(db_session, org, "Officers", allowed_roles=["officer"])

        member = _user(uid=me, roles=[([], "ff")])
        # Open org folder + own owner folder only; not leadership, others', or
        # the officer-restricted folder.
        assert await DocumentsService(db_session).accessible_folder_ids(
            org, member
        ) == {open_id, mine}

    async def test_accessible_child_is_hidden_beneath_inaccessible_ancestor(
        self, db_session
    ):
        org = await self._org(db_session)
        parent = await self._add(
            db_session, org, "Parent", visibility=FolderVisibility.LEADERSHIP
        )
        await self._add(db_session, org, "Child", parent=parent)

        member = _user(roles=[([], "member")])
        assert (
            await DocumentsService(db_session).accessible_folder_ids(org, member)
            == set()
        )

    async def test_matches_the_per_folder_ancestry_walk(self, db_session):
        """DOC-9: the SQL walk answers exactly what can_access_folder does.

        A tree mixing every restriction, several levels deep, plus the
        fail-closed shapes: a child parented under another organization's
        folder, and a two-folder cycle. The oracle is the per-folder walk the
        listing used before, over a snapshot of every folder.
        """
        org = await self._org(db_session)
        other_org = await self._org(db_session)
        me = await self._owner(db_session, org)
        add = self._add
        root = await add(db_session, org, "Root")
        officers = await add(
            db_session, org, "Officers", root, allowed_roles=["officer"]
        )
        await add(db_session, org, "Officer notes", officers)
        lead = await add(
            db_session, org, "Lead", root, visibility=FolderVisibility.LEADERSHIP
        )
        await add(db_session, org, "Lead child", lead)
        mine = await add(
            db_session,
            org,
            "Mine",
            visibility=FolderVisibility.OWNER,
            owner_user_id=me,
        )
        await add(db_session, org, "Mine child", mine, allowed_roles=[])
        facility = await add(
            db_session, org, "Facility", required_permissions=["facilities.view"]
        )
        await add(db_session, org, "Facility child", facility)
        deep = root
        for depth in range(4):
            deep = await add(db_session, org, f"Level {depth}", deep)
        foreign = await add(db_session, other_org, "Foreign")
        await add(db_session, org, "Under foreign", foreign)
        loop_a = await add(db_session, org, "Loop A")
        loop_b = await add(db_session, org, "Loop B", loop_a)
        await db_session.execute(
            DocumentFolder.__table__.update()
            .where(DocumentFolder.id == loop_a)
            .values(parent_id=loop_b)
        )
        await db_session.flush()

        service = DocumentsService(db_session)
        snapshot = (
            (
                await db_session.execute(
                    select(DocumentFolder).where(DocumentFolder.organization_id == org)
                )
            )
            .scalars()
            .all()
        )
        for folder in snapshot:
            await db_session.refresh(folder)
        by_id = {str(f.id): f for f in snapshot}
        callers = [
            _user(uid=me, roles=[([], "ff")]),
            _user(uid=me, roles=[([], "officer")]),
            _user(roles=[(["documents.manage"], "chief")]),
            _user(roles=[(["facilities.view"], "facilities")]),
            _user(roles=[(["*"], "admin")]),
        ]
        for caller in callers:
            expected = {
                str(f.id)
                for f in snapshot
                if await service.can_access_folder(f, org, caller, by_id)
            }
            assert await service.accessible_folder_ids(org, caller) == expected


@pytest.mark.integration
class TestDocumentsSummaryAccess:
    """Summary cards must describe the same rows the caller can browse."""

    async def test_summary_counts_only_browsable_generated_html_bytes(self, db_session):
        org = Organization(name="Minutes VFD", slug="minutes-summary")
        other_org = Organization(name="Other VFD", slug="other-minutes-summary")
        db_session.add_all([org, other_org])
        await db_session.flush()
        folder = DocumentFolder(organization_id=org.id, name="Meeting Minutes")
        restricted = DocumentFolder(
            organization_id=org.id,
            name="Executive Minutes",
            visibility=FolderVisibility.LEADERSHIP,
        )
        other_folder = DocumentFolder(
            organization_id=other_org.id, name="Meeting Minutes"
        )
        db_session.add_all([folder, restricted, other_folder])
        await db_session.flush()

        def generated(organization_id, folder_id, **overrides):
            values = {
                "name": "Filed minutes",
                "document_type": DocumentType.GENERATED,
                "content_html": "<p>Adopté — 🚒</p>",
            }
            return Document(
                organization_id=organization_id,
                folder_id=folder_id,
                **(values | overrides),
            )

        filed = generated(org.id, folder.id)
        uploaded = generated(
            org.id,
            folder.id,
            document_type=DocumentType.UPLOADED,
            file_path="agenda.pdf",
            file_size=1405,
        )
        empty = generated(org.id, folder.id, content_html="")
        db_session.add_all(
            [
                filed,
                uploaded,
                empty,
                generated(org.id, folder.id, status="archived"),
                generated(org.id, restricted.id),
                generated(other_org.id, other_folder.id),
            ]
        )
        await db_session.flush()

        caller = _user(roles=[(["documents.view"], "member")])
        caller.organization_id = org.id
        service = DocumentsService(db_session)
        accessible_ids = await service.accessible_folder_ids(org.id, caller)
        browsable, _ = await service.get_documents(
            org.id, accessible_folder_ids=accessible_ids
        )
        summary = await get_documents_summary(db=db_session, current_user=caller)
        assert summary["total_documents"] == 3
        assert summary["total_size_bytes"] == sum(
            DocumentResponse.model_validate(document).file_size
            for document in browsable
        )

    async def test_summary_matches_each_caller_access_scope(self, db_session):
        org = Organization(name="Summary VFD", slug="documents-summary-access")
        db_session.add(org)
        await db_session.flush()

        owner = User(
            organization_id=org.id,
            username="summary-owner",
            email="summary-owner@example.com",
        )
        db_session.add(owner)
        await db_session.flush()
        owner_id = owner.id
        folders = {
            "open": DocumentFolder(organization_id=org.id, name="Open"),
            "role": DocumentFolder(
                organization_id=org.id,
                name="Officers",
                allowed_roles=["officer"],
            ),
            "owner": DocumentFolder(
                organization_id=org.id,
                name="Personal",
                visibility=FolderVisibility.OWNER,
                owner_user_id=owner_id,
            ),
            "sensitive": DocumentFolder(
                organization_id=org.id,
                name="Sensitive",
                required_permissions=["facilities.view_sensitive"],
            ),
            "leadership": DocumentFolder(
                organization_id=org.id,
                name="Leadership",
                visibility=FolderVisibility.LEADERSHIP,
            ),
        }
        db_session.add_all(folders.values())
        await db_session.flush()
        folders["nested"] = DocumentFolder(
            organization_id=org.id,
            name="Nested open child",
            parent_id=folders["leadership"].id,
        )
        db_session.add(folders["nested"])
        await db_session.flush()

        current = datetime.now(timezone.utc)
        old = datetime(2020, 1, 1, tzinfo=timezone.utc)
        documents = [
            Document(
                organization_id=org.id,
                folder_id=folders[key].id,
                name=key,
                file_size=size,
                created_at=old if key == "owner" else current,
            )
            for key, size in [
                ("open", 10),
                ("role", 20),
                ("owner", 30),
                ("sensitive", 40),
                ("leadership", 50),
                ("nested", 60),
            ]
        ]
        documents.extend(
            [
                Document(
                    organization_id=org.id,
                    name="Organization level",
                    file_size=5,
                    created_at=current,
                ),
                Document(
                    organization_id=org.id,
                    folder_id=folders["open"].id,
                    name="Archived",
                    file_size=100,
                    status="archived",
                    created_at=current,
                ),
            ]
        )
        db_session.add_all(documents)
        await db_session.flush()

        callers = [
            (_user(roles=[([], "member")]), (1, 1, 10, 1)),
            (_user(uid=owner_id, roles=[([], "member")]), (2, 2, 40, 1)),
            (_user(roles=[([], "officer")]), (2, 2, 30, 2)),
            (
                _user(roles=[(["facilities.view_sensitive"], "facility-reader")]),
                (2, 2, 50, 2),
            ),
            # The library manager sees the leadership-only folder and what is
            # under it, and nothing a role, an owner or a module gates.
            (
                _user(roles=[(["documents.manage"], "leadership")]),
                (3, 3, 120, 3),
            ),
            (_user(roles=[(["*"], "admin")]), (7, 6, 215, 6)),
        ]

        service = DocumentsService(db_session)
        for caller, expected in callers:
            accessible_ids = await service.accessible_folder_ids(org.id, caller)
            browsable, browsable_total = await service.get_documents(
                org.id,
                accessible_folder_ids=accessible_ids,
                include_unfiled=service.reads_unfiled_documents(caller),
                limit=100,
            )
            summary = await service.get_summary(org.id, caller)

            assert len(browsable) == browsable_total == expected[0]
            assert summary == {
                "total_documents": expected[0],
                "total_folders": expected[1],
                "total_size_bytes": expected[2],
                "documents_this_month": expected[3],
            }


class TestFolderListing:
    """Folder pagination is applied after ACL filtering and stays constant-query.

    The access scope is stubbed here: it has its own tests
    (``TestAccessibleFolderIds``), and these pin the listing's own queries.
    """

    async def test_total_counts_the_level_and_the_page_is_one_query(self):
        svc = _svc()
        member = _user(uid="u1", roles=[([], "ff")])
        # Four folders exist; the leadership-only one is not admitted, so the
        # level holds three and the caller asks for the second of them.
        svc.accessible_folder_ids = AsyncMock(return_value={"f1", "f2", "f3"})
        count_result = MagicMock()
        count_result.scalar_one.return_value = 3
        folder = SimpleNamespace(id="f2")
        page_result = MagicMock()
        page_result.all.return_value = [(folder, 0)]
        svc.db.execute = AsyncMock(side_effect=[count_result, page_result])

        folders, total = await svc.get_folders(
            "org-1", current_user=member, skip=1, limit=1
        )

        assert total == 3
        assert [item.id for item in folders] == ["f2"]
        assert folders[0].document_count == 0
        # One ACL pass, one COUNT, one grouped-count page. Never a count query
        # per folder, whatever the level holds or the page returns.
        svc.accessible_folder_ids.assert_awaited_once()
        assert svc.db.execute.await_count == 2

    async def test_ordering_breaks_ties_on_id(self):
        """Two folders sharing sort_order and name must still order stably, or
        a row can appear on two pages or on neither as the caller walks them."""
        svc = _svc()
        svc.accessible_folder_ids = AsyncMock(return_value={"f1"})
        count_result = MagicMock()
        count_result.scalar_one.return_value = 1
        page_result = MagicMock()
        page_result.all.return_value = [(SimpleNamespace(id="f1"), 0)]
        svc.db.execute = AsyncMock(side_effect=[count_result, page_result])

        await svc.get_folders("org-1", current_user=_user(), skip=0, limit=10)

        page_statement = str(svc.db.execute.await_args_list[1].args[0])
        assert "document_folders.id" in page_statement.split("ORDER BY", 1)[1]

    async def test_page_past_total_skips_the_page_query(self):
        svc = _svc()
        svc.accessible_folder_ids = AsyncMock(return_value={"f1"})
        count_result = MagicMock()
        count_result.scalar_one.return_value = 1
        svc.db.execute = AsyncMock(side_effect=[count_result])

        folders, total = await svc.get_folders(
            "org-1", current_user=_user(), skip=1, limit=10
        )

        assert folders == []
        assert total == 1
        assert svc.db.execute.await_count == 1

    async def test_no_accessible_folder_skips_count_and_page(self):
        svc = _svc()
        svc.accessible_folder_ids = AsyncMock(return_value=set())
        svc.db.execute = AsyncMock(side_effect=[])

        folders, total = await svc.get_folders(
            "org-1", current_user=_user(uid="u1", roles=[([], "ff")])
        )

        assert (folders, total) == ([], 0)
        assert svc.db.execute.await_count == 0

    async def test_level_is_filtered_to_the_ancestor_aware_set(self):
        """The restriction that hides a folder can live on its parent, and a
        query filtered to one parent level cannot see it. So the level query
        must carry the accessible-id filter, not just a per-row check."""
        svc = _svc()
        # "child" sits under the leadership-only "locked", so neither is in
        # the caller's scope.
        svc.accessible_folder_ids = AsyncMock(return_value={"root"})
        count_result = MagicMock()
        count_result.scalar_one.return_value = 0
        svc.db.execute = AsyncMock(side_effect=[count_result])

        folders, total = await svc.get_folders(
            "org-1",
            parent_id="locked",
            current_user=_user(uid="u1", roles=[([], "ff")]),
        )

        assert (folders, total) == ([], 0)
        level_statement = str(svc.db.execute.await_args_list[0].args[0])
        assert "document_folders.id IN" in level_statement


class TestAttachDocumentNames:
    """DOC2-1: the response declares uploader_name/folder_name and the UI renders
    "Uploaded by {uploader_name}", but the ORM row has neither — so they must be
    populated org-scoped or the attribution never appears."""

    def _doc(self, uploaded_by=None, folder_id=None):
        return SimpleNamespace(
            uploaded_by=uploaded_by,
            folder_id=folder_id,
            uploader_name=None,
            folder_name=None,
        )

    def _rows(self, data):
        r = MagicMock()
        r.all.return_value = data
        return r

    async def test_populates_uploader_and_folder(self):
        db = AsyncMock()
        svc = DocumentsService(db)
        doc = self._doc(uploaded_by="u1", folder_id="f1")
        # One execute per non-empty id set: users, then folders.
        db.execute.side_effect = [
            # (id, first_name, last_name, preferred_name): the uploader is
            # named by the name she goes by.
            self._rows([("u1", "Danielle", "Reyes", "Dana")]),
            self._rows([("f1", "Engine Bay")]),
        ]
        await svc.attach_document_names("org-1", [doc])
        assert doc.uploader_name == "Dana Reyes"
        assert doc.folder_name == "Engine Bay"

    async def test_empty_list_makes_no_query(self):
        db = AsyncMock()
        svc = DocumentsService(db)
        await svc.attach_document_names("org-1", [])
        db.execute.assert_not_awaited()

    async def test_unresolved_uploader_yields_none(self):
        db = AsyncMock()
        svc = DocumentsService(db)
        doc = self._doc(uploaded_by="u-foreign")  # no folder_id
        db.execute.side_effect = [self._rows([])]  # user not in org
        await svc.attach_document_names("org-1", [doc])
        assert doc.uploader_name is None
        assert doc.folder_name is None


class TestCreatesCycle:
    """DOC-10 finding #9: the existing FK-validation guard on ``parent_id``
    only checks the target folder exists in the org, never that it isn't the
    folder itself or one of its own descendants — a cycle can be committed,
    breaking root-based navigation and cascade delete."""

    def _row(self, value):
        row = MagicMock()
        row.scalar_one_or_none.return_value = value
        return row

    async def test_self_parenting_is_rejected_with_no_query(self):
        # The cheapest case: no db round trip needed to know f1 == f1.
        db = AsyncMock()
        svc = DocumentsService(db)
        assert await svc._creates_cycle("f1", "f1", "org-1") is True
        db.execute.assert_not_awaited()

    async def test_a_direct_child_as_new_parent_is_rejected(self):
        # f1 -> f2 (f2's parent is f1); moving f1 under f2 is a 2-node cycle.
        db = AsyncMock()
        db.execute = AsyncMock(side_effect=[self._row("f1")])
        svc = DocumentsService(db)
        assert await svc._creates_cycle("f1", "f2", "org-1") is True

    async def test_a_deeper_descendant_as_new_parent_is_rejected(self):
        # f1 -> f2 -> f3; moving f1 under f3 walks f3 -> f2 -> f1.
        db = AsyncMock()
        db.execute = AsyncMock(side_effect=[self._row("f2"), self._row("f1")])
        svc = DocumentsService(db)
        assert await svc._creates_cycle("f1", "f3", "org-1") is True

    async def test_an_unrelated_folder_is_not_a_cycle(self):
        # f5's chain (f5 -> f6 -> root) never reaches f1.
        db = AsyncMock()
        db.execute = AsyncMock(side_effect=[self._row("f6"), self._row(None)])
        svc = DocumentsService(db)
        assert await svc._creates_cycle("f1", "f5", "org-1") is False

    async def test_a_preexisting_unrelated_cycle_terminates_instead_of_hanging(self):
        # A pre-existing loop elsewhere (f2 <-> f3) that never reaches the
        # target must not spin forever.
        db = AsyncMock()
        db.execute = AsyncMock(side_effect=[self._row("f3"), self._row("f2")])
        svc = DocumentsService(db)
        assert await svc._creates_cycle("f1", "f2", "org-1") is False


class TestParseUuidOr400:
    """DOC-10 finding #4: a malformed UUID at the request boundary must be a
    clean 4xx, not an unhandled 500."""

    async def test_a_valid_uuid_string_parses(self):
        from uuid import UUID

        parsed = _parse_uuid_or_400("11111111-1111-1111-1111-111111111111", "folder_id")
        assert isinstance(parsed, UUID)

    async def test_a_malformed_value_is_a_clean_400_not_a_500(self):
        # The upload form's own placeholder value, sent as folder_id when an
        # org has no folders yet — this used to reach UUID(...) unguarded and
        # escape as an unhandled 500.
        with pytest.raises(HTTPException) as exc:
            _parse_uuid_or_400("general", "folder_id")
        assert exc.value.status_code == 400

    async def test_an_empty_string_is_also_a_clean_400(self):
        with pytest.raises(HTTPException) as exc:
            _parse_uuid_or_400("", "parent_id")
        assert exc.value.status_code == 400


class TestResolveDocumentName:
    """DOC-10 finding #6: the upload form advertises the name field as
    optional and omits it when blank, so the endpoint must derive one rather
    than 422 on that normal, advertised path."""

    async def test_the_caller_supplied_name_wins(self):
        assert _resolve_document_name("SOP 4.2", "sop-4-2.pdf") == "SOP 4.2"

    async def test_a_blank_name_falls_back_to_the_filename(self):
        assert _resolve_document_name("", "sop-4-2.pdf") == "sop-4-2.pdf"
        assert _resolve_document_name(None, "sop-4-2.pdf") == "sop-4-2.pdf"

    async def test_whitespace_only_name_falls_back_to_the_filename(self):
        assert _resolve_document_name("   ", "sop-4-2.pdf") == "sop-4-2.pdf"

    async def test_no_name_and_no_filename_gets_a_generic_default(self):
        assert _resolve_document_name(None, None) == "Untitled document"

    async def test_a_name_too_long_for_the_column_is_refused_by_name(self):
        """App review B8 pass 7, DOC2-22: Document.name is 255 characters. A
        longer name was stored and scanned, then failed the insert with
        "Unable to save document", which said nothing about the name."""
        with pytest.raises(HTTPException) as caught:
            _resolve_document_name("x" * 256, "sop.pdf")
        assert caught.value.status_code == 400
        assert "255" in caught.value.detail

    async def test_a_long_filename_is_shortened_keeping_its_extension(self):
        name = _resolve_document_name(None, "a" * 300 + ".pdf")
        assert len(name) <= 255
        assert name.endswith(".pdf")


@pytest.mark.integration
class TestUpdateFolderPreservesExplicitNulls:
    """DOC-10 finding #5: the PATCH endpoint used to dump the payload with
    ``exclude_none=True``, silently dropping an explicit null before the
    service ever saw it — clearing a folder's ``parent_id`` reported success
    and left the old parent in place. Exercised against the service (which
    now runs the payload through ``apply_updates``), not the endpoint, since
    the endpoint's only role in the fix is which ``model_dump`` flag it uses.
    """

    async def test_explicit_null_clears_parent_id(self, db_session):
        org = Organization(name="Falls Church VFD", slug="fcvfd-doc-1")
        db_session.add(org)
        await db_session.flush()

        parent = DocumentFolder(organization_id=org.id, name="Parent")
        db_session.add(parent)
        await db_session.flush()

        child = DocumentFolder(
            organization_id=org.id, name="Child", parent_id=parent.id
        )
        db_session.add(child)
        await db_session.flush()

        svc = DocumentsService(db_session)
        updated = await svc.update_folder(child.id, org.id, {"parent_id": None})
        assert updated.parent_id is None

    async def test_omitting_the_field_leaves_it_alone(self, db_session):
        org = Organization(name="Falls Church VFD", slug="fcvfd-doc-2")
        db_session.add(org)
        await db_session.flush()

        parent = DocumentFolder(organization_id=org.id, name="Parent")
        db_session.add(parent)
        await db_session.flush()

        child = DocumentFolder(
            organization_id=org.id, name="Child", parent_id=parent.id
        )
        db_session.add(child)
        await db_session.flush()
        # Captured before the update commits: the service's own commit()
        # expires every object in the session (expire_on_commit is the
        # default), so re-reading `parent.id` afterwards would trigger a
        # lazy refresh outside the greenlet context this test runs in.
        parent_id = parent.id

        svc = DocumentsService(db_session)
        updated = await svc.update_folder(child.id, org.id, {"name": "Renamed"})
        assert updated.name == "Renamed"
        assert updated.parent_id == parent_id

    async def test_moving_a_folder_under_its_own_descendant_is_rejected(
        self, db_session
    ):
        org = Organization(name="Falls Church VFD", slug="fcvfd-doc-3")
        db_session.add(org)
        await db_session.flush()

        root = DocumentFolder(organization_id=org.id, name="Root")
        db_session.add(root)
        await db_session.flush()

        child = DocumentFolder(organization_id=org.id, name="Child", parent_id=root.id)
        db_session.add(child)
        await db_session.flush()

        svc = DocumentsService(db_session)
        with pytest.raises(ValueError, match="own descendants"):
            await svc.update_folder(root.id, org.id, {"parent_id": child.id})

    @pytest.mark.parametrize("field", ["color", "icon"])
    async def test_clearing_color_or_icon_is_rejected(self, db_session, field):
        # DOC-20 (Codex round-2 on #1826): color/icon are DB-nullable but
        # DocumentFolderResponse requires both as plain str -- persisting an
        # explicit null 500s the *next* serialization of this row (including
        # a plain folder listing), after the bad value is already committed.
        # Must be rejected with a ValueError (-> 400) before it ever reaches
        # apply_updates, not merely surface later as a serialization error.
        org = Organization(name="Falls Church VFD", slug="fcvfd-doc-4")
        db_session.add(org)
        await db_session.flush()

        folder = DocumentFolder(organization_id=org.id, name="Folder")
        db_session.add(folder)
        await db_session.flush()

        svc = DocumentsService(db_session)
        with pytest.raises(ValueError, match=f"'{field}' cannot be cleared"):
            await svc.update_folder(folder.id, org.id, {field: None})

    async def test_setting_color_and_icon_to_a_new_value_still_works(self, db_session):
        # The rejection above is specific to null -- a real replacement value
        # must still be written normally.
        org = Organization(name="Falls Church VFD", slug="fcvfd-doc-5")
        db_session.add(org)
        await db_session.flush()

        folder = DocumentFolder(organization_id=org.id, name="Folder")
        db_session.add(folder)
        await db_session.flush()

        svc = DocumentsService(db_session)
        updated = await svc.update_folder(
            folder.id, org.id, {"color": "#000000", "icon": "star"}
        )
        assert updated.color == "#000000"
        assert updated.icon == "star"


@pytest.mark.integration
class TestDownloadDocument:
    """DOC-18 (P1): there was no way to retrieve an uploaded document's bytes
    at all. ``download_document`` must apply the same folder ACL
    ``get_document`` does, must never serve a document with no (or a
    tampered) file on disk, and must confine a resolved path to the
    *caller's own org* subdirectory -- not the shared uploads root
    (ported from #1827, DOC-24 finding).

    Files are written under ``<UPLOADS_ROOT>/<organization_id>/documents/``,
    matching how ``upload_document`` actually lays them out on disk
    (``FileStorageService`` with ``StorageArea.DOCUMENTS``) -- the containment
    check is scoped to that per-org area, not the shared root, so a fixture
    that wrote straight into ``tmp_path`` would pass a check real uploads
    could never satisfy.
    """

    async def _org_and_folder(self, db_session, slug, **folder_kwargs):
        org = Organization(name="Falls Church VFD", slug=slug)
        db_session.add(org)
        await db_session.flush()
        folder = DocumentFolder(organization_id=org.id, name="Folder", **folder_kwargs)
        db_session.add(folder)
        await db_session.flush()
        return org, folder

    def _stored_file(self, upload_dir, org, name="stored.pdf"):
        org_dir = upload_dir / str(org.id) / "documents"
        org_dir.mkdir(parents=True, exist_ok=True)
        file_path = org_dir / name
        file_path.write_bytes(b"%PDF-1.4 test")
        return file_path

    def _caller(self, org_id):
        user = _user(uid="caller-1", roles=[(["documents.view"], "member")])
        user.organization_id = org_id
        user.username = "caller"
        return user

    async def test_accessible_document_downloads(
        self, db_session, tmp_path, monkeypatch
    ):
        monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
        org, folder = await self._org_and_folder(db_session, "fcvfd-dl-1")
        file_path = self._stored_file(tmp_path, org)
        document = Document(
            organization_id=org.id,
            folder_id=folder.id,
            name="Doc",
            file_name="report.pdf",
            file_path=str(file_path),
            file_type="application/pdf",
        )
        db_session.add(document)
        await db_session.flush()

        response = await download_document(
            document.id, db=db_session, current_user=self._caller(org.id)
        )
        assert response.path == str(file_path)

    async def test_leadership_only_folder_is_hidden_as_404_not_403(
        self, db_session, tmp_path, monkeypatch
    ):
        # Matches get_document: existence of a restricted document is never
        # confirmed to a caller who cannot see it.
        monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
        org, folder = await self._org_and_folder(
            db_session, "fcvfd-dl-2", visibility=FolderVisibility.LEADERSHIP
        )
        file_path = self._stored_file(tmp_path, org)
        document = Document(
            organization_id=org.id,
            folder_id=folder.id,
            name="Doc",
            file_name="report.pdf",
            file_path=str(file_path),
            file_type="application/pdf",
        )
        db_session.add(document)
        await db_session.flush()

        with pytest.raises(HTTPException) as exc:
            await download_document(
                document.id, db=db_session, current_user=self._caller(org.id)
            )
        assert exc.value.status_code == 404

    async def test_uploaded_document_with_no_file_path_is_a_404(
        self, db_session, tmp_path, monkeypatch
    ):
        # Only generated rows can download an HTML body instead of a file.
        monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
        org, folder = await self._org_and_folder(db_session, "fcvfd-dl-3")
        document = Document(
            organization_id=org.id,
            folder_id=folder.id,
            name="Minutes",
            content_html="<p>Approved</p>",
            file_path=None,
        )
        db_session.add(document)
        await db_session.flush()
        assert document.has_file is False

        with pytest.raises(HTTPException) as exc:
            await download_document(
                document.id, db=db_session, current_user=self._caller(org.id)
            )
        assert exc.value.status_code == 404

    async def test_filed_minutes_download_the_generated_html(self, db_session):
        org, folder = await self._org_and_folder(db_session, "fcvfd-dl-minutes")
        document = Document(
            organization_id=org.id,
            folder_id=folder.id,
            name="Séance Minutes",
            document_type=DocumentType.GENERATED,
            source_type="meeting_minutes",
            content_html="<p>Adopté — approved</p>",
            file_type="text/html",
        )
        db_session.add(document)
        await db_session.flush()
        await db_session.refresh(document)
        assert document.file_size == 0

        caller = self._caller(org.id)
        response = await download_document(
            document.id, db=db_session, current_user=caller
        )
        assert response.body.decode("utf-8-sig") == "<p>Adopté — approved</p>"
        assert response.headers["content-type"] == "text/html; charset=utf-8"
        assert response.headers["content-disposition"].startswith("attachment; ")
        assert response.headers["content-disposition"].endswith(
            "S%C3%A9ance-Minutes.html"
        )
        metadata = DocumentResponse.model_validate(document).model_dump(by_alias=True)
        assert metadata["has_file"] is True
        assert metadata["file_size"] == len(response.body)
        assert "content_html" not in metadata

        folder.visibility = FolderVisibility.LEADERSHIP
        await db_session.flush()
        with pytest.raises(HTTPException) as exc:
            await download_document(document.id, db=db_session, current_user=caller)
        assert exc.value.status_code == 404

    async def test_missing_file_on_disk_is_a_404(
        self, db_session, tmp_path, monkeypatch
    ):
        monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
        org, folder = await self._org_and_folder(db_session, "fcvfd-dl-4")
        org_dir = tmp_path / str(org.id) / "documents"
        org_dir.mkdir(parents=True, exist_ok=True)
        document = Document(
            organization_id=org.id,
            folder_id=folder.id,
            name="Doc",
            file_name="gone.pdf",
            file_path=str(org_dir / "never-written.pdf"),
            file_type="application/pdf",
        )
        db_session.add(document)
        await db_session.flush()

        with pytest.raises(HTTPException) as exc:
            await download_document(
                document.id, db=db_session, current_user=self._caller(org.id)
            )
        assert exc.value.status_code == 404

    async def test_path_outside_upload_dir_is_rejected(
        self, db_session, tmp_path, monkeypatch
    ):
        # Defence-in-depth: a tampered file_path outside the uploads root
        # must not be served even if the row and the file both genuinely
        # exist.
        upload_dir = tmp_path / "uploads"
        upload_dir.mkdir()
        monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(upload_dir))
        outside_file = tmp_path / "outside.pdf"
        outside_file.write_bytes(b"%PDF-1.4 test")
        org, folder = await self._org_and_folder(db_session, "fcvfd-dl-5")
        document = Document(
            organization_id=org.id,
            folder_id=folder.id,
            name="Doc",
            file_name="outside.pdf",
            file_path=str(outside_file),
            file_type="application/pdf",
        )
        db_session.add(document)
        await db_session.flush()

        with pytest.raises(HTTPException) as exc:
            await download_document(
                document.id, db=db_session, current_user=self._caller(org.id)
            )
        assert exc.value.status_code == 403

    async def test_path_inside_another_orgs_upload_directory_is_rejected(
        self, db_session, tmp_path, monkeypatch
    ):
        # DOC-24 (Codex finding on #1827): every org's files live under the
        # same uploads root, so a root-level containment check would
        # accept a tampered file_path pointing at a *different* org's own
        # subdirectory and leak that org's document. Containment must be
        # scoped to the caller's own org subdirectory.
        monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
        org, folder = await self._org_and_folder(db_session, "fcvfd-dl-6")
        other_org, _ = await self._org_and_folder(db_session, "fcvfd-dl-7")
        other_orgs_file = self._stored_file(tmp_path, other_org, name="theirs.pdf")
        document = Document(
            organization_id=org.id,
            folder_id=folder.id,
            name="Doc",
            file_name="theirs.pdf",
            file_path=str(other_orgs_file),
            file_type="application/pdf",
        )
        db_session.add(document)
        await db_session.flush()

        with pytest.raises(HTTPException) as exc:
            await download_document(
                document.id, db=db_session, current_user=self._caller(org.id)
            )
        assert exc.value.status_code == 403


@pytest.mark.integration
class TestUpdateAndDeleteDocumentRespectFolderAcl:
    """FAC-13 Codex follow-up (P1): ``documents.manage`` is an org-wide
    mutation grant, but a folder's ``required_permissions`` is the one rule
    leadership/documents.manage does not override (see
    ``_folder_admits_user``). ``get_document``/``download_document`` already
    enforce that boundary via ``can_access_document`` on read --
    ``update_document`` and ``delete_document`` did not, so a documents.manage
    holder with no facilities grant at all could move a facility's
    sensitive-folder document (e.g. Insurance & Leases, gated on
    ``facilities.view_sensitive``) to org-level storage -- after which any
    ``documents.view`` holder could read it -- or delete it outright,
    defeating the folder ACL from the write side instead of merely lacking
    documents.manage's own scope.
    """

    async def _org_and_sensitive_document(self, db_session, slug):
        org = Organization(name="Falls Church VFD", slug=slug)
        db_session.add(org)
        await db_session.flush()
        folder = DocumentFolder(
            organization_id=org.id,
            name="Insurance & Leases",
            required_permissions=[
                "facilities.view_sensitive",
                "facilities.edit",
                "facilities.manage",
            ],
        )
        db_session.add(folder)
        await db_session.flush()
        document = Document(
            organization_id=org.id,
            folder_id=folder.id,
            name="Policy",
            file_name="policy.pdf",
        )
        db_session.add(document)
        await db_session.flush()
        return org, folder, document

    def _caller(self, org_id, *, facilities_permission=False):
        perms = ["documents.manage"]
        if facilities_permission:
            # facilities.edit (write-tier), not the read-only facilities.view_sensitive.
            perms.append("facilities.edit")
        user = _user(uid="caller-1", roles=[(perms, "admin")])
        user.organization_id = org_id
        user.username = "caller"
        return user

    async def test_documents_manage_alone_cannot_unfile_a_sensitive_document(
        self, db_session
    ):
        org, folder, document = await self._org_and_sensitive_document(
            db_session, "fcvfd-acl-1"
        )
        caller = self._caller(org.id)

        with pytest.raises(HTTPException) as exc:
            await update_document(
                document.id,
                DocumentUpdate(folder_id=None),
                db=db_session,
                current_user=caller,
            )
        assert exc.value.status_code == 404

        # The document must be left untouched, not partially applied before
        # the ACL check runs.
        await db_session.refresh(document)
        assert document.folder_id == folder.id

    async def test_documents_manage_alone_cannot_delete_a_sensitive_document(
        self, db_session
    ):
        org, folder, document = await self._org_and_sensitive_document(
            db_session, "fcvfd-acl-2"
        )
        caller = self._caller(org.id)

        with pytest.raises(HTTPException) as exc:
            await delete_document(document.id, db=db_session, current_user=caller)
        assert exc.value.status_code == 404

        result = await db_session.execute(
            select(Document).where(Document.id == document.id)
        )
        assert result.scalar_one_or_none() is not None

    async def test_caller_with_the_folders_own_permission_can_still_move_it_out(
        self, db_session
    ):
        # Positive control: the fix must not block a caller who genuinely
        # holds the folder's required permission. Moving "out" (folder_id:
        # null) files the document into General Documents, never unfiled.
        org, folder, document = await self._org_and_sensitive_document(
            db_session, "fcvfd-acl-3"
        )
        caller = self._caller(org.id, facilities_permission=True)
        general = await _general_root(db_session, org.id)

        result = await update_document(
            document.id,
            DocumentUpdate(folder_id=None),
            db=db_session,
            current_user=caller,
        )
        assert str(result.folder_id) == str(general.id)

    async def test_caller_with_the_folders_own_permission_can_still_delete_it(
        self, db_session
    ):
        org, folder, document = await self._org_and_sensitive_document(
            db_session, "fcvfd-acl-4"
        )
        caller = self._caller(org.id, facilities_permission=True)

        await delete_document(document.id, db=db_session, current_user=caller)

        result = await db_session.execute(
            select(Document).where(Document.id == document.id)
        )
        assert result.scalar_one_or_none() is None


@pytest.mark.integration
class TestUpdateDocumentRespectsDestinationFolderAcl:
    """FAC-15 (Codex follow-up on FAC-14, round 3): the FAC-14 fix above
    authorizes only the document's *current* folder via ``can_access_document``.
    ``DocumentsService.update_document`` only checks that a reassigned
    ``folder_id`` belongs to the caller's own organization (DOC-6/XC-1) --
    not that the caller can actually access that destination folder. A
    ``documents.manage`` holder with no facilities grant at all could
    therefore move a document they already have access to *into* a
    sensitive-gated facility folder (e.g. Insurance & Leases), injecting
    content into a folder they have no read/write access to -- the opposite
    direction from FAC-14 (write-into rather than read-out-of).
    """

    async def _org_with_source_and_sensitive_destination(self, db_session, slug):
        org = Organization(name="Falls Church VFD", slug=slug)
        db_session.add(org)
        await db_session.flush()
        source = DocumentFolder(organization_id=org.id, name="General")
        db_session.add(source)
        destination = DocumentFolder(
            organization_id=org.id,
            name="Insurance & Leases",
            required_permissions=[
                "facilities.view_sensitive",
                "facilities.edit",
                "facilities.manage",
            ],
        )
        db_session.add(destination)
        await db_session.flush()
        document = Document(
            organization_id=org.id,
            folder_id=source.id,
            name="Memo",
            file_name="memo.pdf",
        )
        db_session.add(document)
        await db_session.flush()
        return org, source, destination, document

    def _caller(self, org_id, *, facilities_permission=False):
        perms = ["documents.manage"]
        if facilities_permission:
            # facilities.edit (write-tier), not the read-only facilities.view_sensitive.
            perms.append("facilities.edit")
        user = _user(uid="caller-1", roles=[(perms, "admin")])
        user.organization_id = org_id
        user.username = "caller"
        return user

    async def test_documents_manage_alone_cannot_move_into_a_sensitive_folder(
        self, db_session
    ):
        org, source, destination, document = (
            await self._org_with_source_and_sensitive_destination(
                db_session, "fcvfd-dest-1"
            )
        )
        caller = self._caller(org.id)

        with pytest.raises(HTTPException) as exc:
            await update_document(
                document.id,
                DocumentUpdate(folder_id=destination.id),
                db=db_session,
                current_user=caller,
            )
        assert exc.value.status_code == 403

        # The document must be left in its original folder, not partially
        # moved before the destination ACL check runs.
        await db_session.refresh(document)
        assert document.folder_id == source.id

    async def test_caller_with_the_destination_folders_permission_can_move_it(
        self, db_session
    ):
        # Positive control: the fix must not block a caller who genuinely
        # holds the destination folder's required permission.
        org, source, destination, document = (
            await self._org_with_source_and_sensitive_destination(
                db_session, "fcvfd-dest-2"
            )
        )
        caller = self._caller(org.id, facilities_permission=True)

        result = await update_document(
            document.id,
            DocumentUpdate(folder_id=destination.id),
            db=db_session,
            current_user=caller,
        )
        assert result.folder_id == destination.id

    async def test_moving_to_the_same_folder_needs_no_destination_check(
        self, db_session
    ):
        # folder_id unchanged (e.g. a caller re-sending the current value
        # alongside an unrelated field edit) must not be treated as a move.
        org, source, _destination, document = (
            await self._org_with_source_and_sensitive_destination(
                db_session, "fcvfd-dest-3"
            )
        )
        caller = self._caller(org.id)

        result = await update_document(
            document.id,
            DocumentUpdate(name="Renamed memo", folder_id=source.id),
            db=db_session,
            current_user=caller,
        )
        assert result.name == "Renamed memo"
        assert result.folder_id == source.id


@pytest.mark.integration
class TestFolderMutationRespectsOwnFolderAcl:
    """FAC-16 (Codex follow-up on FAC-14, round 3): ``update_folder`` and
    ``delete_folder`` require only ``documents.manage`` and never checked
    ``can_access_folder`` on the *target folder itself* -- unlike
    ``update_document``/``delete_document`` (FAC-14) and the read-side
    ``get_facility_sub_folders``. A documents.manage holder with no
    facilities grant at all could rename, reparent, or delete the sensitive
    facility folder tree outright, even though the folder's own
    ``required_permissions`` explicitly excludes them -- a full destructive
    cascade (every descendant folder, document, and backing file) rather
    than a single document.
    """

    async def _org_with_sensitive_folder(self, db_session, slug):
        """Builds root -> child -> grandchild, each carrying its own document,
        so the delete-cascade tests below exercise two descendant levels, not
        one (Codex round 4: the earlier two-level fixture only proved a
        single level of recursion, short of the "recursive subtree" claim
        the verification write-up made)."""
        org = Organization(name="Falls Church VFD", slug=slug)
        db_session.add(org)
        await db_session.flush()
        other_folder = DocumentFolder(organization_id=org.id, name="Other")
        db_session.add(other_folder)
        folder = DocumentFolder(
            organization_id=org.id,
            name="Insurance & Leases",
            required_permissions=[
                "facilities.view_sensitive",
                "facilities.edit",
                "facilities.manage",
            ],
        )
        db_session.add(folder)
        await db_session.flush()
        child = DocumentFolder(
            organization_id=org.id, name="Renewals", parent_id=folder.id
        )
        db_session.add(child)
        await db_session.flush()
        grandchild = DocumentFolder(
            organization_id=org.id, name="2026", parent_id=child.id
        )
        db_session.add(grandchild)
        await db_session.flush()
        document = Document(
            organization_id=org.id,
            folder_id=folder.id,
            name="Policy",
            file_name="policy.pdf",
        )
        child_document = Document(
            organization_id=org.id,
            folder_id=child.id,
            name="Renewal notice",
            file_name="renewal.pdf",
        )
        grandchild_document = Document(
            organization_id=org.id,
            folder_id=grandchild.id,
            name="Renewal notice 2026",
            file_name="renewal-2026.pdf",
        )
        db_session.add_all([document, child_document, grandchild_document])
        await db_session.flush()
        return (
            org,
            other_folder,
            folder,
            child,
            document,
            child_document,
            grandchild,
            grandchild_document,
        )

    def _caller(self, org_id, *, facilities_permission=False):
        perms = ["documents.manage"]
        if facilities_permission:
            # facilities.edit (write-tier), not the read-only facilities.view_sensitive.
            perms.append("facilities.edit")
        user = _user(uid="caller-1", roles=[(perms, "admin")])
        user.organization_id = org_id
        user.username = "caller"
        return user

    async def test_documents_manage_alone_cannot_rename_a_sensitive_folder(
        self, db_session
    ):
        org, _other, folder, *_rest = await self._org_with_sensitive_folder(
            db_session, "fcvfd-folder-1"
        )
        caller = self._caller(org.id)

        with pytest.raises(HTTPException) as exc:
            await update_folder(
                folder.id,
                DocumentFolderUpdate(name="Renamed"),
                db=db_session,
                current_user=caller,
            )
        assert exc.value.status_code == 404

        await db_session.refresh(folder)
        assert folder.name == "Insurance & Leases"

    async def test_documents_manage_alone_cannot_reparent_a_sensitive_folder(
        self, db_session
    ):
        org, other_folder, folder, *_rest = await self._org_with_sensitive_folder(
            db_session, "fcvfd-folder-2"
        )
        caller = self._caller(org.id)

        with pytest.raises(HTTPException) as exc:
            await update_folder(
                folder.id,
                DocumentFolderUpdate(parent_id=other_folder.id),
                db=db_session,
                current_user=caller,
            )
        assert exc.value.status_code == 404

        await db_session.refresh(folder)
        assert folder.parent_id is None

    async def test_documents_manage_alone_cannot_delete_a_sensitive_folder(
        self, db_session
    ):
        (
            org,
            _other,
            folder,
            child,
            document,
            child_document,
            grandchild,
            grandchild_document,
        ) = await self._org_with_sensitive_folder(db_session, "fcvfd-folder-3")
        caller = self._caller(org.id)

        with pytest.raises(HTTPException) as exc:
            await delete_folder(folder.id, db=db_session, current_user=caller)
        assert exc.value.status_code == 404

        # Nothing in the subtree was touched -- the cascade never started, at
        # any of the three levels (root, child, grandchild).
        for model, row_id in (
            (DocumentFolder, folder.id),
            (DocumentFolder, child.id),
            (DocumentFolder, grandchild.id),
            (Document, document.id),
            (Document, child_document.id),
            (Document, grandchild_document.id),
        ):
            result = await db_session.execute(select(model).where(model.id == row_id))
            assert result.scalar_one_or_none() is not None

    async def test_caller_with_the_folders_own_permission_can_still_rename_it(
        self, db_session
    ):
        org, _other, folder, *_rest = await self._org_with_sensitive_folder(
            db_session, "fcvfd-folder-4"
        )
        caller = self._caller(org.id, facilities_permission=True)

        result = await update_folder(
            folder.id,
            DocumentFolderUpdate(name="Renamed"),
            db=db_session,
            current_user=caller,
        )
        assert result.name == "Renamed"

    async def test_caller_with_the_folders_own_permission_can_still_delete_it(
        self, db_session
    ):
        # Positive control, and proof the cascade still works as intended for
        # an authorized caller: the folder, its child, its grandchild, and
        # all three documents are gone afterward -- two full levels of
        # recursion, not one.
        (
            org,
            _other,
            folder,
            child,
            document,
            child_document,
            grandchild,
            grandchild_document,
        ) = await self._org_with_sensitive_folder(db_session, "fcvfd-folder-5")
        caller = self._caller(org.id, facilities_permission=True)

        await delete_folder(folder.id, db=db_session, current_user=caller)

        for model, row_id in (
            (DocumentFolder, folder.id),
            (DocumentFolder, child.id),
            (DocumentFolder, grandchild.id),
            (Document, document.id),
            (Document, child_document.id),
            (Document, grandchild_document.id),
        ):
            result = await db_session.execute(select(model).where(model.id == row_id))
            assert result.scalar_one_or_none() is None


@pytest.mark.integration
class TestFolderCreationRespectsParentAcl:
    """FAC-19 (Codex round 4 on FAC-14/15/16, finding B): ``create_folder``'s
    DOC-6 FK validation on a supplied ``parent_id`` only confirms the parent
    belongs to the caller's organization -- not that the caller can access
    it. A ``documents.manage`` holder with no facilities grant could
    therefore inject a new child folder into a sensitive-gated facility tree
    they cannot even read, the same "destination not checked" shape as
    FAC-15/FAC-16 but for folder creation.
    """

    async def _org_with_sensitive_parent(self, db_session, slug):
        org = Organization(name="Falls Church VFD", slug=slug)
        db_session.add(org)
        await db_session.flush()
        parent = DocumentFolder(
            organization_id=org.id,
            name="Insurance & Leases",
            required_permissions=[
                "facilities.view_sensitive",
                "facilities.edit",
                "facilities.manage",
            ],
        )
        db_session.add(parent)
        await db_session.flush()
        return org, parent

    async def _caller(self, db_session, org_id, *, facilities_permission=False):
        # A real row, not a SimpleNamespace stand-in: a successful
        # create_folder inserts `created_by` as an FK to `users.id`, which a
        # synthetic id would violate. The position/user_positions rows are
        # inserted via raw SQL rather than `user.positions.append(...)`,
        # which touches the (unloaded) collection attribute directly and
        # trips AsyncSession's synchronous-lazy-load guard (MissingGreenlet)
        # -- the same reason test_training_member_visibility.py's
        # `_grant_officer_position` helper does the same.
        perms = ["documents.manage"]
        if facilities_permission:
            # facilities.edit (write-tier), not the read-only facilities.view_sensitive.
            perms.append("facilities.edit")
        user = User(organization_id=org_id, username="caller", email="caller@x.test")
        db_session.add(user)
        await db_session.flush()
        position_id = str(uuid4())
        await db_session.execute(
            text(
                "INSERT INTO positions (id, organization_id, name, slug, "
                "permissions) VALUES (:i, :o, :n, :s, :p)"
            ),
            {
                "i": position_id,
                "o": org_id,
                "n": "Admin",
                "s": "admin",
                "p": json.dumps(perms),
            },
        )
        await db_session.execute(
            text(
                "INSERT INTO user_positions (user_id, position_id) " "VALUES (:u, :p)"
            ),
            {"u": user.id, "p": position_id},
        )
        await db_session.flush()
        # FAC-16/17: can_access_folder reads user.roles (a synonym for the
        # async `positions` relationship) -- production's get_current_user
        # always hands over a user with it eager-loaded via selectinload
        # (auth_service.get_user_from_token); mirror that here.
        result = await db_session.execute(
            select(User).options(selectinload(User.positions)).where(User.id == user.id)
        )
        return result.scalar_one()

    async def test_documents_manage_alone_cannot_create_inside_a_sensitive_folder(
        self, db_session
    ):
        org, parent = await self._org_with_sensitive_parent(
            db_session, "fcvfd-create-1"
        )
        caller = await self._caller(db_session, org.id)

        with pytest.raises(HTTPException) as exc:
            await create_folder(
                DocumentFolderCreate(name="Injected", parent_id=parent.id),
                db=db_session,
                current_user=caller,
            )
        assert exc.value.status_code == 403

        result = await db_session.execute(
            select(DocumentFolder).where(DocumentFolder.name == "Injected")
        )
        assert result.scalar_one_or_none() is None

    async def test_caller_with_the_parents_own_permission_can_still_create_inside_it(
        self, db_session
    ):
        org, parent = await self._org_with_sensitive_parent(
            db_session, "fcvfd-create-2"
        )
        caller = await self._caller(db_session, org.id, facilities_permission=True)

        result = await create_folder(
            DocumentFolderCreate(name="Renewal", parent_id=parent.id),
            db=db_session,
            current_user=caller,
        )
        assert result.parent_id == parent.id

    async def test_a_root_level_create_needs_no_parent_check(self, db_session):
        org = Organization(name="Falls Church VFD", slug="fcvfd-create-3")
        db_session.add(org)
        await db_session.flush()
        caller = await self._caller(db_session, org.id)

        result = await create_folder(
            DocumentFolderCreate(name="General"),
            db=db_session,
            current_user=caller,
        )
        assert result.parent_id is None


@pytest.mark.integration
class TestFolderReparentRespectsNewParentAcl:
    """FAC-18 (Codex round 4 on FAC-14/15/16, finding A): the can_access_folder
    check ``update_folder`` runs (FAC-16) authorizes only the folder's
    *current* ancestry. ``DocumentsService.update_folder``'s DOC-6 FK
    validation on a reassigned ``parent_id`` only confirms the new parent is
    in the caller's organization -- not that the caller can access it. A
    ``documents.manage`` holder with no facilities grant could therefore
    reparent an accessible folder -- and everything inside it -- into a
    sensitive-gated facility tree they cannot access. Mirrors FAC-15's
    destination check on ``update_document``.
    """

    async def _org_with_movable_and_sensitive_parent(self, db_session, slug):
        org = Organization(name="Falls Church VFD", slug=slug)
        db_session.add(org)
        await db_session.flush()
        movable = DocumentFolder(organization_id=org.id, name="Renewals")
        sensitive_parent = DocumentFolder(
            organization_id=org.id,
            name="Insurance & Leases",
            required_permissions=[
                "facilities.view_sensitive",
                "facilities.edit",
                "facilities.manage",
            ],
        )
        db_session.add_all([movable, sensitive_parent])
        await db_session.flush()
        return org, movable, sensitive_parent

    def _caller(self, org_id, *, facilities_permission=False):
        perms = ["documents.manage"]
        if facilities_permission:
            # facilities.edit (write-tier), not the read-only facilities.view_sensitive.
            perms.append("facilities.edit")
        user = _user(uid="caller-1", roles=[(perms, "admin")])
        user.organization_id = org_id
        user.username = "caller"
        return user

    async def test_documents_manage_alone_cannot_move_a_folder_into_a_sensitive_parent(
        self, db_session
    ):
        org, movable, sensitive_parent = (
            await self._org_with_movable_and_sensitive_parent(
                db_session, "fcvfd-reparent-1"
            )
        )
        caller = self._caller(org.id)

        with pytest.raises(HTTPException) as exc:
            await update_folder(
                movable.id,
                DocumentFolderUpdate(parent_id=sensitive_parent.id),
                db=db_session,
                current_user=caller,
            )
        assert exc.value.status_code == 403

        # Left exactly where it was -- not partially reparented before the
        # destination ACL check runs.
        await db_session.refresh(movable)
        assert movable.parent_id is None

    async def test_caller_with_the_new_parents_permission_can_still_move_it(
        self, db_session
    ):
        org, movable, sensitive_parent = (
            await self._org_with_movable_and_sensitive_parent(
                db_session, "fcvfd-reparent-2"
            )
        )
        caller = self._caller(org.id, facilities_permission=True)

        result = await update_folder(
            movable.id,
            DocumentFolderUpdate(parent_id=sensitive_parent.id),
            db=db_session,
            current_user=caller,
        )
        assert result.parent_id == sensitive_parent.id

    async def test_moving_to_the_same_parent_needs_no_destination_check(
        self, db_session
    ):
        org, movable, sensitive_parent = (
            await self._org_with_movable_and_sensitive_parent(
                db_session, "fcvfd-reparent-3"
            )
        )
        movable.parent_id = sensitive_parent.id
        await db_session.flush()
        # Holds the sensitive parent's own permission so the FAC-16 check on
        # movable's *current* ancestry (which now includes sensitive_parent)
        # admits the caller; only the destination re-check under test here.
        caller = self._caller(org.id, facilities_permission=True)

        result = await update_folder(
            movable.id,
            DocumentFolderUpdate(name="Renamed", parent_id=sensitive_parent.id),
            db=db_session,
            current_user=caller,
        )
        assert result.name == "Renamed"
        assert result.parent_id == sensitive_parent.id


@pytest.mark.integration
class TestDeleteFolderRefusesCrossOrgCascade:
    """FAC-20 (Codex round 4 on FAC-16, finding C): the FAC-16 fix made the
    ``children`` cascade (``cascade="all, delete-orphan"``) actually work --
    but it walks ``parent_id`` with no organization_id filter, exactly like
    the ORM would when ``self.db.delete(folder)`` loads descendants to
    cascade through them. ``parent_id`` carries no same-org DB constraint;
    assert_in_org (DOC-6) is an application-level guard on the two
    client-facing writers of this column, not a schema constraint. A row
    that somehow carries a cross-organization ``parent_id`` -- written before
    that guard existed, or by any future writer that forgets it -- would
    have its cascade reach into another tenant's rows. This constructs that
    row directly (bypassing the service layer, the only way to get such a
    row into the database at all) and asserts delete_folder refuses rather
    than cascading into it.
    """

    async def test_a_cross_org_child_aborts_the_delete_instead_of_cascading(
        self, db_session
    ):
        org_a = Organization(name="Org A", slug="fcvfd-cascade-a")
        org_b = Organization(name="Org B", slug="fcvfd-cascade-b")
        db_session.add_all([org_a, org_b])
        await db_session.flush()

        parent = DocumentFolder(organization_id=org_a.id, name="Parent")
        db_session.add(parent)
        await db_session.flush()
        # A row the application itself can never create (assert_in_org/DOC-6
        # blocks this on both create_folder and update_folder) -- standing in
        # for stale data or a future writer that skips the guard.
        cross_org_child = DocumentFolder(
            organization_id=org_b.id, name="Should stay put", parent_id=parent.id
        )
        db_session.add(cross_org_child)
        await db_session.flush()
        cross_org_child_id = cross_org_child.id

        service = DocumentsService(db_session)
        with pytest.raises(ValueError, match="cross-organization"):
            await service.delete_folder(parent.id, org_a.id)

        # Neither row was touched -- the cascade never started.
        for row_id in (parent.id, cross_org_child_id):
            result = await db_session.execute(
                select(DocumentFolder).where(DocumentFolder.id == row_id)
            )
            assert result.scalar_one_or_none() is not None

    async def test_a_same_org_subtree_still_deletes_normally(self, db_session):
        # Positive control: the new check must not block the overwhelmingly
        # common case of a subtree that is entirely within one organization.
        org = Organization(name="Falls Church VFD", slug="fcvfd-cascade-c")
        db_session.add(org)
        await db_session.flush()
        parent = DocumentFolder(organization_id=org.id, name="Parent")
        db_session.add(parent)
        await db_session.flush()
        child = DocumentFolder(
            organization_id=org.id, name="Child", parent_id=parent.id
        )
        db_session.add(child)
        await db_session.flush()
        child_id = child.id

        service = DocumentsService(db_session)
        assert await service.delete_folder(parent.id, org.id) is True

        for row_id in (parent.id, child_id):
            result = await db_session.execute(
                select(DocumentFolder).where(DocumentFolder.id == row_id)
            )
            assert result.scalar_one_or_none() is None


@pytest.mark.integration
class TestDeleteFolderRefusesInaccessibleDescendant:
    """FAC-21 (Codex, round 6 on FAC-16/20): the endpoint's own
    ``can_access_folder`` check authorizes only the folder being deleted --
    via that call's own ancestor walk, everything *above* it too -- but never
    anything *below* it. ``required_permissions`` is set per-folder with no
    rule that a descendant must be at least as permissive as its parent, so a
    caller admitted at the root of a subtree is not necessarily admitted at
    every node inside it. A ``documents.manage`` holder with no facilities
    grant could delete an accessible parent folder and cascade-destroy a
    more-restricted descendant nested beneath it that they could never have
    accessed (or deleted) directly.
    """

    async def _org_with_accessible_root_and_sensitive_child(self, db_session, slug):
        org = Organization(name="Falls Church VFD", slug=slug)
        db_session.add(org)
        await db_session.flush()
        root = DocumentFolder(organization_id=org.id, name="General")
        db_session.add(root)
        await db_session.flush()
        sensitive_child = DocumentFolder(
            organization_id=org.id,
            name="Insurance & Leases",
            parent_id=root.id,
            required_permissions=[
                "facilities.view_sensitive",
                "facilities.edit",
                "facilities.manage",
            ],
        )
        db_session.add(sensitive_child)
        await db_session.flush()
        document = Document(
            organization_id=org.id,
            folder_id=sensitive_child.id,
            name="Policy",
            file_name="policy.pdf",
        )
        db_session.add(document)
        await db_session.flush()
        return org, root, sensitive_child, document

    def _caller(self, org_id, *, facilities_permission=False):
        perms = ["documents.manage"]
        if facilities_permission:
            # facilities.edit (write-tier), not the read-only facilities.view_sensitive.
            perms.append("facilities.edit")
        user = _user(uid="caller-1", roles=[(perms, "admin")])
        user.organization_id = org_id
        user.username = "caller"
        return user

    async def test_deleting_an_accessible_root_cannot_cascade_into_a_sensitive_child(
        self, db_session
    ):
        org, root, sensitive_child, document = (
            await self._org_with_accessible_root_and_sensitive_child(
                db_session, "fcvfd-descendant-1"
            )
        )
        caller = self._caller(org.id)

        with pytest.raises(HTTPException) as exc:
            await delete_folder(root.id, db=db_session, current_user=caller)
        assert exc.value.status_code == 400

        # Nothing in the subtree was touched -- the cascade never started.
        for model, row_id in (
            (DocumentFolder, root.id),
            (DocumentFolder, sensitive_child.id),
            (Document, document.id),
        ):
            result = await db_session.execute(select(model).where(model.id == row_id))
            assert result.scalar_one_or_none() is not None

    async def test_a_caller_with_every_descendants_permission_can_still_delete_it(
        self, db_session
    ):
        # Positive control, and proof the cascade still works end to end for
        # an authorized caller.
        org, root, sensitive_child, document = (
            await self._org_with_accessible_root_and_sensitive_child(
                db_session, "fcvfd-descendant-2"
            )
        )
        caller = self._caller(org.id, facilities_permission=True)

        await delete_folder(root.id, db=db_session, current_user=caller)

        for model, row_id in (
            (DocumentFolder, root.id),
            (DocumentFolder, sensitive_child.id),
            (Document, document.id),
        ):
            result = await db_session.execute(select(model).where(model.id == row_id))
            assert result.scalar_one_or_none() is None

    async def test_a_uniformly_accessible_subtree_still_deletes_normally(
        self, db_session
    ):
        # A second positive control at the service layer: no current_user
        # passed at all (the pre-FAC-21 call shape) must not regress -- the
        # descendant-ACL check is skip-if-absent, not fail-if-absent, since
        # no client-facing caller today can reach delete_folder without one.
        org = Organization(name="Falls Church VFD", slug="fcvfd-descendant-3")
        db_session.add(org)
        await db_session.flush()
        parent = DocumentFolder(organization_id=org.id, name="Parent")
        db_session.add(parent)
        await db_session.flush()
        child = DocumentFolder(
            organization_id=org.id, name="Child", parent_id=parent.id
        )
        db_session.add(child)
        await db_session.flush()

        service = DocumentsService(db_session)
        assert await service.delete_folder(parent.id, org.id) is True


@pytest.mark.integration
class TestFolderWriteTierPermission:
    """Codex round: ``can_access_folder``/``can_access_document`` admit a
    caller who holds *any one* of a folder's ``required_permissions`` --
    including a read-only one. A sensitive facility folder's
    ``required_permissions`` lists ``facilities.view_sensitive`` alongside
    ``facilities.edit``/``.manage``, so every mutation-gating check added by
    prior rounds (reusing that same predicate unmodified) let a caller
    holding ``documents.manage`` plus only ``facilities.view_sensitive`` --
    no facilities write permission at all, the seeded treasurer role's exact
    shape, ``core/permissions.py:1637-1644`` -- unfile, move, or delete a
    sensitive document, or rename/reparent/delete/create-under the folder
    itself, purely on a read-tier grant. ``can_access_folder``/
    ``can_access_document``'s ``require_write`` filters
    ``required_permissions`` down to the non-view-only entries before
    matching, so a read-only grant no longer authorizes a write; the source
    module's own mutation routes never accept view-only for a write either
    (facilities.py's ``.edit``/``.delete``/``.manage`` requirements).
    """

    async def _org_with_sensitive_tree(self, db_session, slug):
        org = Organization(name="Falls Church VFD", slug=slug)
        db_session.add(org)
        await db_session.flush()
        root = DocumentFolder(
            organization_id=org.id,
            name="Insurance & Leases",
            required_permissions=[
                "facilities.view_sensitive",
                "facilities.edit",
                "facilities.manage",
            ],
        )
        other_root = DocumentFolder(organization_id=org.id, name="Other")
        db_session.add_all([root, other_root])
        await db_session.flush()
        document = Document(
            organization_id=org.id,
            folder_id=root.id,
            name="Policy",
            file_name="policy.pdf",
        )
        db_session.add(document)
        await db_session.flush()
        return org, root, other_root, document

    def _treasurer_shaped_caller(self, org_id):
        """documents.manage + facilities.view_sensitive, no facilities write
        permission at all -- the seeded treasurer role's exact combination."""
        user = _user(
            uid="treasurer-1",
            roles=[(["documents.manage", "facilities.view_sensitive"], "treasurer")],
        )
        user.organization_id = org_id
        user.username = "treasurer"
        return user

    def _write_capable_caller(self, org_id):
        user = _user(
            uid="editor-1",
            roles=[(["documents.manage", "facilities.edit"], "facilities_editor")],
        )
        user.organization_id = org_id
        user.username = "editor"
        return user

    async def _real_write_capable_user(self, db_session, org_id):
        # A real row, not a SimpleNamespace stand-in: create_folder inserts
        # `created_by` as an FK to `users.id`, which a synthetic id violates.
        return await self._real_user_with_permissions(
            db_session, org_id, ["documents.manage", "facilities.edit"], "editor"
        )

    async def _real_treasurer_shaped_user(self, db_session, org_id):
        # Same rationale as `_real_write_capable_user`: `upload_document`
        # inserts `uploaded_by` as an FK to `users.id`, so a
        # SimpleNamespace-stand-in treasurer fails on that FK before the
        # write-tier check under test ever runs.
        return await self._real_user_with_permissions(
            db_session,
            org_id,
            ["documents.manage", "facilities.view_sensitive"],
            "treasurer",
        )

    async def _real_user_with_permissions(self, db_session, org_id, permissions, name):
        user = User(organization_id=org_id, username=name, email=f"{name}@example.com")
        db_session.add(user)
        await db_session.flush()
        position = Position(
            organization_id=org_id,
            name=name,
            slug=f"{name}-{user.id[:8]}",
            permissions=permissions,
        )
        db_session.add(position)
        await db_session.flush()
        await db_session.execute(
            user_positions.insert().values(user_id=user.id, position_id=position.id)
        )
        await db_session.flush()
        result = await db_session.execute(
            select(User)
            .where(User.id == user.id)
            .options(selectinload(User.positions))
            .execution_options(populate_existing=True)
        )
        return result.scalar_one()

    async def test_view_sensitive_alone_cannot_unfile_a_document(self, db_session):
        org, root, _other, document = await self._org_with_sensitive_tree(
            db_session, "fcvfd-wt-1"
        )
        caller = self._treasurer_shaped_caller(org.id)

        with pytest.raises(HTTPException) as exc:
            await update_document(
                document.id,
                DocumentUpdate(folder_id=None),
                db=db_session,
                current_user=caller,
            )
        assert exc.value.status_code == 404
        await db_session.refresh(document)
        assert document.folder_id == root.id

    async def test_view_sensitive_alone_cannot_delete_a_document(self, db_session):
        org, _root, _other, document = await self._org_with_sensitive_tree(
            db_session, "fcvfd-wt-2"
        )
        caller = self._treasurer_shaped_caller(org.id)

        with pytest.raises(HTTPException) as exc:
            await delete_document(document.id, db=db_session, current_user=caller)
        assert exc.value.status_code == 404
        result = await db_session.execute(
            select(Document).where(Document.id == document.id)
        )
        assert result.scalar_one_or_none() is not None

    async def test_write_permission_can_move_out_and_delete_a_document(
        self, db_session
    ):
        org, _root, _other, document = await self._org_with_sensitive_tree(
            db_session, "fcvfd-wt-3"
        )
        caller = self._write_capable_caller(org.id)
        general = await _general_root(db_session, org.id)

        result = await update_document(
            document.id,
            DocumentUpdate(folder_id=None),
            db=db_session,
            current_user=caller,
        )
        # folder_id: null means General Documents, a real folder, not unfiled.
        assert str(result.folder_id) == str(general.id)

    async def test_view_sensitive_alone_cannot_rename_the_folder(self, db_session):
        org, root, _other, _document = await self._org_with_sensitive_tree(
            db_session, "fcvfd-wt-4"
        )
        caller = self._treasurer_shaped_caller(org.id)

        with pytest.raises(HTTPException) as exc:
            await update_folder(
                root.id,
                DocumentFolderUpdate(name="Renamed"),
                db=db_session,
                current_user=caller,
            )
        assert exc.value.status_code == 404

    async def test_view_sensitive_alone_cannot_delete_the_folder(self, db_session):
        org, root, _other, _document = await self._org_with_sensitive_tree(
            db_session, "fcvfd-wt-5"
        )
        caller = self._treasurer_shaped_caller(org.id)

        with pytest.raises(HTTPException) as exc:
            await delete_folder(root.id, db=db_session, current_user=caller)
        assert exc.value.status_code == 404
        result = await db_session.execute(
            select(DocumentFolder).where(DocumentFolder.id == root.id)
        )
        assert result.scalar_one_or_none() is not None

    async def test_view_sensitive_alone_cannot_move_a_document_into_the_folder(
        self, db_session
    ):
        org, root, other_root, _document = await self._org_with_sensitive_tree(
            db_session, "fcvfd-wt-6"
        )
        outside_document = Document(
            organization_id=org.id,
            folder_id=other_root.id,
            name="Memo",
            file_name="memo.pdf",
        )
        db_session.add(outside_document)
        await db_session.flush()
        caller = self._treasurer_shaped_caller(org.id)

        with pytest.raises(HTTPException) as exc:
            await update_document(
                outside_document.id,
                DocumentUpdate(folder_id=root.id),
                db=db_session,
                current_user=caller,
            )
        assert exc.value.status_code == 403

    async def test_view_sensitive_alone_cannot_reparent_a_folder_into_it(
        self, db_session
    ):
        org, root, other_root, _document = await self._org_with_sensitive_tree(
            db_session, "fcvfd-wt-7"
        )
        caller = self._treasurer_shaped_caller(org.id)

        with pytest.raises(HTTPException) as exc:
            await update_folder(
                other_root.id,
                DocumentFolderUpdate(parent_id=root.id),
                db=db_session,
                current_user=caller,
            )
        assert exc.value.status_code == 403

    async def test_view_sensitive_alone_cannot_create_a_folder_under_it(
        self, db_session
    ):
        org, root, _other, _document = await self._org_with_sensitive_tree(
            db_session, "fcvfd-wt-8"
        )
        caller = self._treasurer_shaped_caller(org.id)

        with pytest.raises(HTTPException) as exc:
            await create_folder(
                DocumentFolderCreate(name="New", parent_id=root.id),
                db=db_session,
                current_user=caller,
            )
        assert exc.value.status_code == 403

    async def test_write_permission_can_create_a_folder_under_it(self, db_session):
        org, root, _other, _document = await self._org_with_sensitive_tree(
            db_session, "fcvfd-wt-9"
        )
        caller = await self._real_write_capable_user(db_session, org.id)

        result = await create_folder(
            DocumentFolderCreate(name="New", parent_id=root.id),
            db=db_session,
            current_user=caller,
        )
        assert str(result.parent_id) == str(root.id)

    async def test_view_sensitive_alone_cannot_upload_into_the_folder(
        self, db_session, tmp_path, monkeypatch
    ):
        """Codex round: ``upload_document`` (documents.py) called
        ``can_access_folder`` with no ``require_write=True``, so the upload
        destination check alone stayed on the read-admission path even after
        every other folder mutation was switched over. A treasurer-shaped
        caller (``documents.manage`` + ``facilities.view_sensitive``, no
        facilities write grant) could still upload straight into a sensitive
        facility folder."""
        monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
        org, root, _other, _document = await self._org_with_sensitive_tree(
            db_session, "fcvfd-wt-10"
        )
        caller = await self._real_treasurer_shaped_user(db_session, org.id)
        upload = UploadFile(file=io.BytesIO(b"%PDF-1.4 test"), filename="policy.pdf")

        with pytest.raises(HTTPException) as exc:
            await upload_document(
                file=upload,
                name="Policy",
                description=None,
                folder_id=str(root.id),
                tags=None,
                db=db_session,
                current_user=caller,
            )
        assert exc.value.status_code == 403

    async def test_write_permission_can_upload_into_the_folder(
        self, db_session, tmp_path, monkeypatch
    ):
        monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
        org, root, _other, _document = await self._org_with_sensitive_tree(
            db_session, "fcvfd-wt-11"
        )
        caller = await self._real_write_capable_user(db_session, org.id)
        upload = UploadFile(file=io.BytesIO(b"%PDF-1.4 test"), filename="policy.pdf")

        result = await upload_document(
            file=upload,
            name="Policy",
            description=None,
            folder_id=str(root.id),
            tags=None,
            db=db_session,
            current_user=caller,
        )
        assert str(result.folder_id) == str(root.id)


@pytest.mark.integration
class TestDeleteDocumentCleansUpFacilityReference:
    """A facility record references a shared document by a plain
    ``"document:<uuid>"`` string in ``FacilityDocument.file_path`` (see
    ``_validate_shared_document_reference`` in ``facilities.py``), not a
    foreign key. Deleting the referenced ``Document`` without cleaning that
    up left a facility document entry that could never be downloaded again
    -- a dangling reference with no error to surface it.
    """

    async def _facility_and_document(self, db_session, slug):
        """An org, facility, and a document everyone reads -- no facility
        reference yet. Shared base for the reference-cleanup fixtures below.
        """
        org = Organization(name="Falls Church VFD", slug=slug)
        db_session.add(org)
        await db_session.flush()
        facility_type = FacilityType(
            organization_id=None, name="Station", is_system=True
        )
        facility_status = FacilityStatus(
            organization_id=None, name="In service", is_system=True
        )
        db_session.add_all([facility_type, facility_status])
        await db_session.flush()
        facility = Facility(
            organization_id=org.id,
            name="Station 1",
            facility_type_id=facility_type.id,
            status_id=facility_status.id,
        )
        db_session.add(facility)
        await db_session.flush()
        document = Document(
            organization_id=org.id,
            folder_id=(await _general_root(db_session, org.id)).id,
            name="Policy",
            file_name="policy.pdf",
        )
        db_session.add(document)
        await db_session.flush()
        return org, document, facility

    async def _facility_with_referenced_document(self, db_session, slug):
        org, document, facility = await self._facility_and_document(db_session, slug)
        facility_document = FacilityDocument(
            organization_id=org.id,
            facility_id=facility.id,
            file_path=f"document:{document.id}",
            file_name="policy.pdf",
        )
        db_session.add(facility_document)
        await db_session.flush()
        return org, document, facility_document

    def _caller(self, org_id):
        # Holds facilities.manage alongside documents.manage: the facility
        # -reference cleanup (FAC-26) requires facilities.delete/.manage
        # whenever a reference actually exists, so this caller -- meant as
        # the "can do it all" positive control for these tests -- must carry
        # that grant or every delete below would now be refused.
        user = _user(
            uid="admin-1",
            roles=[(["documents.manage", "facilities.manage"], "admin")],
        )
        user.organization_id = org_id
        user.username = "admin"
        return user

    def _caller_without_facility_delete(self, org_id):
        """documents.manage + facilities.edit (write-capable) but no
        facilities.delete/.manage -- the FAC-26 combination that must be
        refused when a facility reference exists."""
        user = _user(
            uid="editor-1",
            roles=[(["documents.manage", "facilities.edit"], "editor")],
        )
        user.organization_id = org_id
        user.username = "editor"
        return user

    def _caller_with_no_facility_permission(self, org_id):
        user = _user(uid="plain-1", roles=[(["documents.manage"], "plain")])
        user.organization_id = org_id
        user.username = "plain"
        return user

    async def test_deleting_the_document_removes_the_facility_reference(
        self, db_session
    ):
        org, document, facility_document = (
            await self._facility_with_referenced_document(db_session, "fcvfd-fdoc-1")
        )
        caller = self._caller(org.id)

        await delete_document(document.id, db=db_session, current_user=caller)

        result = await db_session.execute(
            select(FacilityDocument).where(FacilityDocument.id == facility_document.id)
        )
        assert result.scalar_one_or_none() is None

    async def test_a_different_organizations_reference_string_is_untouched(
        self, db_session
    ):
        # The cleanup is org-scoped like every other by-id operation in this
        # service (CLAUDE.md #14) -- a facility_documents row in a *different*
        # organization that happens to carry the same "document:<uuid>"
        # string (e.g. a corrupted or forged reference) must survive.
        org, document, facility_document = (
            await self._facility_with_referenced_document(db_session, "fcvfd-fdoc-2")
        )
        other_org = Organization(name="Other VFD", slug="fcvfd-fdoc-2-other")
        db_session.add(other_org)
        await db_session.flush()
        other_type = FacilityType(organization_id=None, name="Station", is_system=True)
        other_status = FacilityStatus(
            organization_id=None, name="In service", is_system=True
        )
        db_session.add_all([other_type, other_status])
        await db_session.flush()
        other_facility = Facility(
            organization_id=other_org.id,
            name="Other Station",
            facility_type_id=other_type.id,
            status_id=other_status.id,
        )
        db_session.add(other_facility)
        await db_session.flush()
        other_org_reference = FacilityDocument(
            organization_id=other_org.id,
            facility_id=other_facility.id,
            file_path=f"document:{document.id}",
            file_name="policy.pdf",
        )
        db_session.add(other_org_reference)
        await db_session.flush()
        caller = self._caller(org.id)

        await delete_document(document.id, db=db_session, current_user=caller)

        # This org's own reference is cleaned up...
        result = await db_session.execute(
            select(FacilityDocument).where(FacilityDocument.id == facility_document.id)
        )
        assert result.scalar_one_or_none() is None
        # ...but the other organization's row, sharing the same file_path
        # string, is untouched.
        result = await db_session.execute(
            select(FacilityDocument).where(
                FacilityDocument.id == other_org_reference.id
            )
        )
        assert result.scalar_one_or_none() is not None

    async def test_deleting_a_folder_cleans_up_references_in_its_subtree(
        self, db_session
    ):
        org, document, facility_document = (
            await self._facility_with_referenced_document(db_session, "fcvfd-fdoc-3")
        )
        folder = DocumentFolder(organization_id=org.id, name="Insurance & Leases")
        db_session.add(folder)
        await db_session.flush()
        document.folder_id = folder.id
        await db_session.flush()
        caller = self._caller(org.id)

        await delete_folder(folder.id, db=db_session, current_user=caller)

        result = await db_session.execute(
            select(FacilityDocument).where(FacilityDocument.id == facility_document.id)
        )
        assert result.scalar_one_or_none() is None

    async def test_without_facility_delete_permission_the_whole_delete_is_refused(
        self, db_session
    ):
        """FAC-26 (Codex): a caller with documents.manage + facilities.edit
        (write-capable, but explicitly not facilities.delete/.manage) must
        not be able to delete a shared document -- and thereby its facility
        reference -- through the generic Documents endpoint, bypassing the
        facility API's own delete_facility_document route, which reserves
        deletion for facilities.delete/.manage specifically. Fails closed:
        the document itself must survive, not just the reference."""
        org, document, facility_document = (
            await self._facility_with_referenced_document(db_session, "fcvfd-fdoc-4")
        )
        caller = self._caller_without_facility_delete(org.id)

        with pytest.raises(HTTPException) as exc:
            await delete_document(document.id, db=db_session, current_user=caller)
        assert exc.value.status_code == 403

        result = await db_session.execute(
            select(Document).where(Document.id == document.id)
        )
        assert result.scalar_one_or_none() is not None
        result = await db_session.execute(
            select(FacilityDocument).where(FacilityDocument.id == facility_document.id)
        )
        assert result.scalar_one_or_none() is not None

    async def test_folder_cascade_without_facility_delete_permission_is_refused(
        self, db_session
    ):
        org, document, facility_document = (
            await self._facility_with_referenced_document(db_session, "fcvfd-fdoc-5")
        )
        folder = DocumentFolder(organization_id=org.id, name="Insurance & Leases")
        db_session.add(folder)
        await db_session.flush()
        document.folder_id = folder.id
        await db_session.flush()
        caller = self._caller_without_facility_delete(org.id)

        with pytest.raises(HTTPException) as exc:
            await delete_folder(folder.id, db=db_session, current_user=caller)
        assert exc.value.status_code == 403

        result = await db_session.execute(
            select(DocumentFolder).where(DocumentFolder.id == folder.id)
        )
        assert result.scalar_one_or_none() is not None
        result = await db_session.execute(
            select(FacilityDocument).where(FacilityDocument.id == facility_document.id)
        )
        assert result.scalar_one_or_none() is not None

    async def test_no_facility_reference_deletes_regardless_of_the_permission(
        self, db_session
    ):
        """A caller with no facilities permission at all must still be able
        to delete an ordinary document that no facility references -- the
        FAC-26 gate only engages when a reference actually exists."""
        org = Organization(name="Falls Church VFD", slug="fcvfd-fdoc-6")
        db_session.add(org)
        await db_session.flush()
        document = Document(
            organization_id=org.id,
            folder_id=(await _general_root(db_session, org.id)).id,
            name="Memo",
            file_name="memo.pdf",
        )
        db_session.add(document)
        await db_session.flush()
        caller = self._caller_with_no_facility_permission(org.id)

        await delete_document(document.id, db=db_session, current_user=caller)

        result = await db_session.execute(
            select(Document).where(Document.id == document.id)
        )
        assert result.scalar_one_or_none() is None

    async def test_a_non_canonical_reference_form_is_still_cleaned_up(self, db_session):
        """FAC-27 (Codex): ``_validate_shared_document_reference`` validates
        a reference's UUID suffix with ``UUID(...)`` -- which accepts far
        more than the single canonical lowercase, unbraced form -- but
        stores the original string unchanged. The cleanup used to build only
        that one canonical form and exact-match against it, so a stored
        reference in any other accepted form (brace-wrapped here -- a
        difference no case-insensitive collation would paper over, unlike a
        pure case difference) never matched and was left dangling."""
        org = Organization(name="Falls Church VFD", slug="fcvfd-fdoc-7")
        db_session.add(org)
        await db_session.flush()
        facility_type = FacilityType(
            organization_id=None, name="Station", is_system=True
        )
        facility_status = FacilityStatus(
            organization_id=None, name="In service", is_system=True
        )
        db_session.add_all([facility_type, facility_status])
        await db_session.flush()
        facility = Facility(
            organization_id=org.id,
            name="Station 1",
            facility_type_id=facility_type.id,
            status_id=facility_status.id,
        )
        db_session.add(facility)
        await db_session.flush()
        document = Document(
            organization_id=org.id,
            folder_id=(await _general_root(db_session, org.id)).id,
            name="Policy",
            file_name="policy.pdf",
        )
        db_session.add(document)
        await db_session.flush()
        # Brace-wrapped UUID suffix: UUID(...) accepts it (validates and
        # resolves to the same document), but it is not the unbraced,
        # lowercase form the pre-fix cleanup built and exact-matched
        # against -- and unlike a pure case difference, no collation makes
        # "{...}" equal to "..." at the database layer.
        facility_document = FacilityDocument(
            organization_id=org.id,
            facility_id=facility.id,
            file_path=f"document:{{{document.id}}}",
            file_name="policy.pdf",
        )
        db_session.add(facility_document)
        await db_session.flush()
        caller = self._caller(org.id)

        await delete_document(document.id, db=db_session, current_user=caller)

        result = await db_session.execute(
            select(FacilityDocument).where(FacilityDocument.id == facility_document.id)
        )
        assert result.scalar_one_or_none() is None

    async def test_deleting_the_document_removes_the_facility_photo_reference(
        self, db_session
    ):
        """FAC-28 (Codex): ``FacilityPhoto.file_path`` is validated and
        stored through the same ``_validate_shared_document_reference`` path
        as ``FacilityDocument``, so it can dangle the same way -- the
        cleanup used to sweep only ``FacilityDocument`` rows."""
        org, document, facility = await self._facility_and_document(
            db_session, "fcvfd-fdoc-8"
        )
        facility_photo = FacilityPhoto(
            organization_id=org.id,
            facility_id=facility.id,
            file_path=f"document:{document.id}",
            file_name="policy.jpg",
        )
        db_session.add(facility_photo)
        await db_session.flush()
        caller = self._caller(org.id)

        await delete_document(document.id, db=db_session, current_user=caller)

        result = await db_session.execute(
            select(FacilityPhoto).where(FacilityPhoto.id == facility_photo.id)
        )
        assert result.scalar_one_or_none() is None

    async def test_without_facility_delete_permission_a_photo_reference_also_blocks_the_delete(
        self, db_session
    ):
        org, document, facility = await self._facility_and_document(
            db_session, "fcvfd-fdoc-9"
        )
        facility_photo = FacilityPhoto(
            organization_id=org.id,
            facility_id=facility.id,
            file_path=f"document:{document.id}",
            file_name="policy.jpg",
        )
        db_session.add(facility_photo)
        await db_session.flush()
        caller = self._caller_without_facility_delete(org.id)

        with pytest.raises(HTTPException) as exc:
            await delete_document(document.id, db=db_session, current_user=caller)
        assert exc.value.status_code == 403

        result = await db_session.execute(
            select(Document).where(Document.id == document.id)
        )
        assert result.scalar_one_or_none() is not None
        result = await db_session.execute(
            select(FacilityPhoto).where(FacilityPhoto.id == facility_photo.id)
        )
        assert result.scalar_one_or_none() is not None


@pytest.mark.integration
class TestDeleteFolderRefusesSystemFolder:
    """FAC-22 (Codex, on top of FAC-16/20/21): FAC-16 corrected
    ``DocumentFolder.children``'s self-referential relationship so
    ``cascade="all, delete-orphan"`` genuinely deletes a folder's subtree
    instead of merely orphaning it (nulling descendants' ``parent_id``).
    Before that fix, ``delete_folder`` never checking ``is_system`` was
    latent -- the pre-fix cascade didn't destroy anything, it just detached
    the descendants. After FAC-16, the same missing check lets any
    ``documents.manage`` holder (an org-wide, broadly-held grant) delete a
    system root such as 'Member Files' outright and cascade-destroy every
    member's subfolder and document beneath it in one request --
    unrecoverable, organization-wide data loss, and a direct contradiction
    of the documented invariant that system folders cannot be deleted
    (``docs/changelog/2026-02.md``, ``docs/TROUBLESHOOTING.md``: "System
    folders (the 7 default folders) cannot be deleted").
    """

    def _caller(self, org_id):
        user = _user(uid="caller-1", roles=[(["documents.manage"], "admin")])
        user.organization_id = org_id
        user.username = "caller"
        return user

    async def _org_with_system_folder_and_contents(self, db_session, slug):
        org = Organization(name="Falls Church VFD", slug=slug)
        db_session.add(org)
        await db_session.flush()
        system_root = DocumentFolder(
            organization_id=org.id, name="Member Files", is_system=True
        )
        db_session.add(system_root)
        await db_session.flush()
        member_folder = DocumentFolder(
            organization_id=org.id,
            name="Doe, John",
            parent_id=system_root.id,
            is_system=False,
        )
        db_session.add(member_folder)
        await db_session.flush()
        document = Document(
            organization_id=org.id,
            folder_id=member_folder.id,
            name="Certification",
            file_name="cert.pdf",
        )
        db_session.add(document)
        await db_session.flush()
        return org, system_root, member_folder, document

    async def test_deleting_a_system_folder_is_refused_and_nothing_is_deleted(
        self, db_session
    ):
        org, system_root, member_folder, document = (
            await self._org_with_system_folder_and_contents(
                db_session, "fcvfd-system-folder-1"
            )
        )
        caller = self._caller(org.id)

        with pytest.raises(HTTPException) as exc:
            await delete_folder(system_root.id, db=db_session, current_user=caller)
        assert exc.value.status_code == 403

        # The system root, its descendant, and the document beneath it must
        # all survive -- the cascade must never start.
        for model, row_id in (
            (DocumentFolder, system_root.id),
            (DocumentFolder, member_folder.id),
            (Document, document.id),
        ):
            result = await db_session.execute(select(model).where(model.id == row_id))
            assert result.scalar_one_or_none() is not None

    async def test_a_non_system_folder_still_deletes_normally(self, db_session):
        # Positive control: the new check must not block the overwhelmingly
        # common case of deleting an ordinary, non-system folder.
        org, _system_root, member_folder, document = (
            await self._org_with_system_folder_and_contents(
                db_session, "fcvfd-system-folder-2"
            )
        )
        caller = self._caller(org.id)

        await delete_folder(member_folder.id, db=db_session, current_user=caller)

        for model, row_id in (
            (DocumentFolder, member_folder.id),
            (Document, document.id),
        ):
            result = await db_session.execute(select(model).where(model.id == row_id))
            assert result.scalar_one_or_none() is None


@pytest.mark.integration
class TestUpdateFolderRefusesReparentingSystemFolder:
    """FAC-23 (Codex, on top of FAC-22): FAC-22 made ``delete_folder`` refuse
    a direct delete of a system folder, but ``update_folder`` never checked
    ``is_system`` before applying a reparent. A ``documents.manage`` holder
    could move a system root (e.g. "Member Files") underneath an ordinary,
    freely deletable folder via ``PATCH``, then delete that ordinary folder --
    the root-level ``is_system`` check in ``delete_folder`` only looks at the
    folder passed in, the subtree walk finds the system folder as a
    descendant, and neither the cross-org nor ACL check there stops it. Same
    unrecoverable, organization-wide data loss FAC-22 was meant to close,
    reached in one extra step.
    """

    def _caller(self, org_id):
        user = _user(uid="caller-1", roles=[(["documents.manage"], "admin")])
        user.organization_id = org_id
        user.username = "caller"
        return user

    async def _org_with_system_folder_and_ordinary_folder(self, db_session, slug):
        org = Organization(name="Falls Church VFD", slug=slug)
        db_session.add(org)
        await db_session.flush()
        system_root = DocumentFolder(
            organization_id=org.id, name="Member Files", is_system=True
        )
        ordinary = DocumentFolder(organization_id=org.id, name="Scratch")
        db_session.add_all([system_root, ordinary])
        await db_session.flush()
        return org, system_root, ordinary

    async def test_reparenting_a_system_folder_is_refused(self, db_session):
        org, system_root, ordinary = (
            await self._org_with_system_folder_and_ordinary_folder(
                db_session, "fcvfd-reparent-system-1"
            )
        )
        caller = self._caller(org.id)

        with pytest.raises(HTTPException) as exc:
            await update_folder(
                system_root.id,
                DocumentFolderUpdate(parent_id=ordinary.id),
                db=db_session,
                current_user=caller,
            )
        assert exc.value.status_code == 400

        # Left exactly where it was -- not partially reparented before the
        # rejection.
        await db_session.refresh(system_root)
        assert system_root.parent_id is None

    async def test_renaming_a_system_folder_is_refused(self, db_session):
        # W53-4 (owner decision, 2026-10-08): a system folder cannot be
        # renamed, moved or deleted. This test used to pin the opposite.
        org, system_root, _ordinary = (
            await self._org_with_system_folder_and_ordinary_folder(
                db_session, "fcvfd-reparent-system-2"
            )
        )
        caller = self._caller(org.id)

        with pytest.raises(HTTPException) as exc:
            await update_folder(
                system_root.id,
                DocumentFolderUpdate(name="Member Files (Renamed)"),
                db=db_session,
                current_user=caller,
            )
        assert exc.value.status_code == 400
        await db_session.refresh(system_root)
        assert system_root.name == "Member Files"

    async def test_a_system_folders_other_fields_still_save(self, db_session):
        # Positive control: only the name and the location are fixed. Its
        # description and who may open it are the department's to set, and a
        # form that re-sends the unchanged name is not a rename.
        org, system_root, _ordinary = (
            await self._org_with_system_folder_and_ordinary_folder(
                db_session, "fcvfd-reparent-system-2b"
            )
        )
        caller = self._caller(org.id)

        result = await update_folder(
            system_root.id,
            DocumentFolderUpdate(
                name="Member Files",
                description="Per-member records",
                visibility="leadership",
            ),
            db=db_session,
            current_user=caller,
        )
        assert result.description == "Per-member records"
        assert result.visibility.value == "leadership"

    async def test_a_non_system_folder_can_still_be_reparented_normally(
        self, db_session
    ):
        # Positive control: the new check must not block the overwhelmingly
        # common case of reparenting an ordinary folder.
        org, system_root, ordinary = (
            await self._org_with_system_folder_and_ordinary_folder(
                db_session, "fcvfd-reparent-system-3"
            )
        )
        caller = self._caller(org.id)

        result = await update_folder(
            ordinary.id,
            DocumentFolderUpdate(parent_id=system_root.id),
            db=db_session,
            current_user=caller,
        )
        assert result.parent_id == system_root.id


@pytest.mark.integration
class TestDeleteFolderRefusesReparentedSystemFolderInSubtree:
    """FAC-23 (Codex, on top of FAC-22): reproduces the full two-step bypass
    end to end -- reparent a system folder underneath an ordinary folder
    (bypassing the update_folder-layer fix above, exactly as a pre-existing
    row or a future writer that misses that guard could), then delete the
    ordinary folder. Before this fix, the subtree walk in ``delete_folder``
    checked cross-org (FAC-20) and ACL (FAC-21) on every descendant but never
    ``is_system``, so the cascade reached the system folder and everything
    beneath it.
    """

    def _caller(self, org_id):
        user = _user(uid="caller-1", roles=[(["documents.manage"], "admin")])
        user.organization_id = org_id
        user.username = "caller"
        return user

    async def test_deleting_an_ordinary_folder_cannot_cascade_into_a_reparented_system_folder(
        self, db_session
    ):
        org = Organization(name="Falls Church VFD", slug="fcvfd-bypass-1")
        db_session.add(org)
        await db_session.flush()
        system_root = DocumentFolder(
            organization_id=org.id, name="Member Files", is_system=True
        )
        db_session.add(system_root)
        await db_session.flush()
        member_folder = DocumentFolder(
            organization_id=org.id,
            name="Doe, John",
            parent_id=system_root.id,
            is_system=False,
        )
        db_session.add(member_folder)
        await db_session.flush()
        document = Document(
            organization_id=org.id,
            folder_id=member_folder.id,
            name="Certification",
            file_name="cert.pdf",
        )
        db_session.add(document)
        # An ordinary folder the caller can freely delete.
        ordinary = DocumentFolder(organization_id=org.id, name="Scratch")
        db_session.add(ordinary)
        await db_session.flush()

        # Reparent the system folder underneath the ordinary folder --
        # bypassing the service-layer at the DB directly, standing in for a
        # row that predates the update_folder fix (or a future writer that
        # misses it), so this test isolates the delete_folder-side guard.
        system_root.parent_id = ordinary.id
        await db_session.flush()

        caller = self._caller(org.id)

        with pytest.raises(HTTPException) as exc:
            await delete_folder(ordinary.id, db=db_session, current_user=caller)
        assert exc.value.status_code == 400

        # Nothing in the subtree was touched -- the cascade never started.
        for model, row_id in (
            (DocumentFolder, ordinary.id),
            (DocumentFolder, system_root.id),
            (DocumentFolder, member_folder.id),
            (Document, document.id),
        ):
            result = await db_session.execute(select(model).where(model.id == row_id))
            assert result.scalar_one_or_none() is not None


@pytest.mark.integration
class TestFolderAndDocumentAuditLogging:
    """DOC-27: folder create/update/delete and a document metadata edit had
    no audit trail at all -- unlike document_uploaded/downloaded/deleted,
    which already log. A folder delete in particular cascades to every
    descendant folder and document (plus their backing files) with nothing
    recording who did it.
    """

    async def _manager(self, db_session, org_id):
        # A real row, not a SimpleNamespace stand-in: create_folder/create_draft
        # insert `created_by` as an FK to `users.id`, which a synthetic id
        # would violate.
        user = User(
            organization_id=org_id,
            username="manager",
            email="manager@example.com",
        )
        db_session.add(user)
        await db_session.flush()
        # FAC-16: update_folder/delete_folder now call can_access_folder,
        # which reads user.roles (a synonym for the async `positions`
        # relationship). Production's get_current_user always hands over a
        # user with that relationship eager-loaded via selectinload
        # (auth_service.get_user_from_token) -- outside that path, touching
        # it lazily raises MissingGreenlet, so mirror the eager load here.
        await db_session.refresh(user, attribute_names=["positions"])
        return user

    async def _last_event(self, db_session, event_type):
        result = await db_session.execute(
            select(AuditLog)
            .where(AuditLog.event_type == event_type)
            .order_by(AuditLog.id.desc())
            .limit(1)
        )
        return result.scalar_one_or_none()

    async def test_create_folder_is_audited(self, db_session):
        org = Organization(name="Audit VFD", slug="audit-folder-create")
        db_session.add(org)
        await db_session.flush()

        await create_folder(
            DocumentFolderCreate(name="New Folder"),
            db=db_session,
            current_user=await self._manager(db_session, org.id),
        )

        entry = await self._last_event(db_session, "folder_created")
        assert entry is not None
        assert entry.event_data["name"] == "New Folder"
        # Regression guard: str(FolderVisibility.ORGANIZATION) renders
        # "FolderVisibility.ORGANIZATION" (Enum.__str__), not the schema
        # value "organization" -- the audit event must use .value.
        assert entry.event_data["visibility"] == "organization"

    async def test_update_folder_is_audited(self, db_session):
        org = Organization(name="Audit VFD", slug="audit-folder-update")
        db_session.add(org)
        await db_session.flush()
        folder = DocumentFolder(organization_id=org.id, name="Original")
        db_session.add(folder)
        await db_session.flush()

        await update_folder(
            folder.id,
            DocumentFolderUpdate(name="Renamed"),
            db=db_session,
            current_user=await self._manager(db_session, org.id),
        )

        entry = await self._last_event(db_session, "folder_updated")
        assert entry is not None
        assert entry.event_data["folder_id"] == str(folder.id)
        assert "name" in entry.event_data["fields"]

    async def test_delete_folder_is_audited(self, db_session):
        org = Organization(name="Audit VFD", slug="audit-folder-delete")
        db_session.add(org)
        await db_session.flush()
        folder = DocumentFolder(organization_id=org.id, name="Doomed")
        db_session.add(folder)
        await db_session.flush()
        folder_id = folder.id

        await delete_folder(
            folder_id,
            db=db_session,
            current_user=await self._manager(db_session, org.id),
        )

        entry = await self._last_event(db_session, "folder_deleted")
        assert entry is not None
        assert entry.event_data["folder_id"] == str(folder_id)
        assert entry.severity == "warning"

    async def test_update_document_is_audited(self, db_session):
        org = Organization(name="Audit VFD", slug="audit-document-update")
        db_session.add(org)
        await db_session.flush()
        document = Document(
            organization_id=org.id,
            folder_id=(await _general_root(db_session, org.id)).id,
            name="Original name",
        )
        db_session.add(document)
        await db_session.flush()

        await update_document(
            document.id,
            DocumentUpdate(name="Renamed"),
            db=db_session,
            current_user=await self._manager(db_session, org.id),
        )

        entry = await self._last_event(db_session, "document_updated")
        assert entry is not None
        assert entry.event_data["document_id"] == str(document.id)
        assert "name" in entry.event_data["fields"]


class TestEnsureMemberFolderIsLocked:
    """DOC-28: ``ensure_member_folder`` is a get-or-create with no uniqueness
    constraint behind ``(organization_id, parent_id, owner_user_id)``
    (Pitfall #27 shape). Two concurrent first-visits to the same member's
    ``GET /documents/my-folder`` -- two browser tabs, a retried request --
    would otherwise both see "no folder yet" and both insert a personal
    folder, after which every later read raises ``MultipleResultsFound`` for
    that member, permanently.

    Unlike the once-per-facility/apparatus/event siblings (out of this
    feature's scope -- they're reached from other modules' endpoints), this
    one is called directly from ``documents.py``'s ``GET /my-folder`` route
    and is a genuinely hot path: every member visits their own Documents
    page. It takes the same fast/slow, peek-then-lock shape
    ``ensure_facility_folder`` was hardened into (FAC-42/43/45), covered here
    with the same source-inspection technique
    ``test_facilities_folders.py::TestFolderCreationIsLocked`` uses for that
    method, plus an end-to-end idempotency check against a real database.
    """

    def test_locks_the_organization_row(self):
        source = inspect.getsource(DocumentsService.ensure_member_folder)
        fast_path, sep, slow_path = source.partition("org = await self.db.scalar(")
        assert sep, (
            "expected to find the organization-row lock acquisition to "
            "split the method into a fast and slow path"
        )
        org_lock_statement, _, rest_of_slow_path = slow_path.partition(
            'raise ValueError("Organization not found")'
        )
        assert "with_for_update()" in org_lock_statement, (
            "ensure_member_folder's slow path must lock the organization "
            "row before re-checking, or two concurrent first-visits can "
            "both pass the fast-path check and both create a folder"
        )

        # Check the slow path *calls* the locking helpers by name, not
        # just that `with_for_update()` appears somewhere in the combined
        # source of the method and both helper definitions (Codex review,
        # PR #2411). That weaker, count-based version of this test would
        # still pass if the slow path called the non-locking
        # `_peek_member_personal_folder(...)` instead of
        # `_lock_member_personal_folder(...)`, since the now-unused
        # locking helper's own definition still contains the string --
        # reintroducing the exact race this test exists to catch while
        # staying green.
        assert "self._lock_members_root(" in rest_of_slow_path, (
            "ensure_member_folder's slow path must re-fetch the members "
            "root through the locking helper (_lock_members_root), not a "
            "peek, or a concurrently-created root can be missed under the "
            "lock"
        )
        assert "self._lock_member_personal_folder(" in rest_of_slow_path, (
            "ensure_member_folder's slow path must re-fetch the personal "
            "folder through the locking helper (_lock_member_personal_"
            "folder), not a peek, or two concurrent first-visits can both "
            "create one"
        )

    def test_fast_path_skips_the_organization_lock(self):
        source = inspect.getsource(DocumentsService.ensure_member_folder)
        fast_path, _, slow_path = source.partition("org = await self.db.scalar(")
        assert slow_path, (
            "expected to find the organization-row lock acquisition to "
            "split the method into a fast and slow path"
        )
        assert "with_for_update()" not in fast_path, (
            "ensure_member_folder's fast path (before the organization lock "
            "is acquired) must not itself take a lock -- every member "
            "revisiting their already-created folder would otherwise "
            "serialize on one shared organization row"
        )

    async def test_falls_through_if_ownership_changed_under_the_lock(self):
        """Codex review, PR #2411: ``_lock_folder_by_id`` matches only the
        folder's primary key, not ``(parent_id, owner_user_id)``. If a
        ``documents.manage`` holder reassigns this folder's owner (or
        reparents it) between the fast path's peek and its lock, the
        locked row no longer belongs to this member under this root and
        must not be handed back as this member's folder.
        """
        root = SimpleNamespace(id="members-root")
        peeked_folder = SimpleNamespace(id="folder-1")
        # The locked re-fetch of that same id finds it reassigned to a
        # different owner in the meantime.
        reassigned_folder = SimpleNamespace(
            id="folder-1", parent_id="members-root", owner_user_id="someone-else"
        )
        db = MagicMock()
        db.execute = AsyncMock(
            side_effect=[
                _one(root),  # fast-path: members root already exists
                _one(peeked_folder),  # fast-path: peek finds a folder
                _one(reassigned_folder),  # fast-path: locked re-fetch by
                # id -- same row, ownership changed underneath
                _one(root),  # slow path: members root, locked, re-confirmed
                _one(None),  # slow path: this user's folder, locked --
                # none, since the old one now belongs to someone else
            ]
        )
        db.scalar = AsyncMock(return_value=SimpleNamespace(id="org-1"))
        db.add = MagicMock()
        db.commit = AsyncMock()
        db.refresh = AsyncMock()
        db.flush = AsyncMock()

        user = SimpleNamespace(id="user-1", first_name="Jane", last_name="Smith")
        folder = await DocumentsService(db).ensure_member_folder("org-1", user)

        assert folder is not reassigned_folder, (
            "the fast path returned the folder even though the locked "
            "re-fetch showed it had already been reassigned to a "
            "different owner"
        )
        assert folder.owner_user_id == "user-1", (
            "the slow path should have created a new personal folder for "
            "this member instead of returning the reassigned one"
        )

    async def test_reuses_the_folder_a_concurrent_visit_created(self):
        """The re-check under the organization lock, not just the fast path.

        Mirrors ``test_property_return_service.py``'s
        ``test_reuses_folder_a_concurrent_drop_created`` for the analogous
        member-separations-folder race: the members root already exists
        (the common case -- shared across every member), this member's own
        folder does not yet on the fast-path peek, and a concurrent request
        wins the race and commits while this one waits on the organization
        lock. The slow path's re-check must return the winner's folder, not
        insert a second one.
        """
        root = SimpleNamespace(id="members-root")
        winner = SimpleNamespace(id="folder-created-by-the-other-request")
        db = MagicMock()
        db.execute = AsyncMock(
            side_effect=[
                _one(root),  # fast-path: members root already exists
                _one(None),  # fast-path: this member's own folder -- not yet
                _one(root),  # slow path: members root, locked, re-confirmed
                _one(winner),  # slow path: personal folder, locked -- the
                # concurrent visit already created and committed it
            ]
        )
        db.scalar = AsyncMock(return_value=SimpleNamespace(id="org-1"))
        db.add = MagicMock()
        db.commit = AsyncMock()
        db.refresh = AsyncMock()
        db.flush = AsyncMock()

        user = SimpleNamespace(id="user-1", first_name="Jane", last_name="Smith")
        folder = await DocumentsService(db).ensure_member_folder("org-1", user)

        assert folder.id == "folder-created-by-the-other-request"
        added = [c.args[0] for c in db.add.call_args_list]
        assert not [o for o in added if isinstance(o, DocumentFolder)], (
            "the slow path's re-check found the concurrently-created folder "
            "but a duplicate DocumentFolder was added anyway"
        )

    @pytest.mark.integration
    async def test_repeated_calls_return_the_same_folder(self, db_session):
        """End-to-end against a real database: not just that a lock is
        taken, but that the get-or-create is actually idempotent.
        """
        org = Organization(name="Member Folder VFD", slug="member-folder-race")
        db_session.add(org)
        await db_session.flush()
        user = User(
            organization_id=org.id,
            username="firefighter1",
            email="firefighter1@example.com",
            first_name="Jane",
            last_name="Smith",
        )
        db_session.add(user)
        await db_session.flush()

        service = DocumentsService(db_session)
        first = await service.ensure_member_folder(org.id, user)
        second = await service.ensure_member_folder(org.id, user)

        assert first.id == second.id

        count = await db_session.execute(
            select(DocumentFolder).where(
                DocumentFolder.organization_id == org.id,
                DocumentFolder.owner_user_id == user.id,
            )
        )
        assert len(count.scalars().all()) == 1

    @pytest.mark.integration
    async def test_a_shared_folder_owned_by_the_member_is_not_their_folder(
        self, db_session
    ):
        """App review B8 pass 7, DOC2-21: the lookup matched a folder under
        Member Files by its owner alone. An organization-visible folder that
        carries the member's id (made through the API) was handed back as
        "My folder", and what the member filed there every viewer could read.
        """
        org = Organization(name="Member Folder Shared VFD", slug="member-folder-shared")
        db_session.add(org)
        await db_session.flush()
        first, smith = (
            User(
                organization_id=org.id,
                username=name,
                email=f"{name}@example.com",
                first_name=name.title(),
                last_name="Member",
            )
            for name in ("alpha", "smith")
        )
        db_session.add_all([first, smith])
        await db_session.flush()
        service = DocumentsService(db_session)
        alpha_folder = await service.ensure_member_folder(org.id, first)
        shared = DocumentFolder(
            organization_id=org.id,
            name="Smith - shared",
            parent_id=alpha_folder.parent_id,
            owner_user_id=smith.id,
            visibility=FolderVisibility.ORGANIZATION,
        )
        db_session.add(shared)
        await db_session.flush()

        folder = await service.ensure_member_folder(org.id, smith)

        assert folder.id != shared.id
        assert folder.visibility == FolderVisibility.OWNER


class TestEnsureApparatusAndEventFolderAreLocked:
    """Codex review, PR #2411 (round 5): ``DocumentService.
    initialize_system_folders``'s reconciliation (round 4) can create the
    "apparatus"/"events" system folders under the organization lock when
    they're among what's missing -- but ``DocumentsService.
    ensure_apparatus_folder``/``ensure_event_folder`` are the *other*
    get-or-create for those same roots, reached whenever an apparatus's or
    event's first document is uploaded, and neither took that lock. With no
    uniqueness constraint behind ``(organization_id, slug)``, a concurrent
    first apparatus/event upload racing a concurrent minutes publish could
    each observe the root absent and both create one -- the exact DOC-28/
    DOC-29 shape, one level over. Hardened both the same way as
    ``ensure_facility_folder`` (FAC-42/43/45): peek-then-lock fast path,
    organization-locked double-checked slow path.
    """

    def test_apparatus_locks_the_organization_row_on_the_slow_path(self):
        source = inspect.getsource(DocumentsService.ensure_apparatus_folder)
        fast_path, sep, slow_path = source.partition("org = await self.db.scalar(")
        assert sep, (
            "expected to find the organization-row lock acquisition to "
            "split the method into a fast and slow path"
        )
        assert "with_for_update()" not in fast_path, (
            "ensure_apparatus_folder's fast path must not itself take a "
            "lock, or every apparatus revisiting its already-created "
            "folder would serialize on one shared organization row"
        )
        org_lock_statement, _, rest_of_slow_path = slow_path.partition(
            'raise ValueError("Organization not found")'
        )
        assert "with_for_update()" in org_lock_statement, (
            "ensure_apparatus_folder's slow path must lock the "
            "organization row before re-checking, or a concurrent "
            "initialize_system_folders reconciliation and a concurrent "
            "first apparatus upload can both create the 'apparatus' root"
        )
        assert "self._lock_apparatus_root(" in rest_of_slow_path, (
            "the slow path must re-fetch the apparatus root through the "
            "locking helper, not a peek"
        )
        assert "self._lock_apparatus_folder(" in rest_of_slow_path, (
            "the slow path must re-fetch the per-apparatus folder through "
            "the locking helper, not a peek"
        )

    def test_event_locks_the_organization_row_on_the_slow_path(self):
        source = inspect.getsource(DocumentsService.ensure_event_folder)
        fast_path, sep, slow_path = source.partition("org = await self.db.scalar(")
        assert sep, (
            "expected to find the organization-row lock acquisition to "
            "split the method into a fast and slow path"
        )
        assert "with_for_update()" not in fast_path, (
            "ensure_event_folder's fast path must not itself take a lock, "
            "or every event revisiting its already-created folder would "
            "serialize on one shared organization row"
        )
        org_lock_statement, _, rest_of_slow_path = slow_path.partition(
            'raise ValueError("Organization not found")'
        )
        assert "with_for_update()" in org_lock_statement, (
            "ensure_event_folder's slow path must lock the organization "
            "row before re-checking, or a concurrent "
            "initialize_system_folders reconciliation and a concurrent "
            "first event upload can both create the 'events' root"
        )
        assert "self._lock_events_root(" in rest_of_slow_path, (
            "the slow path must re-fetch the events root through the "
            "locking helper, not a peek"
        )
        assert "self._lock_event_folder(" in rest_of_slow_path, (
            "the slow path must re-fetch the per-event folder through the "
            "locking helper, not a peek"
        )

    async def test_apparatus_falls_through_if_reparented_under_the_lock(self):
        """Codex review, PR #2411 (round 7): ``_lock_folder_by_id`` matches
        only the folder's primary key, not ``(parent_id, slug)``. If a
        ``documents.manage`` holder reparents this folder between the fast
        path's peek and its lock, the locked row no longer sits under this
        apparatus root and must not be handed back as this apparatus's
        folder.
        """
        root = SimpleNamespace(id="apparatus-root")
        peeked_folder = SimpleNamespace(id="folder-1")
        # The locked re-fetch of that same id finds it reparented elsewhere.
        reparented_folder = SimpleNamespace(
            id="folder-1", parent_id="some-other-root", slug="apparatus-appar-1"
        )
        db = MagicMock()
        db.execute = AsyncMock(
            side_effect=[
                _one(root),  # fast-path: apparatus root already exists
                _one(peeked_folder),  # fast-path: peek finds a folder
                _one(reparented_folder),  # fast-path: locked re-fetch by
                # id -- same row, parent changed underneath
                _one(root),  # slow path: apparatus root, locked, re-confirmed
                _one(None),  # slow path: this apparatus's folder, locked --
                # none, since the old one is no longer under this root
            ]
        )
        db.scalar = AsyncMock(return_value=SimpleNamespace(id="org-1"))
        db.add = MagicMock()
        db.commit = AsyncMock()
        db.refresh = AsyncMock()
        db.flush = AsyncMock()

        folder = await DocumentsService(db).ensure_apparatus_folder(
            "org-1", "appar-1", "Engine 1"
        )

        assert folder is not reparented_folder, (
            "the fast path returned the folder even though the locked "
            "re-fetch showed it had already been reparented away from "
            "this apparatus root"
        )

    async def test_event_falls_through_if_reparented_under_the_lock(self):
        """Codex review, PR #2411 (round 7): same as the apparatus case
        above, for ``ensure_event_folder``.
        """
        root = SimpleNamespace(id="events-root")
        peeked_folder = SimpleNamespace(id="folder-1")
        reparented_folder = SimpleNamespace(
            id="folder-1", parent_id="some-other-root", slug="event-evt-1"
        )
        db = MagicMock()
        db.execute = AsyncMock(
            side_effect=[
                _one(root),  # fast-path: events root already exists
                _one(peeked_folder),  # fast-path: peek finds a folder
                _one(reparented_folder),  # fast-path: locked re-fetch by
                # id -- same row, parent changed underneath
                _one(root),  # slow path: events root, locked, re-confirmed
                _one(None),  # slow path: this event's folder, locked --
                # none, since the old one is no longer under this root
            ]
        )
        db.scalar = AsyncMock(return_value=SimpleNamespace(id="org-1"))
        db.add = MagicMock()
        db.commit = AsyncMock()
        db.refresh = AsyncMock()
        db.flush = AsyncMock()

        folder = await DocumentsService(db).ensure_event_folder(
            "org-1", "evt-1", "Drill Night"
        )

        assert folder is not reparented_folder, (
            "the fast path returned the folder even though the locked "
            "re-fetch showed it had already been reparented away from "
            "this events root"
        )

    @pytest.mark.integration
    async def test_apparatus_folder_is_idempotent(self, db_session):
        """End-to-end against a real database, mirroring
        ``test_repeated_calls_return_the_same_folder``.
        """
        org = Organization(name="Apparatus Lock VFD", slug="apparatus-lock-vfd")
        db_session.add(org)
        await db_session.flush()

        service = DocumentsService(db_session)
        first = await service.ensure_apparatus_folder(org.id, "appar-1", "Engine 1")
        second = await service.ensure_apparatus_folder(org.id, "appar-1", "Engine 1")

        assert first.id == second.id
        count = await db_session.execute(
            select(DocumentFolder).where(
                DocumentFolder.organization_id == org.id,
                DocumentFolder.slug == "apparatus-appar-1",
            )
        )
        assert len(count.scalars().all()) == 1

    @pytest.mark.integration
    async def test_event_folder_is_idempotent(self, db_session):
        """End-to-end against a real database, mirroring
        ``test_repeated_calls_return_the_same_folder``.
        """
        org = Organization(name="Event Lock VFD", slug="event-lock-vfd")
        db_session.add(org)
        await db_session.flush()

        service = DocumentsService(db_session)
        first = await service.ensure_event_folder(org.id, "evt-1", "Drill Night")
        second = await service.ensure_event_folder(org.id, "evt-1", "Drill Night")

        assert first.id == second.id
        count = await db_session.execute(
            select(DocumentFolder).where(
                DocumentFolder.organization_id == org.id,
                DocumentFolder.slug == "event-evt-1",
            )
        )
        assert len(count.scalars().all()) == 1


if __name__ == "__main__":  # pragma: no cover
    import pytest

    raise SystemExit(pytest.main([__file__, "-v"]))
