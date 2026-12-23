"""
Reports API Endpoints

Endpoints for report generation, saved report management,
and report export.
"""

import asyncio
from dataclasses import dataclass
from datetime import date, datetime, timezone
from typing import Any, List, Optional
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permission, user_has_permission
from app.api.prospect_privacy import get_hidden_prospect_ids
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.security_middleware import check_rate_limit
from app.core.utils import ensure_found, safe_error_detail
from app.models.analytics import SavedReport
from app.models.user import Organization, User
from app.schemas.reports import (
    GoogleSheetsExportResponse,
    GoogleSheetsExportStatus,
    ReportExportRequest,
    ReportExportSource,
    ReportRequest,
    SavedReportCreate,
    SavedReportResponse,
    SavedReportUpdate,
)
from app.services.directory_account_service import DirectoryAccountService
from app.services.document_provenance import preparer_label
from app.services.google_sheets_export import (
    GoogleSheetsExporter,
    GoogleSheetsExportError,
    SheetsTarget,
    target_for,
)
from app.services.integration_services.google_workspace_service import (
    GOOGLE_WORKSPACE_PROVIDER,
)
from app.services.report_export import (
    XLSX_MEDIA_TYPE,
    export_filename,
    render_report_csv,
    render_report_pdf,
    render_report_xlsx,
)
from app.services.report_tables import (
    ExportTable,
    build_export_table,
    export_spec,
    report_title,
)
from app.services.reports_service import ReportsService
from app.services.saved_report_schedule import (
    PII_REPORT_PERMISSIONS as _PII_REPORT_PERMISSIONS,
)
from app.services.saved_report_schedule import (
    REPORT_PERIODS,
    clear_retry,
    disallowed_pii_recipients,
    next_run_on_or_after,
    report_dates,
    report_read_permissions,
    validate_schedule,
)
from app.utils.election_pdf_style import department_identity
from app.utils.model_updates import apply_updates
from app.utils.org_timezone import format_in_org_timezone, resolve_org_today
from app.utils.report_number import new_report_number

router = APIRouter()

# A handful of report types enumerate people and their personal data — the member
# roster returns email/membership number, the pipeline overview returns applicant
# name/email/PII. `reports.view` alone let a holder read that PII even without the
# permission that gates the same data at its source, so each PII-bearing report
# additionally requires the read permission for the underlying record type
# (RPT-3, owner decision 2026-08-09). Report types absent from this map carry only
# aggregate/operational data and stay at `reports.view`.
#
# training_summary/training_progress/annual_training/certification_expiration/
# compliance_status all return per-member name + training/compliance detail
# (course names, certification numbers, compliance %) sourced from
# TrainingRecord/TrainingRequirement — org-wide access to that same data is
# gated behind training.manage at its source (training.py's /records,
# /compliance-matrix). admin_hours returns per-member name + hours + status
# from AdminHoursEntry, gated behind admin_hours.manage at its source. None of
# the five was in this map, so `reports.view` alone bypassed the source gate.
# GET /saved has no pagination and returns the org's full active set on every
# load; a cap on writes here is what keeps that read bounded (RPT-29).
MAX_ACTIVE_SAVED_REPORTS_PER_ORG = 200

# The map itself lives in saved_report_schedule so the scheduled sender, which
# has no request to hang a dependency on, enforces the identical gate.
PII_REPORT_PERMISSIONS = _PII_REPORT_PERMISSIONS


def _may_read_report(current_user: User, report_type: str) -> bool:
    """Whether the caller holds any permission that opens ``report_type``
    (``report_read_permissions``: the source permission and its alternates)."""
    needed = report_read_permissions(report_type)
    return not needed or any(user_has_permission(current_user, p) for p in needed)


def _enforce_report_pii_permission(current_user: User, report_type: str) -> None:
    """Require the source-record read permission for a PII-bearing report type."""
    required = PII_REPORT_PERMISSIONS.get(report_type)
    if required and not _may_read_report(current_user, report_type):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                f"This report exposes protected member data and requires the "
                f"'{required}' permission"
            ),
        )


def _iso_date(value: Any) -> Optional[str]:
    # A saved report's fixed dates come back from its JSON filters as text,
    # a relative period's as dates.
    if value is None or value == "":
        return None
    return value.isoformat() if hasattr(value, "isoformat") else str(value)


