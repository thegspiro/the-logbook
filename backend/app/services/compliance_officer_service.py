"""
Compliance Officer Services

Provides ISO readiness scoring, formal compliance attestation,
annual compliance report generation, and NFPA 1401 record completeness
validation for the compliance officer dashboard.
"""

import calendar
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Sequence, TypedDict

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.audit import log_audit_event
from app.core.event_audience import PRIVATE_MEETING_TITLE
from app.core.utils import generate_uuid
from app.models.admin_hours import (
    AdminHoursCategory,
    AdminHoursEntry,
    AdminHoursEntryStatus,
)
from app.models.audit import AuditLog
from app.models.training import (
    InstructorQualification,
    MultiAgencyTraining,
    RecertificationPathway,
    RenewalTask,
    RenewalTaskStatus,
    TrainingCategory,
    TrainingCourse,
    TrainingEffectivenessEvaluation,
    TrainingRecord,
    TrainingRequirement,
    TrainingStatus,
)
from app.models.user import ACTIVE_ACCOUNT_STATUSES, User
from app.services.event_audience_service import masked_training_record_ids
from app.services.period_roster import members_during
from app.services.training_compliance import (
    STANDING_NOT_APPLICABLE,
    MemberGrading,
    classify_standing,
    compute_org_compliance_pct,
    credit_through,
    evaluate_member_requirement,
    load_compliance_grading,
    load_credited_shift_dates,
    load_evaluation_credits,
    load_graded_records,
    load_held_sessions,
    load_knowledge_test_attempts,
    member_join_date,
    tally_standing,
)
from app.services.training_waiver_service import fetch_org_waivers
from app.utils.certification_currency import (
    certificate_clause,
    is_certificate,
    newest_per_card,
)
from app.utils.hours import (
    hours_from_minutes,
    meets_required_hours,
    round_hours_exact,
    round_hours_to_quarter,
    sum_hours_to_quarter,
)
from app.utils.org_timezone import (
    local_date,
    local_day_start_utc,
    resolve_org_today,
    resolve_scheduling_timezone,
)


async def _department_period_bounds(
    db: AsyncSession, organization_id: str, start_date: date, end_date: date
) -> tuple[datetime, datetime]:
    """UTC bounds of a report period on the department's calendar.

    Half-open: the period starts at the department's midnight on ``start_date``
    and ends *before* its midnight after ``end_date``. UTC midnights filed a New
    York shift clocked in at 21:00 on 31 December under the next year, while
    the member's own admin-hours compliance (``admin_hours_service``) counts it
    in the old one; an inclusive 23:59:59 end also dropped the final second.
    """
    org_tz = await resolve_scheduling_timezone(db, organization_id)
    return (
        local_day_start_utc(start_date, org_tz),
        local_day_start_utc(end_date + timedelta(days=1), org_tz),
    )


class IsoCategory(TypedDict):
    name: str
    nfpa_standard: str
    required_hours: int
    training_types: List[str]
    category_keywords: List[str]


# ISO/FSRS training hour requirements per category (annual, per member).
#
# A record counts toward a category when either its `training_type` is in
# `training_types`, or its training category's name/code contains one of
# `category_keywords`.
#
# The keyword path is what actually does the work. `training_types` predates it
# and lists values — "fire_training", "hazmat", "pump_operations" — that are not
# members of the TrainingType enum (certification, continuing_education,
# skills_practice, orientation, refresher, specialty), so on its own it can
# never match a record and every department scored a flat 0%. Departments
# classify fire vs EMS vs hazmat through their training categories, not through
# training_type, so that is what this reads. The old lists are kept because a
# department may carry legacy imported records whose type came from an external
# provider's vocabulary.

ISO_CATEGORIES: List[IsoCategory] = [
    {
        "name": "Company Training",
        "nfpa_standard": "NFPA 1001",
        "required_hours": 192,
        "training_types": [
            "fire_training",
            "structural_fire",
            "live_fire",
            "company_training",
            "fire_suppression",
            "search_and_rescue",
            "ventilation",
            "ladders",
            "hose_operations",
        ],
        "category_keywords": [
            "fire",
            "suppression",
            "structural",
            "company",
            "rescue",
            "ladder",
            "hose",
            "ventilation",
        ],
    },
    {
        "name": "Driver/Operator Training",
        "nfpa_standard": "NFPA 1002",
        "required_hours": 12,
        "training_types": [
            "driver_training",
            "apparatus_operations",
            "driver_operator",
            "emergency_vehicle_operations",
            "pump_operations",
        ],
        "category_keywords": [
            "driver",
            "operator",
            "apparatus",
            "pump",
            "evoc",
        ],
    },
    {
        "name": "Officer Training",
        "nfpa_standard": "NFPA 1021",
        "required_hours": 12,
        "training_types": [
            "officer_development",
            "leadership",
            "officer_training",
            "command_training",
            "incident_command",
        ],
        "category_keywords": [
            "officer",
            "leadership",
            "command",
            "supervis",
        ],
    },
    {
        "name": "Hazardous Materials",
        "nfpa_standard": "NFPA 472",
        "required_hours": 6,
        "training_types": [
            "hazmat",
            "hazardous_materials",
            "hazmat_awareness",
            "hazmat_operations",
        ],
        "category_keywords": [
            "hazmat",
            "hazardous",
        ],
    },
    {
        "name": "New Driver Training",
        "nfpa_standard": "NFPA 1451",
        "required_hours": 60,
        "training_types": [
            "new_driver",
        ],
        "category_keywords": [
            "new driver",
            "probationary driver",
        ],
    },
]


# FSRS Section 580 (Training) is worth 9 points of the ~105.5-point Fire
# Suppression Rating Schedule. Everything else — Water Supply (40), Emergency
# Communications (10), company personnel and deployment (~25), pump testing —
# is outside this platform's data.
_FSRS_TRAINING_POINTS = 9.0

_FSRS_SCOPE_NOTE = (
    "Measures training only — FSRS Section 580, worth 9 of ~105.5 points. "
    "This is NOT a Public Protection Classification. A PPC also grades water "
    "supply (40 points), emergency communications (10 points), staffing and "
    "deployment, and pump testing, none of which The Logbook tracks. Use this "
    "to see whether training hours are on pace; contact your ISO field "
    "representative for an actual classification."
)


