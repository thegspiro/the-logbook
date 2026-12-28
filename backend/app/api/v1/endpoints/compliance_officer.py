"""
Compliance Officer Dashboard Endpoints

API endpoints for ISO readiness assessment, compliance attestations,
annual compliance reports with CSV export, and record completeness
evaluation (NFPA 1401).
"""

import io
from datetime import date
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permission
from app.core.database import get_db
from app.core.utils import handle_service_errors
from app.schemas.column_bounds import INT32_MAX, INT32_MIN
from app.services.compliance_officer_service import (
    AnnualComplianceReportService,
    ComplianceAttestationService,
    ContributedHoursService,
    ISOReadinessService,
    RecordCompletenessService,
)
from app.utils.csv_export import SafeCsvWriter, for_excel

_STANDING_WORDS = {
    "compliant": "Compliant",
    "at_risk": "At risk",
    "non_compliant": "Non-compliant",
    "not_applicable": "Not applicable",
    "exempt": "Exempt",
}

router = APIRouter()


# =============================================================================
# Request / Response Schemas
# =============================================================================


class AttestationCreate(BaseModel):
    """Request body for creating a compliance attestation.

    Carries no percentage: the server computes the figure being attested
    (CS-8). A ``compliance_percentage`` sent by an older client is ignored.
    """

    period_type: str = Field(
        ..., description="Period type, e.g. 'annual' or 'quarterly'"
    )
    period_year: int = Field(
        ..., ge=2000, le=2100, description="Year of the attestation period"
    )
    period_quarter: Optional[int] = Field(
        None,
        ge=1,
        le=4,
        description="Quarter number (1-4) if period_type is quarterly",
    )
    notes: str = Field("", description="Additional notes or observations")
    areas_reviewed: List[str] = Field(
        default_factory=list,
        description="List of compliance areas reviewed",
    )
    exceptions: List[Dict] = Field(
        default_factory=list,
        description="List of exception records with details",
    )


class AnnualReportExportRequest(BaseModel):
    """Request body for exporting the annual compliance report."""

    year: int = Field(..., description="Report year", ge=INT32_MIN, le=INT32_MAX)
    format: str = Field(
        "csv",
        description="Export format (currently only 'csv')",
    )


# =============================================================================
# ISO Readiness
# =============================================================================


@router.get("/iso-readiness")
async def get_iso_readiness(
    year: Optional[int] = Query(None, description="Assessment year"),
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("training.manage")),
):
    """Get ISO readiness assessment for the organization."""
    async with handle_service_errors("Failed to fetch ISO readiness"):
        service = ISOReadinessService(db)
        result = await service.get_iso_readiness(
            current_user.organization_id, year=year
        )
        return result


# =============================================================================
# Compliance Attestations
# =============================================================================


@router.post("/attestations")
async def create_attestation(
    data: AttestationCreate,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("training.manage")),
):
    """Create a formal compliance attestation record."""
    async with handle_service_errors("Failed to create attestation"):
        service = ComplianceAttestationService(db)
        result = await service.create_attestation(
            organization_id=current_user.organization_id,
            attestation_data=data.model_dump(),
            attested_by=current_user.id,
        )
        return result


@router.get("/attestations")
async def get_attestations(
    limit: int = Query(
        20,
        ge=1,
        le=100,
        description="Maximum number of results",
    ),
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("training.manage")),
):
    """Get list of past compliance attestations."""
    async with handle_service_errors("Failed to fetch attestations"):
        service = ComplianceAttestationService(db)
        result = await service.get_attestation_history(
            current_user.organization_id, limit=limit
        )
        return result


# =============================================================================
# Annual Compliance Report
# =============================================================================


@router.get("/annual-report")
async def get_annual_report(
    year: int = Query(..., description="Report year"),
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("training.manage")),
):
    """Get comprehensive annual compliance report."""
    async with handle_service_errors("Failed to fetch annual report"):
        service = AnnualComplianceReportService(db)
        result = await service.generate_annual_report(
            current_user.organization_id, year=year
        )
        return result