async def _active_saved_report(
    db: AsyncSession, report_id: str, current_user: User
) -> SavedReport:
    """The caller's organization's active saved report, or 404."""
    result = await db.execute(
        select(SavedReport).where(
            SavedReport.id == report_id,
            SavedReport.organization_id == str(current_user.organization_id),
            SavedReport.is_active.is_(True),
        )
    )
    return ensure_found(result.scalar_one_or_none(), "Saved report")


async def _saved_report_dates(
    db: AsyncSession, filters: dict, current_user: User
) -> tuple[Optional[Any], Optional[Any]]:
    """A saved report's dates as of today in the department's calendar.

    A relative period (filters.period) runs for the period as of today, the
    same way the scheduled send resolves it — and the same way for Run and
    for a download, so the file matches what Run showed.
    """
    return report_dates(
        filters, await resolve_org_today(db, str(current_user.organization_id))
    )


# ============================================
# Report Generation
# ============================================


@router.get("/available")
async def get_available_reports(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("reports.view")),
):
    """Get list of available reports"""
    service = ReportsService(db)
    catalog = await service.get_available_reports()
    # Hide PII-bearing reports the caller can't run, so the UI doesn't offer a
    # report that /generate will 403 on (RPT-3).
    reports = catalog.get("available_reports")
    if isinstance(reports, list):
        catalog["available_reports"] = [
            r
            for r in reports
            if not (
                isinstance(r, dict)
                and r.get("id") in PII_REPORT_PERMISSIONS
                and not _may_read_report(current_user, r["id"])
            )
        ]
    return catalog


@router.post("/generate")
async def generate_report(
    request: ReportRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("reports.view")),
    hidden_prospect_ids: set[str] = Depends(get_hidden_prospect_ids),
):
    """Generate a report"""
    _enforce_report_pii_permission(current_user, request.report_type)
    service = ReportsService(db)
    report = await service.generate_report(
        current_user.organization_id,
        request.report_type,
        start_date=request.start_date,
        end_date=request.end_date,
        filters=request.filters,
        hidden_prospect_ids=hidden_prospect_ids,
        current_user=current_user,
    )

    if "error" in report:
        raise HTTPException(status_code=400, detail=report["error"])

    return report


@dataclass(frozen=True)
class _ExportRun:
    """A report re-run for an export, and what its audit row records."""

    report_type: str
    filters: dict[str, Any]
    start_date: Optional[date]
    end_date: Optional[date]
    title: Optional[str]
    saved_report_id: Optional[str]
    table: ExportTable

    def audit_data(self, export_format: str, **extra: Any) -> dict[str, Any]:
        # Ids and parameters only, never the report's content.
        return {
            "report_type": self.report_type,
            "format": export_format,
            "saved_report_id": self.saved_report_id,
            "start_date": _iso_date(self.start_date),
            "end_date": _iso_date(self.end_date),
            "filter_keys": sorted(str(key) for key in self.filters),
            "row_count": len(self.table.rows),
            **extra,
        }


async def _run_for_export(
    source: ReportExportSource,
    db: AsyncSession,
    current_user: User,
    hidden_prospect_ids: set[str],
) -> _ExportRun:
    """Re-run the report an export names, under Generate's and Run's gates.

    Every export path goes through here, so a download and a Google Sheet are
    refused for exactly the same callers.
    """
    title: Optional[str] = None
    saved_report_id: Optional[str] = None
    if source.saved_report_id is not None:
        saved = await _active_saved_report(db, source.saved_report_id, current_user)
        report_type = saved.report_type
        filters = saved.filters or {}
        start_date, end_date = await _saved_report_dates(db, filters, current_user)
        title = saved.name
        saved_report_id = str(saved.id)
    else:
        report_type = str(source.report_type)
        filters = source.filters or {}
        start_date, end_date = source.start_date, source.end_date

    _enforce_report_pii_permission(current_user, report_type)
    if report_type not in export_spec():
        raise HTTPException(
            status_code=400, detail=f"Unknown report type '{report_type}'"
        )

    report = await ReportsService(db).generate_report(
        current_user.organization_id,
        report_type,
        start_date=start_date,
        end_date=end_date,
        filters=filters,
        hidden_prospect_ids=hidden_prospect_ids,
        current_user=current_user,
    )
    if "error" in report:
        raise HTTPException(status_code=400, detail=report["error"])
    return _ExportRun(
        report_type=report_type,
        filters=filters,
        start_date=start_date,
        end_date=end_date,
        title=title,
        saved_report_id=saved_report_id,
        table=build_export_table(report_type, report, title=title),
    )


