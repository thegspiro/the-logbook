"""
Documents API Endpoints

Endpoints for document management including folders,
document CRUD, and file uploads.
"""

from contextlib import asynccontextmanager
from typing import Optional
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.responses import Response
from loguru import logger
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import PaginationParams, require_permission
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.error_codes import CodedHTTPException, ErrorCode
from app.core.event_audience import INCLUDE_RESTRICTED
from app.core.file_encryption import FileDecryptionError
from app.core.utils import (
    ensure_found,
    generate_uuid,
    handle_service_errors,
    safe_error_detail,
)
from app.models.document import (
    FORM_DOCUMENT_SOURCE_TYPE,
    HISTORY_DOCUMENT_SOURCE_TYPE,
    Document,
    DocumentStatus,
)
from app.models.minute import MeetingMinutes, MinutesAttachment
from app.models.user import Position, User
from app.schemas.documents import (
    DESCRIPTION_MAX,
    TAGS_MAX,
    DocumentFolderCreate,
    DocumentFolderResponse,
    DocumentFolderUpdate,
    DocumentResponse,
    DocumentsListResponse,
    DocumentsSummary,
    DocumentUpdate,
    FolderRoleOption,
    FoldersListResponse,
    PublishedMinutesAttachmentResponse,
    UploadFolderOption,
)
from app.services import file_storage_service as file_storage
from app.services.documents_service import DocumentsService
from app.services.file_storage_service import (
    FileRules,
    FileStorageService,
    StorageArea,
)
from app.services.minutes_record_service import MinutesRecordService
from app.utils import download_names
from app.utils.org_timezone import resolve_scheduling_timezone
from app.utils.upload_paths import safe_download_filename

router = APIRouter()


def _parse_uuid_or_400(value: str, field: str) -> UUID:
    """Parse a client-supplied UUID string, or raise a clean 400.

    ``UUID(value)`` raises ``ValueError`` on anything malformed, and letting
    that escape unhandled becomes an unhandled 500 instead of a 4xx — hit in
    practice by the upload form's own placeholder value ("general") sent as
    ``folder_id`` when an organization has no folders yet.
    """
    try:
        return UUID(value)
    except (ValueError, AttributeError, TypeError):
        raise HTTPException(status_code=400, detail=f"Invalid {field}")


_DOCUMENT_NAME_MAX = 255


def _resolve_document_name(name: Optional[str], filename: Optional[str]) -> str:
    """The document's display name: the caller's, or derived from the file.

    The upload form advertises the name field as "Optional - defaults to file
    name" and omits it entirely when left blank, so a required ``Form(...)``
    here 422'd on that exact, normal path.
    """
    stripped = (name or "").strip()
    if stripped:
        # Document.name is 255 characters. A longer name used to be stored
        # and scanned first, then fail the insert with "Unable to save
        # document", which said nothing about the name.
        if len(stripped) > _DOCUMENT_NAME_MAX:
            raise HTTPException(
                status_code=400,
                detail=f"Name must be {_DOCUMENT_NAME_MAX} characters or fewer",
            )
        return stripped
    if filename and len(filename) > _DOCUMENT_NAME_MAX:
        # Keeps the extension while shortening, so the derived name still
        # says what kind of file it is.
        return safe_download_filename(filename, "Untitled document")
    return filename or "Untitled document"


# What a document upload accepts, checked by content (magic bytes), never the
# HTTP Content-Type. Each detected type maps to the extension it is stored
# under.
DOCUMENT_FILE_RULES = FileRules(
    allowed_types={
        "application/pdf": ".pdf",
        "application/msword": ".doc",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document": (
            ".docx"
        ),
        "application/vnd.ms-excel": ".xls",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
        "application/vnd.ms-powerpoint": ".ppt",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation": (
            ".pptx"
        ),
        "text/plain": ".txt",
        "text/csv": ".csv",
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/gif": ".gif",
        "image/webp": ".webp",
        "image/heic": ".heic",
        "image/heif": ".heif",
        "application/zip": ".zip",
        "application/x-zip-compressed": ".zip",
    },
    max_bytes=50 * 1024 * 1024,
    description="PDF, Word, Excel, PowerPoint, text, CSV, images, ZIP",
)

