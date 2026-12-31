"""
Medical Screening Service

Business logic for managing medical screening requirements,
records, and compliance tracking.
"""

import re
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Dict, Iterable, List, NamedTuple, Optional, Sequence, Set, Tuple

from dateutil.relativedelta import relativedelta
from sqlalchemy import ColumnElement, Select, and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import generate_uuid
from app.models.medical_screening import (
    ScreeningBillingCadence,
    ScreeningCharge,
    ScreeningChargePayer,
    ScreeningDueBasis,
    ScreeningInvoice,
    ScreeningRecord,
    ScreeningRequirement,
    ScreeningStatus,
)
from app.models.membership_pipeline import ProspectiveMember, ProspectStatus
from app.models.user import Position, User, UserStatus
from app.schemas.medical_screening import (
    ComplianceItem,
    ComplianceRoster,
    ComplianceRosterRow,
    ComplianceSummary,
    DutyClearanceState,
    ExpiringScreening,
    MyComplianceSummary,
    ScreeningAppliesTo,
    ScreeningChargeUpdate,
    ScreeningPosition,
    ScreeningPositionCost,
    ScreeningRecordCreate,
    ScreeningRecordUpdate,
    ScreeningRequirementCreate,
    ScreeningRequirementResponse,
    ScreeningRequirementUpdate,
    ScreeningSubject,
    ScreeningSubjects,
)
from app.services.screening_costs import (
    PositionCost,
    position_costs_for_storage,
    stored_position_costs,
)
from app.services.screening_due_rule import (
    due_basis,
    hard_limit_day,
    longest_entry_gap,
    next_due,
    positive_months,
    settle_due_rule,
    settle_hard_limit,
)
from app.services.screening_invoice_service import frozen_by_paid_invoice
from app.services.screening_member_view import get_member_view
from app.utils.held_positions import member_holds_position
from app.utils.member_names import format_display_name
from app.utils.model_updates import apply_updates
from app.utils.org_scoping import assert_in_org
from app.utils.org_timezone import resolve_org_today

_RECORD_SCAN_BATCH_SIZE = 256


class PositionScopeError(ValueError):
    """A position a requirement cannot be limited to.

    A ``ValueError`` so any caller that handles those still does; the
    requirement endpoints answer it as a 422 on ``applies_to_roles``.
    """


class _PositionLookup(NamedTuple):
    """One department's positions, and the ways text can name them.

    ``names`` and ``slugs`` go from id to value; the rest go from a spelling
    to the ids answering to it: the exact name (case-folded), the name key and
    the slug key (:func:`_role_key`).
    """

    names: Dict[str, str]
    slugs: Dict[str, str]
    by_exact: Dict[str, Set[str]]
    by_name: Dict[str, Set[str]]
    by_slug: Dict[str, Set[str]]

    def named(self, text: str) -> Set[str]:
        """The ids ``text`` could mean; more than one when it is ambiguous.

        The name as typed beats the name with separators folded ("EMT-B" and
        "EMT B" can both exist), and a name beats a slug: a renamed position
        keeps its old slug, and a new position may since have taken its old
        name.
        """
        key = _role_key(text)
        return (
            self.by_exact.get(text.strip().casefold())
            or self.by_name.get(key)
            or self.by_slug.get(key)
            or set()
        )

    def scoped_to(self, stored: str) -> Set[str]:
        """The ids one ``applies_to_roles`` entry means.

        An exact slug is what the form saves and is unique in a department, so
        it settles the question before any name is compared.
        """
        exact = {row_id for row_id, slug in self.slugs.items() if slug == stored}
        return exact or self.named(stored)


class PositionCostError(ValueError):
    """A position price the department cannot use, naming which entry.

    A ``ValueError`` so any caller that handles those still does; the
    requirement endpoints answer it as a 422 on ``position_costs.<index>`` so
    the form flags the row and an edit saves its other fields.
    """

    def __init__(self, index: int, message: str) -> None:
        super().__init__(message)
        self.index = index


def _page(query: Select, skip: int, limit: Optional[int]) -> Select:
    """Apply OFFSET/LIMIT to a list query; ``limit=None`` leaves it unbounded."""
    if skip:
        query = query.offset(skip)
    if limit is not None:
        query = query.limit(limit)
    return query


# Members a screening can be recorded for: everyone still on the roster,
# including a member on leave or suspended — a return-to-duty physical is
# exactly the record those two statuses need. Former members are left out.
_SCREENABLE_MEMBER_STATUSES = (
    UserStatus.ACTIVE,
    UserStatus.PROBATIONARY,
    UserStatus.LEAVE,
    UserStatus.SUSPENDED,
)
# Prospects still in the pipeline. An approved prospect becomes a member and
# is screened as one from then on.
_SCREENABLE_PROSPECT_STATUSES = (ProspectStatus.ACTIVE, ProspectStatus.ON_HOLD)


def _is_self(actor_id: Optional[str], subject_user_id: Optional[str]) -> bool:
    """Whether the person writing a record is the member it is about."""
    return bool(actor_id) and str(actor_id) == str(subject_user_id or "")


def _role_key(value: str) -> str:
    """A position name or slug in the one spelling they are compared by.

    "Safety Officer" is the name and ``safety_officer`` the slug of the same
    position; an officer typing either, in any case, means it.
    """
    return " ".join(re.split(r"[\s_\-]+", value.strip().casefold())).strip()


def _requirement_roles(requirement: ScreeningRequirement) -> Set[str]:
    """The positions a requirement is scoped to; empty when it is not scoped.

    ``applies_to_roles`` is unvalidated JSON, so anything that is not a list of
    non-blank strings reads as "not scoped". That is the safe direction for a
    medical-compliance check: a malformed value grades the requirement for
    everyone rather than silently dropping a screening from a member who owes
    it. A blank list, the default, is the same: the requirement applies to all.
    """
    roles = getattr(requirement, "applies_to_roles", None)
    if not isinstance(roles, (list, tuple)):
        return set()
    return {key for role in roles if isinstance(role, str) and (key := _role_key(role))}


def _named_scope(
    requirement: ScreeningRequirement, positions: _PositionLookup
) -> List[ScreeningAppliesTo]:
    """The positions a requirement is limited to, as they are named now.

    An entry that answers to no position is kept and flagged: it is why the
    requirement reaches fewer members than its list suggests.
    """
    stored = requirement.applies_to_roles
    if not isinstance(stored, (list, tuple)):
        return []
    scope: Dict[str, ScreeningAppliesTo] = {}
    for entry in stored:
        if not isinstance(entry, str) or not _role_key(entry):
            continue
        matches = positions.scoped_to(entry)
        for row_id in sorted(matches, key=lambda i: positions.names[i]):
            slug = positions.slugs[row_id]
            scope.setdefault(
                slug, ScreeningAppliesTo(slug=slug, name=positions.names[row_id])
            )
        if not matches:
            scope.setdefault(
                entry, ScreeningAppliesTo(slug=entry, name=entry, removed=True)
            )
    return list(scope.values())


def _applicable_requirements(
    requirements: List[ScreeningRequirement],
    held_positions: Optional[Set[str]],
) -> List[ScreeningRequirement]:
    """The requirements a subject is graded on.

    ``held_positions`` is the subject's position names and slugs run through
    :func:`_role_key`. ``None`` means the subject holds no positions at all (a
    prospect), and such a subject is graded on every requirement: a role-scoped
    requirement cannot be shown not to apply to someone who has no role yet, and
    the pipeline gate that screening feeds should not quietly lose a screening.
    """
    if held_positions is None:
        return requirements
    applicable = []
    for requirement in requirements:
        roles = _requirement_roles(requirement)
        if not roles or roles & held_positions:
            applicable.append(requirement)
    return applicable


# The statuses that satisfy a requirement. One definition for both halves of
# "expiring soon": `_grade` counts a satisfying screening about to lapse, and
# `get_expiring_soon` lists the same screenings, so a waiver that is about to
# run out is both counted and listed (MS2-7). Edit here, never at one caller.
_SATISFYING_STATUSES = (
    ScreeningStatus.PASSED.value,
    ScreeningStatus.COMPLETED.value,
    ScreeningStatus.WAIVED.value,
)

# The statuses that decide a requirement: a result. The latest of these wins,
# so a failure revokes an earlier pass until a later pass, completion or waiver
# supersedes it (W71b-1, owner decision 2026-11-02). Scheduled, pending review
# and expired records carry no result and decide nothing either way.
_DECIDING_STATUSES = _SATISFYING_STATUSES + (ScreeningStatus.FAILED.value,)


def _subject_key(record: ScreeningRecord) -> Tuple[str, str]:
    """Whose record this is: the member when it names one, else the prospect.

    A record carried across a prospect's transfer names both and belongs to
    the member (W71b-2).
    """
    if record.user_id:
        return ("user", str(record.user_id))
    return ("prospect", str(record.prospect_id or ""))


def _by_subject_and_requirement(
    records: Iterable[ScreeningRecord],
) -> Dict[Tuple[Tuple[str, str], str], List[ScreeningRecord]]:
    """Linked records by whose they are and what they count toward."""
    grouped: Dict[Tuple[Tuple[str, str], str], List[ScreeningRecord]] = {}
    for record in records:
        if record.requirement_id is not None:
            key = (_subject_key(record), str(record.requirement_id))
            grouped.setdefault(key, []).append(record)
    return grouped


def _in_effect(record: ScreeningRecord, day: date) -> bool:
    """Whether a result has taken effect by ``day``.

    A result dated after ``day`` has not happened yet as of that day, so it
    neither clears a member nor supersedes the result before it: an officer
    who saves next week's pass today must not clear the member today. An
    undated result keeps counting as it always has (it ranks lowest).
    """
    return record.completed_date is None or record.completed_date <= day


def _grace_days(requirement: Optional[ScreeningRequirement]) -> int:
    """The requirement's grace period in days; never negative.

    The schema refuses a negative value, but the column is a plain int and a
    row written another way must not move a due date *earlier*.
    """
    days = requirement.grace_period_days if requirement is not None else None
    return days if isinstance(days, int) and days > 0 else 0


class ScreeningDeadline(NamedTuple):
    """When a satisfying record falls due and when it stops counting.

    ``due`` is the record's expiration date, or the one its requirement
    derives (``from_frequency``). ``lapses_on`` is the last day it still
    counts: ``due`` plus the requirement's ``grace_period_days`` (MS-16, owner
    decision 2026-11-01: a member is compliant during the grace period). All
    are ``None``/``False`` for a record that never falls due.

    ``missing_birthday`` says why ``due`` is None: the requirement is due by
    birth month and there is no birthday on file. ``held_from`` is the date
    the requirement would give, when ``due`` was brought forward because the
    Chief has not allowed the longer gap.

    ``limit_on`` is the last day the requirement's hard limit allows, and has
    already cut ``due`` and ``lapses_on`` short; ``due_before_limit`` is what
    ``due`` was without it.
    """

    due: Optional[date]
    from_frequency: bool
    lapses_on: Optional[date]
    missing_birthday: bool = False
    held_from: Optional[date] = None
    limit_on: Optional[date] = None
    due_before_limit: Optional[date] = None

    def is_compliant(self, today: date) -> bool:
        return self.lapses_on is None or self.lapses_on >= today

    def in_grace(self, today: date) -> bool:
        """Past its due date, still inside the grace period."""
        return self.due is not None and self.due < today and self.is_compliant(today)


_NO_DEADLINE = ScreeningDeadline(None, False, None)


def is_entry_screening(record: ScreeningRecord) -> bool:
    """Whether a member's record is the screening they had as an applicant."""
    return bool(record.prospect_id and record.user_id)


