"""Which lapses count against a member's clearance to staff, and who has one.

A department turns each lapse on for itself and sets how early to warn and how
long to wait (owner decision 2026-12-27). Until it does, nothing here reports
anything. Settings live in ``settings["clearance_lapses"]``.

Nothing is graded here. Each reader consumes the rule the rest of the app
already uses: training requirements from ``grade_org_members``, screenings
from ``MedicalScreeningService.duty_items``, meetings from
``MembershipTierService`` and dues from ``dues_terms`` (CLAUDE.md pitfall #29).
What happens to a lapse once it is found is ``clearance_watch.py``.
"""

from __future__ import annotations

import enum
import hashlib
import hmac
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any, Dict, FrozenSet, List, Mapping, Optional, Sequence, Set, Tuple

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import get_encryption_salt
from app.models.finance import DuesSchedule, MemberDues
from app.models.training import (
    RequirementType,
    TrainingRequirement,
    TrainingStatus,
)
from app.models.user import Organization, User
from app.services.clearance_policy import LAPSE_SETTINGS_KEY
from app.services.dues_terms import OWING_STATUSES
from app.services.medical_screening_service import MedicalScreeningService
from app.services.membership_tier_service import MembershipTierService
from app.services.organization_service import OrganizationService
from app.services.training_compliance import (
    UNGRADED_STATUSES,
    RequirementEvaluation,
    grade_org_members,
)
from app.utils.org_timezone import local_date, scheduling_timezone

SETTINGS_KEY = LAPSE_SETTINGS_KEY
#: What the cause of a training requirement's lapse starts with.
REQUIREMENT_CAUSE = "requirement:"
#: What the cause of a screening lapse starts with.
SCREENING_CAUSE = "screening:"


class LapseKind(str, enum.Enum):
    CERTIFICATION = "certification"
    TRAINING = "training"
    ACTIVITY = "activity"
    PHYSICAL = "physical"
    MEETINGS = "meetings"
    DUES = "dues"


#: The module each lapse is read from; it is ignored while that module is off.
KIND_MODULES: Dict[LapseKind, str] = {
    LapseKind.CERTIFICATION: "training",
    LapseKind.TRAINING: "training",
    LapseKind.ACTIVITY: "training",
    LapseKind.PHYSICAL: "medical_screening",
    LapseKind.MEETINGS: "minutes",
    LapseKind.DUES: "finance",
}

_ACTIVITY_TYPES = frozenset(
    {
        RequirementType.SHIFTS,
        RequirementType.CALLS,
        RequirementType.EVALUATED_SHIFTS,
        RequirementType.EVALUATED_CALLS,
        RequirementType.TRANSPORTS,
        RequirementType.REFUSALS,
    }
)

REQUIREMENT_KINDS = frozenset(
    {LapseKind.CERTIFICATION, LapseKind.TRAINING, LapseKind.ACTIVITY}
)

MAX_DAYS = 365
DEFAULT_MINIMUM_NOTICE_DAYS = 14
#: How near the meeting limit, in percentage points, a member is warned.
MEETING_MARGIN_POINTS = 10

#: (days before, days after) each lapse starts with. A screening requirement
#: has its own grace period, so its second number is fixed at none.
DEFAULT_DAYS: Dict[LapseKind, Tuple[int, int]] = {
    LapseKind.CERTIFICATION: (90, 0),
    LapseKind.TRAINING: (30, 30),
    LapseKind.ACTIVITY: (30, 30),
    LapseKind.PHYSICAL: (90, 0),
    LapseKind.MEETINGS: (0, 30),
    LapseKind.DUES: (7, 60),
}


def requirement_kind(requirement_type: RequirementType) -> LapseKind:
    """Which of the three requirement lapses a training requirement is."""
    if requirement_type == RequirementType.CERTIFICATION:
        return LapseKind.CERTIFICATION
    if requirement_type in _ACTIVITY_TYPES:
        return LapseKind.ACTIVITY
    return LapseKind.TRAINING