# History documents (phase 4, owner-approved spec 2026-11-14) live in the
# History folder with their catalogue beside them. They are changed through
# History, which keeps the catalogue, the stripped copy members read and the
# change history in step; the Documents screens may download one but not
# rename, move or delete it, and nothing is filed into the History folder from
# here, where it would sit uncatalogued and unstripped.
_HISTORY_MANAGED = (
    "This document is catalogued in History. Edit, move or delete it there."
)
# A form answer links its file, so moving the file out of the folder that
# guards it, or deleting it, would leave the answer open to the wrong people
# or pointing at nothing.
_FORMS_MANAGED = (
    "This file belongs to a form response. Open or delete the response in Forms."
)
_HISTORY_FOLDER = (
    "The History folder is filled through History, which catalogues each "
    "document and makes the copy members read. Upload it there instead."
)


# Uploads and document moves already refuse the History tree; a folder made
# or moved there from Documents would put a shelf History never catalogues
# inside the one it does.
_HISTORY_FOLDER_TREE = (
    "Folders in History are made by History. Create or move this folder "
    "somewhere else."
)


def _refuse_module_document(document) -> None:
    if document.source_type == HISTORY_DOCUMENT_SOURCE_TYPE:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=_HISTORY_MANAGED
        )
    if document.source_type == FORM_DOCUMENT_SOURCE_TYPE:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=_FORMS_MANAGED)


# ============================================
# Folder Endpoints
# ============================================


@router.get("/folders", response_model=FoldersListResponse)
async def list_folders(
    parent_id: str | None = None,
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("documents.view")),
):
    """List document folders the current user can access"""
    service = DocumentsService(db)
    parent_uuid = _parse_uuid_or_400(parent_id, "parent_id") if parent_id else None
    folders, total = await service.get_folders(
        current_user.organization_id,
        parent_uuid,
        current_user=current_user,
        skip=pagination.skip,
        limit=pagination.limit,
    )

    return {
        "folders": [
            {
                **{c.key: getattr(f, c.key) for c in f.__table__.columns},
                "document_count": getattr(f, "document_count", 0),
            }
            for f in folders
        ],
        "total": total,
        "skip": pagination.skip,
        "limit": pagination.limit,
    }


@router.post(
    "/folders",
    response_model=DocumentFolderResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_folder(
    folder: DocumentFolderCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("documents.manage")),
):
    """Create a new document folder"""
    service = DocumentsService(db)
    folder_data = folder.model_dump(exclude_none=True)
    confirm_admin_only = folder_data.pop("confirm_admin_only", False)
    # create_folder's DOC-6 FK validation (in the service, below) only
    # confirms a supplied parent_id belongs to the caller's organization --
    # not that the caller can access that parent, and not that they can
    # *write* to it. require_write: a read-admitting permission (e.g.
    # facilities.view_sensitive) must not authorize injecting a new folder
    # into that parent. Mirrors the destination checks upload_document and
    # update_document apply.
    parent_id = folder_data.get("parent_id")
    if parent_id:
        parent = await service.get_folder_by_id(parent_id, current_user.organization_id)
        if parent is None:
            raise HTTPException(status_code=404, detail="Folder not found")
        if not await service.can_access_folder(
            parent, current_user.organization_id, current_user, require_write=True
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Not authorized to create a folder here",
            )
        if await service.is_in_history_tree(parent, current_user.organization_id):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT, detail=_HISTORY_FOLDER_TREE
            )
    async with handle_service_errors("Unable to create folder"):
        result = await service.create_folder(
            current_user.organization_id,
            folder_data,
            current_user.id,
            acting_user=current_user,
            confirm_admin_only=confirm_admin_only,
        )
    await log_audit_event(
        db=db,
        event_type="folder_created",
        event_category="documents",
        severity="info",
        event_data={
            "folder_id": str(result.id),
            "name": result.name,
            "parent_id": str(result.parent_id) if result.parent_id else None,
            "visibility": result.visibility.value,
            "allowed_roles": result.allowed_roles,
            "required_permissions": result.required_permissions,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return result


@router.get("/folders/upload-targets", response_model=list[UploadFolderOption])
async def list_upload_folders(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("documents.manage")),
):
    """Every folder the current user may upload into, by its full path.

    History folders are left out: files there are filed through History.

    **Requires permission: documents.manage**
    """
    return await DocumentsService(db).upload_folders(
        current_user.organization_id, current_user
    )


@router.get("/folders/role-options", response_model=list[FolderRoleOption])
async def list_folder_role_options(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("documents.manage")),
):
    """
    The department's positions, for restricting a folder to specific roles.

    Ids (what a folder stores), names and slugs. Served here rather than
    read from ``GET /roles``
    because that needs ``positions.view``, which a documents manager such as
    the seeded historian does not hold.

    **Authentication required**
    **Requires permission: documents.manage**
    """
    rows = await db.execute(
        select(Position.id, Position.slug, Position.name)
        .where(Position.organization_id == str(current_user.organization_id))
        .order_by(Position.name, Position.slug)
    )
    return [
        FolderRoleOption(id=str(pid), slug=slug, name=name)
        for pid, slug, name in rows.all()
    ]


