"""
Facilities API Endpoints

Endpoints for facility/building management including CRUD operations,
maintenance tracking, building systems, inspections, photos, and documents.

Read-permission tiers: operational data (facilities, rooms, systems,
maintenance, inspections, contacts, shutoffs, compliance, photos) is readable
with ``facilities.view``. As of the 2026-08-26/27 revocations this is no
longer a baseline member grant — regular members and station-scoped ranks
(captain, lieutenant, and below) do not hold it; only administrative/
leadership positions (president, vice president, secretary, treasurer,
quartermaster, safety officer, training officer, facilities manager) and
chiefs (via ``facilities.manage``) can reach this module at all — this list
mirrors ``DEFAULT_POSITIONS`` in ``core/permissions.py`` and is not
necessarily exhaustive against a department's own customized positions.
Facility documents and
other sensitive data (access keys/codes, utility accounts and readings,
capital projects, insurance policies, occupants) require ``facilities.view_sensitive``,
``facilities.edit``, or ``facilities.manage``: door/alarm codes, account
numbers, budgets, and lease terms must not be exposed to every member just
because the module is visible to them. ``facilities.view_sensitive`` exists
so offices that need facility knowledge (vice president, treasurer) can
read this data without facility write access — station-scoped ranks like
captain deliberately do NOT hold it (least privilege; the 2026-08 grant was
revoked). Keep new endpoints on the correct side of this line.
"""

from collections.abc import Mapping
from datetime import date
from typing import Literal, Optional
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    UploadFile,
    status,
)
from loguru import logger
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstrumentedAttribute

from app.api.dependencies import (
    can_view_kiosk_display_codes,
    require_permission,
    user_has_permission,
)
from app.api.v1.endpoints.documents import DOCUMENT_FILE_RULES
from app.core.audit import log_audit_event
from app.core.database import Base, get_db
from app.core.utils import ensure_found, safe_error_detail
from app.models.document import (
    FACILITY_DOCUMENTS_SUB_FOLDER,
    FACILITY_PHOTOS_SUB_FOLDER,
    Document,
)
from app.models.facilities import (
    Facility,
    FacilityAccessKey,
    FacilityCapitalProject,
    FacilityComplianceChecklist,
    FacilityComplianceItem,
    FacilityDocument,
    FacilityEmergencyContact,
    FacilityInspection,
    FacilityInsurancePolicy,
    FacilityMaintenance,
    FacilityMaintenanceType,
    FacilityOccupant,
    FacilityPhoto,
    FacilityRoom,
    FacilityShutoffLocation,
    FacilityStatus,
    FacilitySystem,
    FacilityType,
    FacilityUtilityAccount,
    FacilityUtilityReading,
)
from app.models.user import User
from app.schemas.documents import FoldersListResponse
from app.schemas.facilities import (  # Facility Type; Facility Status; Main Facility; Photos; Documents; Maintenance Types; Maintenance Records; Systems; Inspections; Utility Accounts; Access Keys; Rooms; Emergency Contacts; Shutoff Locations; Capital Projects; Insurance Policies; Occupants; Compliance Checklists
    CapitalProjectStatusEnum,
    CapitalProjectTypeEnum,
    ComplianceTypeEnum,
    EmergencyContactTypeEnum,
    FacilityAccessKeyCreate,
    FacilityAccessKeyResponse,
    FacilityAccessKeyUpdate,
    FacilityCapitalProjectCreate,
    FacilityCapitalProjectResponse,
    FacilityCapitalProjectUpdate,
    FacilityComplianceChecklistCreate,
    FacilityComplianceChecklistResponse,
    FacilityComplianceChecklistUpdate,
    FacilityComplianceItemCreate,
    FacilityComplianceItemResponse,
    FacilityComplianceItemUpdate,
    FacilityCreate,
    FacilityDashboardCounts,
    FacilityDashboardSummary,
    FacilityDocumentCreate,
    FacilityDocumentResponse,
    FacilityDocumentUpdate,
    FacilityEmergencyContactCreate,
    FacilityEmergencyContactResponse,
    FacilityEmergencyContactUpdate,
    FacilityInspectionCreate,
    FacilityInspectionPageResponse,
    FacilityInspectionResponse,
    FacilityInspectionUpdate,
    FacilityInsurancePolicyCreate,
    FacilityInsurancePolicyResponse,
    FacilityInsurancePolicyUpdate,
    FacilityListItem,
    FacilityMaintenanceCreate,
    FacilityMaintenancePageResponse,
    FacilityMaintenanceResponse,
    FacilityMaintenanceTypeCreate,
    FacilityMaintenanceTypeResponse,
    FacilityMaintenanceTypeUpdate,
    FacilityMaintenanceUpdate,
    FacilityOccupantCreate,
    FacilityOccupantResponse,
    FacilityOccupantUpdate,
    FacilityPageResponse,
    FacilityPhotoCreate,
    FacilityPhotoResponse,
    FacilityPhotoUpdate,
    FacilityResponse,
    FacilityRoomCreate,
    FacilityRoomResponse,
    FacilityRoomUpdate,
    FacilityShutoffLocationCreate,
    FacilityShutoffLocationResponse,
    FacilityShutoffLocationUpdate,
    FacilityStatusCreate,
    FacilityStatusListItem,
    FacilityStatusResponse,
    FacilityStatusUpdate,
    FacilitySystemCreate,
    FacilitySystemResponse,
    FacilitySystemUpdate,
    FacilityTypeCreate,
    FacilityTypeListItem,
    FacilityTypeResponse,
    FacilityTypeUpdate,
    FacilityUpdate,
    FacilityUtilityAccountCreate,
    FacilityUtilityAccountResponse,
    FacilityUtilityAccountUpdate,
    FacilityUtilityReadingCreate,
    FacilityUtilityReadingResponse,
    FacilityUtilityReadingUpdate,
    InspectionTypeEnum,
    InsurancePolicyTypeEnum,
    KeyTypeEnum,
    RoomTypeEnum,
    ShutoffTypeEnum,
    UtilityTypeEnum,
)
from app.services import module_documents
from app.services.documents_service import DocumentsService
from app.services.facilities_service import FacilitiesService
from app.services.location_service import LocationInUseError
from app.services.module_documents import IMAGE_FILE_RULES
from app.utils.db_retry import (
    DEADLOCK_ATTEMPTS,
    is_deadlock_error,
    reload_user_after_deadlock,
)

router = APIRouter()

_SENSITIVE_READ_PERMISSIONS = (
    "facilities.view_sensitive",
    "facilities.edit",
    "facilities.manage",
)


async def _parent_of(
    db: AsyncSession,
    column: InstrumentedAttribute[str],
    record_id: str,
    current_user: User,
) -> dict[str, str | None]:
    """What a record about to be deleted belongs to, for its audit entry.

    ``column`` is the record's parent id; the delete returns only whether it
    happened, and afterwards the row is gone.
    """
    model = column.class_
    parent = await db.scalar(
        select(column).where(
            model.id == record_id,
            model.organization_id == str(current_user.organization_id),
        )
    )
    return {column.key: str(parent) if parent else None}


# A checklist item's order is sent under another name than its column.
_COLUMN_OF_FIELD = {"sort_order": "item_number"}


async def _stored_values(
    db: AsyncSession,
    model: type[Base],
    record_id: str,
    update: BaseModel,
    current_user: User,
) -> dict[str, object]:
    """The stored value of each field ``update`` sets, read before and after it.

    Read as columns, not as the record: the edit works on that object, so its
    values from before are gone by the time there is an outcome to record.
    """
    mapper = model.__mapper__
    names = [
        name if name in mapper.column_attrs else _COLUMN_OF_FIELD[name]
        for name in update.model_fields_set
    ]
    if not names:
        return {}
    row = (
        await db.execute(
            select(*(getattr(model, name) for name in names)).where(
                mapper.c.id == record_id,
                mapper.c.organization_id == str(current_user.organization_id),
            )
        )
    ).one_or_none()
    return dict(zip(names, row)) if row is not None else {}


def _fields_changed(before: dict[str, object], after: dict[str, object]) -> list[str]:
    """Names only. The forms resend every field they own, so the fields in the
    request are not the ones that changed."""
    return sorted(name for name, value in after.items() if before.get(name) != value)


async def _audit_write(
    db: AsyncSession,
    current_user: User,
    event_type: str,
    record_id: str,
    record: object = None,
    *,
    severity: str = "info",
    **event_data: object,
) -> None:
    """Record one facility write (owner decision 2026-12-16, FAC2-49).

    Ids and field names only, never values: a utility account number, a policy
    number or an occupant's contact details would otherwise be readable by
    everyone who reads the audit log, which is not who holds
    ``facilities.view_sensitive``.
    """
    data: dict[str, object] = {"record_id": str(record_id)}
    for parent in ("facility_id", "utility_account_id", "checklist_id"):
        value = getattr(record, parent, None)
        if value:
            data[parent] = str(value)
    data.update(event_data)
    await log_audit_event(
        db=db,
        event_type=event_type,
        event_category="facilities",
        severity=severity,
        event_data=data,
        user_id=str(current_user.id),
        username=current_user.username,
    )


async def _is_own_general_upload(
    documents: DocumentsService, document, current_user: User, organization_id
) -> bool:
    """Whether *document* is the caller's own upload sitting in General.

    The facility Files tab uploads through the Documents module with no folder
    and then files the reference here, which moves the document behind the
    facility's rights. An upload with no folder now lands in General
    Documents rather than staying unfiled, so that upload has to be
    recognised here too or every facility file would stay readable org-wide.
    Limited to the caller's own upload: moving it is a write the caller could
    already make through PATCH /documents, and a shared library document
    someone else filed is never pulled behind facility rights by being
    referenced.
    """
    if document.folder_id is None or str(document.uploaded_by) != str(current_user.id):
        return False
    general = await documents.general_root(organization_id)
    return general is not None and str(document.folder_id) == str(general.id)


