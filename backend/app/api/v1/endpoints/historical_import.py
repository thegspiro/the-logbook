"""
Historical Data Import API

An IT administrator uploads a previous system's export, says which column
means what and which columns hold which kind of hours, reviews how every row
was routed and cleaned up, and sends the shift and on-call rows on to the shift
history import as review batches. A per-row log records where each row
stands.

Mounted at ``/api/v1/integrations/historical-imports`` behind the integrations
module gate. Every route requires ``integrations.historical_import``, which no
default role holds: only the IT Manager (System Owner) has it unless a
department grants it on purpose.
"""

from datetime import date
from typing import Optional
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
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.responses import StreamingResponse

from app.api.dependencies import require_permission
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import safe_error_detail
from app.models.user import User
from app.schemas.historical_import import (
    AdminCommitRequest,
    AdminPreview,
    AdminSettingsUpdate,
    DrillPreview,
    HistoricalImportDetail,
    HistoricalImportListResponse,
    HistoricalImportSettingsUpdate,
    HistoricalImportSummary,
    MeetingPreview,
    MeetingSettingsUpdate,
    MemberMappingsUpdate,
    OpenBatchesDiscarded,
    ShiftBatchesCreated,
    StaffingCommitPreview,
    StaffingDecisionsUpdate,
    StaffingFileKind,
    StaffingLeftoversReviewed,
    StaffingLeftoversReviewShown,
    StaffingLeftoversUpdate,
    StaffingLeftoversView,
    StaffingMappingList,
    StaffingMappingUpdate,
    StaffingMappingView,
    StaffingOptionsUpdate,
    StaffingPreview,
    StaffingUnfilledUpdate,
    StaffingUnfilledView,
    SuggestionsAccepted,
    TrainingPreview,
    TrainingSettingsUpdate,
    UndoPreview,
    UndoResult,
)
from app.services.attendance_waiver_service import send_member_notices
from app.services.historical_import_service import (
    HistoricalImportLocked,
    HistoricalImportNotFound,
    HistoricalImportNotReady,
    HistoricalImportService,
    batch_view,
    summary_view,
)
from app.services.historical_import_undo import (
    UNDOABLE_STEPS,
    HistoricalImportUndoService,
)
from app.services.historical_staffing_commit import HistoricalStaffingCommitService
from app.services.historical_staffing_service import (
    HistoricalStaffingService,
    file_audit_data,
)
from app.services.shift_history_import_service import decode_upload
from app.services.upload_scanning import reject_if_malicious
from app.utils.csv_export import SafeCsvChunks, stream_for_excel
from app.utils.upload_limits import read_upload_limited

router = APIRouter()

# A whole department's history exported from a database runs to tens of
# megabytes; the request body cap above this is 60MB.
MAX_HISTORICAL_CSV_BYTES = 40 * 1024 * 1024


def _http_error(exc: Exception) -> HTTPException:
    if isinstance(exc, HistoricalImportNotFound):
        return HTTPException(status_code=404, detail=str(exc))
    if isinstance(exc, (HistoricalImportLocked, HistoricalImportNotReady)):
        return HTTPException(status_code=409, detail=str(exc))
    if isinstance(exc, ValueError):
        return HTTPException(status_code=400, detail=safe_error_detail(exc))
    return HTTPException(status_code=500, detail=safe_error_detail(exc))