@router.get("/folders/admin-only", response_model=list[DocumentFolderResponse])
async def list_admin_only_folders(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("documents.manage")),
):
    """
    Folders that no active member but a full administrator can open, and
    that nobody has confirmed are meant that way (decision 30).

    A folder can lose its audience without being saved: the last member
    holding its permission or position loses it. Listed for full
    administrators only; everyone else gets an empty list, since nobody else
    can open these folders to fix them.

    Also drops the confirmation on any folder someone else can open again,
    so a later loss lists it once more.

    **Authentication required**
    **Requires permission: documents.manage**
    """
    service = DocumentsService(db)
    return await service.admin_only_folders(current_user.organization_id, current_user)


@router.post(
    "/folders/{folder_id}/confirm-admin-only", response_model=DocumentFolderResponse
)
async def confirm_admin_only_folder(
    folder_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("documents.manage")),
):
    """
    Confirm a folder is meant for full administrators alone, so it is no
    longer listed by ``GET /folders/admin-only``.

    **Authentication required**
    **Requires permission: documents.manage**
    """
    service = DocumentsService(db)
    existing = ensure_found(
        await service.get_folder_by_id(folder_id, current_user.organization_id),
        "Folder",
    )
    # The same gate as update_folder: confirming is a change to the folder,
    # and an administrators-only folder admits nobody else to make it.
    if not await service.can_access_folder(
        existing, current_user.organization_id, current_user, require_write=True
    ):
        raise HTTPException(status_code=404, detail="Folder not found")
    async with handle_service_errors("Unable to confirm folder"):
        confirmed = await service.confirm_admin_only(
            folder_id, current_user.organization_id, current_user
        )
    result = ensure_found(confirmed, "Folder")
    await log_audit_event(
        db=db,
        event_type="folder_admin_only_confirmed",
        event_category="documents",
        severity="info",
        event_data={"folder_id": str(folder_id), "name": result.name},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return result


@router.patch("/folders/{folder_id}", response_model=DocumentFolderResponse)
async def update_folder(
    folder_id: UUID,
    folder: DocumentFolderUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("documents.manage")),
):
    """Update a document folder"""
    service = DocumentsService(db)
    existing = ensure_found(
        await service.get_folder_by_id(folder_id, current_user.organization_id),
        "Folder",
    )
    # A folder's own required_permissions is the one rule documents.manage's
    # org-wide grant does not override (see _folder_admits_user). require_write:
    # a read-admitting permission (e.g. facilities.view_sensitive) must not
    # by itself authorize renaming or reparenting a sensitive-gated folder --
    # only a write-tier permission from that same list does.
    if not await service.can_access_folder(
        existing, current_user.organization_id, current_user, require_write=True
    ):
        raise HTTPException(status_code=404, detail="Folder not found")
    # exclude_unset, not exclude_none: this is an update payload, so an
    # explicit null (clearing parent_id/owner_user_id) must survive to the
    # service as "clear this field", not be dropped as if never sent
    # (CLAUDE.md pitfall #1's update-path mirror image).
    update_data = folder.model_dump(exclude_unset=True)
    confirm_admin_only = bool(update_data.pop("confirm_admin_only", False))
    # The check above authorizes only the folder's *current* ancestry.
    # DocumentsService.update_folder's DOC-6 FK validation on a reassigned
    # parent_id only confirms the new parent is in the caller's organization,
    # not that the caller can write to it. Mirrors update_document's own
    # destination check. Moving *out* to root (parent_id: null) needs no
    # destination check.
    new_parent_id = update_data.get("parent_id")
    if new_parent_id is not None and str(new_parent_id) != str(
        existing.parent_id or ""
    ):
        destination = await service.get_folder_by_id(
            new_parent_id, current_user.organization_id
        )
        if destination is None:
            raise HTTPException(status_code=404, detail="Folder not found")
        if not await service.can_access_folder(
            destination, current_user.organization_id, current_user, require_write=True
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Not authorized to move a folder into this parent",
            )
        if await service.is_in_history_tree(destination, current_user.organization_id):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT, detail=_HISTORY_FOLDER_TREE
            )
    # Wrapped so a service-layer ValueError (an out-of-org parent/owner id,
    # DOC-6, or a cyclic parent) returns 400 rather than 500, matching
    # create_folder.
    async with handle_service_errors("Unable to update folder"):
        updated = await service.update_folder(
            folder_id,
            current_user.organization_id,
            update_data,
            acting_user=current_user,
            confirm_admin_only=confirm_admin_only,
        )
    result = ensure_found(updated, "Folder")
    await log_audit_event(
        db=db,
        event_type="folder_updated",
        event_category="documents",
        severity="info",
        event_data={
            "folder_id": str(folder_id),
            "fields": list(update_data.keys()),
            # Who a folder opens to is the security-relevant part of an
            # edit, so record the result, not only that it changed.
            "visibility": result.visibility.value,
            "allowed_roles": result.allowed_roles,
            "required_permissions": result.required_permissions,
            "owner_user_id": result.owner_user_id,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return result


@router.delete("/folders/{folder_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_folder(
    folder_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("documents.manage")),
):
    """Delete a document folder and all its documents"""
    service = DocumentsService(db)
    existing = ensure_found(
        await service.get_folder_by_id(folder_id, current_user.organization_id),
        "Folder",
    )
    # Same folder-ACL boundary as update_folder above, require_write for the
    # same reason: without it a documents.manage holder holding only a
    # folder's read-tier required_permissions (e.g. facilities.view_sensitive)
    # could delete a sensitive-gated facility folder outright -- cascading to
    # every document and backing file beneath it.
    if not await service.can_access_folder(
        existing, current_user.organization_id, current_user, require_write=True
    ):
        raise HTTPException(status_code=404, detail="Folder not found")
    # Snapshot actor fields before delete_folder: its post-commit file cleanup
    # rolls back db on a cleanup-commit error, which expires current_user.
    actor_id = str(current_user.id)
    actor_username = current_user.username
    # A service-layer ValueError here means delete_folder's cross-organization
    # or descendant-ACL cascade guard tripped -- return 400 rather than 500.
    async with handle_service_errors("Unable to delete folder"):
        success = await service.delete_folder(
            folder_id, current_user.organization_id, current_user
        )
    if not success:
        raise HTTPException(status_code=404, detail="Folder not found")
    # A folder delete cascades to every descendant folder and document (and
    # their backing files) — the same destructive weight as document_deleted,
    # which already carries this severity.
    await log_audit_event(
        db=db,
        event_type="folder_deleted",
        event_category="documents",
        severity="warning",
        event_data={"folder_id": str(folder_id)},
        user_id=actor_id,
        username=actor_username,
    )


# ============================================
# Document Endpoints
# ============================================


@router.get("", response_model=DocumentsListResponse)
async def list_documents(
    folder_id: str | None = None,
    search: str | None = None,
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("documents.view")),
):
    """List documents with optional filtering and folder access control"""
    service = DocumentsService(db)
    folder_uuid = _parse_uuid_or_400(folder_id, "folder_id") if folder_id else None

    # Enforce folder-level access when listing by folder
    if folder_uuid:
        folder = ensure_found(
            await service.get_folder_by_id(folder_uuid, current_user.organization_id),
            "Folder",
        )
        if not await service.can_access_folder(
            folder, current_user.organization_id, current_user
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Not authorized to view this folder",
            )

    # Restrict the listing to folders whose full ancestry admits the caller so
    # a folder-less listing can't surface documents from restricted trees.
    accessible = await service.accessible_folder_ids(
        current_user.organization_id, current_user
    )
    documents, total = await service.get_documents(
        current_user.organization_id,
        folder_id=folder_uuid,
        search=search,
        skip=pagination.skip,
        limit=pagination.limit,
        accessible_folder_ids=accessible,
        include_unfiled=service.reads_unfiled_documents(current_user),
    )
    # Fill in the uploader/folder names the response declares (else the
    # "Uploaded by …" attribution never renders).
    await service.attach_document_names(current_user.organization_id, list(documents))

    return {
        "documents": documents,
        "total": total,
        "skip": pagination.skip,
        "limit": pagination.limit,
    }


