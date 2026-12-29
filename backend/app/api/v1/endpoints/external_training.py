"""
External Training Integration API Endpoints

Endpoints for managing external training providers (Vector Solutions, Target Solutions, etc.)
and syncing training records from external platforms.
"""

from datetime import date, datetime, timezone
from uuid import UUID

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    HTTPException,
    Query,
    UploadFile,
    status,
)
from loguru import logger
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permission
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.security import encrypt_data
from app.core.utils import safe_error_detail
from app.models.training import (
    ExternalCategoryMapping,
    ExternalCourseMapping,
    ExternalProviderType,
    ExternalTrainingImport,
    ExternalTrainingProvider,
    ExternalTrainingSyncLog,
    ExternalUserMapping,
    SyncStatus,
    TrainingCategory,
    TrainingCourse,
)
from app.models.user import User
from app.schemas.training import (
    BulkImportRequest,
    BulkImportResponse,
    ExternalCategoryMappingResponse,
    ExternalCategoryMappingUpdate,
    ExternalCourseMappingResponse,
    ExternalCourseMappingUpdate,
    ExternalTrainingImportResponse,
    ExternalTrainingProviderCreate,
    ExternalTrainingProviderResponse,
    ExternalTrainingProviderUpdate,
    ExternalTrainingSyncLogResponse,
    ExternalUserMappingResponse,
    ExternalUserMappingUpdate,
    ImportMatchedResponse,
    ImportRecordRequest,
    ReportUploadResponse,
    SyncRequest,
    SyncResponse,
)
from app.schemas.training import SyncStatus as SyncStatusEnum
from app.schemas.training import TestConnectionResponse
from app.services.external_course_mapping import (
    apply_course_mapping,
    completion_counts,
    load_suggestion_candidates,
)
from app.services.external_training_service import (
    SYNC_STALE_AFTER,
    ExternalTrainingSyncService,
)
from app.services.upload_scanning import reject_if_malicious
from app.utils.counted import counted
from app.utils.email_providers import REDACTED_SECRET
from app.utils.member_names import format_legal_name
from app.utils.model_updates import apply_updates
from app.utils.org_locks import SIGNUP_MATCHING, lock_organization_scope
from app.utils.org_scoping import is_in_org
from app.utils.upload_limits import read_upload_limited
from app.utils.url_validator import validate_integration_url

router = APIRouter()


async def _verify_user_in_org(
    db: AsyncSession, user_id: str, organization_id: str
) -> bool:
    """Tenant-isolation check for import targets: the user_id on an import
    request (or a stored user mapping) is attacker-influenceable, so a
    training record must never be attached to a user outside the caller's
    organization.
    """
    result = await db.execute(
        select(User.id).where(
            User.id == str(user_id),
            User.organization_id == str(organization_id),
        )
    )
    return result.scalar_one_or_none() is not None


async def _mapped_member_details(
    db: AsyncSession, user_id: str, organization_id: str
) -> tuple[str | None, str | None]:
    """The mapped member's display name and email, org-scoped.

    ``User.full_name`` is a Python property, not a column, so it cannot be
    selected: ``select(User.full_name, ...)`` raised ArgumentError, which made
    both user-mapping endpoints answer 500 the moment any mapping had a member
    — the whole Users list on the Mappings screen came back empty after the
    first email auto-match. The legal name is used, as on the rest of this
    screen's training-record paths.
    """
    row = (
        await db.execute(
            select(User.first_name, User.last_name, User.email).where(
                User.id == user_id,
                User.organization_id == organization_id,
            )
        )
    ).one_or_none()
    if row is None:
        return None, None
    return format_legal_name(row.first_name, row.last_name) or None, row.email


async def _apply_user_mapping(
    db: AsyncSession,
    mapping: ExternalUserMapping,
    internal_user_id: str | None,
    mapped_by: str,
) -> None:
    """Point an external user at a member (or at nobody) and carry the
    provider's not-yet-imported records for that user along with it.

    Sync attaches a waiting record to a member only when the provider sends
    that record again, and a record older than the provider's lookback never
    comes back — so without this, mapping a member by hand would leave their
    older completions stranded with no member. Records already imported keep
    the member they were imported to; a training record exists for them.
    ``internal_user_id`` must already be validated as in-org by the caller.
    """
    mapping.internal_user_id = internal_user_id
    mapping.is_mapped = internal_user_id is not None
    mapping.auto_mapped = False
    mapping.mapped_by = mapped_by
    await db.execute(
        update(ExternalTrainingImport)
        .where(
            ExternalTrainingImport.provider_id == mapping.provider_id,
            ExternalTrainingImport.organization_id == mapping.organization_id,
            ExternalTrainingImport.external_user_id == mapping.external_user_id,
            ExternalTrainingImport.import_status != "imported",
        )
        .values(user_id=internal_user_id)
        .execution_options(synchronize_session=False)
    )


# ============================================
# External Training Providers
# ============================================