@router.get("", response_model=HistoricalImportListResponse)
async def list_imports(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    service = HistoricalImportService(db)
    records = await service.list_imports(str(current_user.organization_id))
    return {"imports": [summary_view(r) for r in records]}


@router.post(
    "",
    response_model=HistoricalImportSummary,
    status_code=status.HTTP_201_CREATED,
)
async def upload_import(
    file: UploadFile = File(...),
    source_system: str = Form(..., min_length=1, max_length=100),
    timezone: Optional[str] = Form(None, max_length=64),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Store an uploaded export. Nothing is written anywhere else.

    ``source_system`` names the system the file came from; re-importing the
    same system's export later must use the same name, so its rows are
    recognised. The file is read in the department's time zone; ``timezone``
    may name it, and naming any other is refused.
    """
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="Only CSV files are accepted")
    try:
        contents = await read_upload_limited(file, MAX_HISTORICAL_CSV_BYTES)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="CSV file exceeds the 40MB limit.",
        )
    await reject_if_malicious(
        db,
        contents,
        upload_kind="historical_import",
        detected_mime=None,
        user=current_user,
    )
    service = HistoricalImportService(db)
    try:
        record = await service.create(
            str(current_user.organization_id),
            str(current_user.id),
            file.filename,
            decode_upload(contents),
            source_system,
            timezone,
        )
    except Exception as exc:
        raise _http_error(exc)
    await log_audit_event(
        db=db,
        event_type="historical_import_uploaded",
        event_category="integrations",
        severity="INFO",
        event_data={
            "organization_id": str(current_user.organization_id),
            "import_id": record.id,
            "filename": record.source_filename,
            "source_system": record.source_system,
            "row_count": record.row_count,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return summary_view(record)


@router.get(
    "/{import_id}",
    response_model=HistoricalImportDetail,
    response_model_by_alias=True,
)
async def get_import(
    import_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """The import with its settings, how its rows route, and its batches."""
    service = HistoricalImportService(db)
    try:
        record = await service.get(str(current_user.organization_id), str(import_id))
        return await service.detail(record)
    except Exception as exc:
        raise _http_error(exc)


@router.patch(
    "/{import_id}",
    response_model=HistoricalImportDetail,
    response_model_by_alias=True,
)
async def update_import_settings(
    import_id: UUID,
    payload: HistoricalImportSettingsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Change the source system name, time zone, or how columns are read."""
    org = str(current_user.organization_id)
    service = HistoricalImportService(db)
    try:
        record = await service.get(org, str(import_id), for_update=True)
        await service.update_settings(
            record,
            source_system=payload.source_system,
            timezone_name=payload.timezone,
            column_mapping=payload.column_mapping,
            hour_columns=payload.hour_columns,
            call_columns=payload.call_columns,
        )
        record = await service.get(org, str(import_id))
        return await service.detail(record)
    except Exception as exc:
        raise _http_error(exc)


@router.post(
    "/{import_id}/shift-batches",
    response_model=ShiftBatchesCreated,
    status_code=status.HTTP_201_CREATED,
)
async def create_shift_batches(
    import_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Send the shift and on-call rows to shift review, in month batches.

    Nothing is written to the schedule until each batch is committed on the
    shift history import screen.
    """
    org = str(current_user.organization_id)
    service = HistoricalImportService(db)
    try:
        batches = await service.create_shift_batches(
            org, str(import_id), str(current_user.id)
        )
    except Exception as exc:
        raise _http_error(exc)
    await log_audit_event(
        db=db,
        event_type="historical_import_shift_batches_created",
        event_category="integrations",
        severity="INFO",
        event_data={
            "organization_id": org,
            "import_id": str(import_id),
            "batch_ids": [b.id for b in batches],
            "row_count": sum(b.row_count for b in batches),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return {"batches": [batch_view(b) for b in batches]}


@router.delete("/{import_id}/shift-batches", response_model=OpenBatchesDiscarded)
async def discard_open_shift_batches(
    import_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Throw away the shift batches still in review. Committed batches stay."""
    org = str(current_user.organization_id)
    service = HistoricalImportService(db)
    try:
        discarded = await service.discard_open_batches(org, str(import_id))
    except Exception as exc:
        raise _http_error(exc)
    await log_audit_event(
        db=db,
        event_type="historical_import_shift_batches_discarded",
        event_category="integrations",
        severity="INFO",
        event_data={
            "organization_id": org,
            "import_id": str(import_id),
            "discarded": discarded,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return {"discarded": discarded}


@router.get("/{import_id}/log")
async def download_log(
    import_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """A CSV with one line per record each row became, and where it stands."""
    service = HistoricalImportService(db)
    try:
        record = await service.get(str(current_user.organization_id), str(import_id))
        lines = await service.log_rows(record)
    except Exception as exc:
        raise _http_error(exc)

    def stream():
        chunks = SafeCsvChunks()
        for count, line in enumerate(lines, start=1):
            chunks.writerow(line)
            if count % 1000 == 0:
                yield chunks.drain()
        yield chunks.drain()

    return StreamingResponse(
        stream_for_excel(stream()),
        media_type="text/csv",
        headers={
            "Content-Disposition": 'attachment; filename="historical_import_log.csv"'
        },
    )


@router.delete("/{import_id}", status_code=status.HTTP_204_NO_CONTENT)
async def discard_import(
    import_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Delete the import and its batches still in review.

    Batches already committed are kept, and so is the ledger of the rows they
    wrote: what they imported is ordinary data now.
    """
    org = str(current_user.organization_id)
    service = HistoricalImportService(db)
    try:
        discarded = await service.discard(org, str(import_id))
    except Exception as exc:
        raise _http_error(exc)
    await log_audit_event(
        db=db,
        event_type="historical_import_discarded",
        event_category="integrations",
        severity="INFO",
        event_data={
            "organization_id": org,
            "import_id": str(import_id),
            "open_batches_discarded": discarded,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.get("/{import_id}/admin", response_model=AdminPreview)
async def get_admin_preview(
    import_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """What committing the administrative rows would write, and what stops it."""
    service = HistoricalImportService(db)
    try:
        record = await service.get(str(current_user.organization_id), str(import_id))
        return await service.admin_preview(record)
    except Exception as exc:
        raise _http_error(exc)


@router.put("/{import_id}/admin-settings", response_model=AdminPreview)
async def update_admin_settings(
    import_id: UUID,
    payload: AdminSettingsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Set which columns describe an entry and which category each row takes."""
    org = str(current_user.organization_id)
    service = HistoricalImportService(db)
    try:
        record = await service.get(org, str(import_id), for_update=True)
        await service.update_admin_settings(record, payload.model_dump())
        return await service.admin_preview(await service.get(org, str(import_id)))
    except Exception as exc:
        raise _http_error(exc)


@router.put("/{import_id}/members", response_model=AdminPreview)
async def update_member_mappings(
    import_id: UUID,
    payload: MemberMappingsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Decide who a member is, or create them as an archived former member."""
    org = str(current_user.organization_id)
    service = HistoricalImportService(db)
    members = {
        key: (value.model_dump(exclude_none=True) if value is not None else None)
        for key, value in payload.members.items()
    }
    try:
        record = await service.get(org, str(import_id), for_update=True)
        await service.update_member_mappings(record, members)
        return await service.admin_preview(await service.get(org, str(import_id)))
    except Exception as exc:
        raise _http_error(exc)


@router.post("/{import_id}/admin/commit", response_model=AdminPreview)
async def commit_admin_hours(
    import_id: UUID,
    payload: Optional[AdminCommitRequest] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Write the administrative rows as approved Admin Hours entries. Rows
    already imported are skipped. ``POST /{import_id}/undo/admin`` takes them
    back."""
    org = str(current_user.organization_id)
    service = HistoricalImportService(db)
    try:
        counts = await service.commit_admin(
            org,
            str(import_id),
            str(current_user.id),
            confirm_long_rows=payload.confirm_long_rows if payload else None,
        )
    except Exception as exc:
        raise _http_error(exc)
    await log_audit_event(
        db=db,
        event_type="historical_import_admin_hours_committed",
        event_category="integrations",
        severity="INFO",
        event_data={"organization_id": org, "import_id": str(import_id), **counts},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    try:
        return await service.admin_preview(await service.get(org, str(import_id)))
    except Exception as exc:
        raise _http_error(exc)


@router.get("/{import_id}/training", response_model=TrainingPreview)
async def get_training_preview(
    import_id: UUID,
    search: str = Query("", max_length=200),
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """What committing the training rows would write, with one page of the
    file's subjects and their course mappings."""
    service = HistoricalImportService(db)
    try:
        record = await service.get(str(current_user.organization_id), str(import_id))
        return await service.training_preview(
            record, search=search, offset=offset, limit=limit
        )
    except Exception as exc:
        raise _http_error(exc)


@router.patch("/{import_id}/training-settings", response_model=TrainingPreview)
async def update_training_settings(
    import_id: UUID,
    payload: TrainingSettingsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Set the training columns, map subjects to courses, or decide what to do
    with provider rows no synced record matches."""
    org = str(current_user.organization_id)
    service = HistoricalImportService(db)
    try:
        record = await service.get(org, str(import_id), for_update=True)
        await service.update_training_settings(
            record, payload.model_dump(exclude_unset=True)
        )
        return await service.training_preview(await service.get(org, str(import_id)))
    except Exception as exc:
        raise _http_error(exc)


@router.post(
    "/{import_id}/training/accept-suggestions", response_model=SuggestionsAccepted
)
async def accept_suggested_courses(
    import_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Map every unmapped subject that has a course suggestion."""
    org = str(current_user.organization_id)
    service = HistoricalImportService(db)
    try:
        record = await service.get(org, str(import_id), for_update=True)
        return {"mapped": await service.accept_suggested_courses(record)}
    except Exception as exc:
        raise _http_error(exc)


@router.get("/{import_id}/drills", response_model=DrillPreview)
async def get_drill_preview(
    import_id: UUID,
    offset: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """The CompanyDrill rows by date: which dates have enough members to
    become held drills, and the attendance requirements they can count
    toward."""
    service = HistoricalImportService(db)
    try:
        record = await service.get(str(current_user.organization_id), str(import_id))
        return await service.drill_preview(record, offset=offset, limit=limit)
    except Exception as exc:
        raise _http_error(exc)


@router.post("/{import_id}/drills/commit", response_model=DrillPreview)
async def commit_drills(
    import_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Make each qualifying drill date a held training session linked to the
    chosen requirements, and attach the members' imported records to it. Run
    after the training rows are imported; running it again creates nothing
    twice and re-links the sessions to the requirements chosen now."""
    org = str(current_user.organization_id)
    service = HistoricalImportService(db)
    try:
        counts = await service.commit_drills(org, str(import_id), str(current_user.id))
    except Exception as exc:
        raise _http_error(exc)
    await log_audit_event(
        db=db,
        event_type="historical_import_drills_committed",
        event_category="integrations",
        severity="INFO",
        event_data={"organization_id": org, "import_id": str(import_id), **counts},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    try:
        return await service.drill_preview(await service.get(org, str(import_id)))
    except Exception as exc:
        raise _http_error(exc)


@router.get("/{import_id}/meetings", response_model=MeetingPreview)
async def get_meeting_preview(
    import_id: UUID,
    offset: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """The business meeting rows by date: which dates in the chosen look-back
    have enough members to become past meetings, and each member's count."""
    service = HistoricalImportService(db)
    try:
        record = await service.get(str(current_user.organization_id), str(import_id))
        return await service.meeting_preview(record, offset=offset, limit=limit)
    except Exception as exc:
        raise _http_error(exc)


@router.patch("/{import_id}/meeting-settings", response_model=MeetingPreview)
async def update_meeting_settings(
    import_id: UUID,
    payload: MeetingSettingsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Set how meetings are found: the column marking them, or the meeting
    schedule, how many members a date needs, and how far back to go."""
    org = str(current_user.organization_id)
    service = HistoricalImportService(db)
    try:
        record = await service.get(org, str(import_id), for_update=True)
        await service.update_meeting_settings(
            record, payload.model_dump(exclude_unset=True)
        )
        return await service.meeting_preview(await service.get(org, str(import_id)))
    except Exception as exc:
        raise _http_error(exc)


@router.post("/{import_id}/meetings/commit", response_model=MeetingPreview)
async def commit_meetings(
    import_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Make each qualifying date a past Business Meeting event and meeting
    record, the members on its rows present and every other current member
    listed absent. None counts toward voting until a secretary confirms it;
    running it again creates nothing twice."""
    org = str(current_user.organization_id)
    service = HistoricalImportService(db)
    try:
        counts = await service.commit_meetings(
            org, str(import_id), str(current_user.id)
        )
    except Exception as exc:
        raise _http_error(exc)
    await log_audit_event(
        db=db,
        event_type="historical_import_meetings_committed",
        event_category="integrations",
        severity="INFO",
        event_data={"organization_id": org, "import_id": str(import_id), **counts},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    try:
        return await service.meeting_preview(await service.get(org, str(import_id)))
    except Exception as exc:
        raise _http_error(exc)


@router.post("/{import_id}/training/commit", response_model=TrainingPreview)
async def commit_training(
    import_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Write the training rows as completed training records. Rows already
    imported, and rows a provider sync already recorded, are skipped. The
    caller's own rows stay pending for another officer to import.
    ``POST /{import_id}/undo/training`` takes them back."""
    org = str(current_user.organization_id)
    service = HistoricalImportService(db)
    try:
        counts = await service.commit_training(
            org, str(import_id), str(current_user.id)
        )
    except Exception as exc:
        raise _http_error(exc)
    await log_audit_event(
        db=db,
        event_type="historical_import_training_committed",
        event_category="integrations",
        severity="INFO",
        event_data={"organization_id": org, "import_id": str(import_id), **counts},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    try:
        return await service.training_preview(await service.get(org, str(import_id)))
    except Exception as exc:
        raise _http_error(exc)


# ---------------------------------------------------------------------------
# Staffing roster
# ---------------------------------------------------------------------------


@router.get("/{import_id}/staffing", response_model=StaffingPreview)
async def staffing_preview(
    import_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """The staffing files, how their columns are read, and how they join."""
    try:
        return await HistoricalStaffingService(db).preview(
            str(current_user.organization_id), str(import_id)
        )
    except Exception as exc:
        raise _http_error(exc)


@router.post("/{import_id}/staffing/{kind}", response_model=StaffingPreview)
async def upload_staffing_file(
    import_id: UUID,
    kind: StaffingFileKind,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Store the seats or events file, replacing one of that kind. Nothing is
    written anywhere else."""
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="Only CSV files are accepted")
    try:
        contents = await read_upload_limited(file, MAX_HISTORICAL_CSV_BYTES)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="CSV file exceeds the 40MB limit.",
        )
    await reject_if_malicious(
        db,
        contents,
        upload_kind="historical_import",
        detected_mime=None,
        user=current_user,
    )
    org = str(current_user.organization_id)
    service = HistoricalStaffingService(db)
    try:
        stored = await service.upload(
            org,
            str(import_id),
            kind,
            file.filename,
            decode_upload(contents),
            str(current_user.id),
        )
    except Exception as exc:
        raise _http_error(exc)
    await log_audit_event(
        db=db,
        event_type="historical_import_staffing_uploaded",
        event_category="integrations",
        severity="INFO",
        event_data=file_audit_data(stored),
        user_id=str(current_user.id),
        username=current_user.username,
    )
    try:
        return await service.preview(org, str(import_id))
    except Exception as exc:
        raise _http_error(exc)


@router.patch("/{import_id}/staffing/{kind}", response_model=StaffingPreview)
async def update_staffing_mapping(
    import_id: UUID,
    kind: StaffingFileKind,
    payload: StaffingMappingUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Replace which column feeds which field of one staffing file."""
    org = str(current_user.organization_id)
    service = HistoricalStaffingService(db)
    try:
        await service.update_mapping(org, str(import_id), kind, payload.column_mapping)
        return await service.preview(org, str(import_id))
    except Exception as exc:
        raise _http_error(exc)


@router.delete("/{import_id}/staffing/{kind}", response_model=StaffingPreview)
async def remove_staffing_file(
    import_id: UUID,
    kind: StaffingFileKind,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Delete one staffing file and its rows."""
    org = str(current_user.organization_id)
    service = HistoricalStaffingService(db)
    try:
        removed = await service.remove(org, str(import_id), kind)
    except Exception as exc:
        raise _http_error(exc)
    if removed:
        await log_audit_event(
            db=db,
            event_type="historical_import_staffing_removed",
            event_category="integrations",
            severity="INFO",
            event_data={
                "organization_id": org,
                "import_id": str(import_id),
                "kind": kind,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
    try:
        return await service.preview(org, str(import_id))
    except Exception as exc:
        raise _http_error(exc)


@router.get(
    "/{import_id}/staffing/mapping/{list_name}", response_model=StaffingMappingView
)
async def staffing_mapping(
    import_id: UUID,
    list_name: StaffingMappingList,
    search: str = Query("", max_length=100),
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """One page of activities, shift seat titles or event titles, with what
    each is suggested and decided to be."""
    try:
        return await HistoricalStaffingService(db).mapping_view(
            str(current_user.organization_id),
            str(import_id),
            list_name,
            search=search,
            offset=offset,
            limit=limit,
        )
    except Exception as exc:
        raise _http_error(exc)


@router.patch(
    "/{import_id}/staffing/mapping/{list_name}", response_model=StaffingMappingView
)
async def update_staffing_decisions(
    import_id: UUID,
    list_name: StaffingMappingList,
    payload: StaffingDecisionsUpdate,
    search: str = Query("", max_length=100),
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Decide what activities are or what seat titles mean. A title may only
    take one of the department's own seats or outreach roles."""
    org = str(current_user.organization_id)
    service = HistoricalStaffingService(db)
    try:
        await service.update_decisions(
            org, str(import_id), list_name, payload.decisions
        )
        return await service.mapping_view(
            org, str(import_id), list_name, search=search, offset=offset, limit=limit
        )
    except Exception as exc:
        raise _http_error(exc)


@router.post(
    "/{import_id}/staffing/mapping/{list_name}/accept-suggestions",
    response_model=SuggestionsAccepted,
)
async def accept_staffing_suggestions(
    import_id: UUID,
    list_name: StaffingMappingList,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Take every suggestion in one list that has no decision yet."""
    try:
        accepted = await HistoricalStaffingService(db).accept_suggestions(
            str(current_user.organization_id), str(import_id), list_name
        )
    except Exception as exc:
        raise _http_error(exc)
    return {"mapped": accepted}


@router.get("/{import_id}/staffing/commit", response_model=StaffingCommitPreview)
async def staffing_commit_preview(
    import_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """What writing the roster would do, what it leaves out and why, and the
    members still to decide."""
    try:
        return await HistoricalStaffingCommitService(db).preview(
            str(current_user.organization_id), str(import_id)
        )
    except Exception as exc:
        raise _http_error(exc)


@router.patch("/{import_id}/staffing/options", response_model=StaffingCommitPreview)
async def update_staffing_options(
    import_id: UUID,
    payload: StaffingOptionsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Whether events with no seats become calendar events, and whether a name
    on the events sheet is attendance rather than a sign-up."""
    org = str(current_user.organization_id)
    service = HistoricalStaffingCommitService(db)
    try:
        await service.set_options(
            org,
            str(import_id),
            include_unstaffed=payload.include_unstaffed,
            signups_are_attendance=payload.signups_are_attendance,
        )
        return await service.preview(org, str(import_id))
    except Exception as exc:
        raise _http_error(exc)


@router.put("/{import_id}/staffing/members", response_model=StaffingCommitPreview)
async def update_staffing_members(
    import_id: UUID,
    payload: MemberMappingsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Decide who a member the roster names is. Shared with the import's
    other steps."""
    org = str(current_user.organization_id)
    service = HistoricalStaffingCommitService(db)
    members = {
        key: (value.model_dump(exclude_none=True) if value is not None else None)
        for key, value in payload.members.items()
    }
    try:
        await service.update_members(org, str(import_id), members)
        return await service.preview(org, str(import_id))
    except Exception as exc:
        raise _http_error(exc)


@router.get("/{import_id}/staffing/unfilled", response_model=StaffingUnfilledView)
async def staffing_unfilled(
    import_id: UUID,
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Unfilled seats, newest first: skipped unless a member is assigned."""
    try:
        return await HistoricalStaffingCommitService(db).unfilled_view(
            str(current_user.organization_id),
            str(import_id),
            offset=offset,
            limit=limit,
        )
    except Exception as exc:
        raise _http_error(exc)


@router.patch("/{import_id}/staffing/unfilled", response_model=StaffingUnfilledView)
async def assign_staffing_unfilled(
    import_id: UUID,
    payload: StaffingUnfilledUpdate,
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Assign members of this department to unfilled seats."""
    org = str(current_user.organization_id)
    service = HistoricalStaffingCommitService(db)
    try:
        await service.assign_unfilled(org, str(import_id), payload.assignments)
        return await service.unfilled_view(
            org, str(import_id), offset=offset, limit=limit
        )
    except Exception as exc:
        raise _http_error(exc)


@router.get("/{import_id}/staffing/leftovers", response_model=StaffingLeftoversView)
async def staffing_leftovers(
    import_id: UUID,
    kind: str = Query(..., pattern="^(signups|hours)$"),
    member_id: Optional[str] = Query(None, max_length=36),
    date_from: Optional[date] = Query(None),
    date_to: Optional[date] = Query(None),
    show_resolved: bool = Query(False),
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Every roster seat that pairs with no hours entry (``kind=signups``), or
    every hours entry on the roster's days that pairs with no seat
    (``kind=hours``), to pair by hand or mark reviewed."""
    try:
        return await HistoricalStaffingCommitService(db).leftovers_view(
            str(current_user.organization_id),
            str(import_id),
            kind=kind,
            member_id=member_id,
            date_from=date_from,
            date_to=date_to,
            show_resolved=show_resolved,
            offset=offset,
            limit=limit,
        )
    except Exception as exc:
        raise _http_error(exc)


@router.patch("/{import_id}/staffing/leftovers", status_code=204)
async def update_staffing_leftovers(
    import_id: UUID,
    payload: StaffingLeftoversUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Pair roster seats with their member's hours entries by hand, unpair
    them, or mark leftovers reviewed. Written when the roster is written."""
    try:
        await HistoricalStaffingCommitService(db).update_leftovers(
            str(current_user.organization_id),
            str(import_id),
            payload.pairs,
            payload.reviewed,
        )
    except Exception as exc:
        raise _http_error(exc)


@router.post(
    "/{import_id}/staffing/leftovers/review-shown",
    response_model=StaffingLeftoversReviewed,
)
async def review_shown_staffing_leftovers(
    import_id: UUID,
    payload: StaffingLeftoversReviewShown,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Mark reviewed every open leftover the list shows for these filters,
    across every page. Returns how many were marked; a repeat marks none."""
    try:
        count = await HistoricalStaffingCommitService(db).review_shown_leftovers(
            str(current_user.organization_id),
            str(import_id),
            kind=payload.kind,
            member_id=payload.member_id,
            date_from=payload.date_from,
            date_to=payload.date_to,
        )
    except Exception as exc:
        raise _http_error(exc)
    return {"reviewed": count}


@router.post("/{import_id}/staffing/commit", response_model=StaffingCommitPreview)
async def commit_staffing(
    import_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Write the roster: crew seats on shifts, check-ins and outreach roles at
    calendar events. Each seat is paired with its member's overlapping hours
    entry and seated on that shift. Credits no hours. Safe to run again, and
    undone with the import's staffing undo."""
    org = str(current_user.organization_id)
    service = HistoricalStaffingCommitService(db)
    try:
        counts = await service.commit(org, str(import_id), str(current_user.id))
    except Exception as exc:
        raise _http_error(exc)
    await log_audit_event(
        db=db,
        event_type="historical_import_staffing_committed",
        event_category="integrations",
        severity="INFO",
        event_data={"organization_id": org, "import_id": str(import_id), **counts},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    try:
        return await service.preview(org, str(import_id))
    except Exception as exc:
        raise _http_error(exc)


@router.get("/{import_id}/undo", response_model=UndoPreview)
async def undo_preview(
    import_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """What undoing each committed step would remove, and which records it
    keeps because an officer has changed them since the import wrote them."""
    service = HistoricalImportService(db)
    try:
        record = await service.get(str(current_user.organization_id), str(import_id))
        return await HistoricalImportUndoService(db).preview(record)
    except Exception as exc:
        raise _http_error(exc)


@router.post("/{import_id}/undo/{step}", response_model=UndoResult)
async def undo_step(
    import_id: UUID,
    step: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
):
    """Remove what one committed step wrote, so it can be decided again and
    recommitted. Records changed since the import are kept, and so are the
    former members it created that something else still refers to. A step a
    later one builds on is refused until that step is undone."""
    if step not in UNDOABLE_STEPS:
        raise HTTPException(status_code=404, detail="That step cannot be undone.")
    org = str(current_user.organization_id)
    service = HistoricalImportService(db)
    undo = HistoricalImportUndoService(db)
    try:
        record = await service.get(org, str(import_id), for_update=True)
        counts = await undo.undo(record, step, str(current_user.id))
        await db.commit()
    except Exception as exc:
        await db.rollback()
        raise _http_error(exc)
    if undo.waiver_notices:
        # After the commit, so no member is told of a void that rolled back;
        # never failing the undo, which has already happened.
        try:
            await send_member_notices(db, org, undo.waiver_notices)
        except Exception:
            logger.exception(
                "Failed to email the waiver requests import {} voided", import_id
            )
    await log_audit_event(
        db=db,
        event_type="historical_import_step_undone",
        event_category="integrations",
        severity="WARNING",
        event_data={
            "organization_id": org,
            "import_id": str(import_id),
            "step": step,
            **counts,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    try:
        record = await service.get(org, str(import_id))
        return {"step": step, **counts, "preview": await undo.preview(record)}
    except Exception as exc:
        raise _http_error(exc)
