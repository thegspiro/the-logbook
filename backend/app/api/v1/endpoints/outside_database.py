"""
Outside Database API

Looks inside another application's MySQL database: which tables it has, what
their columns are called, how many rows they hold and a few example rows. It
reads only; nothing is stored here and nothing is written there.

Mounted at ``/api/v1/integrations/outside-database`` behind the integrations
module gate. Every route requires ``integrations.historical_import``, like the
historical import: example rows are another system's personal records, and only
the IT Manager holds that permission unless a department grants it on purpose.
The connection itself is set up on the Integrations page.

It also says how that database's hours are read, and brings them over: each
pull becomes a historical import, reviewed and committed on those screens.
"""

from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permission
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import safe_error_detail
from app.models.integration import Integration
from app.models.user import User
from app.schemas.outside_database import (
    HoursMapping,
    HoursPreview,
    HoursPullCounts,
    HoursPullResult,
    HoursPullSave,
    HoursPullState,
    HoursPullView,
    NightlyUpdate,
    OutsideColumnResponse,
    OutsideColumnValue,
    OutsideColumnValues,
    OutsideColumnValuesRequest,
    OutsideDatabaseOverview,
    OutsideDatabaseStatus,
    OutsideTableResponse,
    OutsideTableSample,
    OutsideTableSampleRequest,
)
from app.services.integration_services.outside_database import (
    DEFAULT_MYSQL_PORT,
    MYSQL_DATABASE_TYPE,
    ConnectionSettings,
    OutsideDatabaseError,
    OutsideTable,
    connection_settings,
    open_outside_database,
)
from app.services.outside_hours_mapping import suggest_hours_mapping
from app.services.outside_hours_service import OutsideHoursService, Reading, read_hours
from app.services.outside_signups_suggest import suggest_signups_mapping

router = APIRouter()


async def _find_integration(
    db: AsyncSession, organization_id: str
) -> Optional[Integration]:
    integration: Optional[Integration] = (
        await db.execute(
            select(Integration).where(
                Integration.organization_id == organization_id,
                Integration.integration_type == MYSQL_DATABASE_TYPE,
            )
        )
    ).scalar_one_or_none()
    return integration


def _is_connected(integration: Optional[Integration]) -> bool:
    return (
        integration is not None
        and integration.status == "connected"
        and bool(integration.enabled)
    )


async def settings_for(db: AsyncSession, organization_id: str) -> ConnectionSettings:
    integration = await _find_integration(db, organization_id)
    if integration is None or not _is_connected(integration):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Connect MySQL Database on the Integrations page first",
        )
    try:
        conn = connection_settings(integration)
    except OutsideDatabaseError as exc:
        raise refused(exc) from exc
    # The other server can take half a minute to answer. Nothing was changed,
    # so end the transaction and give the database connection back meanwhile.
    await db.rollback()
    return conn


def refused(exc: OutsideDatabaseError) -> HTTPException:
    # Hand-written for the reader, and never the other server's own text. Not a
    # 502: a proxy in front of The Logbook may replace that with its own page.
    return HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail=str(exc),
    )


def _table_response(table: OutsideTable) -> OutsideTableResponse:
    return OutsideTableResponse(
        name=table.name,
        is_view=table.is_view,
        estimated_rows=table.estimated_rows,
        comment=table.comment,
        columns=[
            OutsideColumnResponse(
                name=column.name,
                column_type=column.column_type,
                nullable=column.nullable,
                primary_key=column.primary_key,
                comment=column.comment,
                readable=column.readable,
                sample_hidden=column.sample_hidden,
            )
            for column in table.columns
        ],
    )


@router.get("", response_model=OutsideDatabaseStatus)
async def get_outside_database(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
) -> OutsideDatabaseStatus:
    """Whether a connection is set up, and to which server.

    Requires permission: integrations.historical_import
    """
    integration = await _find_integration(db, str(current_user.organization_id))
    if integration is None or not _is_connected(integration):
        return OutsideDatabaseStatus(connected=False)
    config: dict[str, Any] = integration.config or {}
    return OutsideDatabaseStatus(
        connected=True,
        host=config.get("host"),
        port=config.get("port") or DEFAULT_MYSQL_PORT,
        database=config.get("database"),
        username=config.get("username"),
        tls_mode=config.get("tls_mode") or "verify",
    )