@router.get("/providers", response_model=list[ExternalTrainingProviderResponse])
async def list_providers(
    active_only: bool = True,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    List all external training providers for the organization.

    **Authentication required**
    **Requires permission: training.manage**
    """
    query = select(ExternalTrainingProvider).where(
        ExternalTrainingProvider.organization_id == current_user.organization_id
    )

    if active_only:
        query = query.where(ExternalTrainingProvider.active.is_(True))

    query = query.order_by(ExternalTrainingProvider.name)

    result = await db.execute(query)
    return result.scalars().all()


@router.post(
    "/providers",
    response_model=ExternalTrainingProviderResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_provider(
    provider: ExternalTrainingProviderCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Create a new external training provider configuration.

    **Authentication required**
    **Requires permission: training.manage**
    """
    # SSRF guard: the base URL is fetched server-side during syncs, so it
    # must be a public HTTPS endpoint (no private IPs / metadata hosts).
    if provider.api_base_url:
        try:
            validate_integration_url(provider.api_base_url)
        except ValueError as e:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid API base URL: {e}",
            )

    # TR-6: a client-supplied default_category_id must be an in-org training
    # category — it's used at sync time to attribute imported records, so a
    # foreign id would mis-attribute records to another org's category.
    if provider.default_category_id and not await is_in_org(
        db,
        TrainingCategory,
        str(provider.default_category_id),
        current_user.organization_id,
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Default category not found",
        )

    # Encrypt sensitive credentials before storing
    new_provider = ExternalTrainingProvider(
        organization_id=current_user.organization_id,
        created_by=current_user.id,
        name=provider.name,
        provider_type=provider.provider_type,
        description=provider.description,
        api_base_url=provider.api_base_url,
        api_key=encrypt_data(provider.api_key) if provider.api_key else None,
        api_secret=encrypt_data(provider.api_secret) if provider.api_secret else None,
        client_id=provider.client_id,
        client_secret=(
            encrypt_data(provider.client_secret) if provider.client_secret else None
        ),
        auth_type=provider.auth_type,
        config=(
            provider.config.model_dump(exclude_none=True) if provider.config else None
        ),
        auto_sync_enabled=provider.auto_sync_enabled,
        sync_interval_hours=provider.sync_interval_hours,
        default_category_id=(
            str(provider.default_category_id) if provider.default_category_id else None
        ),
    )

    db.add(new_provider)
    await db.commit()
    await db.refresh(new_provider)

    await log_audit_event(
        db=db,
        event_type="external_training_created",
        event_category="training",
        severity="info",
        event_data={
            "provider_id": str(new_provider.id),
            "provider_name": new_provider.name,
            "provider_type": new_provider.provider_type,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return new_provider


@router.get("/providers/{provider_id}", response_model=ExternalTrainingProviderResponse)
async def get_provider(
    provider_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Get details of a specific external training provider.

    **Authentication required**
    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(ExternalTrainingProvider)
        .where(ExternalTrainingProvider.id == str(provider_id))
        .where(ExternalTrainingProvider.organization_id == current_user.organization_id)
    )
    provider = result.scalar_one_or_none()

    if not provider:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Provider not found"
        )

    return provider


@router.patch(
    "/providers/{provider_id}", response_model=ExternalTrainingProviderResponse
)
async def update_provider(
    provider_id: UUID,
    provider_update: ExternalTrainingProviderUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Update an external training provider configuration.

    **Authentication required**
    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(ExternalTrainingProvider)
        .where(ExternalTrainingProvider.id == str(provider_id))
        .where(ExternalTrainingProvider.organization_id == current_user.organization_id)
    )
    provider = result.scalar_one_or_none()

    if not provider:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Provider not found"
        )

    # Update fields
    update_data = provider_update.model_dump(exclude_unset=True)

    # SSRF guard: same validation as create_provider
    if update_data.get("api_base_url"):
        try:
            validate_integration_url(update_data["api_base_url"])
        except ValueError as e:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid API base URL: {e}",
            )

    # Handle config separately
    if "config" in update_data and update_data["config"]:
        # A setting sent as null is one with no value: the sync falls back to
        # the provider's default for it.
        new_config = {k: v for k, v in update_data["config"].items() if v is not None}
        # SEC: GET responses redact every additional_headers value to
        # REDACTED_SECRET (schemas/training.py ExternalTrainingProviderResponse),
        # so a load-edit-save UI round-trips the marker for any header the
        # caller didn't touch. Without this, that PATCH would overwrite the
        # real stored header value with the literal marker string, silently
        # destroying it — the same shape OrganizationService.update_settings
        # already guards for email/file-storage/auth secrets.
        new_headers = new_config.get("additional_headers")
        if isinstance(new_headers, dict):
            existing_config = provider.config or {}
            existing_headers = (
                existing_config.get("additional_headers", {})
                if isinstance(existing_config, dict)
                else {}
            )
            for key, val in new_headers.items():
                if val == REDACTED_SECRET:
                    new_headers[key] = existing_headers.get(key)
        update_data["config"] = new_config

    # Handle UUID conversion
    if "default_category_id" in update_data:
        update_data["default_category_id"] = (
            str(update_data["default_category_id"])
            if update_data["default_category_id"]
            else None
        )
        # TR-6: validate a (re)set default_category_id is in-org.
        if update_data["default_category_id"] and not await is_in_org(
            db,
            TrainingCategory,
            update_data["default_category_id"],
            current_user.organization_id,
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Default category not found",
            )

    # Decided against the stored values, before they are overwritten. The edit
    # form sends api_base_url on every save, so resetting on the key's mere
    # presence un-verified the provider whenever an officer changed its
    # schedule, and the auto-sync task (which requires connection_verified)
    # then skipped it with nothing on screen to say why. A secret counts as a
    # change when one is supplied (the form sends one only when it was typed,
    # and the stored value is ciphertext) or when a stored one is cleared.
    connection_changed = any(
        update_data.get(k) != getattr(provider, k)
        for k in ("api_base_url", "client_id", "auth_type")
        if k in update_data
    ) or any(
        update_data[k] or getattr(provider, k)
        for k in ("api_key", "api_secret", "client_secret")
        if k in update_data
    )

    # Encrypt sensitive credential fields before storing
    _secret_fields = ("api_key", "api_secret", "client_secret")
    for field in _secret_fields:
        if field in update_data and update_data[field]:
            update_data[field] = encrypt_data(update_data[field])

    ALLOWED_PROVIDER_FIELDS = {
        "name",
        "description",
        "api_base_url",
        "api_key",
        "api_secret",
        "client_id",
        "client_secret",
        "auth_type",
        "config",
        "auto_sync_enabled",
        "sync_interval_hours",
        "default_category_id",
        "active",
    }
    try:
        apply_updates(
            provider,
            {k: v for k, v in update_data.items() if k in ALLOWED_PROVIDER_FIELDS},
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    if connection_changed:
        provider.connection_verified = False
        provider.connection_error = None

    await db.commit()
    await db.refresh(provider)

    # Which fields, never their values: some of them are credentials.
    await log_audit_event(
        db=db,
        event_type="external_training_provider_updated",
        event_category="training",
        severity="info",
        event_data={
            "provider_id": str(provider.id),
            "provider_name": provider.name,
            "changed_fields": sorted(update_data),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return provider


@router.delete("/providers/{provider_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_provider(
    provider_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Delete an external training provider (soft delete).

    **Authentication required**
    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(ExternalTrainingProvider)
        .where(ExternalTrainingProvider.id == str(provider_id))
        .where(ExternalTrainingProvider.organization_id == current_user.organization_id)
    )
    provider = result.scalar_one_or_none()

    if not provider:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Provider not found"
        )

    provider.active = False
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="external_training_provider_deactivated",
        event_category="training",
        severity="warning",
        event_data={
            "provider_id": str(provider.id),
            "provider_name": provider.name,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.post("/providers/{provider_id}/test", response_model=TestConnectionResponse)
async def test_provider_connection(
    provider_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Test the connection to an external training provider.

    **Authentication required**
    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(ExternalTrainingProvider)
        .where(ExternalTrainingProvider.id == str(provider_id))
        .where(ExternalTrainingProvider.organization_id == current_user.organization_id)
    )
    provider = result.scalar_one_or_none()

    if not provider:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Provider not found"
        )

    # Use the sync service to test the connection
    sync_service = ExternalTrainingSyncService(db)

    try:
        success, message = await sync_service.test_connection(provider)

        # Update provider status
        provider.connection_verified = success
        provider.last_connection_test = datetime.now(timezone.utc)
        provider.connection_error = None if success else message
        await db.commit()

        return TestConnectionResponse(
            success=success,
            message=message,
            details={"provider_type": provider.provider_type.value},
        )

    except Exception as e:
        logger.exception(f"Connection test failed for provider {provider_id}")
        provider.connection_verified = False
        provider.last_connection_test = datetime.now(timezone.utc)
        # connection_error is shown back to admins in the UI — sanitize so
        # upstream response fragments / internal paths never reach the client
        provider.connection_error = safe_error_detail(e)
        await db.commit()

        return TestConnectionResponse(
            success=False,
            message="Connection test failed. Check provider credentials and URL.",
            details=None,
        )
    finally:
        await sync_service.close()


# ============================================
# Sync Operations
# ============================================


async def perform_sync_task(
    provider_id: str,
    sync_type: str,
    from_date: date | None,
    to_date: date | None,
    user_id: str | None,
    organization_id: str,
):
    """
    Background task to perform the actual sync operation.
    This runs outside the request lifecycle.
    """
    from app.core.database import async_session_factory

    logger.info(f"Starting background sync for provider {provider_id}")

    async with async_session_factory() as db:
        try:
            # Get provider
            result = await db.execute(
                select(ExternalTrainingProvider).where(
                    ExternalTrainingProvider.id == str(provider_id)
                )
            )
            provider = result.scalar_one_or_none()

            if not provider:
                logger.error(f"Provider {provider_id} not found for sync")
                return

            # Run the sync
            sync_service = ExternalTrainingSyncService(db)
            try:
                sync_log = await sync_service.sync_training_records(
                    provider=provider,
                    sync_type=sync_type,
                    from_date=from_date,
                    to_date=to_date,
                    user_id=user_id,
                )
                logger.info(
                    f"Sync completed for provider {provider_id}: "
                    f"fetched={sync_log.records_fetched}, "
                    f"imported={sync_log.records_imported}, "
                    f"failed={sync_log.records_failed}"
                )
            finally:
                await sync_service.close()

        except Exception as e:
            logger.exception(f"Background sync failed for provider {provider_id}: {e}")


@router.post("/providers/{provider_id}/sync-categories")
async def sync_categories(
    provider_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Fetch the full training category catalog from Vector Solutions and
    create mapping records for each one.  Categories that already exist
    as mappings are left untouched; new categories are auto-mapped by
    name when a matching Logbook training category exists.

    Run this before the first training-record sync so that category
    mappings are ready and records land in the right buckets.

    **Authentication required**
    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(ExternalTrainingProvider)
        .where(ExternalTrainingProvider.id == str(provider_id))
        .where(
            ExternalTrainingProvider.organization_id
            == str(current_user.organization_id)
        )
    )
    provider = result.scalar_one_or_none()
    if not provider:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Provider not found",
        )

    if provider.provider_type != ExternalProviderType.VECTOR_SOLUTIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Only Vector Solutions lists its categories. Other providers' "
                "categories appear here as their records sync."
            ),
        )

    sync_service = ExternalTrainingSyncService(db)
    try:
        counts = await sync_service.sync_vector_solutions_categories(provider)
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to fetch categories: {safe_error_detail(e)}",
        )
    finally:
        await sync_service.close()

    await db.commit()

    await log_audit_event(
        db,
        "external_training.categories_synced",
        "training",
        "info",
        {
            "user_id": current_user.id,
            "organization_id": str(current_user.organization_id),
            "provider_id": str(provider_id),
            "created": counts["created"],
            "existing": counts["existing"],
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return {
        "success": True,
        "message": (
            f"Fetched categories: {counts['created']} new, "
            f"{counts['existing']} already listed. "
            f"{counts['unmapped']} not mapped yet"
        ),
        **counts,
    }


@router.post("/providers/{provider_id}/sync", response_model=SyncResponse)
async def trigger_sync(
    provider_id: UUID,
    sync_request: SyncRequest,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Trigger a sync operation with an external training provider.

    The sync runs as a background task. Use the sync-logs endpoint to check progress.

    **Authentication required**
    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(ExternalTrainingProvider)
        .where(ExternalTrainingProvider.id == str(provider_id))
        .where(ExternalTrainingProvider.organization_id == current_user.organization_id)
        .where(ExternalTrainingProvider.active.is_(True))
    )
    provider = result.scalar_one_or_none()

    if not provider:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Provider not found or inactive",
        )

    # Check if there's already a sync in progress. One cut off by a restart
    # stops counting after a while, or it would refuse every later sync.
    existing_sync = await db.execute(
        select(ExternalTrainingSyncLog)
        .where(ExternalTrainingSyncLog.provider_id == str(provider_id))
        .where(
            ExternalTrainingSyncLog.status.in_(
                [SyncStatus.PENDING, SyncStatus.IN_PROGRESS]
            )
        )
        .where(
            ExternalTrainingSyncLog.started_at
            >= datetime.now(timezone.utc) - SYNC_STALE_AFTER
        )
        .limit(1)
    )
    if existing_sync.scalar_one_or_none():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A sync operation is already in progress for this provider",
        )

    # Add background task to perform the sync
    background_tasks.add_task(
        perform_sync_task,
        provider_id=str(provider_id),
        sync_type=sync_request.sync_type,
        from_date=sync_request.from_date,
        to_date=sync_request.to_date,
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )

    logger.info(f"Sync initiated for provider {provider_id} by user {current_user.id}")

    return SyncResponse(
        sync_log_id=None,  # Log will be created by background task
        status=SyncStatusEnum.PENDING,
        message="Sync operation initiated. Check sync logs for progress.",
        records_fetched=0,
        records_imported=0,
        records_failed=0,
    )