@router.post("/export")
async def export_report(
    request: ReportExportRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("reports.view")),
    hidden_prospect_ids: set[str] = Depends(get_hidden_prospect_ids),
):
    """Download a report as PDF, CSV or an Excel workbook (``xlsx``).

    The report is run again here, under the same gates as Generate and Run,
    rather than printed from rows the browser holds: the file is what the
    server would show this caller, and the audit row records a fact. A report
    listing members' personal data also needs the permission that guards that
    data at its source (RPT-3).

    **Requires permission: reports.view**
    """
    run = await _run_for_export(request, db, current_user, hidden_prospect_ids)
    report_type, title, table = run.report_type, run.title, run.table
    start_date, end_date = run.start_date, run.end_date

    org_id = str(current_user.organization_id)
    today = await resolve_org_today(db, org_id)
    report_number: Optional[str] = None
    if request.format == "pdf":
        report_number = new_report_number(today)
        organization = (
            await db.execute(select(Organization).where(Organization.id == org_id))
        ).scalar_one_or_none()
        parameters = []
        if title is not None:
            parameters.append(("Report", report_title(report_type)))
        if start_date or end_date:
            parameters.append(
                ("Period", f"{start_date or 'start'} to {end_date or 'today'}")
            )
        content = await asyncio.to_thread(
            render_report_pdf,
            table,
            org_name=organization.name if organization else None,
            logo=organization.logo if organization else None,
            generated_at=format_in_org_timezone(
                datetime.now(timezone.utc), organization, "%Y-%m-%d %H:%M %Z"
            ),
            generated_by=await preparer_label(db, current_user),
            parameters=parameters,
            identity=department_identity(organization) or None,
            report_number=report_number,
            signature_lines=request.signature_lines,
        )
        media_type = "application/pdf"
    elif request.format == "xlsx":
        content = await asyncio.to_thread(render_report_xlsx, table)
        media_type = XLSX_MEDIA_TYPE
    else:
        content = render_report_csv(table)
        media_type = "text/csv; charset=utf-8"

    # Written after the file exists, so a refused or failed export leaves no
    # row.
    await log_audit_event(
        db=db,
        event_type="report_exported",
        event_category="reports",
        severity="info",
        # Printed on every page of a PDF, so a page traces back here.
        event_data=run.audit_data(request.format, report_number=report_number),
        user_id=str(current_user.id),
        organization_id=org_id,
    )

    filename = export_filename(table.title, today, request.format)
    # A saved report's own name can hold any script; a header carries only
    # latin-1 unless the name is RFC 5987 encoded (the file storage rule).
    quoted = quote(filename)
    disposition = (
        f"attachment; filename*=utf-8''{quoted}"
        if quoted != filename
        else f'attachment; filename="{filename}"'
    )
    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": disposition},
    )


async def _sheets_target(db: AsyncSession, organization_id: str) -> SheetsTarget:
    """The department's reports folder, or 409 when there is none to use.

    Only a connected, enabled Google Workspace integration that names a folder
    counts; the folder itself is checked by that integration's Test.
    """
    integration = await DirectoryAccountService(db).active_integration(
        organization_id, GOOGLE_WORKSPACE_PROVIDER
    )
    try:
        target = target_for(integration) if integration is not None else None
    except GoogleSheetsExportError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))
    if target is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Google Sheets export is not set up. An administrator connects "
                "Google Workspace and sets its reports folder."
            ),
        )
    return target


@router.get("/google-sheets/status", response_model=GoogleSheetsExportStatus)
async def google_sheets_export_status(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("reports.view")),
):
    """Whether the department can send reports to Google Sheets.

    Answers only yes or no; the folder and the account are an
    administrator's concern, on the Integrations page.

    **Requires permission: reports.view**
    """
    try:
        await _sheets_target(db, str(current_user.organization_id))
    except HTTPException:
        return GoogleSheetsExportStatus(available=False)
    return GoogleSheetsExportStatus(available=True)