async def _validate_shared_document_reference(
    db: AsyncSession,
    file_path: str,
    current_user: User,
    facility_id: str,
    sub_folder: str,
    *,
    allowed_types: Optional[Mapping[str, str]] = None,
) -> Document:
    """Reject forged/cross-organization references, and file the document.

    Returns the locked document. FAC2-37: the caller takes the record's file
    name and type from it rather than from the request body, and
    ``allowed_types`` refuses a document of another kind -- checked before the
    document is moved into the facility's folder.

    ``sub_folder`` names the facility sub-folder the file is filed into
    (FAC-13): a photo's file goes to Photos, open to any facilities access like
    the photo record itself; a facility document's file goes to the restricted
    Facility Documents folder, gated like the document record. Nothing is filed
    directly in the facility's own folder any more — it admits any facilities
    access, so a sensitive record's file there would be readable more widely
    than the record.

    Validating the reference is only half the job. The upload that produces it
    files it in General Documents, which is organization level —
    ``DocumentsService.get_documents`` returns it to anyone holding
    ``documents.view``. So a facility record gated on
    ``facilities.view_sensitive`` pointed at a file the whole department could
    list and download through the Documents module, which is the contract this
    endpoint family exists to enforce, defeated one layer down.

    Filing the document into the facility's own folder is what closes it: that
    tree carries ``required_permissions`` naming the same three grants, so the
    bytes are gated exactly as the record is. Done here, at the point the
    document becomes facility data, rather than at the upload — the uploader
    does not yet know which facility it belongs to, and an unclassified upload
    that is never referenced stays an ordinary personal upload.

    Only an unfiled document is moved. A caller that deliberately filed it
    somewhere else keeps that placement; re-parenting another module's document
    because a facility happens to reference it would be the more surprising
    behaviour, and the reference is still validated either way.

    FAC-31 (Codex, on top of FAC-29): this function does not itself file the
    reference -- it only validates and, for a folderless document, assigns a
    folder. The caller (``create_facility_document``/``create_facility_photo``)
    inserts the actual ``FacilityDocument``/``FacilityPhoto`` row *after* this
    returns. FAC-29's lock only protects a step that ends before the row it
    protects even exists: committing here (as this used to) releases the
    document's ``FOR UPDATE`` lock immediately, and a concurrent
    ``delete_document`` can then land in the gap before the caller's insert,
    see no reference yet (because it truly does not exist yet), delete the
    document, and let the caller file a reference to nothing the moment both
    finish. Not committing keeps the lock held across the whole sequence: it
    is released only when the caller's own create commits (or the request
    fails and the session rolls back), by which point the reference row has
    either been inserted in the same transaction or never will be.

    FAC-35 (Codex, on top of FAC-34): lock order. This function, and
    ``delete_folder``'s deletion cascade in ``documents_service.py``, both
    touch the same three resources -- a ``Document`` row, its destination
    ``DocumentFolder``, and the ``FacilityDocument``/``FacilityPhoto``
    reference table -- and FAC-29/31/32/34 each closed one *pairwise*
    ordering conflict between two of those three without checking it against
    the third. This function now resolves and locks the destination
    ``DocumentFolder`` (via ``ensure_facility_folder``) *before* it ever
    locks the ``Document`` row, matching the canonical order documented at
    the top of ``documents_service.py`` (DocumentFolder, then Document, then
    the reference table) -- the same order ``delete_folder`` already used
    after FAC-34. Resolving the folder unconditionally, rather than only
    when a preliminary read says the document is folderless, is deliberate:
    a document's ``folder_id`` is client-writable through the generic
    ``PATCH /documents/{id}`` endpoint (including back to ``NULL``), so an
    unlocked peek taken before the document is locked could go stale in the
    gap and this function would decide "no folder needed" from a value that
    changed under it -- reopening the exact defect ``FACILITY_SENSITIVE_PERMISSIONS``
    exists to close (a facility reference left pointing at an org-level,
    unfiled document). Locking the destination folder unconditionally
    removes that window entirely: the later "assign or not" decision is
    still made from the ``Document`` row's own locked, authoritative read,
    exactly as before.
    """
    if not file_path.startswith("document:"):
        raise HTTPException(
            status_code=400, detail="Files must use shared document storage"
        )
    try:
        document_id = UUID(file_path.removeprefix("document:"))
    except ValueError as exc:
        raise HTTPException(
            status_code=400, detail="Invalid shared document reference"
        ) from exc
    organization_id = UUID(str(current_user.organization_id))
    documents = DocumentsService(db)

    # FAC-35: DocumentFolder locked first -- see this function's own
    # docstring and the canonical-order note atop documents_service.py.
    # get_facility is itself a plain (non-locking) read, but that's fine: the
    # only decision that hangs on the facility resolving is "does this
    # request get to reference it at all", which service.create_document/
    # create_photo re-validates (assert_in_org) before the reference row is
    # ever inserted -- this lookup is not the security boundary, ensure_facility_folder's
    # own locking is (Pitfall #27 shape, documented on that method).
    facility = await FacilitiesService(db).get_facility(
        facility_id, str(organization_id), include_relations=False
    )
    if facility is None:
        raise HTTPException(status_code=404, detail="Facility not found")
    facility_folder = await documents.ensure_facility_folder(
        organization_id, str(facility.id), facility.display_name
    )
    # Still folders before the document (FAC-35): the facility folder is held
    # locked, then its sub-folder.
    folder = await documents.ensure_facility_sub_folder(
        organization_id, facility_folder, sub_folder
    )

    # FAC-29 (Codex): for_update=True locks the same row DocumentsService
    # .delete_document locks before it deletes -- filing a reference here and
    # deleting the document there are a read-then-write racing on this one
    # row from two directions. Without the lock, this read can resolve
    # against a document a concurrent delete has already committed away (its
    # own snapshot predating that commit), filing a reference to nothing the
    # moment both transactions finish.
    document = await documents.get_document_by_id(
        document_id, organization_id, for_update=True
    )
    if document is None:
        # Deliberately indistinguishable from a missing same-org document.
        raise HTTPException(status_code=404, detail="Document not found")
    # The same folder ACL a direct read applies: without it, a member who
    # cannot open a restricted folder could still link its document to a
    # facility and read the name and type back from the facility record.
    if not await documents.can_access_document(document, organization_id, current_user):
        raise HTTPException(status_code=404, detail="Document not found")

    if allowed_types is not None and document.file_type not in allowed_types:
        raise HTTPException(
            status_code=400,
            detail="A photo must be a JPEG, PNG, GIF or WebP image",
        )

    if document.folder_id is None or await _is_own_general_upload(
        documents, document, current_user, organization_id
    ):
        document.folder_id = folder.id
        # FAC-31: flush, never commit -- a commit here would release the
        # document's FOR UPDATE lock before the caller has actually filed
        # the reference, reopening the exact race FAC-29 closed. The
        # caller's own create_document/create_photo commits once, after
        # both this folder assignment and the reference insert are pending
        # in the same transaction.
        await db.flush()
    return document


def _file_identity(document: Document, sent_name: str) -> dict:
    """The file name and type a facility record stores, read from the
    referenced document (FAC2-37). The request's name is kept only for a
    document that has none, cut to the record's column."""
    return {
        "file_name": (document.file_name or sent_name)[:200],
        "mime_type": document.file_type,
    }


async def _store_facility_file(
    db: AsyncSession,
    current_user: User,
    facility_id: str,
    upload: UploadFile,
    *,
    sub_folder: str,
    rules,
    upload_kind: str,
) -> Document:
    """Store *upload* as a document in one of the facility's sub-folders.

    The one-step counterpart of ``POST /documents/upload`` followed by a
    link: a facilities manager holding ``facilities.edit`` but not
    ``documents.manage`` was refused at the first of those two steps, so the
    facility Files section was unusable to the very people it is for. The
    caller is authorized by the facilities permission on its route; the bytes
    land straight in the sub-folder whose rights match the record (FAC-13),
    never in General Documents.

    Folders are resolved and locked before the document exists, the canonical
    order atop documents_service.py (FAC-35). Flushes, does not commit: the
    caller inserts the facility record in the same transaction, and removes
    the file with ``module_documents.discard_file`` if that fails before the
    commit.
    """
    organization_id = UUID(str(current_user.organization_id))
    facility = await FacilitiesService(db).get_facility(
        facility_id, str(organization_id), include_relations=False
    )
    if facility is None:
        raise HTTPException(status_code=404, detail="Facility not found")
    # Before the folders are locked: a HEIC conversion can take 25 seconds.
    prepared = await module_documents.prepare_document_upload(
        db, upload, rules=rules, upload_kind=upload_kind, user=current_user
    )
    documents = DocumentsService(db)
    facility_folder = await documents.ensure_facility_folder(
        organization_id, str(facility.id), facility.display_name
    )
    folder = await documents.ensure_facility_sub_folder(
        organization_id, facility_folder, sub_folder
    )
    # The stored name: a converted HEIC is listed as the .jpg it now is.
    name = (prepared.original_name or "").strip() or "Facility file"
    return await module_documents.store_as_document(
        db,
        prepared,
        user=current_user,
        folder=folder,
        name=name[:255],
        source_type=upload_kind,
        source_id=str(facility.id),
    )


def _facility_response_for(facility, current_user: User) -> FacilityResponse:
    """Serialize a facility, blanking lease/tax fields for baseline viewers.

    ``lease_expiration`` and ``property_tax_id`` are lease/ownership terms —
    the same class of data as the endpoint families gated on
    ``facilities.view_sensitive``/``edit``/``manage`` — but they live on the
    main facility record, which must stay readable with plain
    ``facilities.view``. Redact the two fields rather than gating the whole
    endpoint. Building the full response and then clearing fields (instead of
    a reduced parallel schema) mirrors the users-roster redaction: a column
    added to the schema later is visible by default and has to be considered
    here, whereas an allow-list would silently drop it.

    Every handler returning ``FacilityResponse`` goes through this helper —
    even those currently reachable only with edit/manage — so a future
    relaxation of a route's permission gate cannot silently reopen the leak.
    """
    payload: FacilityResponse = FacilityResponse.model_validate(facility)
    if not any(
        user_has_permission(current_user, permission)
        for permission in _SENSITIVE_READ_PERMISSIONS
    ):
        payload.lease_expiration = None
        payload.property_tax_id = None
    return payload


# ============================================================================
# Facility Type Endpoints
# ============================================================================


