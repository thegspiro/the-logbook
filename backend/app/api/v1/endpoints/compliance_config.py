"""
Compliance Requirements Configuration Endpoints

API endpoints for managing compliance configuration, profiles,
and compliance report generation/retrieval.
"""

from datetime import date
from typing import Any, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import EmailStr
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    get_current_user,
    require_permission,
    user_has_permission,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.security_middleware import check_rate_limit
from app.core.utils import ensure_found, handle_service_errors
from app.schemas.compliance_config import (
    ComplianceConfigCreate,
    ComplianceConfigResponse,
    ComplianceConfigUpdate,
    ComplianceProfileCreate,
    ComplianceProfileResponse,
    ComplianceProfileUpdate,
    ComplianceReportDetail,
    ComplianceReportGenerate,
    ComplianceReportSummary,
    MonthlyEmailPreviewRequest,
    MonthlyEmailPreviewResponse,
)
from app.schemas.event_count_requirement import (
    EventCountProgress,
    EventCountRequirementOption,
    EventCountRoster,
)
from app.services.compliance_config_service import (
    ComplianceConfigService,
    ComplianceReportService,
)
from app.services.event_count_requirement_service import (
    EventCountRequirementNotFound,
    EventCountRequirementService,
)
from app.services.monthly_training_emails import send_preview
from app.services.organization_service import OrganizationService

router = APIRouter()


# =============================================================================
# Compliance Configuration
# =============================================================================


@router.get("/config")
async def get_compliance_config(
    db: AsyncSession = Depends(get_db),
    # compliance.manage listed explicitly: manage does not imply view in this
    # permission model, and a custom position holding only compliance.manage
    # passes the write gates but could not hydrate the config page without it.
    current_user=Depends(require_permission("training.manage", "compliance.manage")),
):
    """Get the compliance requirements configuration for the organization."""
    async with handle_service_errors("Failed to fetch compliance config"):
        service = ComplianceConfigService(db)
        config = await service.get_config(current_user.organization_id)
        if not config:
            return None
        return ComplianceConfigResponse.model_validate(config)


# Personal data (e-mail addresses): the entry says the field changed,
# not what it holds.
_REDACTED_FIELDS = {"report_email_recipients"}


def _settings_snapshot(config, fields) -> dict[str, Any]:
    """The stored value of each field about to be written, before the write."""
    return {key: getattr(config, key, None) if config else None for key in fields}


async def _log_config_changes(
    db: AsyncSession, current_user, before: dict[str, Any], config, fields
) -> None:
    """Record which compliance settings changed, from what to what.

    These settings move every member's standing at once (the thresholds, and
    since 2026-11-02 how a month of leave reduces a target), so a department
    needs to see who changed one and when, the way a deleted profile is
    already recorded. Nothing is written when a save changed nothing.
    """
    changes: dict[str, Any] = {}
    for key in fields:
        old, new = before.get(key), getattr(config, key, None)
        if old == new:
            continue
        if key in _REDACTED_FIELDS:
            changes[key] = {"changed": True}
        else:
            changes[key] = {"from": old, "to": new}
    if not changes:
        return
    await log_audit_event(
        db=db,
        event_type="compliance_config_updated",
        event_category="training",
        severity="info",
        event_data={"changes": changes, "action": "compliance_config_updated"},
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.put("/config")
async def update_compliance_config(
    data: ComplianceConfigUpdate,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("settings.manage", "compliance.manage")),
):
    """Create or update compliance requirements configuration."""
    async with handle_service_errors("Failed to update compliance config"):
        service = ComplianceConfigService(db)
        # exclude_unset, not exclude_none: an omitted field means "leave this
        # alone," while an explicit null means "clear it" (nullable columns
        # only — apply_updates rejects a null against a NOT NULL column).
        update_data = data.model_dump(exclude_unset=True)
        before = _settings_snapshot(
            await service.get_config(current_user.organization_id), update_data
        )
        config = await service.create_or_update_config(
            organization_id=current_user.organization_id,
            data=update_data,
            updated_by=current_user.id,
        )
        await _log_config_changes(db, current_user, before, config, update_data)
        await db.commit()
        return ComplianceConfigResponse.model_validate(config)


