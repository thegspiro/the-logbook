"""
Apparatus API Endpoints

Endpoints for apparatus/vehicle management including CRUD operations,
maintenance tracking, equipment, operators, and fleet management.
"""

import asyncio
import random
from datetime import date, datetime
from typing import Literal, Optional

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
from fastapi.exceptions import RequestValidationError
from loguru import logger
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.dependencies import (
    PaginationParams,
    _collect_user_permissions,
    _has_permission,
    get_current_user,
    require_permission,
)
from app.api.v1.endpoints.documents import DOCUMENT_FILE_RULES
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import ensure_found, safe_error_detail
from app.models.apparatus import Apparatus, ApparatusDocument, ApparatusPhoto
from app.models.document import Document, DocumentFolder
from app.models.facilities import SHARED_DOCUMENT_PREFIX, shared_document_id
from app.models.user import User
from app.schemas.apparatus import (  # Apparatus Type; Apparatus Status; Main Apparatus; Custom Fields; Maintenance; Fuel; Operators; Equipment; Photos & Documents; NFPA Compliance; Report Configs; Service Providers; Components; Component Notes; Service Report; EVOC Levels
    ApparatusArchive,
    ApparatusComponentCreate,
    ApparatusComponentNoteCreate,
    ApparatusComponentNoteResponse,
    ApparatusComponentNoteUpdate,
    ApparatusComponentResponse,
    ApparatusComponentUpdate,
    ApparatusCreate,
    ApparatusCustomFieldCreate,
    ApparatusCustomFieldResponse,
    ApparatusCustomFieldUpdate,
    ApparatusDocumentBase,
    ApparatusDocumentCreate,
    ApparatusDocumentResponse,
    ApparatusEquipmentCreate,
    ApparatusEquipmentResponse,
    ApparatusEquipmentUpdate,
    ApparatusFleetSummary,
    ApparatusFuelLogCreate,
    ApparatusFuelLogResponse,
    ApparatusListFilters,
    ApparatusMaintenanceCreate,
    ApparatusMaintenanceDue,
    ApparatusMaintenanceResponse,
    ApparatusMaintenanceTypeCreate,
    ApparatusMaintenanceTypeResponse,
    ApparatusMaintenanceTypeUpdate,
    ApparatusMaintenanceUpdate,
    ApparatusNFPAComplianceCreate,
    ApparatusNFPAComplianceResponse,
    ApparatusNFPAComplianceUpdate,
    ApparatusNFPASettingsResponse,
    ApparatusNFPASummaryResponse,
    ApparatusOperatorCreate,
    ApparatusOperatorResponse,
    ApparatusOperatorUpdate,
    ApparatusPhotoBase,
    ApparatusPhotoCreate,
    ApparatusPhotoResponse,
    ApparatusReportConfigCreate,
    ApparatusReportConfigResponse,
    ApparatusReportConfigUpdate,
    ApparatusResponse,
    ApparatusServiceProviderCreate,
    ApparatusServiceProviderResponse,
    ApparatusServiceProviderUpdate,
    ApparatusServiceReport,
    ApparatusStatusChange,
    ApparatusStatusCreate,
    ApparatusStatusListItem,
    ApparatusStatusResponse,
    ApparatusStatusUpdate,
    ApparatusTypeCreate,
    ApparatusTypeListItem,
    ApparatusTypeResponse,
    ApparatusTypeUpdate,
    ApparatusUpdate,
    DriverExceptionApprover,
    DriverExceptionCreate,
    DriverExceptionResponse,
    DriverExceptionReview,
    DriverExceptionRevoke,
    EvocLevelCreate,
    EvocLevelResponse,
    EvocLevelUpdate,
    PaginatedApparatusList,
)
from app.schemas.documents import FoldersListResponse
from app.services import module_documents
from app.services.apparatus_service import (
    ApparatusService,
    ApparatusStatusInUseError,
)
from app.services.documents_service import DocumentsService
from app.services.driver_exception_service import DriverExceptionService
from app.services.evoc_level_service import EvocLevelService
from app.services.file_storage_service import PreparedUpload
from app.utils import download_names
from app.utils.apparatus_nfpa import apparatus_nfpa_state, require_apparatus_nfpa
from app.utils.db_retry import is_deadlock_error
from app.utils.org_timezone import resolve_scheduling_timezone

router = APIRouter()


# ============================================================================
# Apparatus Type Endpoints
# ============================================================================