@router.get(
    "/types", response_model=list[FacilityTypeListItem], tags=["Facility Types"]
)
async def list_facility_types(
    is_active: bool | None = Query(None, description="Filter by active status"),
    include_system: bool = Query(True, description="Include system-defined types"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    List all facility types

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    types = await service.list_facility_types(
        organization_id=current_user.organization_id,
        is_active=is_active,
        include_system=include_system,
    )
    return types


@router.post(
    "/types",
    response_model=FacilityTypeResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Types"],
)
async def create_facility_type(
    type_data: FacilityTypeCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("facilities.manage")),
):
    """
    Create a new facility type

    **Authentication required**
    **Permissions required:** facilities.manage
    """
    service = FacilitiesService(db)

    try:
        facility_type = await service.create_facility_type(
            type_data=type_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    await log_audit_event(
        db=db,
        event_type="facilities.type_created",
        event_category="administration",
        severity="info",
        event_data={"type_name": type_data.name},
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return facility_type


@router.patch(
    "/types/{type_id}", response_model=FacilityTypeResponse, tags=["Facility Types"]
)
async def update_facility_type(
    type_id: str,
    type_data: FacilityTypeUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("facilities.manage")),
):
    """
    Update a facility type

    **Authentication required**
    **Permissions required:** facilities.manage
    """
    service = FacilitiesService(db)
    before = await _stored_values(db, FacilityType, type_id, type_data, current_user)

    try:
        facility_type = await service.update_facility_type(
            type_id=type_id,
            type_data=type_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not facility_type:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Facility type not found"
        )

    changed = _fields_changed(
        before, await _stored_values(db, FacilityType, type_id, type_data, current_user)
    )
    await log_audit_event(
        db=db,
        event_type="facilities.type_updated",
        event_category="administration",
        severity="info",
        event_data={
            "type_id": type_id,
            "fields_changed": changed,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return facility_type


@router.delete(
    "/types/{type_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["Facility Types"]
)
async def delete_facility_type(
    type_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.delete", "facilities.manage")
    ),
):
    """
    Delete a facility type

    **Authentication required**
    **Permissions required:** facilities.delete or facilities.manage

    **Note:** Cannot delete types that are in use by facilities.
    """
    service = FacilitiesService(db)

    try:
        deleted = await service.delete_facility_type(
            type_id=type_id,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Facility type not found"
        )

    await _audit_write(
        db, current_user, "facilities.type_deleted", type_id, severity="warning"
    )
    await db.commit()


# ============================================================================
# Facility Status Endpoints
# ============================================================================


@router.get(
    "/statuses", response_model=list[FacilityStatusListItem], tags=["Facility Statuses"]
)
async def list_facility_statuses(
    is_active: bool | None = Query(None, description="Filter by active status"),
    include_system: bool = Query(True, description="Include system-defined statuses"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    List all facility statuses

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    statuses = await service.list_facility_statuses(
        organization_id=current_user.organization_id,
        is_active=is_active,
        include_system=include_system,
    )
    return statuses


@router.post(
    "/statuses",
    response_model=FacilityStatusResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Statuses"],
)
async def create_facility_status(
    status_data: FacilityStatusCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("facilities.manage")),
):
    """
    Create a new facility status

    **Authentication required**
    **Permissions required:** facilities.manage
    """
    service = FacilitiesService(db)

    try:
        facility_status = await service.create_facility_status(
            status_data=status_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    await _audit_write(
        db,
        current_user,
        "facilities.status_created",
        facility_status.id,
        facility_status,
    )
    return facility_status


@router.patch(
    "/statuses/{status_id}",
    response_model=FacilityStatusResponse,
    tags=["Facility Statuses"],
)
async def update_facility_status(
    status_id: str,
    status_data: FacilityStatusUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("facilities.manage")),
):
    """
    Update a facility status

    **Authentication required**
    **Permissions required:** facilities.manage
    """
    service = FacilitiesService(db)
    before = await _stored_values(
        db, FacilityStatus, status_id, status_data, current_user
    )

    try:
        facility_status = await service.update_facility_status(
            status_id=status_id,
            status_data=status_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not facility_status:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Facility status not found"
        )

    changed = _fields_changed(
        before,
        await _stored_values(db, FacilityStatus, status_id, status_data, current_user),
    )
    await _audit_write(
        db,
        current_user,
        "facilities.status_updated",
        facility_status.id,
        facility_status,
        fields_changed=changed,
    )
    return facility_status


@router.delete(
    "/statuses/{status_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Facility Statuses"],
)
async def delete_facility_status(
    status_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.delete", "facilities.manage")
    ),
):
    """
    Delete a facility status

    **Authentication required**
    **Permissions required:** facilities.delete or facilities.manage

    **Note:** Cannot delete statuses that are in use by facilities.
    """
    service = FacilitiesService(db)

    try:
        deleted = await service.delete_facility_status(
            status_id=status_id,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Facility status not found"
        )

    await _audit_write(
        db, current_user, "facilities.status_deleted", status_id, severity="warning"
    )
    await db.commit()


# ============================================================================
# Main Facility Endpoints
# ============================================================================


@router.get("", response_model=list[FacilityListItem], tags=["Facilities"])
async def list_facilities(
    facility_type_id: str | None = Query(None, description="Filter by facility type"),
    status_id: str | None = Query(None, description="Filter by status"),
    is_archived: bool | None = Query(False, description="Include archived facilities"),
    search: str | None = Query(
        None,
        min_length=1,
        max_length=200,
        description="Search by name, number, or city",
    ),
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(100, ge=1, le=500, description="Maximum records to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    List facilities with filtering and pagination

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    facilities, _total = await service.list_facilities(
        organization_id=current_user.organization_id,
        facility_type_id=facility_type_id,
        status_id=status_id,
        is_archived=is_archived,
        search=search,
        skip=skip,
        limit=limit,
    )
    return facilities


@router.get(
    "/dashboard-counts",
    response_model=FacilityDashboardCounts,
    tags=["Facilities"],
)
async def get_facility_dashboard_counts(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """Return unpaginated counts for the Facilities dashboard summary cards."""
    return await FacilitiesService(db).get_dashboard_counts(
        current_user.organization_id
    )


@router.get(
    "/dashboard",
    response_model=FacilityDashboardSummary,
    tags=["Facilities"],
)
async def get_facility_dashboard(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """Return organization-wide counts and correctly ordered preview rows."""
    return await FacilitiesService(db).get_dashboard_summary(
        current_user.organization_id
    )


@router.get(
    "/page",
    response_model=FacilityPageResponse,
    tags=["Facilities"],
)
async def get_facilities_page(
    facility_type_id: str | None = Query(None, description="Filter by facility type"),
    status_id: str | None = Query(None, description="Filter by status"),
    is_archived: bool | None = Query(False, description="Include archived facilities"),
    search: str | None = Query(
        None,
        min_length=1,
        max_length=200,
        description="Search by name, number, or city",
    ),
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(24, ge=1, le=100, description="Maximum records to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """Return a facility page with the total number of matching records."""
    items, total = await FacilitiesService(db).list_facilities(
        organization_id=current_user.organization_id,
        facility_type_id=facility_type_id,
        status_id=status_id,
        is_archived=is_archived,
        search=search,
        skip=skip,
        limit=limit,
    )
    return {"items": items, "total": total, "skip": skip, "limit": limit}


@router.post(
    "",
    response_model=FacilityResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facilities"],
)
async def create_facility(
    facility_data: FacilityCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.create", "facilities.manage")
    ),
):
    """
    Create a new facility

    **Authentication required**
    **Permissions required:** facilities.create or facilities.manage
    """
    service = FacilitiesService(db)

    try:
        created = await service.create_facility(
            facility_data=facility_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    # Reload with relations
    facility = ensure_found(
        await service.get_facility(
            facility_id=created.id,
            organization_id=current_user.organization_id,
        ),
        "Facility",
    )

    await _audit_write(db, current_user, "facilities.created", facility.id, facility)
    return _facility_response_for(facility, current_user)


@router.post(
    "/{facility_id}/archive", response_model=FacilityResponse, tags=["Facilities"]
)
async def archive_facility(
    facility_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.delete", "facilities.manage")
    ),
):
    """
    Archive a facility

    **Authentication required**
    **Permissions required:** facilities.delete or facilities.manage
    """
    service = FacilitiesService(db)

    try:
        facility = await service.archive_facility(
            facility_id=facility_id,
            organization_id=current_user.organization_id,
            archived_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not facility:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Facility not found"
        )

    await _audit_write(
        db,
        current_user,
        "facilities.archived",
        facility.id,
        facility,
        severity="warning",
    )
    return _facility_response_for(facility, current_user)


@router.post(
    "/{facility_id}/restore", response_model=FacilityResponse, tags=["Facilities"]
)
async def restore_facility(
    facility_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("facilities.manage")),
):
    """
    Restore an archived facility

    **Authentication required**
    **Permissions required:** facilities.manage
    """
    service = FacilitiesService(db)

    try:
        facility = await service.restore_facility(
            facility_id=facility_id,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not facility:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Facility not found"
        )

    await _audit_write(
        db,
        current_user,
        "facilities.restored",
        facility.id,
        facility,
        severity="warning",
    )
    return _facility_response_for(facility, current_user)


# ============================================================================
# Photo Endpoints
# ============================================================================


@router.get(
    "/photos", response_model=list[FacilityPhotoResponse], tags=["Facility Photos"]
)
async def list_facility_photos(
    facility_id: str | None = Query(None, description="Filter by facility"),
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(100, ge=1, le=500, description="Maximum records to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    List facility photos

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    photos = await service.list_photos(
        organization_id=current_user.organization_id,
        facility_id=facility_id,
        skip=skip,
        limit=limit,
    )
    return photos


# _PRIMARY_DEADLOCK_NOTE: making a photo primary locks the facility row, then
# reads the facility's primaries with a locking read. Through the non-unique
# idx_facility_photos_facility that read also locks the index gap past the
# facility's entries, which the next facility in id order shares (facilities
# with no photos all share one), so primaries chosen for two facilities at
# once can each hold a gap the other must insert into, and InnoDB rolls one
# back (1213). The facility row lock alone cannot replace the locking read:
# a plain SELECT answers from the request's snapshot, which predates the
# lock (pitfall #27). So the endpoints that can make a photo primary run
# their transaction again on a deadlock, up to DEADLOCK_ATTEMPTS times. The
# one-step upload never makes a photo primary and has no such retry.


@router.post(
    "/photos",
    response_model=FacilityPhotoResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Photos"],
)
async def create_facility_photo(
    photo_data: FacilityPhotoCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.create", "facilities.edit", "facilities.manage")
    ),
):
    """
    Add a photo to a facility

    **Authentication required**
    **Permissions required:** facilities.create, facilities.edit, or facilities.manage

    **Note:** This endpoint expects the file to already be uploaded to storage.
    Use the file upload endpoint first, then call this with the file path.
    """
    service = FacilitiesService(db)
    user_id = str(current_user.id)
    org_id = str(current_user.organization_id)
    # A primary can deadlock with one chosen for another facility and be
    # rolled back; see _PRIMARY_DEADLOCK_NOTE. The attempt files nothing
    # outside its transaction, so running it again leaves one photo.
    for attempt in range(1, DEADLOCK_ATTEMPTS + 1):
        try:
            document = await _validate_shared_document_reference(
                db,
                photo_data.file_path,
                current_user,
                str(photo_data.facility_id),
                FACILITY_PHOTOS_SUB_FOLDER,
                allowed_types=IMAGE_FILE_RULES.allowed_types,
            )
            photo = await service.create_photo(
                photo_data=photo_data.model_copy(
                    update=_file_identity(document, photo_data.file_name)
                ),
                organization_id=org_id,
                uploaded_by=user_id,
            )
            break
        except ValueError as e:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
            )
        except OperationalError as exc:
            if attempt == DEADLOCK_ATTEMPTS or not is_deadlock_error(exc):
                raise
            logger.warning(
                "Deadlock linking a photo for facility {} (attempt {}); retrying",
                photo_data.facility_id,
                attempt,
            )
            await reload_user_after_deadlock(db, user_id, org_id)
    else:
        raise AssertionError("unreachable")  # pragma: no cover
    await _audit_write(db, current_user, "facilities.photo_created", photo.id, photo)
    return photo


@router.post(
    "/{facility_id}/photos/upload",
    response_model=FacilityPhotoResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Photos"],
)
async def upload_facility_photo(
    facility_id: str,
    file: UploadFile = File(...),
    caption: Optional[str] = Form(None, max_length=500),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.create", "facilities.edit", "facilities.manage")
    ),
):
    """
    Upload a photo of a facility in one step

    **Authentication required**
    **Permissions required:** facilities.create, facilities.edit, or facilities.manage

    The image is malware-scanned and filed in the facility's Photos folder.
    Needs no Documents permission, unlike uploading through
    ``POST /documents/upload`` and then ``POST /facilities/photos``.
    """
    document = await _store_facility_file(
        db,
        current_user,
        facility_id,
        file,
        sub_folder=FACILITY_PHOTOS_SUB_FOLDER,
        rules=IMAGE_FILE_RULES,
        upload_kind="facility_photo",
    )
    try:
        photo = await FacilitiesService(db).create_photo(
            photo_data=FacilityPhotoCreate(
                facility_id=facility_id,
                file_path=f"document:{document.id}",
                file_name=(document.file_name or "photo")[:200],
                mime_type=document.file_type,
                caption=(caption or "").strip() or None,
            ),
            organization_id=current_user.organization_id,
            uploaded_by=current_user.id,
            commit=False,
        )
        await db.commit()
    except Exception as e:
        await db.rollback()
        await module_documents.discard_file(document)
        if isinstance(e, ValueError):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
            )
        raise
    # Past the commit: the document and the photo link the file, so a
    # failure from here on must not remove it.
    await db.refresh(photo)

    await log_audit_event(
        db=db,
        event_type="facility_photo_uploaded",
        event_category="facilities",
        severity="info",
        event_data={
            "facility_id": facility_id,
            "document_id": str(document.id),
            "file_type": document.file_type,
            "file_size": document.file_size,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return photo


@router.patch(
    "/photos/{photo_id}", response_model=FacilityPhotoResponse, tags=["Facility Photos"]
)
async def update_facility_photo(
    photo_id: str,
    photo_data: FacilityPhotoUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.edit", "facilities.manage")
    ),
):
    """
    Update a facility photo

    **Authentication required**
    **Permissions required:** facilities.edit or facilities.manage
    """
    service = FacilitiesService(db)
    before = await _stored_values(db, FacilityPhoto, photo_id, photo_data, current_user)
    user_id = str(current_user.id)
    org_id = str(current_user.organization_id)
    # Making a photo primary can deadlock the same way as linking one as
    # primary; see _PRIMARY_DEADLOCK_NOTE.
    for attempt in range(1, DEADLOCK_ATTEMPTS + 1):
        try:
            photo = await service.update_photo(
                photo_id=photo_id,
                photo_data=photo_data,
                organization_id=org_id,
            )
            break
        except ValueError as e:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
            )
        except Exception as e:
            if attempt < DEADLOCK_ATTEMPTS and is_deadlock_error(e):
                logger.warning(
                    "Deadlock updating facility photo {} (attempt {}); retrying",
                    photo_id,
                    attempt,
                )
                await reload_user_after_deadlock(db, user_id, org_id)
                continue
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=safe_error_detail(e),
            )

    if not photo:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found"
        )

    changed = _fields_changed(
        before,
        await _stored_values(db, FacilityPhoto, photo_id, photo_data, current_user),
    )
    await _audit_write(
        db,
        current_user,
        "facilities.photo_updated",
        photo.id,
        photo,
        fields_changed=changed,
    )
    return photo


@router.delete(
    "/photos/{photo_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Facility Photos"],
)
async def delete_facility_photo(
    photo_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.delete", "facilities.manage")
    ),
):
    """
    Delete a facility photo

    **Authentication required**
    **Permissions required:** facilities.delete or facilities.manage
    """
    service = FacilitiesService(db)
    parent = await _parent_of(db, FacilityPhoto.facility_id, photo_id, current_user)

    deleted = await service.delete_photo(
        photo_id=photo_id,
        organization_id=current_user.organization_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found"
        )

    await _audit_write(
        db,
        current_user,
        "facilities.photo_deleted",
        photo_id,
        **parent,
        severity="warning",
    )
    await db.commit()


# ============================================================================
# Document Endpoints
# ============================================================================


@router.get(
    "/documents",
    response_model=list[FacilityDocumentResponse],
    tags=["Facility Documents"],
)
async def list_facility_documents(
    facility_id: str | None = Query(None, description="Filter by facility"),
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(100, ge=1, le=500, description="Maximum records to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission(*_SENSITIVE_READ_PERMISSIONS)),
):
    """
    List facility documents

    **Authentication required**
    **Permissions required:** facilities.view_sensitive, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)
    documents = await service.list_documents(
        organization_id=current_user.organization_id,
        facility_id=facility_id,
        skip=skip,
        limit=limit,
    )
    return documents


@router.post(
    "/documents",
    response_model=FacilityDocumentResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Documents"],
)
async def create_facility_document(
    document_data: FacilityDocumentCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.create", "facilities.edit", "facilities.manage")
    ),
):
    """
    Add a document to a facility

    **Authentication required**
    **Permissions required:** facilities.create, facilities.edit, or facilities.manage

    **Note:** This endpoint expects the file to already be uploaded to storage.
    Use the file upload endpoint first, then call this with the file path.
    """
    service = FacilitiesService(db)

    try:
        shared = await _validate_shared_document_reference(
            db,
            document_data.file_path,
            current_user,
            str(document_data.facility_id),
            FACILITY_DOCUMENTS_SUB_FOLDER,
        )
        document = await service.create_document(
            document_data=document_data.model_copy(
                update=_file_identity(shared, document_data.file_name)
            ),
            organization_id=current_user.organization_id,
            uploaded_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    await _audit_write(
        db, current_user, "facilities.document_created", document.id, document
    )
    return document


@router.post(
    "/{facility_id}/documents/upload",
    response_model=FacilityDocumentResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Documents"],
)
async def upload_facility_document(
    facility_id: str,
    file: UploadFile = File(...),
    document_type: Optional[str] = Form(None, max_length=100),
    description: Optional[str] = Form(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.create", "facilities.edit", "facilities.manage")
    ),
):
    """
    Upload a facility document in one step

    **Authentication required**
    **Permissions required:** facilities.create, facilities.edit, or facilities.manage

    The file is malware-scanned and filed in the facility's restricted
    Facility Documents folder. Needs no Documents permission, unlike
    uploading through ``POST /documents/upload`` and then
    ``POST /facilities/documents``.
    """
    document = await _store_facility_file(
        db,
        current_user,
        facility_id,
        file,
        sub_folder=FACILITY_DOCUMENTS_SUB_FOLDER,
        rules=DOCUMENT_FILE_RULES,
        upload_kind="facility_document",
    )
    try:
        record = await FacilitiesService(db).create_document(
            document_data=FacilityDocumentCreate(
                facility_id=facility_id,
                file_path=f"document:{document.id}",
                file_name=(document.file_name or "document")[:200],
                mime_type=document.file_type,
                document_type=(document_type or "").strip() or "facility_record",
                description=(description or "").strip() or None,
            ),
            organization_id=current_user.organization_id,
            uploaded_by=current_user.id,
            commit=False,
        )
        await db.commit()
    except Exception as e:
        await db.rollback()
        await module_documents.discard_file(document)
        if isinstance(e, ValueError):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
            )
        raise
    # Past the commit: the document and the record link the file, so a
    # failure from here on must not remove it.
    await db.refresh(record)

    await log_audit_event(
        db=db,
        event_type="facility_document_uploaded",
        event_category="facilities",
        severity="info",
        event_data={
            "facility_id": facility_id,
            "document_id": str(document.id),
            "document_type": record.document_type,
            "file_type": document.file_type,
            "file_size": document.file_size,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return record


@router.patch(
    "/documents/{document_id}",
    response_model=FacilityDocumentResponse,
    tags=["Facility Documents"],
)
async def update_facility_document(
    document_id: str,
    document_data: FacilityDocumentUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.edit", "facilities.manage")
    ),
):
    """
    Update a facility document

    **Authentication required**
    **Permissions required:** facilities.edit or facilities.manage
    """
    service = FacilitiesService(db)
    before = await _stored_values(
        db, FacilityDocument, document_id, document_data, current_user
    )

    try:
        document = await service.update_document(
            document_id=document_id,
            document_data=document_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )

    if not document:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Document not found"
        )

    changed = _fields_changed(
        before,
        await _stored_values(
            db, FacilityDocument, document_id, document_data, current_user
        ),
    )
    await _audit_write(
        db,
        current_user,
        "facilities.document_updated",
        document.id,
        document,
        fields_changed=changed,
    )
    return document


@router.delete(
    "/documents/{document_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Facility Documents"],
)
async def delete_facility_document(
    document_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.delete", "facilities.manage")
    ),
):
    """
    Delete a facility document

    **Authentication required**
    **Permissions required:** facilities.delete or facilities.manage
    """
    service = FacilitiesService(db)
    parent = await _parent_of(
        db, FacilityDocument.facility_id, document_id, current_user
    )

    deleted = await service.delete_document(
        document_id=document_id,
        organization_id=current_user.organization_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Document not found"
        )

    await _audit_write(
        db,
        current_user,
        "facilities.document_deleted",
        document_id,
        **parent,
        severity="warning",
    )
    await db.commit()


# ============================================================================
# Maintenance Type Endpoints
# ============================================================================


@router.get(
    "/maintenance-types",
    response_model=list[FacilityMaintenanceTypeResponse],
    tags=["Facility Maintenance Types"],
)
async def list_facility_maintenance_types(
    is_active: bool | None = Query(True, description="Filter by active status"),
    include_inactive: bool = Query(
        False,
        description=(
            "Return both active and inactive types. The settings screen needs "
            "this: is_active defaults to True, and a bool query parameter "
            "cannot express 'no filter', so a deactivated type disappeared "
            "from the only screen that can edit or reactivate it."
        ),
    ),
    include_system: bool = Query(True, description="Include system-defined types"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    List facility maintenance type definitions

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    types = await service.list_maintenance_types(
        organization_id=current_user.organization_id,
        is_active=None if include_inactive else is_active,
        include_system=include_system,
    )
    return types


@router.post(
    "/maintenance-types",
    response_model=FacilityMaintenanceTypeResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Maintenance Types"],
)
async def create_facility_maintenance_type(
    type_data: FacilityMaintenanceTypeCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("facilities.manage")),
):
    """
    Create a facility maintenance type definition

    **Authentication required**
    **Permissions required:** facilities.manage
    """
    service = FacilitiesService(db)

    try:
        maint_type = await service.create_maintenance_type(
            type_data=type_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    await _audit_write(
        db,
        current_user,
        "facilities.maintenance_type_created",
        maint_type.id,
        maint_type,
    )
    return maint_type


@router.patch(
    "/maintenance-types/{type_id}",
    response_model=FacilityMaintenanceTypeResponse,
    tags=["Facility Maintenance Types"],
)
async def update_facility_maintenance_type(
    type_id: str,
    type_data: FacilityMaintenanceTypeUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("facilities.manage")),
):
    """
    Update a facility maintenance type definition

    **Authentication required**
    **Permissions required:** facilities.manage
    """
    service = FacilitiesService(db)
    before = await _stored_values(
        db, FacilityMaintenanceType, type_id, type_data, current_user
    )

    try:
        maint_type = await service.update_maintenance_type(
            type_id=type_id,
            type_data=type_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not maint_type:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Maintenance type not found"
        )

    changed = _fields_changed(
        before,
        await _stored_values(
            db, FacilityMaintenanceType, type_id, type_data, current_user
        ),
    )
    await _audit_write(
        db,
        current_user,
        "facilities.maintenance_type_updated",
        maint_type.id,
        maint_type,
        fields_changed=changed,
    )
    return maint_type


@router.delete(
    "/maintenance-types/{type_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Facility Maintenance Types"],
)
async def delete_facility_maintenance_type(
    type_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.delete", "facilities.manage")
    ),
):
    """
    Delete a facility maintenance type definition

    **Authentication required**
    **Permissions required:** facilities.delete or facilities.manage
    """
    service = FacilitiesService(db)

    try:
        deleted = await service.delete_maintenance_type(
            type_id=type_id,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Maintenance type not found"
        )

    await _audit_write(
        db,
        current_user,
        "facilities.maintenance_type_deleted",
        type_id,
        severity="warning",
    )
    await db.commit()


# ============================================================================
# Maintenance Record Endpoints
# ============================================================================


@router.get(
    "/maintenance",
    response_model=list[FacilityMaintenanceResponse],
    tags=["Facility Maintenance"],
)
async def list_facility_maintenance_records(
    facility_id: str | None = Query(None, description="Filter by facility"),
    maintenance_type_id: str | None = Query(
        None, description="Filter by maintenance type"
    ),
    is_completed: bool | None = Query(None, description="Filter by completion status"),
    is_overdue: bool | None = Query(None, description="Filter by overdue status"),
    is_historic: bool | None = Query(
        None,
        description="Filter by historic entries (True=only historic, False=only current)",
    ),
    occurred_after: date | None = Query(
        None, description="Filter records that occurred on or after this date"
    ),
    occurred_before: date | None = Query(
        None, description="Filter records that occurred on or before this date"
    ),
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(100, ge=1, le=500, description="Maximum records to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    List facility maintenance records.

    Supports filtering by historic entries and date ranges on `occurred_date`
    to help locate back-dated maintenance history.

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    records = await service.list_maintenance_records(
        organization_id=current_user.organization_id,
        facility_id=facility_id,
        maintenance_type_id=maintenance_type_id,
        is_completed=is_completed,
        is_overdue=is_overdue,
        is_historic=is_historic,
        occurred_after=occurred_after,
        occurred_before=occurred_before,
        skip=skip,
        limit=limit,
    )
    return records


@router.get(
    "/maintenance/page",
    response_model=FacilityMaintenancePageResponse,
    tags=["Facility Maintenance"],
)
async def get_facility_maintenance_page(
    facility_id: str | None = Query(None, description="Filter by facility"),
    maintenance_type_id: str | None = Query(
        None, description="Filter by maintenance type"
    ),
    is_completed: bool | None = Query(None, description="Filter by completion status"),
    is_overdue: bool | None = Query(None, description="Filter by overdue status"),
    is_historic: bool | None = Query(None, description="Filter by historic entries"),
    occurred_after: date | None = Query(
        None, description="Records that occurred on or after this date"
    ),
    occurred_before: date | None = Query(
        None, description="Records that occurred on or before this date"
    ),
    search: str | None = Query(
        None,
        min_length=1,
        max_length=200,
        description="Search description, vendor, work order number or performer",
    ),
    due_within_days: int | None = Query(
        None,
        ge=1,
        le=366,
        description=(
            "Open work due by this many days ahead (today included) and not "
            "yet flagged overdue, on facilities that are not archived"
        ),
    ),
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(50, ge=1, le=100, description="Maximum records to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """A page of maintenance records with the total number that match.

    Registered before ``/maintenance/{record_id}`` so "page" is not read as an
    id. FAC2-5: filters and search run on the server, so a screen built on
    this is not limited to whichever records happened to load first.

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    items, total = await FacilitiesService(db).page_maintenance_records(
        organization_id=current_user.organization_id,
        facility_id=facility_id,
        maintenance_type_id=maintenance_type_id,
        is_completed=is_completed,
        is_overdue=is_overdue,
        is_historic=is_historic,
        occurred_after=occurred_after,
        occurred_before=occurred_before,
        search=search,
        due_within_days=due_within_days,
        skip=skip,
        limit=limit,
    )
    return {"items": items, "total": total, "skip": skip, "limit": limit}


@router.post(
    "/maintenance",
    response_model=FacilityMaintenanceResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Maintenance"],
)
async def create_facility_maintenance_record(
    maintenance_data: FacilityMaintenanceCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "facilities.maintenance", "facilities.edit", "facilities.manage"
        )
    ),
):
    """
    Create a facility maintenance record

    **Authentication required**
    **Permissions required:** facilities.maintenance, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)

    try:
        created = await service.create_maintenance_record(
            maintenance_data=maintenance_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    # Reload with relationships for response serialization
    record = ensure_found(
        await service.get_maintenance_record(
            record_id=created.id,
            organization_id=current_user.organization_id,
        ),
        "Maintenance record",
    )
    await _audit_write(
        db, current_user, "facilities.maintenance_record_created", record.id, record
    )
    return record


@router.get(
    "/maintenance/{record_id}",
    response_model=FacilityMaintenanceResponse,
    tags=["Facility Maintenance"],
)
async def get_facility_maintenance_record(
    record_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    Get a specific facility maintenance record

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    record = await service.get_maintenance_record(
        record_id=record_id,
        organization_id=current_user.organization_id,
    )

    if not record:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Maintenance record not found"
        )

    return record


@router.patch(
    "/maintenance/{record_id}",
    response_model=FacilityMaintenanceResponse,
    tags=["Facility Maintenance"],
)
async def update_facility_maintenance_record(
    record_id: str,
    maintenance_data: FacilityMaintenanceUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "facilities.maintenance", "facilities.edit", "facilities.manage"
        )
    ),
):
    """
    Update a facility maintenance record

    **Authentication required**
    **Permissions required:** facilities.maintenance, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)
    before = await _stored_values(
        db, FacilityMaintenance, record_id, maintenance_data, current_user
    )

    try:
        record = await service.update_maintenance_record(
            record_id=record_id,
            maintenance_data=maintenance_data,
            organization_id=current_user.organization_id,
            updated_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not record:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Maintenance record not found"
        )

    # Reload with relationships for response serialization
    record = ensure_found(
        await service.get_maintenance_record(
            record_id=record.id,
            organization_id=current_user.organization_id,
        ),
        "Maintenance record",
    )

    changed = _fields_changed(
        before,
        await _stored_values(
            db, FacilityMaintenance, record_id, maintenance_data, current_user
        ),
    )
    await _audit_write(
        db,
        current_user,
        "facilities.maintenance_record_updated",
        record.id,
        record,
        fields_changed=changed,
    )
    return record


@router.delete(
    "/maintenance/{record_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Facility Maintenance"],
)
async def delete_facility_maintenance_record(
    record_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.delete", "facilities.manage")
    ),
):
    """
    Delete a facility maintenance record

    **Authentication required**
    **Permissions required:** facilities.delete or facilities.manage
    """
    service = FacilitiesService(db)
    parent = await _parent_of(
        db, FacilityMaintenance.facility_id, record_id, current_user
    )

    deleted = await service.delete_maintenance_record(
        record_id=record_id,
        organization_id=current_user.organization_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Maintenance record not found"
        )

    await _audit_write(
        db,
        current_user,
        "facilities.maintenance_record_deleted",
        record_id,
        **parent,
        severity="warning",
    )
    await db.commit()


# ============================================================================
# System Endpoints
# ============================================================================


@router.get(
    "/systems", response_model=list[FacilitySystemResponse], tags=["Facility Systems"]
)
async def list_facility_systems(
    facility_id: str | None = Query(None, description="Filter by facility"),
    system_type: str | None = Query(None, description="Filter by system type"),
    is_active: bool | None = Query(True, description="Filter by active status"),
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(100, ge=1, le=500, description="Maximum records to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    List facility building systems

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    systems = await service.list_systems(
        organization_id=current_user.organization_id,
        facility_id=facility_id,
        system_type=system_type,
        is_active=is_active,
        skip=skip,
        limit=limit,
    )
    return systems


@router.post(
    "/systems",
    response_model=FacilitySystemResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Systems"],
)
async def create_facility_system(
    system_data: FacilitySystemCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.create", "facilities.edit", "facilities.manage")
    ),
):
    """
    Create a building system for a facility

    **Authentication required**
    **Permissions required:** facilities.create, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)

    try:
        system = await service.create_system(
            system_data=system_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    await _audit_write(db, current_user, "facilities.system_created", system.id, system)
    return system


@router.get(
    "/systems/{system_id}",
    response_model=FacilitySystemResponse,
    tags=["Facility Systems"],
)
async def get_facility_system(
    system_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    Get a specific building system

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    system = await service.get_system(
        system_id=system_id,
        organization_id=current_user.organization_id,
    )

    if not system:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="System not found"
        )

    return system


@router.patch(
    "/systems/{system_id}",
    response_model=FacilitySystemResponse,
    tags=["Facility Systems"],
)
async def update_facility_system(
    system_id: str,
    system_data: FacilitySystemUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.edit", "facilities.manage")
    ),
):
    """
    Update a building system

    **Authentication required**
    **Permissions required:** facilities.edit or facilities.manage
    """
    service = FacilitiesService(db)
    before = await _stored_values(
        db, FacilitySystem, system_id, system_data, current_user
    )

    try:
        system = await service.update_system(
            system_id=system_id,
            system_data=system_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not system:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="System not found"
        )

    changed = _fields_changed(
        before,
        await _stored_values(db, FacilitySystem, system_id, system_data, current_user),
    )
    await _audit_write(
        db,
        current_user,
        "facilities.system_updated",
        system.id,
        system,
        fields_changed=changed,
    )
    return system


@router.delete(
    "/systems/{system_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Facility Systems"],
)
async def delete_facility_system(
    system_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.delete", "facilities.manage")
    ),
):
    """
    Archive a building system (soft-delete)

    **Authentication required**
    **Permissions required:** facilities.delete or facilities.manage
    """
    service = FacilitiesService(db)
    parent = await _parent_of(db, FacilitySystem.facility_id, system_id, current_user)

    if not await service.delete_system(
        system_id=system_id,
        organization_id=current_user.organization_id,
        archived_by=current_user.id,
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="System not found"
        )

    await _audit_write(
        db,
        current_user,
        "facilities.system_deleted",
        system_id,
        **parent,
        severity="warning",
    )
    await db.commit()


# ============================================================================
# Inspection Endpoints
# ============================================================================


@router.get(
    "/inspections",
    response_model=list[FacilityInspectionResponse],
    tags=["Facility Inspections"],
)
async def list_facility_inspections(
    facility_id: str | None = Query(None, description="Filter by facility"),
    inspection_type: InspectionTypeEnum | None = Query(
        None, description="Filter by inspection type"
    ),
    passed: bool | None = Query(None, description="Filter by pass/fail status"),
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(100, ge=1, le=500, description="Maximum records to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    List facility inspections

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    inspections = await service.list_inspections(
        organization_id=current_user.organization_id,
        facility_id=facility_id,
        inspection_type=inspection_type,
        passed=passed,
        skip=skip,
        limit=limit,
    )
    return inspections


@router.get(
    "/inspections/page",
    response_model=FacilityInspectionPageResponse,
    tags=["Facility Inspections"],
)
async def get_facility_inspections_page(
    facility_id: str | None = Query(None, description="Filter by facility"),
    inspection_type: InspectionTypeEnum | None = Query(
        None, description="Filter by inspection type"
    ),
    result: Literal["passed", "failed", "pending"] | None = Query(
        None, description="passed, failed, or pending (no result recorded yet)"
    ),
    search: str | None = Query(
        None,
        min_length=1,
        max_length=200,
        description="Search title, inspector or inspecting organization",
    ),
    due_within_days: int | None = Query(
        None,
        ge=0,
        le=366,
        description="Next inspection from today through this many days ahead",
    ),
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(50, ge=1, le=100, description="Maximum records to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """A page of inspections with the total number that match.

    Registered before ``/inspections/{inspection_id}`` so "page" is not read as
    an id. ``result=pending`` is what the list endpoint's ``passed`` filter
    cannot express (FAC2-5).

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    items, total = await FacilitiesService(db).page_inspections(
        organization_id=current_user.organization_id,
        facility_id=facility_id,
        inspection_type=inspection_type,
        result=result,
        search=search,
        due_within_days=due_within_days,
        skip=skip,
        limit=limit,
    )
    return {"items": items, "total": total, "skip": skip, "limit": limit}


@router.post(
    "/inspections",
    response_model=FacilityInspectionResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Inspections"],
)
async def create_facility_inspection(
    inspection_data: FacilityInspectionCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.create", "facilities.edit", "facilities.manage")
    ),
):
    """
    Create a facility inspection record

    **Authentication required**
    **Permissions required:** facilities.create, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)

    try:
        inspection = await service.create_inspection(
            inspection_data=inspection_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    await _audit_write(
        db, current_user, "facilities.inspection_created", inspection.id, inspection
    )
    return inspection


@router.get(
    "/inspections/{inspection_id}",
    response_model=FacilityInspectionResponse,
    tags=["Facility Inspections"],
)
async def get_facility_inspection(
    inspection_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    Get a specific facility inspection

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    inspection = await service.get_inspection(
        inspection_id=inspection_id,
        organization_id=current_user.organization_id,
    )

    if not inspection:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Inspection not found"
        )

    return inspection


@router.patch(
    "/inspections/{inspection_id}",
    response_model=FacilityInspectionResponse,
    tags=["Facility Inspections"],
)
async def update_facility_inspection(
    inspection_id: str,
    inspection_data: FacilityInspectionUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.edit", "facilities.manage")
    ),
):
    """
    Update a facility inspection record

    **Authentication required**
    **Permissions required:** facilities.edit or facilities.manage
    """
    service = FacilitiesService(db)
    before = await _stored_values(
        db, FacilityInspection, inspection_id, inspection_data, current_user
    )

    try:
        inspection = await service.update_inspection(
            inspection_id=inspection_id,
            inspection_data=inspection_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not inspection:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Inspection not found"
        )

    changed = _fields_changed(
        before,
        await _stored_values(
            db, FacilityInspection, inspection_id, inspection_data, current_user
        ),
    )
    await _audit_write(
        db,
        current_user,
        "facilities.inspection_updated",
        inspection.id,
        inspection,
        fields_changed=changed,
    )
    return inspection


@router.delete(
    "/inspections/{inspection_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Facility Inspections"],
)
async def delete_facility_inspection(
    inspection_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.delete", "facilities.manage")
    ),
):
    """
    Delete a facility inspection record

    **Authentication required**
    **Permissions required:** facilities.delete or facilities.manage
    """
    service = FacilitiesService(db)
    parent = await _parent_of(
        db, FacilityInspection.facility_id, inspection_id, current_user
    )

    deleted = await service.delete_inspection(
        inspection_id=inspection_id,
        organization_id=current_user.organization_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Inspection not found"
        )

    await _audit_write(
        db,
        current_user,
        "facilities.inspection_deleted",
        inspection_id,
        **parent,
        severity="warning",
    )
    await db.commit()


# ============================================================================
# Utility Account Endpoints
# ============================================================================


@router.get(
    "/utility-accounts",
    response_model=list[FacilityUtilityAccountResponse],
    tags=["Facility Utilities"],
)
async def list_facility_utility_accounts(
    facility_id: str | None = Query(None, description="Filter by facility"),
    utility_type: UtilityTypeEnum | None = Query(
        None, description="Filter by utility type"
    ),
    is_active: bool | None = Query(None, description="Filter by active status"),
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(100, ge=1, le=500, description="Maximum records to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "facilities.view_sensitive", "facilities.edit", "facilities.manage"
        )
    ),
):
    """
    List facility utility accounts

    **Authentication required**
    **Permissions required:** facilities.view_sensitive, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)
    accounts = await service.list_utility_accounts(
        organization_id=current_user.organization_id,
        facility_id=facility_id,
        utility_type=utility_type,
        is_active=is_active,
        skip=skip,
        limit=limit,
    )
    return accounts


@router.post(
    "/utility-accounts",
    response_model=FacilityUtilityAccountResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Utilities"],
)
async def create_facility_utility_account(
    account_data: FacilityUtilityAccountCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.create", "facilities.edit", "facilities.manage")
    ),
):
    """
    Create a facility utility account

    **Authentication required**
    **Permissions required:** facilities.create, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)

    try:
        account = await service.create_utility_account(
            account_data=account_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    await _audit_write(
        db,
        current_user,
        "facilities.utility_account_created",
        account.id,
        account,
        severity="warning",
    )
    return account


@router.get(
    "/utility-accounts/{account_id}",
    response_model=FacilityUtilityAccountResponse,
    tags=["Facility Utilities"],
)
async def get_facility_utility_account(
    account_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "facilities.view_sensitive", "facilities.edit", "facilities.manage"
        )
    ),
):
    """
    Get a specific facility utility account

    **Authentication required**
    **Permissions required:** facilities.view_sensitive, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)
    account = await service.get_utility_account(
        account_id=account_id,
        organization_id=current_user.organization_id,
    )

    if not account:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Utility account not found"
        )

    return account


