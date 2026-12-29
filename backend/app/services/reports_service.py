"""
Reports Service

Business logic for report generation including member roster,
training summary, event attendance, and compliance reports.
"""

from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Any, Awaitable, Callable, Dict, List, Optional, Set, Tuple, TypeGuard
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.event_audience import PRIVATE_MEETING_TITLE
from app.models.admin_hours import (
    AdminHoursCategory,
    AdminHoursEntry,
    AdminHoursEntryStatus,
)
from app.models.call_tracking import (
    CALL_TYPES_FROM_ORG_CALLS,
    UNCLASSIFIED_CALL_TYPE,
    CallTrackingMode,
    OrgCall,
)
from app.models.event import Event, EventRSVP
from app.models.operational_rank import OperationalRank
from app.models.training import (
    EnrollmentStatus,
    ProgramEnrollment,
    RequirementProgressStatus,
    Shift,
    ShiftCompletionReport,
    ShiftStatus,
    TrainingCourse,
    TrainingRecord,
    TrainingRequirement,
    TrainingStatus,
)
from app.models.user import (
    ACTIVE_ACCOUNT_STATUSES,
    MemberLeaveOfAbsence,
    User,
    UserStatus,
)
from app.schemas.event_count_requirement import EVENT_COUNT_STATUS_LABELS
from app.services import event_attendance_rate as attendance_rule
from app.services.apparatus_service import (
    UNAVAILABLE_STATUS_CODES,
    ApparatusService,
)
from app.services.call_tracking_service import CallTrackingService
from app.services.event_audience_service import masked_training_record_ids
from app.services.event_count_requirement_service import (
    EventCountRequirementService,
)
from app.services.import_provenance import admin_hours_imported, label_for
from app.services.inventory_service import InventoryService
from app.services.period_roster import members_during
from app.services.training_compliance import (
    catch_up_deadline,
    load_tier_exemptions,
    member_join_date,
    requirement_applies_to_user,
)
from app.services.training_record_source import record_sources
from app.services.training_waiver_service import fetch_org_waivers, leave_months_in
from app.utils.apparatus_ref import resolve_apparatus_labels
from app.utils.certification_currency import certificate_clause, not_renewed
from app.utils.event_queries import published_event_clause
from app.utils.hours import (
    hours_from_minutes,
    round_hours_exact,
    round_hours_to_quarter,
    sum_hours_to_quarter,
)
from app.utils.org_timezone import (
    local_date,
    local_range_utc,
    resolve_local_range_utc,
    resolve_org_today,
    resolve_reporting_timezone,
    resolve_scheduling_timezone,
)
from app.utils.sql_ordering import nulls_last_asc


def _safe_int(value: Any, default: int) -> int:
    """Coerce a client-supplied report filter value to int, falling back to
    ``default`` on any non-numeric input so an invalid filter is a no-op rather
    than an unhandled 500."""
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _is_valid_stage_groups(value: Any) -> TypeGuard[List[Dict[str, Any]]]:
    """True iff ``value`` is a well-formed client-supplied stage-groups
    override: a non-empty list of dicts, each with a string ``name`` and a
    list of string ``step_ids``. Anything else (missing, wrong shape, a
    stray ``None``/non-string entry) falls back to the pipeline's saved
    config rather than raising — same no-op-on-invalid-filter contract as
    ``_safe_int``. Every step_id must itself be a string: `grouped_step_ids`
    is later built with `set.update(group_step_ids)`, so an unhashable
    element (e.g. a stray dict) would still crash downstream if this only
    checked the container type."""
    if not isinstance(value, list) or not value:
        return False
    for group in value:
        if not isinstance(group, dict):
            return False
        if not isinstance(group.get("name"), str):
            return False
        step_ids = group.get("step_ids")
        if not isinstance(step_ids, list):
            return False
        if not all(isinstance(sid, str) for sid in step_ids):
            return False
    return True


def _include_empty_calendar_years(yearly: Dict[int, Dict[str, Any]]) -> None:
    """Fill gaps so year-over-year comparisons never skip a calendar year."""
    if not yearly:
        return
    for year in range(min(yearly), max(yearly) + 1):
        yearly.setdefault(
            year,
            {
                "year": year,
                "applicants": 0,
                "converted": 0,
                "rejected": 0,
                "withdrawn": 0,
                "conversion_days": [],
            },
        )


def _covers(periods: List[Dict[str, Any]], day: date) -> bool:
    """Whether any of the listed leave periods includes *day*."""
    return any(
        date.fromisoformat(p["start_date"]) <= day
        and (p["end_date"] is None or day <= date.fromisoformat(p["end_date"]))
        for p in periods
    )


