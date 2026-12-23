"""One department's training month, for the monthly training emails.

**Every figure is the shared grader's** (CLAUDE.md pitfall #29): standings,
statuses and progress come from ``training_compliance.grade_org_members``, so
the emails agree with the compliance matrix and dashboard for the same date.

**One as-of date for every requirement.** The period's last day. A requirement
whose effective ``include_current_month`` is off is graded by the grader as of
the end of the month *before* the date it is given, so those requirements are
graded with the 1st of the next month and merged in (:func:`grade_as_of`).

**"Out since".** For each unmet requirement the lapse is dated by what the
data already holds (:func:`lapse_since`), always as the first day out: the day
after a certificate's expiry date, after a rolling requirement was last seen
met, or after a passed catch-up deadline. A
requirement unmet with none of those is dated by the first month-end it was
seen unmet, kept in ``training_unmet_since`` and cleared in the first month its
lapse is no longer reported (met, or not applying for a while). A
periodic window that ends unmet during the reporting month is a *missed
period*, reported once with no day count (owner decision 2026-12-07); a periodic
requirement whose window is still open counts against the member's standing
but is not a lapse.

``grace_period_days`` is not applied: nothing else reads it, and adding it
here would make the emails disagree with the matrix.
"""

from __future__ import annotations

import calendar
from dataclasses import dataclass, replace
from datetime import date, timedelta
from typing import Any, Optional

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.compliance_config import ComplianceConfig
from app.models.training import (
    RollingRequirementLastMet,
    TrainingRecord,
    TrainingRequirement,
    TrainingStatus,
    TrainingUnmetSince,
)
from app.models.user import Organization
from app.services.compliance_member_notices import is_rolling
from app.services.training_compliance import (
    CATCH_UP_STATUS,
    NOT_YET_HELD_STATUS,
    UNGRADED_STATUSES,
    MemberCompliance,
    RequirementEvaluation,
    catch_up_deadline,
    counted_through,
    grade_org_members,
    load_compliance_grading,
    member_join_date,
    requirement_as_of,
    tally_standing,
)
from app.services.training_period import effective_include_current_month
from app.utils.hours import round_hours_to_quarter

_COMPLETED = TrainingStatus.COMPLETED.value
_EXPIRED = "expired"
# Statuses of a periodic requirement still short inside its window.
_OPEN_STATUSES = frozenset({"not_started", "in_progress"})


# One requirement as graded for one member: (requirement, evaluation, member).
_Graded = tuple[TrainingRequirement, RequirementEvaluation, Any]


@dataclass(frozen=True)
class Lapse:
    requirement: TrainingRequirement
    evaluation: RequirementEvaluation
    since: Optional[date]  # None only for a missed period
    missed_period: bool
    # False when the shared grader no longer reads this as a lapse on the day
    # it would reach its escalation limit (see :func:`_forecast_holds`).
    holds_at_limit: bool = True


@dataclass(frozen=True)
class MemberMonth:
    graded: MemberCompliance
    lapses: tuple[Lapse, ...]
    # Certificates still valid on the as-of date and expiring within the
    # member summary's look-ahead.
    expiring: tuple[tuple[TrainingRequirement, date], ...]
    hours_logged: float
    sessions_logged: tuple[str, ...]  # course names completed in the period


@dataclass(frozen=True)
class MonthlyReport:
    organization_id: str
    period: str  # "YYYY-MM"
    as_of: date  # the period's last day
    next_as_of: date  # the next period's last day
    members: tuple[MemberMonth, ...]


def _month_end(year: int, month: int) -> date:
    return date(year, month, calendar.monthrange(year, month)[1])


def period_for(today: date) -> tuple[str, date, date]:
    """The month before *today*: its key, its last day, and the next one's."""
    as_of = today.replace(day=1) - timedelta(days=1)
    nxt = as_of + timedelta(days=1)
    return (
        f"{as_of.year:04d}-{as_of.month:02d}",
        as_of,
        _month_end(nxt.year, nxt.month),
    )