def screening_deadline(
    record: ScreeningRecord,
    requirement: Optional[ScreeningRequirement],
    birth_month: Optional[int] = None,
) -> ScreeningDeadline:
    """The one due-date rule for a record graded against its requirement.

    Used by ``_grade`` (summary, roster, dashboard counts, admin hub) and by
    ``get_expiring_soon`` (the expiring list, and the MCP tool built on it), so
    no two screens can disagree about when a screening is due or lapses
    (pitfall #29).

    A record's own expiration date always wins. A record saved without one
    falls due as its requirement says (``next_due``): so long after it was
    completed (W71-1, owner decision), or on the requirement's date or month.
    A record with no completed date, or whose requirement has no frequency,
    never falls due.
    """
    # Dates past the end of the calendar are entered on purpose ("never
    # expires" as 9999-12-31) or by typo (a frequency in the thousands of
    # months). Raised here, one such row returned 500 for the whole
    # department's roster, every member's own dashboard and the reminder run.
    # A due date beyond the calendar never falls due; a grace period that runs
    # past it never lapses.
    held_from: Optional[date] = None
    if record.expiration_date:
        due, from_frequency = record.expiration_date, False
    elif record.completed_date and requirement is not None:
        try:
            answer = next_due(record.completed_date, requirement, birth_month)
            cap = longest_entry_gap(record.completed_date, requirement)
        except (OverflowError, ValueError):
            return _NO_DEADLINE
        if answer.due is None:
            return _NO_DEADLINE._replace(missing_birthday=answer.missing_birthday)
        due, from_frequency = answer.due, True
        if (
            cap is not None
            and due > cap
            and is_entry_screening(record)
            and record.long_gap_approved_at is None
        ):
            due, held_from = cap, due
    else:
        return _NO_DEADLINE
    try:
        lapses_on = due + timedelta(days=_grace_days(requirement))
    except OverflowError:
        lapses_on = date.max
    return ScreeningDeadline(due, from_frequency, lapses_on, held_from=held_from)


def _recency(record: ScreeningRecord) -> Tuple[date, datetime, str]:
    """Sort key for "most recent": completed date, then entry time, then id.

    An undated record ranks lowest; a same-day tie goes to the one entered
    later.
    """
    created = record.created_at or datetime(1, 1, 1, tzinfo=timezone.utc)
    if created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)
    return (record.completed_date or date.min, created, str(record.id))


def _held_to(
    deadline: ScreeningDeadline, limit_on: Optional[date]
) -> ScreeningDeadline:
    """``deadline`` cut short at the hard limit, when there is one."""
    if limit_on is None:
        return deadline
    due, lapses_on, held_from = deadline.due, deadline.lapses_on, deadline.held_from
    capped = limit_on if due is None or due > limit_on else due
    if held_from is not None:
        # The Chief cannot allow a date the limit rules out.
        held_from = min(held_from, limit_on)
        held_from = held_from if held_from > capped else None
    return deadline._replace(
        due=capped,
        held_from=held_from,
        lapses_on=(
            limit_on if lapses_on is None or lapses_on > limit_on else lapses_on
        ),
        limit_on=limit_on,
        due_before_limit=due,
    )


def _sooner(first: Optional[date], second: Optional[date]) -> Optional[date]:
    """The earlier of two dates, either of which may be missing."""
    return min((day for day in (first, second) if day is not None), default=None)


def follow_up_open(record: ScreeningRecord) -> bool:
    """Whether the member still owes something on this record.

    The words stay on the record once the doctor has answered; they are open
    only while there is still an answer to wait for, or a failure to overturn.
    """
    return bool(record.follow_up_needed) and record.status in (
        ScreeningStatus.PENDING_REVIEW.value,
        ScreeningStatus.FAILED.value,
    )


class EntryGap(NamedTuple):
    """An entry screening whose next due date is past the 13-month limit."""

    record: ScreeningRecord
    requirement: ScreeningRequirement
    entry_date: date
    standard_due: date
    extended_due: date


class OpenVisit(NamedTuple):
    """One person's unfinished business with one requirement.

    A visit still ``waiting`` on the doctor, a ``follow_up`` the member still
    owes, or both; the two are usually the same record.
    """

    subject_name: str
    user_id: Optional[str]
    waiting: Optional[ScreeningRecord]
    follow_up: Optional[ScreeningRecord]
    #: The last day they stay compliant while they wait, when the hard limit
    #: is what ends it. None when they are not compliant now or no limit does.
    cleared_until: Optional[date]


class CurrentResult(NamedTuple):
    """Where one person stands on one requirement, from their records.

    ``record`` decides it: the latest result, or a visit still waiting on the
    doctor that counts meanwhile. ``waiting`` is the latest visit no result has
    answered yet, whether it counts or not. ``follow_up`` is the record on
    which the member still owes something.
    """

    record: Optional[ScreeningRecord]
    satisfying: bool
    deadline: ScreeningDeadline
    waiting: Optional[ScreeningRecord]
    follow_up: Optional[ScreeningRecord] = None

    def is_compliant(self, today: date) -> bool:
        return self.satisfying and self.deadline.is_compliant(today)


def current_result(
    records: Iterable[ScreeningRecord],
    requirement: ScreeningRequirement,
    as_of: date,
    birth_month: Optional[int] = None,
) -> CurrentResult:
    """Grade one person's ``records`` against ``requirement`` on ``as_of``.

    The single place a set of records becomes a standing. Records linked to
    another requirement, and ones dated after ``as_of``, are ignored; the
    status is ciphertext since MS-18, so this cannot be SQL.

    * A result (passed, completed, waived or failed) replaces what came before
      it, so a failure revokes an earlier pass at once.
    * A visit waiting on the doctor (pending review) takes over only while the
      one before it still counted on the day of the visit, its grace period
      included (owner decision, 2026-12-22): going on time keeps a member
      compliant until the doctor says otherwise. A visit after the last one
      lapsed, after a failure, or by someone never cleared does not clear them.
    * With a hard limit, nothing outlasts that many months from the last
      physical that ended in clearance: not a waiting visit, a grace period or
      a later expiration date (owner decision, 2026-12-30). A waiver is no
      physical, so it does not restart the clock; it excuses the member for as
      long as it runs. A visit made on time under a waiver waits on the doctor
      like any other, until the later of the waiver's end and that limit.
    """
    linked = [
        r
        for r in records
        if r.requirement_id is not None
        and str(r.requirement_id) == str(requirement.id)
        and _in_effect(r, as_of)
        and (
            r.status in _DECIDING_STATUSES
            or (
                r.status == ScreeningStatus.PENDING_REVIEW.value
                and r.completed_date is not None
            )
        )
    ]
    linked.sort(key=_recency)
    current = CurrentResult(None, False, _NO_DEADLINE, None)
    limited = positive_months(getattr(requirement, "hard_limit_months", None))
    # The last clearance's own limit, and that limit with the waiver in force
    # now, if any: a waiver's extension ends when another result replaces it.
    cleared_limit: Optional[date] = None
    limit_on: Optional[date] = None
    for record in linked:
        follow_up = record if follow_up_open(record) else None
        if record.status in _DECIDING_STATUSES:
            satisfying = record.status in _SATISFYING_STATUSES
            waived = record.status == ScreeningStatus.WAIVED.value
            if satisfying and not waived:
                cleared_limit = hard_limit_day(record.completed_date, requirement)
            limit_on = cleared_limit
            deadline = (
                screening_deadline(record, requirement, birth_month)
                if satisfying
                else _NO_DEADLINE
            )
            if waived and limited:
                # How long a visit after this waiver may wait. Never past the
                # limit of the last clearance, unless the waiver itself runs on.
                runs_to = deadline.lapses_on
                limit_on = (
                    max(runs_to, cleared_limit or runs_to)
                    if runs_to is not None
                    else None
                )
            current = CurrentResult(
                record,
                satisfying,
                # A failed result has no expiration to report, even when a row
                # saved before W71b-7 carries one: a date beside it reads as a
                # clearance.
                (
                    _held_to(deadline, limit_on)
                    if satisfying and not waived
                    else deadline
                ),
                None,
                follow_up,
            )
        elif record.completed_date is not None and current.is_compliant(
            record.completed_date
        ):
            current = CurrentResult(
                record,
                True,
                _held_to(
                    screening_deadline(record, requirement, birth_month), limit_on
                ),
                record,
                follow_up or current.follow_up,
            )
        else:
            current = current._replace(
                waiting=record, follow_up=follow_up or current.follow_up
            )
    return current


#: A satisfying screening due within this many days — or past due and inside
#: its grace period — counts as "expiring soon". Shared by the summary count
#: and the frontend's EXPIRING_SOON_DAYS.
EXPIRING_SOON_DAYS = 30

#: The three answers of :meth:`MedicalScreeningService.duty_clearance`.
DUTY_CLEARED: DutyClearanceState = "cleared"
DUTY_NOT_CLEARED: DutyClearanceState = "not_cleared"
DUTY_NOT_APPLICABLE: DutyClearanceState = "not_applicable"


def _roster_row_matches(row: ComplianceRosterRow, standing: Optional[str]) -> bool:
    if standing == "awaiting_result":
        return row.awaiting_result_count > 0
    if standing == "follow_up":
        return row.follow_up_count > 0
    if standing == "missing_birthday":
        return row.missing_birthday
    return standing is None or row.standing == standing


def _grade(
    requirements: List[ScreeningRequirement],
    records: List[ScreeningRecord],
    today: date,
    birth_month: Optional[int] = None,
) -> Tuple[List[ComplianceItem], int, int, int]:
    """Grade one subject's records against the active requirements.

    The single definition of "compliant" for this module: the per-subject
    summary, the dashboard's own counts and the department roster are all
    built from it, so no screen can grade a member differently from another.
    Returns ``(items, compliant_count, expiring_soon_count,
    self_recorded_count)``.

    A record counts only toward the requirement it is linked to
    (``requirement_id``, owner decision 2026-11-01). Before that it counted
    toward every requirement of its screening type, so one physical satisfied
    two physical requirements with different frequencies; a record linked to
    nothing counts toward nothing.
    """
    items: List[ComplianceItem] = []
    compliant_count = 0
    expiring_soon_count = 0
    self_recorded_count = 0

    for req in requirements:
        current = current_result(records, req, today, birth_month)
        latest, deadline = current.record, current.deadline
        is_compliant = current.is_compliant(today)
        in_grace = current.satisfying and deadline.in_grace(today)
        days_until_exp = (
            (deadline.due - today).days if deadline.due is not None else None
        )
        # `<=` with no lower bound on a compliant item: a screening due
        # **today** is the one most in need of flagging, and one past due but
        # inside its grace period (negative days) still counts as compliant
        # and lapses soon. `get_expiring_soon` lists exactly these; keep the
        # two in step.
        expiring_soon = (
            is_compliant
            and days_until_exp is not None
            and days_until_exp <= EXPIRING_SOON_DAYS
        )
        if expiring_soon:
            expiring_soon_count += 1

        # A visit still waiting is the one an officer acts on next, so the badge
        # speaks of it even when it does not decide the standing.
        named = current.waiting or latest
        self_recorded = bool(named and named.self_recorded)
        if is_compliant:
            compliant_count += 1
            if self_recorded:
                self_recorded_count += 1

        items.append(
            ComplianceItem(
                requirement_id=req.id,
                requirement_name=req.name,
                screening_type=req.screening_type,
                is_compliant=is_compliant,
                last_screening_date=(latest.completed_date if latest else None),
                expiration_date=deadline.due,
                expiration_from_frequency=deadline.from_frequency,
                days_until_expiration=days_until_exp,
                in_grace_period=in_grace,
                expiring_soon=expiring_soon,
                grace_period_ends=deadline.lapses_on if in_grace else None,
                status=latest.status if latest else None,
                self_recorded=self_recorded,
                due_basis=due_basis(req),
                awaiting_result_since=(
                    current.waiting.completed_date if current.waiting else None
                ),
                hard_limit_on=deadline.limit_on if is_compliant else None,
                follow_up_record_id=(
                    str(current.follow_up.id) if current.follow_up else None
                ),
                follow_up_due=(
                    current.follow_up.follow_up_due if current.follow_up else None
                ),
                # Said of the person, not the record: someone never screened
                # needs a birthday on file too.
                missing_birthday=(
                    due_basis(req) == ScreeningDueBasis.BIRTH_MONTH.value
                    and birth_month is None
                ),
                due_without_chief_approval=(
                    deadline.held_from if is_compliant else None
                ),
            )
        )

    return items, compliant_count, expiring_soon_count, self_recorded_count


def visit_cost(
    requirement: ScreeningRequirement, position_ids: Optional[Set[str]]
) -> Optional[Decimal]:
    """What one visit costs for a holder of ``position_ids``; None if unpriced.

    ``position_ids`` is the ids of the positions the member holds, or None for
    an applicant, who holds none and pays the cost per visit. A price is held
    to its position by id, so a renamed position keeps it and a removed one's
    price applies to nobody. A member
    holding several priced positions is charged the highest of them: the
    forecast should not under-budget, and a physical that adds the tests one
    position needs is the dearer one.
    """
    if position_ids:
        matching = [
            price.cost
            for price in stored_position_costs(requirement.position_costs)
            if price.position_id in position_ids
        ]
        if matching:
            return max(matching)
    standard = requirement.standard_cost
    return Decimal(standard).quantize(Decimal("0.01")) if standard is not None else None