class ISOReadinessService:
    """Tracks department training hours against ISO/FSRS categories."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_iso_readiness(
        self, organization_id: str, year: Optional[int] = None
    ) -> Dict[str, Any]:
        """Assess ISO readiness based on training hours by category.

        Queries all completed TrainingRecords for the year, maps training_type
        values to ISO/FSRS categories, sums hours per category per member,
        and returns department averages and compliance percentages.
        """
        if year is None:
            year = (await resolve_org_today(self.db, organization_id)).year

        start_date = date(year, 1, 1)
        end_date = date(year, 12, 31)

        # Get active members (exclude compliance-exempt)
        members_result = await self.db.execute(
            select(User).where(
                User.organization_id == organization_id,
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.compliance_exempt.is_(False),
                User.deleted_at.is_(None),
            )
        )
        members = members_result.scalars().all()
        total_members = len(members)

        if total_members == 0:
            return {
                "year": year,
                "categories": [],
                "overall_readiness_pct": 0.0,
                "training_points_estimate": 0.0,
                "training_points_possible": _FSRS_TRAINING_POINTS,
                "scope_note": _FSRS_SCOPE_NOTE,
            }

        member_ids = {str(m.id) for m in members}

        # Get all completed training records for the year
        records_result = await self.db.execute(
            select(TrainingRecord).where(
                TrainingRecord.organization_id == organization_id,
                TrainingRecord.status == TrainingStatus.COMPLETED,
                TrainingRecord.completion_date >= start_date,
                TrainingRecord.completion_date <= end_date,
            )
        )
        records = records_result.scalars().all()

        # Category name + code per id, lowercased once, for the keyword match.
        categories_by_id = {
            str(row.id): f"{row.name or ''} {row.code or ''}".lower()
            for row in (
                await self.db.execute(
                    select(TrainingCategory).where(
                        TrainingCategory.organization_id == organization_id
                    )
                )
            )
            .scalars()
            .all()
        }

        # A record created from a course usually leaves `category_id` empty —
        # the classification lives on the course, which can carry several
        # categories. Fold the course's categories into the same label so those
        # records are not silently uncounted.
        course_labels = {
            str(course.id): " ".join(
                categories_by_id.get(str(cid), "")
                for cid in (course.category_ids or [])
            )
            for course in (
                await self.db.execute(
                    select(TrainingCourse).where(
                        TrainingCourse.organization_id == organization_id
                    )
                )
            )
            .scalars()
            .all()
        }

        # Build per-member, per-category hour totals
        categories_result: List[Dict[str, Any]] = []
        category_compliance_pcts: List[float] = []

        for cat in ISO_CATEGORIES:
            # Hours per member for this category
            member_hours: Dict[str, float] = {mid: 0.0 for mid in member_ids}

            for record in records:
                # CS-9 (officer #6): member_ids is a set of str(id) and
                # member_hours is keyed by those strings — normalize the record's
                # user_id to str so the membership test and the dict key can't
                # silently miss (dropping the member's hours) if it ever arrives
                # as a UUID rather than the String(36) value it is today.
                uid = str(record.user_id)
                if uid not in member_ids:
                    continue
                training_type = (
                    record.training_type.value
                    if hasattr(record.training_type, "value")
                    else str(record.training_type or "")
                )
                label = categories_by_id.get(
                    str(record.category_id or ""), ""
                ) or course_labels.get(str(record.course_id or ""), "")
                keywords = cat.get("category_keywords", [])
                if training_type in cat["training_types"] or (
                    label and any(word in label for word in keywords)
                ):
                    member_hours[uid] += record.hours_completed or 0

            total_hours = sum(member_hours.values())
            avg_hours = total_hours / total_members
            members_meeting = sum(
                1
                for h in member_hours.values()
                if meets_required_hours(h, cat["required_hours"])
            )
            compliance_pct = round(members_meeting / total_members * 100, 1)
            category_compliance_pcts.append(compliance_pct)

            categories_result.append(
                {
                    "name": cat["name"],
                    "nfpa_standard": cat["nfpa_standard"],
                    "required_hours": cat["required_hours"],
                    # An average is not recorded time — kept off the quarter.
                    "avg_hours_completed": round_hours_exact(avg_hours),
                    # The dashboard prints this next to the average; without it
                    # the card read "Dept Total: hrs" with the number missing.
                    # Recorded time: the sum of each member's quarter-hour
                    # figure, so it agrees with the rows it totals.
                    "total_department_hours": sum_hours_to_quarter(
                        member_hours.values()
                    ),
                    "members_meeting_requirement": members_meeting,
                    "total_members": total_members,
                    "compliance_pct": compliance_pct,
                }
            )

        # Overall readiness is average of category compliances
        overall_pct = (
            round(
                sum(category_compliance_pcts) / len(category_compliance_pcts),
                1,
            )
            if category_compliance_pcts
            else 0.0
        )

        # Estimated share of the FSRS *training* credit earned. NOT a PPC
        # class — see _estimate_training_points for why that distinction
        # matters.
        training_points = self._estimate_training_points(overall_pct)

        return {
            "year": year,
            "categories": categories_result,
            "overall_readiness_pct": overall_pct,
            "training_points_estimate": training_points,
            "training_points_possible": _FSRS_TRAINING_POINTS,
            "scope_note": _FSRS_SCOPE_NOTE,
        }

    @staticmethod
    def _estimate_training_points(readiness_pct: float) -> float:
        """Estimate FSRS training credit earned, out of 9.0 points.

        SAFETY-CRITICAL FRAMING: this deliberately does NOT return a Public
        Protection Classification. Training (FSRS Section 580) is worth 9 of
        the ~105.5 FSRS points — under 9% of the schedule. Water Supply alone
        is 40 points, Emergency Communications 10, and company personnel /
        deployment another 25, none of which this platform holds any data for.

        A previous version mapped this readiness percentage straight onto a
        PPC class (>=95% => "Class 1"). That was unsound and actively
        misleading: a department with excellent training records and poor
        water supply would have been shown Class 1 while genuinely rating
        Class 6+. PPC drives fire-insurance rates for every property in the
        district, so an optimistic estimate is not a harmless approximation.
        Report only the slice we can actually measure.
        """
        return round(_FSRS_TRAINING_POINTS * (readiness_pct / 100.0), 2)


def _attestation_period_bounds(
    period_type: str, year: int, quarter: Optional[int]
) -> tuple[date, date]:
    """First and last day of the year or quarter an attestation covers."""
    if period_type == "quarterly" and quarter:
        first_month = (quarter - 1) * 3 + 1
        last_month = first_month + 2
        return (
            date(year, first_month, 1),
            date(year, last_month, calendar.monthrange(year, last_month)[1]),
        )
    return date(year, 1, 1), date(year, 12, 31)


class ComplianceAttestationService:
    """Manages formal compliance sign-off workflow via the audit log."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def create_attestation(
        self,
        organization_id: str,
        attestation_data: Dict[str, Any],
        attested_by: str,
    ) -> Dict[str, Any]:
        """Create a formal compliance attestation record via audit log.

        Parameters
        ----------
        organization_id : str
            The organization being attested.
        attestation_data : dict
            Must contain: period_type (annual|quarterly), period_year.
            Any compliance_percentage in it is ignored — the service
            computes the figure being attested.
            Optional: period_quarter, notes, areas_reviewed (list[str]),
            exceptions (list[dict] with requirement_name, reason, mitigation).
        attested_by : str
            User ID of the attesting compliance officer.

        Raises
        ------
        ValueError
            If required fields are missing or invalid.
        """
        period_type = attestation_data.get("period_type")
        if period_type not in ("annual", "quarterly"):
            raise ValueError("period_type must be 'annual' or 'quarterly'")

        period_year = attestation_data.get("period_year")
        if not period_year:
            raise ValueError("period_year is required")

        if period_type == "quarterly":
            period_quarter = attestation_data.get("period_quarter")
            if period_quarter not in (1, 2, 3, 4):
                raise ValueError(
                    "period_quarter must be 1, 2, 3, or 4 for quarterly attestations"
                )

        # The percentage is the server's, never the officer's (CS-8): an
        # attestation certifies a figure, and one the attester typed in
        # certifies nothing. It is the department compliance percentage every
        # other screen reports, evaluated as of the period's last day — or
        # today, for a period still running. None when no member is graded.
        today = await resolve_org_today(self.db, organization_id)
        period_start, period_end = _attestation_period_bounds(
            period_type, int(period_year), attestation_data.get("period_quarter")
        )
        if period_start > today:
            raise ValueError("Cannot attest a period that has not started")
        as_of = min(period_end, today)
        compliance_pct = await compute_org_compliance_pct(
            self.db, organization_id, today=as_of
        )

        attestation_id = generate_uuid()
        now = datetime.now(timezone.utc)

        event_data: Dict[str, Any] = {
            "attestation_id": attestation_id,
            "organization_id": organization_id,
            "period_type": period_type,
            "period_year": period_year,
            "period_quarter": attestation_data.get("period_quarter"),
            "compliance_percentage": compliance_pct,
            "compliance_as_of": as_of.isoformat(),
            "notes": attestation_data.get("notes", ""),
            "areas_reviewed": attestation_data.get("areas_reviewed", []),
            "exceptions": attestation_data.get("exceptions", []),
            "attested_at": now.isoformat(),
            "attested_by": attested_by,
        }

        await log_audit_event(
            db=self.db,
            event_type="compliance_attestation",
            event_category="compliance",
            severity="info",
            event_data=event_data,
            user_id=attested_by,
        )

        return {
            "attestation_id": attestation_id,
            "created_at": now.isoformat(),
            **event_data,
        }

    async def get_attestation_history(
        self, organization_id: str, limit: int = 20
    ) -> List[Dict[str, Any]]:
        """Retrieve past compliance attestations from audit log.

        Scoped by the audit log's organization_id column (stamped at write
        time, backfilled from user_id for older rows). The event_data check
        stays as a defensive belt for rows whose backfilled org (the
        attesting user's CURRENT org) could differ from the org recorded in
        the event itself.
        """
        result = await self.db.execute(
            select(AuditLog)
            .where(AuditLog.event_type == "compliance_attestation")
            .where(AuditLog.organization_id == str(organization_id))
            .order_by(AuditLog.timestamp.desc())
            .limit(limit * 2)
        )
        logs = result.scalars().all()

        attestations: List[Dict[str, Any]] = []
        for log_entry in logs:
            # A copy: the two keys added below must not land on the audit
            # row's own event_data. Only top-level keys are added, so a
            # shallow copy is enough.
            data = dict(log_entry.event_data or {})
            if data.get("organization_id") != organization_id:
                continue
            data["audit_log_id"] = log_entry.id
            data["timestamp"] = (
                log_entry.timestamp.isoformat() if log_entry.timestamp else None
            )
            attestations.append(data)
            if len(attestations) >= limit:
                break

        return attestations