@router.get(
    "/types", response_model=list[ApparatusTypeListItem], tags=["Apparatus Types"]
)
async def list_apparatus_types(
    is_active: bool | None = Query(None, description="Filter by active status"),
    include_system: bool = Query(True, description="Include system-defined types"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    List all apparatus types

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    types = await service.list_apparatus_types(
        organization_id=current_user.organization_id,
        is_active=is_active,
        include_system=include_system,
    )
    return types


@router.post(
    "/types",
    response_model=ApparatusTypeResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Apparatus Types"],
)
async def create_apparatus_type(
    type_data: ApparatusTypeCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Create a new apparatus type

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)

    try:
        apparatus_type = await service.create_apparatus_type(
            type_data=type_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    return apparatus_type


@router.get(
    "/types/{type_id}", response_model=ApparatusTypeResponse, tags=["Apparatus Types"]
)
async def get_apparatus_type(
    type_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    Get a specific apparatus type by ID

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    apparatus_type = await service.get_apparatus_type(
        type_id=type_id,
        organization_id=current_user.organization_id,
    )

    if not apparatus_type:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Apparatus type not found"
        )

    return apparatus_type


@router.patch(
    "/types/{type_id}", response_model=ApparatusTypeResponse, tags=["Apparatus Types"]
)
async def update_apparatus_type(
    type_id: str,
    type_data: ApparatusTypeUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Update an apparatus type

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)

    try:
        apparatus_type = await service.update_apparatus_type(
            type_id=type_id,
            type_data=type_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not apparatus_type:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Apparatus type not found"
        )

    return apparatus_type


@router.delete(
    "/types/{type_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["Apparatus Types"]
)
async def delete_apparatus_type(
    type_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Delete an apparatus type

    **Authentication required**
    **Permissions required:** apparatus.manage

    **Note:** Cannot delete types that are in use by apparatus.
    """
    service = ApparatusService(db)

    try:
        deleted = await service.delete_apparatus_type(
            type_id=type_id,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Apparatus type not found"
        )


# ============================================================================
# Apparatus Status Endpoints
# ============================================================================


@router.get(
    "/statuses",
    response_model=list[ApparatusStatusListItem],
    tags=["Apparatus Statuses"],
)
async def list_apparatus_statuses(
    is_active: bool | None = Query(None, description="Filter by active status"),
    include_system: bool = Query(True, description="Include system-defined statuses"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    List all apparatus statuses

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    statuses = await service.list_apparatus_statuses(
        organization_id=current_user.organization_id,
        is_active=is_active,
        include_system=include_system,
    )
    return statuses


@router.post(
    "/statuses",
    response_model=ApparatusStatusResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Apparatus Statuses"],
)
async def create_apparatus_status(
    status_data: ApparatusStatusCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Create a new apparatus status

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)

    try:
        apparatus_status = await service.create_apparatus_status(
            status_data=status_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    return apparatus_status


@router.get(
    "/statuses/{status_id}",
    response_model=ApparatusStatusResponse,
    tags=["Apparatus Statuses"],
)
async def get_apparatus_status(
    status_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    Get a specific apparatus status by ID

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    apparatus_status = await service.get_apparatus_status(
        status_id=status_id,
        organization_id=current_user.organization_id,
    )

    if not apparatus_status:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Apparatus status not found"
        )

    return apparatus_status


@router.patch(
    "/statuses/{status_id}",
    response_model=ApparatusStatusResponse,
    tags=["Apparatus Statuses"],
)
async def update_apparatus_status(
    status_id: str,
    status_data: ApparatusStatusUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Update an apparatus status

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)

    try:
        apparatus_status = await service.update_apparatus_status(
            status_id=status_id,
            status_data=status_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not apparatus_status:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Apparatus status not found"
        )

    return apparatus_status


@router.delete(
    "/statuses/{status_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Apparatus Statuses"],
)
async def delete_apparatus_status(
    status_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Delete an apparatus status

    **Authentication required**
    **Permissions required:** apparatus.manage

    **Note:** Cannot delete statuses that are in use by apparatus or that
    apparatus status history records (409).
    """
    service = ApparatusService(db)

    try:
        deleted = await service.delete_apparatus_status(
            status_id=status_id,
            organization_id=current_user.organization_id,
        )
    except ApparatusStatusInUseError as e:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=safe_error_detail(e)
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Apparatus status not found"
        )


# ============================================================================
# Main Apparatus Endpoints
# ============================================================================


@router.get("", response_model=PaginatedApparatusList, tags=["Apparatus"])
async def list_apparatus(
    apparatus_type_id: str | None = Query(None, description="Filter by apparatus type"),
    status_id: str | None = Query(None, description="Filter by status"),
    primary_station_id: str | None = Query(
        None, description="Filter by primary station"
    ),
    is_archived: bool | None = Query(False, description="Include archived apparatus"),
    year_min: int | None = Query(None, description="Minimum year"),
    year_max: int | None = Query(None, description="Maximum year"),
    make: str | None = Query(None, description="Filter by make"),
    search: str | None = Query(None, description="Search in unit number, name, VIN"),
    service_status: Literal["unavailable"] | None = Query(
        None, description="unavailable: out of service or in maintenance"
    ),
    has_deficiency: bool | None = Query(
        None, description="Filter by an unresolved equipment deficiency"
    ),
    inspection: Literal["overdue"] | None = Query(
        None, description="overdue: inspection expired before today"
    ),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    List apparatus with filtering and pagination

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)

    filters = ApparatusListFilters(
        apparatus_type_id=apparatus_type_id,
        status_id=status_id,
        primary_station_id=primary_station_id,
        is_archived=is_archived,
        year_min=year_min,
        year_max=year_max,
        make=make,
        search=search,
        service_status=service_status,
        has_deficiency=has_deficiency,
        inspection=inspection,
    )

    skip = (page - 1) * page_size
    items, total = await service.list_apparatus(
        organization_id=current_user.organization_id,
        filters=filters,
        skip=skip,
        limit=page_size,
    )

    total_pages = (total + page_size - 1) // page_size

    return PaginatedApparatusList(
        items=items,
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages,
    )


@router.post(
    "",
    response_model=ApparatusResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Apparatus"],
)
async def create_apparatus(
    apparatus_data: ApparatusCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.create", "apparatus.manage")
    ),
):
    """
    Create a new apparatus

    **Authentication required**
    **Permissions required:** apparatus.create or apparatus.manage
    """
    service = ApparatusService(db)

    try:
        created = await service.create_apparatus(
            apparatus_data=apparatus_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    # Reload with relations
    return ensure_found(
        await service.get_apparatus(
            apparatus_id=created.id,
            organization_id=current_user.organization_id,
        ),
        "Apparatus",
    )


@router.get("/summary", response_model=ApparatusFleetSummary, tags=["Apparatus"])
async def get_fleet_summary(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    Get fleet summary for dashboard

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    summary = await service.get_fleet_summary(
        organization_id=current_user.organization_id,
    )
    return summary


@router.get("/archived", response_model=PaginatedApparatusList, tags=["Apparatus"])
async def list_archived_apparatus(
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    List archived (previously owned) apparatus

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)

    filters = ApparatusListFilters(is_archived=True)
    skip = (page - 1) * page_size

    items, total = await service.list_apparatus(
        organization_id=current_user.organization_id,
        filters=filters,
        skip=skip,
        limit=page_size,
    )

    total_pages = (total + page_size - 1) // page_size

    return PaginatedApparatusList(
        items=items,
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages,
    )


@router.post(
    "/{apparatus_id}/status", response_model=ApparatusResponse, tags=["Apparatus"]
)
async def change_apparatus_status(
    apparatus_id: str,
    status_change: ApparatusStatusChange,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.edit", "apparatus.manage")
    ),
):
    """
    Change apparatus status

    **Authentication required**
    **Permissions required:** apparatus.edit or apparatus.manage
    """
    service = ApparatusService(db)

    try:
        apparatus = await service.change_apparatus_status(
            apparatus_id=apparatus_id,
            status_change=status_change,
            organization_id=current_user.organization_id,
            changed_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not apparatus:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Apparatus not found"
        )

    # Reload with relations
    apparatus = await service.get_apparatus(
        apparatus_id=apparatus.id,
        organization_id=current_user.organization_id,
    )

    return apparatus


@router.post(
    "/{apparatus_id}/archive", response_model=ApparatusResponse, tags=["Apparatus"]
)
async def archive_apparatus(
    apparatus_id: str,
    archive_data: ApparatusArchive,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Archive apparatus (sold/disposed)

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)

    try:
        apparatus = await service.archive_apparatus(
            apparatus_id=apparatus_id,
            archive_data=archive_data,
            organization_id=current_user.organization_id,
            archived_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not apparatus:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Apparatus not found"
        )

    return apparatus


@router.get(
    "/custom-fields",
    response_model=list[ApparatusCustomFieldResponse],
    tags=["Custom Fields"],
)
async def list_custom_fields(
    is_active: bool | None = Query(True, description="Filter by active status"),
    apparatus_type_id: str | None = Query(
        None, description="Filter by applicable apparatus type"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    List custom field definitions

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    fields = await service.list_custom_fields(
        organization_id=current_user.organization_id,
        is_active=is_active,
        apparatus_type_id=apparatus_type_id,
    )
    return fields


@router.post(
    "/custom-fields",
    response_model=ApparatusCustomFieldResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Custom Fields"],
)
async def create_custom_field(
    field_data: ApparatusCustomFieldCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Create a custom field definition

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)

    try:
        field = await service.create_custom_field(
            field_data=field_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    return field


@router.patch(
    "/custom-fields/{field_id}",
    response_model=ApparatusCustomFieldResponse,
    tags=["Custom Fields"],
)
async def update_custom_field(
    field_id: str,
    field_data: ApparatusCustomFieldUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Update a custom field definition

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)

    try:
        field = await service.update_custom_field(
            field_id=field_id,
            field_data=field_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not field:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Custom field not found"
        )

    return field


@router.delete(
    "/custom-fields/{field_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Custom Fields"],
)
async def delete_custom_field(
    field_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Delete a custom field definition

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)

    deleted = await service.delete_custom_field(
        field_id=field_id,
        organization_id=current_user.organization_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Custom field not found"
        )


# ============================================================================
# Maintenance Type Endpoints
# ============================================================================


@router.get(
    "/maintenance-types",
    response_model=list[ApparatusMaintenanceTypeResponse],
    tags=["Maintenance Types"],
)
async def list_maintenance_types(
    is_active: bool | None = Query(True, description="Filter by active status"),
    include_system: bool = Query(True, description="Include system-defined types"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    List maintenance type definitions

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    types = await service.list_maintenance_types(
        organization_id=current_user.organization_id,
        is_active=is_active,
        include_system=include_system,
    )
    return types


@router.post(
    "/maintenance-types",
    response_model=ApparatusMaintenanceTypeResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Maintenance Types"],
)
async def create_maintenance_type(
    type_data: ApparatusMaintenanceTypeCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Create a maintenance type definition

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)

    try:
        maint_type = await service.create_maintenance_type(
            type_data=type_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    return maint_type


@router.patch(
    "/maintenance-types/{type_id}",
    response_model=ApparatusMaintenanceTypeResponse,
    tags=["Maintenance Types"],
)
async def update_maintenance_type(
    type_id: str,
    type_data: ApparatusMaintenanceTypeUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Update a maintenance type definition

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)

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

    return maint_type


@router.delete(
    "/maintenance-types/{type_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Maintenance Types"],
)
async def delete_maintenance_type(
    type_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Delete a maintenance type definition

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)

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


# ============================================================================
# Maintenance Record Endpoints
# ============================================================================


@router.get(
    "/maintenance",
    response_model=list[ApparatusMaintenanceResponse],
    tags=["Maintenance"],
)
async def list_maintenance_records(
    apparatus_id: str | None = Query(None, description="Filter by apparatus"),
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
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    List maintenance records.

    Supports filtering by historic entries and date ranges on `occurred_date`
    to help locate back-dated repair history.

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    records = await service.list_maintenance_records(
        organization_id=current_user.organization_id,
        apparatus_id=apparatus_id,
        maintenance_type_id=maintenance_type_id,
        is_completed=is_completed,
        is_overdue=is_overdue,
        is_historic=is_historic,
        occurred_after=occurred_after,
        occurred_before=occurred_before,
        skip=pagination.skip,
        limit=pagination.limit,
    )
    return records


@router.get(
    "/maintenance/due",
    response_model=list[ApparatusMaintenanceDue],
    tags=["Maintenance"],
)
async def get_maintenance_due(
    days_ahead: int = Query(30, ge=1, le=365, description="Days ahead to check"),
    include_overdue: bool = Query(True, description="Include overdue maintenance"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    Get maintenance due within specified days

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    due = await service.get_maintenance_due(
        organization_id=current_user.organization_id,
        days_ahead=days_ahead,
        include_overdue=include_overdue,
    )
    return due


@router.post(
    "/maintenance",
    response_model=ApparatusMaintenanceResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Maintenance"],
)
async def create_maintenance_record(
    maintenance_data: ApparatusMaintenanceCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "apparatus.maintenance", "apparatus.edit", "apparatus.manage"
        )
    ),
):
    """
    Create a maintenance record

    **Authentication required**
    **Permissions required:** apparatus.maintenance, apparatus.edit, or apparatus.manage
    """
    service = ApparatusService(db)

    try:
        record = await service.create_maintenance_record(
            maintenance_data=maintenance_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    # Re-read so `maintenance_type` is eager-loaded. The response model includes
    # the relationship, and serializing it off the freshly-added object triggers
    # a lazy load in async context — MissingGreenlet, a 500 raised *after* the
    # record was written, so the row exists but the caller sees an error.
    return await service.get_maintenance_record(
        record_id=record.id, organization_id=current_user.organization_id
    )


@router.get(
    "/maintenance/{record_id}",
    response_model=ApparatusMaintenanceResponse,
    tags=["Maintenance"],
)
async def get_maintenance_record(
    record_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    Get a specific maintenance record

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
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
    response_model=ApparatusMaintenanceResponse,
    tags=["Maintenance"],
)
async def update_maintenance_record(
    record_id: str,
    maintenance_data: ApparatusMaintenanceUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "apparatus.maintenance", "apparatus.edit", "apparatus.manage"
        )
    ),
):
    """
    Update a maintenance record

    **Authentication required**
    **Permissions required:** apparatus.maintenance, apparatus.edit, or apparatus.manage
    """
    service = ApparatusService(db)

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

    # Same reload as the create path: the response model reaches into
    # `maintenance_type`, which the update does not eager-load.
    return await service.get_maintenance_record(
        record_id=record_id, organization_id=current_user.organization_id
    )


@router.delete(
    "/maintenance/{record_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Maintenance"],
)
async def delete_maintenance_record(
    record_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Delete a maintenance record

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)

    deleted = await service.delete_maintenance_record(
        record_id=record_id,
        organization_id=current_user.organization_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Maintenance record not found"
        )


# ============================================================================
# Fuel Log Endpoints
# ============================================================================


@router.get(
    "/fuel-logs", response_model=list[ApparatusFuelLogResponse], tags=["Fuel Logs"]
)
async def list_fuel_logs(
    apparatus_id: str | None = Query(None, description="Filter by apparatus"),
    start_date: datetime | None = Query(None, description="Start date filter"),
    end_date: datetime | None = Query(None, description="End date filter"),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    List fuel log entries

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    logs = await service.list_fuel_logs(
        organization_id=current_user.organization_id,
        apparatus_id=apparatus_id,
        start_date=start_date,
        end_date=end_date,
        skip=pagination.skip,
        limit=pagination.limit,
    )
    return logs


@router.post(
    "/fuel-logs",
    response_model=ApparatusFuelLogResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Fuel Logs"],
)
async def create_fuel_log(
    fuel_data: ApparatusFuelLogCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "apparatus.maintenance", "apparatus.edit", "apparatus.manage"
        )
    ),
):
    """
    Create a fuel log entry

    **Authentication required**
    **Permissions required:** apparatus.maintenance, apparatus.edit, or apparatus.manage
    """
    service = ApparatusService(db)

    try:
        log = await service.create_fuel_log(
            fuel_data=fuel_data,
            organization_id=current_user.organization_id,
            recorded_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    return log


# ============================================================================
# Operator Endpoints
# ============================================================================


@router.get(
    "/operators", response_model=list[ApparatusOperatorResponse], tags=["Operators"]
)
async def list_operators(
    apparatus_id: str | None = Query(None, description="Filter by apparatus"),
    user_id: str | None = Query(None, description="Filter by user"),
    is_active: bool | None = Query(True, description="Filter by active status"),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    List apparatus operators

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    operators = await service.list_operators(
        organization_id=current_user.organization_id,
        apparatus_id=apparatus_id,
        user_id=user_id,
        is_active=is_active,
        skip=pagination.skip,
        limit=pagination.limit,
    )
    return operators


@router.post(
    "/operators",
    response_model=ApparatusOperatorResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Operators"],
)
async def create_operator(
    operator_data: ApparatusOperatorCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Add an operator to apparatus

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)

    try:
        operator = await service.create_operator(
            operator_data=operator_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    return operator


@router.patch(
    "/operators/{operator_id}",
    response_model=ApparatusOperatorResponse,
    tags=["Operators"],
)
async def update_operator(
    operator_id: str,
    operator_data: ApparatusOperatorUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Update operator information

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)

    try:
        operator = await service.update_operator(
            operator_id=operator_id,
            operator_data=operator_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not operator:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Operator not found"
        )

    return operator


@router.delete(
    "/operators/{operator_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Operators"],
)
async def delete_operator(
    operator_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Remove operator from apparatus

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)

    deleted = await service.delete_operator(
        operator_id=operator_id,
        organization_id=current_user.organization_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Operator not found"
        )


# ============================================================================
# Equipment Endpoints
# ============================================================================


@router.get(
    "/equipment", response_model=list[ApparatusEquipmentResponse], tags=["Equipment"]
)
async def list_equipment(
    apparatus_id: str | None = Query(None, description="Filter by apparatus"),
    is_present: bool | None = Query(
        None, description="Filter by presence on apparatus"
    ),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    List apparatus equipment

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    equipment = await service.list_equipment(
        organization_id=current_user.organization_id,
        apparatus_id=apparatus_id,
        is_present=is_present,
        skip=pagination.skip,
        limit=pagination.limit,
    )
    return equipment


@router.post(
    "/equipment",
    response_model=ApparatusEquipmentResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Equipment"],
)
async def create_equipment(
    equipment_data: ApparatusEquipmentCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.edit", "apparatus.manage")
    ),
):
    """
    Add equipment to apparatus

    **Authentication required**
    **Permissions required:** apparatus.edit or apparatus.manage
    """
    service = ApparatusService(db)

    try:
        equipment = await service.create_equipment(
            equipment_data=equipment_data,
            organization_id=current_user.organization_id,
            assigned_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    return equipment


@router.patch(
    "/equipment/{equipment_id}",
    response_model=ApparatusEquipmentResponse,
    tags=["Equipment"],
)
async def update_equipment(
    equipment_id: str,
    equipment_data: ApparatusEquipmentUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.edit", "apparatus.manage")
    ),
):
    """
    Update equipment information

    **Authentication required**
    **Permissions required:** apparatus.edit or apparatus.manage
    """
    service = ApparatusService(db)

    try:
        equipment = await service.update_equipment(
            equipment_id=equipment_id,
            equipment_data=equipment_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not equipment:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Equipment not found"
        )

    return equipment


@router.delete(
    "/equipment/{equipment_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Equipment"],
)
async def delete_equipment(
    equipment_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Remove equipment from apparatus

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)

    deleted = await service.delete_equipment(
        equipment_id=equipment_id,
        organization_id=current_user.organization_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Equipment not found"
        )


# ============================================================================
# Photo Endpoints
# ============================================================================
#
# A photo or document is a real Document in the vehicle's folder under
# Apparatus Files (docs/FILE_STORAGE_HARDENING.md decision 12): uploaded here,
# scanned and stored once, served back through this module behind the folder's
# rights. A row written before uploads existed holds a typed link instead;
# ``fileUrl`` passes it on only if it is HTTP(S).

# Which vehicle sub-folder (APPARATUS_SUB_FOLDERS) a document type files into.
# Anything else lands in the vehicle folder itself.
_DOCUMENT_TYPE_SUB_FOLDER = {
    "title": "registration-insurance",
    "registration": "registration-insurance",
    "insurance": "registration-insurance",
    "maintenance": "maintenance",
    "inspection": "inspections",
    "manual": "manuals",
}


def _form_metadata(model, **values):
    """Validate multipart form fields with the JSON schema's own rules."""
    try:
        return model(**values)
    except ValidationError as e:
        raise RequestValidationError(e.errors())


async def _apparatus_in_org(db: AsyncSession, apparatus_id: str, user: User):
    apparatus = (
        await db.execute(
            select(Apparatus).where(
                Apparatus.id == str(apparatus_id),
                Apparatus.organization_id == str(user.organization_id),
            )
        )
    ).scalar_one_or_none()
    if apparatus is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Apparatus not found"
        )
    return apparatus


async def _filing_folder(db: AsyncSession, apparatus, user: User, sub_folder):
    """The vehicle folder, or its *sub_folder*, checked writable by *user*."""
    documents = DocumentsService(db)
    vehicle = await documents.ensure_apparatus_folder(
        user.organization_id, str(apparatus.id), apparatus.unit_number
    )
    folder = vehicle
    if sub_folder:
        folder = (
            await db.execute(
                select(DocumentFolder).where(
                    DocumentFolder.organization_id == str(user.organization_id),
                    DocumentFolder.parent_id == vehicle.id,
                    DocumentFolder.slug == f"apparatus-{apparatus.id}-{sub_folder}",
                )
            )
        ).scalar_one_or_none() or vehicle
    if not await documents.can_access_folder(
        folder, user.organization_id, user, require_write=True
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to file into this apparatus folder",
        )
    return folder


async def _referenced_document_id(
    db: AsyncSession, file_path: str, apparatus, user: User, sub_folder
) -> str:
    """The id of the stored document *file_path* references.

    New rows must point at a stored document (``document:<id>``); a typed URL
    is refused. A document not yet in any folder is filed into the vehicle's.
    """
    document_id = shared_document_id(file_path)
    documents = DocumentsService(db)
    document = (
        await documents.get_document_by_id(
            document_id, user.organization_id, for_update=True
        )
        if document_id
        else None
    )
    if document is None or not await documents.can_access_document(
        document, user.organization_id, user
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Upload the file to this apparatus, or reference a stored "
                "document as document:<id>"
            ),
        )
    if document.folder_id is None:
        # Re-filing moves the document behind apparatus rights, which is a
        # write to it: reading it is not enough, or anyone with apparatus.edit
        # could pull a document they may only view into a vehicle's folder.
        # An unfiled document has no folder to grant that write, so it takes
        # the library's own right (can_access_document admits any reader).
        if not _has_permission("documents.manage", _collect_user_permissions(user)):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Not authorized to file this document",
            )
        folder = await _filing_folder(db, apparatus, user, sub_folder)
        document.folder_id = folder.id
        await db.flush()
    return str(document.id)


# Documents this module uploaded itself, as opposed to library documents a
# photo or document record merely references with ``document:<id>``.
_OWN_UPLOAD_SOURCE_TYPES = frozenset({"apparatus_photo", "apparatus_document"})


async def _deletes_backing_document(
    db: AsyncSession, link: ApparatusPhoto | ApparatusDocument
) -> bool:
    """Whether removing ``link`` should delete the document behind it too.

    Only the vehicle's own upload goes with its record, and only while no
    other photo or document record still links it. A referenced library
    document is unlinked and kept: deleting it is the library's decision,
    which takes ``documents.manage`` and a write on its folder, and
    ``apparatus.manage`` carries neither (AP2-7). Facilities treats its
    references the same way. Another record's link would otherwise go with it,
    because link rows reference the document ON DELETE CASCADE.
    """
    document = await db.scalar(
        select(Document).where(
            Document.id == link.document_id,
            Document.organization_id == link.organization_id,
        )
    )
    if (
        document is None
        or document.source_type not in _OWN_UPLOAD_SOURCE_TYPES
        or str(document.source_id) != str(link.apparatus_id)
    ):
        return False
    for model in (ApparatusPhoto, ApparatusDocument):
        other = await db.scalar(
            select(model.id)
            .where(model.document_id == link.document_id, model.id != link.id)
            .limit(1)
        )
        if other is not None:
            return False
    return True


async def _delete_backing_document(
    db: AsyncSession, document_id: str, user: User
) -> None:
    try:
        await module_documents.delete_document(db, document_id, user)
    except PermissionError as e:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail=safe_error_detail(e)
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )


@router.get(
    "/{apparatus_id}/photos",
    response_model=list[ApparatusPhotoResponse],
    tags=["Photos"],
)
async def list_apparatus_photos(
    apparatus_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    List photos for an apparatus

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    photos = await service.list_photos(
        organization_id=current_user.organization_id,
        apparatus_id=apparatus_id,
    )
    return photos


@router.post(
    "/{apparatus_id}/photos",
    response_model=ApparatusPhotoResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Photos"],
)
async def create_apparatus_photo(
    apparatus_id: str,
    photo_data: ApparatusPhotoCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.edit", "apparatus.manage")
    ),
):
    """
    Add a photo that is already a stored document

    **Authentication required**
    **Permissions required:** apparatus.edit or apparatus.manage

    ``file_path`` must be ``document:<id>``. To add a new file, use
    ``POST /apparatus/{apparatus_id}/photos/upload``.
    """
    service = ApparatusService(db)
    apparatus = await _apparatus_in_org(db, apparatus_id, current_user)
    photo_data.apparatus_id = str(apparatus.id)
    user_id = str(current_user.id)
    org_id = str(current_user.organization_id)
    # A primary can deadlock with one chosen for another vehicle and be rolled
    # back; see _file_apparatus_photo.
    for attempt in range(1, _DEADLOCK_ATTEMPTS + 1):
        try:
            document_id = await _referenced_document_id(
                db, photo_data.file_path, apparatus, current_user, "photos"
            )
            return await service.create_photo(
                photo_data=photo_data,
                organization_id=current_user.organization_id,
                uploaded_by=current_user.id,
                document_id=document_id,
            )
        except ValueError as e:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
            )
        except OperationalError as exc:
            if attempt == _DEADLOCK_ATTEMPTS or not is_deadlock_error(exc):
                raise
            logger.warning(
                "Deadlock linking a photo for apparatus {} (attempt {}); retrying",
                apparatus_id,
                attempt,
            )
            await _reload_after_deadlock(db, user_id, org_id)
            apparatus = await _apparatus_in_org(db, apparatus_id, current_user)
    raise AssertionError("unreachable")  # pragma: no cover


# Photo filings tried in all before a deadlock is raised. Two were not enough:
# vehicles with no photos share one index gap, and with eight first-primary
# uploads at once a retry started straight away often met the same cycle.
_DEADLOCK_ATTEMPTS = 3
# The most a retry waits, in seconds, after its rollback has released its
# locks, so the uploads that deadlocked together do not start again together.
_DEADLOCK_RETRY_JITTER = 0.05


async def _reload_after_deadlock(
    db: AsyncSession, user_id: str, organization_id: str
) -> None:
    """Make the session usable for another attempt after a deadlock.

    InnoDB has rolled the whole transaction back, and the rollback expired
    every object the session holds, the signed-in user among them; reading
    an expired attribute would load it lazily, which an async session cannot
    do. The user is loaded again in place, with the positions its folder
    rights come from, as get_current_user loaded it. Whatever
    get_current_user flushed earlier in the transaction (the session's last
    activity, a notice stamp) is lost with the rollback, as it is from any
    request that fails.
    """
    await db.rollback()
    await asyncio.sleep(random.uniform(0, _DEADLOCK_RETRY_JITTER))
    await db.execute(
        select(User)
        .where(User.id == user_id, User.organization_id == organization_id)
        .options(selectinload(User.roles))
        .execution_options(populate_existing=True)
    )


async def _file_apparatus_photo(
    db: AsyncSession,
    apparatus,
    prepared: PreparedUpload,
    details: ApparatusPhotoBase,
    current_user: User,
):
    """File *prepared* in the vehicle's Photos folder and record the photo.

    A primary photo's locking read of the vehicle's primaries also locks the
    index gap past the vehicle's entries, which the next vehicle in id order
    shares (vehicles with no photos all share one), so primary uploads to
    different vehicles can deadlock and InnoDB rolls one back (1213). No row
    every upload could lock first avoids it without a cost elsewhere: a
    document insert takes a shared lock through its foreign keys on its
    organization, folder and uploader, and a photo insert on its
    organization, apparatus, document and uploader. So the caller runs this
    again on a deadlock, up to _DEADLOCK_ATTEMPTS times in all.

    A failure in create_photo or at the commit is rolled back here and the
    stored file removed. An earlier one is not: store_as_document removes its
    own file if its flush fails, and the caller, or get_db, rolls back. A
    failure after the commit keeps the file, which the committed document
    and photo link; the refresh is a plain read, which takes no locks and so
    cannot deadlock into a second filing.
    """
    folder = await _filing_folder(db, apparatus, current_user, "photos")
    document = await module_documents.store_as_document(
        db,
        prepared,
        user=current_user,
        folder=folder,
        name=details.title or prepared.original_name or "Apparatus photo",
        source_type="apparatus_photo",
        source_id=str(apparatus.id),
        description=details.description,
    )
    try:
        photo = await ApparatusService(db).create_photo(
            photo_data=ApparatusPhotoCreate(
                **details.model_dump(),
                apparatus_id=str(apparatus.id),
                file_path=f"{SHARED_DOCUMENT_PREFIX}{document.id}",
                file_name=(document.file_name or "photo")[:255],
                file_size=document.file_size,
                mime_type=document.file_type,
            ),
            organization_id=current_user.organization_id,
            uploaded_by=current_user.id,
            document_id=str(document.id),
            commit=False,
        )
        await db.commit()
    except Exception:
        await db.rollback()
        await module_documents.discard_file(document)
        raise
    await db.refresh(photo)
    return photo, document


@router.post(
    "/{apparatus_id}/photos/upload",
    response_model=ApparatusPhotoResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Photos"],
)
async def upload_apparatus_photo(
    apparatus_id: str,
    file: UploadFile = File(...),
    title: Optional[str] = Form(None),
    description: Optional[str] = Form(None),
    photo_type: Optional[str] = Form(None),
    taken_at: Optional[datetime] = Form(None),
    is_primary: bool = Form(False),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.edit", "apparatus.manage")
    ),
):
    """
    Upload a photo of an apparatus

    **Authentication required**
    **Permissions required:** apparatus.edit or apparatus.manage

    The image is malware-scanned and filed as a document in the vehicle's
    Photos folder.
    """
    details = _form_metadata(
        ApparatusPhotoBase,
        title=title or None,
        description=description or None,
        photo_type=photo_type or None,
        taken_at=taken_at,
        is_primary=is_primary,
    )
    apparatus = await _apparatus_in_org(db, apparatus_id, current_user)
    # Before the folder is locked: a HEIC conversion can take 25 seconds.
    prepared = await module_documents.prepare_document_upload(
        db,
        file,
        rules=module_documents.IMAGE_FILE_RULES,
        upload_kind="apparatus_photo",
        user=current_user,
    )
    user_id = str(current_user.id)
    org_id = str(current_user.organization_id)
    for attempt in range(1, _DEADLOCK_ATTEMPTS + 1):
        try:
            photo, document = await _file_apparatus_photo(
                db, apparatus, prepared, details, current_user
            )
            break
        except OperationalError as exc:
            if attempt == _DEADLOCK_ATTEMPTS or not is_deadlock_error(exc):
                raise
            logger.warning(
                "Deadlock filing a photo for apparatus {} (attempt {}); retrying",
                apparatus_id,
                attempt,
            )
            await _reload_after_deadlock(db, user_id, org_id)
            apparatus = await _apparatus_in_org(db, apparatus_id, current_user)

    await log_audit_event(
        db=db,
        event_type="apparatus_photo_uploaded",
        event_category="apparatus",
        severity="info",
        event_data={
            "apparatus_id": str(apparatus.id),
            "document_id": str(document.id),
            "file_type": document.file_type,
            "file_size": document.file_size,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return photo


@router.get("/{apparatus_id}/photos/{photo_id}/file", tags=["Photos"])
async def download_apparatus_photo(
    apparatus_id: str,
    photo_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    Open an uploaded apparatus photo (served inline, for display)

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    apparatus = await _apparatus_in_org(db, apparatus_id, current_user)
    photo = (
        await db.execute(
            select(ApparatusPhoto).where(
                ApparatusPhoto.id == str(photo_id),
                ApparatusPhoto.apparatus_id == str(apparatus.id),
                ApparatusPhoto.organization_id == str(current_user.organization_id),
            )
        )
    ).scalar_one_or_none()
    if photo is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found"
        )
    tz = await resolve_scheduling_timezone(db, current_user.organization_id)
    return await module_documents.serve_document(
        db,
        photo.document_id,
        current_user,
        name_parts=(apparatus.unit_number, photo.title or "Photo"),
        fallback="apparatus-photo",
        day=download_names.local_day(photo.taken_at or photo.uploaded_at, tz),
        inline_images=True,
    )


@router.delete(
    "/{apparatus_id}/photos/{photo_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Photos"],
)
async def delete_apparatus_photo(
    apparatus_id: str,
    photo_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Delete a photo from apparatus. A file uploaded to this vehicle is
    deleted with it; a library document the photo only references is
    unlinked and kept, as is a file another record still links.

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    photo = (
        await db.execute(
            select(ApparatusPhoto).where(
                ApparatusPhoto.id == str(photo_id),
                ApparatusPhoto.apparatus_id == str(apparatus_id),
                ApparatusPhoto.organization_id == str(current_user.organization_id),
            )
        )
    ).scalar_one_or_none()
    if photo is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found"
        )
    if photo.document_id and await _deletes_backing_document(db, photo):
        # The photo row references the document ON DELETE CASCADE.
        await _delete_backing_document(db, photo.document_id, current_user)
    else:
        await ApparatusService(db).delete_photo(
            photo_id=photo_id, organization_id=current_user.organization_id
        )


# ============================================================================
# Document Endpoints
# ============================================================================


@router.get(
    "/{apparatus_id}/documents",
    response_model=list[ApparatusDocumentResponse],
    tags=["Documents"],
)
async def list_apparatus_documents(
    apparatus_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    List documents for an apparatus

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    documents = await service.list_documents(
        organization_id=current_user.organization_id,
        apparatus_id=apparatus_id,
    )
    return documents


@router.post(
    "/{apparatus_id}/documents",
    response_model=ApparatusDocumentResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Documents"],
)
async def create_apparatus_document(
    apparatus_id: str,
    document_data: ApparatusDocumentCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.edit", "apparatus.manage")
    ),
):
    """
    Add a document that is already stored

    **Authentication required**
    **Permissions required:** apparatus.edit or apparatus.manage

    ``file_path`` must be ``document:<id>``. To add a new file, use
    ``POST /apparatus/{apparatus_id}/documents/upload``.
    """
    service = ApparatusService(db)
    apparatus = await _apparatus_in_org(db, apparatus_id, current_user)
    document_data.apparatus_id = str(apparatus.id)
    document_id = await _referenced_document_id(
        db,
        document_data.file_path,
        apparatus,
        current_user,
        _DOCUMENT_TYPE_SUB_FOLDER.get(document_data.document_type.lower()),
    )

    try:
        document = await service.create_document(
            document_data=document_data,
            organization_id=current_user.organization_id,
            uploaded_by=current_user.id,
            document_id=document_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    return document


@router.post(
    "/{apparatus_id}/documents/upload",
    response_model=ApparatusDocumentResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Documents"],
)
async def upload_apparatus_document(
    apparatus_id: str,
    file: UploadFile = File(...),
    title: str = Form(...),
    document_type: str = Form(...),
    description: Optional[str] = Form(None),
    expiration_date: Optional[date] = Form(None),
    document_date: Optional[date] = Form(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.edit", "apparatus.manage")
    ),
):
    """
    Upload a document for an apparatus (registration, manual, inspection...)

    **Authentication required**
    **Permissions required:** apparatus.edit or apparatus.manage

    The file is malware-scanned and filed as a document in the vehicle
    sub-folder its type belongs to.
    """
    details = _form_metadata(
        ApparatusDocumentBase,
        title=title.strip(),
        document_type=document_type.strip().lower(),
        description=description or None,
        expiration_date=expiration_date,
        document_date=document_date,
    )
    apparatus = await _apparatus_in_org(db, apparatus_id, current_user)
    # Before the folder is locked: a HEIC conversion can take 25 seconds.
    prepared = await module_documents.prepare_document_upload(
        db,
        file,
        rules=DOCUMENT_FILE_RULES,
        upload_kind="apparatus_document",
        user=current_user,
    )
    folder = await _filing_folder(
        db,
        apparatus,
        current_user,
        _DOCUMENT_TYPE_SUB_FOLDER.get(details.document_type),
    )
    document = await module_documents.store_as_document(
        db,
        prepared,
        user=current_user,
        folder=folder,
        name=details.title,
        source_type="apparatus_document",
        source_id=str(apparatus.id),
        description=details.description,
    )
    try:
        record = await ApparatusService(db).create_document(
            document_data=ApparatusDocumentCreate(
                **details.model_dump(),
                apparatus_id=str(apparatus.id),
                file_path=f"{SHARED_DOCUMENT_PREFIX}{document.id}",
                file_name=(document.file_name or "document")[:255],
                file_size=document.file_size,
                mime_type=document.file_type,
            ),
            organization_id=current_user.organization_id,
            uploaded_by=current_user.id,
            document_id=str(document.id),
            commit=False,
        )
        await db.commit()
    except Exception:
        await db.rollback()
        await module_documents.discard_file(document)
        raise
    # Past the commit: the document and the record link the file, so a
    # failure from here on must not remove it.
    await db.refresh(record)

    await log_audit_event(
        db=db,
        event_type="apparatus_document_uploaded",
        event_category="apparatus",
        severity="info",
        event_data={
            "apparatus_id": str(apparatus.id),
            "document_id": str(document.id),
            "document_type": details.document_type,
            "file_type": document.file_type,
            "file_size": document.file_size,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return record


@router.get("/{apparatus_id}/documents/{document_id}/file", tags=["Documents"])
async def download_apparatus_document(
    apparatus_id: str,
    document_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    Download an uploaded apparatus document

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    apparatus = await _apparatus_in_org(db, apparatus_id, current_user)
    record = (
        await db.execute(
            select(ApparatusDocument).where(
                ApparatusDocument.id == str(document_id),
                ApparatusDocument.apparatus_id == str(apparatus.id),
                ApparatusDocument.organization_id == str(current_user.organization_id),
            )
        )
    ).scalar_one_or_none()
    if record is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Document not found"
        )
    tz = await resolve_scheduling_timezone(db, current_user.organization_id)
    return await module_documents.serve_document(
        db,
        record.document_id,
        current_user,
        name_parts=(apparatus.unit_number, record.title),
        fallback="apparatus-document",
        day=record.document_date or download_names.local_day(record.uploaded_at, tz),
    )


@router.delete(
    "/{apparatus_id}/documents/{document_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Documents"],
)
async def delete_apparatus_document(
    apparatus_id: str,
    document_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Delete a document from apparatus. A file uploaded to this vehicle is
    deleted with it; a library document the document only references is
    unlinked and kept, as is a file another record still links.

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    record = (
        await db.execute(
            select(ApparatusDocument).where(
                ApparatusDocument.id == str(document_id),
                ApparatusDocument.apparatus_id == str(apparatus_id),
                ApparatusDocument.organization_id == str(current_user.organization_id),
            )
        )
    ).scalar_one_or_none()
    if record is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Document not found"
        )
    if record.document_id and await _deletes_backing_document(db, record):
        await _delete_backing_document(db, record.document_id, current_user)
    else:
        await ApparatusService(db).delete_document(
            document_id=document_id, organization_id=current_user.organization_id
        )


# ============================================================================
# NFPA Compliance Endpoints
# ============================================================================


@router.get(
    "/nfpa-compliance",
    response_model=list[ApparatusNFPAComplianceResponse],
    tags=["NFPA Compliance"],
)
async def list_nfpa_compliance(
    apparatus_id: str | None = Query(None, description="Filter by apparatus"),
    compliance_status: str | None = Query(
        None, description="Filter by status (compliant, non_compliant, pending, exempt)"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    List NFPA compliance records

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    await require_apparatus_nfpa(db, current_user.organization_id)
    service = ApparatusService(db)
    records = await service.list_nfpa_compliance(
        organization_id=current_user.organization_id,
        apparatus_id=apparatus_id,
        compliance_status=compliance_status,
    )
    return records


@router.get(
    "/nfpa-compliance/{compliance_id}",
    response_model=ApparatusNFPAComplianceResponse,
    tags=["NFPA Compliance"],
)
async def get_nfpa_compliance(
    compliance_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    Get a specific NFPA compliance record

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    await require_apparatus_nfpa(db, current_user.organization_id)
    service = ApparatusService(db)
    record = await service.get_nfpa_compliance(
        compliance_id=compliance_id,
        organization_id=current_user.organization_id,
    )

    if not record:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="NFPA compliance record not found",
        )

    return record


@router.post(
    "/nfpa-compliance",
    response_model=ApparatusNFPAComplianceResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["NFPA Compliance"],
)
async def create_nfpa_compliance(
    compliance_data: ApparatusNFPAComplianceCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.edit", "apparatus.manage")
    ),
):
    """
    Create an NFPA compliance record

    **Authentication required**
    **Permissions required:** apparatus.edit or apparatus.manage
    """
    await require_apparatus_nfpa(db, current_user.organization_id)
    service = ApparatusService(db)

    try:
        record = await service.create_nfpa_compliance(
            compliance_data=compliance_data,
            organization_id=current_user.organization_id,
            checked_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    return record


@router.patch(
    "/nfpa-compliance/{compliance_id}",
    response_model=ApparatusNFPAComplianceResponse,
    tags=["NFPA Compliance"],
)
async def update_nfpa_compliance(
    compliance_id: str,
    compliance_data: ApparatusNFPAComplianceUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.edit", "apparatus.manage")
    ),
):
    """
    Update an NFPA compliance record

    **Authentication required**
    **Permissions required:** apparatus.edit or apparatus.manage
    """
    await require_apparatus_nfpa(db, current_user.organization_id)
    service = ApparatusService(db)

    try:
        record = await service.update_nfpa_compliance(
            compliance_id=compliance_id,
            compliance_data=compliance_data,
            organization_id=current_user.organization_id,
            checked_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not record:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="NFPA compliance record not found",
        )

    return record


@router.delete(
    "/nfpa-compliance/{compliance_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["NFPA Compliance"],
)
async def delete_nfpa_compliance(
    compliance_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Delete an NFPA compliance record

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    await require_apparatus_nfpa(db, current_user.organization_id)
    service = ApparatusService(db)

    deleted = await service.delete_nfpa_compliance(
        compliance_id=compliance_id,
        organization_id=current_user.organization_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="NFPA compliance record not found",
        )


@router.get(
    "/nfpa-settings",
    response_model=ApparatusNFPASettingsResponse,
    tags=["NFPA Compliance"],
)
async def get_nfpa_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    Whether this department tracks NFPA apparatus compliance

    Unset follows the organization type: on for fire and combined departments,
    off for EMS-only. Change it with `PATCH /organization/settings`
    (`apparatus.nfpa_compliance_enabled`).

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    enabled, default, choice = await apparatus_nfpa_state(
        db, current_user.organization_id
    )
    return {
        "enabled": enabled,
        "default_for_organization_type": default,
        "explicit_choice": choice,
    }


@router.get(
    "/{apparatus_id}/nfpa-summary",
    response_model=ApparatusNFPASummaryResponse,
    tags=["NFPA Compliance"],
)
async def get_nfpa_summary(
    apparatus_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    NFPA standing for one apparatus: required tests and compliance items

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    await require_apparatus_nfpa(db, current_user.organization_id)
    summary = await ApparatusService(db).get_nfpa_summary(
        apparatus_id, str(current_user.organization_id)
    )
    if summary is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Apparatus not found"
        )
    return summary


# ============================================================================
# Report Config Endpoints
# ============================================================================


@router.get(
    "/report-configs",
    response_model=list[ApparatusReportConfigResponse],
    tags=["Report Configs"],
)
async def list_report_configs(
    is_active: bool | None = Query(None, description="Filter by active status"),
    report_type: str | None = Query(None, description="Filter by report type"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    List report configurations

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    configs = await service.list_report_configs(
        organization_id=current_user.organization_id,
        is_active=is_active,
        report_type=report_type,
    )
    return configs


@router.get(
    "/report-configs/{config_id}",
    response_model=ApparatusReportConfigResponse,
    tags=["Report Configs"],
)
async def get_report_config(
    config_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    Get a specific report config

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    config = await service.get_report_config(
        config_id=config_id,
        organization_id=current_user.organization_id,
    )

    if not config:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Report config not found"
        )

    return config


@router.post(
    "/report-configs",
    response_model=ApparatusReportConfigResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Report Configs"],
)
async def create_report_config(
    config_data: ApparatusReportConfigCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Create a report configuration

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)

    try:
        config = await service.create_report_config(
            config_data=config_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    return config


@router.patch(
    "/report-configs/{config_id}",
    response_model=ApparatusReportConfigResponse,
    tags=["Report Configs"],
)
async def update_report_config(
    config_id: str,
    config_data: ApparatusReportConfigUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Update a report configuration

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)

    try:
        config = await service.update_report_config(
            config_id=config_id,
            config_data=config_data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not config:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Report config not found"
        )

    return config


@router.delete(
    "/report-configs/{config_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Report Configs"],
)
async def delete_report_config(
    config_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Delete a report configuration

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)

    deleted = await service.delete_report_config(
        config_id=config_id,
        organization_id=current_user.organization_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Report config not found"
        )


# ============================================================================
# Service Provider Endpoints
# ============================================================================


@router.get(
    "/service-providers",
    response_model=list[ApparatusServiceProviderResponse],
    tags=["Service Providers"],
)
async def list_service_providers(
    is_active: bool | None = Query(
        True,
        description="Filter by active status. Set to false to see archived providers, or omit for all.",
    ),
    is_preferred: bool | None = Query(None, description="Filter preferred providers"),
    specialty: str | None = Query(None, description="Filter by component specialty"),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    List service providers.

    Defaults to showing only active providers. Pass `is_active=false` to see
    archived providers (for compliance/audit lookups), or omit the parameter
    to see all providers regardless of status.

    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    return await service.list_service_providers(
        organization_id=current_user.organization_id,
        is_active=is_active,
        specialty=specialty,
        is_preferred=is_preferred,
        skip=pagination.skip,
        limit=pagination.limit,
    )


@router.get(
    "/service-providers/{provider_id}",
    response_model=ApparatusServiceProviderResponse,
    tags=["Service Providers"],
)
async def get_service_provider(
    provider_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    Get a specific service provider

    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    provider = await service.get_service_provider(
        provider_id, current_user.organization_id
    )
    if not provider:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Service provider not found"
        )
    return provider


@router.post(
    "/service-providers",
    response_model=ApparatusServiceProviderResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Service Providers"],
)
async def create_service_provider(
    provider_data: ApparatusServiceProviderCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.edit", "apparatus.manage")
    ),
):
    """
    Create a service provider

    **Permissions required:** apparatus.edit or apparatus.manage
    """
    service = ApparatusService(db)
    try:
        return await service.create_service_provider(
            provider_data=provider_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )


@router.patch(
    "/service-providers/{provider_id}",
    response_model=ApparatusServiceProviderResponse,
    tags=["Service Providers"],
)
async def update_service_provider(
    provider_id: str,
    provider_data: ApparatusServiceProviderUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.edit", "apparatus.manage")
    ),
):
    """
    Update a service provider

    **Permissions required:** apparatus.edit or apparatus.manage
    """
    service = ApparatusService(db)
    try:
        provider = await service.update_service_provider(
            provider_id, provider_data, current_user.organization_id
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    if not provider:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Service provider not found"
        )
    return provider


@router.post(
    "/service-providers/{provider_id}/archive",
    response_model=ApparatusServiceProviderResponse,
    tags=["Service Providers"],
)
async def archive_service_provider(
    provider_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Archive a service provider (soft-delete).

    Service providers are never permanently deleted so their records remain
    available for historical compliance checks and audit trails.

    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)
    provider = await service.archive_service_provider(
        provider_id, current_user.organization_id, current_user.id
    )
    if not provider:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Service provider not found"
        )
    return provider


@router.post(
    "/service-providers/{provider_id}/restore",
    response_model=ApparatusServiceProviderResponse,
    tags=["Service Providers"],
)
async def restore_service_provider(
    provider_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Restore an archived service provider back to active status.

    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)
    provider = await service.restore_service_provider(
        provider_id, current_user.organization_id
    )
    if not provider:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Service provider not found"
        )
    return provider


# ============================================================================
# Component Endpoints
# ============================================================================


@router.get(
    "/components", response_model=list[ApparatusComponentResponse], tags=["Components"]
)
async def list_components(
    apparatus_id: str | None = Query(None, description="Filter by apparatus"),
    component_type: str | None = Query(None, description="Filter by component type"),
    is_active: bool | None = Query(True, description="Filter by active status"),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    List apparatus components

    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    return await service.list_components(
        organization_id=current_user.organization_id,
        apparatus_id=apparatus_id,
        component_type=component_type,
        is_active=is_active,
        skip=pagination.skip,
        limit=pagination.limit,
    )


@router.get(
    "/components/{component_id}",
    response_model=ApparatusComponentResponse,
    tags=["Components"],
)
async def get_component(
    component_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    Get a specific component

    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    component = await service.get_component(component_id, current_user.organization_id)
    if not component:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Component not found"
        )
    return component


@router.post(
    "/components",
    response_model=ApparatusComponentResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Components"],
)
async def create_component(
    component_data: ApparatusComponentCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.edit", "apparatus.manage")
    ),
):
    """
    Create a component on an apparatus

    **Permissions required:** apparatus.edit or apparatus.manage
    """
    service = ApparatusService(db)
    try:
        return await service.create_component(
            component_data=component_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )


@router.patch(
    "/components/{component_id}",
    response_model=ApparatusComponentResponse,
    tags=["Components"],
)
async def update_component(
    component_id: str,
    component_data: ApparatusComponentUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.edit", "apparatus.manage")
    ),
):
    """
    Update a component

    **Permissions required:** apparatus.edit or apparatus.manage
    """
    service = ApparatusService(db)
    try:
        component = await service.update_component(
            component_id, component_data, current_user.organization_id
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    if not component:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Component not found"
        )
    return component


@router.delete(
    "/components/{component_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Components"],
)
async def delete_component(
    component_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Archive a component (soft-delete)

    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)
    if not await service.delete_component(
        component_id,
        current_user.organization_id,
        archived_by=current_user.id,
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Component not found"
        )


@router.post(
    "/components/{component_id}/restore",
    response_model=ApparatusComponentResponse,
    tags=["Components"],
)
async def restore_component(
    component_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Restore an archived component back to active status.

    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)
    component = await service.restore_component(
        component_id, current_user.organization_id
    )
    if not component:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Component not found"
        )
    return component


# ============================================================================
# Component Note Endpoints
# ============================================================================


@router.get(
    "/component-notes",
    response_model=list[ApparatusComponentNoteResponse],
    tags=["Component Notes"],
)
async def list_component_notes(
    apparatus_id: str | None = Query(None, description="Filter by apparatus"),
    component_id: str | None = Query(None, description="Filter by component"),
    note_status: str | None = Query(
        None, description="Filter by status (open, in_progress, resolved, deferred)"
    ),
    severity: str | None = Query(None, description="Filter by severity"),
    note_type: str | None = Query(None, description="Filter by note type"),
    service_provider_id: str | None = Query(
        None, description="Filter by service provider"
    ),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    List component notes with filtering

    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    return await service.list_component_notes(
        organization_id=current_user.organization_id,
        apparatus_id=apparatus_id,
        component_id=component_id,
        note_status=note_status,
        severity=severity,
        note_type=note_type,
        service_provider_id=service_provider_id,
        skip=pagination.skip,
        limit=pagination.limit,
    )


@router.get(
    "/component-notes/{note_id}",
    response_model=ApparatusComponentNoteResponse,
    tags=["Component Notes"],
)
async def get_component_note(
    note_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    Get a specific component note

    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    note = await service.get_component_note(note_id, current_user.organization_id)
    if not note:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Component note not found"
        )
    return note


@router.post(
    "/component-notes",
    response_model=ApparatusComponentNoteResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Component Notes"],
)
async def create_component_note(
    note_data: ApparatusComponentNoteCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "apparatus.maintenance", "apparatus.edit", "apparatus.manage"
        )
    ),
):
    """
    Create a component note (observation, issue, repair record, etc.)

    **Permissions required:** apparatus.maintenance, apparatus.edit, or apparatus.manage
    """
    service = ApparatusService(db)
    try:
        return await service.create_component_note(
            note_data=note_data,
            organization_id=current_user.organization_id,
            created_by=current_user.id,
            reported_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )


@router.patch(
    "/component-notes/{note_id}",
    response_model=ApparatusComponentNoteResponse,
    tags=["Component Notes"],
)
async def update_component_note(
    note_id: str,
    note_data: ApparatusComponentNoteUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "apparatus.maintenance", "apparatus.edit", "apparatus.manage"
        )
    ),
):
    """
    Update a component note

    **Permissions required:** apparatus.maintenance, apparatus.edit, or apparatus.manage
    """
    service = ApparatusService(db)
    try:
        note = await service.update_component_note(
            note_id=note_id,
            note_data=note_data,
            organization_id=current_user.organization_id,
            resolved_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    if not note:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Component note not found"
        )
    return note


@router.delete(
    "/component-notes/{note_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Component Notes"],
)
async def delete_component_note(
    note_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Delete a component note

    **Permissions required:** apparatus.manage
    """
    service = ApparatusService(db)
    if not await service.delete_component_note(note_id, current_user.organization_id):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Component note not found"
        )


# ============================================================================
# Service Report Generation
# ============================================================================


@router.get(
    "/{apparatus_id}/service-report",
    response_model=ApparatusServiceReport,
    tags=["Service Reports"],
)
async def generate_service_report(
    apparatus_id: str,
    component_ids: str | None = Query(
        None, description="Comma-separated component IDs to scope the report"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    Generate a service report for an apparatus.

    Returns a compiled document with the apparatus details, component breakdown,
    open issues, recent maintenance history, and relevant service providers.

    Optionally scope to specific components (e.g., just the pump area)
    by passing comma-separated component IDs.

    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)

    parsed_ids = None
    if component_ids:
        parsed_ids = [cid.strip() for cid in component_ids.split(",") if cid.strip()]

    try:
        return await service.generate_service_report(
            apparatus_id=apparatus_id,
            organization_id=current_user.organization_id,
            component_ids=parsed_ids,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )


# ============================================================================
# Apparatus Folder Endpoints (Document Management Integration)
# ============================================================================


@router.get(
    "/{apparatus_id}/folders",
    response_model=FoldersListResponse,
    tags=["Apparatus Folders"],
)
async def get_apparatus_folders(
    apparatus_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    Get the hierarchical folder structure for an apparatus.

    Auto-creates the folder tree on first access:
      Apparatus Files/
        └── <unit_number>/
            ├── Photos/
            ├── Registration & Insurance/
            ├── Maintenance Records/
            ├── Inspection & Compliance/
            └── Manuals & References/

    **Permissions required:** apparatus.view or apparatus.manage
    """
    apparatus_service = ApparatusService(db)
    apparatus = await apparatus_service.get_apparatus(
        apparatus_id=apparatus_id,
        organization_id=current_user.organization_id,
        include_relations=False,
    )
    if not apparatus:
        raise HTTPException(status_code=404, detail="Apparatus not found")

    docs_service = DocumentsService(db)
    await docs_service.ensure_apparatus_folder(
        organization_id=current_user.organization_id,
        apparatus_id=apparatus_id,
        apparatus_unit_number=apparatus.unit_number,
    )
    await db.commit()

    sub_folders = await docs_service.get_apparatus_sub_folders(
        organization_id=current_user.organization_id,
        apparatus_id=apparatus_id,
        current_user=current_user,
    )

    return {
        "folders": [
            {
                **{c.key: getattr(f, c.key) for c in f.__table__.columns},
                "document_count": getattr(f, "document_count", 0),
            }
            for f in sub_folders
        ],
        "total": len(sub_folders),
    }


# ============================================================================
# EVOC Level Endpoints
# ============================================================================


@router.get(
    "/evoc-levels",
    response_model=list[EvocLevelResponse],
    tags=["EVOC Levels"],
)
async def list_evoc_levels(
    active_only: bool = Query(True, description="Only show active levels"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    List EVOC certification levels for the organization

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = EvocLevelService(db)

    # Auto-seed the standard EVOC 1-4 ladder if the org has none yet. Without
    # levels on file, apparatus carry no EVOC requirement and the driver
    # qualification checks silently pass everyone.
    try:
        seeded = await service.seed_defaults(current_user.organization_id)
        if seeded:
            await db.commit()
    except IntegrityError:
        # Two first-reads raced (two tabs, or a page issuing parallel loads)
        # and both passed the empty-ladder check. The unique index on
        # (organization_id, level_number) settles it; keep the winner's rows
        # rather than turning an org's very first read into a 500.
        await db.rollback()

    return await service.list_levels(
        organization_id=current_user.organization_id,
        active_only=active_only,
    )


@router.post(
    "/evoc-levels",
    response_model=EvocLevelResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["EVOC Levels"],
)
async def create_evoc_level(
    data: EvocLevelCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Create an EVOC certification level

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = EvocLevelService(db)
    try:
        return await service.create_level(
            data=data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )


@router.get(
    "/evoc-levels/{level_id}",
    response_model=EvocLevelResponse,
    tags=["EVOC Levels"],
)
async def get_evoc_level(
    level_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    Get a specific EVOC level

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = EvocLevelService(db)
    level = await service.get_level(
        level_id=level_id,
        organization_id=current_user.organization_id,
    )
    if not level:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="EVOC level not found",
        )
    return level


@router.patch(
    "/evoc-levels/{level_id}",
    response_model=EvocLevelResponse,
    tags=["EVOC Levels"],
)
async def update_evoc_level(
    level_id: str,
    data: EvocLevelUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Update an EVOC certification level

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = EvocLevelService(db)
    try:
        level = await service.update_level(
            level_id=level_id,
            data=data,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )

    if not level:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="EVOC level not found",
        )
    return level


@router.delete(
    "/evoc-levels/{level_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["EVOC Levels"],
)
async def delete_evoc_level(
    level_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Delete an EVOC certification level

    **Authentication required**
    **Permissions required:** apparatus.manage
    """
    service = EvocLevelService(db)
    try:
        deleted = await service.delete_level(
            level_id=level_id,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="EVOC level not found",
        )


@router.get(
    "/evoc-check/{apparatus_id}/{user_id}",
    tags=["EVOC Levels"],
)
async def check_evoc_eligibility(
    apparatus_id: str,
    user_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "scheduling.view")
    ),
):
    """
    Check if a user meets the EVOC requirement for an apparatus.

    Returns eligibility status and any warning messages.

    **Authentication required**
    **Permissions required:** apparatus.view or scheduling.view
    """
    service = EvocLevelService(db)
    result = await service.check_driver_evoc_eligibility(
        user_id=user_id,
        apparatus_id=apparatus_id,
        organization_id=current_user.organization_id,
    )
    return {
        "eligible": result["eligible"],
        "warning": result["warning"],
        "requiredLevel": (
            {
                "id": result["required_level"].id,
                "levelNumber": result["required_level"].level_number,
                "name": result["required_level"].name,
            }
            if result["required_level"]
            else None
        ),
        "userLevel": (
            {
                "id": result["user_level"].id,
                "levelNumber": result["user_level"].level_number,
                "name": result["user_level"].name,
            }
            if result["user_level"]
            else None
        ),
    }


# ============================================================================
# Driver Qualification Exceptions
# ============================================================================


def _exception_to_response(exc) -> DriverExceptionResponse:
    """Flatten the eager-loaded relationships into displayable names."""
    return DriverExceptionResponse(
        id=exc.id,
        organization_id=exc.organization_id,
        user_id=exc.user_id,
        user_name=exc.user.display_name if exc.user else None,
        apparatus_id=exc.apparatus_id,
        apparatus_unit_number=(exc.apparatus.unit_number if exc.apparatus else None),
        reason=(exc.reason.value if hasattr(exc.reason, "value") else str(exc.reason)),
        justification=exc.justification,
        restrictions=exc.restrictions,
        valid_from=exc.valid_from,
        valid_until=exc.valid_until,
        status=(exc.status.value if hasattr(exc.status, "value") else str(exc.status)),
        requested_by=exc.requested_by,
        requested_by_name=(exc.requester.display_name if exc.requester else None),
        requested_at=exc.requested_at,
        reviewed_by=exc.reviewed_by,
        reviewed_by_name=(exc.reviewer.display_name if exc.reviewer else None),
        reviewed_at=exc.reviewed_at,
        review_notes=exc.review_notes,
    )


@router.get(
    "/driver-exceptions",
    response_model=list[DriverExceptionResponse],
    tags=["Driver Exceptions"],
)
async def list_driver_exceptions(
    status_filter: str | None = Query(
        None, alias="status", description="pending, approved, denied, or revoked"
    ),
    user_id: str | None = Query(None, description="Filter by member"),
    include_expired: bool = Query(
        False, description="Include exceptions whose window has closed"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "apparatus.view",
            "apparatus.manage",
            "scheduling.view",
            "scheduling.manage",
        )
    ),
):
    """
    List driver qualification exceptions for the organization.

    ``scheduling.view`` is accepted because the Qualifications page that hosts
    this list is itself reachable on that grant — gating the tab's data more
    tightly than its page just produced a 403 toast for the members it was
    meant to inform.

    **Permissions required:** apparatus.view, apparatus.manage,
    scheduling.view, or scheduling.manage
    """
    service = DriverExceptionService(db)
    exceptions = await service.list_exceptions(
        organization_id=current_user.organization_id,
        status=status_filter,
        user_id=user_id,
        include_expired=include_expired,
    )
    return [_exception_to_response(exc) for exc in exceptions]


@router.get(
    "/driver-exceptions/approvers",
    response_model=list[DriverExceptionApprover],
    tags=["Driver Exceptions"],
)
async def list_driver_exception_approvers(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    List the members who can approve a driver qualification exception.

    Readable by any member: someone blocked from the driver seat needs to know
    who to ask, and this returns only names and ranks — org-chart information,
    not contact details.

    **Authentication required**
    """
    service = DriverExceptionService(db)
    approvers = await service.list_approvers(current_user.organization_id)
    return [DriverExceptionApprover(**approver) for approver in approvers]


@router.post(
    "/driver-exceptions",
    response_model=DriverExceptionResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Driver Exceptions"],
)
async def request_driver_exception(
    data: DriverExceptionCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("scheduling.assign", "scheduling.manage", "apparatus.manage")
    ),
):
    """
    Request an exception to the EVOC driving requirement.

    Creates a **pending** request only — it confers nothing until a chief
    approves it, and the approver must be someone other than the requester.

    **Permissions required:** scheduling.assign, scheduling.manage, or
    apparatus.manage
    """
    service = DriverExceptionService(db)
    try:
        exception = await service.request_exception(
            organization_id=current_user.organization_id,
            requested_by=str(current_user.id),
            data=data.model_dump(),
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )

    await log_audit_event(
        db=db,
        event_type="driver_exception_requested",
        event_category="apparatus",
        severity="info",
        event_data={
            "exception_id": str(exception.id),
            "subject_user_id": str(exception.user_id),
            "apparatus_id": str(exception.apparatus_id or ""),
            "reason": data.reason,
            "valid_from": data.valid_from.isoformat(),
            "valid_until": data.valid_until.isoformat(),
        },
        user_id=str(current_user.id),
    )

    refreshed = await service.get_exception(
        str(exception.id), current_user.organization_id
    )
    return _exception_to_response(refreshed or exception)


@router.post(
    "/driver-exceptions/{exception_id}/review",
    response_model=DriverExceptionResponse,
    tags=["Driver Exceptions"],
)
async def review_driver_exception(
    exception_id: str,
    data: DriverExceptionReview,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.approve_driver_exception")
    ),
):
    """
    Approve or deny a pending driver qualification exception.

    Approving puts a member without the required EVOC certification behind the
    wheel, so this is gated on a chief-level permission and refuses when the
    reviewer is the requester or the member the exception is for.

    **Permissions required:** apparatus.approve_driver_exception
    """
    service = DriverExceptionService(db)
    try:
        exception = await service.review_exception(
            exception_id=exception_id,
            organization_id=current_user.organization_id,
            reviewer_id=str(current_user.id),
            approve=data.approve,
            review_notes=data.review_notes,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )

    await log_audit_event(
        db=db,
        event_type=(
            "driver_exception_approved" if data.approve else "driver_exception_denied"
        ),
        event_category="apparatus",
        severity="warning" if data.approve else "info",
        event_data={
            "exception_id": str(exception.id),
            "subject_user_id": str(exception.user_id),
            "apparatus_id": str(exception.apparatus_id or ""),
            "valid_from": exception.valid_from.isoformat(),
            "valid_until": exception.valid_until.isoformat(),
            "requested_by": str(exception.requested_by or ""),
        },
        user_id=str(current_user.id),
    )

    refreshed = await service.get_exception(
        str(exception.id), current_user.organization_id
    )
    return _exception_to_response(refreshed or exception)


@router.post(
    "/driver-exceptions/{exception_id}/revoke",
    response_model=DriverExceptionResponse,
    tags=["Driver Exceptions"],
)
async def revoke_driver_exception(
    exception_id: str,
    data: DriverExceptionRevoke,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.approve_driver_exception")
    ),
):
    """
    Withdraw an approved exception before its end date.

    **Permissions required:** apparatus.approve_driver_exception
    """
    service = DriverExceptionService(db)
    try:
        exception = await service.revoke_exception(
            exception_id=exception_id,
            organization_id=current_user.organization_id,
            reviewer_id=str(current_user.id),
            review_notes=data.review_notes,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=safe_error_detail(e),
        )

    await log_audit_event(
        db=db,
        event_type="driver_exception_revoked",
        event_category="apparatus",
        severity="info",
        event_data={
            "exception_id": str(exception.id),
            "subject_user_id": str(exception.user_id),
            "apparatus_id": str(exception.apparatus_id or ""),
        },
        user_id=str(current_user.id),
    )

    refreshed = await service.get_exception(
        str(exception.id), current_user.organization_id
    )
    return _exception_to_response(refreshed or exception)


# ============================================================================
# Single-Apparatus Endpoints (by id)
#
# Registered last on purpose. FastAPI matches routes in declaration order, so
# a single-segment "/{apparatus_id}" declared above the literal paths swallows
# every one of them: GET /apparatus/maintenance-types resolved here with
# apparatus_id="maintenance-types" and 404'd as "Apparatus not found", taking
# maintenance, fuel-logs, equipment, operators, nfpa-compliance, components,
# component-notes, service-providers, report-configs, custom-fields and
# evoc-levels down with it — the whole apparatus detail read API. Keep these
# handlers below every literal route in this file.
# ============================================================================


@router.get("/{apparatus_id}", response_model=ApparatusResponse, tags=["Apparatus"])
async def get_apparatus(
    apparatus_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.view", "apparatus.manage")
    ),
):
    """
    Get a specific apparatus by ID

    **Authentication required**
    **Permissions required:** apparatus.view or apparatus.manage
    """
    service = ApparatusService(db)
    apparatus = await service.get_apparatus(
        apparatus_id=apparatus_id,
        organization_id=current_user.organization_id,
    )

    if not apparatus:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Apparatus not found"
        )

    return apparatus