def _iso(value: Optional[str]) -> Optional[date]:
    if not value:
        return None
    try:
        return date.fromisoformat(value[:10])
    except ValueError:
        return None


def is_unmet(ev: RequirementEvaluation) -> bool:
    """Held against the member's standing (``tally_standing``'s rule)."""
    return ev.status != _COMPLETED and ev.status not in UNGRADED_STATUSES


def closed_window_end(req, ev: RequirementEvaluation, as_of: date) -> Optional[date]:
    """The end of a periodic window that closed unmet on or before *as_of*."""
    if is_rolling(req) or ev.status not in _OPEN_STATUSES:
        return None
    end = _iso(ev.window_end)
    return end if end is not None and end <= as_of else None


def is_missed_period(req, ev: RequirementEvaluation, as_of: date) -> bool:
    """A periodic window that ended unmet during the reporting month.

    Custom periods may end mid-month, so any end inside the month counts, not
    only the as-of date.
    """
    end = closed_window_end(req, ev, as_of)
    return end is not None and end >= as_of.replace(day=1)


def is_earlier_period(req, ev: RequirementEvaluation, as_of: date, member=None) -> bool:
    """A periodic window that closed unmet before the reporting month, and
    whose miss was reported in the month it closed.

    The grader keeps a closed custom window until the next one opens, so the
    window is not reported again and is not an ongoing lapse. The exception
    is a member still in catch-up at the end of that month: the report then
    showed catch-up, not a miss, so once the deadline passes the lapse must
    be dated from it (:func:`lapse_since`) rather than suppressed.
    """
    end = closed_window_end(req, ev, as_of)
    if end is None or end >= as_of.replace(day=1):
        return False
    closing_report = _month_end(end.year, end.month)
    joined = member_join_date(member) if member is not None else None
    return catch_up_deadline(req, joined, closing_report) is None


def is_open_period(req, ev: RequirementEvaluation, as_of: date) -> bool:
    """Short inside a periodic window that has not ended: not yet a lapse."""
    end = _iso(ev.window_end)
    return (
        not is_rolling(req)
        and ev.status in _OPEN_STATUSES
        and end is not None
        and end > as_of
    )


def lapse_since(
    req,
    ev: RequirementEvaluation,
    member,
    *,
    as_of: date,
    last_met: Optional[date],
    unmet_since: Optional[date],
) -> Optional[date]:
    """The day a lapse began, from the first source that dates it.

    ``last_met`` is ignored when it is not before *as_of*: the daily notice
    task may have seen the requirement met on a later day than the one being
    reported. A catch-up deadline dates the lapse only when it falls inside
    the current window, so a deadline from years ago does not date a lapse in
    a later period.
    """
    if ev.status == _EXPIRED:
        expired_on = _iso(ev.expiry_date)
        if expired_on is not None:
            return expired_on + timedelta(days=1)
    if is_rolling(req) and last_met is not None and last_met < as_of:
        return last_met + timedelta(days=1)
    cutoff = getattr(req, "new_member_cutoff_date", None)
    deadline: Optional[date] = getattr(req, "existing_member_deadline", None)
    joined = member_join_date(member)
    window_start = _iso(ev.window_start)
    if (
        cutoff
        and deadline
        and joined
        and joined < cutoff
        and deadline < as_of
        and (window_start is None or deadline >= window_start)
    ):
        return deadline + timedelta(days=1)
    return unmet_since


def _org_flag(config: Optional[ComplianceConfig]) -> bool:
    return bool(config.include_current_month) if config is not None else True


def _count_flag(config: Optional[ComplianceConfig]) -> bool:
    return bool(config.count_excluded_month) if config is not None else False


def _graded_last_met(
    req, stamped: Optional[date], org_flag: bool, count_flag: bool = False
) -> Optional[date]:
    """The day a rolling last-met stamp proves the requirement met through.

    ``record_rolling_met`` stamps the day the daily notice task ran, but a
    requirement with ``include_current_month`` off was graded that day as of
    the end of the month before, and its credit counted through that day
    only when the department counts the excluded month (:func:`counted_through`).
    The stamp itself stays as it is: the daily notices key their
    deduplication on it.
    """
    if stamped is None:
        return None
    return counted_through(
        stamped, requirement_as_of(req, stamped, org_flag), count_flag
    )