@router.patch(
    "/utility-accounts/{account_id}",
    response_model=FacilityUtilityAccountResponse,
    tags=["Facility Utilities"],
)
async def update_facility_utility_account(
    account_id: str,
    account_data: FacilityUtilityAccountUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.edit", "facilities.manage")
    ),
):
    """
    Update a facility utility account

    **Authentication required**
    **Permissions required:** facilities.edit or facilities.manage
    """
    service = FacilitiesService(db)
    before = await _stored_values(
        db, FacilityUtilityAccount, account_id, account_data, current_user
    )

    try:
        account = await service.update_utility_account(
            account_id=account_id,
            account_data=account_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not account:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Utility account not found"
        )

    changed = _fields_changed(
        before,
        await _stored_values(
            db, FacilityUtilityAccount, account_id, account_data, current_user
        ),
    )
    await _audit_write(
        db,
        current_user,
        "facilities.utility_account_updated",
        account.id,
        account,
        fields_changed=changed,
        severity="warning",
    )
    return account


@router.delete(
    "/utility-accounts/{account_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Facility Utilities"],
)
async def delete_facility_utility_account(
    account_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.delete", "facilities.manage")
    ),
):
    """
    Delete a facility utility account

    **Authentication required**
    **Permissions required:** facilities.delete or facilities.manage
    """
    service = FacilitiesService(db)
    parent = await _parent_of(
        db, FacilityUtilityAccount.facility_id, account_id, current_user
    )

    deleted = await service.delete_utility_account(
        account_id=account_id,
        organization_id=current_user.organization_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Utility account not found"
        )

    await _audit_write(
        db,
        current_user,
        "facilities.utility_account_deleted",
        account_id,
        **parent,
        severity="warning",
    )
    await db.commit()


