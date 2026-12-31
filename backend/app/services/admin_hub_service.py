"""
Administration-page frame: headline metrics and the "Needs attention" queue.

Every admin page presents the same frame, so an officer who works across
Members, Training and Inventory learns the page once. What changes module to
module is the *content* of the queue — each module declares its own exceptions
here, and that is the only part of the page a user has to read carefully.

Adding a module means adding one ``ModuleSpec`` to ``MODULE_REGISTRY``: the
frame, the settings screen and the API all read from it.

Writing an exception, per the pattern: it names a subject, carries an age or a
deadline, and offers one action that ends it. Anything that cannot be acted on
today belongs in a metric, not the queue.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
from typing import Any, Awaitable, Callable, Optional, Sequence
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from loguru import logger
from sqlalchemy import and_, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import user_has_permission
from app.models.admin_hub import DEPARTMENT_SCOPE, AdminHubMetricPreference
from app.models.event import (
    Event,
    EventAttendancePetition,
    EventRSVP,
    EventType,
    RSVPStatus,
)
from app.models.event_request import EventRequest, EventRequestStatus
from app.models.finance import (
    ApprovalEntityType,
    BudgetAmendment,
    BudgetAmendmentStatus,
    BudgetPlanningStage,
    BudgetRequest,
    BudgetRequestStatus,
    CheckRequest,
    CheckRequestStatus,
    DuesStatus,
    ExpenseReport,
    ExpenseReportStatus,
    FiscalYear,
    FiscalYearStatus,
    MemberDues,
    PurchaseRequest,
    PurchaseRequestStatus,
)
from app.models.inventory import (
    MEDICAL_ITEM_TYPES,
    EquipmentRequest,
    InventoryItem,
    ItemStatus,
    NFPAItemCompliance,
    RequestStatus,
)
from app.models.medical_screening import ScreeningRecord, ScreeningStatus
from app.models.membership_pipeline import ProspectiveMember, ProspectStatus
from app.models.reimbursement_request import (
    ReimbursementRequest,
    ReimbursementRequestStatus,
)
from app.models.skills_testing import (
    SkillTemplate,
    SkillTest,
    SkillTestResult,
    SkillTestStatus,
)
from app.models.storefront import (
    StoreOrder,
    StoreOrderStatus,
    StoreOrderWindow,
    StorePaymentEvent,
    StorePaymentEventStatus,
    StorePaymentStatus,
    StoreProduct,
    StoreProductStatus,
    StoreWindowStatus,
)
from app.models.training import (
    EnrollmentStatus,
    ProgramEnrollment,
    Shift,
    ShiftAttendance,
    ShiftCompletionReport,
    ShiftStatus,
    ShiftSwapRequest,
    ShiftTimeOff,
    SubmissionStatus,
    SwapRequestStatus,
    TimeOffStatus,
    TrainingModuleConfig,
    TrainingProgram,
    TrainingRecord,
    TrainingStatus,
    TrainingSubmission,
    TrainingType,
)
from app.models.user import (
    ACTIVE_ACCOUNT_STATUSES,
    CURRENT_MEMBER_STATUSES,
    MemberLeaveOfAbsence,
    Organization,
    User,
    UserStatus,
)
from app.schemas.admin_hub import (
    AdminAttentionItem,
    AdminHubSummary,
    AdminMetric,
    AdminMetricOption,
    AdminMetricSettings,
    AdminMetricSettingsUpdate,
)
from app.schemas.medical_screening import ComplianceRosterRow
from app.services.dues_terms import dues_cutoff
from app.services.event_attendance_petition_service import (
    pending_petition_criteria,
)
from app.services.finance_approval_notifications import DETAIL_PATHS
from app.services.finance_service import (
    FinanceService,
    effective_dues_status,
    waived_portion,
)
from app.services.inventory_service import InventoryService
from app.services.medical_screening_service import MedicalScreeningService
from app.services.member_leave_service import covering_day
from app.services.membership_tier_service import MembershipTierService
from app.services.organization_service import OrganizationService
from app.services.pre_shift_work_service import approved_pre_work_minutes
from app.services.scheduling_service import (
    SchedulingService,
    closeout_backlog_halves,
    open_ended_cushion_hours,
)
from app.services.screening_long_gaps import list_long_gaps
from app.services.skills_testing_service import pending_validation_criteria
from app.services.staffing_clearance_service import StaffingClearanceService
from app.services.storefront_service import cancelled_with_money_criteria
from app.services.training_compliance import (
    compute_org_compliance_tally,
    count_active_requirements,
)
from app.services.training_course_links import TrainingCourseLinkService
from app.services.training_credit_duplicates import count_open_flags
from app.services.training_module_config_service import (
    get_practical_skills_method,
)
from app.utils.certification_currency import held_by_current_member, not_renewed
from app.utils.counted import counted
from app.utils.duty_shifts import duty_shifts_only
from app.utils.event_queries import published_event_clause
from app.utils.org_timezone import local_date, scheduling_timezone

#: The always-on fourth slot. Reported by every module, chosen by none.
ATTENTION_METRIC_KEY = "needs_attention"

#: Open slots an admin may choose. The fourth is fixed, so three.
OPEN_SLOTS = 3

#: How long a prospective application may sit before it is an exception.
PROSPECT_SLA_DAYS = 14

#: Window the queue treats as "expiring soon" for certifications and tests.
EXPIRY_HORIZON_DAYS = 60

#: How far ahead the queue looks for events that nobody has answered.
EVENT_HORIZON_DAYS = 14

#: A value that could not be computed. Rendered as-is, so a failed query reads
#: as "we don't know" rather than as a confident zero.
UNKNOWN_VALUE = "—"


# ── Context ─────────────────────────────────────────────────────────────────


@dataclass
class MetricContext:
    """Everything a resolver needs, computed once per request."""

    db: AsyncSession
    organization_id: str
    user: User
    today: date
    timezone_name: str
    #: Start of the organization's local today, in UTC — the boundary any
    #: timestamp comparison must use, because "this week" is a local question.
    local_midnight: datetime
    enabled_modules: set[str]


MetricResolver = Callable[[MetricContext], Awaitable[tuple[str, str]]]
AvailabilityCheck = Callable[[MetricContext], Awaitable[Optional[str]]]
AttentionResolver = Callable[[MetricContext], Awaitable[list[AdminAttentionItem]]]


@dataclass
class MetricSpec:
    """One metric a module can put in a slot."""

    key: str
    label: str
    description: str
    resolve: MetricResolver
    #: Module that must be enabled for this metric to be selectable.
    requires_module: Optional[str] = None
    #: Shown in the settings list when ``requires_module`` is off.
    module_off_reason: Optional[str] = None
    #: Extra data-driven gate — returns a reason string when unavailable.
    availability: Optional[AvailabilityCheck] = None
    #: Additional permission required because this metric reads protected data.
    permission: Optional[str] = None


@dataclass
class ModuleSpec:
    """One administration page."""

    key: str
    permission: str
    metrics: Sequence[MetricSpec]
    attention: AttentionResolver
    #: The three open slots a module starts with.
    default_metrics: tuple[str, str, str] = field(default=("", "", ""))
    #: Module that must be enabled for the page's data to exist at all.
    requires_module: Optional[str] = None
    #: Attention items gated on a permission of their own, whoever may see the
    #: queue above: (permission, resolver).
    extra_attention: tuple[tuple[str, AttentionResolver], ...] = ()


# ── Small helpers ───────────────────────────────────────────────────────────


def _age_days(
    value: date | datetime | None, today: date, tz_name: str = "UTC"
) -> Optional[int]:
    """Age in whole days, measured in the organization's local calendar.

    ``today`` is already ``ctx.today`` (the org-local date). A ``datetime``
    value must be converted to that same local timezone before its ``.date()``
    is taken — comparing a bare UTC date against a local ``today`` produces an
    off-by-one whenever the org's local calendar date differs from UTC's (e.g.
    evening in a timezone behind UTC, or just after local midnight in one
    ahead of it). A plain ``date`` value has no time-of-day component, so
    ``tz_name`` is a no-op for it.

    ``value`` here is always the result of a raw ``func.min(date_column)``
    aggregate (see ``_count_and_oldest``), never a hydrated ORM attribute —
    so the ``Base``-level "load" listener that stamps ORM datetimes as UTC
    (``app/core/database.py``) never runs on it, and MySQL's driver hands
    back a naive value for these ``DateTime(timezone=True)`` columns. It is
    stored as UTC, so a naive value is assumed to *be* UTC before converting
    to the org's local timezone — the same assumption ``_as_utc`` below makes
    for ORM-loaded timestamps.
    """
    if value is None:
        return None
    if isinstance(value, datetime):
        aware = (
            value if value.tzinfo is not None else value.replace(tzinfo=timezone.utc)
        )
        try:
            org_tz: ZoneInfo | timezone = ZoneInfo(tz_name)
        except ZoneInfoNotFoundError:
            org_tz = timezone.utc
        resolved = aware.astimezone(org_tz).date()
    else:
        resolved = value
    return max(0, (today - resolved).days)


def _fmt_int(value: int | float | None) -> str:
    return f"{int(value or 0):,}"


def _fmt_hours(value: float | None) -> str:
    """Hours read better without a trailing .0 once they run to thousands."""
    total = float(value or 0)
    return f"{total:,.0f}" if total >= 100 else f"{total:,.1f}"


def _fmt_money(value: Decimal | float | None) -> str:
    """Whole dollars. A metric card is a glance, and cents do not survive one."""
    return f"${Decimal(value or 0):,.0f}"


def _plural(count: int, singular: str, plural: Optional[str] = None) -> str:
    return singular if count == 1 else (plural or f"{singular}s")


def _waiting_phrase(oldest_age: Optional[int]) -> str:
    if oldest_age is None:
        return ""
    if oldest_age == 0:
        return "all opened today"
    return f"oldest waiting {oldest_age} {_plural(oldest_age, 'day')}"


async def _scalar(db: AsyncSession, statement) -> int:
    return int((await db.execute(statement)).scalar() or 0)


async def _count_and_oldest(db: AsyncSession, model, *criteria, date_column):
    """Count matching rows and return the earliest value of ``date_column``."""
    row = (
        await db.execute(
            select(func.count(model.id), func.min(date_column)).where(*criteria)
        )
    ).one()
    return int(row[0] or 0), row[1]


def _module_off_reason(metric: MetricSpec) -> str:
    """Why a metric cannot be chosen, in words an officer can act on.

    Shared by the settings list and the save guard: the two used to phrase the
    same fact differently, and the save error was the one that leaked the
    internal module key ("needs the prospective_members module").
    """
    return metric.module_off_reason or f"Needs the {metric.requires_module} module"


def _quarter_start(today: date) -> date:
    return date(today.year, ((today.month - 1) // 3) * 3 + 1, 1)


def _attention_context(attention: list[AdminAttentionItem]) -> str:
    """The context line under the attention count.

    The oldest thing waiting is the honest summary of a queue: a count says how
    much there is, an age says how long somebody has been let down by it.
    """
    if not attention:
        return "nothing waiting"
    ages = [item.oldest_age_days for item in attention if item.oldest_age_days]
    if ages:
        oldest = max(ages)
        return f"oldest waiting {oldest} {_plural(oldest, 'day')}"
    return f"{len(attention)} {_plural(len(attention), 'exception')}"


# ── Members ─────────────────────────────────────────────────────────────────


#: Statuses that mean the member turned up. A failed screening and one still
#: under review are both *completed* appointments — they are somebody else's
#: problem (compliance, the reviewer), not a booking nobody kept.
_ATTENDED_STATUSES = (
    ScreeningStatus.PASSED,
    ScreeningStatus.COMPLETED,
    ScreeningStatus.FAILED,
    ScreeningStatus.PENDING_REVIEW,
)


def _answers(other: ScreeningRecord, missed: ScreeningRecord, today: date) -> bool:
    """Whether ``other`` answers the appointment ``missed`` records.

    The member attended (a settled result dated on or after the missed day),
    the requirement was waived, or a later booking has not come round yet. A
    settled record with no completed date says nothing about *when*, so it
    answers nothing.
    """
    if other.status == ScreeningStatus.WAIVED:
        return True
    if other.status in _ATTENDED_STATUSES:
        return (
            other.completed_date is not None
            and missed.scheduled_date is not None
            and other.completed_date >= missed.scheduled_date
        )
    return (
        other.status == ScreeningStatus.SCHEDULED
        and other.scheduled_date is not None
        and other.scheduled_date >= today
    )


async def _missed_screening_appointments(
    ctx: MetricContext,
) -> tuple[int, Optional[date]]:
    """(member-and-type pairs with an unanswered missed booking, oldest day)."""
    rows = await ctx.db.execute(
        select(ScreeningRecord)
        .join(User, ScreeningRecord.user_id == User.id)
        .where(
            ScreeningRecord.organization_id == ctx.organization_id,
            # An appointment somebody off the roster missed is history, not work.
            User.organization_id == ctx.organization_id,
            *_current_member_criteria(),
        )
    )
    by_member_and_type: dict[tuple[str, str], list[ScreeningRecord]] = {}
    for record in rows.scalars().all():
        key = (str(record.user_id), str(record.screening_type))
        by_member_and_type.setdefault(key, []).append(record)

    missed_on: dict[tuple[str, str], date] = {}
    for key, records in by_member_and_type.items():
        for missed in records:
            if (
                missed.status != ScreeningStatus.SCHEDULED
                or missed.scheduled_date is None
                or missed.scheduled_date >= ctx.today
            ):
                continue
            if any(
                _answers(other, missed, ctx.today)
                for other in records
                if other.id != missed.id
            ):
                continue
            first = missed_on.get(key)
            if first is None or missed.scheduled_date < first:
                missed_on[key] = missed.scheduled_date
    return len(missed_on), min(missed_on.values(), default=None)


def _current_member_criteria():
    """A member who is on the roster today: signs in and takes part.

    Probationary is a current account status, not a former one, so every
    metric about the department's people counts it. Only the Active tile
    below keeps the literal status, because the Probationary tile sits
    beside it and the two are meant to add up.
    """
    return (User.status.in_(ACTIVE_ACCOUNT_STATUSES), User.deleted_at.is_(None))


async def _members_active(ctx: MetricContext) -> tuple[str, str]:
    # Literal on purpose: this tile and _members_probationary split the
    # current roster between them. tests/test_account_status_gates.py
    # allows this one site.
    active_only = (User.status == UserStatus.ACTIVE, User.deleted_at.is_(None))
    active = await _scalar(
        ctx.db,
        select(func.count(User.id)).where(
            User.organization_id == ctx.organization_id, *active_only
        ),
    )
    tiers = await _scalar(
        ctx.db,
        select(func.count(func.distinct(User.membership_type))).where(
            User.organization_id == ctx.organization_id, *active_only
        ),
    )
    return _fmt_int(active), f"across {tiers} {_plural(tiers, 'membership type')}"


async def _members_probationary(ctx: MetricContext) -> tuple[str, str]:
    count = await _scalar(
        ctx.db,
        select(func.count(User.id)).where(
            User.organization_id == ctx.organization_id,
            User.status == UserStatus.PROBATIONARY,
            User.deleted_at.is_(None),
        ),
    )
    return _fmt_int(count), "still on probation"


async def _members_not_cleared(ctx: MetricContext) -> tuple[str, str]:
    members = (
        await ctx.db.scalars(
            select(User).where(
                User.organization_id == ctx.organization_id,
                User.status.in_(CURRENT_MEMBER_STATUSES),
                User.deleted_at.is_(None),
            )
        )
    ).all()
    # The roster's own answer, so the tile counts the badges it shows. It leaves
    # out suspended members unless the department lets them work shifts.
    cleared = await StaffingClearanceService(ctx.db).cleared_today(
        ctx.organization_id, members
    )
    return _fmt_int(sum(not ok for ok in cleared.values())), "not cleared to staff"


async def _members_on_leave(ctx: MetricContext) -> tuple[str, str]:
    count = await _scalar(
        ctx.db,
        # Leave records, not the account status: recording a leave leaves the
        # status alone. A member with two leaves today is one member.
        select(func.count(func.distinct(User.id)))
        .join(MemberLeaveOfAbsence, MemberLeaveOfAbsence.user_id == User.id)
        .where(
            User.organization_id == ctx.organization_id,
            MemberLeaveOfAbsence.organization_id == ctx.organization_id,
            covering_day(ctx.today),
            User.status.in_(CURRENT_MEMBER_STATUSES),
            User.deleted_at.is_(None),
        ),
    )
    return _fmt_int(count), "on leave today"


async def _members_prospective(ctx: MetricContext) -> tuple[str, str]:
    count = await _scalar(
        ctx.db,
        select(func.count(ProspectiveMember.id)).where(
            ProspectiveMember.organization_id == ctx.organization_id,
            ProspectiveMember.status == ProspectStatus.ACTIVE,
        ),
    )
    return _fmt_int(count), "in the pipeline"


async def _member_screening_rows(
    ctx: MetricContext,
) -> tuple[int, list[ComplianceRosterRow]]:
    """The Compliance tab's roster, members only: (active requirements, rows).

    The hub reads screening standing from ``get_compliance_roster`` rather
    than grading records itself (pitfall #29, W71b-3). Its own queries
    disagreed with the tab: they ignored requirements, the frequency rule,
    position scoping and failures, and called a member cleared the tab
    called not compliant. Prospects are the pipeline's, not this page's.
    """
    roster = await MedicalScreeningService(ctx.db).get_compliance_roster(
        ctx.organization_id
    )
    members = [row for row in roster.rows if row.subject_type == "user"]
    return roster.total_requirements, members


async def _members_screening_current(ctx: MetricContext) -> tuple[str, str]:
    requirements, rows = await _member_screening_rows(ctx)
    if requirements == 0:
        return "—", "no screening requirements"
    graded = [row for row in rows if row.standing != "not_applicable"]
    if not graded:
        return "—", "no members to grade"
    # Expiring soon is still compliant today, as on the Compliance tab.
    compliant = sum(
        1 for row in graded if row.standing in ("compliant", "expiring_soon")
    )
    return (
        f"{round(compliant * 100 / len(graded))}%",
        f"{compliant} of {len(graded)} compliant",
    )


async def _members_long_gap_attention(ctx: MetricContext) -> list[AdminAttentionItem]:
    """First annuals waiting on the Chief to allow more than 13 months."""
    if "medical_screening" not in ctx.enabled_modules:
        return []
    gaps = await list_long_gaps(ctx.db, ctx.organization_id)
    waiting = sum(1 for gap in gaps if not gap.approved)
    if not waiting:
        return []
    return [
        AdminAttentionItem(
            key="screening_long_gaps",
            title=(
                f"{waiting} {_plural(waiting, 'member')} with a first annual "
                "more than 13 months after entry"
            ),
            detail="due at 13 months unless you allow the later date",
            action_label="Review",
            href="/medical-screening/first-annuals",
            count=waiting,
        )
    ]


async def _members_screening_attention(
    ctx: MetricContext,
) -> list[AdminAttentionItem]:
    """The screening rows, whose counts are medical data.

    Gated on medical_screening.view by ``extra_attention``, apart from the rest
    of the queue: gating all of it hid stalled applications from membership
    officers.
    """
    items: list[AdminAttentionItem] = []

    # Screening work is only work if the department runs the module. The
    # medical_screening flag was added after this resolver; before it,
    # medical_screening.view alone put lapsed-physical counts on the members
    # admin page for departments that track physicals somewhere else.
    if "medical_screening" in ctx.enabled_modules:
        # The members the Compliance tab grades not compliant: a requirement
        # expired (by date or by frequency), failed or never recorded. No age:
        # the roster carries counts, and "never recorded" has no lapse date.
        _, rows = await _member_screening_rows(ctx)
        not_compliant = sum(1 for row in rows if row.standing == "not_compliant")
        if not_compliant:
            items.append(
                AdminAttentionItem(
                    key="screenings_not_compliant",
                    title=(
                        f"{not_compliant} {_plural(not_compliant, 'member')} "
                        "not compliant with medical screening"
                    ),
                    detail="a screening expired, failed or not yet recorded",
                    action_label="Open compliance",
                    href="/medical-screening?tab=compliance",
                    severity="critical",
                    count=not_compliant,
                )
            )

        # A missed appointment is never edited, it is answered by a *new*
        # record, like a renewal. Counting stale SCHEDULED rows outright
        # therefore reports the member who rebooked
        # and passed as one who "never completed" it, and keeps reporting them
        # forever — the row that says they missed a Tuesday in March is permanent.
        #
        # An appointment is answered by any of three things: the member attended
        # (a settled record dated on or after the one they missed), the
        # requirement was waived, or they hold a later booking that has not come
        # round yet. A settled record with no completed_date is not evidence of
        # *when* they attended, so it answers nothing — over-reporting a
        # "reschedule this" is the safer direction than hiding a member who never
        # had their physical.
        #
        # Decided in Python: the status is ciphertext (MS-18), so the database
        # cannot tell a booking from a result. One row per member and type.
        overdue_count, oldest_due = await _missed_screening_appointments(ctx)
        if overdue_count:
            age = _age_days(oldest_due, ctx.today, ctx.timezone_name)
            items.append(
                AdminAttentionItem(
                    key="overdue_screenings",
                    title=(
                        f"{overdue_count} medical "
                        f"{_plural(overdue_count, 'screening')} never completed"
                    ),
                    detail=_waiting_phrase(age) or "scheduled date has passed",
                    action_label="Reschedule",
                    href="/medical-screening?tab=records",
                    count=overdue_count,
                    oldest_age_days=age,
                )
            )

    return items


async def _members_attention(ctx: MetricContext) -> list[AdminAttentionItem]:
    items: list[AdminAttentionItem] = []
    if "prospective_members" in ctx.enabled_modules:
        cutoff = ctx.local_midnight - timedelta(days=PROSPECT_SLA_DAYS)
        stalled_count, oldest_applied = await _count_and_oldest(
            ctx.db,
            ProspectiveMember,
            ProspectiveMember.organization_id == ctx.organization_id,
            ProspectiveMember.status == ProspectStatus.ACTIVE,
            ProspectiveMember.created_at < cutoff,
            date_column=ProspectiveMember.created_at,
        )
        if stalled_count:
            age = _age_days(oldest_applied, ctx.today, ctx.timezone_name)
            items.append(
                AdminAttentionItem(
                    key="stalled_prospects",
                    title=(
                        f"{stalled_count} "
                        f"{_plural(stalled_count, 'application')} waiting over "
                        f"{PROSPECT_SLA_DAYS} days"
                    ),
                    detail=_waiting_phrase(age),
                    action_label="Open pipeline",
                    href="/prospective-members",
                    count=stalled_count,
                    oldest_age_days=age,
                )
            )

    waiting = [
        w
        for w in await MembershipTierService(ctx.db).list_awaiting_confirmation(
            ctx.organization_id
        )
        if w.deferral is None
    ]
    if waiting:
        items.append(
            AdminAttentionItem(
                key="tier_confirmations",
                title=(
                    f"{counted(len(waiting), 'member')} "
                    f"{'is' if len(waiting) == 1 else 'are'} eligible for a "
                    "membership tier that needs confirming"
                ),
                detail="confirm each one, or set them aside",
                action_label="Review members",
                href="/members/admin/advancements",
                count=len(waiting),
            )
        )

    return items


# ── Training ────────────────────────────────────────────────────────────────


async def _training_compliance(ctx: MetricContext) -> tuple[str, str]:
    # With nothing required, the percentage is a vacuous 100% that tells a new
    # training officer the department is fully current.
    if await count_active_requirements(ctx.db, ctx.organization_id) == 0:
        return UNKNOWN_VALUE, "no requirements set up yet"
    tally = await compute_org_compliance_tally(ctx.db, ctx.organization_id)
    # Members no requirement grades are outside the percentage, so the count
    # beside it is of graded members too — reconstructing it from the whole
    # roster would claim members current who were never measured.
    pct = tally.pct
    if pct is None:
        return UNKNOWN_VALUE, "no requirement applies to any member"
    return f"{round(pct)}%", f"{tally.compliant} of {tally.graded} members current"


async def _training_hours_quarter(ctx: MetricContext) -> tuple[str, str]:
    start = _quarter_start(ctx.today)
    total = (
        await ctx.db.execute(
            select(func.coalesce(func.sum(TrainingRecord.hours_completed), 0)).where(
                TrainingRecord.organization_id == ctx.organization_id,
                TrainingRecord.status == TrainingStatus.COMPLETED,
                TrainingRecord.completion_date >= start,
            )
        )
    ).scalar()
    quarter = (start.month - 1) // 3 + 1
    return _fmt_hours(total), f"Q{quarter} {start.year} to date"


async def _training_active_programs(ctx: MetricContext) -> tuple[str, str]:
    programs = await _scalar(
        ctx.db,
        select(func.count(TrainingProgram.id)).where(
            TrainingProgram.organization_id == ctx.organization_id,
            TrainingProgram.active.is_(True),
        ),
    )
    enrolled = await _scalar(
        ctx.db,
        select(func.count(ProgramEnrollment.id)).where(
            ProgramEnrollment.organization_id == ctx.organization_id,
            ProgramEnrollment.status == EnrollmentStatus.ACTIVE,
        ),
    )
    return _fmt_int(programs), f"{enrolled} {_plural(enrolled, 'member')} enrolled"


async def _training_avg_hours(ctx: MetricContext) -> tuple[str, str]:
    # The members the compliance percentage grades -- current and not exempt
    # -- on both sides of the division (owner decision 2026-12-15). Summing
    # every record in the department over current members counted former and
    # exempt members' hours toward a roster they are not on.
    graded = (
        User.organization_id == ctx.organization_id,
        *_current_member_criteria(),
        User.compliance_exempt.is_(False),
    )
    active = await _scalar(ctx.db, select(func.count(User.id)).where(*graded))
    if active == 0:
        return UNKNOWN_VALUE, "no active members"
    total = (
        await ctx.db.execute(
            select(func.coalesce(func.sum(TrainingRecord.hours_completed), 0))
            .join(User, User.id == TrainingRecord.user_id)
            .where(
                *graded,
                TrainingRecord.organization_id == ctx.organization_id,
                TrainingRecord.status == TrainingStatus.COMPLETED,
                TrainingRecord.completion_date >= ctx.today - timedelta(days=365),
            )
        )
    ).scalar()
    return f"{float(total or 0) / active:.1f}", "per member, rolling 12 months"


async def _training_certs_this_year(ctx: MetricContext) -> tuple[str, str]:
    count = await _scalar(
        ctx.db,
        select(func.count(TrainingRecord.id)).where(
            TrainingRecord.organization_id == ctx.organization_id,
            TrainingRecord.training_type == TrainingType.CERTIFICATION,
            TrainingRecord.status == TrainingStatus.COMPLETED,
            TrainingRecord.completion_date >= date(ctx.today.year, 1, 1),
        ),
    )
    return _fmt_int(count), f"recorded since Jan 1, {ctx.today.year}"


async def _training_skills_passed(ctx: MetricContext) -> tuple[str, str]:
    count = await _scalar(
        ctx.db,
        select(func.count(SkillTest.id)).where(
            SkillTest.organization_id == ctx.organization_id,
            # skill_tests.status/result are plain VARCHARs, so compare the
            # enum's value rather than the member.
            SkillTest.status == SkillTestStatus.COMPLETED.value,
            SkillTest.result == SkillTestResult.PASS.value,
        ),
    )
    return _fmt_int(count), "passed to date"


async def _skills_testing_available(ctx: MetricContext) -> Optional[str]:
    if await get_practical_skills_method(ctx.db, ctx.organization_id) != (
        "skills_testing"
    ):
        return "The department records skills on shift reports"
    templates = await _scalar(
        ctx.db,
        select(func.count(SkillTemplate.id)).where(
            SkillTemplate.organization_id == ctx.organization_id
        ),
    )
    if templates == 0:
        return "Needs at least one skills-test template"
    return None


async def _training_cost_per_hour(ctx: MetricContext) -> tuple[str, str]:
    # Unreachable while ``_course_costs_available`` always reports unavailable;
    # kept so the metric works the day course costs are recorded.
    return UNKNOWN_VALUE, "course costs are not recorded"


async def _course_costs_available(ctx: MetricContext) -> Optional[str]:
    return "Needs course costs entered in the Course Library"


async def _training_attention(ctx: MetricContext) -> list[AdminAttentionItem]:
    items: list[AdminAttentionItem] = []

    pending_count, oldest_submitted = await _count_and_oldest(
        ctx.db,
        TrainingSubmission,
        TrainingSubmission.organization_id == ctx.organization_id,
        TrainingSubmission.status == SubmissionStatus.PENDING_REVIEW,
        date_column=TrainingSubmission.submitted_at,
    )
    if pending_count:
        hours = (
            await ctx.db.execute(
                select(
                    func.coalesce(func.sum(TrainingSubmission.hours_completed), 0)
                ).where(
                    TrainingSubmission.organization_id == ctx.organization_id,
                    TrainingSubmission.status == SubmissionStatus.PENDING_REVIEW,
                )
            )
        ).scalar()
        age = _age_days(oldest_submitted, ctx.today, ctx.timezone_name)
        items.append(
            AdminAttentionItem(
                key="pending_submissions",
                title=(
                    f"{pending_count} training "
                    f"{_plural(pending_count, 'submission')} awaiting approval"
                ),
                detail=" · ".join(
                    part
                    for part in (
                        _waiting_phrase(age),
                        f"{_fmt_hours(hours)} hours total",
                    )
                    if part
                ),
                action_label="Review queue",
                href="/training/admin?page=records&tab=submissions",
                severity="critical",
                count=pending_count,
                oldest_age_days=age,
            )
        )

    horizon = ctx.today + timedelta(days=EXPIRY_HORIZON_DAYS)
    expiring_count, soonest = await _count_and_oldest(
        ctx.db,
        TrainingRecord,
        TrainingRecord.organization_id == ctx.organization_id,
        TrainingRecord.training_type == TrainingType.CERTIFICATION,
        TrainingRecord.status == TrainingStatus.COMPLETED,
        TrainingRecord.expiration_date.isnot(None),
        TrainingRecord.expiration_date >= ctx.today,
        TrainingRecord.expiration_date <= horizon,
        not_renewed(),
        held_by_current_member(ctx.organization_id),
        date_column=TrainingRecord.expiration_date,
    )
    if expiring_count:
        days_out = (soonest - ctx.today).days if soonest else None
        items.append(
            AdminAttentionItem(
                key="expiring_certifications",
                title=(
                    f"{expiring_count} "
                    f"{_plural(expiring_count, 'certification')} "
                    f"{_plural(expiring_count, 'expires', 'expire')} within "
                    f"{EXPIRY_HORIZON_DAYS} days"
                ),
                detail=(
                    f"soonest in {days_out} {_plural(days_out, 'day')}"
                    if days_out is not None
                    else ""
                ),
                action_label="Notify members",
                href="/training/admin?page=dashboard&tab=expiring-certs",
                count=expiring_count,
                oldest_age_days=None,
            )
        )

    expired_count, oldest_expired = await _count_and_oldest(
        ctx.db,
        TrainingRecord,
        TrainingRecord.organization_id == ctx.organization_id,
        TrainingRecord.training_type == TrainingType.CERTIFICATION,
        TrainingRecord.status == TrainingStatus.COMPLETED,
        TrainingRecord.expiration_date.isnot(None),
        TrainingRecord.expiration_date < ctx.today,
        not_renewed(),
        held_by_current_member(ctx.organization_id),
        date_column=TrainingRecord.expiration_date,
    )
    if expired_count:
        age = _age_days(oldest_expired, ctx.today, ctx.timezone_name)
        items.append(
            AdminAttentionItem(
                key="expired_certifications",
                title=(
                    f"{expired_count} "
                    f"{_plural(expired_count, 'certification')} already expired"
                ),
                detail=(
                    f"oldest lapsed {age} {_plural(age, 'day')} ago"
                    if age is not None
                    else ""
                ),
                action_label="Open certifications",
                href="/training/admin?page=dashboard&tab=expiring-certs",
                severity="critical",
                count=expired_count,
                oldest_age_days=age,
            )
        )

    # get_summary isolates a failing queue only as a whole, so a failure in
    # this row would also drop the submissions and certification rows above
    # it. It is contained here instead; the rows that did resolve still show.
    try:
        items.extend(await _course_link_attention(ctx))
    except Exception as exc:
        logger.warning(
            "admin-hub training: course link row failed for org {}: {}",
            ctx.organization_id,
            exc,
        )
    items.extend(await _double_credit_attention(ctx))
    items.extend(await _skill_test_attention(ctx))
    items.extend(await _shift_report_attention(ctx))
    return items


async def _double_credit_attention(ctx: MetricContext) -> list[AdminAttentionItem]:
    """Finalize credit that may repeat a self-report or hand-entered record.

    Owner decision 2026-11-23: finalize flags the pair rather than merging it,
    and an officer keeps both or voids one. Until then the member's hours count
    twice, so the row is a warning.
    """
    count, oldest = await count_open_flags(ctx.db, ctx.organization_id)
    if not count:
        return []
    age = _age_days(oldest, ctx.today, ctx.timezone_name)
    return [
        AdminAttentionItem(
            key="possible_double_credit",
            title=f"{count} possible double {_plural(count, 'credit')} to review",
            detail=" · ".join(
                part
                for part in (
                    _waiting_phrase(age),
                    "keep both records or void one",
                )
                if part
            ),
            action_label="Review",
            href="/training/admin?page=records&tab=double-credit",
            severity="warning",
            count=count,
            oldest_age_days=age,
        )
    ]


async def _course_link_attention(ctx: MetricContext) -> list[AdminAttentionItem]:
    """Unlinked record names the library has a suggested course for.

    Read live, so a provider sync or a CSV import that brings in a new name
    shows here the next time the hub loads. Only names with a suggestion are
    counted (owner decision 2026-11-17): "Link all suggested" clears every one
    of them, while a name the library cannot match — an old one-off class from
    an import — would hold the row open for good with nothing to click.
    """
    names = [
        entry
        for entry in await TrainingCourseLinkService(ctx.db).unlinked_names(
            ctx.organization_id
        )
        if entry.suggested_course is not None
    ]
    if not names:
        return []
    records = sum(entry.records for entry in names)
    return [
        AdminAttentionItem(
            key="unlinked_course_names",
            title=(
                f"{len(names)} training {_plural(len(names), 'name')} "
                "can be linked to a course"
            ),
            detail=f"across {_fmt_int(records)} {_plural(records, 'record')}",
            action_label="Review links",
            href="/training/admin?page=curriculum&tab=course-links",
            count=len(names),
        )
    ]


async def _skill_test_attention(ctx: MetricContext) -> list[AdminAttentionItem]:
    """Official skills tests a member scored that no officer has signed off.

    Until it is validated a pass credits nothing — not the pipeline step, not
    the attempt count — so the candidate is waiting on this queue. Left out for
    a department on shift-report sign-offs: the records tab it opens is hidden.
    """
    if await get_practical_skills_method(ctx.db, ctx.organization_id) != (
        "skills_testing"
    ):
        return []
    count, oldest = await _count_and_oldest(
        ctx.db,
        SkillTest,
        *pending_validation_criteria(ctx.organization_id),
        date_column=func.coalesce(SkillTest.completed_at, SkillTest.created_at),
    )
    if not count:
        return []
    age = _age_days(oldest, ctx.today, ctx.timezone_name)
    return [
        AdminAttentionItem(
            key="skill_tests_awaiting_validation",
            title=f"{count} skills {_plural(count, 'test')} awaiting validation",
            detail=" · ".join(
                part
                for part in (
                    _waiting_phrase(age),
                    "a result counts once an officer validates it",
                )
                if part
            ),
            action_label="Validate results",
            # Opens on the records tab's own "Needs Validation" filter, which
            # reads the same criteria this count does.
            href=(
                "/training/admin?page=evaluations&tab=tests"
                "&status=pending_validation"
            ),
            severity="warning",
            count=count,
            oldest_age_days=age,
        )
    ]


async def _shift_report_attention(ctx: MetricContext) -> list[AdminAttentionItem]:
    """Shift reports waiting on an officer's review, and ones flagged for it.

    Reviewed on the Scheduling page, so the rows link there. Left out when the
    page would not show them: the Scheduling module off, or shift reports
    switched off, which hides that tab.
    """
    if "scheduling" not in ctx.enabled_modules:
        return []
    reports_enabled = (
        await ctx.db.execute(
            select(TrainingModuleConfig.shift_reports_enabled).where(
                TrainingModuleConfig.organization_id == ctx.organization_id
            )
        )
    ).scalar_one_or_none()
    # No config row is the built-in default, which is on.
    if reports_enabled is False:
        return []

    items: list[AdminAttentionItem] = []
    for review_status, key, noun, view, severity in (
        (
            "pending_review",
            "shift_reports_awaiting_review",
            "awaiting review",
            "pending-review",
            "warning",
        ),
        (
            "flagged",
            "shift_reports_flagged",
            "flagged for follow-up",
            "flagged",
            "warning",
        ),
    ):
        count, oldest = await _count_and_oldest(
            ctx.db,
            ShiftCompletionReport,
            ShiftCompletionReport.organization_id == ctx.organization_id,
            ShiftCompletionReport.review_status == review_status,
            date_column=ShiftCompletionReport.created_at,
        )
        if not count:
            continue
        age = _age_days(oldest, ctx.today, ctx.timezone_name)
        items.append(
            AdminAttentionItem(
                key=key,
                title=f"{count} shift {_plural(count, 'report')} {noun}",
                detail=_waiting_phrase(age),
                action_label="Review reports",
                href=f"/scheduling?tab=shift-reports&view={view}",
                severity=severity,
                count=count,
                oldest_age_days=age,
            )
        )
    return items


# ── Inventory ───────────────────────────────────────────────────────────────


def _in_service_criteria():
    # ``active`` as well: a lost or stolen item is not in service either.
    return (
        InventoryItem.active.is_(True),
        InventoryItem.status != ItemStatus.RETIRED,
    )


async def _below_par_on_hand(ctx: MetricContext) -> list[int]:
    """The ready on-hand count of each gear item at or under its reorder point.

    The inventory list's "Low stock" filter and the reorder alert read this
    same scan (``InventoryService.get_low_stock_items_for_alerts``), so the
    hub's count is the list its "Review items" link opens (CLAUDE.md pitfall
    #29). That link is the per-item list, not Reorder Requests, whose
    suggestions go by category threshold and need not name an item counted
    here. It used to compare ``quantity`` alone, which adding a stock lot
    never changes: an item stocked through lots that had all expired read
    as fine here and as empty on the list. Medical supplies are left out,
    as the inventory list leaves them out; they have their own screens.
    """
    rows = await InventoryService(ctx.db).get_low_stock_items_for_alerts(
        ctx.organization_id, exclude_item_types=MEDICAL_ITEM_TYPES
    )
    return [on_hand for _item, on_hand, _from_lots in rows]


async def _inventory_items_tracked(ctx: MetricContext) -> tuple[str, str]:
    count = await _scalar(
        ctx.db,
        select(func.count(InventoryItem.id)).where(
            InventoryItem.organization_id == ctx.organization_id,
            *_in_service_criteria(),
        ),
    )
    return _fmt_int(count), "in service"


async def _inventory_issued(ctx: MetricContext) -> tuple[str, str]:
    # The Members page's own per-member totals, summed, rather than a count of
    # this screen's choosing. Counting open pool issuances alone left every
    # permanently assigned radio and every temporary loan out of the figure, so
    # a department with gear in every member's hands read "0, held by 0
    # members" here while the Members page one click away listed them all.
    holdings = await InventoryService(ctx.db).get_members_inventory_summary(
        ctx.organization_id
    )
    count = sum(member["total_items"] for member in holdings)
    members = sum(1 for member in holdings if member["total_items"] > 0)
    return _fmt_int(count), f"held by {members} {_plural(members, 'member')}"


async def _inventory_out_for_repair(ctx: MetricContext) -> tuple[str, str]:
    count = await _scalar(
        ctx.db,
        select(func.count(InventoryItem.id)).where(
            InventoryItem.organization_id == ctx.organization_id,
            InventoryItem.status == ItemStatus.IN_MAINTENANCE,
        ),
    )
    return _fmt_int(count), "in maintenance"


async def _inventory_below_par(ctx: MetricContext) -> tuple[str, str]:
    count = len(await _below_par_on_hand(ctx))
    return _fmt_int(count), "items at or under par"


async def _inventory_open_requests(ctx: MetricContext) -> tuple[str, str]:
    count = await _scalar(
        ctx.db,
        select(func.count(EquipmentRequest.id)).where(
            EquipmentRequest.organization_id == ctx.organization_id,
            EquipmentRequest.status == RequestStatus.PENDING,
        ),
    )
    return _fmt_int(count), "awaiting a decision"


async def _inventory_assigned(ctx: MetricContext) -> tuple[str, str]:
    count = await _scalar(
        ctx.db,
        select(func.count(InventoryItem.id)).where(
            InventoryItem.organization_id == ctx.organization_id,
            InventoryItem.status == ItemStatus.ASSIGNED,
        ),
    )
    return _fmt_int(count), "permanently assigned"


async def _inventory_attention(ctx: MetricContext) -> list[AdminAttentionItem]:
    items: list[AdminAttentionItem] = []

    # An item past its NFPA retirement date that is still issued is the
    # exception; one already retired is simply history.
    past_life_count, oldest_retirement = await _count_and_oldest(
        ctx.db,
        NFPAItemCompliance,
        NFPAItemCompliance.organization_id == ctx.organization_id,
        NFPAItemCompliance.expected_retirement_date.isnot(None),
        NFPAItemCompliance.expected_retirement_date < ctx.today,
        NFPAItemCompliance.item_id.in_(
            select(InventoryItem.id).where(
                InventoryItem.organization_id == ctx.organization_id,
                *_in_service_criteria(),
            )
        ),
        date_column=NFPAItemCompliance.expected_retirement_date,
    )
    if past_life_count:
        age = _age_days(oldest_retirement, ctx.today, ctx.timezone_name)
        items.append(
            AdminAttentionItem(
                key="past_service_life",
                title=(
                    f"{past_life_count} PPE {_plural(past_life_count, 'item')} "
                    "past service life"
                ),
                detail=" · ".join(
                    part
                    for part in (
                        "NFPA 1851",
                        (
                            f"oldest {age} {_plural(age, 'day')} over"
                            if age is not None
                            else ""
                        ),
                        "still in service",
                    )
                    if part
                ),
                action_label="Start replacement",
                href="/inventory/admin/maintenance",
                severity="critical",
                count=past_life_count,
                oldest_age_days=age,
            )
        )

    below_par_on_hand = await _below_par_on_hand(ctx)
    below_par = len(below_par_on_hand)
    if below_par:
        out_of_stock = sum(1 for on_hand in below_par_on_hand if on_hand <= 0)
        items.append(
            AdminAttentionItem(
                key="below_par",
                title=f"{below_par} {_plural(below_par, 'item')} below par level",
                detail=(
                    f"{out_of_stock} out of stock entirely"
                    if out_of_stock
                    else "reorder before the next issue"
                ),
                action_label="Review items",
                href="/inventory/admin/items?low_stock=true",
                severity="critical" if out_of_stock else "warning",
                count=below_par,
                oldest_age_days=None,
            )
        )

    horizon = ctx.today + timedelta(days=EXPIRY_HORIZON_DAYS)
    hydro_count, soonest = await _count_and_oldest(
        ctx.db,
        NFPAItemCompliance,
        NFPAItemCompliance.organization_id == ctx.organization_id,
        NFPAItemCompliance.hydrostatic_test_due.isnot(None),
        NFPAItemCompliance.hydrostatic_test_due <= horizon,
        NFPAItemCompliance.item_id.in_(
            select(InventoryItem.id).where(
                InventoryItem.organization_id == ctx.organization_id,
                *_in_service_criteria(),
            )
        ),
        date_column=NFPAItemCompliance.hydrostatic_test_due,
    )
    if hydro_count:
        overdue = soonest is not None and soonest < ctx.today
        days_out = (soonest - ctx.today).days if soonest else None
        items.append(
            AdminAttentionItem(
                key="hydro_test_due",
                title=(
                    f"SCBA hydro test due — {hydro_count} "
                    f"{_plural(hydro_count, 'cylinder')}"
                ),
                detail=(
                    "already overdue"
                    if overdue
                    else (
                        f"soonest in {days_out} {_plural(days_out, 'day')} · "
                        "vendor scheduling takes weeks"
                        if days_out is not None
                        else ""
                    )
                ),
                action_label="Book vendor",
                href="/inventory/admin/maintenance",
                severity="critical" if overdue else "warning",
                count=hydro_count,
                oldest_age_days=(
                    _age_days(soonest, ctx.today, ctx.timezone_name)
                    if overdue
                    else None
                ),
            )
        )

    request_count, oldest_request = await _count_and_oldest(
        ctx.db,
        EquipmentRequest,
        EquipmentRequest.organization_id == ctx.organization_id,
        EquipmentRequest.status == RequestStatus.PENDING,
        date_column=EquipmentRequest.created_at,
    )
    if request_count:
        age = _age_days(oldest_request, ctx.today, ctx.timezone_name)
        items.append(
            AdminAttentionItem(
                key="pending_equipment_requests",
                title=(
                    f"{request_count} equipment "
                    f"{_plural(request_count, 'request')} awaiting a decision"
                ),
                detail=_waiting_phrase(age),
                action_label="Open requests",
                href="/inventory/admin/requests",
                count=request_count,
                oldest_age_days=age,
            )
        )

    return items


# ── Events ──────────────────────────────────────────────────────────────────


async def _events_upcoming(ctx: MetricContext) -> tuple[str, str]:
    now = datetime.now(timezone.utc)
    count = await _scalar(
        ctx.db,
        select(func.count(Event.id)).where(
            Event.organization_id == ctx.organization_id,
            Event.start_datetime >= now,
            Event.start_datetime < now + timedelta(days=30),
            published_event_clause(),
        ),
    )
    return _fmt_int(count), "in the next 30 days"


async def _events_rsvps_this_week(ctx: MetricContext) -> tuple[str, str]:
    since = ctx.local_midnight - timedelta(days=7)
    total = await _scalar(
        ctx.db,
        select(func.count(EventRSVP.id)).where(
            EventRSVP.organization_id == ctx.organization_id,
            EventRSVP.responded_at >= since,
        ),
    )
    going = await _scalar(
        ctx.db,
        select(func.count(EventRSVP.id)).where(
            EventRSVP.organization_id == ctx.organization_id,
            EventRSVP.responded_at >= since,
            EventRSVP.status == RSVPStatus.GOING,
        ),
    )
    return _fmt_int(total), f"{going} going"


async def _events_check_ins(ctx: MetricContext) -> tuple[str, str]:
    since = ctx.local_midnight - timedelta(days=30)
    count = await _scalar(
        ctx.db,
        select(func.count(EventRSVP.id)).where(
            EventRSVP.organization_id == ctx.organization_id,
            EventRSVP.checked_in.is_(True),
            EventRSVP.checked_in_at >= since,
        ),
    )
    return _fmt_int(count), "logged in the last 30 days"


async def _events_attendance_rate(ctx: MetricContext) -> tuple[str, str]:
    since = ctx.local_midnight - timedelta(days=90)
    now = datetime.now(timezone.utc)
    # Event is filtered on organization_id independently of the RSVP filter
    # above it, rather than relying on the invariant that a joined RSVP's org
    # always matches its parent Event's org (defense in depth, LOC2-32-1).
    going = await _scalar(
        ctx.db,
        select(func.count(EventRSVP.id))
        .join(Event, EventRSVP.event_id == Event.id)
        .where(
            EventRSVP.organization_id == ctx.organization_id,
            EventRSVP.status == RSVPStatus.GOING,
            Event.organization_id == ctx.organization_id,
            Event.start_datetime >= since,
            Event.end_datetime < now,
            published_event_clause(),
        ),
    )
    if going == 0:
        return UNKNOWN_VALUE, "no completed events with RSVPs"
    attended = await _scalar(
        ctx.db,
        select(func.count(EventRSVP.id))
        .join(Event, EventRSVP.event_id == Event.id)
        .where(
            EventRSVP.organization_id == ctx.organization_id,
            EventRSVP.status == RSVPStatus.GOING,
            EventRSVP.checked_in.is_(True),
            Event.organization_id == ctx.organization_id,
            Event.start_datetime >= since,
            Event.end_datetime < now,
            published_event_clause(),
        ),
    )
    return f"{round(attended * 100 / going)}%", f"{attended} of {going}, last 90 days"


async def _events_training_events(ctx: MetricContext) -> tuple[str, str]:
    now = datetime.now(timezone.utc)
    count = await _scalar(
        ctx.db,
        select(func.count(Event.id)).where(
            Event.organization_id == ctx.organization_id,
            Event.event_type == EventType.TRAINING,
            Event.start_datetime >= now,
            published_event_clause(),
        ),
    )
    return _fmt_int(count), "drills scheduled ahead"


async def _events_open_requests(ctx: MetricContext) -> tuple[str, str]:
    count = await _scalar(
        ctx.db,
        select(func.count(EventRequest.id)).where(
            EventRequest.organization_id == ctx.organization_id,
            EventRequest.status.in_(
                [EventRequestStatus.SUBMITTED, EventRequestStatus.IN_PROGRESS]
            ),
        ),
    )
    return _fmt_int(count), "public requests in flight"


async def _events_attention(ctx: MetricContext) -> list[AdminAttentionItem]:
    items: list[AdminAttentionItem] = []
    now = datetime.now(timezone.utc)

    request_count, oldest_request = await _count_and_oldest(
        ctx.db,
        EventRequest,
        EventRequest.organization_id == ctx.organization_id,
        EventRequest.status == EventRequestStatus.SUBMITTED,
        date_column=EventRequest.created_at,
    )
    if request_count:
        age = _age_days(oldest_request, ctx.today, ctx.timezone_name)
        items.append(
            AdminAttentionItem(
                key="pending_event_requests",
                title=(
                    f"{request_count} public event "
                    f"{_plural(request_count, 'request')} awaiting a reply"
                ),
                detail=_waiting_phrase(age),
                action_label="Open requests",
                href="/events/admin?tab=requests",
                severity="critical",
                count=request_count,
                oldest_age_days=age,
            )
        )

    # An event that wants RSVPs and has none is the one staffing signal the
    # data can carry: events record a cap, never a crew requirement, so
    # "3 members short" is not something this schema can honestly compute.
    going_per_event = (
        select(EventRSVP.event_id)
        .where(
            EventRSVP.organization_id == ctx.organization_id,
            EventRSVP.status == RSVPStatus.GOING,
        )
        .distinct()
    )
    unanswered_count, soonest = await _count_and_oldest(
        ctx.db,
        Event,
        Event.organization_id == ctx.organization_id,
        Event.requires_rsvp.is_(True),
        published_event_clause(),
        Event.start_datetime >= now,
        Event.start_datetime < now + timedelta(days=EVENT_HORIZON_DAYS),
        Event.id.notin_(going_per_event),
        date_column=Event.start_datetime,
    )
    if unanswered_count:
        # The department's day, not UTC's: an event this evening is already
        # tomorrow in UTC, and would read "starts in 1 day".
        soonest_utc = _as_utc(soonest)
        days_out = (
            (local_date(soonest_utc, ZoneInfo(ctx.timezone_name)) - ctx.today).days
            if soonest_utc
            else None
        )
        items.append(
            AdminAttentionItem(
                key="events_without_rsvps",
                title=(
                    f"{unanswered_count} upcoming "
                    f"{_plural(unanswered_count, 'event')} with nobody signed up"
                ),
                detail=(
                    "soonest starts today"
                    if days_out == 0
                    else (
                        f"soonest starts in {days_out} " f"{_plural(days_out, 'day')}"
                        if days_out is not None
                        else "RSVPs are open"
                    )
                ),
                action_label="Send call-out",
                href="/events",
                severity="critical",
                count=unanswered_count,
                oldest_age_days=None,
            )
        )

    # Attendance that was never recorded stops counting toward tier
    # requirements, and the longer it sits the less anyone remembers.
    attended_events = (
        select(EventRSVP.event_id)
        .where(
            EventRSVP.organization_id == ctx.organization_id,
            EventRSVP.checked_in.is_(True),
        )
        .distinct()
    )
    unrecorded_count, oldest_unrecorded = await _count_and_oldest(
        ctx.db,
        Event,
        Event.organization_id == ctx.organization_id,
        published_event_clause(),
        Event.end_datetime < now,
        Event.end_datetime >= now - timedelta(days=30),
        Event.id.in_(going_per_event),
        Event.id.notin_(attended_events),
        date_column=Event.end_datetime,
    )
    if unrecorded_count:
        age = _age_days(oldest_unrecorded, ctx.today, ctx.timezone_name)
        items.append(
            AdminAttentionItem(
                key="unrecorded_attendance",
                title=(
                    f"{unrecorded_count} finished "
                    f"{_plural(unrecorded_count, 'event')} with no attendance "
                    "recorded"
                ),
                detail=" · ".join(
                    part
                    for part in (
                        _waiting_phrase(age),
                        "does not count toward tier requirements",
                    )
                    if part
                ),
                action_label="Record attendance",
                href="/events/admin?tab=past_events",
                count=unrecorded_count,
                oldest_age_days=age,
            )
        )

    # A member saying "I was there" gets no credit until somebody decides it.
    # Counted department-wide, the scope an events.manage holder reviews at,
    # and joined to the event exactly as that list is, so the number is the
    # length of the list it opens.
    petition_row = (
        await ctx.db.execute(
            select(
                func.count(EventAttendancePetition.id),
                func.min(EventAttendancePetition.created_at),
            )
            .join(
                Event,
                and_(
                    Event.id == EventAttendancePetition.event_id,
                    Event.organization_id == ctx.organization_id,
                ),
            )
            .where(*pending_petition_criteria(ctx.organization_id, str(ctx.user.id)))
        )
    ).one()
    petition_count = int(petition_row[0] or 0)
    if petition_count:
        age = _age_days(petition_row[1], ctx.today, ctx.timezone_name)
        items.append(
            AdminAttentionItem(
                key="pending_attendance_requests",
                title=(
                    f"{petition_count} attendance "
                    f"{_plural(petition_count, 'request')} awaiting a decision"
                ),
                detail=" · ".join(
                    part
                    for part in (
                        _waiting_phrase(age),
                        "members asking to be marked present",
                    )
                    if part
                ),
                action_label="Decide requests",
                href="/events/attendance-requests?scope=all",
                severity="warning",
                count=petition_count,
                oldest_age_days=age,
            )
        )

    return items


# ── Scheduling ──────────────────────────────────────────────────────────────

#: How far ahead the staffing metrics look.
SCHEDULING_STAFFING_HORIZON_DAYS = 7

#: A shift starting inside this window is close enough that being short-staffed
#: is a problem to solve today rather than one to watch.
SCHEDULING_URGENT_HOURS = 48


def _as_utc(value: Optional[datetime]) -> Optional[datetime]:
    """Attach UTC to a timestamp MySQL handed back without one.

    The columns declare ``DateTime(timezone=True)``, but MySQL has no
    ``timestamptz`` and the driver returns a naive ``datetime``. Subtracting that
    from an aware ``now`` raises, which on this page is a 500 for any department
    that happens to have a row in the window.
    """
    if value is None or value.tzinfo is not None:
        return value
    return value.replace(tzinfo=timezone.utc)


async def _scheduling_settings(ctx: MetricContext) -> dict:
    """The department's settings, or an empty mapping when it cannot be read."""
    org = await ctx.db.get(Organization, ctx.organization_id)
    return (org.settings if org else None) or {}


async def _short_staffed_shifts(
    ctx: MetricContext,
    start: datetime,
    end: datetime,
    max_candidates: int = 500,
) -> list[Shift]:
    """Shifts starting in the window that still have an open position.

    Delegates to ``SchedulingService.filter_shifts_with_open_positions``, which
    is what the open-shifts list and the staffing report already read, rather
    than comparing a headcount against a seat count here.

    That distinction is the whole point. Counting bodies says a two-seat
    Officer/Driver shift carrying two firefighters is covered; the shared
    implementation matches each *required* slot against a held position and
    consumes it, so it reports the empty Officer seat that a headcount hides. It
    also drops slots marked ``required: false``, which a seat count includes, and
    normalizes the legacy list-of-strings form of the column.

    The window is a week at most, so the rows are loaded and matched in
    Python — but "a week at most" is the intended case, not a guarantee, so
    ``max_candidates`` bounds pathological data the same way
    ``SchedulingService.get_open_shifts`` bounds its own window query. The cap
    is applied earliest-start-first, so it never hides an open position among
    the shifts it does return — but if the window holds more than
    ``max_candidates`` shifts, the later-starting ones are never fetched at
    all, and an understaffed shift among them would go unreported with no
    trace. That case is pathological for a single department's 48-hour or
    7-day window, so we log it rather than silently trusting the truncated
    result is the complete population.
    """
    result = await ctx.db.execute(
        select(Shift)
        .where(
            Shift.organization_id == ctx.organization_id,
            Shift.status != ShiftStatus.CANCELLED,
            Shift.is_finalized.is_(False),
            Shift.start_time >= start,
            Shift.start_time < end,
        )
        .order_by(Shift.start_time.asc())
        .limit(max_candidates)
    )
    shifts = list(result.scalars().all())
    if len(shifts) == max_candidates:
        logger.warning(
            "admin_hub: short-staffed-shift scan for org {org} hit the "
            "{cap}-candidate cap for window {start}..{end}; shifts starting "
            "after {last} were not examined and may be under-reported",
            org=ctx.organization_id,
            cap=max_candidates,
            start=start,
            end=end,
            last=shifts[-1].start_time,
        )
    if not shifts:
        return []
    return await SchedulingService(ctx.db).filter_shifts_with_open_positions(
        ctx.organization_id, shifts
    )


async def _scheduling_closeout_backlog(ctx: MetricContext) -> tuple[int, Optional[int]]:
    """Shifts that have ended and were never closed out, and the oldest one's age.

    Counted in two halves because the two kinds of shift end at different
    instants, and the age has to be measured from the same instant that made the
    shift eligible. An open-ended shift becomes eligible at ``start + cushion``,
    so dating it from ``start`` would announce a shift as three days overdue the
    moment it appeared, in a department running a seventy-two hour cushion.
    """
    now = datetime.now(timezone.utc)
    settings = await _scheduling_settings(ctx)
    cushion = timedelta(hours=open_ended_cushion_hours(settings))
    # The same two halves the close-out queue lists, from
    # `scheduling_service`, so the number on this card and the length of the
    # queue it links to cannot come apart. They already had: the metric was
    # unbounded while the page re-derived the population from a date range of
    # its own choosing.
    ended, open_ended = closeout_backlog_halves(ctx.organization_id, settings, now)

    ended_count, oldest_ended = await _count_and_oldest(
        ctx.db, Shift, *ended, date_column=Shift.end_time
    )
    open_count, oldest_open = await _count_and_oldest(
        ctx.db, Shift, *open_ended, date_column=Shift.start_time
    )

    ages = [
        age
        for age in (
            _age_days(oldest_ended, ctx.today, ctx.timezone_name),
            _age_days(
                oldest_open + cushion if oldest_open else None,
                ctx.today,
                ctx.timezone_name,
            ),
        )
        if age is not None
    ]
    return ended_count + open_count, max(ages) if ages else None


async def _scheduling_needs_closeout(ctx: MetricContext) -> tuple[str, str]:
    count, age = await _scheduling_closeout_backlog(ctx)
    if not count:
        # "Every shift closed out" is an assurance only when a shift exists;
        # on a department that has scheduled nothing it reads as work done.
        any_shift = await _scalar(
            ctx.db,
            select(func.count(Shift.id)).where(
                Shift.organization_id == ctx.organization_id
            ),
        )
        if not any_shift:
            return _fmt_int(0), "no shifts scheduled yet"
        return _fmt_int(0), "every shift closed out"
    return _fmt_int(count), _waiting_phrase(age) or "all ended today"


async def _scheduling_understaffed(ctx: MetricContext) -> tuple[str, str]:
    now = datetime.now(timezone.utc)
    horizon = now + timedelta(days=SCHEDULING_STAFFING_HORIZON_DAYS)
    short = await _short_staffed_shifts(ctx, now, horizon)
    return _fmt_int(len(short)), f"in the next {SCHEDULING_STAFFING_HORIZON_DAYS} days"


async def _scheduling_hours_this_month(ctx: MetricContext) -> tuple[str, str]:
    month_start = ctx.today.replace(day=1)
    # Bounded at both ends, as the canonical scheduling summary is. With only a
    # lower bound, attendance recorded against a shift dated next month counts
    # towards "hours this month" — a figure that goes up when somebody plans
    # ahead.
    next_month = (
        month_start.replace(year=month_start.year + 1, month=1)
        if month_start.month == 12
        else month_start.replace(month=month_start.month + 1)
    )
    minutes = (
        await ctx.db.execute(
            select(func.sum(ShiftAttendance.duration_minutes))
            .select_from(ShiftAttendance)
            .join(Shift, Shift.id == ShiftAttendance.shift_id)
            .where(
                Shift.organization_id == ctx.organization_id,
                Shift.shift_date >= month_start,
                Shift.shift_date < next_month,
                duty_shifts_only(),
            )
        )
    ).scalar()
    prep_rows = await approved_pre_work_minutes(
        ctx.db,
        Shift.organization_id == ctx.organization_id,
        Shift.shift_date >= month_start,
        Shift.shift_date < next_month,
    )
    total_minutes = float(minutes or 0) + float(
        prep_rows[0].minutes if prep_rows else 0
    )
    hours = total_minutes / 60.0
    return _fmt_hours(hours), f"since {month_start.strftime('%B')} 1"


async def _scheduling_shifts_ahead(ctx: MetricContext) -> tuple[str, str]:
    horizon = ctx.today + timedelta(days=SCHEDULING_STAFFING_HORIZON_DAYS)
    total = await _scalar(
        ctx.db,
        select(func.count(Shift.id)).where(
            Shift.organization_id == ctx.organization_id,
            Shift.status != ShiftStatus.CANCELLED,
            Shift.shift_date >= ctx.today,
            Shift.shift_date < horizon,
        ),
    )
    with_officer = await _scalar(
        ctx.db,
        select(func.count(Shift.id)).where(
            Shift.organization_id == ctx.organization_id,
            Shift.status != ShiftStatus.CANCELLED,
            Shift.shift_date >= ctx.today,
            Shift.shift_date < horizon,
            Shift.shift_officer_id.isnot(None),
        ),
    )
    return _fmt_int(total), f"{_fmt_int(with_officer)} with an officer named"


async def _scheduling_pending_requests(ctx: MetricContext) -> tuple[str, str]:
    swaps, oldest_swap = await _count_and_oldest(
        ctx.db,
        ShiftSwapRequest,
        ShiftSwapRequest.organization_id == ctx.organization_id,
        ShiftSwapRequest.status == SwapRequestStatus.PENDING,
        ~ShiftSwapRequest.awaiting_target,
        date_column=ShiftSwapRequest.created_at,
    )
    time_off, oldest_time_off = await _count_and_oldest(
        ctx.db,
        ShiftTimeOff,
        ShiftTimeOff.organization_id == ctx.organization_id,
        ShiftTimeOff.status == TimeOffStatus.PENDING,
        date_column=ShiftTimeOff.created_at,
    )
    ages = [
        age
        for age in (
            _age_days(oldest_swap, ctx.today, ctx.timezone_name),
            _age_days(oldest_time_off, ctx.today, ctx.timezone_name),
        )
        if age is not None
    ]
    total = swaps + time_off
    if not total:
        return _fmt_int(0), "nothing waiting on a decision"
    return _fmt_int(total), _waiting_phrase(max(ages)) or "all opened today"


async def _scheduling_attention(ctx: MetricContext) -> list[AdminAttentionItem]:
    items: list[AdminAttentionItem] = []
    now = datetime.now(timezone.utc)

    urgent = now + timedelta(hours=SCHEDULING_URGENT_HOURS)
    short = await _short_staffed_shifts(ctx, now, urgent)
    short_count = len(short)
    if short_count:
        soonest_utc = _as_utc(min(shift.start_time for shift in short))
        hours_out = (
            max(0, int((soonest_utc - now).total_seconds() // 3600))
            if soonest_utc is not None
            else None
        )
        items.append(
            AdminAttentionItem(
                key="scheduling_understaffed",
                title=(
                    f"{short_count} {_plural(short_count, 'shift')} short of "
                    f"minimum staffing"
                ),
                detail=(
                    f"soonest starts in {hours_out} {_plural(hours_out, 'hour')}"
                    if hours_out is not None
                    else ""
                ),
                action_label="Open the shift board",
                href="/scheduling",
                severity="critical",
                count=short_count,
                oldest_age_days=None,
            )
        )

    swap_count, oldest_swap = await _count_and_oldest(
        ctx.db,
        ShiftSwapRequest,
        ShiftSwapRequest.organization_id == ctx.organization_id,
        ShiftSwapRequest.status == SwapRequestStatus.PENDING,
        ~ShiftSwapRequest.awaiting_target,
        date_column=ShiftSwapRequest.created_at,
    )
    if swap_count:
        age = _age_days(oldest_swap, ctx.today, ctx.timezone_name)
        items.append(
            AdminAttentionItem(
                key="scheduling_pending_swaps",
                title=(
                    f"{swap_count} shift swap {_plural(swap_count, 'request')} "
                    f"awaiting review"
                ),
                detail=_waiting_phrase(age),
                action_label="Review requests",
                href="/scheduling?tab=requests&requestView=swaps",
                severity="warning",
                count=swap_count,
                oldest_age_days=age,
            )
        )

    time_off_count, oldest_time_off = await _count_and_oldest(
        ctx.db,
        ShiftTimeOff,
        ShiftTimeOff.organization_id == ctx.organization_id,
        ShiftTimeOff.status == TimeOffStatus.PENDING,
        date_column=ShiftTimeOff.created_at,
    )
    if time_off_count:
        age = _age_days(oldest_time_off, ctx.today, ctx.timezone_name)
        items.append(
            AdminAttentionItem(
                key="scheduling_pending_time_off",
                title=(
                    f"{time_off_count} time-off "
                    f"{_plural(time_off_count, 'request')} awaiting review"
                ),
                detail=_waiting_phrase(age),
                action_label="Review requests",
                # Names the view, not just the tab: RequestsTab opens on
                # swaps, so a time-off warning landed an officer on "No swap
                # requests" and left them to find the other view themselves.
                # `requestView` rather than `view`, which SchedulingPage owns
                # for the calendar mode and rewrites out from under this one.
                href="/scheduling?tab=requests&requestView=timeoff",
                severity="warning",
                count=time_off_count,
                oldest_age_days=age,
            )
        )

    return items


# ── Department store ────────────────────────────────────────────────────────
#
# The store sells the uniforms the inventory module tracks, and its admin page
# now lives inside Inventory Administration — so it renders the same frame as
# every other admin page, and the frame needs a module spec to fill.
#
# The money and the fulfillment are counted separately on purpose: an order can
# be paid and undelivered, or delivered and unpaid, and the store's model
# tracks `payment_status` apart from `status` for exactly that reason.

#: Orders still needing somebody to do something. Fulfilled and cancelled ones
#: are history; everything between is work.
_OPEN_ORDER_STATUSES = (
    StoreOrderStatus.SUBMITTED,
    StoreOrderStatus.AWAITING_PAYMENT,
    StoreOrderStatus.PAID,
    StoreOrderStatus.ORDERED,
    StoreOrderStatus.READY_FOR_PICKUP,
)

#: Reported payments the automatic matcher could not settle. `MATCHED` is here
#: too: it found an order and stopped short of applying the money, so a person
#: still has to agree before the balance moves.
_UNSETTLED_PAYMENT_EVENTS = (
    StorePaymentEventStatus.UNMATCHED,
    StorePaymentEventStatus.AMBIGUOUS,
    StorePaymentEventStatus.MATCHED,
)


def _store_pending_verification_criteria(organization_id: str):
    """Orders whose reported payment nobody has checked yet.

    Cancelled orders are excluded, and that exclusion is load-bearing rather
    than tidy: `cancel_order` leaves `payment_status` untouched, so an order
    cancelled while awaiting verification keeps the flag for ever — and
    recording a payment against a cancelled order is refused, so the work this
    would advertise cannot be done. Without it this is a queue row that never
    clears and never can.
    """
    return (
        StoreOrder.organization_id == organization_id,
        StoreOrder.status != StoreOrderStatus.CANCELLED,
        StoreOrder.payment_status == StorePaymentStatus.PENDING_VERIFICATION,
    )


def _store_open_orders_criteria(organization_id: str):
    return (
        StoreOrder.organization_id == organization_id,
        StoreOrder.status.in_(_OPEN_ORDER_STATUSES),
    )


async def _store_open_orders(ctx: MetricContext) -> tuple[str, str]:
    count = await _scalar(
        ctx.db,
        select(func.count(StoreOrder.id)).where(
            *_store_open_orders_criteria(ctx.organization_id)
        ),
    )
    ready = await _scalar(
        ctx.db,
        select(func.count(StoreOrder.id)).where(
            StoreOrder.organization_id == ctx.organization_id,
            StoreOrder.status == StoreOrderStatus.READY_FOR_PICKUP,
        ),
    )
    return _fmt_int(count), f"{ready} ready for pickup"


async def _store_awaiting_payment(ctx: MetricContext) -> tuple[str, str]:
    count = await _scalar(
        ctx.db,
        select(func.count(StoreOrder.id)).where(
            StoreOrder.organization_id == ctx.organization_id,
            StoreOrder.status != StoreOrderStatus.CANCELLED,
            StoreOrder.payment_status.in_(
                (StorePaymentStatus.UNPAID, StorePaymentStatus.PARTIAL)
            ),
        ),
    )
    return _fmt_int(count), "unpaid or part-paid"


async def _store_outstanding_balance(ctx: MetricContext) -> tuple[str, str]:
    """What members still owe: the total less what has actually landed.

    Cancelled orders are excluded — nobody owes for an order that was called
    off — and the sum is floored at zero per row, so an overpayment sitting on
    one order cannot quietly cancel out a genuine debt on another.
    """
    total = (
        await ctx.db.execute(
            select(
                func.coalesce(
                    func.sum(
                        func.greatest(StoreOrder.total - StoreOrder.amount_paid, 0)
                    ),
                    0,
                )
            ).where(
                StoreOrder.organization_id == ctx.organization_id,
                StoreOrder.status != StoreOrderStatus.CANCELLED,
                StoreOrder.payment_status.notin_(
                    (StorePaymentStatus.PAID, StorePaymentStatus.WAIVED)
                ),
            )
        )
    ).scalar()
    orders = await _scalar(
        ctx.db,
        select(func.count(StoreOrder.id)).where(
            StoreOrder.organization_id == ctx.organization_id,
            StoreOrder.status != StoreOrderStatus.CANCELLED,
            StoreOrder.payment_status.notin_(
                (StorePaymentStatus.PAID, StorePaymentStatus.WAIVED)
            ),
        ),
    )
    return _fmt_money(total), f"across {orders} {_plural(orders, 'order')}"


async def _store_pending_verification(ctx: MetricContext) -> tuple[str, str]:
    count = await _scalar(
        ctx.db,
        select(func.count(StoreOrder.id)).where(
            *_store_pending_verification_criteria(ctx.organization_id)
        ),
    )
    return _fmt_int(count), "member says they paid"


async def _store_ready_for_pickup(ctx: MetricContext) -> tuple[str, str]:
    count = await _scalar(
        ctx.db,
        select(func.count(StoreOrder.id)).where(
            StoreOrder.organization_id == ctx.organization_id,
            StoreOrder.status == StoreOrderStatus.READY_FOR_PICKUP,
        ),
    )
    return _fmt_int(count), "waiting to be collected"


async def _store_active_products(ctx: MetricContext) -> tuple[str, str]:
    count = await _scalar(
        ctx.db,
        select(func.count(StoreProduct.id)).where(
            StoreProduct.organization_id == ctx.organization_id,
            StoreProduct.status == StoreProductStatus.ACTIVE,
        ),
    )
    drafts = await _scalar(
        ctx.db,
        select(func.count(StoreProduct.id)).where(
            StoreProduct.organization_id == ctx.organization_id,
            StoreProduct.status == StoreProductStatus.DRAFT,
        ),
    )
    return _fmt_int(count), f"{drafts} still in draft"


async def _storefront_attention(ctx: MetricContext) -> list[AdminAttentionItem]:
    items: list[AdminAttentionItem] = []

    # A member has said they paid and nobody has agreed yet. Their order does
    # not move until somebody looks, so this is the queue that stalls people.
    verify_count, oldest_reported = await _count_and_oldest(
        ctx.db,
        StoreOrder,
        *_store_pending_verification_criteria(ctx.organization_id),
        date_column=StoreOrder.payment_reported_at,
    )
    if verify_count:
        age = _age_days(oldest_reported, ctx.today, ctx.timezone_name)
        items.append(
            AdminAttentionItem(
                key="store_pending_verification",
                title=(
                    f"{verify_count} {_plural(verify_count, 'payment')} "
                    "awaiting verification"
                ),
                detail=" · ".join(
                    part
                    for part in (
                        _waiting_phrase(age),
                        "the order does not move until it is checked",
                    )
                    if part
                ),
                action_label="Verify payments",
                # Filtered, not just the tab: this queue counts the reported
                # payments nobody has checked, and an unfiltered order list
                # leaves that work to be found by eye.
                href="/inventory/admin/store?tab=orders&payment=pending_verification",
                severity="warning",
                count=verify_count,
                oldest_age_days=age,
            )
        )

    # Cancelling an order leaves its recorded payment on it, and the order is
    # in no collected or outstanding total from then on. This is the only place
    # that says the member is still owed their money back.
    refund_count, oldest_cancelled = await _count_and_oldest(
        ctx.db,
        StoreOrder,
        StoreOrder.organization_id == ctx.organization_id,
        *cancelled_with_money_criteria(),
        date_column=StoreOrder.cancelled_at,
    )
    if refund_count:
        age = _age_days(oldest_cancelled, ctx.today, ctx.timezone_name)
        items.append(
            AdminAttentionItem(
                key="store_cancelled_with_money",
                title=(
                    f"{refund_count} cancelled {_plural(refund_count, 'order')} "
                    "still holding money"
                ),
                detail=" · ".join(
                    part
                    for part in (
                        _waiting_phrase(age),
                        "record the refund once the money has gone back",
                    )
                    if part
                ),
                action_label="Review orders",
                href="/inventory/admin/store?tab=orders&cancelled=with_money",
                severity="warning",
                count=refund_count,
                oldest_age_days=age,
            )
        )

    # Money the provider reported that the matcher could not settle. Left
    # alone it is a member who has paid and is still being chased.
    unsettled_count, oldest_event = await _count_and_oldest(
        ctx.db,
        StorePaymentEvent,
        StorePaymentEvent.organization_id == ctx.organization_id,
        StorePaymentEvent.status.in_(_UNSETTLED_PAYMENT_EVENTS),
        date_column=StorePaymentEvent.created_at,
    )
    if unsettled_count:
        age = _age_days(oldest_event, ctx.today, ctx.timezone_name)
        items.append(
            AdminAttentionItem(
                key="store_unmatched_payments",
                title=(
                    f"{unsettled_count} reported "
                    f"{_plural(unsettled_count, 'payment')} unreconciled"
                ),
                detail=" · ".join(
                    part
                    for part in (
                        _waiting_phrase(age),
                        "matched to no order, or matched and not applied",
                    )
                    if part
                ),
                action_label="Reconcile",
                href="/inventory/admin/store?tab=payments",
                severity="warning",
                count=unsettled_count,
                oldest_age_days=age,
            )
        )

    # A window that closed and was never fulfilled is an order period nobody
    # finished handing out — the members have paid and are waiting.
    #
    # Measured from `closed_at`, the moment it actually closed, not `closes_at`,
    # the moment it was scheduled to. `close_window` stamps `closed_at` and is
    # the only writer of the CLOSED status, so the two differ whenever a window
    # is closed late — and a window scheduled two months ago but closed today
    # would otherwise arrive already 60 days stale. It also picks up the case
    # `closes_at` missed entirely: a window managed by hand, with no schedule
    # on it at all, was never reported however long it sat.
    now = datetime.now(timezone.utc)
    stale_count, oldest_close = await _count_and_oldest(
        ctx.db,
        StoreOrderWindow,
        StoreOrderWindow.organization_id == ctx.organization_id,
        StoreOrderWindow.status == StoreWindowStatus.CLOSED,
        StoreOrderWindow.closed_at.isnot(None),
        StoreOrderWindow.closed_at < now - timedelta(days=30),
        date_column=StoreOrderWindow.closed_at,
    )
    if stale_count:
        age = _age_days(oldest_close, ctx.today, ctx.timezone_name)
        items.append(
            AdminAttentionItem(
                key="store_unfulfilled_windows",
                title=(
                    f"{stale_count} order {_plural(stale_count, 'window')} "
                    "closed but not fulfilled"
                ),
                detail=" · ".join(
                    part
                    for part in (
                        _waiting_phrase(age),
                        "members have ordered and are waiting on delivery",
                    )
                    if part
                ),
                action_label="Open windows",
                href="/inventory/admin/store?tab=windows",
                severity="warning",
                count=stale_count,
                oldest_age_days=age,
            )
        )

    # Past its close time but still open. Members can no longer order, and
    # nothing moves to fulfillment until somebody closes it. The scheduler
    # closes an auto-close window within minutes, so the hour's grace keeps
    # one that is about to close off the queue while still catching a window
    # managed by hand, or one the scheduler never reached.
    overdue_count, oldest_due = await _count_and_oldest(
        ctx.db,
        StoreOrderWindow,
        StoreOrderWindow.organization_id == ctx.organization_id,
        StoreOrderWindow.status == StoreWindowStatus.OPEN,
        StoreOrderWindow.closes_at.isnot(None),
        StoreOrderWindow.closes_at < now - timedelta(hours=1),
        date_column=StoreOrderWindow.closes_at,
    )
    if overdue_count:
        age = _age_days(oldest_due, ctx.today, ctx.timezone_name)
        items.append(
            AdminAttentionItem(
                key="store_windows_past_close",
                title=(
                    f"{overdue_count} order {_plural(overdue_count, 'window')} "
                    "still open past its close time"
                ),
                detail=" · ".join(
                    part
                    for part in (
                        (
                            f"oldest due to close {age} {_plural(age, 'day')} ago"
                            if age
                            else "due to close today"
                        ),
                        "orders are not fulfilled until it is closed",
                    )
                    if part
                ),
                action_label="Close windows",
                href="/inventory/admin/store?tab=windows",
                severity="warning",
                count=overdue_count,
                oldest_age_days=age,
            )
        )

    return items


# ── Finance ─────────────────────────────────────────────────────────────────


async def _finance_budget_summary(ctx: MetricContext) -> Optional[tuple[str, dict]]:
    """The active fiscal year's name and totals, or None when no year is active.

    The same figures the finance dashboard's Budget Health card reads, so the
    header and the card beneath it cannot disagree.
    """
    service = FinanceService(ctx.db)
    fiscal_year = await service.get_active_fiscal_year(ctx.organization_id)
    if fiscal_year is None:
        return None
    totals = await service.get_budget_summary(ctx.organization_id, fiscal_year.id)
    return fiscal_year.name, totals


async def _finance_budget_metric(
    ctx: MetricContext, field_name: str, describe: Callable[[dict], str]
) -> tuple[str, str]:
    summary = await _finance_budget_summary(ctx)
    if summary is None:
        return _fmt_money(0), "no active fiscal year"
    name, totals = summary
    return _fmt_money(totals.get(field_name)), f"{name} · {describe(totals)}"


async def _finance_total_budgeted(ctx: MetricContext) -> tuple[str, str]:
    return await _finance_budget_metric(ctx, "total_budgeted", lambda _t: "all lines")


async def _finance_total_spent(ctx: MetricContext) -> tuple[str, str]:
    # Spent alone, not the summary's `percent_used`, which counts what is
    # encumbered too and would put a higher share beside this figure than it
    # is of the budget.
    def share(totals: dict) -> str:
        budgeted = Decimal(totals.get("total_budgeted") or 0)
        spent = Decimal(totals.get("total_spent") or 0)
        pct = spent / budgeted * 100 if budgeted > 0 else Decimal(0)
        return f"{pct:.0f}% of budgeted"

    return await _finance_budget_metric(ctx, "total_spent", share)


async def _finance_total_encumbered(ctx: MetricContext) -> tuple[str, str]:
    return await _finance_budget_metric(
        ctx, "total_encumbered", lambda _t: "committed, not yet spent"
    )


async def _finance_total_remaining(ctx: MetricContext) -> tuple[str, str]:
    return await _finance_budget_metric(
        ctx, "total_remaining", lambda _t: "after spending and commitments"
    )


#: Every request kind that waits on an approver, with the column its wait is
#: measured from. Purchase and check requests have no submission stamp, so
#: theirs is the day they were raised.
_FINANCE_PENDING_KINDS = (
    (
        PurchaseRequest,
        PurchaseRequest.status == PurchaseRequestStatus.PENDING_APPROVAL,
        PurchaseRequest.created_at,
    ),
    (
        ExpenseReport,
        ExpenseReport.status == ExpenseReportStatus.PENDING_APPROVAL,
        ExpenseReport.submitted_at,
    ),
    (
        CheckRequest,
        CheckRequest.status == CheckRequestStatus.PENDING_APPROVAL,
        CheckRequest.created_at,
    ),
    (
        ReimbursementRequest,
        ReimbursementRequest.status == ReimbursementRequestStatus.PENDING_APPROVAL,
        ReimbursementRequest.submitted_at,
    ),
)


async def _finance_pending_requests(
    ctx: MetricContext,
) -> tuple[int, Optional[datetime]]:
    """Requests awaiting approval across every kind, and the oldest one's stamp.

    The same four statuses the finance dashboard counted, so the header's
    figure is the one the treasurer already knows.
    """
    total = 0
    oldest: Optional[datetime] = None
    for model, criterion, date_column in _FINANCE_PENDING_KINDS:
        count, first = await _count_and_oldest(
            ctx.db,
            model,
            model.organization_id == ctx.organization_id,
            criterion,
            date_column=date_column,
        )
        total += count
        first = _as_utc(first)
        if first is not None and (oldest is None or first < oldest):
            oldest = first
    return total, oldest


async def _finance_pending_approvals(ctx: MetricContext) -> tuple[str, str]:
    total, oldest = await _finance_pending_requests(ctx)
    age = _age_days(oldest, ctx.today, ctx.timezone_name)
    return _fmt_int(total), _waiting_phrase(age) if total else "nothing waiting"


async def _finance_dues_collection(ctx: MetricContext) -> tuple[str, str]:
    dues = await FinanceService(ctx.db).get_dues_summary(ctx.organization_id)
    overdue = int(dues.get("members_overdue") or 0)
    return (
        f"{float(dues.get('collection_rate') or 0):.0f}%",
        f"{overdue} {_plural(overdue, 'member')} overdue",
    )


#: More than the Approvals page lists at once; the queue counts, it does not page.
_FINANCE_APPROVALS_SCAN = 1000


async def _finance_own_steps(ctx: MetricContext) -> list[dict[str, Any]]:
    """The approval steps waiting on this member, their own requests left out.

    A step can name a member who holds no finance.approve, and being named is
    enough to act on it.
    """
    service = FinanceService(ctx.db)
    return [
        row
        for row in await service.get_pending_approvals(
            ctx.user, ctx.organization_id, limit=_FINANCE_APPROVALS_SCAN
        )
        if await service.approve_refusal(
            ctx.user,
            ApprovalEntityType(_enum_text(row["entity_type"])),
            str(row["entity_id"]),
            ctx.organization_id,
        )
        is None
    ]


async def _finance_approvals_for(
    ctx: MetricContext,
) -> tuple[int, Optional[datetime]]:
    """The requests this officer will find on Approvals, and the oldest's stamp.

    Read through the page's own lists rather than counted afresh: the steps
    this officer can act on (every step, for an approvals admin), the
    requests waiting on a manual decision, and the grant covers waiting on
    a budget line they own. A department-wide count would send an approver
    to a page that, for them, is empty. The metric keeps the
    department-wide figure.

    Requests the page lists for them but not to approve are left out: their own
    waiting on an emailed link, and one waiting on a second approver when they
    were the first.

    Covers need their own read: cover routing leaves a request with no chain
    step, and the unrouted list skips it while its cover is pending. The
    first two lists need finance.approve; a finance.request line owner sees
    only covers.
    """
    service = FinanceService(ctx.db)
    stamped: list[tuple[str, str, Optional[datetime]]] = []
    if user_has_permission(ctx.user, "finance.approve"):
        rows = await _finance_own_steps(ctx)
        for row in await service.get_unrouted_approvals(
            ctx.organization_id,
            viewer_id=str(ctx.user.id),
            limit=_FINANCE_APPROVALS_SCAN,
        ):
            if await service.manual_approval_waits_on(
                ctx.user,
                ApprovalEntityType(_enum_text(row["entity_type"])),
                str(row["entity_id"]),
                ctx.organization_id,
            ):
                rows.append(row)
        for row in rows:
            stamped.append(
                (
                    _enum_text(row.get("entity_type")),
                    str(row.get("entity_id")),
                    _as_utc(row.get("submitted_at")),
                )
            )
    covers = await service.pending_cover_approvals(ctx.organization_id, ctx.user)
    for cover in covers:
        stamped.append(
            (
                _enum_text(cover.entity_type),
                str(cover.entity_id),
                _as_utc(cover.created_at),
            )
        )
    seen: set[tuple[str, str]] = set()
    oldest: Optional[datetime] = None
    for entity_type, entity_id, submitted in stamped:
        seen.add((entity_type, entity_id))
        if submitted is not None and (oldest is None or submitted < oldest):
            oldest = submitted
    return len(seen), oldest


def _enum_text(value: Any) -> str:
    # One list hands back the enum and another its value; str() of a
    # (str, Enum) member is "Class.NAME", so the two would never match.
    return str(getattr(value, "value", value))


def _finance_requests_stage_years(organization_id: str):
    """Fiscal years whose submitted budget requests can still be decided.

    The rule `decide_request` enforces: a draft, unlocked year in the requests
    stage, where a year with no stage recorded predates stages and is in it.
    """
    return select(FiscalYear.id).where(
        FiscalYear.organization_id == organization_id,
        FiscalYear.status == FiscalYearStatus.DRAFT,
        FiscalYear.is_locked.is_(False),
        (FiscalYear.planning_stage == BudgetPlanningStage.REQUESTS)
        | FiscalYear.planning_stage.is_(None),
    )


async def _finance_overdue_dues(ctx: MetricContext) -> tuple[int, Decimal]:
    """Members with dues past due, and what those overdue bills still owe.

    The overdue test is the dues page's own (`effective_dues_status`), and the
    balance sums the same bills, so a bill not yet due is in neither.
    """
    result = await ctx.db.execute(
        select(MemberDues).where(MemberDues.organization_id == ctx.organization_id)
    )
    cutoff = await dues_cutoff(ctx.db, ctx.organization_id)
    members: set[str] = set()
    owed = Decimal("0.00")
    for dues in result.scalars().all():
        status = effective_dues_status(
            dues.status, dues.due_date, dues.amount_paid, dues.amount_due, cutoff
        )
        if status != DuesStatus.OVERDUE:
            continue
        members.add(dues.user_id)
        owed += (
            dues.amount_due
            - dues.amount_paid
            - waived_portion(dues.amount_due, dues.amount_paid, dues.status)
        )
    return len(members), owed


async def _finance_decisions(ctx: MetricContext) -> list[AdminAttentionItem]:
    """What waits on this member's own finance decision.

    Apart from the rest of the Finance queue because an approver, a budget
    reviewer or a budget line's owner need not administer Finance.
    """
    items: list[AdminAttentionItem] = []

    # Each item links to a page with its own gate, and the hub's
    # `finance.manage` implies none of them, so an item is offered only to an
    # officer who can open the page it sends them to.
    # The Approvals route's own gate: a finance.request holder reaches it to
    # decide covers on the budget lines they own.
    if user_has_permission(ctx.user, "finance.approve") or user_has_permission(
        ctx.user, "finance.request"
    ):
        pending, oldest = await _finance_approvals_for(ctx)
        if pending:
            age = _age_days(oldest, ctx.today, ctx.timezone_name)
            items.append(
                AdminAttentionItem(
                    key="finance_pending_approvals",
                    title=f"{pending} {_plural(pending, 'request')} awaiting approval",
                    detail=" · ".join(
                        part
                        for part in (
                            _waiting_phrase(age),
                            "purchases, expenses, checks and reimbursements",
                        )
                        if part
                    ),
                    action_label="Review approvals",
                    href="/finance/approvals",
                    severity="warning",
                    count=pending,
                    oldest_age_days=age,
                )
            )

    # The Approvals page lists steps only to a finance.approve holder, so a
    # member named on one without it goes to the request, which offers it.
    if user_has_permission(ctx.user, "finance.request") and not user_has_permission(
        ctx.user, "finance.approve"
    ):
        steps = await _finance_own_steps(ctx)
        if steps:
            # Newest first, as the page lists them.
            oldest_step = steps[-1]
            waiting = len(steps)
            age = _age_days(
                _as_utc(oldest_step["submitted_at"]), ctx.today, ctx.timezone_name
            )
            items.append(
                AdminAttentionItem(
                    key="finance_named_steps",
                    title=(
                        f"{waiting} {_plural(waiting, 'request')} "
                        "waiting for your approval"
                    ),
                    detail=_waiting_phrase(age),
                    action_label=(
                        "Open request" if waiting == 1 else "Open the oldest"
                    ),
                    href=DETAIL_PATHS[
                        ApprovalEntityType(_enum_text(oldest_step["entity_type"]))
                    ].format(oldest_step["entity_id"]),
                    severity="warning",
                    count=waiting,
                    oldest_age_days=age,
                )
            )

    if not (
        user_has_permission(ctx.user, "finance.manage")
        or user_has_permission(ctx.user, "finance.budget_review")
    ):
        return items

    # An amendment does not move the line's budget until a second officer
    # confirms it, so until then the budget the department reads is wrong.
    amendments, oldest_amendment = await _count_and_oldest(
        ctx.db,
        BudgetAmendment,
        BudgetAmendment.organization_id == ctx.organization_id,
        BudgetAmendment.status == BudgetAmendmentStatus.PENDING,
        date_column=BudgetAmendment.created_at,
    )
    if amendments:
        age = _age_days(oldest_amendment, ctx.today, ctx.timezone_name)
        items.append(
            AdminAttentionItem(
                key="finance_amendments_pending",
                title=(
                    f"{amendments} budget {_plural(amendments, 'amendment')} "
                    "awaiting confirmation"
                ),
                detail=" · ".join(
                    part
                    for part in (
                        _waiting_phrase(age),
                        "the line's budget does not change until confirmed",
                    )
                    if part
                ),
                action_label="Confirm amendments",
                href="/finance/budget-amendments",
                severity="warning",
                count=amendments,
                oldest_age_days=age,
            )
        )
    return items


async def _finance_attention(ctx: MetricContext) -> list[AdminAttentionItem]:
    items = await _finance_decisions(ctx)

    # A submitted request for next year's money is the treasurer's decision.
    requests, oldest_request = await _count_and_oldest(
        ctx.db,
        BudgetRequest,
        BudgetRequest.organization_id == ctx.organization_id,
        BudgetRequest.status == BudgetRequestStatus.SUBMITTED,
        BudgetRequest.fiscal_year_id.in_(
            _finance_requests_stage_years(ctx.organization_id)
        ),
        date_column=BudgetRequest.submitted_at,
    )
    if requests:
        age = _age_days(oldest_request, ctx.today, ctx.timezone_name)
        items.append(
            AdminAttentionItem(
                key="finance_budget_requests_submitted",
                title=(
                    f"{requests} budget {_plural(requests, 'request')} "
                    "awaiting a decision"
                ),
                detail=" · ".join(
                    part
                    for part in (
                        _waiting_phrase(age),
                        "line owners asking for next year",
                    )
                    if part
                ),
                action_label="Review requests",
                href="/finance/budget-requests/review",
                severity="warning",
                count=requests,
                oldest_age_days=age,
            )
        )

    # Dues past their due date with money still owed. Counted by member, as
    # the dues page counts them, because a member is who the officer chases.
    # The dues page is `finance.view`'s, which `finance.manage` does not imply.
    if user_has_permission(ctx.user, "finance.view"):
        overdue, owed = await _finance_overdue_dues(ctx)
        if overdue:
            items.append(
                AdminAttentionItem(
                    key="finance_dues_overdue",
                    title=f"{overdue} {_plural(overdue, 'member')} overdue on dues",
                    detail=f"{_fmt_money(owed)} overdue",
                    action_label="Open dues",
                    href="/finance/dues",
                    severity="warning",
                    count=overdue,
                )
            )

    return items


# ── Registry ────────────────────────────────────────────────────────────────

MODULE_REGISTRY: dict[str, ModuleSpec] = {
    "members": ModuleSpec(
        key="members",
        permission="members.manage",
        default_metrics=(
            "active_members",
            "probationary_members",
            "not_cleared_members",
        ),
        attention=_members_attention,
        extra_attention=(
            ("medical_screening.view", _members_screening_attention),
            ("medical_screening.approve_gap", _members_long_gap_attention),
        ),
        metrics=(
            MetricSpec(
                key="active_members",
                label="Active",
                description="Members on the roster with an active status",
                resolve=_members_active,
            ),
            MetricSpec(
                key="probationary_members",
                label="Probationary",
                description="Members still serving their probationary period",
                resolve=_members_probationary,
            ),
            MetricSpec(
                key="not_cleared_members",
                label="Not cleared",
                description=(
                    "Members who may not staff today: still in training, on "
                    "leave, out of compliance, or by an officer's decision"
                ),
                resolve=_members_not_cleared,
            ),
            MetricSpec(
                key="members_on_leave",
                label="On leave",
                description="Members on a recorded leave of absence",
                resolve=_members_on_leave,
            ),
            MetricSpec(
                key="screening_current",
                label="Screenings current",
                description=(
                    "Share of members meeting every screening requirement that "
                    "applies to them, as the Compliance tab grades it"
                ),
                resolve=_members_screening_current,
                permission="medical_screening.view",
                requires_module="medical_screening",
                module_off_reason="Needs the Medical Screening module",
            ),
            MetricSpec(
                key="prospective_members",
                label="Prospects",
                description="Applicants moving through the membership pipeline",
                resolve=_members_prospective,
                requires_module="prospective_members",
                module_off_reason="Needs the Prospective Members module",
            ),
        ),
    ),
    "training": ModuleSpec(
        key="training",
        permission="training.manage",
        requires_module="training",
        default_metrics=("compliance_rate", "hours_this_quarter", "active_programs"),
        attention=_training_attention,
        metrics=(
            MetricSpec(
                key="compliance_rate",
                label="Compliance",
                description=(
                    "Share of active members current on the department's required "
                    "certifications"
                ),
                resolve=_training_compliance,
            ),
            MetricSpec(
                key="hours_this_quarter",
                label="Hours this quarter",
                description="Approved training hours completed since the quarter began",
                resolve=_training_hours_quarter,
            ),
            MetricSpec(
                key="active_programs",
                label="Active programs",
                description="Training programs currently open for enrollment",
                resolve=_training_active_programs,
            ),
            MetricSpec(
                key="avg_hours_per_member",
                label="Avg hours / member",
                description="Rolling twelve months of approved hours per active member",
                resolve=_training_avg_hours,
            ),
            MetricSpec(
                key="certs_this_year",
                label="Certifications this year",
                description="New certifications recorded since January 1",
                resolve=_training_certs_this_year,
            ),
            MetricSpec(
                key="skills_tests_passed",
                label="Skills tests passed",
                description="Completed skill evaluations with a passing result",
                resolve=_training_skills_passed,
                availability=_skills_testing_available,
            ),
            MetricSpec(
                key="cost_per_training_hour",
                label="Cost per training hour",
                description="Course spend divided by approved hours delivered",
                resolve=_training_cost_per_hour,
                availability=_course_costs_available,
            ),
        ),
    ),
    "inventory": ModuleSpec(
        key="inventory",
        permission="inventory.manage",
        requires_module="inventory",
        default_metrics=("items_tracked", "issued_to_members", "out_for_repair"),
        attention=_inventory_attention,
        metrics=(
            MetricSpec(
                key="items_tracked",
                label="Items tracked",
                description="Every item on the books that has not been retired",
                resolve=_inventory_items_tracked,
            ),
            MetricSpec(
                key="issued_to_members",
                label="Issued to members",
                description="Gear a member still holds: assigned, on loan or issued from stock",
                resolve=_inventory_issued,
            ),
            MetricSpec(
                key="out_for_repair",
                label="Out for repair",
                description="Items sitting in maintenance rather than in service",
                resolve=_inventory_out_for_repair,
            ),
            MetricSpec(
                key="below_par_items",
                label="Below par",
                description="Items at or under their reorder point",
                resolve=_inventory_below_par,
            ),
            MetricSpec(
                key="assigned_items",
                label="Permanently assigned",
                description="Serial-numbered items assigned to one member",
                resolve=_inventory_assigned,
            ),
            MetricSpec(
                key="open_equipment_requests",
                label="Open requests",
                description="Member equipment requests awaiting a decision",
                resolve=_inventory_open_requests,
            ),
        ),
    ),
    "events": ModuleSpec(
        key="events",
        permission="events.manage",
        default_metrics=("upcoming_events", "rsvps_this_week", "check_ins_logged"),
        attention=_events_attention,
        metrics=(
            MetricSpec(
                key="upcoming_events",
                label="Upcoming",
                description="Events starting in the next 30 days",
                resolve=_events_upcoming,
            ),
            MetricSpec(
                key="rsvps_this_week",
                label="RSVPs this week",
                description="Responses recorded in the last seven days",
                resolve=_events_rsvps_this_week,
            ),
            MetricSpec(
                key="check_ins_logged",
                label="Check-ins logged",
                description="Attendance captured in the last 30 days",
                resolve=_events_check_ins,
            ),
            MetricSpec(
                key="attendance_rate",
                label="Attendance rate",
                description=(
                    "Check-ins against members who said they were going, "
                    "last 90 days"
                ),
                resolve=_events_attendance_rate,
            ),
            MetricSpec(
                key="training_events",
                label="Drills scheduled",
                description="Upcoming events filed as training",
                resolve=_events_training_events,
            ),
            MetricSpec(
                key="open_event_requests",
                label="Public requests",
                description="Community event requests not yet completed or declined",
                resolve=_events_open_requests,
            ),
        ),
    ),
    "scheduling": ModuleSpec(
        key="scheduling",
        permission="scheduling.manage",
        requires_module="scheduling",
        default_metrics=(
            "shifts_needing_closeout",
            "understaffed_shifts",
            "hours_this_month",
        ),
        attention=_scheduling_attention,
        metrics=(
            MetricSpec(
                key="shifts_needing_closeout",
                label="To close out",
                description="Shifts that have ended without being finalized",
                resolve=_scheduling_needs_closeout,
            ),
            MetricSpec(
                key="understaffed_shifts",
                label="Short-staffed",
                description=(
                    "Upcoming shifts carrying fewer people than their minimum "
                    "staffing asks for"
                ),
                resolve=_scheduling_understaffed,
            ),
            MetricSpec(
                key="hours_this_month",
                label="Hours this month",
                description="Recorded attendance hours since the month began",
                resolve=_scheduling_hours_this_month,
            ),
            MetricSpec(
                key="shifts_ahead",
                label="Shifts ahead",
                description="Shifts on the calendar over the coming week",
                resolve=_scheduling_shifts_ahead,
            ),
            MetricSpec(
                key="pending_scheduling_requests",
                label="Requests waiting",
                description="Swap and time-off requests awaiting a decision",
                resolve=_scheduling_pending_requests,
            ),
        ),
    ),
    "storefront": ModuleSpec(
        key="storefront",
        permission="storefront.manage",
        requires_module="storefront",
        default_metrics=("open_orders", "awaiting_payment", "outstanding_balance"),
        attention=_storefront_attention,
        metrics=(
            MetricSpec(
                key="open_orders",
                label="Open orders",
                description="Member orders that are neither fulfilled nor cancelled",
                resolve=_store_open_orders,
            ),
            MetricSpec(
                key="awaiting_payment",
                label="Awaiting payment",
                description="Orders with money still owed on them",
                resolve=_store_awaiting_payment,
            ),
            MetricSpec(
                key="outstanding_balance",
                label="Outstanding",
                description="What members still owe across unsettled orders",
                resolve=_store_outstanding_balance,
            ),
            MetricSpec(
                key="pending_verification",
                label="To verify",
                description="Payments a member has reported and nobody has checked",
                resolve=_store_pending_verification,
            ),
            MetricSpec(
                key="ready_for_pickup",
                label="Ready for pickup",
                description="Orders sitting on the shelf waiting to be collected",
                resolve=_store_ready_for_pickup,
            ),
            MetricSpec(
                key="active_products",
                label="Active items",
                description="Catalog products members can currently order",
                resolve=_store_active_products,
            ),
        ),
    ),
    "finance": ModuleSpec(
        key="finance",
        permission="finance.manage",
        requires_module="finance",
        default_metrics=("total_budgeted", "total_spent", "pending_approvals"),
        attention=_finance_attention,
        metrics=(
            MetricSpec(
                key="total_budgeted",
                label="Total budgeted",
                description="Every budget line in the active fiscal year",
                resolve=_finance_total_budgeted,
            ),
            MetricSpec(
                key="total_spent",
                label="Total spent",
                description="What the active fiscal year's lines have spent",
                resolve=_finance_total_spent,
            ),
            MetricSpec(
                key="pending_approvals",
                label="Pending approvals",
                description="Purchase, expense, check and reimbursement requests awaiting approval",
                resolve=_finance_pending_approvals,
            ),
            MetricSpec(
                key="dues_collection",
                label="Dues collection",
                description="Share of dues billed that has been collected",
                resolve=_finance_dues_collection,
            ),
            MetricSpec(
                key="total_encumbered",
                label="Encumbered",
                description="Money committed by approved requests but not yet spent",
                resolve=_finance_total_encumbered,
            ),
            MetricSpec(
                key="total_remaining",
                label="Remaining",
                description="What the active fiscal year has left to spend",
                resolve=_finance_total_remaining,
            ),
        ),
    ),
}


# ── Service ─────────────────────────────────────────────────────────────────


class AdminHubService:
    """Reads the frame's data for one administration page."""

    def __init__(self, db: AsyncSession):
        self.db = db

    # -- context ------------------------------------------------------------

    async def _context(self, user: User) -> MetricContext:
        org_id = user.organization_id
        org = (
            await self.db.execute(select(Organization).where(Organization.id == org_id))
        ).scalar_one_or_none()
        # The same zone every other view resolves: an unset or invalid timezone
        # falls back to the scheduling default, not UTC, so the hub's cards and
        # the compliance percentage beside them count the same day.
        org_tz = scheduling_timezone(org)
        timezone_name = org_tz.key
        local_today = datetime.now(timezone.utc).astimezone(org_tz).date()
        local_midnight = datetime.combine(local_today, time.min, org_tz).astimezone(
            timezone.utc
        )
        enabled = set(
            (
                await OrganizationService(self.db).get_enabled_modules(org_id)
            ).enabled_modules
        )
        return MetricContext(
            db=self.db,
            organization_id=org_id,
            user=user,
            today=local_today,
            timezone_name=timezone_name,
            local_midnight=local_midnight,
            enabled_modules=enabled,
        )

    @staticmethod
    def get_module(module_key: str) -> ModuleSpec:
        spec = MODULE_REGISTRY.get(module_key)
        if spec is None:
            raise ValueError(f"Unknown administration module: {module_key}")
        return spec

    # -- summary ------------------------------------------------------------

    async def get_summary(self, module_key: str, user: User) -> AdminHubSummary:
        spec = self.get_module(module_key)
        ctx = await self._context(user)

        try:
            attention: Optional[list[AdminAttentionItem]] = await self._attention(
                spec, ctx
            )
        except Exception as exc:
            # A broken exception query must not take the page down with it —
            # the tab body below is still the admin's work.
            logger.warning("admin-hub {}: attention queue failed: {}", module_key, exc)
            attention = None
        if attention is None:
            # Unknown, not empty: "0 / nothing waiting" would tell an officer
            # their queue is clear when nobody could read it.
            attention_value, attention_context = (
                UNKNOWN_VALUE,
                "could not be calculated",
            )
            attention = []
        else:
            attention_value = _fmt_int(len(attention))
            attention_context = _attention_context(attention)
        attention.sort(key=lambda item: (item.severity != "critical", -item.count))

        selected = await self._resolve_selection(spec, ctx)
        metrics = [await self._render_metric(spec, key, ctx) for key in selected]
        metrics.append(
            AdminMetric(
                key=ATTENTION_METRIC_KEY,
                label="Needs attention",
                value=attention_value,
                context=attention_context,
                fixed=True,
            )
        )

        return AdminHubSummary(
            module_key=module_key,
            generated_at=datetime.now(timezone.utc),
            timezone=ctx.timezone_name,
            metrics=metrics,
            attention=attention,
        )

    @staticmethod
    async def _attention(
        spec: ModuleSpec, ctx: MetricContext
    ) -> list[AdminAttentionItem]:
        items = await spec.attention(ctx)
        for permission, resolve in spec.extra_attention:
            if user_has_permission(ctx.user, permission):
                items.extend(await resolve(ctx))
        return items

    async def get_dashboard_feed(
        self,
        user: User,
        module_keys: Sequence[str],
        figures: Sequence[tuple[str, str]],
    ) -> tuple[dict[str, Optional[list[AdminAttentionItem]]], list[AdminMetric]]:
        """The queues and chosen figures of several pages, for the dashboard.

        Read by the member's own access: a page they do not administer, or
        whose module is off, is left out. A queue that could not be read is
        ``None``, never an empty list, so the dashboard does not call it clear.
        """
        ctx = await self._context(user)

        def _open(module_key: str) -> bool:
            spec = self.get_module(module_key)
            # The Members and Events specs name no module because their pages
            # are core; the dashboard still respects either being switched off.
            module = spec.requires_module or module_key
            return module in ctx.enabled_modules and user_has_permission(
                user, spec.permission
            )

        queues: dict[str, Optional[list[AdminAttentionItem]]] = {}
        for module_key in module_keys:
            if not _open(module_key):
                continue
            try:
                queues[module_key] = await self._attention(
                    self.get_module(module_key), ctx
                )
            except Exception as exc:
                logger.warning(
                    "dashboard work: {} attention queue failed: {}", module_key, exc
                )
                queues[module_key] = None

        rendered = [
            await self._render_metric(self.get_module(module_key), metric_key, ctx)
            for module_key, metric_key in figures
            if _open(module_key)
        ]
        return queues, rendered

    async def get_pipeline_queue(self, user: User) -> list[AdminAttentionItem]:
        """The Members page's applications exception, on its own.

        A pipeline manager need not administer Members, whose queue carries it.
        The caller checks the pipeline's own permission.
        """
        return [
            item
            for item in await _members_attention(await self._context(user))
            if item.key == "stalled_prospects"
        ]

    async def get_screening_queue(self, user: User) -> list[AdminAttentionItem]:
        """The Members page's medical screening exceptions, on their own.

        Whoever runs physicals need not administer Members. Each part keeps
        the permission the page holds it to, and checks its module itself.
        """
        ctx = await self._context(user)
        return [
            item
            for permission, resolve in self.get_module("members").extra_attention
            if user_has_permission(user, permission)
            for item in await resolve(ctx)
        ]

    async def get_finance_decisions(self, user: User) -> list[AdminAttentionItem]:
        """The Finance page's decisions waiting on this member, on their own.

        For a member who does not administer Finance; each item checks its own
        permission, and the caller checks the module is on.
        """
        return await _finance_decisions(await self._context(user))

    async def _render_metric(
        self, spec: ModuleSpec, key: str, ctx: MetricContext
    ) -> AdminMetric:
        metric = next((m for m in spec.metrics if m.key == key), None)
        if metric is None:
            return AdminMetric(key=key, label=key, value=UNKNOWN_VALUE, context="")
        if metric.permission and not user_has_permission(ctx.user, metric.permission):
            return AdminMetric(
                key=key, label=metric.label, value=UNKNOWN_VALUE, context=""
            )
        try:
            value, context = await metric.resolve(ctx)
        except Exception as exc:
            # One metric that cannot be computed leaves a dash in its card;
            # it does not cost the admin the other three or the queue.
            logger.warning("admin-hub {}: metric {} failed: {}", spec.key, key, exc)
            value, context = UNKNOWN_VALUE, "could not be calculated"
        return AdminMetric(
            key=metric.key, label=metric.label, value=value, context=context
        )

    # -- selection ----------------------------------------------------------

    async def _load_preferences(
        self, module_key: str, ctx: MetricContext
    ) -> tuple[Optional[AdminHubMetricPreference], Optional[AdminHubMetricPreference]]:
        """Return ``(department_row, personal_row)`` for this module."""
        rows = (
            (
                await self.db.execute(
                    select(AdminHubMetricPreference).where(
                        AdminHubMetricPreference.organization_id == ctx.organization_id,
                        AdminHubMetricPreference.module_key == module_key,
                        AdminHubMetricPreference.scope_key.in_(
                            [DEPARTMENT_SCOPE, ctx.user.id]
                        ),
                    )
                )
            )
            .scalars()
            .all()
        )
        department = next((r for r in rows if r.scope_key == DEPARTMENT_SCOPE), None)
        personal = next((r for r in rows if r.scope_key == ctx.user.id), None)
        return department, personal

    def _sanitize(
        self, spec: ModuleSpec, keys: Sequence[str], ctx: MetricContext
    ) -> list[str]:
        """Drop unknown, duplicate, over-count and now-unavailable keys.

        A stored selection outlives the module that fed it: a department that
        turns off Prospective Members must not be left with a card that can
        never render. The slot falls back to the module default rather than
        going blank.
        """

        def _permitted(metric: MetricSpec) -> bool:
            if metric.permission and not user_has_permission(
                ctx.user, metric.permission
            ):
                return False
            if (
                metric.requires_module
                and metric.requires_module not in ctx.enabled_modules
            ):
                return False
            return True

        by_key = {m.key: m for m in spec.metrics}
        resolved: list[str] = []
        for key in keys:
            metric = by_key.get(key)
            if metric is None or key in resolved or not _permitted(metric):
                continue
            resolved.append(key)
            if len(resolved) == OPEN_SLOTS:
                break
        # The padding loop must apply the same permission/module gate as the
        # primary loop above — otherwise a permission-gated metric's label
        # (still shown by _render_metric's redacted-value branch) can be
        # padded straight into a stored selection for an admin who lacks that
        # specific permission (LOC2-32-2).
        for key in spec.default_metrics:
            if len(resolved) >= OPEN_SLOTS:
                break
            if not key or key in resolved:
                continue
            metric = by_key.get(key)
            if metric is None or not _permitted(metric):
                continue
            resolved.append(key)
        return resolved[:OPEN_SLOTS]

    async def _resolve_selection(
        self, spec: ModuleSpec, ctx: MetricContext
    ) -> list[str]:
        department, personal = await self._load_preferences(spec.key, ctx)
        applies_to_everyone = (
            bool(department.applies_to_everyone) if department else True
        )
        if not applies_to_everyone and personal is not None:
            chosen = personal.metric_keys
        elif department is not None:
            chosen = department.metric_keys
        else:
            chosen = list(spec.default_metrics)
        return self._sanitize(spec, list(chosen or []), ctx)

    # -- settings screen ----------------------------------------------------

    async def get_settings(self, module_key: str, user: User) -> AdminMetricSettings:
        spec = self.get_module(module_key)
        ctx = await self._context(user)
        department, personal = await self._load_preferences(module_key, ctx)
        applies_to_everyone = (
            bool(department.applies_to_everyone) if department else True
        )
        selected = await self._resolve_selection(spec, ctx)

        options: list[AdminMetricOption] = []
        for metric in spec.metrics:
            # Do not advertise or preview protected data to an administrator
            # who cannot read the underlying records.
            if metric.permission and not user_has_permission(user, metric.permission):
                continue
            reason: Optional[str] = None
            if (
                metric.requires_module
                and metric.requires_module not in ctx.enabled_modules
            ):
                reason = _module_off_reason(metric)
            elif metric.availability is not None:
                try:
                    reason = await metric.availability(ctx)
                except Exception as exc:
                    logger.warning(
                        "admin-hub {}: availability for {} failed: {}",
                        module_key,
                        metric.key,
                        exc,
                    )
                    reason = "Availability could not be checked"

            value: Optional[str] = None
            if reason is None:
                try:
                    value = (await metric.resolve(ctx))[0]
                except Exception as exc:
                    logger.warning(
                        "admin-hub {}: preview for {} failed: {}",
                        module_key,
                        metric.key,
                        exc,
                    )
                    value = UNKNOWN_VALUE
            options.append(
                AdminMetricOption(
                    key=metric.key,
                    label=metric.label,
                    description=metric.description,
                    value=value,
                    unavailable_reason=reason,
                )
            )

        options.append(
            AdminMetricOption(
                key=ATTENTION_METRIC_KEY,
                label="Needs attention",
                description=(
                    "The count that feeds the queue below. Always slot four — "
                    "it is what the page is for."
                ),
                fixed=True,
            )
        )

        return AdminMetricSettings(
            module_key=module_key,
            options=options,
            selected=selected,
            applies_to_everyone=applies_to_everyone,
            is_personal=not applies_to_everyone and personal is not None,
            department_default=self._sanitize(
                spec,
                list((department.metric_keys if department else None) or []),
                ctx,
            ),
            built_in_default=list(spec.default_metrics),
        )

    async def save_settings(
        self, module_key: str, user: User, payload: AdminMetricSettingsUpdate
    ) -> AdminMetricSettings:
        spec = self.get_module(module_key)
        ctx = await self._context(user)

        by_key = {m.key: m for m in spec.metrics}
        for key in payload.metric_keys:
            if key == ATTENTION_METRIC_KEY:
                raise ValueError(
                    "The attention count is slot four and cannot be moved or removed"
                )
            metric = by_key.get(key)
            if metric is None:
                raise ValueError(f"{module_key} has no metric named '{key}'")
            if metric.permission and not user_has_permission(user, metric.permission):
                raise ValueError(f"'{metric.label}' is not available")
            if (
                metric.requires_module
                and metric.requires_module not in ctx.enabled_modules
            ):
                reason = _module_off_reason(metric)
                raise ValueError(f"'{metric.label}' cannot be shown — {reason}")
            if metric.availability is not None and await metric.availability(ctx):
                raise ValueError(f"'{metric.label}' is not available yet")
        if len(set(payload.metric_keys)) != len(payload.metric_keys):
            raise ValueError("A metric can only occupy one slot")

        # Two concurrent first-time saves for the same (org, module, scope)
        # can both observe department/personal as None and both insert; the
        # unique constraint then rejects the second commit. Retry once as an
        # update against the row the other request just created, instead of
        # surfacing a 500 that silently drops this save (LOC2-32-3).
        for attempt in range(2):
            department, personal = await self._load_preferences(module_key, ctx)

            # The department row always carries the toggle, so turning
            # personal choice back off has somewhere to be recorded even when
            # the admin never edited the department's own four.
            if department is None:
                department = AdminHubMetricPreference(
                    organization_id=ctx.organization_id,
                    module_key=module_key,
                    user_id=None,
                    scope_key=DEPARTMENT_SCOPE,
                    metric_keys=list(spec.default_metrics),
                    applies_to_everyone=payload.applies_to_everyone,
                )
                self.db.add(department)
            department.applies_to_everyone = payload.applies_to_everyone

            if payload.applies_to_everyone:
                department.metric_keys = list(payload.metric_keys)
            else:
                if personal is None:
                    personal = AdminHubMetricPreference(
                        organization_id=ctx.organization_id,
                        module_key=module_key,
                        user_id=ctx.user.id,
                        scope_key=ctx.user.id,
                        metric_keys=list(payload.metric_keys),
                    )
                    self.db.add(personal)
                else:
                    personal.metric_keys = list(payload.metric_keys)

            try:
                await self.db.commit()
                break
            except IntegrityError:
                await self.db.rollback()
                # rollback() expires every persistent object in the session,
                # including ctx.user — the same object this method's caller
                # (and the endpoint, for its audit-log call) keeps using
                # afterward — not just the row(s) this attempt tried to
                # insert. Refresh it explicitly so the retry's permission
                # check (user_has_permission reads user.positions) or a
                # later attribute read doesn't attempt an implicit async
                # reload outside the greenlet bridge and raise
                # MissingGreenlet (Codex, PR #1916).
                await self.db.refresh(ctx.user)
                await self.db.refresh(ctx.user, attribute_names=["positions"])
                if attempt == 1:
                    raise

        return await self.get_settings(module_key, user)

    # -- access -------------------------------------------------------------

    @staticmethod
    def modules_for(user: User) -> list[str]:
        """Module keys this caller may see an administration frame for."""
        return [
            key
            for key, spec in MODULE_REGISTRY.items()
            if user_has_permission(user, spec.permission)
        ]


__all__ = [
    "ATTENTION_METRIC_KEY",
    "MODULE_REGISTRY",
    "OPEN_SLOTS",
    "AdminHubService",
    "MetricContext",
    "MetricSpec",
    "ModuleSpec",
]