def _days(value: Any, default: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        return default
    return value if 0 <= value <= MAX_DAYS else default


@dataclass(frozen=True)
class LapseRule:
    enabled: bool = False
    warn_days: int = 0
    grace_days: int = 0
    #: Training requirements the department picked; only for the three kinds
    #: read from them.
    requirement_ids: FrozenSet[str] = frozenset()


@dataclass(frozen=True)
class LapseSettings:
    minimum_notice_days: int = DEFAULT_MINIMUM_NOTICE_DAYS
    #: Clear a member as soon as what held them is fixed, instead of asking
    #: an officer to confirm it.
    automatic_return: bool = False
    rules: Mapping[LapseKind, LapseRule] = field(
        default_factory=lambda: {
            kind: LapseRule(warn_days=warn, grace_days=grace)
            for kind, (warn, grace) in DEFAULT_DAYS.items()
        }
    )
    meetings_min_pct: int = 50
    meetings_months: int = 12

    @classmethod
    def from_settings(cls, settings: Optional[Mapping[str, Any]]) -> "LapseSettings":
        """Read the stored section. It is free-form JSON, and one bad value
        must cost that value alone, not a department's whole run."""
        section = settings.get(SETTINGS_KEY) if isinstance(settings, Mapping) else None
        section = section if isinstance(section, Mapping) else {}
        rules = {}
        for kind, (warn, grace) in DEFAULT_DAYS.items():
            stored = section.get(kind.value)
            stored = stored if isinstance(stored, Mapping) else {}
            ids = stored.get("requirement_ids")
            rules[kind] = LapseRule(
                enabled=stored.get("enabled") is True,
                warn_days=_days(stored.get("warn_days"), warn),
                grace_days=(
                    0
                    if kind is LapseKind.PHYSICAL
                    else _days(stored.get("grace_days"), grace)
                ),
                requirement_ids=frozenset(
                    str(i) for i in (ids if isinstance(ids, list) else []) if i
                ),
            )
        meetings = section.get(LapseKind.MEETINGS.value)
        meetings = meetings if isinstance(meetings, Mapping) else {}
        pct = _days(meetings.get("min_pct"), 50)
        months = _days(meetings.get("months"), 12)
        return cls(
            minimum_notice_days=_days(
                section.get("minimum_notice_days"), DEFAULT_MINIMUM_NOTICE_DAYS
            ),
            automatic_return=section.get("automatic_return") is True,
            rules=rules,
            meetings_min_pct=pct if 1 <= pct <= 100 else 50,
            meetings_months=months if 1 <= months <= 36 else 12,
        )


@dataclass(frozen=True)
class Lapse:
    """One thing a member is about to lose, or has lost."""

    kind: LapseKind
    #: Stored on the hold, so one lapse is one row. At most 64 characters.
    cause: str
    #: What it is, to the member.
    label: str
    lapsed: bool
    #: The last day it was, or will be, good. None when nothing dates it.
    good_through: Optional[date] = None
    #: The date that tells one period from the next, where ``good_through``
    #: moves within one: a screening is good for longer once its own grace
    #: period begins, which is not a new screening falling due.
    dated: Optional[date] = None

    @property
    def period_end(self) -> Optional[date]:
        return self.dated or self.good_through


@dataclass
class LapseReport:
    #: The (member, cause) pairs being watched. A hold about anything else is
    #: left alone: turning a lapse off, or no longer asking one member for a
    #: requirement, does not mean anyone fixed it.
    watched: Set[Tuple[str, str]] = field(default_factory=set)
    by_member: Dict[str, List[Lapse]] = field(default_factory=lambda: defaultdict(list))


def requirement_cause(requirement_id: Any) -> str:
    return f"{REQUIREMENT_CAUSE}{requirement_id}"


def screening_cause(user_id: Any, requirement_id: Any) -> str:
    """A token for the screening, never its id.

    ``staffing_holds.cause`` is readable in the database, and an id there
    would say which member missed which screening: the link
    ``screening_records.requirement_id`` is encrypted to hide. Keyed with the
    installation's salt because a key rotation leaves that alone, so an open
    lapse still matches afterwards, and per member so that two members'
    tokens cannot be matched with each other.
    """
    token = hmac.new(
        get_encryption_salt(),
        f"clearance-screening:{user_id}:{requirement_id}".encode(),
        hashlib.sha256,
    ).hexdigest()
    return f"{SCREENING_CAUSE}{token[:48]}"


async def assert_lapse_requirements(
    db: AsyncSession, org_id: str, picked: Mapping[LapseKind, Sequence[str]]
) -> None:
    """Refuse a requirement that is not this department's, or that is picked
    under a lapse of another kind, where the daily run would never read it."""
    wanted = {str(i) for ids in picked.values() for i in ids}
    if not wanted:
        return
    rows = await db.execute(
        select(TrainingRequirement.id, TrainingRequirement.requirement_type).where(
            TrainingRequirement.organization_id == org_id,
            TrainingRequirement.id.in_(wanted),
        )
    )
    kinds = {str(i): requirement_kind(kind) for i, kind in rows.all()}
    for kind, ids in picked.items():
        for requirement_id in ids:
            if kinds.get(str(requirement_id)) is not kind:
                raise ValueError(
                    "One of the training requirements picked is no longer "
                    "available. Reload the page and choose again."
                )


def _iso(value: Optional[str]) -> Optional[date]:
    return date.fromisoformat(value[:10]) if value else None


async def find_lapses(
    db: AsyncSession,
    org: Organization,
    members: Sequence[User],
    settings: LapseSettings,
    today: date,
    *,
    ended_periods: Mapping[Tuple[str, str], date],
) -> LapseReport:
    """What each of *members* is about to lose or has lost.

    ``ended_periods`` maps (member, cause) to the end of a requirement period
    the member was already warned about. Once a year or quarter ends, the
    grader describes the new one, in which the member has simply not started,
    so an unmet period would otherwise look repaired the morning after.
    """
    modules = await OrganizationService(db).get_enabled_modules(str(org.id))
    on = {
        kind: rule
        for kind, rule in settings.rules.items()
        if rule.enabled and KIND_MODULES[kind] in modules.enabled_modules
    }
    report = LapseReport()
    if not on or not members:
        return report
    ids = {str(member.id) for member in members}
    if REQUIREMENT_KINDS & on.keys():
        await _requirements(db, org, ids, on, today, ended_periods, report)
    if LapseKind.PHYSICAL in on:
        await _physicals(db, org, ids, on[LapseKind.PHYSICAL], today, report)
    if LapseKind.MEETINGS in on:
        await _meetings(db, org, ids, settings, report)
    if LapseKind.DUES in on:
        await _dues(db, org, ids, on[LapseKind.DUES], today, report)
    return report


async def _requirements(
    db: AsyncSession,
    org: Organization,
    ids: Set[str],
    on: Mapping[LapseKind, LapseRule],
    today: date,
    ended_periods: Mapping[Tuple[str, str], date],
    report: LapseReport,
) -> None:
    from app.services.compliance_member_notices import is_rolling, requirement_deadline

    org_id = str(org.id)
    picked = {
        requirement_id: kind
        for kind in REQUIREMENT_KINDS & on.keys()
        for requirement_id in on[kind].requirement_ids
    }
    if not picked:
        return
    graded = await grade_org_members(db, org_id, today)
    met_now: Set[Tuple[str, str]] = set()
    periodic: Dict[Tuple[str, str], _Period] = {}
    for member in graded:
        user_id = str(member.member.id)
        if user_id not in ids:
            continue
        for req, ev in member.evaluations:
            kind = picked.get(str(req.id))
            # Picked under one kind and since changed to another: the
            # department has to choose again, not have it guessed.
            if kind is None or requirement_kind(req.requirement_type) is not kind:
                continue
            cause = requirement_cause(req.id)
            # A card's date is its own, and a rolling window has no end:
            # neither has a period that could close behind the member. A card
            # they never had falls due with its period, as anything else does.
            has_own_date = kind is LapseKind.CERTIFICATION and ev.expiry_date
            if not has_own_date and not is_rolling(req):
                periodic[(user_id, cause)] = _Period.of(ev, today)
            # Read from the member's own grading, so one that was deleted,
            # switched off, or is no longer asked of them is not watched.
            report.watched.add((user_id, cause))
            warn_until = today + timedelta(days=on[kind].warn_days)
            if ev.status == TrainingStatus.COMPLETED.value:
                met_now.add((user_id, cause))
                # Not only a certification: a skills evaluation or two-year
                # hours can be ended by the date on a record as well.
                expires = _iso(ev.good_until)
                if expires and expires <= warn_until:
                    report.by_member[user_id].append(
                        Lapse(kind, cause, req.name, False, expires)
                    )
                continue
            deadline = requirement_deadline(req, ev, today)
            if deadline is not None:
                if deadline <= warn_until:
                    report.by_member[user_id].append(
                        Lapse(kind, cause, req.name, False, deadline)
                    )
                continue
            if ev.status in UNGRADED_STATUSES:
                continue
            report.by_member[user_id].append(
                Lapse(kind, cause, req.name, True, _iso(ev.expiry_date))
            )
    await _ended_periods(
        db, org_id, picked, periodic, met_now, ended_periods, today, report
    )


@dataclass(frozen=True)
class _Period:
    """What the period a requirement is graded over now says about earlier ones."""

    #: The last day of the period before it.
    previous_end: Optional[date]
    #: The requirement leaves the current month out, so it is graded as of the
    #: end of the month before.
    month_left_out: bool

    @classmethod
    def of(cls, ev: RequirementEvaluation, today: date) -> "_Period":
        start = _iso(ev.window_start)
        as_of = _iso(ev.as_of)
        return cls(
            previous_end=start - timedelta(days=1) if start else None,
            month_left_out=as_of is not None and as_of < today,
        )

    def graded_on(self, last_day: date) -> date:
        """The day to grade on for a period that ended *last_day* to count in
        full. With the current month left out, its last month only counts
        from the first of the next."""
        if not self.month_left_out:
            return last_day
        return (last_day.replace(day=1) + timedelta(days=31)).replace(day=1)


async def _ended_periods(
    db: AsyncSession,
    org_id: str,
    picked: Mapping[str, LapseKind],
    periodic: Mapping[Tuple[str, str], _Period],
    met_now: Set[Tuple[str, str]],
    ended_periods: Mapping[Tuple[str, str], date],
    today: date,
    report: LapseReport,
) -> None:
    """Keep a period the member did not finish open until they make it up.

    Graded again as it ended, so hours entered late still count. Finishing a
    later period makes it up as well: the current one, or the last one to end,
    so that what a member made up in February is not undone on March 1.
    """
    missed: Dict[Tuple[str, str], date] = {}
    days: Set[date] = set()
    for key, last_day in ended_periods.items():
        period = periodic.get(key)
        if period is None or key in met_now:
            continue
        # The month it ended in may not have closed yet for one graded late.
        if last_day >= today or period.graded_on(last_day) > today:
            continue
        missed[key] = last_day
        days.add(period.graded_on(last_day))
        if period.previous_end is not None and period.previous_end > last_day:
            days.add(period.graded_on(period.previous_end))
    met: Set[Tuple[Tuple[str, str], date]] = set()
    unmet: Dict[Tuple[Tuple[str, str], date], TrainingRequirement] = {}
    for day in sorted(days):
        for member in await grade_org_members(db, org_id, day):
            for req, ev in member.evaluations:
                key = (str(member.member.id), requirement_cause(req.id))
                if key not in missed:
                    continue
                if ev.status == TrainingStatus.COMPLETED.value:
                    met.add((key, day))
                elif (
                    ev.status not in UNGRADED_STATUSES
                    # The last day an existing member had to catch up, and
                    # they did not. The next day they are given the year's end.
                    or _iso(ev.catch_up_deadline) == day
                ):
                    unmet[(key, day)] = req
    for key, last_day in missed.items():
        period = periodic[key]
        missed_req = unmet.get((key, period.graded_on(last_day)))
        if missed_req is None:
            continue
        later = period.previous_end
        if (
            later is not None
            and later > last_day
            and (key, period.graded_on(later)) in met
        ):
            continue
        user_id, cause = key
        found = report.by_member[user_id]
        found[:] = [lapse for lapse in found if lapse.cause != cause]
        found.append(
            Lapse(picked[str(missed_req.id)], cause, missed_req.name, True, last_day)
        )


async def _physicals(
    db: AsyncSession,
    org: Organization,
    ids: Set[str],
    rule: LapseRule,
    today: date,
    report: LapseReport,
) -> None:
    """Screenings marked required for duty. Their own grace period is already
    inside the answer: a member in it is still compliant."""
    items = await MedicalScreeningService(db).duty_items(str(org.id), ids, today)
    for user_id, graded in items.items():
        for item in graded:
            cause = screening_cause(user_id, item.requirement_id)
            report.watched.add((user_id, cause))
            due = item.expiration_date
            if not item.is_compliant:
                report.by_member[user_id].append(
                    Lapse(LapseKind.PHYSICAL, cause, item.requirement_name, True, due)
                )
            elif due is not None and due <= today + timedelta(days=rule.warn_days):
                report.by_member[user_id].append(
                    Lapse(
                        LapseKind.PHYSICAL,
                        cause,
                        item.requirement_name,
                        False,
                        item.grace_period_ends or due,
                        dated=due,
                    )
                )


async def _meetings(
    db: AsyncSession,
    org: Organization,
    ids: Set[str],
    settings: LapseSettings,
    report: LapseReport,
) -> None:
    cause = LapseKind.MEETINGS.value
    report.watched.update((user_id, cause) for user_id in ids)
    tiers = MembershipTierService(db)
    for user_id in ids:
        pct = await tiers.get_meeting_attendance_pct(
            user_id, str(org.id), settings.meetings_months
        )
        if pct < settings.meetings_min_pct + MEETING_MARGIN_POINTS and pct < 100:
            label = (
                f"Meeting attendance: {pct:.0f}% over the last "
                f"{settings.meetings_months} months, and your department asks "
                f"for {settings.meetings_min_pct}%"
            )
            report.by_member[user_id].append(
                Lapse(LapseKind.MEETINGS, cause, label, pct < settings.meetings_min_pct)
            )


async def _dues(
    db: AsyncSession,
    org: Organization,
    ids: Set[str],
    rule: LapseRule,
    today: date,
    report: LapseReport,
) -> None:
    """One lapse however many bills are unpaid, dated by the oldest."""
    cause = LapseKind.DUES.value
    report.watched.update((user_id, cause) for user_id in ids)
    zone = scheduling_timezone(org)
    rows = await db.execute(
        select(MemberDues.user_id, MemberDues.due_date)
        .join(DuesSchedule, DuesSchedule.id == MemberDues.dues_schedule_id)
        .where(
            MemberDues.organization_id == str(org.id),
            DuesSchedule.organization_id == str(org.id),
            MemberDues.user_id.in_(ids),
            MemberDues.status.in_(OWING_STATUSES),
            MemberDues.amount_paid < MemberDues.amount_due,
        )
    )
    oldest: Dict[str, date] = {}
    for user_id, due_date in rows.all():
        due = local_date(due_date, zone)
        oldest[str(user_id)] = min(due, oldest.get(str(user_id), due))
    for user_id, due in oldest.items():
        if due <= today + timedelta(days=rule.warn_days):
            report.by_member[user_id].append(
                Lapse(LapseKind.DUES, cause, "Membership dues", due < today, due)
            )