@router.post(
    "/upload", response_model=DocumentResponse, status_code=status.HTTP_201_CREATED
)
async def upload_document(
    file: UploadFile = File(...),
    name: str = Form(None),
    description: str = Form(None, max_length=DESCRIPTION_MAX),
    folder_id: str = Form(None),
    tags: str = Form(None, max_length=TAGS_MAX),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("documents.manage")),
):
    """Upload a new document (with folder access control).

    ``name`` is optional — the upload form itself advertises "Optional -
    defaults to file name" and omits the field entirely when left blank, so
    a required ``Form(...)`` here 422'd on that exact, normal path. Falls back
    to the uploaded filename, matching what the UI promises.
    """
    service = DocumentsService(db)
    # Resolved now so a name that is too long is refused before any work;
    # one left blank is derived again below, from the file as it is kept.
    name_given = bool((name or "").strip())
    name = _resolve_document_name(name, file.filename)

    # Read, scanned and its photo converted or stripped before the folder is
    # resolved: an organization's first unfiled upload creates the system
    # folders and holds every one of them locked until it commits, and a HEIC
    # conversion can take 25 seconds.
    storage = FileStorageService(db)
    prepared = await storage.prepare_upload(
        file, rules=DOCUMENT_FILE_RULES, upload_kind="document", user=current_user
    )
    if not name_given:
        # Named from the file as it is kept: a converted HEIC is the .jpg it
        # became, so the list and a search for that name find it. Any other
        # file keeps the name it was uploaded under.
        name = _resolve_document_name(None, prepared.original_name)

    # Every document is filed in a folder, so its folder's rights decide who
    # can read it. An upload with no folder chosen goes to General Documents
    # rather than staying unfiled, which made it readable org-wide outside
    # every folder's rules.
    if folder_id:
        folder = await service.get_folder_by_id(
            _parse_uuid_or_400(folder_id, "folder_id"), current_user.organization_id
        )
        # Fail closed: a nonexistent or out-of-org folder must be rejected, not
        # silently accepted (which previously stored an unvalidated folder_id).
        if folder is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Folder not found"
            )
    else:
        folder = await service.general_folder(
            current_user.organization_id, current_user.id
        )
    if not await service.can_access_folder(
        folder, current_user.organization_id, current_user, require_write=True
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to upload to this folder",
        )
    if await service.is_in_history_tree(folder, current_user.organization_id):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=_HISTORY_FOLDER
        )

    # Size cap, content-type detection, malware scan and an org-scoped write,
    # in that order. The stored extension comes from the detected type, never
    # the uploader's filename (no report.pdf.exe). The id is chosen here rather
    # than by the column default so the file is filed under its own document
    # (<org>/documents/<document_id>/), like every other area's records.
    document_id = generate_uuid()
    stored = await storage.store_prepared(
        prepared,
        organization_id=current_user.organization_id,
        area=StorageArea.DOCUMENTS,
        user=current_user,
        record_id=document_id,
    )
    file_path = stored.path
    detected_mime = stored.mime_type

    # Create document record
    doc_data = {
        "id": document_id,
        "name": name,
        "description": description,
        "folder_id": str(folder.id),
        "file_name": stored.original_name,
        "file_path": file_path,
        "file_size": stored.size,
        "file_type": detected_mime,
        "tags": tags,
    }

    try:
        document = await service.create_document(
            current_user.organization_id, doc_data, current_user.id, commit=False
        )
        await db.commit()
    except Exception as e:
        # Clean up file on error
        await file_storage.delete_quietly(file_path)
        # The id and the exception's type only: a database error's message
        # carries the INSERT's parameters, the document's name and
        # description among them (pitfall #33).
        logger.error(
            "Failed to create document record {}: {}", document_id, type(e).__name__
        )
        raise HTTPException(
            status_code=400, detail=safe_error_detail(e, "Unable to save document")
        )
    # Past the commit: the row links the file, so a failure from here on must
    # not remove it.
    await db.refresh(document)

    await log_audit_event(
        db=db,
        event_type="document_uploaded",
        event_category="documents",
        severity="info",
        event_data={
            "document_name": name,
            "file_type": detected_mime,
            "file_size": stored.size,
            "folder_id": str(folder.id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await service.attach_document_names(current_user.organization_id, [document])
    return document


# Declared above the catch-all `/{document_id}` on purpose: FastAPI
# matches in declaration order, so below it `/my-folder` resolved as an id
# and the endpoint was unreachable.
@router.get("/my-folder", response_model=DocumentFolderResponse)
async def get_my_member_folder(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("documents.view")),
):
    """
    Get (or auto-create) the current user's personal folder
    under the 'Member Files' hierarchy.
    """
    service = DocumentsService(db)
    folder = await service.ensure_member_folder(
        current_user.organization_id, current_user
    )
    await db.commit()

    count_result = await db.execute(
        select(func.count(Document.id))
        .where(Document.folder_id == folder.id)
        .where(Document.status == DocumentStatus.ACTIVE)
    )
    document_count = count_result.scalar() or 0

    return {
        **{c.key: getattr(folder, c.key) for c in folder.__table__.columns},
        "document_count": document_count,
    }


# ============================================
# Summary Endpoint
# ============================================


@router.get("/{document_id}", response_model=DocumentResponse)
async def get_document(
    document_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("documents.view")),
):
    """Get a document by ID"""
    service = DocumentsService(db)
    document = ensure_found(
        await service.get_document_by_id(document_id, current_user.organization_id),
        "Document",
    )
    # The list view hides documents in restricted folders (leadership-only,
    # owner-only personal files, role-restricted); a direct by-id fetch must
    # enforce the same boundary. Treat an inaccessible document as not found so
    # its existence isn't revealed to someone guessing ids.
    if not await service.can_access_document(
        document, current_user.organization_id, current_user
    ):
        raise HTTPException(status_code=404, detail="Document not found")
    await service.attach_document_names(current_user.organization_id, [document])
    return document


@asynccontextmanager
async def _unreadable_file_as_error(kind: str, record_id: UUID | str):
    """Answer a stored file that will not decrypt with LB-DOC-002.

    A key that does not unwrap, or a damaged header, raises before the
    response starts; it used to reach the member as an unexplained 500, with
    nothing in the log saying which file it was (DOC2-24).
    """
    try:
        yield
    except FileDecryptionError as exc:
        logger.error("Could not decrypt the file of {} {}: {}", kind, record_id, exc)
        raise CodedHTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=(
                "This file can't be opened: the server could not decrypt it. "
                "Trying again won't help. Tell whoever runs The Logbook"
            ),
            error_code=ErrorCode.DOC_FILE_UNREADABLE,
        ) from exc