async def _load_config(db: AsyncSession, org_id: str) -> Optional[ComplianceConfig]:
    result = await db.execute(
        select(ComplianceConfig)
        .options(selectinload(ComplianceConfig.profiles))
        .where(ComplianceConfig.organization_id == org_id)
    )
    return result.scalars().first()


def _protected_on(
    req, ev: RequirementEvaluation, join_date: Optional[date], as_of: date
) -> RequirementEvaluation:
    """*ev*, graded the day after *as_of*, with catch-up judged on *as_of*.

    The later grading moves only the completion window back to *as_of*; the
    grader checks the catch-up deadline against the date it was given, so a
    deadline falling on *as_of* reads as passed. This re-applies the grader's
    own rule (``evaluate_member_requirement_detail``) on the reported day.
    """
    if ev.status in (_COMPLETED, NOT_YET_HELD_STATUS, CATCH_UP_STATUS):
        return ev
    deadline = catch_up_deadline(req, join_date, as_of)
    if deadline is None:
        return ev
    return replace(ev, status=CATCH_UP_STATUS, catch_up_deadline=deadline.isoformat())


async def grade_as_of(
    db: AsyncSession, org_id: str, as_of: date, config: Optional[ComplianceConfig]
) -> list[MemberCompliance]:
    """Every member graded as of *as_of* for every requirement.

    Requirements graded through the end of the previous month (effective
    ``include_current_month`` off) are taken from a second grading with the
    next day, which the grader resolves back to *as_of*. Each member's
    standing is then recomputed from the merged statuses with the calls
    ``training_compliance.grade_members`` makes — ``ComplianceGrading.for_member``,
    ``tally_standing`` and ``classify`` — so it is the standing the matrix
    would show on that date.
    """
    first = await grade_org_members(db, org_id, as_of, config)
    org_flag = _org_flag(config)
    flag_off = {
        str(req.id)
        for graded in first
        for req, _ev in graded.evaluations
        if not effective_include_current_month(
            getattr(req, "include_current_month", None), org_flag
        )
    }
    if not flag_off:
        return first

    # Only the cut-off moves: a certificate is still read against *as_of*,
    # so one valid through the report's last day is not lapsed in it.
    second = await grade_org_members(
        db, org_id, as_of + timedelta(days=1), config, expiry_as_of=as_of
    )
    later = {
        str(g.member.id): {str(req.id): ev for req, ev in g.evaluations} for g in second
    }
    grading = await load_compliance_grading(db, org_id, config)
    merged: list[MemberCompliance] = []
    for graded in first:
        theirs = later.get(str(graded.member.id), {})
        join_date = member_join_date(graded.member)
        evaluations = tuple(
            (
                req,
                (
                    _protected_on(req, theirs.get(str(req.id), ev), join_date, as_of)
                    if str(req.id) in flag_off
                    else ev
                ),
            )
            for req, ev in graded.evaluations
        )
        # The member's grading does not depend on the date (profile and
        # applicability match on the member alone), so resolving it from the
        # requirements already graded yields the same thresholds.
        member_grading = grading.for_member(
            graded.member, [req for req, _ev in graded.evaluations]
        )
        met, total = tally_standing(ev.status for _req, ev in evaluations)
        standing, pct = grading.classify(member_grading, met, total)
        merged.append(MemberCompliance(graded.member, standing, pct, evaluations))
    return merged


async def _logged_in_period(
    db: AsyncSession, org_id: str, member_ids: list[str], start: date, end: date
) -> dict[str, list[TrainingRecord]]:
    if not member_ids:
        return {}
    result = await db.execute(
        select(TrainingRecord)
        .where(
            TrainingRecord.organization_id == org_id,
            TrainingRecord.user_id.in_(member_ids),
            TrainingRecord.status == TrainingStatus.COMPLETED,
            TrainingRecord.completion_date >= start,
            TrainingRecord.completion_date <= end,
        )
        .order_by(TrainingRecord.completion_date, TrainingRecord.course_name)
    )
    by_user: dict[str, list[TrainingRecord]] = {}
    for record in result.scalars().all():
        by_user.setdefault(str(record.user_id), []).append(record)
    return by_user