def _course_mapping_response(
    mapping: ExternalCourseMapping,
    courses: dict,
    suggested,
    members: int,
    records_updated=None,
) -> ExternalCourseMappingResponse:
    internal = courses.get(str(mapping.internal_course_id))
    return ExternalCourseMappingResponse(
        id=mapping.id,
        provider_id=mapping.provider_id,
        organization_id=mapping.organization_id,
        external_course_id=mapping.external_course_id,
        external_course_name=mapping.external_course_name,
        internal_course_id=mapping.internal_course_id,
        internal_course_name=internal.name if internal else None,
        is_mapped=bool(mapping.is_mapped),
        suggested_course_id=suggested.id if suggested else None,
        suggested_course_name=suggested.name if suggested else None,
        members_completed=members,
        records_updated=records_updated,
    )


async def _org_provider(db: AsyncSession, provider_id: UUID, organization_id):
    provider = (
        await db.execute(
            select(ExternalTrainingProvider)
            .where(ExternalTrainingProvider.id == str(provider_id))
            .where(ExternalTrainingProvider.organization_id == str(organization_id))
        )
    ).scalar_one_or_none()
    if not provider:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Provider not found"
        )
    return provider


async def _all_org_courses(db: AsyncSession, organization_id) -> dict:
    """Every library course in the org, retired ones included, by id.

    A mapping can point at a course since retired, and its name should still
    show rather than read as unmapped.
    """
    rows = await db.execute(
        select(TrainingCourse).where(
            TrainingCourse.organization_id == str(organization_id)
        )
    )
    return {str(c.id): c for c in rows.scalars().all()}