# The previews that list members by name; see preview_monthly_training_email.
NAMED_REPORT_KINDS = frozenset({"officer_report", "chief_escalation"})

# Each preview is an email under the department's name. Twenty an hour per
# member covers previewing every kind after several rounds of changes; the
# button is not to be a way to mail as fast as it can be clicked.
_PREVIEWS_PER_HOUR = 20


@router.post("/monthly-emails/preview", response_model=MonthlyEmailPreviewResponse)
async def preview_monthly_training_email(
    data: MonthlyEmailPreviewRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("settings.manage", "compliance.manage")),
):
    """Send the caller this month's monthly training email of one kind.

    The same people who can save the monthly email settings can preview
    them. The officer report and chief's escalation also need
    ``training.manage``: they name members and their compliance, which the
    compliance matrix shows only with that permission (owner decision
    2026-12-10). The preview goes to the caller alone and records nothing
    that the real send reads. Each member may send twenty previews an hour,
    counted once across every address they sign in from.

    **Requires permission: settings.manage or compliance.manage**
    """
    if data.kind in NAMED_REPORT_KINDS and not user_has_permission(
        current_user, "training.manage"
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Previewing this email needs training.manage: it lists "
                "members' compliance by name"
            ),
        )
    # After the permission check, so a refused request spends nothing.
    await check_rate_limit(
        request,
        max_requests=_PREVIEWS_PER_HOUR,
        window_seconds=3600,
        lockout_seconds=0,
        scope="monthly_training_email_preview",
        account=str(current_user.id),
        across_addresses=True,
    )
    async with handle_service_errors("Failed to send the preview"):
        org = ensure_found(
            await OrganizationService(db).get_organization(
                current_user.organization_id
            ),
            "Organization",
        )
        sent, detail = await send_preview(db, org, current_user, data.kind)
        await log_audit_event(
            db=db,
            event_type="monthly_training_email_preview",
            event_category="training",
            severity="info",
            event_data={
                "kind": data.kind,
                "sent": sent,
                "action": "monthly_training_email_preview",
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        await db.commit()
        return MonthlyEmailPreviewResponse(sent=sent, detail=detail)


@router.post("/config/initialize")
async def initialize_compliance_config(
    data: ComplianceConfigCreate,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("settings.manage", "compliance.manage")),
):
    """Initialize compliance config (first-time setup)."""
    async with handle_service_errors("Failed to initialize compliance config"):
        service = ComplianceConfigService(db)
        existing = await service.get_config(current_user.organization_id)
        if existing:
            raise ValueError("Compliance configuration already exists")

        initial = data.model_dump()
        config = await service.create_or_update_config(
            organization_id=current_user.organization_id,
            data=initial,
            updated_by=current_user.id,
        )
        await _log_config_changes(
            db, current_user, dict.fromkeys(initial), config, initial
        )
        await db.commit()
        return ComplianceConfigResponse.model_validate(config)


# =============================================================================
# Available Requirements (for profile configuration UI)
# =============================================================================


@router.get("/config/requirements")
async def get_available_requirements(
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("training.manage", "compliance.manage")),
):
    """Get all training requirements available for compliance configuration."""
    async with handle_service_errors("Failed to fetch requirements"):
        service = ComplianceConfigService(db)
        requirements = await service.get_available_requirements(
            current_user.organization_id
        )
        return {"requirements": requirements}


@router.get("/config/positions")
async def get_available_positions(
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("training.manage", "compliance.manage")),
):
    """Get the positions a compliance profile can be scoped to."""
    async with handle_service_errors("Failed to fetch positions"):
        service = ComplianceConfigService(db)
        positions = await service.get_available_positions(current_user.organization_id)
        return {"positions": positions}