class ReportsService:
    """Service for report generation"""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def _get_rank_display_map(self, organization_id: UUID) -> Dict[str, str]:
        """Build a rank_code → display_name mapping for the organization.

        Retired ranks included: members who hold one keep it.
        """
        result = await self.db.execute(
            select(OperationalRank.rank_code, OperationalRank.display_name).where(
                OperationalRank.organization_id == str(organization_id),
            )
        )
        return {row.rank_code: row.display_name for row in result}

    def _resolve_rank(
        self, rank_code: Optional[str], rank_map: Dict[str, str]
    ) -> Optional[str]:
        """Resolve a rank_code to its display_name, falling back to the code."""
        if not rank_code:
            return rank_code
        return rank_map.get(rank_code, rank_code)

    async def generate_report(
        self,
        organization_id: UUID | str,
        report_type: str,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        filters: Optional[Dict[str, Any]] = None,
        hidden_prospect_ids: Optional[Set[str]] = None,
        current_user: Optional[User] = None,
    ) -> Dict[str, Any]:
        """Generate a report based on type.

        ``hidden_prospect_ids`` is the caller's own prospective-membership
        record id(s) (see ``app.api.prospect_privacy``) — only
        ``pipeline_overview`` takes it, since it is the only report that
        lists individual prospect records. Every other generator ignores it;
        passing it unconditionally here (rather than threading it through all
        thirteen signatures) keeps that asymmetry in one place.

        ``current_user`` is the acting member — or, for a scheduled send with
        no live request, the saved report's owner — and only
        ``department_overview`` consumes it (RPT6-29-5), the same asymmetry.
        """
        generators: Dict[str, Callable[..., Awaitable[Dict[str, Any]]]] = {
            "member_roster": self._generate_member_roster,
            "training_summary": self._generate_training_summary,
            "event_attendance": self._generate_event_attendance,
            "training_progress": self._generate_training_progress,
            "annual_training": self._generate_annual_training,
            "department_overview": self._generate_department_overview,
            "admin_hours": self._generate_admin_hours,
            "event_requirements": self._generate_event_requirements,
            "position_hours": self._generate_position_hours,
            "certification_expiration": self._generate_certification_expiration,
            "apparatus_status": self._generate_apparatus_status,
            "inventory_status": self._generate_inventory_status,
            "compliance_status": self._generate_compliance_status,
            "call_volume": self._generate_call_volume,
            "pipeline_overview": self._generate_pipeline_overview,
        }

        generator = generators.get(report_type)
        if not generator:
            return {"error": f"Unknown report type: {report_type}"}

        if report_type == "pipeline_overview":
            return await generator(
                organization_id,
                start_date,
                end_date,
                filters,
                hidden_prospect_ids=hidden_prospect_ids,
            )
        if report_type == "department_overview":
            return await generator(
                organization_id,
                start_date,
                end_date,
                filters,
                current_user=current_user,
            )
        return await generator(organization_id, start_date, end_date, filters)

    # ============================================
    # Member Roster Report
    # ============================================

    async def _generate_member_roster(
        self,
        organization_id: UUID,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        filters: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Generate a member roster report"""
        tz = await resolve_scheduling_timezone(self.db, organization_id)
        query = (
            select(User)
            .where(
                User.organization_id == str(organization_id),
                User.deleted_at.is_(None),
            )
            .options(selectinload(User.roles))
            .order_by(User.last_name, User.first_name)
        )

        # Apply status filter
        status_filter = (filters or {}).get("status")
        if status_filter:
            try:
                status = UserStatus(status_filter)
            except ValueError:
                pass
            else:
                statuses = (
                    ACTIVE_ACCOUNT_STATUSES
                    if status == UserStatus.ACTIVE
                    else (status,)
                )
                query = query.where(User.status.in_(statuses))

        result = await self.db.execute(query)
        users = result.scalars().all()

        rank_map = await self._get_rank_display_map(organization_id)

        members = []
        active_count = 0
        inactive_count = 0

        # A probationary account is current (CLAUDE.md Pitfall #32): the
        # roster's own "Active"/"Inactive" tally must count it the same way
        # every other status gate in this file now does, not as inactive.
        active_status_values = {s.value for s in ACTIVE_ACCOUNT_STATUSES}
        for user in users:
            status_val = str(getattr(user.status, "value", user.status))
            is_active = status_val in active_status_values
            if is_active:
                active_count += 1
            else:
                inactive_count += 1

            # Get roles
            role_names = [r.name for r in user.roles] if user.roles else []

            members.append(
                {
                    "id": str(user.id),
                    "first_name": user.first_name or "",
                    "last_name": user.last_name or "",
                    "email": user.email or "",
                    "membership_number": user.membership_number,
                    "rank": self._resolve_rank(user.rank, rank_map),
                    "status": status_val,
                    "station": user.station,
                    # The date they joined the department, as compliance reads it
                    # (training_compliance.member_join_date): an imported
                    # roster's accounts were all created on the import day.
                    "joined_date": (
                        str(user.hire_date)
                        if user.hire_date
                        else (
                            str(local_date(user.created_at, tz))
                            if user.created_at
                            else None
                        )
                    ),
                    "roles": role_names,
                }
            )

        return {
            "report_type": "member_roster",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "total_members": len(members),
            "active_members": active_count,
            "inactive_members": inactive_count,
            "members": members,
        }

    # ============================================
    # Training Summary Report
    # ============================================

    async def _generate_training_summary(
        self,
        organization_id: UUID,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        filters: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Generate a training summary report"""
        # Get training records
        records_query = select(TrainingRecord).where(
            TrainingRecord.organization_id == str(organization_id)
        )

        if start_date:
            records_query = records_query.where(
                TrainingRecord.completion_date >= start_date
            )
        if end_date:
            records_query = records_query.where(
                TrainingRecord.completion_date <= end_date
            )

        records_result = await self.db.execute(records_query)
        records = records_result.scalars().all()

        # The non-exempt members serving at some point in the period, a
        # member who left during it with their records through their last
        # day (owner decision 2026-12-15). With no start date, every member
        # who has ever served. positions eager-loaded for the per-requirement
        # applicability check below.
        roster = await members_during(
            self.db,
            str(organization_id),
            start_date or date.min,
            end_date,
            criteria=(User.compliance_exempt.is_(False),),
            options=(selectinload(User.positions),),
        )
        # Program progress is a department figure: the members serving at
        # the period's end, or now for a period still running.
        # The department's date is read only when someone has left: it is
        # what decides whether they were still serving.
        org_today: Optional[date] = None
        if roster.left_on:
            org_today = await resolve_org_today(self.db, str(organization_id))
        closed_on = (
            end_date
            if org_today is not None and end_date is not None and end_date < org_today
            else None
        )
        users = [u for u in roster.members if roster.serving_on(u.id, closed_on)]

        # Total courses
        courses_result = await self.db.execute(
            select(func.count(TrainingCourse.id)).where(
                TrainingCourse.organization_id == str(organization_id)
            )
        )
        total_courses = courses_result.scalar() or 0

        # Aggregate per member
        member_stats: Dict[str, Dict[str, Any]] = {}
        for user in roster.members:
            member_stats[str(user.id)] = {
                "member_id": str(user.id),
                "member_name": roster.display_name(
                    user.id,
                    f"{user.first_name or ''} {user.last_name or ''}".strip(),
                ),
                "total_courses": 0,
                "completed_courses": 0,
                "total_hours": 0,
                "compliance_percentage": 0,
            }

        completed_count = 0
        # RPT-5: the numerator only counts records belonging to a tracked
        # (active, non-exempt) member, so the denominator must too — dividing by
        # len(records) (which includes departed/exempt members' records) skewed
        # the rate low. Count the records actually attributed to a member.
        counted_records = 0
        # A former member's record after their last day is not theirs to
        # count; left out here, it is left out of every table below.
        records = [r for r in records if roster.counts(r.user_id, r.completion_date)]
        for record in records:
            uid = str(record.user_id)
            if uid in member_stats:
                counted_records += 1
                member_stats[uid]["total_courses"] += 1
                status_val = str(getattr(record.status, "value", record.status))
                if status_val == TrainingStatus.COMPLETED.value:
                    member_stats[uid]["completed_courses"] += 1
                    completed_count += 1
                    # Completed hours only, as the annual report and the
                    # department overview count them.
                    if record.hours_completed:
                        member_stats[uid]["total_hours"] += float(
                            record.hours_completed
                        )

        entries = list(member_stats.values())
        completion_rate = (
            (completed_count / counted_records * 100) if counted_records else 0
        )

        # ── Per-course breakdown (TC3) ──
        # A restricted meeting's credit the reader may not see counts under
        # one "Private meeting" line rather than under the name it copied.
        masked = await masked_training_record_ids(self.db, records)
        course_stats: Dict[str, Dict[str, Any]] = {}
        for record in records:
            # The same tracked members as the member table (RPT-5), so the
            # two tables on this report add up to the same hours.
            if str(record.user_id) not in member_stats:
                continue
            hidden = bool(masked) and str(record.id) in masked
            if hidden:
                cid = "private"
            else:
                cid = str(record.course_id) if record.course_id else "unknown"
            if cid not in course_stats:
                course_stats[cid] = {
                    "course_id": cid,
                    "course_name": (
                        PRIVATE_MEETING_TITLE if hidden else record.course_name or cid
                    ),
                    "total": 0,
                    "completed": 0,
                    "total_hours": 0,
                }
            course_stats[cid]["total"] += 1
            status_val2 = str(getattr(record.status, "value", record.status))
            if status_val2 == TrainingStatus.COMPLETED.value:
                course_stats[cid]["completed"] += 1
                # Completed hours only, as the member table above counts
                # them: the two sit on one report and have to agree.
                if record.hours_completed:
                    course_stats[cid]["total_hours"] += float(record.hours_completed)
        course_breakdown = list(course_stats.values())

        # ── Per-requirement program progress (TC3, RPT5-29-1) ──
        # This measures training-PROGRAM progress: a requirement counts as
        # met when the member's program enrollment marked it complete. It is
        # deliberately not the requirement compliance the training dashboard
        # and compliance matrix report (app/services/training_compliance.py);
        # the owner chose to label it as program progress rather than change
        # its numbers to that evaluator's.
        #
        # Who each requirement grades does follow the shared rules, the same
        # ones _generate_compliance_status applies: requirement_applies_to_user
        # (scope and grandfathering) and catch_up_deadline (an existing member
        # still inside a catch-up period is neither met nor unmet yet).
        req_result = await self.db.execute(
            select(TrainingRequirement).where(
                TrainingRequirement.organization_id == str(organization_id),
                TrainingRequirement.active.is_(True),
            )
        )
        requirements = req_result.scalars().all()

        requirement_breakdown = []
        exemptions = await load_tier_exemptions(self.db, str(organization_id))
        if requirements:
            enrollments_result = await self.db.execute(
                select(ProgramEnrollment)
                .options(selectinload(ProgramEnrollment.requirement_progress))
                .join(User, User.id == ProgramEnrollment.user_id)
                .where(
                    ProgramEnrollment.organization_id == str(organization_id),
                    ProgramEnrollment.status.in_(
                        [EnrollmentStatus.ACTIVE, EnrollmentStatus.COMPLETED]
                    ),
                    User.deleted_at.is_(None),
                )
            )
            completed_by_user: Dict[str, set] = {}
            for enrollment in enrollments_result.scalars().unique().all():
                done = completed_by_user.setdefault(str(enrollment.user_id), set())
                for rp in enrollment.requirement_progress or []:
                    if rp.status in (
                        RequirementProgressStatus.COMPLETED,
                        RequirementProgressStatus.VERIFIED,
                    ):
                        done.add(str(rp.requirement_id))

            # The population is the enrolled members among the current,
            # non-exempt ones loaded above, as Compliance Status grades them;
            # with no enrollments at all, those members (as before). Querying
            # every enrolled member let a dropped or exempt one's completed
            # enrollment raise the figure.
            if completed_by_user:
                population = [u for u in users if str(u.id) in completed_by_user]
            else:
                population = list(users)

            today = (
                org_today or await resolve_org_today(self.db, str(organization_id))
                if any(r.existing_member_deadline for r in requirements)
                else None
            )

            for req in requirements:
                rid = str(req.id)
                graded = 0
                met = 0
                for member in population:
                    if not requirement_applies_to_user(
                        req, member
                    ) or exemptions.exempts(member, req):
                        continue
                    is_met = rid in completed_by_user.get(str(member.id), set())
                    if (
                        not is_met
                        and today is not None
                        and catch_up_deadline(req, member_join_date(member), today)
                    ):
                        continue
                    graded += 1
                    met += 1 if is_met else 0
                requirement_breakdown.append(
                    {
                        "requirement_id": rid,
                        "requirement_name": req.name,
                        "total_members": graded,
                        "completed": met,
                        "completion_pct": (
                            round(met / graded * 100, 1) if graded > 0 else 0
                        ),
                    }
                )

        return {
            "report_type": "training_summary",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "period_start": str(start_date) if start_date else None,
            "period_end": str(end_date) if end_date else None,
            "total_courses": total_courses,
            "total_records": len(records),
            "completion_rate": round(completion_rate, 1),
            "entries": entries,
            "course_breakdown": course_breakdown,
            "requirement_breakdown": requirement_breakdown,
        }

    # ============================================
    # Event Attendance Report
    # ============================================

    async def _generate_event_attendance(
        self,
        organization_id: UUID,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        filters: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Generate an event attendance report"""
        # The requested dates, and each event's date in the report, are the
        # department's: bounded at its midnights rather than UTC's, which put an
        # evening event on the last day outside the range and dated it wrongly.
        tz = await resolve_reporting_timezone(self.db, organization_id)
        # Cancelled and draft events are not attendance; the events dashboard
        # leaves them out of its rate too.
        events_query = select(Event).where(
            Event.organization_id == str(organization_id),
            published_event_clause(),
        )

        range_start, range_end = local_range_utc(start_date, end_date, tz)
        if range_start:
            events_query = events_query.where(Event.start_datetime >= range_start)
        if range_end:
            events_query = events_query.where(Event.start_datetime < range_end)

        events_query = events_query.order_by(Event.start_datetime.desc())
        events_result = await self.db.execute(events_query)
        events = events_result.scalars().all()

        # Batch-fetch RSVP and attendance counts for all events in a single query
        event_ids = [e.id for e in events]
        # event_id -> (total_rsvps, going, attended)
        rsvp_stats: Dict[str, Tuple[int, int, int]] = {}
        if event_ids:
            rsvp_agg = await self.db.execute(
                select(
                    EventRSVP.event_id,
                    func.count(EventRSVP.id),
                    attendance_rule.going_count(),
                    attendance_rule.checked_in_count(),
                )
                .where(EventRSVP.event_id.in_(event_ids))
                .group_by(EventRSVP.event_id)
            )
            for row in rsvp_agg.all():
                rsvp_stats[str(row[0])] = (row[1], int(row[2] or 0), int(row[3] or 0))

        # The events dashboard's rule (W21-6, owner decision), read from the
        # one definition both use (event_attendance_rate, Pitfall #29): an
        # event's rate is checked in over Going, only for an event that has
        # ended and had anyone Going, and the average is over those events.
        now = datetime.now(timezone.utc)
        event_entries = []
        rates: List[Optional[float]] = []

        for event in events:
            total_rsvps, going, attended = rsvp_stats.get(str(event.id), (0, 0, 0))
            rate = attendance_rule.event_attendance_rate(
                going, attended, event.end_datetime or event.start_datetime, now
            )
            rates.append(rate)

            event_entries.append(
                {
                    "event_id": str(event.id),
                    "event_title": event.title or "",
                    "event_date": (
                        str(local_date(event.start_datetime, tz))
                        if event.start_datetime
                        else None
                    ),
                    "total_rsvps": total_rsvps,
                    "going": going,
                    "attended": attended,
                    "attendance_rate": (
                        round(rate * 100, 1) if rate is not None else None
                    ),
                }
            )

        avg_rate = attendance_rule.average_attendance_rate(rates) * 100

        return {
            "report_type": "event_attendance",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "period_start": str(start_date) if start_date else None,
            "period_end": str(end_date) if end_date else None,
            "total_events": len(event_entries),
            "average_attendance_rate": round(avg_rate, 1),
            "events": event_entries,
        }

    # ============================================
    # Training Progress Report
    # ============================================

    async def _generate_training_progress(
        self,
        organization_id: UUID,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        filters: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Generate a training pipeline progress report showing enrollment status and requirement completion."""
        # Get all enrollments with program details
        enrollments_query = (
            select(ProgramEnrollment)
            .options(
                selectinload(ProgramEnrollment.program),
                selectinload(ProgramEnrollment.requirement_progress),
            )
            .where(ProgramEnrollment.organization_id == str(organization_id))
        )

        status_filter = (filters or {}).get("status")
        if status_filter:
            try:
                enrollments_query = enrollments_query.where(
                    ProgramEnrollment.status == EnrollmentStatus(status_filter)
                )
            except ValueError:
                pass

        result = await self.db.execute(enrollments_query)
        enrollments = result.scalars().unique().all()

        # Get member map (exclude soft-deleted users)
        users_result = await self.db.execute(
            select(User).where(
                User.organization_id == str(organization_id),
                User.deleted_at.is_(None),
            )
        )
        users = users_result.scalars().all()
        member_map = {
            str(u.id): f"{u.first_name or ''} {u.last_name or ''}".strip() or u.username
            for u in users
        }

        entries: List[Dict[str, Any]] = []
        status_summary = {"active": 0, "completed": 0, "expired": 0, "withdrawn": 0}

        for enrollment in enrollments:
            # A soft-deleted member's enrollment is left out with the member,
            # not listed as "Unknown" and counted in every figure below.
            if str(enrollment.user_id) not in member_map:
                continue
            status_val = str(getattr(enrollment.status, "value", enrollment.status))
            status_summary[status_val] = status_summary.get(status_val, 0) + 1

            # Count requirement progress
            total_reqs = (
                len(enrollment.requirement_progress)
                if enrollment.requirement_progress
                else 0
            )
            completed_reqs = sum(
                1
                for rp in (enrollment.requirement_progress or [])
                if rp.status
                in (
                    RequirementProgressStatus.COMPLETED,
                    RequirementProgressStatus.VERIFIED,
                )
            )

            entries.append(
                {
                    "enrollment_id": str(enrollment.id),
                    "member_name": member_map.get(str(enrollment.user_id), "Unknown"),
                    "member_id": str(enrollment.user_id),
                    "program_name": (
                        enrollment.program.name if enrollment.program else "Unknown"
                    ),
                    "program_id": str(enrollment.program_id),
                    "status": status_val,
                    "progress_percentage": round(
                        enrollment.progress_percentage or 0, 1
                    ),
                    "requirements_completed": completed_reqs,
                    "requirements_total": total_reqs,
                    "enrolled_at": (
                        enrollment.enrolled_at.isoformat()
                        if enrollment.enrolled_at
                        else None
                    ),
                    "target_completion": (
                        str(enrollment.target_completion_date)
                        if enrollment.target_completion_date
                        else None
                    ),
                    "completed_at": (
                        enrollment.completed_at.isoformat()
                        if enrollment.completed_at
                        else None
                    ),
                }
            )

        # Sort by progress descending
        entries.sort(key=lambda e: e["progress_percentage"], reverse=True)

        avg_progress = (
            sum(e["progress_percentage"] for e in entries) / len(entries)
            if entries
            else 0
        )

        return {
            "report_type": "training_progress",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "total_enrollments": len(entries),
            "status_summary": status_summary,
            "average_progress": round(avg_progress, 1),
            "entries": entries,
        }

    # ============================================
    # Annual Training Report
    # ============================================

    async def _generate_annual_training(
        self,
        organization_id: UUID,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        filters: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Generate an annual training report with hours, completions, shift reports, and member breakdown."""
        today = await resolve_org_today(self.db, organization_id)
        # Default to current year if no dates provided
        year = _safe_int((filters or {}).get("year"), today.year)
        if not start_date:
            start_date = date(year, 1, 1)
        if not end_date:
            end_date = date(year, 12, 31)

        # The non-exempt members serving at some point in the period: a
        # member who left during it is listed with what they did through
        # their last day (owner decision 2026-12-15). Deleted members never.
        roster = await members_during(
            self.db,
            str(organization_id),
            start_date,
            end_date,
            criteria=(User.compliance_exempt.is_(False),),
        )
        users = sorted(
            roster.members, key=lambda u: (u.last_name or "", u.first_name or "")
        )
        member_map = {str(u.id): u for u in users}
        # The department's figures are the members serving at the period's
        # end, or now for a period still running.
        current_ids = set(roster.serving_ids(end_date if end_date < today else None))
        rank_map = await self._get_rank_display_map(organization_id)

        # Get training records in period
        records_result = await self.db.execute(
            select(TrainingRecord).where(
                TrainingRecord.organization_id == str(organization_id),
                TrainingRecord.completion_date >= start_date,
                TrainingRecord.completion_date <= end_date,
            )
        )
        records = records_result.scalars().all()

        # Get shift completion reports in period
        # Approved reports only: training credit is released with an
        # approved report (shift_completion_service), so a draft, pending or
        # flagged one counts nowhere else and must not count here.
        shift_reports_result = await self.db.execute(
            select(ShiftCompletionReport).where(
                ShiftCompletionReport.organization_id == str(organization_id),
                ShiftCompletionReport.shift_date >= start_date,
                ShiftCompletionReport.shift_date <= end_date,
                ShiftCompletionReport.review_status == "approved",
            )
        )
        shift_reports = shift_reports_result.scalars().all()

        # Aggregate per member
        member_data: Dict[str, Dict[str, Any]] = {}
        for uid, user in member_map.items():
            member_data[uid] = {
                "member_id": uid,
                "member_name": roster.display_name(
                    uid,
                    f"{user.first_name or ''} {user.last_name or ''}".strip()
                    or user.username,
                ),
                "rank": self._resolve_rank(user.rank, rank_map),
                "training_hours": 0.0,
                "courses_completed": 0,
                "shift_hours": 0.0,
                "shifts_completed": 0,
                "calls_responded": 0,
                "avg_performance_rating": None,
                "leave_months": 0.0,
                "leave_periods": [],
            }

        await self._add_leave(
            member_data, str(organization_id), start_date, end_date, today
        )

        # Process training records
        current_hours = 0.0
        total_completions = 0
        by_type: Dict[str, int] = {}

        for record in records:
            uid = str(record.user_id)
            status_val = str(getattr(record.status, "value", record.status))
            hours = float(record.hours_completed or 0)
            training_type = (
                record.training_type.value
                if hasattr(record.training_type, "value")
                else str(record.training_type)
            )

            # Only a completed record's hours are training done. A failed,
            # cancelled or scheduled record still carries hours (the column is
            # NOT NULL), and the department overview and member stats count
            # completed records only.
            if (
                uid in member_data
                and status_val == TrainingStatus.COMPLETED.value
                and roster.counts(uid, record.completion_date)
            ):
                # Counted here so the breakdown adds up to total_completions,
                # which the report shows beside it.
                by_type[training_type] = by_type.get(training_type, 0) + 1
                member_data[uid]["training_hours"] += hours
                member_data[uid]["courses_completed"] += 1
                total_completions += 1
                if uid in current_ids:
                    current_hours += hours

        # Process shift reports
        shift_hours_by_trainee: Dict[str, float] = {}
        member_shift_hours = 0.0
        total_calls = 0
        ratings = []

        for sr in shift_reports:
            uid = str(sr.trainee_id)
            # A former member's shift after their last day is not theirs to
            # count, here or in the department's totals.
            if not roster.counts(uid, sr.shift_date):
                continue
            if uid in member_data:
                member_data[uid]["shift_hours"] += float(sr.hours_on_shift or 0)
                if uid in current_ids:
                    member_shift_hours += float(sr.hours_on_shift or 0)
                member_data[uid]["shifts_completed"] += 1
                member_data[uid]["calls_responded"] += int(sr.calls_responded or 0)

            shift_hours_by_trainee[uid] = shift_hours_by_trainee.get(uid, 0.0) + float(
                sr.hours_on_shift or 0
            )
            total_calls += int(sr.calls_responded or 0)
            if sr.performance_rating:
                ratings.append(sr.performance_rating)

        # Calculate per-member average ratings
        member_ratings: Dict[str, List[int]] = {}
        for sr in shift_reports:
            uid = str(sr.trainee_id)
            if sr.performance_rating and roster.counts(uid, sr.shift_date):
                member_ratings.setdefault(uid, []).append(sr.performance_rating)

        for uid, r_list in member_ratings.items():
            if uid in member_data:
                member_data[uid]["avg_performance_rating"] = round(
                    sum(r_list) / len(r_list), 1
                )

        # The per-member columns are reported time, so they go on the quarter.
        # Each total is the sum of per-person quarter-hour figures, so it
        # matches the rows beside it (owner decision 2026-12-15). The shift
        # total keeps its own population -- it counts a shift report whose
        # trainee is not in `member_data` -- but is summed the same way.
        for member in member_data.values():
            member["training_hours"] = round_hours_to_quarter(member["training_hours"])
            member["shift_hours"] = round_hours_to_quarter(member["shift_hours"])
        total_training_hours = sum_hours_to_quarter(
            member["training_hours"] for member in member_data.values()
        )
        total_shift_hours = sum_hours_to_quarter(shift_hours_by_trainee.values())

        entries = sorted(
            member_data.values(),
            key=lambda m: m["training_hours"] + m["shift_hours"],
            reverse=True,
        )

        return {
            "report_type": "annual_training",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "period_start": str(start_date),
            "period_end": str(end_date),
            "year": year,
            "summary": {
                "total_members": len(current_ids),
                "former_members": len(users) - len(current_ids),
                "total_training_hours": total_training_hours,
                "total_shift_hours": total_shift_hours,
                "total_combined_hours": sum_hours_to_quarter(
                    [total_training_hours, total_shift_hours]
                ),
                "total_completions": total_completions,
                "total_calls_responded": total_calls,
                # An average is not recorded time and is not constrained to the
                # increment, so it keeps its own precision. Numerator and
                # divisor are the same members (owner decision 2026-12-15):
                # a shift report whose trainee is not on this roster counts in
                # the department's shift total, not in the members' average.
                "avg_hours_per_member": round_hours_exact(
                    (current_hours + member_shift_hours) / max(1, len(current_ids))
                ),
                "avg_performance_rating": (
                    round(sum(ratings) / len(ratings), 1) if ratings else None
                ),
                "training_by_type": by_type,
            },
            "entries": entries,
        }

    async def _leave_periods_by_member(
        self, org_id: str, start_date: date, end_date: date
    ) -> Dict[str, List[Dict[str, Any]]]:
        """Each member's active leaves that touch ``[start_date, end_date]``.

        Every such leave is listed, including one an officer marked exempt,
        with ``excuses_training`` saying which. The leave's reason and type are
        never put on a report: the reason is the member's own, often medical,
        explanation, and a type of "medical" says much the same.
        """
        leaves = (
            (
                await self.db.execute(
                    select(MemberLeaveOfAbsence)
                    .where(
                        MemberLeaveOfAbsence.organization_id == org_id,
                        MemberLeaveOfAbsence.active.is_(True),
                        MemberLeaveOfAbsence.start_date <= end_date,
                        or_(
                            MemberLeaveOfAbsence.end_date.is_(None),
                            MemberLeaveOfAbsence.end_date >= start_date,
                        ),
                    )
                    .order_by(MemberLeaveOfAbsence.start_date)
                )
            )
            .scalars()
            .all()
        )
        by_member: Dict[str, List[Dict[str, Any]]] = {}
        for leave in leaves:
            by_member.setdefault(str(leave.user_id), []).append(
                {
                    "start_date": leave.start_date.isoformat(),
                    "end_date": (
                        leave.end_date.isoformat() if leave.end_date else None
                    ),
                    "excuses_training": not leave.exempt_from_training_waiver,
                }
            )
        return by_member

    async def _add_leave(
        self,
        member_data: Dict[str, Dict[str, Any]],
        org_id: str,
        start_date: date,
        end_date: date,
        today: date,
    ) -> None:
        """Put each member's leave beside their hours.

        A member away for most of the year otherwise reads as short of hours.
        ``leave_months`` is measured as a requirement measures it -- by the
        department's leave month rule, through today -- so leave booked for
        later in the year is listed but not yet counted.
        """
        by_member = await self._leave_periods_by_member(org_id, start_date, end_date)
        if not by_member:
            # No leave touches the period, so no month can be excused by one.
            return
        counted_end = min(end_date, today)
        waivers_by_user = await fetch_org_waivers(self.db, org_id)
        for uid, entry in member_data.items():
            periods = by_member.get(uid)
            if periods:
                entry["leave_periods"] = periods
                entry["leave_months"] = leave_months_in(
                    waivers_by_user.get(uid, []), start_date, counted_end
                )

    # ============================================
    # Certification Expiration Report
    # ============================================

    async def _generate_certification_expiration(
        self,
        organization_id: UUID,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        filters: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Generate a certification expiration report showing overdue and upcoming expirations."""
        records_query = (
            select(TrainingRecord)
            .where(
                TrainingRecord.organization_id == str(organization_id),
                TrainingRecord.status == TrainingStatus.COMPLETED,
                # Each member's current card per course, certificates only
                # (owner decision 2026-12-16, RPT2-59).
                certificate_clause(),
                not_renewed(),
            )
            .order_by(*nulls_last_asc(TrainingRecord.expiration_date))
        )
        records_result = await self.db.execute(records_query)
        records = records_result.scalars().all()
        masked = await masked_training_record_ids(self.db, records)

        users_result = await self.db.execute(
            select(User).where(
                User.organization_id == str(organization_id),
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.compliance_exempt.is_(False),
                User.deleted_at.is_(None),
            )
        )
        users = users_result.scalars().all()
        rank_map = await self._get_rank_display_map(organization_id)
        member_map = {
            str(u.id): {
                "name": f"{u.first_name or ''} {u.last_name or ''}".strip()
                or u.username,
                "rank": self._resolve_rank(u.rank, rank_map),
            }
            for u in users
        }

        # The department's date: a certificate is valid through its expiration
        # day on the department's calendar, not UTC's.
        today = await resolve_org_today(self.db, organization_id)
        soon_threshold = _safe_int((filters or {}).get("expiring_soon_days"), 90)

        entries = []
        expired_count = 0
        expiring_soon_count = 0
        valid_count = 0
        no_expiry_count = 0
        sources = await record_sources(self.db, str(organization_id), records)

        for record in records:
            uid = str(record.user_id)
            member_info = member_map.get(uid)
            if not member_info:
                continue

            exp_date = record.expiration_date
            if exp_date:
                days_until = (exp_date - today).days
                if days_until < 0:
                    status = "expired"
                    expired_count += 1
                elif days_until <= soon_threshold:
                    status = "expiring_soon"
                    expiring_soon_count += 1
                else:
                    status = "valid"
                    valid_count += 1
            else:
                days_until = None
                status = "no_expiry"
                no_expiry_count += 1

            entries.append(
                {
                    "member_id": uid,
                    "member_name": member_info["name"],
                    "rank": member_info["rank"],
                    "course_name": (
                        PRIVATE_MEETING_TITLE
                        if masked and str(record.id) in masked
                        else record.course_name or ""
                    ),
                    "certification_number": getattr(
                        record, "certification_number", None
                    ),
                    "issuing_agency": getattr(record, "issuing_agency", None),
                    "completion_date": (
                        str(record.completion_date) if record.completion_date else None
                    ),
                    "expiration_date": str(exp_date) if exp_date else None,
                    "days_until_expiry": days_until,
                    "expiry_status": status,
                    "source": sources[str(record.id)].label,
                }
            )

        return {
            "report_type": "certification_expiration",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "total_certifications": len(entries),
            "expired_count": expired_count,
            "expiring_soon_count": expiring_soon_count,
            "valid_count": valid_count,
            "no_expiry_count": no_expiry_count,
            "entries": entries,
        }

    # ============================================
    # Apparatus / Fleet Status Report
    # ============================================

    async def _generate_apparatus_status(
        self,
        organization_id: UUID,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        filters: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Generate a fleet status report with vehicle condition, maintenance, and mileage."""
        from app.models.apparatus import (
            Apparatus,
            ApparatusMaintenance,
            ApparatusMaintenanceType,
            MaintenanceCategory,
        )

        apparatus_query = (
            select(Apparatus)
            .options(
                selectinload(Apparatus.apparatus_type),
                selectinload(Apparatus.status_record),
                selectinload(Apparatus.primary_station),
            )
            .where(
                Apparatus.organization_id == str(organization_id),
                Apparatus.is_archived.is_(False),
            )
            .order_by(Apparatus.unit_number)
        )
        result = await self.db.execute(apparatus_query)
        apparatus_list = result.scalars().unique().all()

        apparatus_ids = [a.id for a in apparatus_list]
        wo_counts: Dict[str, int] = {}
        if apparatus_ids:
            wo_result = await self.db.execute(
                select(
                    ApparatusMaintenance.apparatus_id,
                    func.count(ApparatusMaintenance.id),
                )
                .where(
                    ApparatusMaintenance.apparatus_id.in_(apparatus_ids),
                    ApparatusMaintenance.is_completed.is_(False),
                )
                .group_by(ApparatusMaintenance.apparatus_id)
            )
            for row in wo_result.all():
                wo_counts[str(row[0])] = row[1]

        last_inspections: Dict[str, date] = {}
        if apparatus_ids:
            inspected = await self.db.execute(
                select(
                    ApparatusMaintenance.apparatus_id,
                    func.max(ApparatusMaintenance.completed_date),
                )
                .join(
                    ApparatusMaintenanceType,
                    ApparatusMaintenanceType.id
                    == ApparatusMaintenance.maintenance_type_id,
                )
                .where(
                    ApparatusMaintenance.apparatus_id.in_(apparatus_ids),
                    ApparatusMaintenance.is_completed.is_(True),
                    ApparatusMaintenance.completed_date.is_not(None),
                    ApparatusMaintenanceType.category == MaintenanceCategory.INSPECTION,
                )
                .group_by(ApparatusMaintenance.apparatus_id)
            )
            last_inspections = {
                str(unit_id): done
                for unit_id, done in inspected.all()
                if done is not None
            }

        today = await resolve_org_today(self.db, organization_id)
        # The fleet page's own list, so its "Maintenance due" tile and this
        # report's name the same work.
        due_ids = set(apparatus_ids)
        maintenance_due = [
            record
            for record in await ApparatusService(self.db).get_maintenance_due(
                str(organization_id), today=today
            )
            if record["apparatus_id"] in due_ids
        ]
        in_service = 0
        out_of_service = 0
        inspections_due = 0
        report_entries = []

        for a in apparatus_list:
            status_name = a.status_record.name if a.status_record else "unknown"
            status_code = a.status_record.code if a.status_record else "unknown"
            type_name = a.apparatus_type.name if a.apparatus_type else "unknown"
            station_name = a.primary_station.name if a.primary_station else None
            open_wos = wo_counts.get(str(a.id), 0)

            inspection_exp = a.inspection_expiration
            days_until = (inspection_exp - today).days if inspection_exp else None

            if status_code in ("in_service", "available"):
                in_service += 1
            elif status_code in UNAVAILABLE_STATUS_CODES:
                out_of_service += 1

            if days_until is not None and days_until <= 30:
                inspections_due += 1

            report_entries.append(
                {
                    "apparatus_id": str(a.id),
                    "name": a.unit_number or a.name or "",
                    "apparatus_type": type_name,
                    "status": status_name,
                    "station": station_name,
                    "year": a.year,
                    "mileage": a.current_mileage,
                    "last_inspection_date": (
                        str(last_inspections[str(a.id)])
                        if str(a.id) in last_inspections
                        else None
                    ),
                    "next_inspection_due": (
                        str(inspection_exp) if inspection_exp else None
                    ),
                    "days_until_inspection": days_until,
                    "open_work_orders": open_wos,
                }
            )

        return {
            "report_type": "apparatus_status",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "total_apparatus": len(report_entries),
            "in_service_count": in_service,
            "out_of_service_count": out_of_service,
            # Reserve, on order, sold: neither running nor broken down.
            "other_status_count": len(report_entries) - in_service - out_of_service,
            "maintenance_due_count": len(maintenance_due),
            "inspections_due_count": inspections_due,
            "entries": report_entries,
        }

    # ============================================
    # Inventory Status Report
    # ============================================

    async def _generate_inventory_status(
        self,
        organization_id: UUID,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        filters: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Generate an inventory status report with stock levels and assignments."""
        from app.models.inventory import InventoryCategory, InventoryItem, TrackingType

        org_id = str(organization_id)
        items_query = (
            select(InventoryItem)
            .options(selectinload(InventoryItem.category))
            .where(
                InventoryItem.organization_id == org_id,
                # A retired item is no longer stock.
                InventoryItem.active.is_(True),
            )
            .order_by(InventoryItem.name)
        )

        type_filter = (filters or {}).get("item_type")
        # A filter of the wrong shape (a list, an object) is ignored rather
        # than handed to the query, where it raised and answered 500.
        if isinstance(type_filter, str) and type_filter:
            items_query = items_query.where(
                InventoryItem.category.has(InventoryCategory.item_type == type_filter)
            )

        result = await self.db.execute(items_query)
        items = list(result.scalars().unique().all())
        stock = await InventoryService(self.db).stock_breakdown(org_id, items)

        category_stock: Dict[str, int] = defaultdict(int)
        for item in items:
            if item.category_id is not None:
                category_stock[item.category_id] += stock[item.id]["shelf"]

        report_entries = []
        low_stock_count = 0
        assigned_count = 0
        total_value = 0.0

        for item in items:
            category = item.category
            cat_name = category.name if category else None
            low_threshold = category.low_stock_threshold if category else None

            item_stock = stock[item.id]
            shelf_qty = item_stock["shelf"]
            available_qty = shelf_qty
            issued_qty = item.quantity_issued or 0
            total_qty = available_qty + issued_qty
            is_assigned = item.assigned_to_user_id is not None
            if item.tracking_type == TrackingType.INDIVIDUAL and is_assigned:
                issued_qty = total_qty
                available_qty = 0

            is_low = (
                category is not None
                and category.organization_id == org_id
                and category.active
                and low_threshold is not None
                and category_stock[category.id] <= low_threshold
            )
            if is_low:
                low_stock_count += 1

            # Items out with members, as the Assigned column counts them:
            # pool gear is issued by quantity and names no single holder.
            if issued_qty > 0:
                assigned_count += 1

            if item.current_value:
                total_value += float(item.current_value) * (
                    shelf_qty + item_stock["apparatus"]
                )

            condition_val = (
                item.condition.value
                if hasattr(item.condition, "value")
                else str(item.condition)
            )
            item_type_val = ""
            if item.category and hasattr(item.category, "item_type"):
                item_type_val = (
                    item.category.item_type.value
                    if hasattr(item.category.item_type, "value")
                    else str(item.category.item_type)
                )

            report_entries.append(
                {
                    "item_id": str(item.id),
                    "name": item.name or "",
                    "item_type": item_type_val,
                    "category_name": cat_name,
                    "total_quantity": total_qty,
                    "assigned_quantity": issued_qty,
                    "available_quantity": available_qty,
                    "condition": condition_val,
                    "minimum_stock": low_threshold,
                    "is_low_stock": is_low,
                    "last_audit_date": (
                        str(item.last_inspection_date)
                        if item.last_inspection_date
                        else None
                    ),
                }
            )

        return {
            "report_type": "inventory_status",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "total_items": len(report_entries),
            "total_value": (round(total_value, 2) if total_value > 0 else None),
            "low_stock_count": low_stock_count,
            "assigned_count": assigned_count,
            "entries": report_entries,
        }

    # ============================================
    # Compliance Status Report
    # ============================================

    async def _generate_compliance_status(
        self,
        organization_id: UUID,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        filters: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Generate member-by-member compliance against training requirements."""
        req_result = await self.db.execute(
            select(TrainingRequirement).where(
                TrainingRequirement.organization_id == str(organization_id),
                TrainingRequirement.active.is_(True),
            )
        )
        requirements = req_result.scalars().all()
        req_map = {str(r.id): r for r in requirements}
        exemptions = await load_tier_exemptions(self.db, str(organization_id))

        # positions eager-loaded for the per-member applicability check.
        users_result = await self.db.execute(
            select(User)
            .options(selectinload(User.positions))
            .where(
                User.organization_id == str(organization_id),
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.compliance_exempt.is_(False),
                User.deleted_at.is_(None),
            )
        )
        users = users_result.scalars().all()
        rank_map = await self._get_rank_display_map(organization_id)

        enrollments_result = await self.db.execute(
            select(ProgramEnrollment)
            .options(selectinload(ProgramEnrollment.requirement_progress))
            .where(
                ProgramEnrollment.organization_id == str(organization_id),
                ProgramEnrollment.status.in_(
                    [EnrollmentStatus.ACTIVE, EnrollmentStatus.COMPLETED]
                ),
            )
        )
        enrollments = enrollments_result.scalars().unique().all()

        user_completed: Dict[str, set] = {}
        for enrollment in enrollments:
            uid = str(enrollment.user_id)
            if uid not in user_completed:
                user_completed[uid] = set()
            for rp in enrollment.requirement_progress or []:
                if rp.status in (
                    RequirementProgressStatus.COMPLETED,
                    RequirementProgressStatus.VERIFIED,
                ):
                    user_completed[uid].add(str(rp.requirement_id))

        report_entries: List[Dict[str, Any]] = []
        fully_compliant = 0
        partially_compliant = 0
        non_compliant = 0
        not_applicable = 0
        # The department's date is needed only to judge a catch-up period, so
        # an org that has configured none is spared the lookup.
        today = (
            await resolve_org_today(self.db, str(organization_id))
            if any(r.existing_member_deadline for r in requirements)
            else None
        )

        # Leave beside program progress (owner decision 2026-11-14). The
        # figures are program progress and leave changes none of them
        # (RPT5-29-1), but an officer chasing an outstanding item should see
        # the member was away. Program progress has no window, so this looks
        # back a year from today unless the caller gave a period.
        leave_by_member: Dict[str, List[Dict[str, Any]]] = {}
        leave_today: Optional[date] = None
        if users:
            leave_today = today or await resolve_org_today(
                self.db, str(organization_id)
            )
            leave_by_member = await self._leave_periods_by_member(
                str(organization_id),
                start_date or leave_today - timedelta(days=365),
                end_date or leave_today,
            )

        for user in users:
            uid = str(user.id)
            completed_ids = user_completed.get(uid, set())
            join_date = member_join_date(user)
            # Only the requirements that grade this member. An unmet one inside
            # an existing member's catch-up period is an upcoming deadline,
            # not an overdue item, and counts neither way.
            graded = []
            upcoming_deadlines = []
            for rid, req in req_map.items():
                if not requirement_applies_to_user(req, user) or exemptions.exempts(
                    user, req
                ):
                    continue
                deadline = (
                    None
                    if rid in completed_ids or today is None
                    else catch_up_deadline(req, join_date, today)
                )
                if deadline is not None:
                    upcoming_deadlines.append(
                        {"name": req.name, "due_date": deadline.isoformat()}
                    )
                    continue
                graded.append(rid)
            total_reqs = len(graded)
            completed_count = sum(1 for rid in graded if rid in completed_ids)
            # None for a member nothing grades: they are not applicable, and
            # sit outside every bucket and the overall rate (TR4-4).
            pct = (
                round(completed_count / total_reqs * 100, 1) if total_reqs > 0 else None
            )

            overdue_items = [
                req_map[rid].name for rid in graded if rid not in completed_ids
            ]

            if pct is None:
                not_applicable += 1
            elif pct >= 100:
                fully_compliant += 1
            elif pct > 0:
                partially_compliant += 1
            else:
                non_compliant += 1

            report_entries.append(
                {
                    "member_id": uid,
                    "member_name": f"{user.first_name or ''} {user.last_name or ''}".strip()
                    or user.username,
                    "rank": self._resolve_rank(user.rank, rank_map),
                    "total_requirements": total_reqs,
                    "completed_requirements": completed_count,
                    "compliance_percentage": pct,
                    "overdue_items": overdue_items,
                    "upcoming_deadlines": upcoming_deadlines,
                    "leave_periods": leave_by_member.get(uid, []),
                    "on_leave": leave_today is not None
                    and _covers(leave_by_member.get(uid, []), leave_today),
                }
            )

        # Not-applicable members last: they have no percentage to rank by.
        report_entries.sort(
            key=lambda e: (
                e["compliance_percentage"] is None,
                e["compliance_percentage"] or 0,
            )
        )

        graded_pcts = [
            e["compliance_percentage"]
            for e in report_entries
            if e["compliance_percentage"] is not None
        ]
        overall_rate = (
            round(sum(graded_pcts) / len(graded_pcts), 1) if graded_pcts else None
        )

        return {
            "report_type": "compliance_status",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "total_members": len(report_entries),
            "fully_compliant_count": fully_compliant,
            "partially_compliant_count": partially_compliant,
            "non_compliant_count": non_compliant,
            "not_applicable_count": not_applicable,
            "overall_compliance_rate": overall_rate,
            "entries": report_entries,
        }

    # ============================================
    # Call Volume / Incident Report
    # ============================================

    async def _generate_call_volume(
        self,
        organization_id: UUID,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        filters: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Generate call volume report.

        Two sources, never mixed. A department on ``count_only`` tracking has
        its call volume in ``org_calls``, where one incident is one row however
        many units responded; a department on ``detailed`` tracking has it in
        the per-incident shift-call records that feed
        ``ShiftCompletionReport``. Reading both and adding them would count
        every call twice for an org that has used each mode in turn.

        The count-only branch also reports **unit responses** separately from
        the department total. Those are different quantities and are not
        supposed to reconcile: a 400-call department can legitimately show 380
        engine runs and 240 medic runs, because both rolled on the same MVA.
        """
        # Default to the department's year-to-date, not UTC's: on New Year's
        # Eve evening UTC has already started the next year.
        today = await resolve_org_today(self.db, organization_id)
        period_start = start_date or date(today.year, 1, 1)
        period_end = end_date or today

        call_service = CallTrackingService(self.db)
        tracking = await call_service.get_settings(str(organization_id))
        if tracking.get("mode") == CallTrackingMode.COUNT_ONLY:
            report = await self._generate_call_volume_from_counts(
                organization_id, period_start, period_end, call_service
            )
        else:
            report = await self._generate_call_volume_from_reports(
                organization_id, period_start, period_end, call_service
            )
        # Both sources are written when a shift is finalized, so a period
        # read before its last shift is closed out under-reports. Say so
        # rather than present a short number as final (SCHED-11).
        report["unfinalized_shifts"] = await self._count_unfinalized_shifts(
            organization_id, period_start, period_end
        )
        # The whole range is read under the current mode, so any part of it
        # before that mode took over comes from the other source and is
        # missing here. Warn rather than change the figures (SCHED-14).
        report["tracking_mode"] = tracking.get("mode")
        mode_since = await call_service.mode_since(str(organization_id))
        report["mode_since"] = str(mode_since) if mode_since else None
        report["range_predates_mode"] = bool(mode_since and period_start < mode_since)
        return report

    async def _count_unfinalized_shifts(
        self, organization_id: UUID, period_start: date, period_end: date
    ) -> int:
        """Shifts in the period that have started but not been closed out.

        A shift that has not started yet has no calls to be missing, and a
        cancelled one never will.
        """
        return int(
            (
                await self.db.execute(
                    select(func.count(Shift.id)).where(
                        Shift.organization_id == str(organization_id),
                        Shift.shift_date >= period_start,
                        Shift.shift_date <= period_end,
                        Shift.start_time <= datetime.now(timezone.utc),
                        Shift.is_finalized.is_(False),
                        Shift.status != ShiftStatus.CANCELLED,
                    )
                )
            ).scalar()
            or 0
        )

    async def _generate_call_volume_from_reports(
        self,
        organization_id: UUID,
        period_start: date,
        period_end: date,
        call_service: "CallTrackingService",
    ) -> Dict[str, Any]:
        """Call volume for a department on detailed tracking.

        Approved reports only, as every other figure taken from a shift report
        is: a draft, pending or flagged one has not been vouched for.
        """

        reports_result = await self.db.execute(
            select(ShiftCompletionReport).where(
                ShiftCompletionReport.organization_id == str(organization_id),
                ShiftCompletionReport.shift_date >= period_start,
                ShiftCompletionReport.shift_date <= period_end,
                ShiftCompletionReport.review_status == "approved",
            )
        )
        shift_reports = reports_result.scalars().all()

        daily_data: Dict[str, Dict[str, Any]] = {}
        total_calls = 0
        type_totals: Dict[str, int] = {}
        # Only values this report knows came from count-only tracking may be
        # resolved through the department's label list. The rest is the
        # incident text an officer typed, and relabelling it would rewrite
        # their words the day a type whose slug matches gets renamed.
        slug_keys: set = set()
        # A key both sources produced — a count-only `mva` and an officer who
        # typed "mva" — is already one bucket by the time it gets here, so
        # relabelling it would rewrite the officer's half along with the
        # department's. Ambiguous keys are left as stored rather than split,
        # because the counts have already been added together.
        text_keys: set = set()

        for sr in shift_reports:
            day = str(sr.shift_date)
            if day not in daily_data:
                daily_data[day] = {
                    "date": day,
                    "total_calls": 0,
                    "by_type": {},
                }

            calls = int(sr.calls_responded or 0)
            daily_data[day]["total_calls"] += calls
            total_calls += calls

            from_org_calls = (sr.data_sources or {}).get(
                "call_types"
            ) == CALL_TYPES_FROM_ORG_CALLS

            for ct in sr.call_types or []:
                daily_data[day]["by_type"][ct] = (
                    daily_data[day]["by_type"].get(ct, 0) + 1
                )
                type_totals[ct] = type_totals.get(ct, 0) + 1
                (slug_keys if from_org_calls else text_keys).add(ct)

        report_entries = sorted(daily_data.values(), key=lambda e: e["date"])

        num_days = max(1, (period_end - period_start).days + 1)
        avg_per_day = round(total_calls / num_days, 1)

        busiest = (
            max(report_entries, key=lambda e: e["total_calls"])
            if report_entries
            else None
        )

        return {
            "report_type": "call_volume",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "period_start": str(period_start),
            "period_end": str(period_end),
            "source": "shift_reports",
            # Shift completion reports are filed per member, so a shift two
            # members reported contributes its calls twice. The figure is a
            # sum of member-reported calls, not an incident count, and the
            # renderer names it that way (SCHED-15, owner decision: rename,
            # numbers unchanged).
            "counts_member_reports": True,
            "summary": {
                "total_calls": total_calls,
                "avg_calls_per_day": avg_per_day,
                "busiest_day": busiest["date"] if busiest else "",
                "busiest_day_count": (busiest["total_calls"] if busiest else 0),
                "by_type_totals": type_totals,
            },
            # Served on this branch too, because an org that ran count-only
            # tracking in the past has slugs in its older reports and a period
            # spanning the switch mixes both shapes in one table — but only
            # for the keys those reports recorded as slugs. A detailed-mode
            # value that merely looks like a slug keeps the officer's wording.
            "call_type_labels": {
                slug: label
                for slug, label in (
                    await call_service.type_labels(str(organization_id))
                ).items()
                if slug in slug_keys - text_keys
            },
            "entries": report_entries,
        }

    async def _generate_call_volume_from_counts(
        self,
        organization_id: UUID,
        period_start: date,
        period_end: date,
        call_service: "CallTrackingService",
    ) -> Dict[str, Any]:
        """Call volume for a department that records counts, not incidents."""
        calls = (
            (
                await self.db.execute(
                    select(OrgCall).where(
                        OrgCall.organization_id == str(organization_id),
                        OrgCall.call_date >= period_start,
                        OrgCall.call_date <= period_end,
                    )
                )
            )
            .scalars()
            .all()
        )

        daily_data: Dict[str, Dict[str, Any]] = {}
        type_totals: Dict[str, int] = {}
        for call in calls:
            day = str(call.call_date)
            entry = daily_data.setdefault(
                day, {"date": day, "total_calls": 0, "by_type": {}}
            )
            entry["total_calls"] += 1
            slug = call.call_type or UNCLASSIFIED_CALL_TYPE
            entry["by_type"][slug] = entry["by_type"].get(slug, 0) + 1
            type_totals[slug] = type_totals.get(slug, 0) + 1

        # The department total is the number of distinct calls — never a sum of
        # per-unit runs, which multiplies every mutual response by the number
        # of units on it.
        total_calls = len(calls)
        report_entries = sorted(daily_data.values(), key=lambda e: e["date"])
        num_days = max(1, (period_end - period_start).days + 1)
        busiest = (
            max(report_entries, key=lambda e: e["total_calls"])
            if report_entries
            else None
        )

        unit_runs = await call_service.apparatus_run_counts(
            str(organization_id), period_start, period_end
        )

        return {
            "report_type": "call_volume",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "period_start": str(period_start),
            "period_end": str(period_end),
            "source": "call_counts",
            # False since the close-out wizard's shared-call picker (SCHED-10):
            # a closing officer now says "we were on that one too" by ticking
            # the call another unit logged, and the incident is one OrgCall
            # with two responses — so this is the department's incident count.
            # It was True while nothing could link two units to one incident
            # and the same MVA appeared once per unit; the renderer still
            # labels the figure "Unit Responses" for any client that sets it.
            "counts_unit_responses": False,
            "summary": {
                "total_calls": total_calls,
                "avg_calls_per_day": round(total_calls / num_days, 1),
                "busiest_day": busiest["date"] if busiest else "",
                "busiest_day_count": (busiest["total_calls"] if busiest else 0),
                "by_type_totals": type_totals,
                # Unit responses. Deliberately outside the totals above: these
                # sum to more than the department ran whenever two units share
                # a call, which is normal and not an error to reconcile away.
                "by_apparatus_runs": unit_runs,
            },
            # The run counts are keyed by apparatus id, which resolves against
            # either apparatus table (see utils/apparatus_ref). A unit since
            # deleted has no label here and the screen says so.
            "apparatus_labels": await resolve_apparatus_labels(
                self.db, unit_runs.keys(), organization_id
            ),
            # A slug is a storage key, not something to show an officer.
            # Retired types are in here too, so a report covering last year
            # still labels a type the department has since stopped offering.
            "call_type_labels": {
                **await call_service.type_labels(str(organization_id)),
                # Matches what the close-out wizard calls the remainder, so
                # the same quantity does not have two names.
                UNCLASSIFIED_CALL_TYPE: "Not categorised",
            },
            "entries": report_entries,
        }

    # ============================================
    # Available Reports
    # ============================================

    async def get_available_reports(self) -> Dict[str, Any]:
        """Get list of available reports"""
        return {
            "available_reports": [
                {
                    "id": "member_roster",
                    "title": "Member Roster",
                    "description": "Complete list of all organization members with their roles, status, and contact information.",
                    "category": "member",
                    "available": True,
                },
                {
                    "id": "training_summary",
                    "title": "Training & Program Progress Summary",
                    "description": "Training hours and course completion by member and course, and training-program progress by requirement. Not requirement compliance: the Training dashboard reports that.",
                    "category": "training",
                    "available": True,
                    "usesDateRange": True,
                },
                {
                    "id": "event_attendance",
                    "title": "Event Attendance",
                    "description": "Attendance rates and RSVP statistics for all events.",
                    "category": "event",
                    "available": True,
                    "usesDateRange": True,
                },
                {
                    "id": "training_progress",
                    "title": "Training Progress",
                    "description": "Pipeline enrollment progress, requirement completion rates, and member advancement.",
                    "category": "training",
                    "available": True,
                },
                {
                    "id": "annual_training",
                    "title": "Annual Training Report",
                    "description": "Comprehensive annual breakdown of training hours, shift experience, calls responded, and performance ratings.",
                    "category": "training",
                    "available": True,
                    "usesDateRange": True,
                },
                # W72: generate_report has run this since it was added, but the
                # catalog never listed it — so /available could not hide it from
                # a caller without admin_hours.manage (RPT-3), and Saved Reports,
                # which builds its picker from this list, could not offer it.
                {
                    "id": "admin_hours",
                    "title": "Admin Hours Report",
                    "description": "Administrative hours logged by members, broken down by category.",
                    "category": "admin",
                    "available": True,
                    "usesDateRange": True,
                },
                {
                    "id": "event_requirements",
                    "title": "Event Attendance Requirements",
                    "description": "Each member's check-ins against their event attendance requirements (for example 3 community outreach events a year), period by period, with the events that counted.",
                    "category": "compliance",
                    "available": True,
                    "usesDateRange": True,
                },
                {
                    "id": "position_hours",
                    "title": "Hours by Position",
                    "description": "Each member's credited shift hours, shifts, and calls by the seat they held, with time on other departments' apparatus.",
                    "category": "operations",
                    "available": True,
                    "usesDateRange": True,
                },
                {
                    "id": "department_overview",
                    "title": "Department Overview",
                    "description": "Cross-module department health report: member counts, training rates, event attendance, and action item status.",
                    "category": "compliance",
                    "available": True,
                    "usesDateRange": True,
                },
                {
                    "id": "certification_expiration",
                    "title": "Certification Expiration",
                    "description": "Track expiring and overdue certifications across all members.",
                    "category": "compliance",
                    "available": True,
                },
                {
                    "id": "compliance_status",
                    "title": "Program Requirement Progress",
                    "description": "Each member's progress on training requirements through their training-program enrollments, with outstanding items and upcoming deadlines. Not requirement compliance: the Training dashboard reports that.",
                    "category": "compliance",
                    "available": True,
                },
                {
                    "id": "apparatus_status",
                    "title": "Fleet / Apparatus Status",
                    "description": "Vehicle status, maintenance due dates, mileage, and open work orders.",
                    "category": "operations",
                    "available": True,
                },
                {
                    "id": "inventory_status",
                    "title": "Inventory Status",
                    "description": "Stock levels, assigned equipment, low-stock alerts, and inventory valuation.",
                    "category": "operations",
                    "available": True,
                },
                {
                    "id": "call_volume",
                    "title": "Incident / Call Volume",
                    "description": "Call volume trends, incident type breakdown, and peak activity analysis.",
                    "category": "operations",
                    "available": True,
                    "usesDateRange": True,
                },
                {
                    "id": "pipeline_overview",
                    "title": "Pipeline Overview",
                    "description": "Prospective member pipeline report with customizable stage grouping for leadership.",
                    "category": "member",
                    "available": True,
                    "usesDateRange": True,
                },
            ]
        }

    # ============================================
    # Department Overview Report (C3)
    # ============================================

    async def _generate_department_overview(
        self,
        organization_id: UUID,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        filters: Optional[Dict[str, Any]] = None,
        current_user: Optional[User] = None,
    ) -> Dict[str, Any]:
        """
        Cross-module department overview report.
        Aggregates key metrics from members, training, events, and action items.

        ``current_user`` decides which meeting/minutes action items the two
        counts below may include (RPT6-29-5). This report is gated only at
        ``reports.view`` — well below ``meetings.manage``/``minutes.manage`` —
        so without a restriction it would count a draft or executive-session
        item for anyone who can run it, re-opening what MM-21 (2026-11-10)
        closed on the dashboard's unified action-items feed for the same two
        models. ``current_user`` is ``None`` only for a call site with no live
        actor to check (there should be none; every caller is expected to
        pass its acting user or, for a scheduled send, the schedule's owner);
        that case fails closed to the same filtered view a non-manage holder
        with nothing assigned to them would get, never to the unrestricted
        count.
        """
        from sqlalchemy import and_

        from app.api.v1.endpoints.dashboard import (
            meeting_visibility_filter,
            minutes_visibility_filter,
        )
        from app.models.meeting import ActionItemStatus, Meeting, MeetingActionItem
        from app.models.minute import ActionItem as MinutesActionItem
        from app.models.minute import (
            MeetingMinutes,
            MinutesActionItemStatus,
            MinutesMeetingType,
            MinutesStatus,
        )
        from app.services.meetings_service import member_visible_meeting

        org_id = str(organization_id)
        today = await resolve_org_today(self.db, org_id)
        period_start = start_date or today - timedelta(days=365)
        period_end = end_date or today
        # Timestamped rows are bounded at the department's midnights, not
        # UTC's (GF-24a); date columns compare against the dates directly.
        range_start, range_end = local_range_utc(
            period_start,
            period_end,
            await resolve_reporting_timezone(self.db, org_id),
        )

        # ── Members ──
        total_result = await self.db.execute(
            select(func.count(User.id)).where(
                User.organization_id == org_id,
                User.deleted_at.is_(None),
            )
        )
        total_members = total_result.scalar() or 0

        active_result = await self.db.execute(
            select(func.count(User.id)).where(
                User.organization_id == org_id,
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
            )
        )
        active_members = active_result.scalar() or 0

        # ── Training ──
        training_total = await self.db.execute(
            select(func.count(TrainingRecord.id)).where(
                TrainingRecord.organization_id == org_id,
                TrainingRecord.completion_date >= period_start,
                TrainingRecord.completion_date <= period_end,
            )
        )
        training_completed = await self.db.execute(
            select(func.count(TrainingRecord.id)).where(
                TrainingRecord.organization_id == org_id,
                TrainingRecord.status == TrainingStatus.COMPLETED,
                TrainingRecord.completion_date >= period_start,
                TrainingRecord.completion_date <= period_end,
            )
        )
        t_total = training_total.scalar() or 0
        t_completed = training_completed.scalar() or 0
        training_rate = round((t_completed / t_total * 100) if t_total > 0 else 0, 1)

        hours_result = await self.db.execute(
            select(func.coalesce(func.sum(TrainingRecord.hours_completed), 0)).where(
                TrainingRecord.organization_id == org_id,
                TrainingRecord.status == TrainingStatus.COMPLETED,
                TrainingRecord.completion_date >= period_start,
                TrainingRecord.completion_date <= period_end,
            )
        )
        total_training_hours = float(hours_result.scalar() or 0)

        # The average is over the members compliance grades -- current and not
        # exempt -- with their own hours on top (owner decision 2026-12-15).
        # The department total above still counts every completed record.
        graded = (
            User.organization_id == org_id,
            User.status.in_(ACTIVE_ACCOUNT_STATUSES),
            User.deleted_at.is_(None),
            User.compliance_exempt.is_(False),
        )
        graded_members = (
            await self.db.execute(select(func.count(User.id)).where(*graded))
        ).scalar() or 0
        graded_hours = float(
            (
                await self.db.execute(
                    select(func.coalesce(func.sum(TrainingRecord.hours_completed), 0))
                    .join(User, User.id == TrainingRecord.user_id)
                    .where(
                        *graded,
                        TrainingRecord.organization_id == org_id,
                        TrainingRecord.status == TrainingStatus.COMPLETED,
                        TrainingRecord.completion_date >= period_start,
                        TrainingRecord.completion_date <= period_end,
                    )
                )
            ).scalar()
            or 0
        )

        # ── Events ──
        event_scope = (
            Event.organization_id == org_id,
            Event.start_datetime >= range_start,
            Event.start_datetime < range_end,
            published_event_clause(),
        )
        events_result = await self.db.execute(
            select(func.count(Event.id)).where(*event_scope)
        )
        total_events = events_result.scalar() or 0

        checkins_result = await self.db.execute(
            select(func.count(EventRSVP.id))
            .join(Event, EventRSVP.event_id == Event.id)
            .where(
                EventRSVP.organization_id == org_id,
                EventRSVP.checked_in.is_(True),
                *event_scope,
            )
        )
        total_checkins = checkins_result.scalar() or 0

        # ── Action Items ──
        # RPT6-29-5: confine both counts to what current_user may see, the
        # same rule the unified dashboard feed applies to the same two models
        # (MM-21) — reused rather than re-derived (Pitfall #29). Each filter
        # returns None for a meetings.manage/minutes.manage holder (no
        # restriction); current_user=None (no live actor) is the one case
        # that cannot ask a permission question, so it gets the same clause
        # a non-manage holder with nothing assigned to them would.
        if current_user is not None:
            meeting_restriction = meeting_visibility_filter(current_user)
            minutes_restriction = minutes_visibility_filter(current_user)
        else:
            meeting_restriction = member_visible_meeting()
            minutes_restriction = and_(
                MeetingMinutes.status == MinutesStatus.APPROVED.value,
                MeetingMinutes.meeting_type != MinutesMeetingType.EXECUTIVE.value,
            )

        meeting_conditions = [
            MeetingActionItem.organization_id == org_id,
            MeetingActionItem.status.in_(
                [ActionItemStatus.OPEN.value, ActionItemStatus.IN_PROGRESS.value]
            ),
        ]
        if meeting_restriction is not None:
            meeting_conditions.append(meeting_restriction)
        open_meeting_items = await self.db.execute(
            select(func.count(MeetingActionItem.id))
            .join(Meeting, Meeting.id == MeetingActionItem.meeting_id)
            .where(*meeting_conditions)
        )
        # Minutes action items have no organization_id of their own — they are
        # org-scoped via minutes_id -> meeting_minutes. Join and filter the org,
        # otherwise this counts open action items across ALL organizations.
        minutes_conditions = [
            MeetingMinutes.organization_id == org_id,
            MinutesActionItem.status.in_(
                [
                    MinutesActionItemStatus.PENDING.value,
                    MinutesActionItemStatus.IN_PROGRESS.value,
                ]
            ),
        ]
        if minutes_restriction is not None:
            minutes_conditions.append(minutes_restriction)
        open_minutes_items = await self.db.execute(
            select(func.count(MinutesActionItem.id))
            .join(
                MeetingMinutes,
                MinutesActionItem.minutes_id == MeetingMinutes.id,
            )
            .where(*minutes_conditions)
        )

        return {
            "report_type": "department_overview",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "period_start": str(period_start),
            "period_end": str(period_end),
            "members": {
                "total": total_members,
                "active": active_members,
                "inactive": total_members - active_members,
            },
            "training": {
                "total_records": t_total,
                "completed": t_completed,
                "completion_rate": training_rate,
                "total_hours": round_hours_to_quarter(total_training_hours),
                "avg_hours_per_member": (
                    round_hours_exact(graded_hours / graded_members)
                    if graded_members > 0
                    else 0
                ),
            },
            "events": {
                "total_events": total_events,
                "total_checkins": total_checkins,
            },
            "action_items": {
                "open_from_meetings": open_meeting_items.scalar() or 0,
                "open_from_minutes": open_minutes_items.scalar() or 0,
            },
        }

    # ============================================
    # Admin Hours Report
    # ============================================

    async def _generate_event_requirements(
        self,
        organization_id: UUID,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        filters: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Every current member's standing on each event count requirement,
        one row per member, requirement and period that shares a day with the
        range. With no range it is the period each requirement is in today;
        with only an end date the range starts on January 1 of that year, and
        with only a start date it ends today (or on the start, if later).

        The standings are ``EventCountRequirementService``'s, the same the
        member's profile shows (pitfall #29).
        """
        tz = await resolve_reporting_timezone(self.db, organization_id)
        today = await resolve_org_today(self.db, organization_id)
        if start_date and end_date and start_date > end_date:
            return {"error": "The start date is after the end date"}
        if start_date is None and end_date is None:
            start = end = today
        else:
            end = end_date or max(start_date or today, today)
            start = start_date or date(end.year, 1, 1)
        requirement_id = (filters or {}).get("requirement_id") or None
        try:
            standings = await EventCountRequirementService(self.db).standings(
                str(organization_id), start, end, requirement_id=requirement_id
            )
        except ValueError as exc:
            # The range covers more periods than one report may count.
            return {"error": str(exc)}
        entries: List[Dict[str, Any]] = []
        for standing in standings:
            p = standing.progress
            entries.append(
                {
                    "requirement_id": p.requirement_id,
                    "requirement_name": p.name,
                    "profile_name": p.profile_name,
                    "user_id": str(standing.member.id),
                    "member_name": standing.member.full_name,
                    "period_start": p.period_start.isoformat(),
                    "period_end": p.period_end.isoformat(),
                    "required_count": p.required_count,
                    "target": p.target,
                    "prorated": p.prorated,
                    "attended_count": p.attended_count,
                    "status": p.status,
                    "status_label": EVENT_COUNT_STATUS_LABELS[p.status],
                    "events": [
                        {
                            "event_id": e.event_id,
                            "title": e.title,
                            "date": local_date(e.start_datetime, tz).isoformat(),
                        }
                        for e in p.events
                    ],
                    "events_text": "; ".join(e.title for e in p.events),
                }
            )
        return {
            "report_type": "event_requirements",
            "period_start": start.isoformat(),
            "period_end": end.isoformat(),
            "summary": {
                "requirements": len({e["requirement_id"] for e in entries}),
                "members": len({e["user_id"] for e in entries}),
                "met": sum(1 for e in entries if e["status"] == "met"),
                "not_met": sum(1 for e in entries if e["status"] == "not_met"),
            },
            "entries": entries,
        }

    async def _generate_admin_hours(
        self,
        organization_id: UUID,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        filters: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Generate admin hours report with per-member and per-category breakdown."""
        base_conditions = [
            AdminHoursEntry.organization_id == str(organization_id),
            AdminHoursEntry.status.in_(
                [
                    AdminHoursEntryStatus.APPROVED,
                    AdminHoursEntryStatus.PENDING,
                ]
            ),
            AdminHoursEntry.duration_minutes.isnot(None),
        ]
        range_start, range_end = await resolve_local_range_utc(
            self.db, organization_id, start_date, end_date
        )
        # The period is chosen in department days; each row's date must be too.
        tz = await resolve_reporting_timezone(self.db, organization_id)
        if range_start:
            base_conditions.append(AdminHoursEntry.clock_in_at >= range_start)
        if range_end:
            base_conditions.append(AdminHoursEntry.clock_in_at < range_end)

        # Individual entries with user and category info
        entries_query = (
            select(
                AdminHoursEntry,
                User.first_name,
                User.last_name,
                AdminHoursCategory.name.label("category_name"),
            )
            .join(User, AdminHoursEntry.user_id == User.id)
            .join(
                AdminHoursCategory, AdminHoursEntry.category_id == AdminHoursCategory.id
            )
            .where(*base_conditions)
            .order_by(AdminHoursEntry.clock_in_at.desc())
        )
        entries_result = await self.db.execute(entries_query)
        entries_rows = entries_result.all()

        entries: List[Dict[str, Any]] = []
        unique_members = set()
        for entry, first_name, last_name, category_name in entries_rows:
            unique_members.add(entry.user_id)
            hours = hours_from_minutes(entry.duration_minutes)
            entries.append(
                {
                    "member_name": f"{first_name} {last_name}",
                    "category_name": category_name,
                    # W72: the UTC day, which is already tomorrow for an evening
                    # session, dated a 7 PM Chicago clock-in a day late.
                    "date": (
                        local_date(entry.clock_in_at, tz).isoformat()
                        if entry.clock_in_at
                        else None
                    ),
                    "hours": hours,
                    "entry_method": (
                        entry.entry_method.value if entry.entry_method else "manual"
                    ),
                    "status": entry.status.value if entry.status else "pending",
                    "source": label_for(admin_hours_imported(entry.entry_method)),
                }
            )

        # The total and the category breakdown are summed from the same rounded
        # entries the table lists, not re-aggregated from raw minutes. Three
        # ten-minute entries read 0.25 each, so their category and their total
        # must read 0.75 — a breakdown of 0.5 under a total of 0.75 is
        # arithmetic the reader can see is wrong.
        total_entries = len(entries)
        hours_by_category: Dict[str, float] = {}
        for entry_row in entries:
            name = entry_row["category_name"]
            hours_by_category[name] = round_hours_to_quarter(
                hours_by_category.get(name, 0.0) + entry_row["hours"]
            )

        return {
            "report_type": "admin_hours",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "period_start": str(start_date) if start_date else None,
            "period_end": str(end_date) if end_date else None,
            "summary": {
                "total_hours": sum_hours_to_quarter(
                    entry_row["hours"] for entry_row in entries
                ),
                "total_entries": total_entries,
                "unique_members": len(unique_members),
                "hours_by_category": hours_by_category,
            },
            "entries": entries,
        }

    # ============================================
    # Hours by Position Report
    # ============================================

    async def _generate_position_hours(
        self,
        organization_id: UUID,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        filters: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Each member's credited shift time in the period, one row per seat.

        The figures are the ones each member's own My Hours screen shows for
        the same days: :meth:`SchedulingService.get_department_position_totals`
        is the query behind both (CLAUDE.md pitfall 29), and time on another
        department's apparatus is the same counted outside entries that screen
        totals, as one Other departments row (owner decisions, 2026-11-24).

        Each row's hours are rounded from its own minutes; the totals and the
        per-position summary are summed from those rounded rows, so a printed
        total always equals the rows beneath it.
        """
        from app.services.external_shift_hours_service import (
            ExternalShiftHoursService,
        )
        from app.services.scheduling_module_config_service import (
            department_seat_labels,
        )
        from app.services.scheduling_service import SchedulingService
        from app.utils.positions import position_label

        by_member = await SchedulingService(self.db).get_department_position_totals(
            organization_id, start_date, end_date
        )
        outside = await ExternalShiftHoursService(self.db).counted_totals_by_user(
            str(organization_id), start_date, end_date
        )
        member_ids = set(by_member) | set(outside)
        names: Dict[str, Tuple[str, str]] = {}
        if member_ids:
            name_rows = await self.db.execute(
                select(User.id, User.first_name, User.last_name)
                .where(User.organization_id == str(organization_id))
                .where(User.id.in_(member_ids))
            )
            names = {
                str(row.id): (row.first_name or "", row.last_name or "")
                for row in name_rows.all()
            }
        labels = await department_seat_labels(self.db, organization_id)

        entries: List[Dict[str, Any]] = []
        members_listed = 0
        # A member is listed by name, last name first for the order only; a
        # credit row whose member is not in this department is not listed.
        for uid in sorted(
            names, key=lambda u: (names[u][1].casefold(), names[u][0].casefold(), u)
        ):
            first, last = names[uid]
            member_name = f"{first} {last}".strip()
            seats: List[Dict[str, Any]] = [
                {
                    "member_name": member_name,
                    "position": (
                        position_label(position, labels)
                        if position
                        else "No position recorded"
                    ),
                    "recorded": position is not None,
                    "hours": hours_from_minutes(raw["minutes"]),
                    "shifts": raw["shifts"],
                    "calls": raw["calls"],
                }
                for position, raw in by_member.get(uid, {}).items()
                if raw["shifts"] or raw["minutes"]
            ]
            seats.sort(key=lambda r: (not r["recorded"], -r["hours"], r["position"]))
            before = len(entries)
            entries.extend(
                {key: value for key, value in row.items() if key != "recorded"}
                for row in seats
            )
            away = outside.get(uid)
            if away and (away["shift_count"] or away["minutes"]):
                entries.append(
                    {
                        "member_name": member_name,
                        "position": "Other departments",
                        "hours": hours_from_minutes(away["minutes"]),
                        "shifts": away["shift_count"],
                        "calls": away["calls"],
                    }
                )
            if len(entries) > before:
                members_listed += 1

        by_position: Dict[str, Dict[str, Any]] = {}
        for row in entries:
            total = by_position.setdefault(
                row["position"],
                {
                    "position": row["position"],
                    "hours": 0.0,
                    "shifts": 0,
                    "calls": 0,
                    "members": 0,
                },
            )
            total["hours"] = round_hours_to_quarter(total["hours"] + row["hours"])
            total["shifts"] += row["shifts"]
            total["calls"] += row["calls"]
            total["members"] += 1
        trailing = ("No position recorded", "Other departments")
        position_totals = sorted(
            by_position.values(),
            key=lambda t: (
                trailing.index(t["position"]) + 1 if t["position"] in trailing else 0,
                -t["hours"],
                t["position"],
            ),
        )

        return {
            "report_type": "position_hours",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "period_start": str(start_date) if start_date else None,
            "period_end": str(end_date) if end_date else None,
            "summary": {
                "total_hours": sum_hours_to_quarter(row["hours"] for row in entries),
                "total_shifts": sum(row["shifts"] for row in entries),
                "total_calls": sum(row["calls"] for row in entries),
                "members": members_listed,
                "by_position": position_totals,
            },
            "entries": entries,
        }

    # ============================================
    # Pipeline Overview Report
    # ============================================

    async def _generate_pipeline_overview(
        self,
        organization_id: UUID,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        filters: Optional[Dict[str, Any]] = None,
        hidden_prospect_ids: Optional[Set[str]] = None,
    ) -> Dict[str, Any]:
        """
        Generate a pipeline overview report with configurable stage grouping.

        Filters:
          - pipeline_id: specific pipeline (uses default if omitted)
          - stage_groups: ad-hoc override for grouping config

        ``hidden_prospect_ids`` excludes the caller's own prospective-
        membership record, the same way every list/aggregate route in
        ``membership_pipeline.py`` does via ``get_hidden_prospect_ids``
        (RPT-29 pass 8): this report lists individual prospects by name and
        email, and an elected officer who once applied through this same
        pipeline must not see their own application surface here, matching
        ``app.api.prospect_privacy``'s router-wide guarantee.
        """
        from app.models.membership_pipeline import (
            MembershipPipeline,
            MembershipPipelineStep,
            ProspectiveMember,
            ProspectStatus,
            ProspectStepProgress,
            StepProgressStatus,
        )

        org_id = str(organization_id)
        filters = filters or {}
        pipeline_id = filters.get("pipeline_id")
        if not isinstance(pipeline_id, str):
            # Ignored, not queried: an object here raised and answered 500.
            pipeline_id = None

        # Find the pipeline
        if pipeline_id:
            pipeline_query = select(MembershipPipeline).where(
                MembershipPipeline.id == pipeline_id,
                MembershipPipeline.organization_id == org_id,
            )
        else:
            # Use the default pipeline
            pipeline_query = select(MembershipPipeline).where(
                MembershipPipeline.organization_id == org_id,
                MembershipPipeline.is_default.is_(True),
                MembershipPipeline.is_active.is_(True),
            )
        pipeline_result = await self.db.execute(pipeline_query)
        pipeline = pipeline_result.scalar_one_or_none()

        if not pipeline:
            # Fallback: any active pipeline
            fallback_query = (
                select(MembershipPipeline)
                .where(
                    MembershipPipeline.organization_id == org_id,
                    MembershipPipeline.is_active.is_(True),
                )
                .order_by(MembershipPipeline.created_at, MembershipPipeline.id)
            )
            fallback_result = await self.db.execute(fallback_query)
            pipeline = fallback_result.scalars().first()

        if not pipeline:
            return {
                "report_type": "pipeline_overview",
                "generated_at": datetime.now(timezone.utc).isoformat(),
                "period_start": str(start_date) if start_date else None,
                "period_end": str(end_date) if end_date else None,
                "pipeline_name": "No pipeline found",
                "pipeline_id": None,
                "total_applicants": 0,
                "active_applicants": 0,
                "converted_count": 0,
                "rejected_count": 0,
                "withdrawn_count": 0,
                "on_hold_count": 0,
                "avg_days_to_convert": None,
                "conversion_rate": None,
                "yearly_trends": [],
                "referral_sources": [],
                "groups": [],
                "prospects": [],
            }

        # Load pipeline steps
        steps_query = (
            select(MembershipPipelineStep)
            .where(MembershipPipelineStep.pipeline_id == pipeline.id)
            .order_by(MembershipPipelineStep.sort_order)
        )
        steps_result = await self.db.execute(steps_query)
        steps = list(steps_result.scalars().all())
        step_map = {step.id: step for step in steps}

        # Determine stage groups: ad-hoc override > saved config > ungrouped.
        # `filters` is client-supplied, unvalidated JSON (ReportRequest.filters
        # is Dict[str, Any]) — unlike report_stage_groups (server-controlled),
        # a malformed override here must not crash the report (same class as
        # the _safe_int guard above for scalar filters).
        stage_groups = filters.get("stage_groups")
        if not _is_valid_stage_groups(stage_groups):
            stage_groups = pipeline.report_stage_groups or []

        # Build prospect query with date filters
        prospect_conditions = [
            ProspectiveMember.pipeline_id == pipeline.id,
            ProspectiveMember.organization_id == org_id,
        ]
        range_start, range_end = await resolve_local_range_utc(
            self.db, org_id, start_date, end_date
        )
        if range_start:
            prospect_conditions.append(ProspectiveMember.created_at >= range_start)
        if range_end:
            prospect_conditions.append(ProspectiveMember.created_at < range_end)
        if hidden_prospect_ids:
            prospect_conditions.append(ProspectiveMember.id.notin_(hidden_prospect_ids))

        prospects_query = select(ProspectiveMember).where(*prospect_conditions)
        prospects_result = await self.db.execute(prospects_query)
        prospects = list(prospects_result.scalars().all())

        # Count by status
        status_counts: Dict[str, int] = {}
        for s in ProspectStatus:
            status_counts[s.value] = 0
        for p in prospects:
            status_val = p.status.value if hasattr(p.status, "value") else p.status
            status_counts[status_val] = status_counts.get(status_val, 0) + 1

        total = len(prospects)
        active = status_counts.get("active", 0)
        converted = status_counts.get("transferred", 0)
        rejected = status_counts.get("rejected", 0)
        withdrawn = status_counts.get("withdrawn", 0)
        on_hold = status_counts.get("on_hold", 0)

        # Avg days to convert for transferred prospects
        transferred_prospects = [
            p
            for p in prospects
            if (p.status.value if hasattr(p.status, "value") else p.status)
            == "transferred"
            and p.transferred_at
            and p.created_at
        ]
        if transferred_prospects:
            total_days = sum(
                (p.transferred_at - p.created_at).days
                for p in transferred_prospects
                if p.transferred_at and p.created_at
            )
            avg_days = round(total_days / len(transferred_prospects), 1)
        else:
            avg_days = None

        decided = converted + rejected
        conversion_rate = round(converted / decided * 100, 1) if decided else None

        tz = await resolve_reporting_timezone(self.db, org_id)

        # Cohort applicants by the year they entered this pipeline. Outcomes
        # stay attached to their application year, which makes year-over-year
        # comparisons stable instead of moving old conversions into this year.
        yearly: Dict[int, Dict[str, Any]] = {}
        sources: Dict[str, Dict[str, int]] = {}
        for prospect in prospects:
            if not prospect.created_at:
                continue
            status_value = (
                prospect.status.value
                if hasattr(prospect.status, "value")
                else prospect.status
            )
            # The department's year, as the period above is its days.
            year = local_date(prospect.created_at, tz).year
            cohort = yearly.setdefault(
                year,
                {
                    "year": year,
                    "applicants": 0,
                    "converted": 0,
                    "rejected": 0,
                    "withdrawn": 0,
                    "conversion_days": [],
                },
            )
            cohort["applicants"] += 1
            if status_value in {"transferred", "rejected", "withdrawn"}:
                key = "converted" if status_value == "transferred" else status_value
                cohort[key] += 1
            if status_value == "transferred" and prospect.transferred_at:
                cohort["conversion_days"].append(
                    (prospect.transferred_at - prospect.created_at).days
                )

            source_name = (prospect.referral_source or "Unspecified").strip()
            source = sources.setdefault(
                source_name or "Unspecified", {"applicants": 0, "converted": 0}
            )
            source["applicants"] += 1
            if status_value == "transferred":
                source["converted"] += 1

        # Keep calendar years contiguous. Comparing 2026 to the last populated
        # cohort in 2024 calls a two-year change "year over year" and hides the
        # operationally important zero-applicant year in between.
        _include_empty_calendar_years(yearly)
        yearly_trends = []
        previous_applicants: Optional[int] = None
        for year in sorted(yearly):
            cohort = yearly[year]
            cohort_decided = cohort["converted"] + cohort["rejected"]
            growth = None
            if previous_applicants:
                growth = round(
                    (cohort["applicants"] - previous_applicants)
                    / previous_applicants
                    * 100,
                    1,
                )
            conversion_days = cohort.pop("conversion_days")
            cohort["conversion_rate"] = (
                round(cohort["converted"] / cohort_decided * 100, 1)
                if cohort_decided
                else None
            )
            cohort["avg_days_to_convert"] = (
                round(sum(conversion_days) / len(conversion_days), 1)
                if conversion_days
                else None
            )
            cohort["applicant_growth_percent"] = growth
            yearly_trends.append(cohort)
            previous_applicants = cohort["applicants"]

        referral_sources = [
            {
                "source": source_name,
                **counts,
                "conversion_rate": (
                    round(counts["converted"] / counts["applicants"] * 100, 1)
                    if counts["applicants"]
                    else 0
                ),
            }
            for source_name, counts in sorted(
                sources.items(), key=lambda item: (-item[1]["applicants"], item[0])
            )
        ]

        # Load step progress for all prospects in this pipeline
        prospect_ids = [p.id for p in prospects]
        progress_map: Dict[str, Dict[str, Any]] = {}
        if prospect_ids:
            progress_query = select(ProspectStepProgress).where(
                ProspectStepProgress.prospect_id.in_(prospect_ids)
            )
            progress_result = await self.db.execute(progress_query)
            for record in progress_result.scalars().all():
                key = f"{record.prospect_id}:{record.step_id}"
                progress_map[key] = {
                    "status": getattr(record.status, "value", record.status),
                    "completed_at": record.completed_at,
                    "entered_at": record.entered_at,
                }

        # Build group data
        grouped_step_ids: set = set()
        groups_data = []

        for group in stage_groups:
            group_name = (
                group.get("name", "Unnamed Group")
                if isinstance(group, dict)
                else group.name
            )
            group_step_ids = (
                group.get("step_ids", []) if isinstance(group, dict) else group.step_ids
            )
            grouped_step_ids.update(group_step_ids)

            # Count prospects currently in any of the group's steps
            group_count = 0
            for p in prospects:
                status_val = p.status.value if hasattr(p.status, "value") else p.status
                if status_val == "active" and p.current_step_id in group_step_ids:
                    group_count += 1

            # Avg days in group: time from first step entry to last step completion
            days_in_group_list = []
            for p in prospects:
                first_entry = None
                last_completion = None
                for sid in group_step_ids:
                    prog = progress_map.get(f"{p.id}:{sid}")
                    if prog:
                        if prog["entered_at"] and (
                            first_entry is None or prog["entered_at"] < first_entry
                        ):
                            first_entry = prog["entered_at"]
                        if prog["completed_at"] and (
                            last_completion is None
                            or prog["completed_at"] > last_completion
                        ):
                            last_completion = prog["completed_at"]
                if first_entry and last_completion:
                    days_in_group_list.append((last_completion - first_entry).days)

            avg_days_in_group = (
                round(sum(days_in_group_list) / len(days_in_group_list), 1)
                if days_in_group_list
                else 0
            )

            # Completion rate: prospects who completed ALL steps in this group
            completed_count = 0
            total_who_reached = 0
            for p in prospects:
                reached = False
                all_completed = True
                for sid in group_step_ids:
                    prog = progress_map.get(f"{p.id}:{sid}")
                    # A row alone is not arrival: every stage has one from the
                    # day the applicant is added.
                    if prog and prog["entered_at"]:
                        reached = True
                        if prog["status"] != StepProgressStatus.COMPLETED.value:
                            all_completed = False
                    else:
                        all_completed = False
                if reached:
                    total_who_reached += 1
                    if all_completed:
                        completed_count += 1

            completion_rate = (
                round(completed_count / total_who_reached * 100, 1)
                if total_who_reached > 0
                else 0
            )

            # Per-stage breakdown within the group
            stage_breakdown = []
            for sid in group_step_ids:
                step = step_map.get(sid)
                step_name = step.name if step else "Unknown"
                count = sum(
                    1
                    for p in prospects
                    if (p.status.value if hasattr(p.status, "value") else p.status)
                    == "active"
                    and p.current_step_id == sid
                )
                stage_breakdown.append({"stage_name": step_name, "count": count})

            groups_data.append(
                {
                    "group_name": group_name,
                    "prospect_count": group_count,
                    "avg_days_in_group": avg_days_in_group,
                    "completion_rate": completion_rate,
                    "stages": stage_breakdown,
                }
            )

        # Add ungrouped steps as individual entries
        for step in steps:
            if step.id not in grouped_step_ids:
                count = sum(
                    1
                    for p in prospects
                    if (p.status.value if hasattr(p.status, "value") else p.status)
                    == "active"
                    and p.current_step_id == step.id
                )
                # Avg days for this single step
                days_list = []
                for p in prospects:
                    prog = progress_map.get(f"{p.id}:{step.id}")
                    if prog and prog["entered_at"] and prog["completed_at"]:
                        days_list.append(
                            (prog["completed_at"] - prog["entered_at"]).days
                        )
                avg_step_days = (
                    round(sum(days_list) / len(days_list), 1) if days_list else 0
                )

                # Completion rate
                completed = sum(
                    1
                    for p in prospects
                    if progress_map.get(f"{p.id}:{step.id}", {}).get("status")
                    == StepProgressStatus.COMPLETED.value
                )
                reached_count = sum(
                    1
                    for p in prospects
                    if progress_map.get(f"{p.id}:{step.id}", {}).get("entered_at")
                )
                rate = (
                    round(completed / reached_count * 100, 1)
                    if reached_count > 0
                    else 0
                )

                groups_data.append(
                    {
                        "group_name": step.name,
                        "prospect_count": count,
                        "avg_days_in_group": avg_step_days,
                        "completion_rate": rate,
                        "stages": [{"stage_name": step.name, "count": count}],
                    }
                )

        # Per-prospect detail rows
        prospect_rows = []
        for p in prospects:
            status_val = p.status.value if hasattr(p.status, "value") else p.status
            current_step = (
                step_map.get(p.current_step_id) if p.current_step_id else None
            )
            current_step_name = current_step.name if current_step else "—"

            # Find which group the prospect's current step belongs to
            current_group = current_step_name
            if p.current_step_id:
                for group in stage_groups:
                    g_step_ids = (
                        group.get("step_ids", [])
                        if isinstance(group, dict)
                        else group.step_ids
                    )
                    g_name = (
                        group.get("name", "") if isinstance(group, dict) else group.name
                    )
                    if p.current_step_id in g_step_ids:
                        current_group = g_name
                        break

            days_in_pipeline = (
                (datetime.now(timezone.utc) - p.created_at).days if p.created_at else 0
            )

            prospect_rows.append(
                {
                    "name": f"{p.first_name} {p.last_name}",
                    "email": p.email,
                    "status": status_val,
                    "current_group": current_group,
                    "current_stage": current_step_name,
                    "days_in_pipeline": days_in_pipeline,
                    "applied_at": (
                        local_date(p.created_at, tz).isoformat()
                        if p.created_at
                        else None
                    ),
                }
            )

        return {
            "report_type": "pipeline_overview",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "period_start": str(start_date) if start_date else None,
            "period_end": str(end_date) if end_date else None,
            "pipeline_name": pipeline.name,
            "pipeline_id": pipeline.id,
            "total_applicants": total,
            "active_applicants": active,
            "converted_count": converted,
            "rejected_count": rejected,
            "withdrawn_count": withdrawn,
            "on_hold_count": on_hold,
            "avg_days_to_convert": avg_days,
            "conversion_rate": conversion_rate,
            "yearly_trends": yearly_trends,
            "referral_sources": referral_sources,
            "groups": groups_data,
            "prospects": prospect_rows,
        }