@router.get("/{document_id}/download")
async def download_document(
    document_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("documents.view")),
):
    """Download a document's uploaded file or generated HTML.

    ``DocumentResponse`` intentionally excludes ``file_path``, and until this
    endpoint existed there was no way to retrieve an uploaded file's bytes at
    all — a caller could upload and delete a document but never open it
    (DOC-18, P1). Same ACL as ``GET /{document_id}``.
    """
    service = DocumentsService(db)
    document = ensure_found(
        await service.get_document_by_id(document_id, current_user.organization_id),
        "Document",
    )
    if not await service.can_access_document(
        document, current_user.organization_id, current_user
    ):
        raise HTTPException(status_code=404, detail="Document not found")

    resolved_path = None
    generated = document.generated_file_bytes()
    if document.file_path:
        # Confine uploaded files to this org's own storage, not the shared
        # uploads root: a tampered path must not expose another org's files.
        resolved_path = file_storage.resolve(
            document.file_path, current_user.organization_id, StorageArea.DOCUMENTS
        )
        if resolved_path is None:
            logger.warning(
                f"Path traversal attempt blocked for document {document_id}: "
                f"{document.file_path} is outside the organization's storage"
            )
            raise HTTPException(status_code=403, detail="Access denied")
        if not await file_storage.exists(resolved_path):
            raise HTTPException(
                status_code=404, detail="Document file not found on disk"
            )
    elif generated is None:
        raise HTTPException(status_code=404, detail="Document has no downloadable file")

    await log_audit_event(
        db=db,
        event_type="document_downloaded",
        event_category="documents",
        severity="info",
        event_data={"document_id": str(document_id)},
        user_id=str(current_user.id),
        username=current_user.username,
    )

    extension = (
        download_names.stored_extension(resolved_path) if resolved_path else ".html"
    )
    tz = await resolve_scheduling_timezone(db, current_user.organization_id)
    filename = download_names.descriptive_filename(
        download_names.local_day(document.created_at, tz),
        download_names.without_extension(document.name, extension),
        extension=extension,
        fallback=download_names.original_stem(document.file_name) or "document",
    )
    if resolved_path:
        async with _unreadable_file_as_error("document", document_id):
            return await file_storage.file_response(
                resolved_path,
                filename=filename,
                media_type=document.file_type or "application/octet-stream",
            )
    return Response(
        generated,
        media_type="text/html",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename, safe='')}",
            "Content-Security-Policy": "sandbox",
        },
    )