# =============================================================================
# Compliance Profiles
# =============================================================================
# Profiles (including per-category admin-hours requirements) are managed by
# compliance.manage as well as settings.manage: setting member requirements is
# the compliance officers' and elected officers' job, and most of them do not
# hold org-wide settings access.


@router.post("/config/profiles")
async def create_compliance_profile(
    data: ComplianceProfileCreate,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("settings.manage", "compliance.manage")),
):
    """Create a new compliance profile.

    An id sent in both requirement lists is stored as required only. A
    priority equal to another profile's is accepted: a member matched by both
    is graded by the older profile.
    """
    async with handle_service_errors("Failed to create profile"):
        service = ComplianceConfigService(db)
        profile = await service.create_profile(
            organization_id=current_user.organization_id,
            data=data.model_dump(),
        )
        await db.commit()
        return ComplianceProfileResponse.model_validate(profile)


@router.put("/config/profiles/{profile_id}")
async def update_compliance_profile(
    profile_id: str,
    data: ComplianceProfileUpdate,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("settings.manage", "compliance.manage")),
):
    """Update a compliance profile.

    An id required after the update leaves ``optional_requirement_ids``, even
    when the payload sent only ``required_requirement_ids``: the stored
    optional list is rewritten without it. A priority equal to another
    profile's is accepted: a member matched by both is graded by the older
    profile.
    """
    async with handle_service_errors("Failed to update profile"):
        service = ComplianceConfigService(db)
        # exclude_unset, not exclude_none: an omitted field means "leave this
        # alone," while an explicit null means "clear it" (e.g. resetting
        # compliant_threshold_override back to the org default).
        profile = await service.update_profile(
            profile_id=profile_id,
            organization_id=current_user.organization_id,
            data=data.model_dump(exclude_unset=True),
        )
        await db.commit()
        return ComplianceProfileResponse.model_validate(profile)


@router.delete("/config/profiles/{profile_id}")
async def delete_compliance_profile(
    profile_id: str,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("settings.manage", "compliance.manage")),
):
    """Delete a compliance profile."""
    async with handle_service_errors("Failed to delete profile"):
        service = ComplianceConfigService(db)
        profile_name = await service.delete_profile(
            profile_id=profile_id,
            organization_id=current_user.organization_id,
        )
        await log_audit_event(
            db=db,
            event_type="compliance_profile_deleted",
            event_category="training",
            severity="warning",
            event_data={
                "profile_id": profile_id,
                "profile_name": profile_name,
                "action": "compliance_profile_deleted",
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        await db.commit()
        return {"message": "Profile deleted"}


# =============================================================================
# Compliance Reports
# =============================================================================


@router.post("/reports/generate")
async def generate_compliance_report(
    data: ComplianceReportGenerate,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("training.manage")),
):
    """Generate a new compliance report (monthly or yearly)."""
    async with handle_service_errors("Failed to generate report"):
        service = ComplianceReportService(db)
        report = await service.generate_report(
            organization_id=current_user.organization_id,
            report_type=data.report_type,
            year=data.year,
            month=data.month,
            generated_by=current_user.id,
            send_email=data.send_email,
            additional_recipients=data.additional_recipients,
        )
        await db.commit()
        return ComplianceReportDetail.model_validate(report)


@router.get("/reports")
async def list_compliance_reports(
    report_type: Optional[str] = Query(None, description="Filter by type"),
    year: Optional[int] = Query(None, description="Filter by year"),
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("training.manage", "reports.view")),
):
    """List stored compliance reports."""
    async with handle_service_errors("Failed to list reports"):
        service = ComplianceReportService(db)
        result = await service.list_reports(
            organization_id=current_user.organization_id,
            report_type=report_type,
            year=year,
            limit=limit,
            offset=offset,
        )
        return {
            "reports": [
                ComplianceReportSummary.model_validate(r) for r in result["reports"]
            ],
            "total": result["total"],
            "limit": result["limit"],
            "offset": result["offset"],
        }