def _crossing(lapse: Lapse, as_of: date, next_as_of: date) -> Optional[date]:
    """The day a dated lapse reaches its limit, if that is after *as_of* and by
    *next_as_of*: the chief's "will pass before the next report" window."""
    limit = getattr(lapse.requirement, "escalate_after_days", None)
    if lapse.since is None or limit is None:
        return None
    crosses = lapse.since + timedelta(days=limit)
    return crosses if as_of < crosses <= next_as_of else None


async def _settle_forecasts(
    db: AsyncSession,
    org_id: str,
    config: Optional[ComplianceConfig],
    as_of: date,
    next_as_of: date,
    months: list[MemberMonth],
) -> list[MemberMonth]:
    """Mark each forecast lapse the grader would no longer hold at its limit.

    The warning predicts the member's state on the crossing day, so it asks
    the grader for that day rather than reasoning about which windows reset
    or which records age out. A new window can open, or an expired record
    can leave a window, and turn the lapse into an open period that is not
    a breach. Records logged since *as_of* count too, so training already done
    clears the warning. There is one grading per distinct crossing day, at
    most one per day of the next month.
    """
    days = sorted(
        {
            crosses
            for month in months
            for lapse in month.lapses
            if (crosses := _crossing(lapse, as_of, next_as_of)) is not None
        }
    )
    if not days:
        return months
    on_day: dict[date, dict[tuple[str, str], _Graded]] = {}
    for day in days:
        on_day[day] = {
            (str(g.member.id), str(req.id)): (req, ev, g.member)
            for g in await grade_as_of(db, org_id, day, config)
            for req, ev in g.evaluations
        }

    settled: list[MemberMonth] = []
    for month in months:
        member_id = str(month.graded.member.id)
        lapses = []
        for lapse in month.lapses:
            crosses = _crossing(lapse, as_of, next_as_of)
            if crosses is not None:
                found = on_day[crosses].get((member_id, str(lapse.requirement.id)))
                lapse = replace(
                    lapse, holds_at_limit=_still_out(lapse, found, crosses, as_of)
                )
            lapses.append(lapse)
        settled.append(replace(month, lapses=tuple(lapses)))
    return settled


def _still_out(lapse: Lapse, found: Optional[_Graded], on: date, as_of: date) -> bool:
    """Whether *lapse* is still the lapse the grader reads on *on*.

    A lapse from a short window that had already closed (dated from a
    catch-up deadline) belongs to that window. If the grader has moved on to
    a later one by *on*, a shortfall there is a new miss for that month's
    report, not this lapse reaching its limit.
    """
    if found is None:
        return False
    req, ev, member = found
    if not (
        is_unmet(ev)
        and not is_open_period(req, ev, on)
        and not is_earlier_period(req, ev, on, member)
    ):
        return False
    if closed_window_end(lapse.requirement, lapse.evaluation, as_of) is not None:
        return ev.window_start == lapse.evaluation.window_start
    return True


