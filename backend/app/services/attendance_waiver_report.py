"""
Attendance waiver report: every request in a workflow, for its managers.

The decider queue answers "what may I decide"; this answers "what was asked,
and what became of it", across the whole department, for the officers who
manage the workflow (``training.manage`` for training sessions,
``meetings.manage`` for business meetings — owner decision 2026-12-15).

It carries neither the member's reason nor its category (owner decision
2026-12-15): either can be medical, and a report is read, filtered and
exported far more widely than a single request is. A row is the member, the
session, the dates, the outcome and who decided it, which is what a manager
needs to see how the workflow is being used.
"""

from dataclasses import dataclass
from datetime import date, datetime, timezone
from typing import AsyncIterator, Dict, Iterable, List, Optional, Tuple
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import log_audit_event
from app.models.attendance_waiver import (
    AttendanceWaiverRequest,
    AttendanceWaiverStatus,
    AttendanceWaiverWorkflow,
)
from app.models.user import User
from app.services.attendance_waiver_service import SPECS
from app.utils.csv_export import SafeCsvChunks
from app.utils.org_timezone import resolve_scheduling_timezone

# The labels the screens give each status (ATTENDANCE_WAIVER_STATUS_LABELS in
# the frontend's constants/enums.ts), so the file reads as the page does.
STATUS_LABELS: Dict[AttendanceWaiverStatus, str] = {
    AttendanceWaiverStatus.PENDING: "Pending",
    AttendanceWaiverStatus.APPROVED: "Approved",
    AttendanceWaiverStatus.DENIED: "Denied",
    AttendanceWaiverStatus.WITHDRAWN: "Withdrawn",
    AttendanceWaiverStatus.VOIDED: "Voided",
    AttendanceWaiverStatus.EXPIRED: "Expired",
}

# Requests read per batch of the export. Read at call time, so a test can
# shrink it to see several batches from a few rows.
EXPORT_BATCH_SIZE = 500

CSV_COLUMNS = [
    "Member",
    "Session",
    "Session date",
    "Session start",
    "Status",
    "Submitted",
    "Decided by",
    "Decided",
]


@dataclass(frozen=True)
class ReportFilters:
    """Which requests a report covers. Dates are session dates, inclusive."""

    date_from: Optional[date] = None
    date_to: Optional[date] = None
    status: Optional[AttendanceWaiverStatus] = None

    def __post_init__(self) -> None:
        if self.date_from and self.date_to and self.date_from > self.date_to:
            raise ValueError("The start date must not be after the end date")

    def as_audit(self) -> dict:
        return {
            "date_from": self.date_from.isoformat() if self.date_from else None,
            "date_to": self.date_to.isoformat() if self.date_to else None,
            "status": self.status.value if self.status else None,
        }


def status_label(request: AttendanceWaiverRequest) -> str:
    status = AttendanceWaiverStatus(request.status)
    label = STATUS_LABELS[status]
    if status == AttendanceWaiverStatus.APPROVED and request.chief_override:
        return "Approved (Chief override)"
    return label


def _aware(value: datetime) -> datetime:
    # MySQL hands back naive datetimes; every stored one is UTC.
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