#: The furthest ahead :meth:`MedicalScreeningService.expected_visits`
#: projects. Every renewal of every member is built as an object, so the
#: window is what bounds the work; a fiscal year planned from today never
#: needs more, and an end date in year 9999 must not tie up the server.
MAX_FORECAST_YEARS = 3


#: Refusal for a change to a visit a paid clinic invoice covers.
PAID_INVOICE_MESSAGE = (
    "This visit is on a clinic invoice that has been paid, so its date, cost "
    "and payer can no longer change. Ask the treasurer to mark the invoice "
    "open first if it needs correcting."
)


def _unseen_follow_up(record: ScreeningRecord) -> Optional[str]:
    """The follow-up on ``record`` that no page or reminder would ever show.

    Both read it off the requirement's grade, which ignores a record linked to
    no requirement and a waiting visit with no date.
    """
    if not follow_up_open(record) or (
        record.requirement_id
        and (
            record.completed_date is not None
            or record.status != ScreeningStatus.PENDING_REVIEW.value
        )
    ):
        return None
    return record.follow_up_needed


def _check_follow_up(record: ScreeningRecord, unseen_before: Optional[str]) -> None:
    """Refuse follow-up the member could be told of and never find.

    ``unseen_before`` is what was already out of sight: deleting a requirement
    unlinks its records, and one left that way can still be edited.
    """
    if record.follow_up_due is not None and not record.follow_up_needed:
        raise ValueError("Say what follow-up is needed, or clear its date.")
    unseen = _unseen_follow_up(record)
    if unseen is None or unseen == unseen_before:
        return
    if not record.requirement_id:
        raise ValueError(
            "Choose the linked requirement, so the member can see the follow-up."
        )
    raise ValueError("Enter the completed date, so the member can see the follow-up.")


def visit_held_on(record: ScreeningRecord, today: date) -> Optional[date]:
    """The day a record says a paid visit took place, or None if it says none.

    Any outcome but a booking or a waiver is a visit the clinic saw the
    member for -- a failed physical is still billed -- once it has the date
    it happened. The one rule the forecast and the visit's charge both use
    (pitfall #29), so a visit counted as held is a visit that has a charge.

    A result dated after the department's ``today`` has not happened yet,
    as :func:`_in_effect` already holds for compliance: its charge is made,
    and priced, once that day arrives, not when the result is typed in.
    """
    if record.status in (ScreeningStatus.SCHEDULED.value, ScreeningStatus.WAIVED.value):
        return None
    day = record.completed_date
    return day if day is not None and day <= today else None


def _visit_day(
    record: ScreeningRecord, start: date, held_since: Optional[date]
) -> Optional[date]:
    """The day a record stands for a paid visit in the forecast, or None.

    A booking on or after ``start``; or, with ``held_since``, a visit that
    took place from then through ``start`` -- a visit marked done today
    is still to be paid, and its renewal has moved on. A waiver is no visit, and a
    booking left in the past was never kept or never updated.
    """
    if record.status == ScreeningStatus.SCHEDULED.value:
        day = record.scheduled_date
        return day if day is not None and day >= start else None
    if held_since is None:
        return None
    day = visit_held_on(record, start)
    return day if day is not None and held_since <= day else None


class ExpectedVisit(NamedTuple):
    """One screening visit expected on a day, for the cost forecast.

    ``requirement`` is ``None`` for a booking linked to no requirement, and
    ``cost`` is ``None`` for a visit nothing prices (:func:`visit_cost`).
    Deliberately carries no member id, name, position, status or result: the
    forecast is finance's, and finance learns only that a visit will cost
    something (owner decision 2026-12-16).
    """

    requirement: Optional[ScreeningRequirement]
    cost: Optional[Decimal]
    visit_on: date
    booked: bool
    #: How a held visit is billed, from its charge; None to bill as its
    #: requirement does.
    billing_cadence: Optional[str] = None