@router.post("/look", response_model=OutsideDatabaseOverview)
async def look_at_outside_database(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
) -> OutsideDatabaseOverview:
    """List the other database's tables and columns. Reads no rows.

    Requires permission: integrations.historical_import
    """
    user_id = str(current_user.id)
    organization_id = str(current_user.organization_id)
    conn = await settings_for(db, organization_id)
    try:
        async with open_outside_database(conn) as database:
            overview = await database.overview()
    except OutsideDatabaseError as exc:
        raise refused(exc) from exc
    await log_audit_event(
        db,
        "integration.outside_database_listed",
        "integrations",
        "info",
        {"host": conn.host, "tables": len(overview.tables)},
        user_id=user_id,
        organization_id=organization_id,
    )
    await db.commit()
    return OutsideDatabaseOverview(
        server_version=overview.server_version,
        seen_as=overview.seen_as,
        write_access=overview.write_access,
        tables=[_table_response(table) for table in overview.tables],
        tables_truncated=overview.tables_truncated,
        suggested_hours=suggest_hours_mapping(overview.tables, overview.foreign_keys),
        suggested_signups=suggest_signups_mapping(
            overview.tables, overview.foreign_keys
        ),
    )


@router.post("/look/table", response_model=OutsideTableSample)
async def look_at_outside_table(
    payload: OutsideTableSampleRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
) -> OutsideTableSample:
    """Count one table's rows and show its first few. Stores none of them.

    Requires permission: integrations.historical_import
    """
    user_id = str(current_user.id)
    organization_id = str(current_user.organization_id)
    conn = await settings_for(db, organization_id)
    try:
        async with open_outside_database(conn) as database:
            sample = await database.sample(payload.table)
    except OutsideDatabaseError as exc:
        raise refused(exc) from exc
    # Example rows are another system's personal records, so who looked at
    # which table is kept.
    await log_audit_event(
        db,
        "integration.outside_table_viewed",
        "integrations",
        "info",
        {"host": conn.host, "table": sample.table.name, "rows": len(sample.rows)},
        user_id=user_id,
        organization_id=organization_id,
    )
    await db.commit()
    return OutsideTableSample(
        table=_table_response(sample.table),
        row_count=sample.row_count,
        row_count_capped=sample.row_count_capped,
        rows=list(sample.rows),
    )


@router.post("/look/values", response_model=OutsideColumnValues)
async def list_outside_column_values(
    payload: OutsideColumnValuesRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
) -> OutsideColumnValues:
    """List what one column holds, such as each activity. Stores nothing.

    Requires permission: integrations.historical_import
    """
    user_id = str(current_user.id)
    organization_id = str(current_user.organization_id)
    conn = await settings_for(db, organization_id)
    try:
        async with open_outside_database(conn) as database:
            values, truncated = await database.values(payload.table, payload.column)
    except OutsideDatabaseError as exc:
        raise refused(exc) from exc
    await log_audit_event(
        db,
        "integration.outside_table_viewed",
        "integrations",
        "info",
        {"host": conn.host, "table": payload.table, "column": payload.column},
        user_id=user_id,
        organization_id=organization_id,
    )
    await db.commit()
    return OutsideColumnValues(
        values=[OutsideColumnValue(value=value, rows=rows) for value, rows in values],
        truncated=truncated,
    )


async def _read(
    db: AsyncSession, organization_id: str, mapping: HoursMapping
) -> Reading:
    tz = await OutsideHoursService(db).timezone(organization_id)
    conn = await settings_for(db, organization_id)
    try:
        async with open_outside_database(conn) as database:
            return await read_hours(database, mapping, tz)
    except OutsideDatabaseError as exc:
        raise refused(exc) from exc