class AttendanceWaiverReport:
    """The report for one workflow. Callers have already checked the
    workflow's manage permission; this class only scopes to the org."""

    def __init__(self, db: AsyncSession, workflow: AttendanceWaiverWorkflow):
        self.db = db
        self.workflow = workflow

    def _conditions(self, org_id: str, filters: ReportFilters) -> list:
        conditions = [
            AttendanceWaiverRequest.organization_id == org_id,
            AttendanceWaiverRequest.workflow == self.workflow,
        ]
        if filters.date_from is not None:
            conditions.append(AttendanceWaiverRequest.session_date >= filters.date_from)
        if filters.date_to is not None:
            conditions.append(AttendanceWaiverRequest.session_date <= filters.date_to)
        if filters.status is not None:
            conditions.append(AttendanceWaiverRequest.status == filters.status)
        return conditions

    def _query(self, org_id: str, filters: ReportFilters):
        # Latest session first, and a series in session order within a day.
        return (
            select(AttendanceWaiverRequest)
            .where(*self._conditions(org_id, filters))
            .order_by(
                AttendanceWaiverRequest.session_date.desc(),
                AttendanceWaiverRequest.event_start_snapshot.desc(),
                AttendanceWaiverRequest.submitted_at.desc(),
                AttendanceWaiverRequest.id,
            )
        )

    async def page(
        self,
        organization_id: str,
        actor: User,
        filters: ReportFilters,
        *,
        skip: int,
        limit: int,
    ) -> Tuple[List[dict], int]:
        """One page of rows, as the report screen shows them, and the total.

        Report generation is logged data access (SECURITY.md, "Data
        Access"; owner decision 2026-12-15): each page read writes one event
        naming the request ids shown, the filters and the page, never a
        member or anything a request says, in the caller's transaction."""
        org_id = str(organization_id)
        total = (
            await self.db.execute(
                select(func.count(AttendanceWaiverRequest.id)).where(
                    *self._conditions(org_id, filters)
                )
            )
        ).scalar_one()
        rows = await self.db.execute(
            self._query(org_id, filters).offset(skip).limit(limit)
        )
        requests = list(rows.scalars().all())
        names = await self._names(org_id, requests)
        await log_audit_event(
            db=self.db,
            event_type="attendance_waiver_report_viewed",
            event_category=SPECS[self.workflow].audit_category,
            severity="info",
            event_data={
                "workflow": self.workflow.value,
                "filters": filters.as_audit(),
                "skip": skip,
                "limit": limit,
                "total": int(total or 0),
                "request_ids": [str(r.id) for r in requests],
                "record_count": len(requests),
            },
            user_id=str(actor.id),
            username=actor.username,
        )
        return [self._row(r, names) for r in requests], int(total or 0)

    async def begin_export(
        self, organization_id: str, actor: User, filters: ReportFilters
    ) -> ZoneInfo:
        """Audit an export and return the department's clock for its times.

        One event naming the filters and how many rows matched, never a
        member or a request, in the caller's transaction. The caller commits
        it before streaming the file (``export_chunks``), so a download that
        is cut off, or that outlives the request, is still on the record."""
        org_id = str(organization_id)
        total = (
            await self.db.execute(
                select(func.count(AttendanceWaiverRequest.id)).where(
                    *self._conditions(org_id, filters)
                )
            )
        ).scalar_one()
        await log_audit_event(
            db=self.db,
            event_type="attendance_waiver_report_exported",
            event_category=SPECS[self.workflow].audit_category,
            severity="info",
            event_data={
                "workflow": self.workflow.value,
                "filters": filters.as_audit(),
                "record_count": int(total or 0),
            },
            user_id=str(actor.id),
            username=actor.username,
        )
        return await resolve_scheduling_timezone(self.db, org_id)

    async def export_chunks(
        self,
        organization_id: str,
        filters: ReportFilters,
        tz: ZoneInfo,
        *,
        batch_size: Optional[int] = None,
    ) -> AsyncIterator[str]:
        """The filtered report as CSV text: the header, then one chunk per
        batch of requests, so no more than a batch is held at once (Codex
        security review of #5289; owner decision 2026-12-15).

        Every batch is read in this session's one transaction, so under
        InnoDB's REPEATABLE READ they all see the snapshot the first read
        took: a request filed mid-download cannot shift a later page and
        repeat or drop a row."""
        org_id = str(organization_id)
        size = batch_size or EXPORT_BATCH_SIZE
        writer = SafeCsvChunks()
        writer.writerow(CSV_COLUMNS)
        yield writer.drain()
        skip = 0
        while True:
            rows = await self.db.execute(
                self._query(org_id, filters).offset(skip).limit(size)
            )
            requests = list(rows.scalars().all())
            if not requests:
                return
            names = await self._names(org_id, requests)
            for r in requests:
                writer.writerow(self._csv_row(r, names, tz))
            yield writer.drain()
            if len(requests) < size:
                return
            skip += size

    @staticmethod
    def _row(r: AttendanceWaiverRequest, names: Dict[str, str]) -> dict:
        return {
            "id": str(r.id),
            "user_id": str(r.user_id),
            "member_name": names.get(str(r.user_id)),
            "event_title": r.event_title_snapshot,
            "event_start": r.event_start_snapshot,
            "session_date": r.session_date,
            "status": AttendanceWaiverStatus(r.status).value,
            "chief_override": bool(r.chief_override),
            "submitted_at": r.submitted_at,
            "decided_at": r.decided_at,
            "decided_by_name": (names.get(str(r.decided_by)) if r.decided_by else None),
        }

    @staticmethod
    def _csv_row(
        r: AttendanceWaiverRequest, names: Dict[str, str], tz: ZoneInfo
    ) -> List[str]:
        def local(value: Optional[datetime]) -> str:
            if value is None:
                return ""
            return _aware(value).astimezone(tz).strftime("%Y-%m-%d %H:%M")

        return [
            names.get(str(r.user_id), ""),
            r.event_title_snapshot,
            r.session_date.isoformat(),
            local(r.event_start_snapshot),
            status_label(r),
            local(r.submitted_at),
            names.get(str(r.decided_by), "") if r.decided_by else "",
            local(r.decided_at),
        ]

    async def _names(
        self, org_id: str, requests: Iterable[AttendanceWaiverRequest]
    ) -> Dict[str, str]:
        ids = {str(r.user_id) for r in requests}
        ids |= {str(r.decided_by) for r in requests if r.decided_by}
        if not ids:
            return {}
        rows = await self.db.execute(
            select(User).where(User.id.in_(sorted(ids)), User.organization_id == org_id)
        )
        return {str(u.id): u.display_name for u in rows.scalars().all()}