@router.get("/reports/{report_id}")
async def get_compliance_report(
    report_id: str,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("training.manage")),
):
    """Get a single compliance report with full data."""
    async with handle_service_errors("Failed to fetch report"):
        service = ComplianceReportService(db)
        report = ensure_found(
            await service.get_report(
                report_id=report_id,
                organization_id=current_user.organization_id,
            ),
            "Report",
        )
        return ComplianceReportDetail.model_validate(report)


@router.delete("/reports/{report_id}")
async def delete_compliance_report(
    report_id: str,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("settings.manage", "reports.manage")),
):
    """Delete a stored compliance report."""
    async with handle_service_errors("Failed to delete report"):
        service = ComplianceReportService(db)
        period_label = await service.delete_report(
            report_id=report_id,
            organization_id=current_user.organization_id,
        )
        await log_audit_event(
            db=db,
            event_type="compliance_report_deleted",
            event_category="training",
            severity="warning",
            event_data={
                "report_id": report_id,
                "period_label": period_label,
                "action": "compliance_report_deleted",
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        await db.commit()
        return {"message": "Report deleted"}


@router.post("/reports/{report_id}/email")
async def email_compliance_report(
    report_id: str,
    recipients: List[EmailStr],
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("training.manage", "reports.manage")),
):
    """Email an existing report to specified recipients."""
    async with handle_service_errors("Failed to email report"):
        service = ComplianceReportService(db)
        await service.email_existing_report(
            report_id=report_id,
            organization_id=current_user.organization_id,
            recipients=recipients,
            sent_by=str(current_user.id),
        )
        await db.commit()
        return {"message": f"Report emailed to {len(recipients)} recipient(s)"}


# =============================================================================
# Event Count Requirements ("3 outreach events a year")
# =============================================================================
# Read by compliance.view as well as compliance.manage: manage does not imply
# view in this permission model, and the officers who set the requirements
# are the ones who follow them up.

#: May see another member's event counts.
_EVENT_COUNT_READERS = ("compliance.view", "compliance.manage")


@router.get(
    "/event-requirements",
    response_model=List[EventCountRequirementOption],
)
async def list_event_count_requirements(
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission(*_EVENT_COUNT_READERS)),
):
    """List the event count requirements set on active compliance profiles.

    Requires ``compliance.view`` or ``compliance.manage``.
    """
    async with handle_service_errors("Failed to list event count requirements"):
        return await EventCountRequirementService(db).requirement_options(
            str(current_user.organization_id)
        )


@router.get(
    "/event-requirements/members/{user_id}",
    response_model=List[EventCountProgress],
)
async def get_member_event_count_progress(
    user_id: str,
    as_of: Optional[date] = Query(
        None, description="A day in the period to show; default today"
    ),
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """A member's progress on their event count requirements, with the
    events that counted.

    Authentication required. A member may read their own; reading another
    member's requires ``compliance.view`` or ``compliance.manage``.
    """
    if user_id != str(current_user.id) and not any(
        user_has_permission(current_user, p) for p in _EVENT_COUNT_READERS
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only view your own event requirements",
        )
    async with handle_service_errors("Failed to load event requirements"):
        return await EventCountRequirementService(db).member_progress(
            str(current_user.organization_id), user_id, as_of
        )


@router.get(
    "/event-requirements/{requirement_id}/roster",
    response_model=EventCountRoster,
)
async def get_event_count_roster(
    requirement_id: str,
    as_of: Optional[date] = Query(
        None, description="A day in the period to show; default today"
    ),
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission(*_EVENT_COUNT_READERS)),
):
    """Every current member an event count requirement applies to, with
    their count and the events that counted.

    Requires ``compliance.view`` or ``compliance.manage``.
    """
    async with handle_service_errors("Failed to load the roster"):
        try:
            return await EventCountRequirementService(db).roster(
                str(current_user.organization_id), requirement_id, as_of
            )
        except EventCountRequirementNotFound:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Event count requirement not found",
            )