class RecordCompletenessService:
    """NFPA 1401 training record completeness evaluation."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def evaluate_record_completeness(
        self,
        organization_id: str,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
    ) -> Dict[str, Any]:
        """Evaluate training record completeness per NFPA 1401.

        For each completed record in the date range, checks whether critical
        fields are populated: course_name, training_type, completion_date,
        hours_completed, instructor, location.

        Returns per-field fill rates, an overall completeness score, and
        whether the NFPA 1401 threshold (>=90%) is met.
        """
        if not end_date:
            end_date = await resolve_org_today(self.db, organization_id)
        if not start_date:
            start_date = date(end_date.year, 1, 1)

        records_result = await self.db.execute(
            select(TrainingRecord).where(
                TrainingRecord.organization_id == organization_id,
                TrainingRecord.status == TrainingStatus.COMPLETED,
                TrainingRecord.completion_date >= start_date,
                TrainingRecord.completion_date <= end_date,
            )
        )
        records = records_result.scalars().all()
        total = len(records)

        if total == 0:
            return {
                "total_records": 0,
                "fields": [],
                "overall_completeness_pct": 0.0,
                "nfpa_1401_compliant": False,
                "period_start": start_date.isoformat(),
                "period_end": end_date.isoformat(),
            }

        # Check each field -- location accepts either free-text or FK
        field_checks = [
            ("course_name", lambda r: bool(r.course_name)),
            ("training_type", lambda r: r.training_type is not None),
            ("completion_date", lambda r: r.completion_date is not None),
            (
                "hours_completed",
                lambda r: r.hours_completed is not None and r.hours_completed > 0,
            ),
            ("instructor", lambda r: bool(r.instructor)),
            ("location", lambda r: bool(r.location) or bool(r.location_id)),
        ]

        fields_result: List[Dict[str, Any]] = []
        fill_rates: List[float] = []

        for field_name, check_fn in field_checks:
            count = sum(1 for r in records if check_fn(r))
            fill_rate = round(count / total * 100, 1)
            fill_rates.append(fill_rate)
            fields_result.append(
                {
                    "field_name": field_name,
                    "records_with_value": count,
                    "fill_rate_pct": fill_rate,
                }
            )

        overall = round(sum(fill_rates) / len(fill_rates), 1) if fill_rates else 0.0

        return {
            "total_records": total,
            "fields": fields_result,
            "overall_completeness_pct": overall,
            "nfpa_1401_compliant": overall >= 90.0,
            "period_start": start_date.isoformat(),
            "period_end": end_date.isoformat(),
        }

    async def get_incomplete_records(
        self, organization_id: str, limit: int = 50
    ) -> List[Dict[str, Any]]:
        """Find training records missing critical fields (instructor, location, or hours).

        Returns list of dicts with record id, course_name, user_id, and
        missing_fields list.

        The "incomplete" predicate is evaluated in SQL, not fetched-then-
        filtered in Python: an org with more than a fixed scan window of
        completed records would otherwise have older incomplete records
        silently invisible to this endpoint with no signal that the scan
        didn't cover the full dataset.
        """
        missing_predicate = or_(
            TrainingRecord.instructor.is_(None),
            TrainingRecord.instructor == "",
            and_(
                or_(
                    TrainingRecord.location.is_(None),
                    TrainingRecord.location == "",
                ),
                TrainingRecord.location_id.is_(None),
            ),
            TrainingRecord.hours_completed.is_(None),
            TrainingRecord.hours_completed <= 0,
            TrainingRecord.course_name == "",
        )

        records_result = await self.db.execute(
            select(TrainingRecord)
            .where(
                TrainingRecord.organization_id == organization_id,
                TrainingRecord.status == TrainingStatus.COMPLETED,
                missing_predicate,
            )
            .order_by(TrainingRecord.completion_date.desc())
            .limit(limit)
        )
        records = records_result.scalars().all()
        masked = await masked_training_record_ids(self.db, records)

        incomplete: List[Dict[str, Any]] = []
        for r in records:
            missing: List[str] = []
            if not r.instructor:
                missing.append("instructor")
            if not r.location and not r.location_id:
                missing.append("location")
            if not r.hours_completed or r.hours_completed <= 0:
                missing.append("hours_completed")
            if not r.course_name:
                missing.append("course_name")

            incomplete.append(
                {
                    "id": str(r.id),
                    "course_name": (
                        PRIVATE_MEETING_TITLE
                        if masked and str(r.id) in masked
                        else r.course_name or "Unknown"
                    ),
                    "user_id": str(r.user_id),
                    "completion_date": (
                        r.completion_date.isoformat() if r.completion_date else None
                    ),
                    "missing_fields": missing,
                }
            )

        return incomplete


class ContributedHoursService:
    """Provides a unified view of all hours (training + admin) for reporting.

    Designed for end-of-year reporting and fundraising teams who need
    total contributed hours across the organization.
    """

    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_contributed_hours(
        self, organization_id: str, year: int
    ) -> Dict[str, Any]:
        """Get combined training and admin hours for the given year.

        Returns per-member totals and organization-wide aggregates with
        breakdowns by source (training vs admin) and admin category.
        """
        start_date = date(year, 1, 1)
        end_date = date(year, 12, 31)

        members_result = await self.db.execute(
            select(User).where(
                User.organization_id == organization_id,
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
            )
        )
        members = members_result.scalars().all()
        member_ids = [str(m.id) for m in members]

        if not member_ids:
            return {
                "year": year,
                "total_training_hours": 0.0,
                "total_admin_hours": 0.0,
                "total_contributed_hours": 0.0,
                "total_members": 0,
                "members": [],
                "admin_hours_by_category": [],
            }

        # Training hours
        training_result = await self.db.execute(
            select(
                TrainingRecord.user_id,
                func.coalesce(func.sum(TrainingRecord.hours_completed), 0),
            )
            .where(
                TrainingRecord.organization_id == organization_id,
                TrainingRecord.status == TrainingStatus.COMPLETED,
                TrainingRecord.completion_date >= start_date,
                TrainingRecord.completion_date <= end_date,
                TrainingRecord.user_id.in_(member_ids),
            )
            .group_by(TrainingRecord.user_id)
        )
        training_by_user: Dict[str, float] = {}
        for uid, hrs in training_result:
            training_by_user[str(uid)] = float(hrs)

        # Admin hours (approved only for contributed totals), bounded by the
        # department's midnight like every other admin-hours figure, so a
        # session started on the evening of 31 December stays in its year.
        start_dt, end_dt = await _department_period_bounds(
            self.db, organization_id, start_date, end_date
        )

        # Rounded once per member and category, and every total below is a sum
        # of those figures, so the categories and the members each add up to
        # the total shown beside them (owner decision 2026-12-15).
        admin_result = await self.db.execute(
            select(
                AdminHoursEntry.user_id,
                AdminHoursCategory.id,
                AdminHoursCategory.name,
                func.coalesce(func.sum(AdminHoursEntry.duration_minutes), 0),
                func.count(AdminHoursEntry.id),
            )
            .join(
                AdminHoursCategory,
                AdminHoursEntry.category_id == AdminHoursCategory.id,
            )
            .where(
                AdminHoursEntry.organization_id == organization_id,
                AdminHoursEntry.status == AdminHoursEntryStatus.APPROVED,
                AdminHoursEntry.duration_minutes.isnot(None),
                AdminHoursEntry.clock_in_at >= start_dt,
                AdminHoursEntry.clock_in_at < end_dt,
                AdminHoursEntry.user_id.in_(member_ids),
            )
            .group_by(
                AdminHoursEntry.user_id,
                AdminHoursCategory.id,
                AdminHoursCategory.name,
            )
            .order_by(AdminHoursCategory.name, AdminHoursCategory.id)
        )
        admin_by_user: Dict[str, float] = {}
        by_category: Dict[str, Dict[str, Any]] = {}
        for uid, cat_id, cat_name, mins, count in admin_result:
            hours = hours_from_minutes(mins)
            admin_by_user[str(uid)] = admin_by_user.get(str(uid), 0.0) + hours
            row = by_category.setdefault(
                str(cat_id),
                {
                    "category_id": cat_id,
                    "category_name": cat_name,
                    "hours": 0.0,
                    "entries": 0,
                },
            )
            row["hours"] += hours
            row["entries"] += count
        admin_by_category = list(by_category.values())

        # Build per-member list
        total_training = 0.0
        total_admin = 0.0
        member_list: List[Dict[str, Any]] = []

        for member in members:
            uid = str(member.id)
            t_hrs = round_hours_to_quarter(training_by_user.get(uid, 0.0))
            a_hrs = admin_by_user.get(uid, 0.0)
            combined = sum_hours_to_quarter([t_hrs, a_hrs])
            total_training += t_hrs
            total_admin += a_hrs

            name = (
                f"{member.first_name or ''} {member.last_name or ''}".strip()
                or "Unknown"
            )
            member_list.append(
                {
                    "user_id": str(member.id),
                    "name": name,
                    "training_hours": t_hrs,
                    "admin_hours": a_hrs,
                    "total_hours": combined,
                }
            )

        member_list.sort(key=lambda m: m["total_hours"], reverse=True)

        return {
            "year": year,
            # Sums of the quarter-hour figures in the member list.
            "total_training_hours": round_hours_to_quarter(total_training),
            "total_admin_hours": round_hours_to_quarter(total_admin),
            "total_contributed_hours": sum_hours_to_quarter(
                [total_training, total_admin]
            ),
            "total_members": len(members),
            "members": member_list,
            "admin_hours_by_category": admin_by_category,
        }


class _CountingItsLastMonth:
    """A requirement read with its last month counted, for a closed period.

    The grader and the record loaders resolve "include the current month"
    from ``include_current_month`` on the requirement; everything else is the
    requirement's own. A read-only view, so the ORM row is never dirtied.
    """

    include_current_month = True

    def __init__(self, requirement: Any) -> None:
        self._requirement = requirement

    def __getattr__(self, name: str) -> Any:
        return getattr(self._requirement, name)


class AnnualComplianceReportService:
    """Generates comprehensive annual compliance reports."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def generate_annual_report(
        self, organization_id: str, year: int
    ) -> Dict[str, Any]:
        """Collect all compliance data for *year* into one comprehensive report.

        Queries users, requirements, training records, recertification
        pathways/tasks, instructor qualifications, multi-agency exercises,
        and effectiveness evaluations.
        """
        # Capped at the year's last day: a past year is graded on its own
        # windows. Graded as of today, a requirement that follows the
        # calendar was measured against this year's window, beside hours
        # summed for the year asked for. The current year is still as of today.
        return await self._generate_period_report(
            organization_id,
            date(year, 1, 1),
            date(year, 12, 31),
            year,
            as_of_cap=date(year, 12, 31),
        )

    async def generate_monthly_report(
        self, organization_id: str, year: int, month: int
    ) -> Dict[str, Any]:
        """The same report for one calendar month (CS-9).

        A "monthly" report used to be the annual report relabelled. Now the
        activity figures (training hours, admin hours, exercises, record
        completeness, effectiveness evaluations) cover the month, and each
        member's standing is the one the compliance screen would have shown on
        the month's last day: evaluated as of that day, counting only records
        completed by then. For an annual requirement that is the progress made
        so far in the year. A month still in progress is evaluated as of
        today. ISO readiness stays a figure for the year, and the
        recertification summary is a snapshot of now; neither has a monthly
        meaning.
        """
        start_date = date(year, month, 1)
        end_date = date(year, month, calendar.monthrange(year, month)[1])
        report = await self._generate_period_report(
            organization_id, start_date, end_date, year, as_of_cap=end_date
        )
        report["report_type"] = "monthly_compliance"
        report["month"] = month
        return report

    async def generate_quarterly_report(
        self, organization_id: str, year: int, quarter: int
    ) -> Dict[str, Any]:
        """The same report for one calendar quarter (owner decision 2026-12-16,
        CS8-5), by the rules :meth:`generate_monthly_report` follows: activity
        covers all three months, and standing is as of the quarter's last day.
        """
        last_month = quarter * 3
        start_date = date(year, last_month - 2, 1)
        end_date = date(year, last_month, calendar.monthrange(year, last_month)[1])
        report = await self._generate_period_report(
            organization_id, start_date, end_date, year, as_of_cap=end_date
        )
        report["report_type"] = "quarterly_compliance"
        report["quarter"] = quarter
        return report

    async def _generate_period_report(
        self,
        organization_id: str,
        start_date: date,
        end_date: date,
        year: int,
        as_of_cap: Optional[date] = None,
    ) -> Dict[str, Any]:
        """The report body for one period.

        ``as_of_cap`` (the period's last day) evaluates standing as of that
        day, or today if sooner, and ignores records completed after it.
        """
        # The department's date, as the compliance matrix uses, so the annual
        # report and the screen agree about the same member on the same day.
        department_today = await resolve_org_today(self.db, organization_id)
        today = department_today
        if as_of_cap is not None:
            today = min(today, as_of_cap)
        # A period that has ended is complete. Excluding the current month
        # leaves out the month still in progress, and the last month of a
        # closed period is not: without this, a 2025 report graded as of
        # Nov 30 and a member who met the target in December read short.
        period_closed = as_of_cap is not None and as_of_cap < department_today
        # The same resolution of profiles and thresholds the dashboard
        # percentage and the compliance matrix use (CMP4-3): a department
        # using compliance profiles used to read one figure here and another
        # on those screens for the same members on the same day.
        grading = await load_compliance_grading(self.db, organization_id)

        # The non-exempt members serving at some point in the period. A
        # member who left during it is listed and graded as of their last day
        # (owner decision 2026-12-15); the department's figures below count
        # the members serving today. `positions` is eager-loaded because
        # profile matching and the applicability filter read it for every
        # member, and touching the lazy relationship on an AsyncSession
        # raises MissingGreenlet.
        roster = await members_during(
            self.db,
            organization_id,
            start_date,
            end_date,
            criteria=(User.compliance_exempt.is_(False),),
            options=(selectinload(User.positions),),
        )
        members = roster.members
        # Serving at the end of a period that has ended (a member who left
        # after it served all of it), or now for one still running.
        current_members = [
            m
            for m in members
            if roster.serving_on(m.id, today if period_closed else None)
        ]
        counted_ids = {str(m.id) for m in current_members}
        total_members = len(current_members)
        member_ids = [m.id for m in members]

        # Get active requirements
        reqs_result = await self.db.execute(
            select(TrainingRequirement).where(
                TrainingRequirement.organization_id == organization_id,
                TrainingRequirement.active.is_(True),
            )
        )
        requirements: Sequence[Any] = reqs_result.scalars().all()
        closed_requirements: Sequence[Any] = (
            [_CountingItsLastMonth(req) for req in requirements]
            if period_closed
            else requirements
        )

        def rules_on(day: date) -> tuple[Sequence[Any], bool]:
            """The requirements and include-current-month flag to grade by
            as of ``day``.

            Only a member graded on the last day of a closed period has that
            month counted. A former member is graded on the day they left,
            when their month had not ended, so they get the department's
            setting, as their profile and the officer view grade them.
            Otherwise closing the report would move their grading window and
            could turn a met requirement into an unmet one.
            """
            if period_closed and day == today:
                return closed_requirements, True
            return requirements, grading.include_current_month

        # Get completed training records for the year
        if member_ids:
            records_result = await self.db.execute(
                select(TrainingRecord).where(
                    TrainingRecord.organization_id == organization_id,
                    TrainingRecord.status == TrainingStatus.COMPLETED,
                    TrainingRecord.completion_date >= start_date,
                    TrainingRecord.completion_date <= end_date,
                    TrainingRecord.user_id.in_(member_ids),
                )
            )
            year_records = records_result.scalars().all()
        else:
            year_records = []

        # The records the standing grades from are bounded by each
        # requirement's window as of the day a member is graded, so they are
        # loaded per grading day: today for those serving, and a former
        # member's last day of service for them. Loaded at today's windows
        # alone, a former member's own window would never reach the grader.
        # Every completed certificate is loaded too: the active/expired
        # certificate counts below read all of them, and a renewal has to be
        # present to replace the card it renews.
        ids_by_day: Dict[date, List[str]] = defaultdict(list)
        for member in members:
            ids_by_day[roster.as_of(member.id, today)].append(member.id)
        all_records: List[Any] = []
        shifts_by_user: Dict[str, List[date]] = {}
        evaluations_by_user: Dict[str, Dict[str, List[Any]]] = {}
        for grading_day, day_ids in ids_by_day.items():
            day_requirements, day_include_current = rules_on(grading_day)
            all_records.extend(
                await load_graded_records(
                    self.db,
                    organization_id,
                    day_ids,
                    day_requirements,
                    grading_day,
                    day_include_current,
                    also=(
                        and_(
                            TrainingRecord.status == TrainingStatus.COMPLETED,
                            certificate_clause(),
                        ),
                    ),
                )
            )
            shifts_by_user.update(
                await load_credited_shift_dates(
                    self.db,
                    organization_id,
                    day_ids,
                    day_requirements,
                    grading_day,
                    day_include_current,
                )
            )
            evaluations_by_user.update(
                await load_evaluation_credits(
                    self.db,
                    organization_id,
                    day_ids,
                    day_requirements,
                    grading_day,
                    day_include_current,
                )
            )
        held_sessions = await load_held_sessions(
            self.db, str(organization_id), requirements
        )
        knowledge_attempts_by_user = await load_knowledge_test_attempts(
            self.db, organization_id, member_ids, requirements
        )

        # A period that ended in the past is graded on what was known then.
        if as_of_cap is not None:
            all_records = [
                r
                for r in all_records
                if r.completion_date is None or r.completion_date <= today
            ]
            shifts_by_user = {
                uid: [d for d in dates if d <= today]
                for uid, dates in shifts_by_user.items()
            }
            evaluations_by_user = {
                uid: {
                    req_id: [(d, units) for d, units in credits if d <= today]
                    for req_id, credits in by_req.items()
                }
                for uid, by_req in evaluations_by_user.items()
            }
            knowledge_attempts_by_user = {
                uid: {
                    req_id: [a for a in attempts if a[0] <= today]
                    for req_id, attempts in by_req.items()
                }
                for uid, by_req in knowledge_attempts_by_user.items()
            }

        # Build per-user record lookup
        records_by_user: Dict[str, list] = defaultdict(list)
        for r in all_records:
            records_by_user[r.user_id].append(r)

        year_records_by_user: Dict[str, list] = defaultdict(list)
        for r in year_records:
            year_records_by_user[r.user_id].append(r)

        # Fetch waivers
        waivers_by_user = await fetch_org_waivers(self.db, organization_id)

        # Evaluate member compliance
        fully_compliant = 0
        not_applicable_members = 0
        member_compliance: List[Dict[str, Any]] = []
        total_certs_active = 0
        total_certs_expired = 0
        # Each member's requirements and thresholds, kept for the
        # requirement analysis below so both sections grade the same set.
        gradings: Dict[str, MemberGrading] = {}

        for member in members:
            # Today, or a former member's last day of service if earlier:
            # nothing they did after leaving grades them or adds to their
            # hours.
            member_today = roster.as_of(member.id, today)
            credit = credit_through(
                member_today,
                records=records_by_user.get(member.id, []),
                shift_dates=shifts_by_user.get(str(member.id), []),
                evaluation_credits=evaluations_by_user.get(str(member.id), {}),
                knowledge_test_attempts=knowledge_attempts_by_user.get(
                    str(member.id), {}
                ),
            )
            user_records = credit.records
            user_year_records = credit_through(
                member_today, records=year_records_by_user.get(member.id, [])
            ).records
            user_waivers = waivers_by_user.get(str(member.id), [])
            user_shifts = credit.shift_dates
            user_evaluations = credit.evaluation_credits
            user_attempts = credit.knowledge_test_attempts

            hours = sum(r.hours_completed or 0 for r in user_year_records)

            # A matching compliance profile narrows the requirements and may
            # override the thresholds, and a requirement that does not apply
            # to the member is dropped -- exactly as compute_org_compliance_pct
            # and get_compliance_matrix resolve it, through the one shared
            # definition rather than a copy of it (CLAUDE.md pitfall 29).
            member_requirements, member_include_current = rules_on(member_today)
            member_grading = grading.for_member(member, list(member_requirements))
            gradings[str(member.id)] = member_grading
            applicable_reqs = member_grading.requirements

            join_date = member_join_date(member)
            met_count, req_total = tally_standing(
                evaluate_member_requirement(
                    req,
                    user_records,
                    member_today,
                    waivers=user_waivers,
                    org_include_current_month=member_include_current,
                    count_excluded_month=grading.count_excluded_month,
                    join_date=join_date,
                    shift_dates=user_shifts,
                    held_sessions=held_sessions,
                    evaluation_credits=user_evaluations,
                    knowledge_test_attempts=user_attempts,
                )[0]
                for req in applicable_reqs
            )

            # The member's own thresholds, profile overrides included. A
            # member nothing grades is "not_applicable" with no percentage.
            member_status, compliance_pct = grading.classify(
                member_grading, met_count, req_total
            )

            # The member's current certificates (active vs expired): one a
            # renewal replaced is neither.
            certs = [r for r in newest_per_card(user_records) if is_certificate(r)]
            expired = sum(
                1
                for r in certs
                if r.expiration_date and r.expiration_date < member_today
            )
            active = len(certs) - expired
            is_former = roster.is_former(member.id)
            counted = str(member.id) in counted_ids
            if counted:
                total_certs_active += active
                total_certs_expired += expired

                # A member with no applicable requirements is outside the
                # org-wide percentage altogether, matching
                # compute_org_compliance_pct (TR4-4).
                if member_status == STANDING_NOT_APPLICABLE:
                    not_applicable_members += 1
                elif member_status == "compliant":
                    fully_compliant += 1

            name = roster.display_name(
                member.id,
                f"{member.first_name or ''} {member.last_name or ''}".strip()
                or "Unknown",
            )

            member_compliance.append(
                {
                    "user_id": str(member.id),
                    "name": name,
                    "compliance_pct": compliance_pct,
                    "hours_completed": round_hours_to_quarter(hours),
                    "requirements_met": met_count,
                    "requirements_total": req_total,
                    "expired_certifications": expired,
                    "status": member_status,
                    "former": is_former,
                    "left_on": (
                        roster.left_on[str(member.id)].isoformat()
                        if is_former
                        else None
                    ),
                    "counted": counted,
                }
            )

        # The denominator is the members something grades. None when nobody
        # is graded: an empty population is reported as not applicable, not
        # as 0% or 100%.
        graded_members = total_members - not_applicable_members
        overall_compliance_pct = (
            round(fully_compliant / graded_members * 100, 1)
            if graded_members > 0
            else None
        )

        # Coloured by the department's own bar rather than one the screen keeps.
        overall_status, _ = classify_standing(
            fully_compliant,
            graded_members,
            grading.compliant_threshold,
            grading.at_risk_threshold,
            grading.threshold_type,
        )

        # Aggregate the per-member status buckets. Without these the report's
        # executive summary (and its email) always reported 0 at-risk and 0
        # non-compliant members, silently understating risk.
        at_risk_members = sum(
            1 for m in member_compliance if m["status"] == "at_risk" and m["counted"]
        )
        non_compliant_members = sum(
            1
            for m in member_compliance
            if m["status"] == "non_compliant" and m["counted"]
        )

        # Requirement analysis
        requirement_analysis: List[Dict[str, Any]] = []
        # Only the members serving at the period's end are analysed, all
        # graded as of ``today``.
        analysis_requirements, analysis_include_current = rules_on(today)
        for req in analysis_requirements:
            # The members whose grading above includes this requirement: its
            # "members_total" is the members it actually grades -- by scope and
            # by profile -- not the org's whole active roster, or an "officers
            # only" requirement's percentage is diluted by every member it was
            # never meant to grade.
            applicable_members = [
                member
                for member in current_members
                if any(r.id == req.id for r in gradings[str(member.id)].requirements)
            ]
            # Members still inside their catch-up period drop out of both
            # counts, as they do from their own standing above.
            req_compliant, req_members_total = tally_standing(
                evaluate_member_requirement(
                    req,
                    records_by_user.get(member.id, []),
                    today,
                    waivers=waivers_by_user.get(str(member.id), []),
                    org_include_current_month=analysis_include_current,
                    count_excluded_month=grading.count_excluded_month,
                    join_date=member_join_date(member),
                    shift_dates=shifts_by_user.get(str(member.id), []),
                    held_sessions=held_sessions,
                    evaluation_credits=evaluations_by_user.get(str(member.id), {}),
                    knowledge_test_attempts=knowledge_attempts_by_user.get(
                        str(member.id), {}
                    ),
                )[0]
                for member in applicable_members
            )

            req_type = (
                req.requirement_type.value
                if hasattr(req.requirement_type, "value")
                else str(req.requirement_type)
            )
            requirement_analysis.append(
                {
                    "requirement_id": str(req.id),
                    "name": req.name,
                    "type": req_type,
                    "members_compliant": req_compliant,
                    "members_total": req_members_total,
                    "compliance_pct": (
                        round(req_compliant / req_members_total * 100, 1)
                        if req_members_total > 0
                        else 0.0
                    ),
                    # The training dashboard's own rule: a requirement is at
                    # risk while any member it grades is unmet
                    # (``requirements_at_risk``), however high the share.
                    "status": (
                        STANDING_NOT_APPLICABLE
                        if req_members_total == 0
                        else (
                            "compliant"
                            if req_compliant == req_members_total
                            else "at_risk"
                        )
                    ),
                }
            )

        # Recertification summary
        recert_summary = await self._get_recertification_summary(organization_id)

        # Instructor summary
        # Today's qualifications, measured from today: the table holds no
        # history to rebuild a past year's snapshot from.
        instructor_summary = await self._get_instructor_summary(
            organization_id, department_today
        )

        # Multi-agency summary
        multi_agency_summary = await self._get_multi_agency_summary(
            organization_id, start_date, end_date
        )

        # Effectiveness summary (scoped to the report period)
        effectiveness_summary = await self._get_effectiveness_summary(
            organization_id, start_date, end_date
        )

        # Record completeness (NFPA 1401)
        completeness_service = RecordCompletenessService(self.db)
        record_completeness = await completeness_service.evaluate_record_completeness(
            organization_id, start_date, end_date
        )

        # ISO readiness
        iso_service = ISOReadinessService(self.db)
        iso_data = await iso_service.get_iso_readiness(organization_id, year)

        # Admin hours summary for the year
        admin_hours_data = await self._get_admin_hours_summary(
            organization_id, start_date, end_date, member_ids, left_on=roster.left_on
        )

        # Extract per-field counts for the record_completeness section
        field_lookup: Dict[str, int] = {}
        for f in record_completeness.get("fields", []):
            field_lookup[f["field_name"]] = f["records_with_value"]

        # Merge admin hours into per-member compliance data
        admin_by_user = admin_hours_data.get("by_user", {})
        for mc in member_compliance:
            user_admin = admin_by_user.get(mc["user_id"], {})
            mc["admin_hours_approved"] = user_admin.get("approved_hours", 0.0)
            mc["admin_hours_pending"] = user_admin.get("pending_hours", 0.0)
            mc["total_contributed_hours"] = sum_hours_to_quarter(
                [mc["hours_completed"], user_admin.get("approved_hours", 0.0)]
            )

        # Totals are the sums of the quarter-hour figures beside them
        # (owner decision 2026-12-15), not the raw sum rounded.
        total_training_hours = sum_hours_to_quarter(
            mc["hours_completed"] for mc in member_compliance
        )
        total_admin_hours_approved = admin_hours_data.get("total_approved_hours", 0.0)
        total_contributed = sum_hours_to_quarter(
            [total_training_hours, total_admin_hours_approved]
        )

        return {
            "report_type": "annual_compliance",
            "organization_id": organization_id,
            "year": year,
            "period_start": start_date.isoformat(),
            "period_end": end_date.isoformat(),
            "as_of": today.isoformat(),
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "executive_summary": {
                "overall_compliance_pct": overall_compliance_pct,
                "overall_status": overall_status,
                "total_members": total_members,
                "graded_members": graded_members,
                "not_applicable_members": not_applicable_members,
                "fully_compliant_members": fully_compliant,
                "at_risk_members": at_risk_members,
                "non_compliant_members": non_compliant_members,
                "total_training_hours": total_training_hours,
                "total_admin_hours": total_admin_hours_approved,
                "total_contributed_hours": total_contributed,
                "total_certifications_active": total_certs_active,
                "total_certifications_expired": total_certs_expired,
                "iso_readiness_pct": iso_data.get("overall_readiness_pct", 0.0),
            },
            "admin_hours_summary": admin_hours_data,
            "member_compliance": member_compliance,
            "requirement_analysis": requirement_analysis,
            "recertification_summary": recert_summary,
            "instructor_summary": instructor_summary,
            "multi_agency_summary": multi_agency_summary,
            "effectiveness_summary": effectiveness_summary,
            "record_completeness": {
                "total_records": record_completeness["total_records"],
                "records_with_instructor": field_lookup.get("instructor", 0),
                "records_with_location": field_lookup.get("location", 0),
                "records_with_hours": field_lookup.get("hours_completed", 0),
                # Named for what it counts. It was "records_with_certification"
                # over the same course-name check, which no certification
                # field feeds (CS-9).
                "records_with_course_name": field_lookup.get("course_name", 0),
                "completeness_pct": record_completeness["overall_completeness_pct"],
                # The dashboard reads both of these without guarding, so
                # omitting them threw on `field_details.map` and took the whole
                # Annual Report tab into the ErrorBoundary.
                "nfpa_1401_compliant": record_completeness.get(
                    "nfpa_1401_compliant", False
                ),
                "field_details": record_completeness.get("fields", []),
            },
        }

    async def _get_admin_hours_summary(
        self,
        organization_id: str,
        start_date: date,
        end_date: date,
        member_ids: List[str],
        *,
        left_on: Optional[Dict[str, date]] = None,
    ) -> Dict[str, Any]:
        """Get admin hours summary for the year, broken out by category and member.

        Only counts approved and pending entries with a computed duration.
        ``left_on`` maps a former member to their last day of service; their
        entries after it are left out, as their training credit is.
        """
        if not member_ids:
            return {
                "total_approved_hours": 0.0,
                "total_pending_hours": 0.0,
                "total_entries": 0,
                "by_category": [],
                "by_user": {},
            }

        start_dt, end_dt = await _department_period_bounds(
            self.db, organization_id, start_date, end_date
        )

        entries_result = await self.db.execute(
            select(AdminHoursEntry).where(
                AdminHoursEntry.organization_id == organization_id,
                AdminHoursEntry.status.in_(
                    [
                        AdminHoursEntryStatus.APPROVED,
                        AdminHoursEntryStatus.PENDING,
                    ]
                ),
                AdminHoursEntry.duration_minutes.isnot(None),
                AdminHoursEntry.clock_in_at >= start_dt,
                AdminHoursEntry.clock_in_at < end_dt,
                AdminHoursEntry.user_id.in_(member_ids),
            )
        )
        entries = entries_result.scalars().all()

        # Load categories for labeling
        cats_result = await self.db.execute(
            select(AdminHoursCategory).where(
                AdminHoursCategory.organization_id == organization_id
            )
        )
        categories = {c.id: c for c in cats_result.scalars().all()}

        if left_on:
            org_tz = await resolve_scheduling_timezone(self.db, organization_id)
            entries = [
                e
                for e in entries
                if str(e.user_id) not in left_on
                or local_date(e.clock_in_at, org_tz) <= left_on[str(e.user_id)]
            ]

        # Minutes per member per category per status. Each of those is
        # rounded to the quarter once, and the member rows, the category rows
        # and the totals are all sums of the same rounded amounts (owner
        # decision 2026-12-15): rounding pooled minutes for one of them gave
        # a figure the others beside it did not add up to.
        mins: Dict[tuple[str, str, str], int] = defaultdict(int)
        cat_entries: Dict[str, int] = defaultdict(int)
        for entry in entries:
            uid = str(entry.user_id)
            status = (
                "approved_hours"
                if entry.status == AdminHoursEntryStatus.APPROVED
                else "pending_hours"
            )
            mins[(uid, entry.category_id, status)] += entry.duration_minutes or 0
            cat_entries[entry.category_id] += 1

        user_hours: Dict[str, Dict[str, List[float]]] = defaultdict(
            lambda: {"approved_hours": [], "pending_hours": []}
        )
        cat_hours: Dict[str, Dict[str, List[float]]] = defaultdict(
            lambda: {"approved_hours": [], "pending_hours": []}
        )
        for (uid, cat_id, status), minutes in mins.items():
            hours = round_hours_to_quarter(minutes / 60.0)
            user_hours[uid][status].append(hours)
            cat_hours[cat_id][status].append(hours)

        user_mins: Dict[str, Dict[str, float]] = {
            uid: {
                status: sum_hours_to_quarter(parts)
                for status, parts in statuses.items()
            }
            for uid, statuses in user_hours.items()
        }

        by_category: List[Dict[str, Any]] = []
        for cat_id, count in cat_entries.items():
            cat = categories.get(cat_id)
            by_category.append(
                {
                    "category_id": cat_id,
                    "category_name": cat.name if cat else "Unknown",
                    "approved_hours": sum_hours_to_quarter(
                        cat_hours[cat_id]["approved_hours"]
                    ),
                    "pending_hours": sum_hours_to_quarter(
                        cat_hours[cat_id]["pending_hours"]
                    ),
                    "total_entries": count,
                }
            )

        return {
            "total_approved_hours": sum_hours_to_quarter(
                u["approved_hours"] for u in user_mins.values()
            ),
            "total_pending_hours": sum_hours_to_quarter(
                u["pending_hours"] for u in user_mins.values()
            ),
            "total_entries": len(entries),
            "by_category": by_category,
            "by_user": user_mins,
        }

    async def _get_recertification_summary(
        self, organization_id: str
    ) -> Dict[str, Any]:
        """Get recertification pathway and renewal task summary."""
        pathways_result = await self.db.execute(
            select(func.count()).where(
                RecertificationPathway.organization_id == organization_id,
                RecertificationPathway.active.is_(True),
            )
        )
        active_pathways = pathways_result.scalar() or 0

        tasks_result = await self.db.execute(
            select(RenewalTask.status, func.count())
            .where(RenewalTask.organization_id == organization_id)
            .group_by(RenewalTask.status)
        )
        task_counts: Dict[str, int] = {}
        for row in tasks_result:
            status_val = str(getattr(row[0], "value", row[0]))
            task_counts[status_val] = row[1]

        return {
            "active_pathways": active_pathways,
            "tasks_completed": task_counts.get(RenewalTaskStatus.COMPLETED.value, 0),
            "tasks_pending": task_counts.get(RenewalTaskStatus.PENDING.value, 0)
            + task_counts.get(RenewalTaskStatus.IN_PROGRESS.value, 0),
            "tasks_expired": task_counts.get(RenewalTaskStatus.EXPIRED.value, 0)
            + task_counts.get(RenewalTaskStatus.LAPSED.value, 0),
        }

    async def _get_instructor_summary(
        self, organization_id: str, today: date
    ) -> Dict[str, Any]:
        """Get instructor qualification summary."""
        quals_result = await self.db.execute(
            select(InstructorQualification)
            .join(User, User.id == InstructorQualification.user_id)
            .where(
                InstructorQualification.organization_id == organization_id,
                InstructorQualification.active.is_(True),
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
            )
        )
        # Lapsed ones keep ``active`` set until somebody clears it.
        current = [
            q
            for q in quals_result.scalars().all()
            if q.active and (q.expiration_date is None or q.expiration_date >= today)
        ]
        expiring = sum(
            1
            for q in current
            if q.expiration_date and q.expiration_date <= today + timedelta(days=90)
        )

        return {
            # People, not qualifications: one instructor can hold several.
            "active_instructors": len({str(q.user_id) for q in current}),
            "active_qualifications": len(current),
            "expiring_qualifications": expiring,
        }

    async def _get_multi_agency_summary(
        self,
        organization_id: str,
        start_date: date,
        end_date: date,
    ) -> Dict[str, Any]:
        """Get multi-agency training exercise summary for the date range."""
        exercises_result = await self.db.execute(
            select(MultiAgencyTraining).where(
                MultiAgencyTraining.organization_id == organization_id,
                MultiAgencyTraining.exercise_date >= start_date,
                MultiAgencyTraining.exercise_date <= end_date,
            )
        )
        exercises = exercises_result.scalars().all()

        nims = sum(1 for e in exercises if e.nims_compliant)
        total_participants = sum(e.total_participants or 0 for e in exercises)

        return {
            "total_exercises": len(exercises),
            "nims_compliant_exercises": nims,
            "total_participants": total_participants,
        }

    async def _get_effectiveness_summary(
        self, organization_id: str, start_date: date, end_date: date
    ) -> Dict[str, Any]:
        """Training effectiveness evaluations created within the period."""
        period_start, period_end = await _department_period_bounds(
            self.db, organization_id, start_date, end_date
        )

        evals_result = await self.db.execute(
            select(TrainingEffectivenessEvaluation).where(
                TrainingEffectivenessEvaluation.organization_id == organization_id,
                TrainingEffectivenessEvaluation.created_at >= period_start,
                TrainingEffectivenessEvaluation.created_at < period_end,
            )
        )
        evals = evals_result.scalars().all()

        ratings = [e.overall_rating for e in evals if e.overall_rating is not None]
        gains = [
            e.knowledge_gain_percentage
            for e in evals
            if e.knowledge_gain_percentage is not None
        ]

        return {
            "total_evaluations": len(evals),
            "avg_reaction_rating": (
                round(sum(ratings) / len(ratings), 2) if ratings else None
            ),
            "avg_knowledge_gain": (
                round(sum(gains) / len(gains), 2) if gains else None
            ),
        }