# ============================================
# Files published with minutes
# ============================================


async def _published_minutes(
    db: AsyncSession, document_id: UUID, current_user: User
) -> MeetingMinutes:
    """The minutes a readable published-minutes document was filed from.

    The document's own folder rules decide, exactly as ``GET /{document_id}``
    does, so an executive-session copy in its leadership-only folder stays
    there. The minutes must still name this document as their published copy;
    anything else is not found, so a guessed id reveals nothing.
    """
    service = DocumentsService(db)
    org_id = current_user.organization_id
    document = ensure_found(
        await service.get_document_by_id(document_id, org_id), "Document"
    )
    if not await service.can_access_document(document, org_id, current_user):
        raise HTTPException(status_code=404, detail="Document not found")
    if document.source_type != "meeting_minutes" or not document.source_id:
        raise HTTPException(status_code=404, detail="Document has no attachments")
    # Past the audience rule: the document was found readable above, and a
    # private meeting that publishes to the library opens its copy, and the
    # files the copy lists, to members who cannot open the minutes themselves.
    minutes = await db.scalar(
        select(MeetingMinutes)
        .where(
            MeetingMinutes.id == document.source_id,
            MeetingMinutes.organization_id == str(org_id),
            MeetingMinutes.published_document_id == document.id,
        )
        .execution_options(**{INCLUDE_RESTRICTED: True})
    )
    if minutes is None:
        raise HTTPException(status_code=404, detail="Document has no attachments")
    return minutes


