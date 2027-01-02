"""
Outside Sign-ups API

Event sign-ups read from another application's MySQL database: how they are
read, which of the department's events each of theirs is, and bringing them
over. An upcoming event only; a past sign-up is not attendance.

Mounted at ``/api/v1/integrations/outside-database/signups`` behind the
integrations module gate. Every route requires
``integrations.historical_import``, like the rest of that connection.
"""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permission
from app.api.v1.endpoints import outside_database as connection
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import safe_error_detail
from app.models.outside_database import OutsideDatabasePull
from app.models.user import User
from app.schemas.outside_database import NightlyUpdate
from app.schemas.outside_signups import (
    EventDecision,
    SignupsMapping,
    SignupsPullSave,
    SignupsPullState,
    SignupsPullView,
    SignupsReading,
)
from app.services.integration_services.outside_database import (
    OutsideDatabaseError,
    open_outside_database,
)
from app.services.outside_signups_service import (
    OutsideSignupsService,
    SignupReading,
    read_signups,
)

router = APIRouter()


async def _read(
    db: AsyncSession, organization_id: str, mapping: SignupsMapping
) -> SignupReading:
    tz = await OutsideSignupsService(db).timezone(organization_id)
    conn = await connection.settings_for(db, organization_id)
    try:
        async with open_outside_database(conn) as database:
            return await read_signups(database, mapping, tz, datetime.now(timezone.utc))
    except OutsideDatabaseError as exc:
        raise connection.refused(exc) from exc


async def _state(
    service: OutsideSignupsService, pull: OutsideDatabasePull
) -> SignupsPullState:
    return SignupsPullState(pull=SignupsPullView(**await service.view(pull)))


@router.get("", response_model=SignupsPullState)
async def get_outside_signups(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
) -> SignupsPullState:
    """How sign-ups are read, how the last pull went, and which of the
    department's events each of theirs is.

    Requires permission: integrations.historical_import
    """
    service = OutsideSignupsService(db)
    pull = await service.get(str(current_user.organization_id))
    return await _state(service, pull) if pull else SignupsPullState(pull=None)


@router.post("/preview", response_model=SignupsReading)
async def preview_outside_signups(
    payload: SignupsPullSave,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
) -> SignupsReading:
    """Read the sign-ups as set up in the request and say what would come over.
    Stores neither the set-up nor any sign-up.

    Requires permission: integrations.historical_import
    """
    user_id = str(current_user.id)
    organization_id = str(current_user.organization_id)
    read = await _read(db, organization_id, payload.mapping)
    found = SignupsReading(
        **await OutsideSignupsService(db).preview(organization_id, read)
    )
    await log_audit_event(
        db,
        "integration.outside_table_viewed",
        "integrations",
        "info",
        {"table": payload.mapping.table, "rows": len(read.signups)},
        user_id=user_id,
        organization_id=organization_id,
    )
    await db.commit()
    return found


@router.put("", response_model=SignupsPullState)
async def save_outside_signups(
    payload: SignupsPullSave,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
) -> SignupsPullState:
    """Save how sign-ups are read. Changing it turns nightly pulls off.

    Requires permission: integrations.historical_import
    """
    user_id = str(current_user.id)
    organization_id = str(current_user.organization_id)
    service = OutsideSignupsService(db)
    try:
        pull = await service.save(
            organization_id, payload.source_system, payload.mapping
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=safe_error_detail(exc)) from exc
    await log_audit_event(
        db,
        "integration.outside_signups_configured",
        "integrations",
        "info",
        {"table": payload.mapping.table, "source_system": pull.source_system},
        user_id=user_id,
        organization_id=organization_id,
    )
    await db.commit()
    await db.refresh(pull)
    return await _state(service, pull)


@router.post("/pull", response_model=SignupsReading)
async def pull_outside_signups(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
) -> SignupsReading:
    """Match their events to the department's and record the sign-ups of those
    that match. An answer already given here is never changed.

    Requires permission: integrations.historical_import
    """
    user_id = str(current_user.id)
    organization_id = str(current_user.organization_id)
    service = OutsideSignupsService(db)
    pull = await service.get(organization_id)
    if pull is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Set up the sign-ups first"
        )
    mapping = SignupsMapping.model_validate(pull.mapping)
    read = await _read(db, organization_id, mapping)
    try:
        result = SignupsReading(**await service.store(organization_id, mapping, read))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=safe_error_detail(exc)) from exc
    await log_audit_event(
        db,
        "integration.outside_signups_pulled",
        "integrations",
        "info",
        {"table": mapping.table, "signups": result.counts.new_signups},
        user_id=user_id,
        organization_id=organization_id,
    )
    await db.commit()
    return result


@router.put("/event", response_model=SignupsPullState)
async def decide_outside_event(
    payload: EventDecision,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
) -> SignupsPullState:
    """Say which of the department's events one of theirs is, or leave it out.
    Takes effect at the next pull; answers already recorded stay.

    Requires permission: integrations.historical_import
    """
    user_id = str(current_user.id)
    organization_id = str(current_user.organization_id)
    service = OutsideSignupsService(db)
    try:
        pull = await service.decide(organization_id, user_id, payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=safe_error_detail(exc)) from exc
    await log_audit_event(
        db,
        "integration.outside_event_matched",
        "integrations",
        "info",
        payload.model_dump(),
        user_id=user_id,
        organization_id=organization_id,
    )
    await db.commit()
    await db.refresh(pull)
    return await _state(service, pull)


@router.put("/nightly", response_model=SignupsPullState)
async def set_outside_signups_nightly(
    payload: NightlyUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
) -> SignupsPullState:
    """Turn nightly pulls on or off. On only after a person has pulled once.

    Requires permission: integrations.historical_import
    """
    user_id = str(current_user.id)
    organization_id = str(current_user.organization_id)
    service = OutsideSignupsService(db)
    try:
        pull = await service.set_nightly(organization_id, user_id, payload.nightly)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=safe_error_detail(exc)) from exc
    await log_audit_event(
        db,
        "integration.outside_signups_nightly_changed",
        "integrations",
        "info",
        {"nightly": payload.nightly},
        user_id=user_id,
        organization_id=organization_id,
    )
    await db.commit()
    await db.refresh(pull)
    return await _state(service, pull)