@router.get("/hours", response_model=HoursPullState)
async def get_outside_hours(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
) -> HoursPullState:
    """How hours are read from the other database, and how the last pull went.

    Requires permission: integrations.historical_import
    """
    service = OutsideHoursService(db)
    pull = await service.get(str(current_user.organization_id))
    if pull is None:
        return HoursPullState(pull=None)
    return HoursPullState(pull=HoursPullView(**await service.view(pull)))


@router.post("/hours/preview", response_model=HoursPreview)
async def preview_outside_hours(
    payload: HoursPullSave,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
) -> HoursPreview:
    """Read the hours as set up in the request and say what would come over.
    Stores neither the set-up nor any row.

    Requires permission: integrations.historical_import
    """
    user_id = str(current_user.id)
    organization_id = str(current_user.organization_id)
    read = await _read(db, organization_id, payload.mapping)
    preview = HoursPreview(
        **await OutsideHoursService(db).preview(organization_id, payload.mapping, read)
    )
    await log_audit_event(
        db,
        "integration.outside_table_viewed",
        "integrations",
        "info",
        {"table": payload.mapping.table, "rows": preview.counts.rows_read},
        user_id=user_id,
        organization_id=organization_id,
    )
    await db.commit()
    return preview


@router.put("/hours", response_model=HoursPullState)
async def save_outside_hours(
    payload: HoursPullSave,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
) -> HoursPullState:
    """Save how hours are read. Changing it turns nightly pulls off.

    Requires permission: integrations.historical_import
    """
    user_id = str(current_user.id)
    organization_id = str(current_user.organization_id)
    service = OutsideHoursService(db)
    try:
        pull = await service.save(
            organization_id, payload.source_system, payload.mapping
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=safe_error_detail(exc)) from exc
    await log_audit_event(
        db,
        "integration.outside_hours_configured",
        "integrations",
        "info",
        {"table": payload.mapping.table, "source_system": pull.source_system},
        user_id=user_id,
        organization_id=organization_id,
    )
    await db.commit()
    await db.refresh(pull)
    return HoursPullState(pull=HoursPullView(**await service.view(pull)))


@router.post("/hours/pull", response_model=HoursPullResult)
async def pull_outside_hours(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
) -> HoursPullResult:
    """Bring rows not brought over before into a historical import to review.
    Nothing reaches a member's record until that import is committed.

    Requires permission: integrations.historical_import
    """
    user_id = str(current_user.id)
    organization_id = str(current_user.organization_id)
    service = OutsideHoursService(db)
    pull = await service.get(organization_id)
    if pull is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Set up the hours first"
        )
    mapping = HoursMapping.model_validate(pull.mapping)
    read = await _read(db, organization_id, mapping)
    try:
        counts, import_id = await service.store(organization_id, user_id, mapping, read)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=safe_error_detail(exc)) from exc
    await log_audit_event(
        db,
        "integration.outside_hours_pulled",
        "integrations",
        "info",
        {
            "table": mapping.table,
            "rows": counts["new_rows"],
            "historical_import_id": import_id,
        },
        user_id=user_id,
        organization_id=organization_id,
    )
    await db.commit()
    return HoursPullResult(counts=HoursPullCounts(**counts), import_id=import_id)


@router.put("/hours/nightly", response_model=HoursPullState)
async def set_outside_hours_nightly(
    payload: NightlyUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
) -> HoursPullState:
    """Turn nightly pulls on or off. On only once a person has reviewed and
    committed a pull; nightly entries are made in the name of whoever turned it on.

    Requires permission: integrations.historical_import
    """
    user_id = str(current_user.id)
    organization_id = str(current_user.organization_id)
    service = OutsideHoursService(db)
    try:
        pull = await service.set_nightly(organization_id, user_id, payload.nightly)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=safe_error_detail(exc)) from exc
    await log_audit_event(
        db,
        "integration.outside_hours_nightly_changed",
        "integrations",
        "info",
        {"nightly": payload.nightly},
        user_id=user_id,
        organization_id=organization_id,
    )
    await db.commit()
    await db.refresh(pull)
    return HoursPullState(pull=HoursPullView(**await service.view(pull)))