@router.get(
    "/providers/{provider_id}/course-mappings",
    response_model=list[ExternalCourseMappingResponse],
)
async def list_course_mappings(
    provider_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    List a provider's course ids, the library course each maps to, and, for
    unmapped ones, the library course it looks like.

    **Authentication required**
    **Requires permission: training.manage**
    """
    provider = await _org_provider(db, provider_id, current_user.organization_id)
    mappings = (
        (
            await db.execute(
                select(ExternalCourseMapping)
                .where(ExternalCourseMapping.provider_id == provider.id)
                .where(
                    ExternalCourseMapping.organization_id
                    == str(current_user.organization_id)
                )
                .order_by(
                    ExternalCourseMapping.is_mapped,
                    ExternalCourseMapping.external_course_name,
                )
            )
        )
        .scalars()
        .all()
    )
    courses = await _all_org_courses(db, current_user.organization_id)
    candidates = await load_suggestion_candidates(db, provider)
    counts = await completion_counts(db, provider.id, provider.organization_id)
    return [
        _course_mapping_response(
            m,
            courses,
            (
                None
                if m.internal_course_id
                else candidates.pick(m.external_course_id, m.external_course_name)
            ),
            counts.get(m.external_course_id, 0),
        )
        for m in mappings
    ]


@router.patch(
    "/providers/{provider_id}/course-mappings/{mapping_id}",
    response_model=ExternalCourseMappingResponse,
)
async def update_course_mapping(
    provider_id: UUID,
    mapping_id: UUID,
    mapping_update: ExternalCourseMappingUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Map a provider course to a library course, or unmap it with an explicit
    null. Training records already imported from the course move with it, so
    members who completed a new version are credited as soon as it is mapped.

    **Authentication required**
    **Requires permission: training.manage**
    """
    provider = await _org_provider(db, provider_id, current_user.organization_id)
    if "internal_course_id" in mapping_update.model_fields_set:
        # Before the mapping row, which a sync that holds matching updates.
        await lock_organization_scope(
            db, str(current_user.organization_id), SIGNUP_MATCHING
        )
    mapping = (
        await db.execute(
            select(ExternalCourseMapping)
            .where(ExternalCourseMapping.id == str(mapping_id))
            .where(ExternalCourseMapping.provider_id == provider.id)
            .where(
                ExternalCourseMapping.organization_id
                == str(current_user.organization_id)
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if not mapping:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Course mapping not found"
        )

    records_updated = 0
    if "internal_course_id" in mapping_update.model_fields_set:
        internal_course_id = (
            str(mapping_update.internal_course_id)
            if mapping_update.internal_course_id
            else None
        )
        if internal_course_id and not await is_in_org(
            db, TrainingCourse, internal_course_id, current_user.organization_id
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Library course not found",
            )
        previous = mapping.internal_course_id
        records_updated = await apply_course_mapping(
            db, mapping, internal_course_id, str(current_user.id)
        )
        await db.commit()
        await log_audit_event(
            db=db,
            event_type="external_training_course_mapped",
            event_category="training",
            severity="info",
            event_data={
                "provider_id": str(provider.id),
                "external_course_id": mapping.external_course_id,
                "previous_course_id": previous,
                "internal_course_id": internal_course_id,
                "training_records_updated": records_updated,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

    courses = await _all_org_courses(db, current_user.organization_id)
    counts = await completion_counts(db, provider.id, provider.organization_id)
    suggested = None
    if not mapping.internal_course_id:
        candidates = await load_suggestion_candidates(db, provider)
        suggested = candidates.pick(
            mapping.external_course_id, mapping.external_course_name
        )
    return _course_mapping_response(
        mapping,
        courses,
        suggested,
        counts.get(mapping.external_course_id, 0),
        records_updated,
    )


# A completions report is a few kilobytes a month; this allows many years of
# a large department's history in one file.
MAX_REPORT_UPLOAD_BYTES = 25 * 1024 * 1024


@router.post(
    "/providers/{provider_id}/upload-report",
    response_model=ReportUploadResponse,
)
async def upload_report(
    provider_id: UUID,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Upload a Target Solutions completions report (CSV) by hand.

    The same report the Training Records API returns, downloaded from Target
    Solutions. Completions are keyed by Transcript ID, so a completion that an
    API sync has already brought in, or that is already a training record, is
    never added twice. Rows whose member is matched become training records
    immediately; the rest wait under Imports. Works without an API key or
    secret, and whether or not the connection test passes; not for a provider
    that was deleted (deactivated).

    **Authentication required**
    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(ExternalTrainingProvider)
        .where(ExternalTrainingProvider.id == str(provider_id))
        .where(ExternalTrainingProvider.organization_id == current_user.organization_id)
        # A deleted provider is only deactivated; like sync, upload treats it
        # as gone.
        .where(ExternalTrainingProvider.active.is_(True))
    )
    provider = result.scalar_one_or_none()
    if not provider:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Provider not found or inactive",
        )
    if provider.provider_type != ExternalProviderType.TARGET_SOLUTIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Report upload is only available for Target Solutions",
        )
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Upload the report as a .csv file",
        )

    try:
        raw = await read_upload_limited(file, MAX_REPORT_UPLOAD_BYTES)
        # Parsed in memory and never stored, but a file entering the
        # platform all the same: scanned before it is read.
        await reject_if_malicious(
            db,
            raw,
            upload_kind="external_training_report",
            detected_mime=None,
            user=current_user,
        )
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="The report exceeds the 25 MB limit",
        )
    try:
        content = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The file is not UTF-8 text. Download the report as CSV again.",
        )

    service = ExternalTrainingSyncService(db)
    try:
        sync_log, created, awaiting = await service.upload_target_solutions_report(
            provider, content, str(current_user.id)
        )
        await db.commit()
        await service.notify_course_matches(provider)
    except ValueError as e:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    except Exception as e:
        await db.rollback()
        logger.exception(f"Report upload failed for provider {provider_id}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e),
        )
    finally:
        await service.close()

    await log_audit_event(
        db=db,
        event_type="external_training_report_uploaded",
        event_category="training",
        severity="info",
        event_data={
            "provider_id": str(provider.id),
            "sync_log_id": str(sync_log.id),
            "rows_in_report": sync_log.records_fetched,
            "training_records_created": created,
            "awaiting_member": awaiting,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    parts = [f"{counted(created, 'training record')} added"]
    if sync_log.records_updated:
        parts.append(f"{sync_log.records_updated} already on file")
    if sync_log.records_skipped:
        parts.append(
            f"{counted(sync_log.records_skipped, 'same-day repeat acknowledgment')} set aside"
        )
    if awaiting:
        parts.append(f"{awaiting} waiting for a member match under Imports")
    if sync_log.records_failed:
        parts.append(f"{counted(sync_log.records_failed, 'row')} could not be read")
    return ReportUploadResponse(
        sync_log_id=sync_log.id,
        status=sync_log.status,
        message="; ".join(parts),
        rows_in_report=sync_log.records_fetched,
        new_rows=sync_log.records_imported,
        updated_rows=sync_log.records_updated,
        failed_rows=sync_log.records_failed,
        training_records_created=created,
        awaiting_member=awaiting,
    )


@router.get(
    "/providers/{provider_id}/sync-logs",
    response_model=list[ExternalTrainingSyncLogResponse],
)
async def list_sync_logs(
    provider_id: UUID,
    limit: int = Query(20, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    List sync logs for a provider.

    **Authentication required**
    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(ExternalTrainingSyncLog)
        .where(ExternalTrainingSyncLog.provider_id == str(provider_id))
        .where(
            ExternalTrainingSyncLog.organization_id == str(current_user.organization_id)
        )
        .order_by(ExternalTrainingSyncLog.started_at.desc())
        .limit(limit)
    )
    return result.scalars().all()


# ============================================
# Category Mappings
# ============================================


@router.get(
    "/providers/{provider_id}/category-mappings",
    response_model=list[ExternalCategoryMappingResponse],
)
async def list_category_mappings(
    provider_id: UUID,
    unmapped_only: bool = False,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    List category mappings for a provider.

    **Authentication required**
    **Requires permission: training.manage**
    """
    query = (
        select(ExternalCategoryMapping)
        .where(ExternalCategoryMapping.provider_id == str(provider_id))
        .where(
            ExternalCategoryMapping.organization_id == str(current_user.organization_id)
        )
    )

    if unmapped_only:
        query = query.where(ExternalCategoryMapping.is_mapped.is_(False))

    query = query.order_by(ExternalCategoryMapping.external_category_name)

    result = await db.execute(query)
    mappings = result.scalars().all()

    # Enrich with internal category names
    response = []
    for mapping in mappings:
        mapping_dict = {
            "id": mapping.id,
            "provider_id": mapping.provider_id,
            "organization_id": mapping.organization_id,
            "external_category_id": mapping.external_category_id,
            "external_category_name": mapping.external_category_name,
            "external_category_code": mapping.external_category_code,
            "internal_category_id": mapping.internal_category_id,
            "is_mapped": mapping.is_mapped,
            "auto_mapped": mapping.auto_mapped,
            "created_at": mapping.created_at,
            "updated_at": mapping.updated_at,
            "mapped_by": mapping.mapped_by,
            "internal_category_name": None,
        }

        if mapping.internal_category_id:
            cat_result = await db.execute(
                select(TrainingCategory.name).where(
                    TrainingCategory.id == mapping.internal_category_id,
                    # TR-6: org-scope the enrichment so a pre-existing foreign id
                    # can't leak another org's category name.
                    TrainingCategory.organization_id
                    == str(current_user.organization_id),
                )
            )
            cat_name = cat_result.scalar_one_or_none()
            mapping_dict["internal_category_name"] = cat_name

        response.append(ExternalCategoryMappingResponse(**mapping_dict))

    return response


@router.patch(
    "/providers/{provider_id}/category-mappings/{mapping_id}",
    response_model=ExternalCategoryMappingResponse,
)
async def update_category_mapping(
    provider_id: UUID,
    mapping_id: UUID,
    mapping_update: ExternalCategoryMappingUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Update a category mapping.

    **Authentication required**
    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(ExternalCategoryMapping)
        .where(ExternalCategoryMapping.id == str(mapping_id))
        .where(ExternalCategoryMapping.provider_id == str(provider_id))
        .where(
            ExternalCategoryMapping.organization_id == str(current_user.organization_id)
        )
    )
    mapping = result.scalar_one_or_none()

    if not mapping:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Category mapping not found"
        )

    # Update fields
    if "internal_category_id" in mapping_update.model_fields_set:
        internal_category_id = (
            str(mapping_update.internal_category_id)
            if mapping_update.internal_category_id
            else None
        )
        # TR-6: validate the mapped category is in-org. Without this a manager
        # could map to a foreign org's category id and read its name back via
        # the enrichment lookup below (the TR-3 leak shape, for categories).
        if internal_category_id and not await is_in_org(
            db,
            TrainingCategory,
            internal_category_id,
            current_user.organization_id,
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Internal category not found",
            )
        mapping.internal_category_id = internal_category_id
        mapping.is_mapped = internal_category_id is not None
        mapping.auto_mapped = False
        mapping.mapped_by = current_user.id

    if mapping_update.is_mapped is not None:
        mapping.is_mapped = (
            mapping_update.is_mapped and mapping.internal_category_id is not None
        )

    await db.commit()
    await db.refresh(mapping)

    await log_audit_event(
        db=db,
        event_type="external_training_category_mapped",
        event_category="training",
        severity="info",
        event_data={
            "provider_id": str(provider_id),
            "mapping_id": str(mapping.id),
            "internal_category_id": mapping.internal_category_id,
            "is_mapped": mapping.is_mapped,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    # Get internal category name
    internal_category_name = None
    if mapping.internal_category_id:
        cat_result = await db.execute(
            select(TrainingCategory.name).where(
                TrainingCategory.id == mapping.internal_category_id,
                # TR-6: org-scope the enrichment (see the list path above).
                TrainingCategory.organization_id == str(current_user.organization_id),
            )
        )
        internal_category_name = cat_result.scalar_one_or_none()

    return ExternalCategoryMappingResponse(
        id=mapping.id,
        provider_id=mapping.provider_id,
        organization_id=mapping.organization_id,
        external_category_id=mapping.external_category_id,
        external_category_name=mapping.external_category_name,
        external_category_code=mapping.external_category_code,
        internal_category_id=mapping.internal_category_id,
        is_mapped=mapping.is_mapped,
        auto_mapped=mapping.auto_mapped,
        created_at=mapping.created_at,
        updated_at=mapping.updated_at,
        mapped_by=mapping.mapped_by,
        internal_category_name=internal_category_name,
    )


# ============================================
# User Mappings
# ============================================


@router.get(
    "/providers/{provider_id}/user-mappings",
    response_model=list[ExternalUserMappingResponse],
)
async def list_user_mappings(
    provider_id: UUID,
    unmapped_only: bool = False,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    List user mappings for a provider.

    **Authentication required**
    **Requires permission: training.manage**
    """
    query = (
        select(ExternalUserMapping)
        .where(ExternalUserMapping.provider_id == str(provider_id))
        .where(ExternalUserMapping.organization_id == str(current_user.organization_id))
    )

    if unmapped_only:
        query = query.where(ExternalUserMapping.is_mapped.is_(False))

    query = query.order_by(ExternalUserMapping.external_name)

    result = await db.execute(query)
    mappings = result.scalars().all()

    # Enrich with internal user details
    response = []
    for mapping in mappings:
        mapping_dict = {
            "id": mapping.id,
            "provider_id": mapping.provider_id,
            "organization_id": mapping.organization_id,
            "external_user_id": mapping.external_user_id,
            "external_username": mapping.external_username,
            "external_email": mapping.external_email,
            "external_name": mapping.external_name,
            "internal_user_id": mapping.internal_user_id,
            "is_mapped": mapping.is_mapped,
            "auto_mapped": mapping.auto_mapped,
            "created_at": mapping.created_at,
            "updated_at": mapping.updated_at,
            "mapped_by": mapping.mapped_by,
            "internal_user_name": None,
            "internal_user_email": None,
        }

        if mapping.internal_user_id:
            (
                mapping_dict["internal_user_name"],
                mapping_dict["internal_user_email"],
            ) = await _mapped_member_details(
                db, mapping.internal_user_id, str(current_user.organization_id)
            )

        response.append(ExternalUserMappingResponse(**mapping_dict))

    return response


@router.patch(
    "/providers/{provider_id}/user-mappings/{mapping_id}",
    response_model=ExternalUserMappingResponse,
)
async def update_user_mapping(
    provider_id: UUID,
    mapping_id: UUID,
    mapping_update: ExternalUserMappingUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Update a user mapping.

    **Authentication required**
    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(ExternalUserMapping)
        .where(ExternalUserMapping.id == str(mapping_id))
        .where(ExternalUserMapping.provider_id == str(provider_id))
        .where(ExternalUserMapping.organization_id == str(current_user.organization_id))
    )
    mapping = result.scalar_one_or_none()

    if not mapping:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="User mapping not found"
        )

    # Presence, not value, decides: an explicit null is how the Mappings
    # screen's "Not mapped" choice unmaps a member, and reading it as "leave
    # alone" left the old member on the row, still credited by every sync.
    if "internal_user_id" in mapping_update.model_fields_set:
        internal_user_id = (
            str(mapping_update.internal_user_id)
            if mapping_update.internal_user_id
            else None
        )
        # Validate the mapped member belongs to the caller's org before storing
        # it — otherwise a foreign user id is persisted and read back (name +
        # email) via the enrichment lookup. A deleted member is refused for the
        # same reason sync never auto-matches one: nobody can see their records.
        if internal_user_id:
            member_check = await db.execute(
                select(User.id).where(
                    User.id == internal_user_id,
                    User.organization_id == str(current_user.organization_id),
                    User.deleted_at.is_(None),
                )
            )
            if member_check.scalar_one_or_none() is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND, detail="Member not found"
                )
        # Before the mapping and its staged rows, which a sync that holds
        # matching updates.
        await lock_organization_scope(
            db, str(current_user.organization_id), SIGNUP_MATCHING
        )
        await _apply_user_mapping(db, mapping, internal_user_id, current_user.id)
        if internal_user_id:
            # Attaching the member is not enough: the member's training page
            # shows training records, which exist only once the staged
            # completions are imported.
            service = ExternalTrainingSyncService(db)
            try:
                await service.import_pending_for_matched_members(
                    mapping.provider_id,
                    str(current_user.organization_id),
                    external_user_id=mapping.external_user_id,
                    created_by=str(current_user.id),
                )
            finally:
                await service.close()

    if mapping_update.is_mapped is not None:
        mapping.is_mapped = (
            mapping_update.is_mapped and mapping.internal_user_id is not None
        )

    await db.commit()
    await db.refresh(mapping)

    await log_audit_event(
        db=db,
        event_type="external_training_member_mapped",
        event_category="training",
        severity="info",
        event_data={
            "provider_id": str(provider_id),
            "mapping_id": str(mapping.id),
            "internal_user_id": mapping.internal_user_id,
            "is_mapped": mapping.is_mapped,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    internal_user_name, internal_user_email = (
        await _mapped_member_details(
            db, mapping.internal_user_id, str(current_user.organization_id)
        )
        if mapping.internal_user_id
        else (None, None)
    )

    return ExternalUserMappingResponse(
        id=mapping.id,
        provider_id=mapping.provider_id,
        organization_id=mapping.organization_id,
        external_user_id=mapping.external_user_id,
        external_username=mapping.external_username,
        external_email=mapping.external_email,
        external_name=mapping.external_name,
        internal_user_id=mapping.internal_user_id,
        is_mapped=mapping.is_mapped,
        auto_mapped=mapping.auto_mapped,
        created_at=mapping.created_at,
        updated_at=mapping.updated_at,
        mapped_by=mapping.mapped_by,
        internal_user_name=internal_user_name,
        internal_user_email=internal_user_email,
    )


# ============================================
# Imported Records
# ============================================


@router.get(
    "/providers/{provider_id}/imports",
    response_model=list[ExternalTrainingImportResponse],
)
async def list_imported_records(
    provider_id: UUID,
    status: str | None = Query(None, description="Filter by import status"),
    sync_log_id: UUID | None = Query(
        None, description="Only records last staged by this sync run"
    ),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    List imported training records from a provider.

    A re-synced record is re-pointed at the run that last saw it, so filtering
    by ``sync_log_id`` returns the records whose latest sync was that run, not
    every record the run touched.

    **Authentication required**
    **Requires permission: training.manage**
    """
    query = (
        select(ExternalTrainingImport)
        .where(ExternalTrainingImport.provider_id == str(provider_id))
        .where(
            ExternalTrainingImport.organization_id == str(current_user.organization_id)
        )
    )

    if status:
        query = query.where(ExternalTrainingImport.import_status == status)
    if sync_log_id:
        query = query.where(ExternalTrainingImport.sync_log_id == str(sync_log_id))

    query = (
        query.order_by(ExternalTrainingImport.created_at.desc())
        .offset(offset)
        .limit(limit)
    )

    result = await db.execute(query)
    return result.scalars().all()


@router.post(
    "/providers/{provider_id}/imports/{import_id}/import",
    response_model=ExternalTrainingImportResponse,
)
async def import_single_record(
    provider_id: UUID,
    import_id: UUID,
    import_request: ImportRecordRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Import a single external training record into the system.

    **Authentication required**
    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(ExternalTrainingImport)
        .where(ExternalTrainingImport.id == str(import_id))
        .where(ExternalTrainingImport.provider_id == str(provider_id))
        .where(
            ExternalTrainingImport.organization_id == str(current_user.organization_id)
        )
    )
    ext_import = result.scalar_one_or_none()

    if not ext_import:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Import record not found"
        )

    if ext_import.import_status == "imported":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This record has already been imported",
        )

    if not await _verify_user_in_org(
        db, str(import_request.user_id), str(current_user.organization_id)
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Target user not found",
        )

    category_id = (
        str(import_request.category_id) if import_request.category_id else None
    )
    if category_id and not await is_in_org(
        db, TrainingCategory, category_id, current_user.organization_id
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Category not found"
        )

    service = ExternalTrainingSyncService(db)
    try:
        training_record = await service.import_single_record(
            ext_import,
            user_id=str(import_request.user_id),
            category_id=category_id,
            created_by=str(current_user.id),
        )
        if training_record is not None:
            await service.feed_imported_records_to_pipelines([training_record])
        await db.commit()
        await db.refresh(ext_import)
    except Exception as e:
        logger.exception(f"Failed to import record for provider {provider_id}")
        await db.rollback()
        ext_import.import_status = "failed"
        ext_import.import_error = safe_error_detail(e)
        await db.commit()
        await db.refresh(ext_import)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to import record. Check the provider configuration and try again.",
        )
    finally:
        await service.close()

    await log_audit_event(
        db=db,
        event_type="external_training_verified",
        event_category="training",
        severity="info",
        event_data={
            "import_id": str(import_id),
            "provider_id": str(provider_id),
            "training_record_id": str(ext_import.training_record_id),
            "course_title": ext_import.course_title,
            # A completion already on file is linked, not created again.
            "linked_existing_record": training_record is None,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return ext_import


@router.post(
    "/providers/{provider_id}/imports/import-matched",
    response_model=ImportMatchedResponse,
)
async def import_matched_records(
    provider_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Import every pending record whose member is already known.

    Repairs completions stranded by a member being mapped after the records
    were staged. Records with no member stay pending.

    **Authentication required**
    **Requires permission: training.manage**
    """
    provider = (
        await db.execute(
            select(ExternalTrainingProvider.id)
            .where(ExternalTrainingProvider.id == str(provider_id))
            .where(
                ExternalTrainingProvider.organization_id
                == str(current_user.organization_id)
            )
        )
    ).scalar_one_or_none()
    if provider is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Provider not found"
        )

    service = ExternalTrainingSyncService(db)
    try:
        imported, failed = await service.import_pending_for_matched_members(
            str(provider_id),
            str(current_user.organization_id),
            created_by=str(current_user.id),
        )
    finally:
        await service.close()

    await log_audit_event(
        db=db,
        event_type="external_training_import_matched",
        event_category="training",
        severity="info",
        event_data={
            "provider_id": str(provider_id),
            "imported": imported,
            "failed": failed,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()

    return ImportMatchedResponse(imported=imported, failed=failed)


@router.post("/providers/{provider_id}/imports/bulk", response_model=BulkImportResponse)
async def bulk_import_records(
    provider_id: UUID,
    bulk_request: BulkImportRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Bulk import multiple external training records.

    **Authentication required**
    **Requires permission: training.manage**
    """
    imported = 0
    skipped = 0
    failed = 0
    errors = []

    default_category_id = (
        str(bulk_request.default_category_id)
        if bulk_request.default_category_id
        else None
    )
    if default_category_id and not await is_in_org(
        db, TrainingCategory, default_category_id, current_user.organization_id
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Category not found"
        )

    service = ExternalTrainingSyncService(db)
    created_records: list = []
    # Before a failure is written on a staged row, which a sync that holds
    # matching may be waiting to update.
    await lock_organization_scope(
        db, str(current_user.organization_id), SIGNUP_MATCHING
    )
    for import_id in bulk_request.external_import_ids:
        result = await db.execute(
            select(ExternalTrainingImport)
            .where(ExternalTrainingImport.id == str(import_id))
            .where(ExternalTrainingImport.provider_id == str(provider_id))
            .where(
                ExternalTrainingImport.organization_id
                == str(current_user.organization_id)
            )
        )
        ext_import = result.scalar_one_or_none()

        if not ext_import:
            skipped += 1
            errors.append("A selected record is no longer in the queue.")
            continue

        if ext_import.import_status == "imported":
            skipped += 1
            continue

        # Try to find user mapping
        user_id = ext_import.user_id
        if not user_id and bulk_request.auto_map_users and ext_import.external_user_id:
            # Try to find user mapping
            mapping_result = await db.execute(
                select(ExternalUserMapping)
                .where(ExternalUserMapping.provider_id == str(provider_id))
                .where(
                    ExternalUserMapping.external_user_id == ext_import.external_user_id
                )
                .where(ExternalUserMapping.is_mapped.is_(True))
            )
            mapping = mapping_result.scalar_one_or_none()
            if mapping:
                user_id = mapping.internal_user_id

        if not user_id:
            skipped += 1
            errors.append(
                f'"{ext_import.course_title}" has no member matched to it yet.'
            )
            continue

        if not await _verify_user_in_org(
            db, str(user_id), str(current_user.organization_id)
        ):
            skipped += 1
            errors.append(
                f'The member matched to "{ext_import.course_title}" is no longer '
                "on the roster."
            )
            continue

        try:
            async with db.begin_nested():
                training_record = await service.import_single_record(
                    ext_import,
                    user_id=str(user_id),
                    default_category_id=default_category_id,
                    created_by=str(current_user.id),
                )
            if training_record is not None:
                created_records.append(training_record)
            imported += 1

        except Exception as e:
            logger.exception("Bulk import failed for record {}", import_id)
            await db.refresh(ext_import)
            failed += 1
            errors.append(
                f'"{ext_import.course_title}" could not be imported: '
                f"{safe_error_detail(e)}"
            )
            ext_import.import_status = "failed"
            ext_import.import_error = safe_error_detail(e)

    try:
        await service.feed_imported_records_to_pipelines(created_records)
    finally:
        await service.close()
    await db.commit()

    return BulkImportResponse(
        total=len(bulk_request.external_import_ids),
        imported=imported,
        skipped=skipped,
        failed=failed,
        errors=errors[:10],  # Limit error messages
    )