# ============================================================================
# Utility Reading Endpoints
# ============================================================================


@router.get(
    "/utility-accounts/{account_id}/readings",
    response_model=list[FacilityUtilityReadingResponse],
    tags=["Facility Utilities"],
)
async def list_facility_utility_readings(
    account_id: str,
    reading_after: date | None = Query(
        None, description="Filter readings on or after this date"
    ),
    reading_before: date | None = Query(
        None, description="Filter readings on or before this date"
    ),
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(100, ge=1, le=500, description="Maximum records to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "facilities.view_sensitive", "facilities.edit", "facilities.manage"
        )
    ),
):
    """
    List utility readings for a specific account

    **Authentication required**
    **Permissions required:** facilities.view_sensitive, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)
    readings = await service.list_utility_readings(
        utility_account_id=account_id,
        organization_id=current_user.organization_id,
        after_date=reading_after,
        before_date=reading_before,
        skip=skip,
        limit=limit,
    )
    return readings


@router.post(
    "/utility-accounts/{account_id}/readings",
    response_model=FacilityUtilityReadingResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Utilities"],
)
async def create_facility_utility_reading(
    account_id: str,
    reading_data: FacilityUtilityReadingCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.create", "facilities.edit", "facilities.manage")
    ),
):
    """
    Create a utility reading for an account

    **Authentication required**
    **Permissions required:** facilities.create, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)

    # Ensure reading is associated with the correct account from URL path
    reading_data.utility_account_id = account_id

    try:
        reading = await service.create_utility_reading(
            reading_data=reading_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    await _audit_write(
        db,
        current_user,
        "facilities.utility_reading_created",
        reading.id,
        reading,
        severity="warning",
    )
    return reading


@router.patch(
    "/utility-readings/{reading_id}",
    response_model=FacilityUtilityReadingResponse,
    tags=["Facility Utilities"],
)
async def update_facility_utility_reading(
    reading_id: str,
    reading_data: FacilityUtilityReadingUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.edit", "facilities.manage")
    ),
):
    """
    Update a utility reading

    **Authentication required**
    **Permissions required:** facilities.edit or facilities.manage
    """
    service = FacilitiesService(db)
    before = await _stored_values(
        db, FacilityUtilityReading, reading_id, reading_data, current_user
    )

    try:
        reading = await service.update_utility_reading(
            reading_id=reading_id,
            reading_data=reading_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )

    if not reading:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Utility reading not found"
        )

    changed = _fields_changed(
        before,
        await _stored_values(
            db, FacilityUtilityReading, reading_id, reading_data, current_user
        ),
    )
    await _audit_write(
        db,
        current_user,
        "facilities.utility_reading_updated",
        reading.id,
        reading,
        fields_changed=changed,
        severity="warning",
    )
    return reading


