"""
Reports Pydantic Schemas

Request and response schemas for report generation endpoints.
"""

from datetime import date
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, EmailStr, Field, model_validator

from app.schemas.column_bounds import INT32_MAX, INT32_MIN

# ============================================
# Report Request Schemas
# ============================================


def _period_runs_forward(start: Optional[date], end: Optional[date]) -> None:
    # A backwards period matches nothing, and the empty report it produces
    # looks like a department with no activity.
    if start is not None and end is not None and end < start:
        raise ValueError("The end date cannot be before the start date")


class ReportRequest(BaseModel):
    """Schema for requesting a report"""

    report_type: (
        str  # member_roster, training_summary, event_attendance, compliance_status
    )
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    filters: Optional[Dict[str, Any]] = None

    @model_validator(mode="after")
    def _period(self) -> "ReportRequest":
        _period_runs_forward(self.start_date, self.end_date)
        return self


class ReportExportSource(BaseModel):
    """The report an export re-runs on the server.

    Names either a report the page generated (``report_type`` and its dates
    and filters) or a saved report (``saved_report_id``), never both: a saved
    report's dates and filters are resolved on the server, as its Run button
    resolves them.
    """

    report_type: Optional[str] = Field(default=None, min_length=1, max_length=50)
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    filters: Optional[Dict[str, Any]] = None
    saved_report_id: Optional[str] = Field(default=None, min_length=1, max_length=36)

    @model_validator(mode="after")
    def _one_source(self) -> "ReportExportSource":
        if (self.report_type is None) == (self.saved_report_id is None):
            raise ValueError("Give either report_type or saved_report_id")
        _period_runs_forward(self.start_date, self.end_date)
        return self


class ReportExportRequest(ReportExportSource):
    """A download of a report, re-run on the server."""

    format: Literal["pdf", "csv", "xlsx"]
    # End a PDF with Prepared by / Reviewed by / Approved by lines; a CSV or
    # an Excel workbook ignores it.
    signature_lines: bool = False


class GoogleSheetsExportResponse(BaseModel):
    """The Google Sheet an export created in the department's reports folder."""

    file_id: str
    url: str
    row_count: int


class GoogleSheetsExportStatus(BaseModel):
    """Whether the Reports page offers "Google Sheets": the department's
    Google Workspace integration is connected and names a reports folder."""

    available: bool


# ============================================
# Member Roster Report
# ============================================


# ============================================
# Training Summary Report
# ============================================


# ============================================
# Event Attendance Report
# ============================================


# ============================================
# Reports Summary
# ============================================


# ============================================
# Saved / Scheduled Reports
# ============================================


_DESCRIPTION_MAX = 2000


class SavedReportCreate(BaseModel):
    """Schema for creating a saved report configuration"""

    # Bounds match saved_reports' column widths (models/analytics.py) so an
    # overlong value 422s here instead of reaching db.commit() and raising an
    # uncaught DataError under MySQL strict mode (RPT-29).
    name: str = Field(min_length=1, max_length=255)
    description: Optional[str] = Field(None, max_length=_DESCRIPTION_MAX)
    report_type: str = Field(min_length=1, max_length=50)
    filters: Optional[Dict[str, Any]] = None
    is_scheduled: bool = False
    schedule_frequency: Optional[str] = Field(
        None, max_length=20
    )  # daily, weekly, monthly, quarterly
    schedule_day: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    # Addresses only; whether each may receive the report is the PII gate's
    # decision at save and at send (app/services/saved_report_schedule.py).
    email_recipients: Optional[List[EmailStr]] = None


class SavedReportUpdate(BaseModel):
    """Schema for updating a saved report"""

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = Field(None, max_length=_DESCRIPTION_MAX)
    filters: Optional[Dict[str, Any]] = None
    is_scheduled: Optional[bool] = None
    schedule_frequency: Optional[str] = Field(None, max_length=20)
    schedule_day: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    email_recipients: Optional[List[EmailStr]] = None


class SavedReportResponse(BaseModel):
    """Response schema for a saved report"""

    id: str
    name: str
    description: Optional[str] = None
    report_type: str
    filters: Optional[Dict[str, Any]] = None
    is_scheduled: bool = False
    schedule_frequency: Optional[str] = None
    schedule_day: Optional[int] = None
    email_recipients: Optional[List[str]] = None
    last_run_at: Optional[str] = None
    next_run_at: Optional[str] = None
    # True when the schedule is live: the saved_report_delivery task reads
    # is_scheduled/schedule_frequency/next_run_date (RPT2-29-2). Kept so a
    # client written against the earlier always-False field still reads it.
    enforced: bool = False
    created_by: str
    created_at: str
    updated_at: str