async def build_monthly_report(
    db: AsyncSession,
    org: Organization,
    today: date,
    *,
    expiring_within_days: int,
    persist: bool = True,
) -> MonthlyReport:
    """The month before *today* for every graded member of *org*.

    With *persist*, first-seen lapse dates are written to
    ``training_unmet_since``, and a date is cleared once met or once a
    month-end report does not count its lapse (flushed, not committed); a preview passes
    ``persist=False`` and writes nothing.
    """
    org_id = str(org.id)
    period, as_of, next_as_of = period_for(today)
    config = await _load_config(db, org_id)
    graded_members = await grade_as_of(db, org_id, as_of, config)
    org_flag = _org_flag(config)
    count_flag = _count_flag(config)

    last_met = {
        (str(r.user_id), str(r.requirement_id)): r.last_met_on
        for r in (
            await db.execute(
                select(RollingRequirementLastMet).where(
                    RollingRequirementLastMet.organization_id == org_id
                )
            )
        ).scalars()
    }
    stored_rows = {
        (str(r.user_id), str(r.requirement_id)): r
        for r in (
            await db.execute(
                select(TrainingUnmetSince).where(
                    TrainingUnmetSince.organization_id == org_id
                )
            )
        ).scalars()
    }
    stored = {key: row.unmet_since for key, row in stored_rows.items()}
    logged = await _logged_in_period(
        db,
        org_id,
        [str(g.member.id) for g in graded_members],
        as_of.replace(day=1),
        as_of,
    )
    expiring_until = as_of + timedelta(days=expiring_within_days)

    # The keys whose lapse is reported this month, and every key graded. A
    # stored date is cleared when its lapse is not reported: met, no longer
    # applying, in catch-up, excused or into a new period. Kept through such
    # a gap, it would date a later, unrelated lapse from the old one.
    ongoing: set[tuple[str, str]] = set()
    graded_keys: set[tuple[str, str]] = set()
    months: list[MemberMonth] = []
    for graded in graded_members:
        member_id = str(graded.member.id)
        lapses: list[Lapse] = []
        expiring: list[tuple[TrainingRequirement, date]] = []
        for req, ev in graded.evaluations:
            key = (member_id, str(req.id))
            graded_keys.add(key)
            if ev.status == _COMPLETED:
                expires = _iso(ev.expiry_date)
                if expires is not None and as_of < expires <= expiring_until:
                    expiring.append((req, expires))
                continue
            if (
                not is_unmet(ev)
                or is_open_period(req, ev, as_of)
                or is_earlier_period(req, ev, as_of, graded.member)
            ):
                continue
            if is_missed_period(req, ev, as_of):
                lapses.append(Lapse(req, ev, None, True))
                continue
            since = lapse_since(
                req,
                ev,
                graded.member,
                as_of=as_of,
                last_met=_graded_last_met(req, last_met.get(key), org_flag, count_flag),
                unmet_since=stored.get(key),
            )
            if since is None:
                since = as_of
                stored[key] = as_of
                if persist:
                    db.add(
                        TrainingUnmetSince(
                            organization_id=org_id,
                            user_id=member_id,
                            requirement_id=str(req.id),
                            unmet_since=as_of,
                            last_reported_on=as_of,
                        )
                    )
            elif persist and key in stored_rows:
                stored_rows[key].last_reported_on = as_of
            ongoing.add(key)
            lapses.append(Lapse(req, ev, since, False))
        records = logged.get(member_id, [])
        months.append(
            MemberMonth(
                graded=graded,
                lapses=tuple(lapses),
                expiring=tuple(sorted(expiring, key=lambda item: item[1])),
                # Recorded time, on the quarter as My Training shows it.
                hours_logged=round_hours_to_quarter(
                    sum(r.hours_completed or 0.0 for r in records)
                ),
                sessions_logged=tuple(r.course_name for r in records),
            )
        )

    months = await _settle_forecasts(db, org_id, config, as_of, next_as_of, months)

    if persist:
        # A row this month's report already counted is kept by a retry later
        # in the send window only when the retry leaves it ungraded: the
        # requirement or member was switched off after the month end, not
        # before it. One the retry still grades but not as a lapse (not yet
        # held, catch-up, met) is over, or a later lapse would be dated from it.
        stale = {
            key
            for key, row in stored_rows.items()
            if key not in ongoing
            and (
                key in graded_keys
                or row.last_reported_on is None
                or row.last_reported_on < as_of
            )
        }
        for user_id, requirement_id in stale:
            await db.execute(
                delete(TrainingUnmetSince).where(
                    TrainingUnmetSince.organization_id == org_id,
                    TrainingUnmetSince.user_id == user_id,
                    TrainingUnmetSince.requirement_id == requirement_id,
                )
            )
        await db.flush()

    return MonthlyReport(
        organization_id=org_id,
        period=period,
        as_of=as_of,
        next_as_of=next_as_of,
        members=tuple(months),
    )