@router.delete(
    "/utility-readings/{reading_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Facility Utilities"],
)
async def delete_facility_utility_reading(
    reading_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.delete", "facilities.manage")
    ),
):
    """
    Delete a utility reading

    **Authentication required**
    **Permissions required:** facilities.delete or facilities.manage
    """
    service = FacilitiesService(db)
    parent = await _parent_of(
        db, FacilityUtilityReading.utility_account_id, reading_id, current_user
    )

    deleted = await service.delete_utility_reading(
        reading_id=reading_id,
        organization_id=current_user.organization_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Utility reading not found"
        )

    await _audit_write(
        db,
        current_user,
        "facilities.utility_reading_deleted",
        reading_id,
        **parent,
        severity="warning",
    )
    await db.commit()


# ============================================================================
# Access Key Endpoints
# ============================================================================


@router.get(
    "/access-keys",
    response_model=list[FacilityAccessKeyResponse],
    tags=["Facility Access"],
)
async def list_facility_access_keys(
    facility_id: str | None = Query(None, description="Filter by facility"),
    key_type: KeyTypeEnum | None = Query(None, description="Filter by key type"),
    is_active: bool | None = Query(None, description="Filter by active status"),
    assigned_to_user_id: str | None = Query(
        None, description="Filter by assigned user"
    ),
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(100, ge=1, le=500, description="Maximum records to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "facilities.view_sensitive", "facilities.edit", "facilities.manage"
        )
    ),
):
    """
    List facility access keys

    **Authentication required**
    **Permissions required:** facilities.view_sensitive, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)
    keys = await service.list_access_keys(
        organization_id=current_user.organization_id,
        facility_id=facility_id,
        key_type=key_type,
        is_active=is_active,
        assigned_to_user_id=assigned_to_user_id,
        skip=skip,
        limit=limit,
    )
    return keys


@router.post(
    "/access-keys",
    response_model=FacilityAccessKeyResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Access"],
)
async def create_facility_access_key(
    key_data: FacilityAccessKeyCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.create", "facilities.edit", "facilities.manage")
    ),
):
    """
    Create a facility access key

    **Authentication required**
    **Permissions required:** facilities.create, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)

    try:
        key = await service.create_access_key(
            key_data=key_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    # Physical access credentials (keys/fobs/codes) get an audit trail like
    # any other access-granting record (compare nfc_tag_issued in
    # nfc_tags.py) — never the key_identifier value itself, since that field
    # can hold the literal code and the audit log is read by a broader set
    # of admins than facilities.view_sensitive/.edit/.manage.
    await log_audit_event(
        db=db,
        event_type="facilities.access_key_created",
        event_category="security",
        severity="info",
        event_data={
            "key_id": key.id,
            "facility_id": key.facility_id,
            "key_type": (
                key.key_type.value if hasattr(key.key_type, "value") else key.key_type
            ),
            "assigned_to_user_id": key.assigned_to_user_id,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return key


@router.get(
    "/access-keys/{key_id}",
    response_model=FacilityAccessKeyResponse,
    tags=["Facility Access"],
)
async def get_facility_access_key(
    key_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "facilities.view_sensitive", "facilities.edit", "facilities.manage"
        )
    ),
):
    """
    Get a specific facility access key

    **Authentication required**
    **Permissions required:** facilities.view_sensitive, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)
    key = await service.get_access_key(
        key_id=key_id,
        organization_id=current_user.organization_id,
    )

    if not key:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Access key not found"
        )

    return key


@router.patch(
    "/access-keys/{key_id}",
    response_model=FacilityAccessKeyResponse,
    tags=["Facility Access"],
)
async def update_facility_access_key(
    key_id: str,
    key_data: FacilityAccessKeyUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.edit", "facilities.manage")
    ),
):
    """
    Update a facility access key

    **Authentication required**
    **Permissions required:** facilities.edit or facilities.manage
    """
    service = FacilitiesService(db)
    before = await _stored_values(db, FacilityAccessKey, key_id, key_data, current_user)

    try:
        key = await service.update_access_key(
            key_id=key_id,
            key_data=key_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not key:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Access key not found"
        )

    # warning, not info: this covers reassignment (assigned_to_user_id) and
    # deactivation (is_active) of a physical access credential, not routine
    # metadata edits — matching nfc_tag_status_changed's severity in
    # nfc_tags.py for the same class of event. Field names only, never
    # values (key_identifier can hold the literal code).
    changed = _fields_changed(
        before,
        await _stored_values(db, FacilityAccessKey, key_id, key_data, current_user),
    )
    await log_audit_event(
        db=db,
        event_type="facilities.access_key_updated",
        event_category="security",
        severity="warning",
        event_data={
            "key_id": key_id,
            "facility_id": key.facility_id,
            "fields_changed": changed,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return key


@router.delete(
    "/access-keys/{key_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Facility Access"],
)
async def delete_facility_access_key(
    key_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.delete", "facilities.manage")
    ),
):
    """
    Delete a facility access key

    **Authentication required**
    **Permissions required:** facilities.delete or facilities.manage
    """
    service = FacilitiesService(db)

    # Fetched before delete solely so the audit event can name the facility
    # the credential belonged to — delete_access_key itself returns a bool.
    key = await service.get_access_key(
        key_id=key_id,
        organization_id=current_user.organization_id,
    )
    if not key:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Access key not found"
        )
    facility_id = key.facility_id

    deleted = await service.delete_access_key(
        key_id=key_id,
        organization_id=current_user.organization_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Access key not found"
        )

    await log_audit_event(
        db=db,
        event_type="facilities.access_key_deleted",
        event_category="security",
        severity="warning",
        event_data={"key_id": key_id, "facility_id": facility_id},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()


# ============================================================================
# Room Endpoints
# ============================================================================


@router.get(
    "/rooms", response_model=list[FacilityRoomResponse], tags=["Facility Rooms"]
)
async def list_facility_rooms(
    facility_id: str | None = Query(None, description="Filter by facility"),
    room_type: RoomTypeEnum | None = Query(None, description="Filter by room type"),
    floor: int | None = Query(None, description="Filter by floor number"),
    is_active: bool | None = Query(None, description="Filter by active status"),
    parent_room_id: str | None = Query(
        None, description="Filter to the direct sub-rooms of this room"
    ),
    top_level_only: bool = Query(
        False, description="Only rooms that sit directly on the facility"
    ),
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(100, ge=1, le=500, description="Maximum records to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    List facility rooms

    Returns nested rooms alongside top-level ones; each carries its
    `parentRoomId` so callers can assemble the tree. Pass `parent_room_id` or
    `top_level_only` to fetch a single level instead.

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    rooms = await service.list_rooms(
        organization_id=current_user.organization_id,
        facility_id=facility_id,
        room_type=room_type,
        floor=floor,
        is_active=is_active,
        parent_room_id=parent_room_id,
        top_level_only=top_level_only,
        skip=skip,
        limit=limit,
        include_display_codes=can_view_kiosk_display_codes(current_user),
    )
    return rooms


@router.post(
    "/rooms",
    response_model=FacilityRoomResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Rooms"],
)
async def create_facility_room(
    room_data: FacilityRoomCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.create", "facilities.edit", "facilities.manage")
    ),
):
    """
    Create a facility room

    **Authentication required**
    **Permissions required:** facilities.create, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)

    try:
        room = await service.create_room(
            room_data=room_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    await _audit_write(db, current_user, "facilities.room_created", room.id, room)
    return room


@router.get(
    "/rooms/{room_id}", response_model=FacilityRoomResponse, tags=["Facility Rooms"]
)
async def get_facility_room(
    room_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    Get a specific facility room

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    room = await service.get_room(
        room_id=room_id,
        organization_id=current_user.organization_id,
        include_display_codes=can_view_kiosk_display_codes(current_user),
    )

    if not room:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Room not found"
        )

    return room


@router.patch(
    "/rooms/{room_id}", response_model=FacilityRoomResponse, tags=["Facility Rooms"]
)
async def update_facility_room(
    room_id: str,
    room_data: FacilityRoomUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.edit", "facilities.manage")
    ),
):
    """
    Update a facility room

    **Authentication required**
    **Permissions required:** facilities.edit or facilities.manage
    """
    service = FacilitiesService(db)
    before = await _stored_values(db, FacilityRoom, room_id, room_data, current_user)

    try:
        room = await service.update_room(
            room_id=room_id,
            room_data=room_data,
            organization_id=current_user.organization_id,
            updated_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not room:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Room not found"
        )

    # facilities.edit alone does not clear the kiosk-code read bar
    # (can_view_kiosk_display_codes) — strip the transient attribute the
    # service's internal get_room attached.
    if not can_view_kiosk_display_codes(current_user):
        room.display_code = None

    changed = _fields_changed(
        before, await _stored_values(db, FacilityRoom, room_id, room_data, current_user)
    )
    await _audit_write(
        db,
        current_user,
        "facilities.room_updated",
        room.id,
        room,
        fields_changed=changed,
    )
    return room


@router.delete(
    "/rooms/{room_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["Facility Rooms"]
)
async def delete_facility_room(
    room_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.delete", "facilities.manage")
    ),
):
    """
    Delete a facility room

    Its linked location is deleted too, unless events, event templates or
    apparatus still reference it; then it is deactivated and kept.

    **Authentication required**
    **Permissions required:** facilities.delete or facilities.manage
    """
    service = FacilitiesService(db)
    parent = await _parent_of(db, FacilityRoom.facility_id, room_id, current_user)

    try:
        deleted = await service.delete_room(
            room_id=room_id,
            organization_id=current_user.organization_id,
        )
    except LocationInUseError as e:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=safe_error_detail(e)
        )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Room not found"
        )

    await _audit_write(
        db,
        current_user,
        "facilities.room_deleted",
        room_id,
        **parent,
        severity="warning",
    )
    await db.commit()


# ============================================================================
# Emergency Contact Endpoints
# ============================================================================


@router.get(
    "/emergency-contacts",
    response_model=list[FacilityEmergencyContactResponse],
    tags=["Facility Emergency"],
)
async def list_facility_emergency_contacts(
    facility_id: str | None = Query(None, description="Filter by facility"),
    contact_type: EmergencyContactTypeEnum | None = Query(
        None, description="Filter by contact type"
    ),
    is_active: bool | None = Query(None, description="Filter by active status"),
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(100, ge=1, le=500, description="Maximum records to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    List facility emergency contacts

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    contacts = await service.list_emergency_contacts(
        organization_id=current_user.organization_id,
        facility_id=facility_id,
        contact_type=contact_type,
        is_active=is_active,
        skip=skip,
        limit=limit,
    )
    return contacts


@router.post(
    "/emergency-contacts",
    response_model=FacilityEmergencyContactResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Emergency"],
)
async def create_facility_emergency_contact(
    contact_data: FacilityEmergencyContactCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.create", "facilities.edit", "facilities.manage")
    ),
):
    """
    Create a facility emergency contact

    **Authentication required**
    **Permissions required:** facilities.create, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)

    try:
        contact = await service.create_emergency_contact(
            contact_data=contact_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    await _audit_write(
        db, current_user, "facilities.emergency_contact_created", contact.id, contact
    )
    return contact


@router.get(
    "/emergency-contacts/{contact_id}",
    response_model=FacilityEmergencyContactResponse,
    tags=["Facility Emergency"],
)
async def get_facility_emergency_contact(
    contact_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    Get a specific facility emergency contact

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    contact = await service.get_emergency_contact(
        contact_id=contact_id,
        organization_id=current_user.organization_id,
    )

    if not contact:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Emergency contact not found"
        )

    return contact


@router.patch(
    "/emergency-contacts/{contact_id}",
    response_model=FacilityEmergencyContactResponse,
    tags=["Facility Emergency"],
)
async def update_facility_emergency_contact(
    contact_id: str,
    contact_data: FacilityEmergencyContactUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.edit", "facilities.manage")
    ),
):
    """
    Update a facility emergency contact

    **Authentication required**
    **Permissions required:** facilities.edit or facilities.manage
    """
    service = FacilitiesService(db)
    before = await _stored_values(
        db, FacilityEmergencyContact, contact_id, contact_data, current_user
    )

    try:
        contact = await service.update_emergency_contact(
            contact_id=contact_id,
            contact_data=contact_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not contact:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Emergency contact not found"
        )

    changed = _fields_changed(
        before,
        await _stored_values(
            db, FacilityEmergencyContact, contact_id, contact_data, current_user
        ),
    )
    await _audit_write(
        db,
        current_user,
        "facilities.emergency_contact_updated",
        contact.id,
        contact,
        fields_changed=changed,
    )
    return contact


@router.delete(
    "/emergency-contacts/{contact_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Facility Emergency"],
)
async def delete_facility_emergency_contact(
    contact_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.delete", "facilities.manage")
    ),
):
    """
    Delete a facility emergency contact

    **Authentication required**
    **Permissions required:** facilities.delete or facilities.manage
    """
    service = FacilitiesService(db)
    parent = await _parent_of(
        db, FacilityEmergencyContact.facility_id, contact_id, current_user
    )

    deleted = await service.delete_emergency_contact(
        contact_id=contact_id,
        organization_id=current_user.organization_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Emergency contact not found"
        )

    await _audit_write(
        db,
        current_user,
        "facilities.emergency_contact_deleted",
        contact_id,
        **parent,
        severity="warning",
    )
    await db.commit()


# ============================================================================
# Shutoff Location Endpoints
# ============================================================================


@router.get(
    "/shutoff-locations",
    response_model=list[FacilityShutoffLocationResponse],
    tags=["Facility Emergency"],
)
async def list_facility_shutoff_locations(
    facility_id: str | None = Query(None, description="Filter by facility"),
    shutoff_type: ShutoffTypeEnum | None = Query(
        None, description="Filter by shutoff type"
    ),
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(100, ge=1, le=500, description="Maximum records to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    List facility shutoff locations

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    locations = await service.list_shutoff_locations(
        organization_id=current_user.organization_id,
        facility_id=facility_id,
        shutoff_type=shutoff_type,
        skip=skip,
        limit=limit,
    )
    return locations


@router.post(
    "/shutoff-locations",
    response_model=FacilityShutoffLocationResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Emergency"],
)
async def create_facility_shutoff_location(
    location_data: FacilityShutoffLocationCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.create", "facilities.edit", "facilities.manage")
    ),
):
    """
    Create a facility shutoff location

    **Authentication required**
    **Permissions required:** facilities.create, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)

    try:
        location = await service.create_shutoff_location(
            location_data=location_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    await _audit_write(
        db, current_user, "facilities.shutoff_location_created", location.id, location
    )
    return location


@router.get(
    "/shutoff-locations/{location_id}",
    response_model=FacilityShutoffLocationResponse,
    tags=["Facility Emergency"],
)
async def get_facility_shutoff_location(
    location_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    Get a specific facility shutoff location

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    location = await service.get_shutoff_location(
        location_id=location_id,
        organization_id=current_user.organization_id,
    )

    if not location:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Shutoff location not found"
        )

    return location


@router.patch(
    "/shutoff-locations/{location_id}",
    response_model=FacilityShutoffLocationResponse,
    tags=["Facility Emergency"],
)
async def update_facility_shutoff_location(
    location_id: str,
    location_data: FacilityShutoffLocationUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.edit", "facilities.manage")
    ),
):
    """
    Update a facility shutoff location

    **Authentication required**
    **Permissions required:** facilities.edit or facilities.manage
    """
    service = FacilitiesService(db)
    before = await _stored_values(
        db, FacilityShutoffLocation, location_id, location_data, current_user
    )

    try:
        location = await service.update_shutoff_location(
            location_id=location_id,
            location_data=location_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not location:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Shutoff location not found"
        )

    changed = _fields_changed(
        before,
        await _stored_values(
            db, FacilityShutoffLocation, location_id, location_data, current_user
        ),
    )
    await _audit_write(
        db,
        current_user,
        "facilities.shutoff_location_updated",
        location.id,
        location,
        fields_changed=changed,
    )
    return location