def _published_attachments_query(minutes: MeetingMinutes):
    # published_at is set by the publish that wrote this copy: a file filed
    # since is not one the copy lists (DocumentService.publish_minutes).
    # Past the audience rule, as the minutes are in _published_minutes.
    return (
        select(MinutesAttachment)
        .where(
            MinutesAttachment.minutes_id == minutes.id,
            MinutesAttachment.organization_id == minutes.organization_id,
            MinutesAttachment.published_at.isnot(None),
        )
        .execution_options(**{INCLUDE_RESTRICTED: True})
    )


@router.get(
    "/{document_id}/minutes-attachments",
    response_model=list[PublishedMinutesAttachmentResponse],
)
async def list_published_minutes_attachments(
    document_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("documents.view")),
):
    """The files published with a minutes document. Same ACL as the document."""
    minutes = await _published_minutes(db, document_id, current_user)
    result = await db.execute(
        _published_attachments_query(minutes).order_by(
            MinutesAttachment.uploaded_at, MinutesAttachment.id
        )
    )
    return list(result.scalars().all())


@router.get("/{document_id}/minutes-attachments/{attachment_id}/file")
async def download_published_minutes_attachment(
    document_id: UUID,
    attachment_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("documents.view")),
):
    """Download a file published with a minutes document.

    Who may open it is whoever may read the published copy that lists it, and
    nobody else: a ``minutes.view`` holder without access to the document
    still opens the file from the minutes themselves.
    """
    minutes = await _published_minutes(db, document_id, current_user)
    attachment = ensure_found(
        await db.scalar(
            _published_attachments_query(minutes).where(
                MinutesAttachment.id == attachment_id
            )
        ),
        "Attachment",
    )
    await log_audit_event(
        db=db,
        event_type="minutes_attachment_downloaded",
        event_category="documents",
        severity="info",
        event_data={
            "document_id": str(document_id),
            "minutes_id": minutes.id,
            "attachment_id": attachment.id,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    tz = await resolve_scheduling_timezone(db, current_user.organization_id)
    async with _unreadable_file_as_error("minutes attachment", attachment.id):
        return await MinutesRecordService(db).serve_attachment(
            minutes,
            attachment,
            current_user.organization_id,
            local_day=download_names.local_day(minutes.meeting_date, tz),
        )


@router.patch("/{document_id}", response_model=DocumentResponse)
async def update_document(
    document_id: UUID,
    doc: DocumentUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("documents.manage")),
):
    """Update a document's metadata"""
    service = DocumentsService(db)
    existing = ensure_found(
        await service.get_document_by_id(document_id, current_user.organization_id),
        "Document",
    )
    # documents.manage is an org-wide administrative grant, but a document's
    # containing folder can carry its own narrower ACL (required_permissions,
    # leadership/owner/role visibility) -- the same boundary can_access_document
    # already enforces on GET and download. require_write: a folder's
    # required_permissions can include a read-only entry (e.g. a facility
    # folder's facilities.view_sensitive), and that must not by itself
    # authorize moving a document out of the folder or deleting it below --
    # only a write-tier permission from that same list does.
    if not await service.can_access_document(
        existing, current_user.organization_id, current_user, require_write=True
    ):
        raise HTTPException(status_code=404, detail="Document not found")
    _refuse_module_document(existing)
    update_data = doc.model_dump(exclude_unset=True)
    # An explicit folder_id: null used to move a document to "unfiled", where
    # anyone with documents.view could read it -- a way out of every gated
    # folder (Finance, Member Separations, a personal folder). It now means
    # General Documents, a real folder, and goes through the same destination
    # check as any other move.
    if "folder_id" in update_data and update_data["folder_id"] is None:
        general = await service.general_folder(
            current_user.organization_id, current_user.id
        )
        update_data["folder_id"] = general.id
    # The check above authorizes only the document's *current* folder. A move
    # into a new, non-null folder is a destination the caller may have no
    # write access to at all -- documents.manage authorizes moving documents
    # in general, not writing into a specific ACL-gated folder. Mirrors
    # upload_document's own destination check.
    new_folder_id = update_data.get("folder_id")
    if new_folder_id is not None and str(new_folder_id) != str(
        existing.folder_id or ""
    ):
        destination = await service.get_folder_by_id(
            new_folder_id, current_user.organization_id
        )
        if destination is None:
            raise HTTPException(status_code=404, detail="Folder not found")
        if not await service.can_access_folder(
            destination, current_user.organization_id, current_user, require_write=True
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Not authorized to move a document into this folder",
            )
        if await service.is_in_history_tree(destination, current_user.organization_id):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT, detail=_HISTORY_FOLDER
            )
    # Wrapped so a service-layer ValueError (an out-of-org folder_id, DOC-6)
    # returns 400 rather than 500.
    async with handle_service_errors("Unable to update document"):
        updated = await service.update_document(
            document_id, current_user.organization_id, update_data
        )
    result = ensure_found(updated, "Document")
    await service.attach_document_names(current_user.organization_id, [result])
    await log_audit_event(
        db=db,
        event_type="document_updated",
        event_category="documents",
        severity="info",
        event_data={
            "document_id": str(document_id),
            "fields": list(update_data.keys()),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return result


@router.delete("/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_document(
    document_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("documents.manage")),
):
    """Delete a document"""
    service = DocumentsService(db)
    existing = ensure_found(
        await service.get_document_by_id(document_id, current_user.organization_id),
        "Document",
    )
    # Same folder-ACL boundary as update_document above, require_write for the
    # same reason: documents.manage plus only a folder's read-tier permission
    # must not be able to destroy a document sitting in that folder.
    if not await service.can_access_document(
        existing, current_user.organization_id, current_user, require_write=True
    ):
        raise HTTPException(status_code=404, detail="Document not found")
    _refuse_module_document(existing)
    # Snapshot actor fields before delete_document: its post-commit file
    # cleanup rolls back db on a cleanup-commit error, expiring current_user.
    actor_id = str(current_user.id)
    actor_username = current_user.username
    # A service-layer PermissionError here means the document is referenced
    # by a facility and the caller lacks facilities.delete/.manage -- the
    # facility API's own action-specific delete gate (FAC-26).
    async with handle_service_errors("Unable to delete document"):
        success = await service.delete_document(
            document_id, current_user.organization_id, current_user
        )
    if not success:
        raise HTTPException(status_code=404, detail="Document not found")
    await log_audit_event(
        db=db,
        event_type="document_deleted",
        event_category="documents",
        severity="warning",
        event_data={"document_id": str(document_id)},
        user_id=actor_id,
        username=actor_username,
    )


# ============================================
# Member Folder Endpoints
# ============================================


@router.get("/stats/summary", response_model=DocumentsSummary)
async def get_documents_summary(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("documents.view")),
):
    """Get documents module summary statistics"""
    service = DocumentsService(db)
    return await service.get_summary(current_user.organization_id, current_user)