@router.post("/annual-report/export")
async def export_annual_report(
    data: AnnualReportExportRequest,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("training.manage")),
):
    """Export annual compliance report as CSV."""
    async with handle_service_errors("Failed to export annual report"):
        service = AnnualComplianceReportService(db)
        report = await service.generate_annual_report(
            current_user.organization_id, year=data.year
        )

        output = io.StringIO()
        # SafeCsvWriter neutralizes formula injection on every cell (member
        # name/status are member-controlled and land in an officer's export).
        writer = SafeCsvWriter(output)
        writer.writerow(
            [
                "Name",
                "Compliance %",
                "Training Hours",
                "Admin Hours",
                "Total Contributed Hours",
                "Requirements Met",
                "Requirements Total",
                "Expired Certs",
                "Status",
                "Former Member",
                "Counted in Department Figures",
            ]
        )

        members = report.get("member_compliance", [])
        for member in members:
            # None for a member nothing grades (status "not_applicable").
            pct = member.get("compliance_pct")
            writer.writerow(
                [
                    member.get("name", ""),
                    "N/A" if pct is None else pct,
                    member.get("hours_completed", 0),
                    member.get("admin_hours_approved", 0),
                    member.get("total_contributed_hours", 0),
                    member.get("requirements_met", 0),
                    member.get("requirements_total", 0),
                    member.get("expired_certifications", 0),
                    _STANDING_WORDS.get(
                        member.get("status", ""), member.get("status", "")
                    ),
                    # Listed for the record, but the department percentages
                    # beside this file leave them out.
                    "Yes" if member.get("former") else "No",
                    "Yes" if member.get("counted", True) else "No",
                ]
            )

        return StreamingResponse(
            iter([for_excel(output.getvalue())]),
            media_type="text/csv",
            headers={
                "Content-Disposition": (
                    "attachment; " f"filename=annual_compliance_{data.year}.csv"
                )
            },
        )


# =============================================================================
# Contributed Hours (combined training + admin hours for reporting)
# =============================================================================


@router.get("/contributed-hours")
async def get_contributed_hours(
    year: int = Query(..., description="Report year"),
    db: AsyncSession = Depends(get_db),
    current_user=Depends(
        require_permission("training.manage", "reports.view", "compliance.view")
    ),
):
    """Get total contributed hours combining training and admin hours.

    Useful for end-of-year reporting and fundraising teams who need
    total hours contributed by all members.  Accessible with any of:
    training.manage, reports.view, or compliance.view.
    """
    async with handle_service_errors("Failed to fetch contributed hours"):
        service = ContributedHoursService(db)
        result = await service.get_contributed_hours(
            current_user.organization_id, year=year
        )
        return result


# =============================================================================
# Record Completeness (NFPA 1401)
# =============================================================================


@router.get("/record-completeness")
async def get_record_completeness(
    start_date: Optional[date] = Query(None, description="Filter start date"),
    end_date: Optional[date] = Query(None, description="Filter end date"),
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("training.manage")),
):
    """Get record completeness evaluation per NFPA 1401 standards."""
    async with handle_service_errors("Failed to fetch record completeness"):
        service = RecordCompletenessService(db)
        result = await service.evaluate_record_completeness(
            current_user.organization_id,
            start_date=start_date,
            end_date=end_date,
        )
        return result


@router.get("/incomplete-records")
async def get_incomplete_records(
    limit: int = Query(
        50,
        ge=1,
        le=200,
        description="Maximum number of results",
    ),
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("training.manage")),
):
    """Get list of records with missing required fields."""
    async with handle_service_errors("Failed to fetch incomplete records"):
        service = RecordCompletenessService(db)
        result = await service.get_incomplete_records(
            current_user.organization_id, limit=limit
        )
        return result