@router.delete(
    "/shutoff-locations/{location_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Facility Emergency"],
)
async def delete_facility_shutoff_location(
    location_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.delete", "facilities.manage")
    ),
):
    """
    Delete a facility shutoff location

    **Authentication required**
    **Permissions required:** facilities.delete or facilities.manage
    """
    service = FacilitiesService(db)
    parent = await _parent_of(
        db, FacilityShutoffLocation.facility_id, location_id, current_user
    )

    deleted = await service.delete_shutoff_location(
        location_id=location_id,
        organization_id=current_user.organization_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Shutoff location not found"
        )

    await _audit_write(
        db,
        current_user,
        "facilities.shutoff_location_deleted",
        location_id,
        **parent,
        severity="warning",
    )
    await db.commit()


# ============================================================================
# Capital Project Endpoints
# ============================================================================


@router.get(
    "/capital-projects",
    response_model=list[FacilityCapitalProjectResponse],
    tags=["Facility Capital Projects"],
)
async def list_facility_capital_projects(
    facility_id: str | None = Query(None, description="Filter by facility"),
    project_type: CapitalProjectTypeEnum | None = Query(
        None, description="Filter by project type"
    ),
    project_status: CapitalProjectStatusEnum | None = Query(
        None, description="Filter by project status"
    ),
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(100, ge=1, le=500, description="Maximum records to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "facilities.view_sensitive", "facilities.edit", "facilities.manage"
        )
    ),
):
    """
    List facility capital projects

    **Authentication required**
    **Permissions required:** facilities.view_sensitive, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)
    projects = await service.list_capital_projects(
        organization_id=current_user.organization_id,
        facility_id=facility_id,
        project_type=project_type,
        project_status=project_status,
        skip=skip,
        limit=limit,
    )
    return projects


@router.post(
    "/capital-projects",
    response_model=FacilityCapitalProjectResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Capital Projects"],
)
async def create_facility_capital_project(
    project_data: FacilityCapitalProjectCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.create", "facilities.edit", "facilities.manage")
    ),
):
    """
    Create a facility capital project

    **Authentication required**
    **Permissions required:** facilities.create, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)

    try:
        project = await service.create_capital_project(
            project_data=project_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    await _audit_write(
        db,
        current_user,
        "facilities.capital_project_created",
        project.id,
        project,
        severity="warning",
    )
    return project


@router.get(
    "/capital-projects/{project_id}",
    response_model=FacilityCapitalProjectResponse,
    tags=["Facility Capital Projects"],
)
async def get_facility_capital_project(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "facilities.view_sensitive", "facilities.edit", "facilities.manage"
        )
    ),
):
    """
    Get a specific facility capital project

    **Authentication required**
    **Permissions required:** facilities.view_sensitive, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)
    project = await service.get_capital_project(
        project_id=project_id,
        organization_id=current_user.organization_id,
    )

    if not project:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Capital project not found"
        )

    return project


@router.patch(
    "/capital-projects/{project_id}",
    response_model=FacilityCapitalProjectResponse,
    tags=["Facility Capital Projects"],
)
async def update_facility_capital_project(
    project_id: str,
    project_data: FacilityCapitalProjectUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.edit", "facilities.manage")
    ),
):
    """
    Update a facility capital project

    **Authentication required**
    **Permissions required:** facilities.edit or facilities.manage
    """
    service = FacilitiesService(db)
    before = await _stored_values(
        db, FacilityCapitalProject, project_id, project_data, current_user
    )

    try:
        project = await service.update_capital_project(
            project_id=project_id,
            project_data=project_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not project:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Capital project not found"
        )

    changed = _fields_changed(
        before,
        await _stored_values(
            db, FacilityCapitalProject, project_id, project_data, current_user
        ),
    )
    await _audit_write(
        db,
        current_user,
        "facilities.capital_project_updated",
        project.id,
        project,
        fields_changed=changed,
        severity="warning",
    )
    return project


@router.delete(
    "/capital-projects/{project_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Facility Capital Projects"],
)
async def delete_facility_capital_project(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.delete", "facilities.manage")
    ),
):
    """
    Delete a facility capital project

    **Authentication required**
    **Permissions required:** facilities.delete or facilities.manage
    """
    service = FacilitiesService(db)
    parent = await _parent_of(
        db, FacilityCapitalProject.facility_id, project_id, current_user
    )

    deleted = await service.delete_capital_project(
        project_id=project_id,
        organization_id=current_user.organization_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Capital project not found"
        )

    await _audit_write(
        db,
        current_user,
        "facilities.capital_project_deleted",
        project_id,
        **parent,
        severity="warning",
    )
    await db.commit()


# ============================================================================
# Insurance Policy Endpoints
# ============================================================================


@router.get(
    "/insurance-policies",
    response_model=list[FacilityInsurancePolicyResponse],
    tags=["Facility Insurance"],
)
async def list_facility_insurance_policies(
    facility_id: str | None = Query(None, description="Filter by facility"),
    policy_type: InsurancePolicyTypeEnum | None = Query(
        None, description="Filter by policy type"
    ),
    is_active: bool | None = Query(None, description="Filter by active status"),
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(100, ge=1, le=500, description="Maximum records to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "facilities.view_sensitive", "facilities.edit", "facilities.manage"
        )
    ),
):
    """
    List facility insurance policies

    **Authentication required**
    **Permissions required:** facilities.view_sensitive, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)
    policies = await service.list_insurance_policies(
        organization_id=current_user.organization_id,
        facility_id=facility_id,
        policy_type=policy_type,
        is_active=is_active,
        skip=skip,
        limit=limit,
    )
    return policies


@router.post(
    "/insurance-policies",
    response_model=FacilityInsurancePolicyResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Insurance"],
)
async def create_facility_insurance_policy(
    policy_data: FacilityInsurancePolicyCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.create", "facilities.edit", "facilities.manage")
    ),
):
    """
    Create a facility insurance policy

    **Authentication required**
    **Permissions required:** facilities.create, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)

    try:
        policy = await service.create_insurance_policy(
            policy_data=policy_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    await _audit_write(
        db,
        current_user,
        "facilities.insurance_policy_created",
        policy.id,
        policy,
        severity="warning",
    )
    return policy


@router.get(
    "/insurance-policies/{policy_id}",
    response_model=FacilityInsurancePolicyResponse,
    tags=["Facility Insurance"],
)
async def get_facility_insurance_policy(
    policy_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "facilities.view_sensitive", "facilities.edit", "facilities.manage"
        )
    ),
):
    """
    Get a specific facility insurance policy

    **Authentication required**
    **Permissions required:** facilities.view_sensitive, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)
    policy = await service.get_insurance_policy(
        policy_id=policy_id,
        organization_id=current_user.organization_id,
    )

    if not policy:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Insurance policy not found"
        )

    return policy


@router.patch(
    "/insurance-policies/{policy_id}",
    response_model=FacilityInsurancePolicyResponse,
    tags=["Facility Insurance"],
)
async def update_facility_insurance_policy(
    policy_id: str,
    policy_data: FacilityInsurancePolicyUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.edit", "facilities.manage")
    ),
):
    """
    Update a facility insurance policy

    **Authentication required**
    **Permissions required:** facilities.edit or facilities.manage
    """
    service = FacilitiesService(db)
    before = await _stored_values(
        db, FacilityInsurancePolicy, policy_id, policy_data, current_user
    )

    try:
        policy = await service.update_insurance_policy(
            policy_id=policy_id,
            policy_data=policy_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not policy:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Insurance policy not found"
        )

    changed = _fields_changed(
        before,
        await _stored_values(
            db, FacilityInsurancePolicy, policy_id, policy_data, current_user
        ),
    )
    await _audit_write(
        db,
        current_user,
        "facilities.insurance_policy_updated",
        policy.id,
        policy,
        fields_changed=changed,
        severity="warning",
    )
    return policy


@router.delete(
    "/insurance-policies/{policy_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Facility Insurance"],
)
async def delete_facility_insurance_policy(
    policy_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.delete", "facilities.manage")
    ),
):
    """
    Delete a facility insurance policy

    **Authentication required**
    **Permissions required:** facilities.delete or facilities.manage
    """
    service = FacilitiesService(db)
    parent = await _parent_of(
        db, FacilityInsurancePolicy.facility_id, policy_id, current_user
    )

    deleted = await service.delete_insurance_policy(
        policy_id=policy_id,
        organization_id=current_user.organization_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Insurance policy not found"
        )

    await _audit_write(
        db,
        current_user,
        "facilities.insurance_policy_deleted",
        policy_id,
        **parent,
        severity="warning",
    )
    await db.commit()


# ============================================================================
# Occupant Endpoints
# ============================================================================