@router.patch("/{apparatus_id}", response_model=ApparatusResponse, tags=["Apparatus"])
async def update_apparatus(
    apparatus_id: str,
    apparatus_data: ApparatusUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("apparatus.edit", "apparatus.manage")
    ),
):
    """
    Update an apparatus

    **Authentication required**
    **Permissions required:** apparatus.edit or apparatus.manage
    """
    service = ApparatusService(db)

    try:
        apparatus = await service.update_apparatus(
            apparatus_id=apparatus_id,
            apparatus_data=apparatus_data,
            organization_id=current_user.organization_id,
            updated_by=current_user.id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not apparatus:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Apparatus not found"
        )

    # Reload with relations
    apparatus = await service.get_apparatus(
        apparatus_id=apparatus.id,
        organization_id=current_user.organization_id,
    )

    return apparatus


@router.delete(
    "/{apparatus_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["Apparatus"]
)
async def delete_apparatus(
    apparatus_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("apparatus.manage")),
):
    """
    Delete apparatus permanently

    **Authentication required**
    **Permissions required:** apparatus.manage

    **Warning:** This permanently deletes the apparatus and all related records.
    Consider using archive instead for historical tracking.

    **Note:** Cannot delete apparatus that a shift template, shift, pre-work
    session, equipment check or call response still names; archive it instead.
    """
    service = ApparatusService(db)

    try:
        deleted = await service.delete_apparatus(
            apparatus_id=apparatus_id,
            organization_id=current_user.organization_id,
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Apparatus not found"
        )


# ============================================================================
# Custom Field Endpoints
# ============================================================================