@router.post("/export/google-sheets", response_model=GoogleSheetsExportResponse)
async def export_report_to_google_sheets(
    source: ReportExportSource,
    http_request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("reports.view")),
    hidden_prospect_ids: set[str] = Depends(get_hidden_prospect_ids),
):
    """Create a Google Sheet of a report in the department's Shared Drive.

    The report is re-run under exactly the download's gates, including the
    personal-data permission of RPT-3, and the sheet is the Excel workbook
    the download serves, converted by Drive. Anyone with access to that
    Shared Drive can read the sheet: what reaches it leaves The Logbook's
    permissions behind, which is the department's choice of folder.

    **Requires permission: reports.view**
    """
    # Each call makes a file in the department's drive and spends its Drive
    # quota; a double-click or a stuck key should not make dozens.
    await check_rate_limit(
        http_request,
        max_requests=10,
        window_seconds=60,
        lockout_seconds=60,
        scope="report_google_sheets_export",
        account=str(current_user.id),
    )
    org_id = str(current_user.organization_id)
    target = await _sheets_target(db, org_id)
    run = await _run_for_export(source, db, current_user, hidden_prospect_ids)
    today = await resolve_org_today(db, org_id)
    workbook = await asyncio.to_thread(render_report_xlsx, run.table)
    name = export_filename(run.table.title, today, "xlsx").removesuffix(".xlsx")
    try:
        created = await asyncio.to_thread(
            GoogleSheetsExporter(target).upload, name, workbook
        )
    except GoogleSheetsExportError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))

    # After the sheet exists, so a refused or failed export leaves no row;
    # the file id is what finds the sheet in Drive's own activity log.
    await log_audit_event(
        db=db,
        event_type="report_exported",
        event_category="reports",
        severity="info",
        event_data=run.audit_data("google_sheets", drive_file_id=created.file_id),
        user_id=str(current_user.id),
        organization_id=org_id,
    )
    return GoogleSheetsExportResponse(
        file_id=created.file_id, url=created.url, row_count=len(run.table.rows)
    )


# ============================================
# Saved / Scheduled Reports
# ============================================


def _saved_response(r: SavedReport) -> SavedReportResponse:
    return SavedReportResponse(
        id=str(r.id),
        name=r.name,
        description=r.description,
        report_type=r.report_type,
        filters=r.filters,
        is_scheduled=r.is_scheduled,
        schedule_frequency=r.schedule_frequency,
        schedule_day=r.schedule_day,
        email_recipients=r.email_recipients,
        last_run_at=r.last_run_at.isoformat() if r.last_run_at else None,
        next_run_at=(str(r.next_run_date) if r.next_run_date else None),
        # RPT2-29-2: the saved_report_delivery task now reads the schedule.
        enforced=bool(r.is_scheduled),
        created_by=str(r.created_by) if r.created_by else "",
        created_at=r.created_at.isoformat() if r.created_at else "",
        updated_at=r.updated_at.isoformat() if r.updated_at else "",
    )


async def _settle_schedule(
    db: AsyncSession, report: SavedReport, current_user: User
) -> None:
    """Validate a saved report's schedule as it now stands and set its next run.

    Raises HTTPException(400) for a schedule that could not be sent as saved,
    or that would email a PII-bearing report to someone the PII gate refuses
    (RPT2-29-2; see saved_report_schedule).
    """
    org_id = str(current_user.organization_id)
    recipients = [r.strip() for r in (report.email_recipients or []) if r.strip()]
    period = (report.filters or {}).get("period")
    if period is not None and period not in REPORT_PERIODS:
        raise HTTPException(
            status_code=400,
            detail=f"Unknown reporting period. Expected one of: {', '.join(REPORT_PERIODS)}",
        )
    try:
        validate_schedule(
            bool(report.is_scheduled),
            report.schedule_frequency,
            report.schedule_day,
            recipients,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    # A saved change starts the schedule afresh; an earlier send's unreached
    # recipients may no longer be on it.
    clear_retry(report)
    if not report.is_scheduled:
        report.next_run_date = None
        return
    refused = await disallowed_pii_recipients(
        db, org_id, report.report_type, recipients
    )
    if refused:
        raise HTTPException(
            status_code=400,
            detail=(
                "This report lists member data, so it can only be emailed to "
                "active members who hold the "
                f"'{PII_REPORT_PERMISSIONS[report.report_type]}' permission. "
                f"Not allowed: {', '.join(refused)}"
            ),
        )
    report.email_recipients = recipients
    today = await resolve_org_today(db, org_id)
    report.next_run_date = next_run_on_or_after(
        report.schedule_frequency or "", report.schedule_day, today
    )


@router.get("/saved", response_model=List[SavedReportResponse])
async def list_saved_reports(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("reports.view")),
):
    """List all saved report configurations for the organization"""
    result = await db.execute(
        select(SavedReport)
        .where(
            SavedReport.organization_id == str(current_user.organization_id),
            SavedReport.is_active.is_(True),
        )
        .order_by(SavedReport.name)
    )
    return [_saved_response(r) for r in result.scalars().all()]