@router.get(
    "/occupants",
    response_model=list[FacilityOccupantResponse],
    tags=["Facility Occupants"],
)
async def list_facility_occupants(
    facility_id: str | None = Query(None, description="Filter by facility"),
    is_active: bool | None = Query(None, description="Filter by active status"),
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(100, ge=1, le=500, description="Maximum records to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "facilities.view_sensitive", "facilities.edit", "facilities.manage"
        )
    ),
):
    """
    List facility occupants

    **Authentication required**
    **Permissions required:** facilities.view_sensitive, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)
    occupants = await service.list_occupants(
        organization_id=current_user.organization_id,
        facility_id=facility_id,
        is_active=is_active,
        skip=skip,
        limit=limit,
    )
    return occupants


@router.post(
    "/occupants",
    response_model=FacilityOccupantResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Occupants"],
)
async def create_facility_occupant(
    occupant_data: FacilityOccupantCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.create", "facilities.edit", "facilities.manage")
    ),
):
    """
    Create a facility occupant

    **Authentication required**
    **Permissions required:** facilities.create, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)

    try:
        occupant = await service.create_occupant(
            occupant_data=occupant_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    await _audit_write(
        db,
        current_user,
        "facilities.occupant_created",
        occupant.id,
        occupant,
        severity="warning",
    )
    return occupant


@router.get(
    "/occupants/{occupant_id}",
    response_model=FacilityOccupantResponse,
    tags=["Facility Occupants"],
)
async def get_facility_occupant(
    occupant_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "facilities.view_sensitive", "facilities.edit", "facilities.manage"
        )
    ),
):
    """
    Get a specific facility occupant

    **Authentication required**
    **Permissions required:** facilities.view_sensitive, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)
    occupant = await service.get_occupant(
        occupant_id=occupant_id,
        organization_id=current_user.organization_id,
    )

    if not occupant:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Occupant not found"
        )

    return occupant


@router.patch(
    "/occupants/{occupant_id}",
    response_model=FacilityOccupantResponse,
    tags=["Facility Occupants"],
)
async def update_facility_occupant(
    occupant_id: str,
    occupant_data: FacilityOccupantUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.edit", "facilities.manage")
    ),
):
    """
    Update a facility occupant

    **Authentication required**
    **Permissions required:** facilities.edit or facilities.manage
    """
    service = FacilitiesService(db)
    before = await _stored_values(
        db, FacilityOccupant, occupant_id, occupant_data, current_user
    )

    try:
        occupant = await service.update_occupant(
            occupant_id=occupant_id,
            occupant_data=occupant_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not occupant:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Occupant not found"
        )

    changed = _fields_changed(
        before,
        await _stored_values(
            db, FacilityOccupant, occupant_id, occupant_data, current_user
        ),
    )
    await _audit_write(
        db,
        current_user,
        "facilities.occupant_updated",
        occupant.id,
        occupant,
        fields_changed=changed,
        severity="warning",
    )
    return occupant


@router.delete(
    "/occupants/{occupant_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Facility Occupants"],
)
async def delete_facility_occupant(
    occupant_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.delete", "facilities.manage")
    ),
):
    """
    Delete a facility occupant

    **Authentication required**
    **Permissions required:** facilities.delete or facilities.manage
    """
    service = FacilitiesService(db)
    parent = await _parent_of(
        db, FacilityOccupant.facility_id, occupant_id, current_user
    )

    deleted = await service.delete_occupant(
        occupant_id=occupant_id,
        organization_id=current_user.organization_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Occupant not found"
        )

    await _audit_write(
        db,
        current_user,
        "facilities.occupant_deleted",
        occupant_id,
        **parent,
        severity="warning",
    )
    await db.commit()


# ============================================================================
# Compliance Checklist Endpoints
# ============================================================================


@router.get(
    "/compliance-checklists",
    response_model=list[FacilityComplianceChecklistResponse],
    tags=["Facility Compliance"],
)
async def list_facility_compliance_checklists(
    facility_id: str | None = Query(None, description="Filter by facility"),
    compliance_type: ComplianceTypeEnum | None = Query(
        None, description="Filter by compliance type"
    ),
    is_completed: bool | None = Query(None, description="Filter by completion status"),
    due_within_days: int | None = Query(
        None,
        ge=0,
        le=366,
        description="Due from today through this many days ahead",
    ),
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(100, ge=1, le=500, description="Maximum records to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    List facility compliance checklists

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    checklists = await service.list_compliance_checklists(
        organization_id=current_user.organization_id,
        facility_id=facility_id,
        compliance_type=compliance_type,
        is_completed=is_completed,
        due_within_days=due_within_days,
        skip=skip,
        limit=limit,
    )
    return checklists


@router.post(
    "/compliance-checklists",
    response_model=FacilityComplianceChecklistResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Compliance"],
)
async def create_facility_compliance_checklist(
    checklist_data: FacilityComplianceChecklistCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.create", "facilities.edit", "facilities.manage")
    ),
):
    """
    Create a facility compliance checklist

    **Authentication required**
    **Permissions required:** facilities.create, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)

    try:
        checklist = await service.create_compliance_checklist(
            checklist_data=checklist_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    await _audit_write(
        db,
        current_user,
        "facilities.compliance_checklist_created",
        checklist.id,
        checklist,
    )
    return checklist


@router.get(
    "/compliance-checklists/{checklist_id}",
    response_model=FacilityComplianceChecklistResponse,
    tags=["Facility Compliance"],
)
async def get_facility_compliance_checklist(
    checklist_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    Get a specific facility compliance checklist

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    checklist = await service.get_compliance_checklist(
        checklist_id=checklist_id,
        organization_id=current_user.organization_id,
    )

    if not checklist:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Compliance checklist not found",
        )

    return checklist


@router.patch(
    "/compliance-checklists/{checklist_id}",
    response_model=FacilityComplianceChecklistResponse,
    tags=["Facility Compliance"],
)
async def update_facility_compliance_checklist(
    checklist_id: str,
    checklist_data: FacilityComplianceChecklistUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.edit", "facilities.manage")
    ),
):
    """
    Update a facility compliance checklist

    **Authentication required**
    **Permissions required:** facilities.edit or facilities.manage
    """
    service = FacilitiesService(db)
    before = await _stored_values(
        db, FacilityComplianceChecklist, checklist_id, checklist_data, current_user
    )

    try:
        checklist = await service.update_compliance_checklist(
            checklist_id=checklist_id,
            checklist_data=checklist_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not checklist:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Compliance checklist not found",
        )

    changed = _fields_changed(
        before,
        await _stored_values(
            db, FacilityComplianceChecklist, checklist_id, checklist_data, current_user
        ),
    )
    await _audit_write(
        db,
        current_user,
        "facilities.compliance_checklist_updated",
        checklist.id,
        checklist,
        fields_changed=changed,
    )
    return checklist


@router.delete(
    "/compliance-checklists/{checklist_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Facility Compliance"],
)
async def delete_facility_compliance_checklist(
    checklist_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.delete", "facilities.manage")
    ),
):
    """
    Delete a facility compliance checklist

    **Authentication required**
    **Permissions required:** facilities.delete or facilities.manage
    """
    service = FacilitiesService(db)
    parent = await _parent_of(
        db, FacilityComplianceChecklist.facility_id, checklist_id, current_user
    )

    deleted = await service.delete_compliance_checklist(
        checklist_id=checklist_id,
        organization_id=current_user.organization_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Compliance checklist not found",
        )

    await _audit_write(
        db,
        current_user,
        "facilities.compliance_checklist_deleted",
        checklist_id,
        **parent,
        severity="warning",
    )
    await db.commit()


# ============================================================================
# Compliance Item Endpoints
# ============================================================================


@router.get(
    "/compliance-checklists/{checklist_id}/items",
    response_model=list[FacilityComplianceItemResponse],
    tags=["Facility Compliance"],
)
async def list_facility_compliance_items(
    checklist_id: str,
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(100, ge=1, le=500, description="Maximum records to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    List compliance items for a specific checklist

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    items = await service.list_compliance_items(
        checklist_id=checklist_id,
        organization_id=current_user.organization_id,
        skip=skip,
        limit=limit,
    )
    return items


@router.post(
    "/compliance-checklists/{checklist_id}/items",
    response_model=FacilityComplianceItemResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Facility Compliance"],
)
async def create_facility_compliance_item(
    checklist_id: str,
    item_data: FacilityComplianceItemCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.create", "facilities.edit", "facilities.manage")
    ),
):
    """
    Create a compliance item for a checklist

    **Authentication required**
    **Permissions required:** facilities.create, facilities.edit, or facilities.manage
    """
    service = FacilitiesService(db)

    try:
        item = await service.create_compliance_item(
            checklist_id=checklist_id,
            item_data=item_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    await _audit_write(
        db, current_user, "facilities.compliance_item_created", item.id, item
    )
    return item


@router.patch(
    "/compliance-items/{item_id}",
    response_model=FacilityComplianceItemResponse,
    tags=["Facility Compliance"],
)
async def update_facility_compliance_item(
    item_id: str,
    item_data: FacilityComplianceItemUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.edit", "facilities.manage")
    ),
):
    """
    Update a compliance item

    **Authentication required**
    **Permissions required:** facilities.edit or facilities.manage
    """
    service = FacilitiesService(db)
    before = await _stored_values(
        db, FacilityComplianceItem, item_id, item_data, current_user
    )

    try:
        item = await service.update_compliance_item(
            item_id=item_id,
            item_data=item_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not item:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Compliance item not found"
        )

    changed = _fields_changed(
        before,
        await _stored_values(
            db, FacilityComplianceItem, item_id, item_data, current_user
        ),
    )
    await _audit_write(
        db,
        current_user,
        "facilities.compliance_item_updated",
        item.id,
        item,
        fields_changed=changed,
    )
    return item


@router.delete(
    "/compliance-items/{item_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Facility Compliance"],
)
async def delete_facility_compliance_item(
    item_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.delete", "facilities.manage")
    ),
):
    """
    Delete a compliance item

    **Authentication required**
    **Permissions required:** facilities.delete or facilities.manage
    """
    service = FacilitiesService(db)
    parent = await _parent_of(
        db, FacilityComplianceItem.checklist_id, item_id, current_user
    )

    deleted = await service.delete_compliance_item(
        item_id=item_id,
        organization_id=current_user.organization_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Compliance item not found"
        )

    await _audit_write(
        db,
        current_user,
        "facilities.compliance_item_deleted",
        item_id,
        **parent,
        severity="warning",
    )
    await db.commit()


# ============================================================================
# Facility Folder Endpoints (Document Management Integration)
# ============================================================================


@router.get(
    "/{facility_id}/folders",
    response_model=FoldersListResponse,
    tags=["Facility Folders"],
)
async def get_facility_folders(
    facility_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    Get the hierarchical folder structure for a facility.

    Auto-creates the folder tree on first access:
      Facility Files/
        └── <facility_name>/
            ├── Photos/
            ├── Blueprints & Permits/
            ├── Maintenance Records/
            ├── Inspection Reports/
            ├── Insurance & Leases/
            ├── Capital Projects/
            └── Facility Documents/

    Lists only the sub-folders the caller may open: Photos, Maintenance
    Records and Inspection Reports for any facilities access; the other four
    also need facilities.view_sensitive, .edit or .manage.

    **Permissions required:** facilities.view or facilities.manage
    """
    facilities_service = FacilitiesService(db)
    facility = await facilities_service.get_facility(
        facility_id=facility_id,
        organization_id=current_user.organization_id,
        include_relations=False,
    )
    if not facility:
        raise HTTPException(status_code=404, detail="Facility not found")

    docs_service = DocumentsService(db)
    await docs_service.ensure_facility_folder(
        organization_id=current_user.organization_id,
        facility_id=facility_id,
        facility_display_name=facility.display_name,
    )
    await db.commit()

    sub_folders = await docs_service.get_facility_sub_folders(
        organization_id=current_user.organization_id,
        facility_id=facility_id,
        current_user=current_user,
    )

    # Every generic folder/document/summary read in the Documents module
    # requires documents.view; a document_count here is the same aggregate
    # disclosure DOC-4 already flags for that module's own summary endpoint.
    #
    # A facilities.view-only caller sees the three operational sub-folders and
    # none of the sensitive ones (FAC-13, resolved 2026-10-11).
    can_see_counts = user_has_permission(
        current_user, "documents.view"
    ) or user_has_permission(current_user, "documents.manage")

    # This route has no pagination params of its own -- a facility's folder
    # tree is a fixed, small set (the six sub-folders) -- so skip/limit are
    # not request-echoed the way list_folders' are; they report the whole
    # unpaginated result, which is what FoldersListResponse's required
    # skip/limit fields need to validate on every return path, including the
    # empty-list one (Codex review, PR #2191: the prior return omitted them
    # entirely, so response-model validation 500'd on every real HTTP call).
    return {
        "folders": [
            {
                **{c.key: getattr(f, c.key) for c in f.__table__.columns},
                "document_count": (
                    getattr(f, "document_count", 0) if can_see_counts else None
                ),
            }
            for f in sub_folders
        ],
        "total": len(sub_folders),
        "skip": 0,
        "limit": len(sub_folders),
    }


# ============================================================================
# Single-Facility Endpoints (GET / PATCH by ID)
#
# IMPORTANT: These wildcard routes MUST be defined after all static routes
# (e.g. /maintenance, /photos, /systems) so FastAPI doesn't match a static
# path segment like "maintenance" as a {facility_id} parameter.
# ============================================================================


@router.get("/{facility_id}", response_model=FacilityResponse, tags=["Facilities"])
async def get_facility(
    facility_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.view", "facilities.manage")
    ),
):
    """
    Get a specific facility by ID

    **Authentication required**
    **Permissions required:** facilities.view or facilities.manage
    """
    service = FacilitiesService(db)
    facility = await service.get_facility(
        facility_id=facility_id,
        organization_id=current_user.organization_id,
    )

    if not facility:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Facility not found"
        )

    return _facility_response_for(facility, current_user)


@router.patch("/{facility_id}", response_model=FacilityResponse, tags=["Facilities"])
async def update_facility(
    facility_id: str,
    facility_data: FacilityUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("facilities.edit", "facilities.manage")
    ),
):
    """
    Update a facility

    **Authentication required**
    **Permissions required:** facilities.edit or facilities.manage
    """
    service = FacilitiesService(db)
    before = await _stored_values(
        db, Facility, facility_id, facility_data, current_user
    )

    try:
        facility = await service.update_facility(
            facility_id=facility_id,
            facility_data=facility_data,
            organization_id=current_user.organization_id,
            updated_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not facility:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Facility not found"
        )

    # Reload with relations
    facility = ensure_found(
        await service.get_facility(
            facility_id=facility.id,
            organization_id=current_user.organization_id,
        ),
        "Facility",
    )

    changed = _fields_changed(
        before,
        await _stored_values(db, Facility, facility_id, facility_data, current_user),
    )
    await _audit_write(
        db,
        current_user,
        "facilities.updated",
        facility.id,
        facility,
        fields_changed=changed,
    )
    return _facility_response_for(facility, current_user)