class MedicalScreeningService:
    """Service for medical screening operations."""

    def __init__(self, db: AsyncSession):
        self.db = db

    # --- Screening Requirements ---

    async def list_requirements(
        self,
        organization_id: str,
        is_active: Optional[bool] = None,
        screening_type: Optional[str] = None,
        skip: int = 0,
        limit: Optional[int] = None,
    ) -> List[ScreeningRequirement]:
        """List screening requirements for an organization.

        ``skip``/``limit`` page in SQL (MS-6) — the endpoint used to load every
        row and slice in Python. ``limit=None`` keeps the full set for internal
        callers such as ``get_compliance_status``, which must grade against
        every active requirement.
        """
        query = select(ScreeningRequirement).where(
            ScreeningRequirement.organization_id == organization_id
        )
        if is_active is not None:
            query = query.where(ScreeningRequirement.is_active == is_active)
        if screening_type:
            query = query.where(ScreeningRequirement.screening_type == screening_type)
        # id breaks ties so two requirements sharing a name cannot swap pages
        # between requests.
        query = query.order_by(ScreeningRequirement.name, ScreeningRequirement.id)
        query = _page(query, skip, limit)
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_requirement(
        self, requirement_id: str, organization_id: str, for_update: bool = False
    ) -> Optional[ScreeningRequirement]:
        """Get a single screening requirement."""
        query = select(ScreeningRequirement).where(
            and_(
                ScreeningRequirement.id == requirement_id,
                ScreeningRequirement.organization_id == organization_id,
            )
        )
        if for_update:
            query = query.with_for_update()
        result = await self.db.execute(query)
        screening_requirement: Optional[ScreeningRequirement] = (
            result.scalar_one_or_none()
        )
        return screening_requirement

    async def _settle_position_costs(
        self,
        organization_id: str,
        entries: Optional[Sequence[ScreeningPositionCost]],
    ) -> Optional[List[dict]]:
        """The stored form of a requirement's position prices.

        Raises :class:`PositionCostError` naming the refused entry. Each
        position must be one the department has, by id, name or slug, and may
        be priced once. A price on a position nobody can hold would never
        apply, and the member it was meant for would be charged the standard
        price instead, with nothing on any screen saying why.

        The price is stored against the position's id with its current name,
        so renaming the position later leaves the price where it was.
        """
        if not entries:
            return None
        positions = await self._position_lookup(organization_id)
        names = positions.names
        seen: Set[str] = set()
        prices: List[PositionCost] = []
        for index, entry in enumerate(entries):
            position_id: Optional[str]
            if entry.position_id:
                # An id is taken as given or not at all: falling back to the
                # name would move a removed position's price onto whichever
                # position took that name since.
                position_id = entry.position_id if entry.position_id in names else None
                if position_id is None:
                    raise PositionCostError(
                        index,
                        f"{entry.position!r} is no longer a position; remove "
                        "this price or choose a current position.",
                    )
            else:
                # Two positions answering alike are a guess this refuses to make.
                matches = positions.named(entry.position)
                if len(matches) > 1:
                    raise PositionCostError(
                        index,
                        f"More than one position answers to {entry.position!r}; "
                        "type the position's full name.",
                    )
                position_id = next(iter(matches), None)
                if position_id is None:
                    raise PositionCostError(
                        index,
                        f"No position named {entry.position!r}; price a "
                        "position the department has.",
                    )
            if position_id in seen:
                raise PositionCostError(
                    index, f"{entry.position!r} is priced more than once."
                )
            seen.add(position_id)
            prices.append(
                PositionCost(
                    names[position_id] or entry.position, entry.cost, position_id
                )
            )
        return position_costs_for_storage(prices)

    async def _settle_applies_to(
        self, organization_id: str, entries: Optional[Sequence[str]]
    ) -> Optional[List[str]]:
        """The stored form of the positions a requirement is limited to.

        Slugs, because a position's slug never changes: a requirement stored
        under a name would stop applying to anyone once the position was
        renamed, and members who owe the screening would read as compliant.
        For the same reason an entry matching no position is refused rather
        than stored. Raises :class:`PositionScopeError`.
        """
        wanted = [entry.strip() for entry in entries or [] if entry.strip()]
        if not wanted:
            return None
        positions = await self._position_lookup(organization_id)
        slugs: List[str] = []
        for entry in wanted:
            matches = positions.scoped_to(entry)
            if not matches:
                raise PositionScopeError(
                    f"No position named {entry!r}; choose a position the "
                    "department has."
                )
            if len(matches) > 1:
                raise PositionScopeError(
                    f"More than one position answers to {entry!r}; use the "
                    "position's full name."
                )
            slug = positions.slugs[next(iter(matches))]
            if slug not in slugs:
                slugs.append(slug)
        return slugs

    async def list_positions(self, organization_id: str) -> List[ScreeningPosition]:
        """The department's positions, by name, for the requirement form."""
        rows = await self.db.execute(
            select(Position.id, Position.name, Position.slug)
            .where(Position.organization_id == organization_id)
            .order_by(Position.name, Position.id)
        )
        return [
            ScreeningPosition(id=str(row_id), name=name, slug=slug)
            for row_id, name, slug in rows.all()
        ]

    async def _position_lookup(self, organization_id: str) -> _PositionLookup:
        rows = await self.db.execute(
            select(Position.id, Position.name, Position.slug).where(
                Position.organization_id == organization_id
            )
        )
        # Name and slug both lead to the position, so "Interior Firefighter"
        # and "interior_ff" are one position priced twice, not two.
        names: Dict[str, str] = {}
        slugs: Dict[str, str] = {}
        by_exact: Dict[str, Set[str]] = {}
        by_name: Dict[str, Set[str]] = {}
        by_slug: Dict[str, Set[str]] = {}
        for row_id, name, slug in rows.all():
            names[str(row_id)] = name or slug or ""
            slugs[str(row_id)] = slug or ""
            if (name or "").strip():
                by_exact.setdefault((name or "").strip().casefold(), set()).add(
                    str(row_id)
                )
            if _role_key(name or ""):
                by_name.setdefault(_role_key(name or ""), set()).add(str(row_id))
            if _role_key(slug or ""):
                by_slug.setdefault(_role_key(slug or ""), set()).add(str(row_id))
        return _PositionLookup(names, slugs, by_exact, by_name, by_slug)

    async def present_requirements(
        self,
        organization_id: str,
        requirements: Sequence[ScreeningRequirement],
    ) -> List[ScreeningRequirementResponse]:
        """Requirements as the API returns them, positions named as they are now.

        A stored price carries the position's name from when it was saved; a
        rename since would otherwise show the old name beside the position's
        id, and a form editing that row would be editing a different position
        from the one it shows. A price whose position is gone is flagged.
        The positions a requirement applies to are named and flagged likewise.
        """
        positions = await self._position_lookup(organization_id)
        names = positions.names
        presented: List[ScreeningRequirementResponse] = []
        for requirement in requirements:
            response = ScreeningRequirementResponse.model_validate(requirement)
            for price in response.position_costs:
                current = names.get(price.position_id or "")
                if current:
                    price.position = current
                else:
                    price.position_removed = True
            response.applies_to_positions = _named_scope(requirement, positions)
            presented.append(response)
        return presented

    async def create_requirement(
        self,
        organization_id: str,
        data: ScreeningRequirementCreate,
    ) -> ScreeningRequirement:
        """Create a new screening requirement.

        Raises ``ValueError`` for a position, or a position price, the
        department cannot use.
        """
        applies_to = await self._settle_applies_to(
            organization_id, data.applies_to_roles
        )
        position_costs = await self._settle_position_costs(
            organization_id, data.position_costs
        )
        due_rule = settle_due_rule(
            data.due_basis, data.due_month, data.due_day, data.frequency_months
        )
        requirement = ScreeningRequirement(
            id=generate_uuid(),
            organization_id=organization_id,
            name=data.name,
            screening_type=data.screening_type,
            description=data.description,
            frequency_months=data.frequency_months,
            **due_rule._asdict(),
            applies_to_roles=applies_to,
            is_active=data.is_active,
            grace_period_days=data.grace_period_days,
            hard_limit_months=settle_hard_limit(
                data.hard_limit_months, data.frequency_months
            ),
            required_for_duty=data.required_for_duty,
            standard_reference=data.standard_reference,
            standard_cost=data.standard_cost,
            position_costs=position_costs,
            billing_cadence=data.billing_cadence,
        )
        self.db.add(requirement)
        await self.db.flush()
        # Server-side `created_at` / `updated_at` stay expired after the flush,
        # and the response_model requires both. Pydantic reads attributes
        # synchronously, so the lazy reload raises MissingGreenlet and the POST
        # 500s on a row it did create.
        await self.db.refresh(requirement)
        return requirement

    async def update_requirement(
        self,
        requirement_id: str,
        organization_id: str,
        data: ScreeningRequirementUpdate,
    ) -> Optional[ScreeningRequirement]:
        """Update a screening requirement."""
        updates = data.model_dump(exclude_unset=True)
        repricing = bool(
            updates.keys() & {"standard_cost", "position_costs", "billing_cadence"}
        )
        # Locked first when the terms change: charging the held visits below
        # locks records, and a record save locks its requirement before its
        # record (_lock_linked_requirement). Taking the requirement after the
        # records here would let the two deadlock.
        requirement = await self.get_requirement(
            requirement_id, organization_id, for_update=repricing
        )
        if not requirement:
            return None
        if repricing:
            # A visit whose day has come but that no one has listed yet has
            # no charge, and would be priced when it gets one. Charge those
            # now, at the terms in force on their day, before the new terms
            # replace them.
            await self.charge_held_visits(organization_id)
        if "position_costs" in updates:
            # Replaced whole, through the same check a create gets.
            updates["position_costs"] = await self._settle_position_costs(
                organization_id, data.position_costs
            )
        if "applies_to_roles" in updates:
            updates["applies_to_roles"] = await self._settle_applies_to(
                organization_id, data.applies_to_roles
            )
        if updates.keys() & {"due_basis", "due_month", "due_day", "frequency_months"}:
            # Checked together with what is stored: a frequency alone can break
            # a due date set earlier.
            updates.update(
                settle_due_rule(
                    updates.get("due_basis") or due_basis(requirement),
                    updates.get("due_month", requirement.due_month),
                    updates.get("due_day", requirement.due_day),
                    updates.get("frequency_months", requirement.frequency_months),
                )._asdict()
            )
        if updates.keys() & {"hard_limit_months", "frequency_months"}:
            settle_hard_limit(
                updates.get("hard_limit_months", requirement.hard_limit_months),
                updates.get("frequency_months", requirement.frequency_months),
            )
        # name and screening_type are NOT NULL columns; an explicit null on
        # either used to reach db.flush() unguarded and 500 as a raw
        # IntegrityError instead of the clean 400 apply_updates raises.
        apply_updates(requirement, updates)
        await self.db.flush()
        # W71: as on create — `onupdate` expires updated_at at the flush, and the
        # response model's lazy read raised MissingGreenlet. The endpoint has
        # already committed, so the officer was told a saved edit had failed.
        await self.db.refresh(requirement)
        return requirement

    async def delete_requirement(
        self, requirement_id: str, organization_id: str
    ) -> bool:
        """Delete a screening requirement, keeping the records filed under it.

        A record is a member's medical history and outlives its requirement:
        its link is cleared, never the record deleted. The link is ciphertext
        since MS-18, so there is no foreign key to do that with ON DELETE SET
        NULL; this does it in code, over this organization's records only,
        matching the decrypted id.
        """
        # Locked so a save linking a record to this requirement cannot commit
        # between the unlink below and the delete (see _lock_linked_requirement).
        requirement = await self.get_requirement(
            requirement_id, organization_id, for_update=True
        )
        if not requirement:
            return False
        await self.unlink_records_from_requirement(str(requirement.id), organization_id)
        await self.db.delete(requirement)
        await self.db.flush()
        return True

    async def unlink_records_from_requirement(
        self, requirement_id: str, organization_id: str
    ) -> int:
        """Clear ``requirement_id`` on this org's records linked to it.

        Returns how many records were unlinked. The records keep everything
        else: type, status, dates and results stay as compliance proof.
        """
        # A locking read: under REPEATABLE READ a plain SELECT answers from the
        # transaction's first snapshot, so a link committed by a save this
        # delete waited on would be missed and left pointing at nothing.
        rows = await self.db.execute(
            select(ScreeningRecord)
            .where(
                ScreeningRecord.organization_id == organization_id,
                ScreeningRecord.requirement_id.isnot(None),
            )
            .with_for_update()
        )
        unlinked = 0
        for record in rows.scalars().all():
            if str(record.requirement_id) == requirement_id:
                record.requirement_id = None
                unlinked += 1
        if unlinked:
            await self.db.flush()
        return unlinked

    # --- Screening Records ---

    async def list_records(
        self,
        organization_id: str,
        user_id: Optional[str] = None,
        prospect_id: Optional[str] = None,
        screening_type: Optional[str] = None,
        status: Optional[str] = None,
        skip: int = 0,
        limit: Optional[int] = None,
    ) -> List[ScreeningRecord]:
        """List screening records with optional filters.

        SQL applies the subject filters and can page directly when neither
        encrypted field is filtered. Otherwise skip/limit count decrypted
        matches, not rows scanned. Internal callers can omit the limit.
        """
        query = select(ScreeningRecord).where(
            ScreeningRecord.organization_id == organization_id
        )
        if user_id:
            query = query.where(ScreeningRecord.user_id == user_id)
        if prospect_id:
            query = query.where(ScreeningRecord.prospect_id == prospect_id)
        # created_at has one-second resolution, so a batch entered together
        # ties on it; id keeps the order stable across page requests.
        query = query.order_by(ScreeningRecord.created_at.desc(), ScreeningRecord.id)
        if not status and not screening_type:
            result = await self.db.execute(_page(query, skip, limit))
            return list(result.scalars().all())

        # MS-18 rules out SQL comparisons and searchable fingerprints for
        # these fields. Decrypt only the candidate fields until the page fills.
        scan = query.with_only_columns(
            ScreeningRecord.id,
            ScreeningRecord.created_at,
            ScreeningRecord.screening_type,
            ScreeningRecord.status,
        ).limit(_RECORD_SCAN_BATCH_SIZE)
        batch_query = scan
        page_ids: List[str] = []
        while limit is None or len(page_ids) < limit:
            batch = (await self.db.execute(batch_query)).all()
            for record_id, _, record_type, record_status in batch:
                if (status and record_status != status) or (
                    screening_type and record_type != screening_type
                ):
                    continue
                if skip:
                    skip -= 1
                    continue
                page_ids.append(record_id)
                if len(page_ids) == limit:
                    break
            if len(page_ids) == limit or len(batch) < _RECORD_SCAN_BATCH_SIZE:
                break

            last_id, last_created_at, _, _ = batch[-1]
            # MySQL sorts NULL timestamps last in DESC order. Within any
            # timestamp (including NULL), the next IDs are greater, not less.
            after = and_(
                ScreeningRecord.created_at == last_created_at,
                ScreeningRecord.id > last_id,
            )
            if last_created_at is not None:
                after = or_(
                    after,
                    ScreeningRecord.created_at < last_created_at,
                    ScreeningRecord.created_at.is_(None),
                )
            batch_query = scan.where(after)

        if not page_ids:
            return []
        result = await self.db.execute(query.where(ScreeningRecord.id.in_(page_ids)))
        return list(result.scalars().all())

    async def count_records(
        self,
        organization_id: str,
        user_id: Optional[str] = None,
        prospect_id: Optional[str] = None,
        screening_type: Optional[str] = None,
        status: Optional[str] = None,
    ) -> int:
        """How many records ``list_records`` finds with the same filters."""
        filters = [ScreeningRecord.organization_id == organization_id]
        if user_id:
            filters.append(ScreeningRecord.user_id == user_id)
        if prospect_id:
            filters.append(ScreeningRecord.prospect_id == prospect_id)
        if not status and not screening_type:
            total = await self.db.scalar(
                select(func.count()).select_from(ScreeningRecord).where(*filters)
            )
            return int(total or 0)
        # Both columns are ciphertext (MS-18), so SQL cannot count a match.
        rows = await self.db.execute(
            select(ScreeningRecord.screening_type, ScreeningRecord.status).where(
                *filters
            )
        )
        return sum(
            1
            for record_type, record_status in rows
            if (not screening_type or record_type == screening_type)
            and (not status or record_status == status)
        )

    async def get_record(
        self, record_id: str, organization_id: str
    ) -> Optional[ScreeningRecord]:
        """Get a single screening record."""
        result = await self.db.execute(
            select(ScreeningRecord).where(
                and_(
                    ScreeningRecord.id == record_id,
                    ScreeningRecord.organization_id == organization_id,
                )
            )
        )
        screening_record: Optional[ScreeningRecord] = result.scalar_one_or_none()
        return screening_record

    async def list_subjects(
        self, organization_id: str, *, include_recorded: bool = False
    ) -> ScreeningSubjects:
        """Members and prospects a new screening record can be filed against.

        Backs the Add Record picker (MS-13). Org-scoped; names only. Bounded by
        the roster and the open pipeline rather than paged, because a picker
        that silently omits someone is worse than a long list.

        ``include_recorded`` adds everyone with a record on file whatever their
        standing now, for the Person filter over the records list: that list
        keeps a withdrawn applicant's or a former member's records.
        """
        member_scope: ColumnElement[bool] = and_(
            User.deleted_at.is_(None), User.status.in_(_SCREENABLE_MEMBER_STATUSES)
        )
        prospect_scope: ColumnElement[bool] = ProspectiveMember.status.in_(
            _SCREENABLE_PROSPECT_STATUSES
        )
        if include_recorded:
            on_file = ScreeningRecord.organization_id == organization_id
            member_scope = or_(
                member_scope,
                User.id.in_(select(ScreeningRecord.user_id).where(on_file)),
            )
            prospect_scope = or_(
                prospect_scope,
                ProspectiveMember.id.in_(
                    select(ScreeningRecord.prospect_id).where(on_file)
                ),
            )
        member_rows = await self.db.execute(
            select(User.id, User.first_name, User.last_name, User.preferred_name)
            .where(
                User.organization_id == organization_id,
                member_scope,
            )
            .order_by(User.last_name, User.first_name, User.id)
        )
        prospect_rows = await self.db.execute(
            select(
                ProspectiveMember.id,
                ProspectiveMember.first_name,
                ProspectiveMember.last_name,
            )
            .where(
                ProspectiveMember.organization_id == organization_id,
                prospect_scope,
            )
            .order_by(
                ProspectiveMember.last_name,
                ProspectiveMember.first_name,
                ProspectiveMember.id,
            )
        )
        return ScreeningSubjects(
            members=[
                ScreeningSubject(
                    id=uid, name=format_display_name(first, last, preferred)
                )
                for uid, first, last, preferred in member_rows.all()
            ],
            prospects=[
                ScreeningSubject(id=pid, name=f"{first or ''} {last or ''}".strip())
                for pid, first, last in prospect_rows.all()
            ],
        )

    async def _lock_linked_requirement(
        self, requirement_id: str, organization_id: str
    ) -> None:
        """Hold the requirement a record is being linked to until commit.

        The link has had no foreign key since MS-18 (it is ciphertext), so the
        database no longer stops a record linking to a requirement deleted in
        the same moment. ``delete_requirement`` locks the same row, so the two
        serialize: the delete waits for this save, then its locking scan sees
        the new link and clears it; or this save waits for the delete and its
        in-org check has already passed, so the lock finds no row and refuses.
        """
        locked = await self.db.execute(
            select(ScreeningRequirement.id)
            .where(
                ScreeningRequirement.id == requirement_id,
                ScreeningRequirement.organization_id == organization_id,
            )
            .with_for_update()
        )
        if locked.scalar_one_or_none() is None:
            raise ValueError("Screening requirement not found")

    async def create_record(
        self,
        organization_id: str,
        data: ScreeningRecordCreate,
        recorded_by: Optional[str] = None,
    ) -> ScreeningRecord:
        """Create a new screening record.

        ``recorded_by`` is the caller; when it is the record's own subject the
        record is marked ``self_recorded`` (MS-7).
        """
        # MS-3 (XC-1): the record is org-stamped from the caller, but its
        # subject/requirement ids come from the client. This record holds PHI,
        # so a foreign user_id doesn't just dangle — it attaches medical
        # screening results to the wrong person. Validate each in-org before
        # persisting; assert_in_org fails closed (ValueError → 400) and no-ops
        # on the ids that weren't supplied.
        await assert_in_org(
            self.db,
            User,
            data.user_id,
            organization_id,
            allow_none=True,
            label="member",
        )
        await assert_in_org(
            self.db,
            ProspectiveMember,
            data.prospect_id,
            organization_id,
            allow_none=True,
            label="prospect",
        )
        await assert_in_org(
            self.db,
            ScreeningRequirement,
            data.requirement_id,
            organization_id,
            allow_none=True,
            label="screening requirement",
        )
        if data.requirement_id:
            await self._lock_linked_requirement(data.requirement_id, organization_id)
        record = ScreeningRecord(
            id=generate_uuid(),
            organization_id=organization_id,
            requirement_id=data.requirement_id,
            user_id=data.user_id,
            prospect_id=data.prospect_id,
            screening_type=data.screening_type,
            status=data.status,
            scheduled_date=data.scheduled_date,
            scheduled_time=data.scheduled_time,
            completed_date=data.completed_date,
            expiration_date=data.expiration_date,
            provider_name=data.provider_name,
            result_summary=data.result_summary,
            result_data=data.result_data,
            notes=data.notes,
            follow_up_needed=data.follow_up_needed,
            follow_up_due=data.follow_up_due,
            self_recorded=_is_self(recorded_by, data.user_id),
        )
        _check_follow_up(record, None)
        self.db.add(record)
        await self.db.flush()
        await self.sync_charge(record)
        # Server-side `created_at` / `updated_at` stay expired after the flush,
        # and the response_model requires both. Pydantic reads attributes
        # synchronously, so the lazy reload raises MissingGreenlet and the POST
        # 500s on a row it did create.
        await self.db.refresh(record)
        return record

    async def update_record(
        self,
        record_id: str,
        organization_id: str,
        data: ScreeningRecordUpdate,
        reviewed_by: Optional[str] = None,
    ) -> Optional[ScreeningRecord]:
        """Update a screening record."""
        record = await self.get_record(record_id, organization_id)
        if not record:
            return None
        # screening_type and status are NOT NULL columns; an explicit null on
        # either used to reach db.flush() unguarded and 500 as a raw
        # IntegrityError instead of the clean 400 apply_updates raises.
        # The notify switches are instructions to the endpoint, not columns.
        changes = data.model_dump(
            exclude_unset=True, exclude={"notify_member", "notify_follow_up"}
        )
        # The link decides which requirement the record satisfies (owner
        # decision 2026-11-01), so an officer can now set or correct it on an
        # existing record — the way to file a record the upgrade could not link
        # unambiguously. Same in-org check as on create (MS-3 / XC-1).
        if changes.get("requirement_id"):
            await assert_in_org(
                self.db,
                ScreeningRequirement,
                changes["requirement_id"],
                organization_id,
                label="screening requirement",
            )
            await self._lock_linked_requirement(
                changes["requirement_id"], organization_id
            )
        linked_before = record.requirement_id
        unseen_before = _unseen_follow_up(record)
        apply_updates(record, changes)
        # Checked on the result, not the request: an update may clear the date
        # and leave a stored time behind, or set a time on a dated record.
        if record.scheduled_time is not None and record.scheduled_date is None:
            raise ValueError("Add the scheduled date for this appointment time.")
        _check_follow_up(record, unseen_before)
        if reviewed_by and data.status in ("passed", "failed", "waived"):
            record.reviewed_by = reviewed_by
            record.reviewed_at = datetime.now(timezone.utc)
        # MS-7: whoever submits the status owns it. The edit form always sends
        # the status, so saving a record — with its result on screen — counts,
        # which is also what lets a colleague's save clear a self-recorded
        # pass. An update that leaves the status out keeps the flag.
        if reviewed_by and "status" in changes:
            record.self_recorded = _is_self(reviewed_by, record.user_id)
        await self.db.flush()
        # The form resends the link on every save, so only a link that
        # actually moved takes a new price.
        await self.sync_charge(
            record, reprice=str(linked_before or "") != str(record.requirement_id or "")
        )
        await self.db.refresh(record)  # see update_requirement (W71)
        return record

    async def try_advance_pipeline_stage(
        self,
        record: ScreeningRecord,
        organization_id: str,
        completed_by: str,
    ) -> bool:
        """Advance a prospect parked on a medical screening stage, if cleared.

        A screening result is the completion evidence a MEDICAL_SCREENING stage
        waits on, but nothing connected the two: an org could tick the stage's
        "auto-advance" box and still watch cleared applicants sit there until
        someone moved them by hand.

        Only a cleared result is evidence, so this mirrors the stage gate's own
        definition (``PASSED``/``COMPLETED``) rather than treating any write as
        progress. The gate still has the final say — it requires *every*
        configured screening to have cleared, so clearing one of three defers
        the advance instead of granting it.

        Call this after the screening write is committed: completing a stage
        commits, and an uncommitted screening row would otherwise ride along.
        """
        if not record.prospect_id:
            return False
        if record.status not in (ScreeningStatus.PASSED, ScreeningStatus.COMPLETED):
            return False

        from app.models.membership_pipeline import PipelineStepType
        from app.services.membership_pipeline_service import (
            MembershipPipelineService,
        )

        screening_type = (
            record.screening_type.value
            if hasattr(record.screening_type, "value")
            else record.screening_type
        )
        return await MembershipPipelineService(self.db).try_auto_advance_current_step(
            prospect_id=str(record.prospect_id),
            organization_id=organization_id,
            step_type=PipelineStepType.MEDICAL_SCREENING,
            trigger="medical screening result",
            completed_by=completed_by,
            action_result={
                "screening_record_id": str(record.id),
                "screening_type": screening_type,
            },
        )

    async def delete_record(self, record_id: str, organization_id: str) -> bool:
        """Delete a screening record.

        Raises ``ValueError`` for a visit a paid clinic invoice covers:
        deleting it would take its cost out of money already spent.
        """
        record = await self.get_record(record_id, organization_id)
        if not record:
            return False
        charge = await self._locked_charge(record)
        if charge is not None and await frozen_by_paid_invoice(self.db, charge):
            raise ValueError(PAID_INVOICE_MESSAGE)
        await self.db.delete(record)
        await self.db.flush()
        return True

    # --- Charges ---

    async def _visit_terms(
        self, record: ScreeningRecord
    ) -> Tuple[Optional[Decimal], ScreeningBillingCadence]:
        """The record's visit price and billing terms at its requirement today.

        A visit linked to no requirement is unpriced and billed per visit, as
        the forecast bills one.
        """
        requirement = (
            await self.get_requirement(
                str(record.requirement_id), record.organization_id
            )
            if record.requirement_id is not None
            else None
        )
        if requirement is None:
            return None, ScreeningBillingCadence.PER_VISIT
        positions: Optional[Set[str]] = None
        if record.user_id:
            positions = (
                await self._position_ids(record.organization_id, str(record.user_id))
            ).get(str(record.user_id), set())
        return visit_cost(requirement, positions), ScreeningBillingCadence(
            getattr(requirement.billing_cadence, "value", requirement.billing_cadence)
        )

    async def _locked_charge(
        self, record: ScreeningRecord
    ) -> Optional[ScreeningCharge]:
        # Lock the record before reading its charge, so two saves of one
        # visit serialize: the second waits, then its locking read sees the
        # charge the first created, rather than inserting a second one into
        # the unique key (pitfall #27's shape: the row counted may not exist
        # yet, so the parent is what is locked).
        # populate_existing reloads the caller's record from the locked row:
        # a save that waited behind one setting the visit back to booked must
        # decide from what that save committed, not from what it read first.
        await self.db.execute(
            select(ScreeningRecord)
            .where(
                ScreeningRecord.id == record.id,
                ScreeningRecord.organization_id == record.organization_id,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        # Invoice before charge: the order the invoice side takes them in
        # (ScreeningInvoiceService.set_charges and marking paid), so a save
        # here and a payment there serialize instead of deadlocking. The
        # invoice is found by a plain read, then share-locked before the
        # charge is.
        charge_filter = (
            ScreeningCharge.screening_record_id == record.id,
            ScreeningCharge.organization_id == record.organization_id,
        )
        invoice_id = (
            await self.db.execute(
                select(ScreeningCharge.invoice_id).where(*charge_filter)
            )
        ).scalar_one_or_none()
        if invoice_id is not None:
            await self.db.execute(
                select(ScreeningInvoice.id)
                .where(
                    ScreeningInvoice.id == invoice_id,
                    ScreeningInvoice.organization_id == record.organization_id,
                )
                .with_for_update(read=True)
            )
        charge = (
            await self.db.execute(
                select(ScreeningCharge)
                .where(*charge_filter)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if charge is not None and charge.invoice_id != invoice_id:
            # Put on (or moved to) an invoice between the two reads. Taking
            # that invoice's lock now would be the deadlocking order.
            raise ValueError(
                "This visit was just matched to a clinic invoice. Save it again."
            )
        return charge

    async def sync_charge(
        self, record: ScreeningRecord, *, reprice: bool = False
    ) -> Optional[ScreeningCharge]:
        """Bring a record's charge in line with the record, after a save.

        A visit that has taken place (:func:`visit_held_on`) has exactly one
        charge, priced when it is first recorded and dated on the visit. A
        record that no longer says a visit happened -- set back to booked, or
        waived -- loses its charge, and the officer's figure with it.
        ``reprice`` takes today's price again, for a record relinked to
        another requirement; otherwise the price stays as first recorded, so
        a later price change does not rewrite what a past visit cost.
        """
        charge = await self._locked_charge(record)
        held_on = visit_held_on(
            record, await resolve_org_today(self.db, record.organization_id)
        )
        if charge is not None and await frozen_by_paid_invoice(self.db, charge):
            # The money is spent: the visit stays as it was paid for.
            terms = await self._visit_terms(record) if reprice else None
            if (
                held_on != charge.visit_date
                or terms is not None
                and (charge.standard_cost, charge.billing_cadence) != terms
            ):
                raise ValueError(PAID_INVOICE_MESSAGE)
            return charge
        if held_on is None:
            if charge is not None:
                await self.db.delete(charge)
                await self.db.flush()
            return None
        if charge is None:
            cost, cadence = await self._visit_terms(record)
            charge = ScreeningCharge(
                id=generate_uuid(),
                organization_id=record.organization_id,
                screening_record_id=record.id,
                visit_date=held_on,
                standard_cost=cost,
                billing_cadence=cadence,
                paid_by=ScreeningChargePayer.DEPARTMENT,
            )
            self.db.add(charge)
        else:
            charge.visit_date = held_on
            if reprice:
                charge.standard_cost, charge.billing_cadence = await self._visit_terms(
                    record
                )
        await self.db.flush()
        await self.db.refresh(charge)
        return charge

    async def charge_held_visits(self, organization_id: str) -> int:
        """Charge visits whose recorded date has arrived since they were saved.

        A result saved with a date still to come has no charge until that
        day (:func:`visit_held_on`), and nothing else revisits it then. The
        invoice screens call this before listing visits, so a visit is there
        to match once its day comes. Idempotent: :meth:`sync_charge` locks the
        record and the charge's unique key holds one charge per visit.

        Looks back a year, which covers any clinic's billing cycle; status is
        ciphertext (MS-18), so a booking or waiver with a date is read and
        passed over in Python. Returns how many charges were made.
        """
        today = await resolve_org_today(self.db, organization_id)
        records = (
            (
                await self.db.execute(
                    select(ScreeningRecord)
                    .outerjoin(
                        ScreeningCharge,
                        ScreeningCharge.screening_record_id == ScreeningRecord.id,
                    )
                    .where(
                        ScreeningRecord.organization_id == organization_id,
                        ScreeningRecord.completed_date.is_not(None),
                        ScreeningRecord.completed_date <= today,
                        ScreeningRecord.completed_date >= today - timedelta(days=366),
                        ScreeningCharge.id.is_(None),
                    )
                )
            )
            .scalars()
            .all()
        )
        made = 0
        for record in records:
            if visit_held_on(record, today) is not None:
                if await self.sync_charge(record) is not None:
                    made += 1
        return made

    async def get_charge(
        self, record_id: str, organization_id: str
    ) -> Optional[ScreeningCharge]:
        """A record's charge, or None when it has none."""
        result = await self.db.execute(
            select(ScreeningCharge).where(
                ScreeningCharge.screening_record_id == record_id,
                ScreeningCharge.organization_id == organization_id,
            )
        )
        return result.scalar_one_or_none()

    async def update_charge(
        self,
        record_id: str,
        organization_id: str,
        data: ScreeningChargeUpdate,
        set_by: str,
    ) -> ScreeningCharge:
        """Set a visit's own cost or who paid for it.

        Raises ``LookupError`` for a record not in the organization and
        ``ValueError`` for one that records no visit yet: until the visit
        has taken place there is nothing to charge.
        """
        record = await self.get_record(record_id, organization_id)
        if record is None:
            raise LookupError("Screening record not found")
        charge = await self._locked_charge(record)
        if charge is None:
            today = await resolve_org_today(self.db, organization_id)
            if visit_held_on(record, today) is None:
                raise ValueError(
                    "A cost can be set once the visit has taken place. "
                    "Save the record with the date it was done, and set the "
                    "cost on or after that day."
                )
            charge = await self.sync_charge(record)
            if charge is None:
                raise ValueError("This visit has no charge to change.")
        changes = data.model_dump(exclude_unset=True)
        if changes.get("paid_by") is not None:
            changes["paid_by"] = ScreeningChargePayer(changes["paid_by"])
        altered = {
            key for key, value in changes.items() if getattr(charge, key) != value
        }
        if altered and await frozen_by_paid_invoice(self.db, charge):
            raise ValueError(PAID_INVOICE_MESSAGE)
        if (
            charge.invoice_id is not None
            and changes.get("paid_by") == ScreeningChargePayer.MEMBER
        ):
            raise ValueError(
                "This visit is on a clinic invoice, so the department paid "
                "for it. Take it off the invoice first if the member paid."
            )
        if "cost_override" in changes and changes["cost_override"] != (
            charge.cost_override
        ):
            charge.override_set_by = set_by
            charge.override_set_at = datetime.now(timezone.utc)
        apply_updates(charge, changes)
        await self.db.flush()
        await self.db.refresh(charge)
        return charge

    # --- Compliance ---

    async def _position_keys(
        self, organization_id: str, user_id: Optional[str] = None
    ) -> Dict[str, Set[str]]:
        """Each member's position names and slugs, as :func:`_role_key` forms.

        Scoped through ``Position.organization_id``, so an id from another
        organization resolves no positions rather than another tenant's. One
        member when ``user_id`` is given, otherwise every assignment in the org.
        """
        query = (
            select(User.id, Position.name, Position.slug)
            .join(Position, member_holds_position())
            .where(
                Position.organization_id == organization_id,
                User.organization_id == organization_id,
            )
        )
        if user_id is not None:
            query = query.where(User.id == str(user_id))

        held: Dict[str, Set[str]] = {}
        for member_id, name, slug in (await self.db.execute(query)).all():
            keys = held.setdefault(str(member_id), set())
            keys.update(
                key for key in (_role_key(name or ""), _role_key(slug or "")) if key
            )
        return held

    async def _position_ids(
        self, organization_id: str, user_id: Optional[str] = None
    ) -> Dict[str, Set[str]]:
        """Each member's position ids, scoped as :meth:`_position_keys` is."""
        query = (
            select(User.id, Position.id)
            .join(Position, member_holds_position())
            .where(
                Position.organization_id == organization_id,
                User.organization_id == organization_id,
            )
        )
        if user_id is not None:
            query = query.where(User.id == str(user_id))
        held: Dict[str, Set[str]] = {}
        for member_id, position_id in (await self.db.execute(query)).all():
            held.setdefault(str(member_id), set()).add(str(position_id))
        return held

    async def _birth_months(
        self,
        organization_id: str,
        requirements: Iterable[ScreeningRequirement],
        subject: Optional[Tuple[str, str]] = None,
    ) -> Dict[Tuple[str, str], int]:
        """The month each person was born in, for birth-month requirements.

        Keyed as :func:`_subject_key`; one person when ``subject`` is given.
        Empty when no requirement asks, so a birthday is never decrypted for
        nothing, and only the month leaves this method.
        """
        if not any(
            due_basis(r) == ScreeningDueBasis.BIRTH_MONTH.value for r in requirements
        ):
            return {}
        months: Dict[Tuple[str, str], int] = {}
        for kind, model in (("user", User), ("prospect", ProspectiveMember)):
            if subject is not None and subject[0] != kind:
                continue
            query = select(model.id, model.date_of_birth).where(
                model.organization_id == organization_id,
                model.date_of_birth.isnot(None),
            )
            if subject is not None:
                query = query.where(model.id == subject[1])
            for person_id, born in (await self.db.execute(query)).all():
                if born is not None:
                    months[(kind, str(person_id))] = born.month
        return months

    async def _retired_members(
        self, organization_id: str, user_id: Optional[str] = None
    ) -> Set[str]:
        """Members marked Retired: they answer to no screening requirement.

        Their records stay on file. One member when ``user_id`` is given.
        """
        query = select(User.id).where(
            User.organization_id == organization_id,
            User.retired_on.is_not(None),
        )
        if user_id is not None:
            query = query.where(User.id == str(user_id))
        return {str(member_id) for member_id in await self.db.scalars(query)}

    async def applicable_requirements(
        self, organization_id: str, user_id: Optional[str] = None
    ) -> List[ScreeningRequirement]:
        """The active requirements a member is graded on.

        With no ``user_id`` (a prospect), every active requirement. The one
        rule ``get_compliance_status`` and the member's own physicals page
        both use, so the page offers exactly what the grade counts. None for a
        member marked Retired.
        """
        if user_id and await self._retired_members(organization_id, user_id):
            return []
        requirements = await self.list_requirements(organization_id, is_active=True)
        if user_id and any(_requirement_roles(r) for r in requirements):
            held = (await self._position_keys(organization_id, user_id)).get(
                str(user_id), set()
            )
            requirements = _applicable_requirements(requirements, held)
        return requirements

    async def get_compliance_status(
        self,
        organization_id: str,
        user_id: Optional[str] = None,
        prospect_id: Optional[str] = None,
    ) -> ComplianceSummary:
        """
        Check compliance status for a user or prospect against the active
        screening requirements that apply to them.

        A requirement lists the positions it applies to (``applies_to_roles``);
        a member is graded on it only if they hold one of them, and a requirement
        listing none applies to everyone. A prospect holds no positions and is
        graded on every requirement.
        """
        requirements = await self.applicable_requirements(organization_id, user_id)

        # Get records for this subject
        records = await self.list_records(
            organization_id,
            user_id=user_id,
            prospect_id=prospect_id,
        )

        today = await resolve_org_today(self.db, organization_id)
        subject_type = "user" if user_id else "prospect"
        subject_id = user_id or prospect_id or ""
        subject = (subject_type, str(subject_id))
        birth_months = await self._birth_months(organization_id, requirements, subject)
        items, compliant_count, expiring_soon_count, self_recorded_count = _grade(
            requirements, records, today, birth_months.get(subject)
        )

        # MS-2: resolve the subject's display name (was always blank).
        names = await self._resolve_names(
            organization_id,
            user_ids={user_id} if user_id else set(),
            prospect_ids={prospect_id} if prospect_id else set(),
            requirement_ids=set(),
        )
        subject_name = (
            names["users"].get(user_id)
            if user_id
            else names["prospects"].get(prospect_id)
        ) or ""

        return ComplianceSummary(
            subject_id=subject_id,
            subject_name=subject_name,
            subject_type=subject_type,
            total_requirements=len(requirements),
            compliant_count=compliant_count,
            non_compliant_count=len(requirements) - compliant_count,
            expiring_soon_count=expiring_soon_count,
            is_fully_compliant=compliant_count == len(requirements),
            self_recorded_count=self_recorded_count,
            items=items,
        )

    async def get_compliance_roster(
        self,
        organization_id: str,
        standing: Optional[str] = None,
    ) -> ComplianceRoster:
        """Every screenable member and open prospect, graded, without detail.

        Each row is graded by :func:`_grade`, the same function behind the
        per-subject summary, so the roster and the detail a row opens cannot
        disagree. Counts only — which screening a row is missing is read by
        opening that row, an audited per-subject read.

        ``standing`` narrows the rows: ``not_compliant`` (any requirement unmet
        — expired or never recorded), ``expiring_soon`` (all met, at least one
        lapsing within 30 days) or ``compliant`` (all met, none lapsing soon).
        Three more cut across those: ``awaiting_result`` (a visit still without
        the doctor's answer), ``follow_up`` (the member still owes something) and ``missing_birthday`` (due by birth month, with
        no birthday on file).
        The totals always describe the whole roster.

        With no active requirement every row is ``not_applicable`` and every
        total is zero: an empty requirement set grades nobody, so it must not
        report the department as compliant (and ``?standing=compliant`` then
        matches nobody). The same holds for one row whose position, or the
        Retired mark, leaves it with no requirement that applies: it is
        ``not_applicable``, not
        compliant. ``total_requirements`` stays the department's active set.
        """
        requirements = await self.list_requirements(organization_id, is_active=True)
        held_by_member = (
            await self._position_keys(organization_id)
            if any(_requirement_roles(r) for r in requirements)
            else None
        )
        subjects = await self.list_subjects(organization_id)
        retired = await self._retired_members(organization_id)
        records = await self.list_records(organization_id)
        today = await resolve_org_today(self.db, organization_id)
        birth_months = await self._birth_months(organization_id, requirements)

        by_user: Dict[str, List[ScreeningRecord]] = {}
        by_prospect: Dict[str, List[ScreeningRecord]] = {}
        for record in records:
            # Both, not either: a converted prospect's records carry both ids,
            # and the per-subject read filters on each id independently.
            if record.user_id:
                by_user.setdefault(str(record.user_id), []).append(record)
            if record.prospect_id:
                by_prospect.setdefault(str(record.prospect_id), []).append(record)

        rows: List[ComplianceRosterRow] = []
        for subject_type, people, held in (
            ("user", subjects.members, by_user),
            ("prospect", subjects.prospects, by_prospect),
        ):
            for person in people:
                applicable = (
                    _applicable_requirements(
                        requirements, held_by_member.get(str(person.id), set())
                    )
                    if subject_type == "user" and held_by_member is not None
                    else requirements
                )
                if subject_type == "user" and str(person.id) in retired:
                    applicable = []
                items, compliant, expiring, _ = _grade(
                    applicable,
                    held.get(str(person.id), []),
                    today,
                    birth_months.get((subject_type, str(person.id))),
                )
                not_met = len(applicable) - compliant
                rows.append(
                    ComplianceRosterRow(
                        subject_id=str(person.id),
                        subject_name=person.name,
                        subject_type=subject_type,
                        compliant_count=compliant,
                        non_compliant_count=not_met,
                        expiring_soon_count=expiring,
                        awaiting_result_count=sum(
                            1 for i in items if i.awaiting_result_since is not None
                        ),
                        follow_up_count=sum(
                            1 for i in items if i.follow_up_record_id is not None
                        ),
                        missing_birthday=any(i.missing_birthday for i in items),
                        standing=(
                            "not_applicable"
                            if not applicable
                            else (
                                "not_compliant"
                                if not_met
                                else "expiring_soon" if expiring else "compliant"
                            )
                        ),
                    )
                )

        totals = {
            key: sum(1 for row in rows if row.standing == key)
            for key in ("not_compliant", "expiring_soon", "compliant")
        }
        return ComplianceRoster(
            total_requirements=len(requirements),
            total_subjects=len(rows),
            not_compliant=totals["not_compliant"],
            expiring_soon=totals["expiring_soon"],
            compliant=totals["compliant"],
            awaiting_result=sum(1 for row in rows if row.awaiting_result_count),
            follow_up=sum(1 for row in rows if row.follow_up_count),
            missing_birthday=sum(1 for row in rows if row.missing_birthday),
            rows=[row for row in rows if _roster_row_matches(row, standing)],
        )

    async def duty_clearance(
        self,
        organization_id: str,
        user_ids: Iterable[str],
        as_of: Optional[date] = None,
    ) -> Dict[str, DutyClearanceState]:
        """Whether each member is cleared for duty, and nothing more.

        Cleared means every active requirement that is marked
        ``required_for_duty`` *and* applies to the member's positions is met,
        graded by :func:`_grade` — the one definition of "met" — so a member
        inside a grace period is cleared, as they are compliant everywhere
        else (pitfall #29). Requirements not marked for duty never count here.

        A member with no duty requirement that applies, a retired one among
        them, is ``not_applicable``, never ``cleared``: an empty set is not a
        passing set.

        ``as_of`` grades on that date instead of the department's today, so a
        caller can ask whether a member will still be cleared on the day of a
        shift. Ids that are not members of this organization get no entry.

        A record the member entered themselves is left out until a medical
        screening person saves it, which clears ``self_recorded``.

        Deliberately returns a state per member and no requirement names,
        dates or results: callers show it to people who may see a
        determination and not the screening behind it.
        """
        items = await self.duty_items(organization_id, user_ids, as_of)
        return {
            member: (
                DUTY_NOT_APPLICABLE
                if not graded
                else (
                    DUTY_CLEARED
                    if all(item.is_compliant for item in graded)
                    else DUTY_NOT_CLEARED
                )
            )
            for member, graded in items.items()
        }

    async def duty_items(
        self,
        organization_id: str,
        user_ids: Iterable[str],
        as_of: Optional[date] = None,
    ) -> Dict[str, List[ComplianceItem]]:
        """Each member's standing on every duty requirement that applies.

        The grading behind :meth:`duty_clearance`, with the same members, the
        same day and the same records. It names screenings, so what a caller
        shows to anyone but the member has to leave the names out.
        """
        wanted = {str(user_id) for user_id in user_ids if user_id}
        if not wanted:
            return {}
        member_rows = await self.db.execute(
            select(User.id).where(
                User.organization_id == organization_id,
                User.id.in_(wanted),
                User.deleted_at.is_(None),
            )
        )
        members = [str(member_id) for member_id in member_rows.scalars().all()]
        if not members:
            return {}

        duty = [
            r
            for r in await self.list_requirements(organization_id, is_active=True)
            if r.required_for_duty
        ]
        if not duty:
            return {member: [] for member in members}

        held_by_member = (
            await self._position_keys(organization_id)
            if any(_requirement_roles(r) for r in duty)
            else None
        )
        record_rows = await self.db.execute(
            select(ScreeningRecord).where(
                ScreeningRecord.organization_id == organization_id,
                ScreeningRecord.user_id.in_(members),
            )
        )
        by_user: Dict[str, List[ScreeningRecord]] = {}
        for record in record_rows.scalars().all():
            # A member's own entry does not clear them for duty until someone
            # with medical access saves it (owner decision, 2026-12-14): it
            # would otherwise let a member seat themselves past the gate, over
            # an earlier failed result. Compliance views still count it, as
            # they did before; _grade itself is unchanged.
            if record.self_recorded:
                continue
            by_user.setdefault(str(record.user_id), []).append(record)

        day = as_of or await resolve_org_today(self.db, organization_id)
        birth_months = await self._birth_months(organization_id, duty)
        retired = await self._retired_members(organization_id)
        answers: Dict[str, List[ComplianceItem]] = {}
        for member in members:
            if member in retired:
                answers[member] = []
                continue
            applicable = (
                _applicable_requirements(duty, held_by_member.get(member, set()))
                if held_by_member is not None
                else duty
            )
            graded, _, _, _ = _grade(
                applicable,
                by_user.get(member, []),
                day,
                birth_months.get(("user", member)),
            )
            answers[member] = graded
        return answers

    async def get_my_compliance_summary(
        self,
        organization_id: str,
        user_id: str,
    ) -> MyComplianceSummary:
        """Reduce a member's own compliance to counts, dropping the detail.

        Built on top of ``get_compliance_status`` so there is one definition of
        "compliant" rather than two that can drift apart. Everything naming a
        specific screening is discarded here — see ``MyComplianceSummary``.
        """
        view = await get_member_view(self.db, organization_id)
        clearance = (await self.duty_clearance(organization_id, [user_id])).get(
            str(user_id), DUTY_NOT_APPLICABLE
        )
        if view == "determination":
            # The department shows members only the determination: no count
            # of requirements, nothing due, nothing that could hint at which.
            return MyComplianceSummary(member_view=view, duty_clearance=clearance)

        full = await self.get_compliance_status(
            organization_id=organization_id,
            user_id=user_id,
        )

        # Soonest due date among screenings that still count. Anything already
        # lapsed is reported by non_compliant_count. One past due but inside
        # its grace period still counts (MS-16) and is due now, so it reads 0
        # rather than a negative number "expires in -3 days" would render.
        upcoming = [
            max(item.days_until_expiration, 0)
            for item in full.items
            if item.is_compliant and item.days_until_expiration is not None
        ]

        return MyComplianceSummary(
            member_view=view,
            duty_clearance=clearance,
            total_requirements=full.total_requirements,
            compliant_count=full.compliant_count,
            non_compliant_count=full.non_compliant_count,
            expiring_soon_count=full.expiring_soon_count,
            is_fully_compliant=full.is_fully_compliant,
            days_until_next_expiration=min(upcoming) if upcoming else None,
        )

    async def get_expiring_soon(
        self,
        organization_id: str,
        days: int = 30,
        members_only: bool = False,
    ) -> List[ExpiringScreening]:
        """Screenings falling due within ``days`` days, or in their grace period.

        Lists exactly the records ``_grade`` counts as expiring soon, by the
        same rule (``screening_deadline``), so the count and the list agree
        (pitfall #29): the subject's current satisfying record for an active
        requirement it is linked to, due on or before the cutoff and not yet
        past its grace period. That covers a record with its own expiration
        date and one falling due by its requirement's frequency alike. A record
        past due but inside its grace period is listed with a negative
        ``days_until_expiration`` and ``in_grace_period`` set.

        ``members_only`` leaves prospects out — the MCP tool's scope, since
        applicants belong to the prospective-members module.
        """
        today = await resolve_org_today(self.db, organization_id)
        cutoff = today + timedelta(days=days)
        due = await self._due_in_window(organization_id, today, cutoff, members_only)

        records = [record for record, _, _ in due]
        # MS-2: resolve subject and requirement names in one batch each. The
        # response schema carries these fields and the dashboard renders
        # "Unknown" without them; a per-row lookup would be an N+1 over the
        # expiring set. All three queries are org-scoped.
        names = await self._resolve_names(
            organization_id,
            user_ids={r.user_id for r in records if r.user_id},
            prospect_ids={r.prospect_id for r in records if r.prospect_id},
            requirement_ids=set(),
        )

        expiring: List[ExpiringScreening] = []
        for record, requirement, deadline in due:
            if deadline.due is None:  # never: _due_in_window keeps dated ones
                continue
            in_grace = deadline.in_grace(today)
            expiring.append(
                ExpiringScreening(
                    record_id=record.id,
                    screening_type=record.screening_type,
                    requirement_id=requirement.id,
                    requirement_name=requirement.name,
                    user_id=record.user_id,
                    user_name=names["users"].get(record.user_id),
                    prospect_id=record.prospect_id,
                    prospect_name=names["prospects"].get(record.prospect_id),
                    expiration_date=deadline.due,
                    days_until_expiration=(deadline.due - today).days,
                    self_recorded=bool(record.self_recorded),
                    status=record.status,
                    expiration_from_frequency=deadline.from_frequency,
                    due_basis=due_basis(requirement),
                    in_grace_period=in_grace,
                    grace_period_ends=deadline.lapses_on if in_grace else None,
                )
            )

        return expiring

    async def get_reminder_candidates(
        self,
        organization_id: str,
        today: date,
        horizon_days: int,
    ) -> List[Tuple[ScreeningRecord, ScreeningRequirement, ScreeningDeadline]]:
        """Members' current screenings falling due within ``horizon_days``.

        Feeds the expiry reminders (W71b-4). The records are the expiring
        list's own (``_due_in_window``, so the reminder and the Compliance tab
        agree on which screening is due and when, pitfall #29), narrowed to
        what a reminder is for:

        * members only — applicants are screened through the pipeline;
        * not yet due — a screening past its due date is the Compliance tab's
          business, not a "due soon" email;
        * a visit to make — one waiting on the doctor whose clearance the hard
          limit ends is owed an answer, not a booking, and is reminded about
          by ``screening_awaiting_reminders``;
        * a requirement the member is graded on — ``_due_in_window`` applies
          the roster's position scope, so a requirement the member no longer
          holds is not theirs to renew.

        Whether the member is a current one is the caller's check, alongside
        the email address it needs from the same row.
        """
        cutoff = today + timedelta(days=horizon_days)
        due = [
            item
            for item in await self._due_in_window(
                organization_id, today, cutoff, members_only=True
            )
            if item[2].due is not None
            and item[2].due >= today
            and not (
                item[0].status == ScreeningStatus.PENDING_REVIEW.value
                and item[2].limit_on is not None
                and item[2].lapses_on == item[2].limit_on
            )
        ]
        return due

    async def _due_in_window(
        self,
        organization_id: str,
        today: date,
        cutoff: date,
        members_only: bool,
    ) -> List[Tuple[ScreeningRecord, ScreeningRequirement, ScreeningDeadline]]:
        """Current records for active requirements, due by ``cutoff``, still counting.

        Soonest due first, then by record id so a paged caller sees a stable
        order. Every record linked to an active requirement is loaded and the
        deciding one per subject and requirement is picked in Python
        (``current_result``): the status is ciphertext since MS-18, so SQL
        can neither keep only satisfying results nor drop superseded ones. The
        window is ``screening_deadline``'s, applied per record, so the date
        rule lives in one place.
        """
        requirements = {
            str(req.id): req
            for req in await self.list_requirements(organization_id, is_active=True)
        }
        if not requirements:
            return []
        # The link is ciphertext (MS-18), so the records linked to an active
        # requirement are picked after decryption, not by an IN in SQL.
        criteria = [
            ScreeningRecord.organization_id == organization_id,
            ScreeningRecord.requirement_id.isnot(None),
        ]
        if members_only:
            criteria.append(ScreeningRecord.user_id.isnot(None))
        rows = await self.db.execute(select(ScreeningRecord).where(*criteria))
        birth_months = await self._birth_months(organization_id, requirements.values())
        due: List[Tuple[ScreeningRecord, ScreeningRequirement, ScreeningDeadline]] = []
        for (subject, requirement_id), held_records in _by_subject_and_requirement(
            rows.scalars().all()
        ).items():
            requirement = requirements.get(requirement_id)
            if requirement is None:
                continue
            current = current_result(
                held_records, requirement, today, birth_months.get(subject)
            )
            if (
                current.record is not None
                and current.deadline.due is not None
                and current.deadline.due <= cutoff
                and current.is_compliant(today)
            ):
                due.append((current.record, requirement, current.deadline))
        # The roster's position scope (``_applicable_requirements``), so the
        # expiring list under it names no screening the roster does not grade:
        # a member who gave up the position a requirement is scoped to was
        # compliant or not applicable above and "expiring" below. It also
        # serves the reminders and the MCP tool, which read this list.
        if any(_requirement_roles(req) for _, req, _ in due):
            held = await self._position_keys(organization_id)
            due = [
                (record, req, deadline)
                for record, req, deadline in due
                if not record.user_id
                or _applicable_requirements([req], held.get(str(record.user_id), set()))
            ]
        if due:
            retired = await self._retired_members(organization_id)
            due = [item for item in due if str(item[0].user_id) not in retired]
        # The roster's people too: a member who left or a prospect who withdrew
        # is on no roster, so they are not named here beside their screening
        # (owner decision 2026-12-15, MS2-18). A converted prospect's record
        # carries both ids and stays while either is current.
        if due:
            subjects = await self.list_subjects(organization_id)
            members = {str(person.id) for person in subjects.members}
            prospects = {str(person.id) for person in subjects.prospects}
            due = [
                item
                for item in due
                if str(item[0].user_id) in members
                or str(item[0].prospect_id) in prospects
            ]
        due.sort(key=lambda item: (item[2].due, str(item[0].id)))
        return due

    async def open_visits(self, organization_id: str, today: date) -> List[OpenVisit]:
        """Everyone the roster shows as waiting on the doctor or owing
        follow-up, one entry per person and requirement."""
        requirements = await self.list_requirements(organization_id, is_active=True)
        if not requirements:
            return []
        by_id = {str(req.id): req for req in requirements}
        subjects = await self.list_subjects(organization_id)
        names = {
            (kind, str(person.id)): person.name
            for kind, people in (
                ("user", subjects.members),
                ("prospect", subjects.prospects),
            )
            for person in people
        }
        held = (
            await self._position_keys(organization_id)
            if any(_requirement_roles(req) for req in requirements)
            else {}
        )
        retired = await self._retired_members(organization_id)
        rows = await self.db.execute(
            select(ScreeningRecord).where(
                ScreeningRecord.organization_id == organization_id,
                ScreeningRecord.requirement_id.isnot(None),
            )
        )
        birth_months = await self._birth_months(organization_id, requirements)
        found: List[OpenVisit] = []
        for (subject, requirement_id), records in _by_subject_and_requirement(
            rows.scalars().all()
        ).items():
            requirement = by_id.get(requirement_id)
            if requirement is None or subject not in names:
                continue
            if subject[0] == "user" and (
                subject[1] in retired
                or not _applicable_requirements(
                    [requirement], held.get(subject[1], set())
                )
            ):
                continue
            current = current_result(
                records, requirement, today, birth_months.get(subject)
            )
            if current.waiting is None and current.follow_up is None:
                continue
            limit_on = current.deadline.limit_on
            found.append(
                OpenVisit(
                    subject_name=names[subject],
                    user_id=subject[1] if subject[0] == "user" else None,
                    waiting=current.waiting,
                    follow_up=current.follow_up,
                    cleared_until=(
                        limit_on
                        if current.is_compliant(today)
                        and limit_on == current.deadline.lapses_on
                        else None
                    ),
                )
            )
        return found

    async def entry_screening_gaps(self, organization_id: str) -> List[EntryGap]:
        """Members whose first annual falls past the limit after their entry
        screening, allowed or not; see ``screening_long_gaps``.
        """
        dated = [
            req
            for req in await self.list_requirements(organization_id, is_active=True)
            if due_basis(req) != ScreeningDueBasis.AFTER_VISIT.value
        ]
        if not dated:
            return []
        today = await resolve_org_today(self.db, organization_id)
        members = {
            person.id for person in (await self.list_subjects(organization_id)).members
        } - await self._retired_members(organization_id)
        rows = await self.db.execute(
            select(ScreeningRecord).where(
                ScreeningRecord.organization_id == organization_id,
                ScreeningRecord.user_id.isnot(None),
                ScreeningRecord.requirement_id.isnot(None),
            )
        )
        by_key = _by_subject_and_requirement(rows.scalars().all())
        birth_months = await self._birth_months(organization_id, dated)
        held = (
            await self._position_keys(organization_id)
            if any(_requirement_roles(req) for req in dated)
            else {}
        )
        gaps: List[EntryGap] = []
        for (subject, requirement_id), records in by_key.items():
            requirement = next((r for r in dated if str(r.id) == requirement_id), None)
            if (
                requirement is None
                or subject[1] not in members
                or not _applicable_requirements(
                    [requirement], held.get(subject[1], set())
                )
            ):
                continue
            month = birth_months.get(subject)
            current = current_result(records, requirement, today, month)
            record = current.record
            if (
                record is None
                or not current.satisfying
                or not is_entry_screening(record)
                or record.completed_date is None
                or record.expiration_date is not None
            ):
                continue
            try:
                extended = next_due(record.completed_date, requirement, month).due
                standard = longest_entry_gap(record.completed_date, requirement)
            except (OverflowError, ValueError):
                continue
            limit_on = current.deadline.limit_on
            if limit_on is not None and extended is not None and standard is not None:
                extended, standard = min(extended, limit_on), min(standard, limit_on)
            if extended is not None and standard is not None and extended > standard:
                gaps.append(
                    EntryGap(
                        record, requirement, record.completed_date, standard, extended
                    )
                )
        return gaps

    async def expected_visits(
        self,
        organization_id: str,
        start: date,
        end: date,
        *,
        held_since: Optional[date] = None,
    ) -> List[ExpectedVisit]:
        """Every screening visit expected from ``start`` through ``end``.

        Owner decision 2026-12-16: the forecast counts both what is booked and
        what is due. So:

        * **booked** -- a scheduled record dated in the window, for a current
          member or an open applicant;
        * **due** -- for each current member not marked Retired and each active
          requirement graded on them (the roster's position scope), the next
          due date and each
          renewal after it by the requirement's frequency. The due date is
          ``screening_deadline``'s, the one every other screen uses (pitfall
          #29); a member never screened, or whose latest result was a
          failure, or who is overdue, is due on ``start``. Each booking for the
          same member and requirement stands in for the earliest due visit, so
          a booked renewal is not counted twice.

        A booking after ``end`` still stands in for a due visit it covers --
        the member is screened then, not at the due date -- but is not itself
        returned.

        With ``held_since``, visits that already took place from that day to
        ``start`` itself are returned too, as booked: a clinic billing
        monthly or quarterly has not been paid for them yet. They change no
        renewal, which already counts from the latest result.

        Applicants are counted only when booked: whether they join is not
        known, and the pipeline books their screening when it is needed.
        """
        if end < start:
            return []
        if end > start + relativedelta(years=MAX_FORECAST_YEARS):
            raise ValueError(
                "Screening costs can be forecast at most three years ahead; "
                "this period ends later."
            )
        # A booking against a requirement deactivated since is still a visit
        # the department will pay for at that requirement's price; only the
        # due visits come from the active ones.
        every_requirement = await self.list_requirements(organization_id)
        by_id = {str(req.id): req for req in every_requirement}
        requirements = [req for req in every_requirement if req.is_active]
        subjects = await self.list_subjects(organization_id)
        members = {str(m.id) for m in subjects.members}
        prospects = {str(p.id) for p in subjects.prospects}
        held_by_member = await self._position_keys(organization_id)
        ids_by_member = await self._position_ids(organization_id)
        records = await self.list_records(organization_id)
        today = await resolve_org_today(self.db, organization_id)
        # A visit already held costs what its charge says, the screening
        # officer's figure included; one recorded before charges existed is
        # priced from its requirement, as a booking is.
        charged: Dict[str, ScreeningCharge] = {}
        if held_since is not None:
            charge_rows = await self.db.execute(
                select(ScreeningCharge).where(
                    ScreeningCharge.organization_id == organization_id,
                    ScreeningCharge.visit_date >= held_since,
                )
            )
            charged = {
                str(charge.screening_record_id): charge
                for charge in charge_rows.scalars()
            }

        visits: List[ExpectedVisit] = []
        booked_on: Dict[Tuple[str, str], List[date]] = {}
        for record in records:
            visit_on = _visit_day(record, start, held_since)
            if visit_on is None:
                continue
            # Only a booking needs its subject to still be here: a visit
            # already held is billed whether or not the member has left or
            # the applicant withdrawn since.
            booking = record.status == ScreeningStatus.SCHEDULED.value
            positions: Optional[Set[str]]
            if record.user_id:
                if booking and str(record.user_id) not in members:
                    continue
                positions = ids_by_member.get(str(record.user_id), set())
            elif not booking or str(record.prospect_id or "") in prospects:
                positions = None
            else:
                continue
            requirement = (
                by_id.get(str(record.requirement_id))
                if record.requirement_id is not None
                else None
            )
            if visit_on <= end:
                charge = None if booking else charged.get(str(record.id))
                if charge is not None:
                    visits.append(
                        ExpectedVisit(
                            requirement,
                            charge.cost,
                            visit_on,
                            True,
                            getattr(
                                charge.billing_cadence, "value", charge.billing_cadence
                            ),
                        )
                    )
                else:
                    cost = visit_cost(requirement, positions) if requirement else None
                    visits.append(ExpectedVisit(requirement, cost, visit_on, True))
            if requirement is not None and record.user_id and booking:
                key = (str(record.user_id), str(requirement.id))
                booked_on.setdefault(key, []).append(visit_on)

        by_key = _by_subject_and_requirement(
            r for r in records if r.user_id and str(r.user_id) in members
        )
        birth_months = await self._birth_months(organization_id, requirements)

        def renewal(
            day: date, requirement: ScreeningRequirement, member_id: str
        ) -> Optional[date]:
            """When the visit after one on ``day`` is due; None for never.

            A member with no birthday on file is still going to be screened,
            so the forecast counts the frequency from the visit. A hard limit
            that ends the clearance sooner calls for the visit sooner.
            """
            try:
                answer = next_due(
                    day, requirement, birth_months.get(("user", member_id))
                )
                due = answer.due
                if answer.missing_birthday:
                    months = positive_months(requirement.frequency_months)
                    due = day + relativedelta(months=months) if months else None
            except (OverflowError, ValueError):
                due = None
            return _sooner(due, hard_limit_day(day, requirement))

        for member_id in sorted(members - await self._retired_members(organization_id)):
            held = held_by_member.get(member_id, set())
            for requirement in _applicable_requirements(requirements, held):
                cost = visit_cost(requirement, ids_by_member.get(member_id, set()))
                current = current_result(
                    by_key.get((("user", member_id), str(requirement.id)), []),
                    requirement,
                    today,
                    birth_months.get(("user", member_id)),
                )
                due = start
                # A visit waiting on the doctor is one the member has had,
                # whether or not it clears them, so the next is a cycle later;
                # a failure projects a repeat again.
                had = current.waiting or (
                    current.record if current.satisfying else None
                )
                if had is not None:
                    following = (
                        # A waiting visit cut short by the hard limit has been
                        # had: its answer is owed, not another visit.
                        # The limit then runs from that visit.
                        (
                            _sooner(
                                current.deadline.due_before_limit,
                                hard_limit_day(had.completed_date, requirement),
                            )
                            if current.waiting is not None
                            and current.deadline.limit_on is not None
                            else current.deadline.due
                        )
                        if had is current.record
                        and not current.deadline.missing_birthday
                        else renewal(
                            had.completed_date or start, requirement, member_id
                        )
                    )
                    if following is None:
                        # Met and never falls due: nothing to pay for.
                        continue
                    due = max(following, start)
                bookings = sorted(booked_on.get((member_id, str(requirement.id)), []))
                while bookings or due <= end:
                    # A booking stands in for this cycle's visit -- even one
                    # made early, before a deadline past the window -- and
                    # the next renewal falls due a cycle after the booked day.
                    if bookings:
                        anchor = bookings.pop(0)
                    else:
                        visits.append(ExpectedVisit(requirement, cost, due, False))
                        anchor = due
                    following = renewal(anchor, requirement, member_id)
                    if following is None:
                        break
                    due = following
        return visits

    async def _resolve_names(
        self,
        organization_id: str,
        *,
        user_ids: set,
        prospect_ids: set,
        requirement_ids: set,
    ) -> dict:
        """Batch-resolve member / prospect / requirement display names, org-scoped.

        Returns ``{"users": {id: name}, "prospects": {id: name},
        "requirements": {id: name}}``. Missing or out-of-org ids are simply
        absent from their map, so callers get ``None`` from ``.get`` — a name
        never leaks across organizations.
        """
        users: dict = {}
        if user_ids:
            rows = await self.db.execute(
                select(
                    User.id, User.first_name, User.last_name, User.preferred_name
                ).where(
                    User.id.in_(user_ids),
                    User.organization_id == organization_id,
                )
            )
            # Members are named as they go by; prospects (below) have no
            # preferred name and keep first + last.
            users = {
                uid: format_display_name(first, last, preferred)
                for uid, first, last, preferred in rows.all()
            }

        prospects: dict = {}
        if prospect_ids:
            prospect_rows = await self.db.execute(
                select(
                    ProspectiveMember.id,
                    ProspectiveMember.first_name,
                    ProspectiveMember.last_name,
                ).where(
                    ProspectiveMember.id.in_(prospect_ids),
                    ProspectiveMember.organization_id == organization_id,
                )
            )
            prospects = {
                pid: f"{first or ''} {last or ''}".strip()
                for pid, first, last in prospect_rows.all()
            }

        requirements: dict = {}
        if requirement_ids:
            requirement_rows = await self.db.execute(
                select(ScreeningRequirement.id, ScreeningRequirement.name).where(
                    ScreeningRequirement.id.in_(requirement_ids),
                    ScreeningRequirement.organization_id == organization_id,
                )
            )
            requirements = {rid: name for rid, name in requirement_rows.all()}

        return {"users": users, "prospects": prospects, "requirements": requirements}

    async def attach_record_names(
        self, organization_id: str, records: List[ScreeningRecord]
    ) -> None:
        """Populate the display-name fields on record responses, in place.

        `ScreeningRecordResponse` carries `user_name` / `prospect_name` /
        `reviewer_name` / `requirement_name`, but the ORM row has none of them —
        so without this, every record on `/records` and `/records/{id}`
        serializes those as null and the UI (MedicalScreeningPage records tab)
        shows "Unknown". Resolves all four org-scoped, one batch query per entity
        type (the reviewer is a `User`, folded into the same user lookup), then
        sets plain instance attributes Pydantic reads via `from_attributes`;
        they are not mapped columns and never persist. Same batch approach and
        org-scoping guarantee as `get_expiring_soon` — a name can't cross orgs.
        """
        if not records:
            return
        names = await self._resolve_names(
            organization_id,
            user_ids={r.user_id for r in records if r.user_id}
            | {r.reviewed_by for r in records if r.reviewed_by},
            prospect_ids={r.prospect_id for r in records if r.prospect_id},
            requirement_ids={r.requirement_id for r in records if r.requirement_id},
        )
        for r in records:
            r.user_name = names["users"].get(r.user_id) if r.user_id else None
            r.prospect_name = (
                names["prospects"].get(r.prospect_id) if r.prospect_id else None
            )
            r.reviewer_name = (
                names["users"].get(r.reviewed_by) if r.reviewed_by else None
            )
            r.requirement_name = (
                names["requirements"].get(r.requirement_id)
                if r.requirement_id
                else None
            )