@router.post("/saved", response_model=SavedReportResponse)
async def create_saved_report(
    request: SavedReportCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("reports.manage")),
):
    """Create a new saved report configuration"""
    # Saving (and especially scheduling) a PII-bearing report needs the same
    # permission as running it (RPT-3, RPT2-29-2).
    _enforce_report_pii_permission(current_user, request.report_type)
    count_result = await db.execute(
        select(func.count()).where(
            SavedReport.organization_id == str(current_user.organization_id),
            SavedReport.is_active.is_(True),
        )
    )
    if (count_result.scalar() or 0) >= MAX_ACTIVE_SAVED_REPORTS_PER_ORG:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "This organization has reached the maximum of "
                f"{MAX_ACTIVE_SAVED_REPORTS_PER_ORG} saved reports. "
                "Deactivate or delete an existing one before creating another."
            ),
        )
    report = SavedReport(
        organization_id=str(current_user.organization_id),
        name=request.name,
        description=request.description,
        report_type=request.report_type,
        filters=request.filters or {},
        is_scheduled=request.is_scheduled,
        schedule_frequency=request.schedule_frequency,
        schedule_day=request.schedule_day,
        email_recipients=request.email_recipients or [],
        created_by=str(current_user.id),
    )
    await _settle_schedule(db, report, current_user)
    db.add(report)
    await db.commit()
    await db.refresh(report)
    return _saved_response(report)


@router.patch("/saved/{report_id}", response_model=SavedReportResponse)
async def update_saved_report(
    report_id: str,
    request: SavedReportUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("reports.manage")),
):
    """Update a saved report configuration"""
    result = await db.execute(
        select(SavedReport).where(
            SavedReport.id == report_id,
            SavedReport.organization_id == str(current_user.organization_id),
            # Deleting is a soft delete; a deleted report stays gone here too.
            SavedReport.is_active.is_(True),
        )
    )
    report = ensure_found(result.scalar_one_or_none(), "Saved report")
    _enforce_report_pii_permission(current_user, report.report_type)

    update_data = request.model_dump(exclude_unset=True)
    try:
        apply_updates(report, update_data, skip={"organization_id", "id"})
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    schedule_fields = {
        "filters",
        "is_scheduled",
        "schedule_frequency",
        "schedule_day",
        "email_recipients",
    }
    if schedule_fields & update_data.keys():
        await _settle_schedule(db, report, current_user)

    await db.commit()
    await db.refresh(report)
    return _saved_response(report)


@router.delete("/saved/{report_id}")
async def delete_saved_report(
    report_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("reports.manage")),
):
    """Delete (soft-delete) a saved report"""
    result = await db.execute(
        select(SavedReport).where(
            SavedReport.id == report_id,
            SavedReport.organization_id == str(current_user.organization_id),
        )
    )
    report = ensure_found(result.scalar_one_or_none(), "Saved report")

    report.is_active = False
    await db.commit()
    return {"detail": "Saved report deleted"}


@router.post("/saved/{report_id}/run")
async def run_saved_report(
    report_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("reports.view")),
    hidden_prospect_ids: set[str] = Depends(get_hidden_prospect_ids),
):
    """Run a saved report immediately and return the results"""
    report = await _active_saved_report(db, report_id, current_user)

    _enforce_report_pii_permission(current_user, report.report_type)

    service = ReportsService(db)
    filters = report.filters or {}
    start_date, end_date = await _saved_report_dates(db, filters, current_user)
    report_data = await service.generate_report(
        current_user.organization_id,
        report.report_type,
        start_date=start_date,
        end_date=end_date,
        filters=filters,
        hidden_prospect_ids=hidden_prospect_ids,
        current_user=current_user,
    )

    if "error" in report_data:
        raise HTTPException(status_code=400, detail=report_data["error"])

    # Update last_run_at
    report.last_run_at = datetime.now(timezone.utc)
    await db.commit()

    return report_data
